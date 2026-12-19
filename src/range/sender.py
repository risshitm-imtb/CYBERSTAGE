"""Range telemetry sender (runs on the Windows cyber-range side; Python 3.10+, standard library only).

    python -m src.range.sender --url http://<MAC_IP>:8765 --key-file ingest.key --check
    python -m src.range.sender --url http://<MAC_IP>:8765 --key-file ingest.key \
        --format suricata --file eve.json --sensor-id lab-web/suricata --host 10.66.0.20=lab-web --follow

Formats: suricata (eve.json), wazuh (alerts.json), zeek (Zeek JSON log, --zeek-log conn|http|dns...), normalised (lines
that already are cyberstage.range.event.v1 events). Every event is checked with the same validator the Mac uses
before it is sent. --dry-run prints the normalised events instead of sending them.

It sends JSON event batches only. On 401/403/400 it stops and says why (a configuration problem); on a network error,
429 or a 5xx it waits and retries the same batch (the Mac drops duplicates by event_id).
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

from src.range.auth import HEADER_SIG, HEADER_TS, KeyFileError, load_key, signature
from src.range.normalise import ADAPTERS
from src.range.schema import BATCH_SCHEMA, EventError, validate_event

UA = "cyberstage-range-sender/1"


class Fatal(Exception):
    pass


def post_batch(url, key, events, sender, timeout=10):
    body = json.dumps({"schema": BATCH_SCHEMA, "sender": sender, "events": events}, separators=(",", ":")).encode()
    ts = str(int(time.time()))
    req = urllib.request.Request(url.rstrip("/") + "/api/v1/range/events", data=body, method="POST", headers={
        "Content-Type": "application/json", "User-Agent": UA, HEADER_TS: ts, HEADER_SIG: signature(key, ts, body)})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def send_with_retry(url, key, events, sender, log=print):
    delay = 2
    while True:
        try:
            return post_batch(url, key, events, sender)
        except urllib.error.HTTPError as e:
            try:
                err = json.loads(e.read()).get("error", {})
            except ValueError:
                err = {}
            msg = f"HTTP {e.code} {err.get('code', '')}: {err.get('message', '')}"
            if e.code in (400, 401, 403, 404, 405, 413, 415):
                raise Fatal(msg) from None
            wait = int(e.headers.get("Retry-After") or delay)
            log(f"{msg}; retrying in {wait} s")
            time.sleep(wait)
        except (urllib.error.URLError, OSError) as e:
            log(f"cannot reach {url}: {getattr(e, 'reason', e)}; retrying in {delay} s")
            time.sleep(delay)
        delay = min(delay * 2, 30)


def read_lines(path, follow, from_end):
    """(line_no, raw bytes) for each complete line; with follow, keeps reading as the file grows or is rotated."""
    fh, line_no = open(path, "rb"), 0
    if from_end:
        fh.seek(0, os.SEEK_END)
    ident, buf = os.fstat(fh.fileno()).st_ino, b""
    while True:
        chunk = fh.readline()
        if chunk:
            buf += chunk
            if buf.endswith(b"\n"):
                line_no += 1
                yield line_no, buf
                buf = b""
            continue
        if not follow:
            if buf:
                yield line_no + 1, buf
            return
        yield None, None                                        # idle: lets the caller flush a partial batch
        time.sleep(1)
        try:
            st = os.stat(path)
        except OSError:
            continue
        if st.st_ino != ident or st.st_size < fh.tell():        # rotated or truncated: start the new file
            fh.close()
            fh, line_no, buf, ident = open(path, "rb"), 0, b"", st.st_ino


def events_from(args, hosts):
    adapter = ADAPTERS.get(args.format)
    for line_no, raw in read_lines(args.file, args.follow, args.from_end):
        if line_no is None:
            yield None
            continue
        try:
            rec = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(rec, dict):
            continue
        if args.format == "normalised":
            ev = rec
        else:
            kw = {"log": args.zeek_log} if args.format == "zeek" else {}
            ev = adapter(rec, raw, args.file, line_no, hosts=hosts, sensor_id=args.sensor_id, run_id=args.run_id,
                         observations=args.observations, **kw)
        if ev is None:
            continue
        try:
            yield validate_event(ev)
        except EventError as e:
            print(f"skipped line {line_no}: {e}", file=sys.stderr)


def main(argv):
    ap = argparse.ArgumentParser(prog="python -m src.range.sender", description=__doc__.split("\n\n")[0])
    ap.add_argument("--url", required=True, help="http://<MAC_IP>:<port> of the CyberStage range ingest")
    ap.add_argument("--key-file", help="the shared key file copied from the Mac")
    ap.add_argument("--check", action="store_true", help="only test the connection (GET /api/v1/range/health)")
    ap.add_argument("--format", choices=["suricata", "wazuh", "zeek", "normalised"])
    ap.add_argument("--file")
    ap.add_argument("--follow", action="store_true", help="keep sending new lines as the file grows")
    ap.add_argument("--from-end", action="store_true", help="skip the lines already in the file")
    ap.add_argument("--sensor-id", help="e.g. lab-web/suricata")
    ap.add_argument("--run-id", help="exercise label, e.g. expo-run-1")
    ap.add_argument("--host", action="append", default=[], metavar="IP=NAME", help="lab inventory entry (repeatable)")
    ap.add_argument("--zeek-log", default="conn")
    ap.add_argument("--observations", action="store_true", help="also send non-alert Suricata records")
    ap.add_argument("--batch", type=int, default=100)
    ap.add_argument("--sender", default=os.environ.get("COMPUTERNAME") or "range-sender")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    if args.check:
        try:
            with urllib.request.urlopen(urllib.request.Request(args.url.rstrip("/") + "/api/v1/range/health",
                                                               headers={"User-Agent": UA}), timeout=5) as r:
                print(f"ok: {json.loads(r.read())}")
            return 0
        except urllib.error.HTTPError as e:
            print(f"reached the Mac, but it refused: HTTP {e.code} {e.read()[:200]!r}", file=sys.stderr)
        except (urllib.error.URLError, OSError) as e:
            print(f"cannot reach {args.url}: {getattr(e, 'reason', e)}", file=sys.stderr)
        return 1
    if not args.format or not args.file:
        ap.error("--format and --file are required unless --check")
    hosts = {}
    for h in args.host:
        ip, _, name = h.partition("=")
        if not ip or not name:
            ap.error(f"--host {h!r}: use IP=NAME")
        hosts[ip.strip()] = name.strip()
    key = None
    if not args.dry_run:
        if not args.key_file:
            ap.error("--key-file is required to send")
        try:
            key = load_key(args.key_file, check_permissions=False)
        except KeyFileError as e:
            print(e, file=sys.stderr)
            return 2
    batch, sent = [], 0
    try:
        for ev in events_from(args, hosts):
            if ev is not None:
                batch.append(ev)
            if batch and (ev is None or len(batch) >= args.batch):
                if args.dry_run:
                    for e in batch:
                        print(json.dumps(e))
                else:
                    r = send_with_retry(args.url, key, batch, args.sender[:64])
                    for rej in r.get("rejected", []):
                        print(f"rejected by the Mac: {rej}", file=sys.stderr)
                    print(f"sent {len(batch)}: accepted {r['accepted']}, duplicates {r['duplicates']}", file=sys.stderr)
                sent += len(batch)
                batch = []
        if batch:
            if args.dry_run:
                for e in batch:
                    print(json.dumps(e))
            else:
                r = send_with_retry(args.url, key, batch, args.sender[:64])
                print(f"sent {len(batch)}: accepted {r['accepted']}, duplicates {r['duplicates']}", file=sys.stderr)
            sent += len(batch)
    except Fatal as e:
        print(f"stopped: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        pass
    print(f"done: {sent} events", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
