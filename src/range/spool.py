"""The range spool: the hand-over between the ingest listener (writer) and the loopback API (reader).

events.jsonl  append-only, one accepted event per line: {"seq", "received_utc", "received_epoch", "peer", "sender",
              "event"}. seq is 1, 2, 3, ... and is the feed cursor. Nothing rewrites or deletes a line.
ingest_status.json  the listener's heartbeat and counters, replaced atomically (written every few seconds).
"""
import json
import os
import threading
import time
from datetime import datetime, timezone

EVENTS, STATUS = "events.jsonl", "ingest_status.json"


class SpoolFull(Exception):
    pass


def utc_iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="milliseconds")


class Spool:
    """Writer (the ingest listener). Thread-safe; re-reads an existing spool so seq and duplicates survive a restart."""

    def __init__(self, directory, max_bytes):
        os.makedirs(directory, mode=0o700, exist_ok=True)
        self.dir, self.max_bytes = directory, max_bytes
        self.path, self.status_path = os.path.join(directory, EVENTS), os.path.join(directory, STATUS)
        self.lock = threading.Lock()
        self.seq, self.ids = 0, set()
        if os.path.exists(self.path):
            with open(self.path, "rb+") as fh:          # a torn last line is closed off (append only), never rewritten
                if fh.seek(0, os.SEEK_END) and (fh.seek(-1, os.SEEK_END), fh.read(1))[1] != b"\n":
                    fh.write(b"\n")
            with open(self.path, encoding="utf-8") as fh:
                for line in fh:
                    try:
                        rec = json.loads(line)
                        seq, eid = int(rec["seq"]), rec["event"]["event_id"]
                    except (ValueError, KeyError, TypeError):
                        continue                      # a torn last line after a crash: skipped, never rewritten
                    self.seq = max(self.seq, seq)
                    self.ids.add(eid)

    def size(self):
        try:
            return os.path.getsize(self.path)
        except OSError:
            return 0

    def append(self, events, peer, sender, now):
        """(accepted seqs, duplicate count). All-or-nothing against the size cap."""
        with self.lock:
            new, dup, seen = [], 0, set()
            for e in events:
                if e["event_id"] in self.ids or e["event_id"] in seen:
                    dup += 1
                    continue
                seen.add(e["event_id"])
                new.append(e)
            lines = []
            for i, e in enumerate(new, start=1):
                lines.append(json.dumps({"seq": self.seq + i, "received_utc": utc_iso(now), "received_epoch": now,
                                         "peer": peer, "sender": sender, "event": e},
                                        separators=(",", ":"), sort_keys=True) + "\n")
            data = "".join(lines).encode("utf-8")
            if data and self.size() + len(data) > self.max_bytes:
                raise SpoolFull
            if data:
                with open(self.path, "ab") as fh:
                    fh.write(data)
                    fh.flush()
                    os.fsync(fh.fileno())
            seqs = list(range(self.seq + 1, self.seq + len(new) + 1))
            self.seq += len(new)
            self.ids |= seen
            return seqs, dup

    def write_status(self, status):
        tmp = self.status_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(status, fh, sort_keys=True)
        os.replace(tmp, self.status_path)


class Reader:
    """Reader (the loopback API). Reads only the new bytes on each refresh; keeps the newest `keep` events in memory."""

    def __init__(self, directory, keep=5000):
        self.path, self.status_path = os.path.join(directory, EVENTS), os.path.join(directory, STATUS)
        self.keep, self.offset, self.events, self.total = keep, 0, [], 0
        self.lock = threading.Lock()

    def refresh(self):
        with self.lock:
            try:
                size = os.path.getsize(self.path)
            except OSError:
                self.offset, self.events, self.total = 0, [], 0
                return
            if size < self.offset:                     # replaced by hand: start over
                self.offset, self.events, self.total = 0, [], 0
            if size == self.offset:
                return
            with open(self.path, "rb") as fh:
                fh.seek(self.offset)
                chunk = fh.read(size - self.offset)
            end = chunk.rfind(b"\n") + 1               # a half-written last line waits for the next refresh
            for line in chunk[:end].splitlines():
                try:
                    self.events.append(json.loads(line))
                    self.total += 1
                except ValueError:
                    continue
            self.offset += end
            if len(self.events) > self.keep:
                self.events = self.events[-self.keep:]

    def page(self, after, limit):
        self.refresh()
        with self.lock:
            out = [e for e in self.events if e["seq"] > after][:limit]
            return out, list(self.events)

    def status(self):
        try:
            with open(self.status_path, encoding="utf-8") as fh:
                return json.load(fh)
        except (OSError, ValueError):
            return None


def connection_state(status, now, stale_after_s, heartbeat_s=30):
    """not_running | waiting | live | stale, from the listener's own status file only."""
    if not status or now - status.get("heartbeat_epoch", 0) > heartbeat_s:
        return "not_running"
    last = status.get("last_batch_epoch")
    if last is None:
        return "waiting"
    return "live" if now - last <= stale_after_s else "stale"


def now():
    return time.time()
