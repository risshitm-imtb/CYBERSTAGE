"""The range ingest listener: python -m src.range.ingest [--config configs/range_ingest.yaml]

A separate process from the CyberStage API (which stays loopback-only). It is the only part of CyberStage that listens
on a network interface other than loopback, so it does as little as possible:

  POST /api/v1/range/events   signed batch of normalised events (src/range/schema.py) -> appended to the spool
  GET  /api/v1/range/health   {"status": "ok"} for the sender's connection test

Everything else is 404. It accepts JSON events only: no files, no commands, no scripts, nothing is ever executed or
forwarded, and nothing here calls the model. Checks, cheapest first: source address allow-list -> route -> JSON
content type and size cap -> request rate -> HMAC signature and timestamp -> batch shape -> event budget per minute ->
each event's schema. Refused requests are counted in the status file without their bodies.
"""
import argparse
import asyncio
import collections
import contextlib
import ipaddress
import json
import os
import sys
import time

from src.range.auth import HEADER_SIG, HEADER_TS, KeyFileError, load_key, verify
from src.range.config import CONFIG_PATH, RangeConfigError, check_listener, load_range_config
from src.range.schema import BATCH_SCHEMA, EventError, validate_batch, validate_event
from src.range.spool import Spool, SpoolFull, utc_iso

LABEL = "LIVE CYBER-RANGE TELEMETRY"
EVENTS_PATH, HEALTH_PATH = "/api/v1/range/events", "/api/v1/range/health"
HEARTBEAT_S = 5


class IngestApp:
    def __init__(self, cfg, key, spool, networks, bind="", clock=time.time):
        self.cfg, self.key, self.spool, self.networks, self.bind, self.clock = cfg, key, spool, networks, bind, clock
        self.requests = collections.deque()                 # request times, last second
        self.budget = collections.deque()                   # (time, events) of accepted batches, last minute
        self.started = clock()
        self.counts = {"accepted_total": 0, "duplicates_total": 0, "rejected_events_total": 0,
                       "refused_requests_total": 0}
        self.last_batch, self.last_sender, self.last_peer, self.last_refusal = None, None, None, None

    # ---- status file (read by the loopback API) ----
    def status(self):
        now = self.clock()
        return {"schema": "cyberstage.range.ingest_status.v1", "pid": os.getpid(), "bind": self.bind,
                "started_utc": utc_iso(self.started), "heartbeat_epoch": now, "heartbeat_utc": utc_iso(now),
                "last_batch_epoch": self.last_batch, "last_batch_utc": self.last_batch and utc_iso(self.last_batch),
                "last_sender": self.last_sender, "last_peer": self.last_peer, "last_refusal": self.last_refusal,
                "spool_bytes": self.spool.size(), "spool_max_bytes": self.cfg.spool_max_bytes, **self.counts}

    def write_status(self):
        with contextlib.suppress(OSError):
            self.spool.write_status(self.status())

    # ---- responses ----
    async def _json(self, send, status, body, extra=()):
        data = json.dumps(body, separators=(",", ":")).encode()
        await send({"type": "http.response.start", "status": status, "headers": [
            (b"content-type", b"application/json"), (b"content-length", str(len(data)).encode()),
            (b"cache-control", b"no-store"), (b"x-content-type-options", b"nosniff"), *extra]})
        await send({"type": "http.response.body", "body": data})

    async def _refuse(self, send, status, code, message, peer, extra=()):
        self.counts["refused_requests_total"] += 1
        self.last_refusal = {"utc": utc_iso(self.clock()), "code": code, "peer": peer}   # published by the heartbeat
        await self._json(send, status, {"error": {"code": code, "message": message}}, extra)

    def _allowed(self, peer):
        try:
            ip = ipaddress.ip_address(peer)
        except ValueError:
            return False
        return any(ip in n for n in self.networks)

    async def _body(self, receive):
        body, limit = bytearray(), self.cfg.max_body_bytes
        while True:
            msg = await receive()
            if msg["type"] != "http.request":
                return None
            body += msg.get("body", b"")
            if len(body) > limit:
                return False
            if not msg.get("more_body"):
                return bytes(body)

    # ---- ASGI ----
    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self._lifespan(receive, send)
        if scope["type"] != "http":
            return
        peer = (scope.get("client") or ("", 0))[0]
        if not self._allowed(peer):
            return await self._refuse(send, 403, "source_forbidden", "this address may not send range telemetry", peer)
        path, method = scope["path"], scope["method"]
        if path == HEALTH_PATH and method == "GET":
            return await self._json(send, 200, {"status": "ok", "service": "cyberstage-range-ingest",
                                                "schema": BATCH_SCHEMA, "label": LABEL})
        if path != EVENTS_PATH:
            return await self._refuse(send, 404, "not_found", "no such endpoint", peer)
        if method != "POST":
            return await self._refuse(send, 405, "method_not_allowed", "only POST is allowed here", peer)
        h = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        if h.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            return await self._refuse(send, 415, "unsupported_media_type", "the body must be application/json", peer)
        n = h.get("content-length")
        if n is not None and (not n.isdigit() or int(n) > self.cfg.max_body_bytes):
            return await self._refuse(send, 413, "body_too_large", f"at most {self.cfg.max_body_bytes} bytes", peer)
        now = self.clock()
        while self.requests and now - self.requests[0] > 1:
            self.requests.popleft()
        if len(self.requests) >= self.cfg.max_requests_per_second:
            return await self._refuse(send, 429, "rate_limited", "too many requests per second", peer,
                                      [(b"retry-after", b"1")])
        self.requests.append(now)
        body = await self._body(receive)
        if body is False:
            return await self._refuse(send, 413, "body_too_large", f"at most {self.cfg.max_body_bytes} bytes", peer)
        if body is None:
            return
        bad = verify(self.key, h.get(HEADER_TS), h.get(HEADER_SIG), body, now, self.cfg.max_clock_skew_s)
        if bad:
            msg = {"signature_missing": "X-CyberStage-Timestamp and X-CyberStage-Signature are required",
                   "signature_expired": f"the signature timestamp is more than {self.cfg.max_clock_skew_s} s from "
                                        "this Mac's clock (check both clocks)",
                   "signature_invalid": "the signature does not match (wrong key or altered body)"}[bad]
            return await self._refuse(send, 401, bad, msg, peer)
        try:
            sender, raw = validate_batch(json.loads(body), self.cfg.max_events_per_batch)
        except ValueError as e:                              # json.JSONDecodeError and EventError are ValueErrors
            return await self._refuse(send, 400, "invalid_batch", str(e)[:300], peer)
        while self.budget and now - self.budget[0][0] > 60:
            self.budget.popleft()
        used = sum(k for _, k in self.budget)
        if used + len(raw) > self.cfg.max_events_per_minute:
            wait = max(1, int(60 - (now - self.budget[0][0])) + 1) if self.budget else 60
            return await self._refuse(send, 429, "rate_limited",
                                      f"over {self.cfg.max_events_per_minute} events per minute", peer,
                                      [(b"retry-after", str(wait).encode())])
        good, rejected = [], []
        for i, obj in enumerate(raw):
            try:
                good.append(validate_event(obj, now=now, max_future_s=self.cfg.max_clock_skew_s))
            except EventError as e:
                eid = obj.get("event_id") if isinstance(obj, dict) and isinstance(obj.get("event_id"), str) else None
                rejected.append({"index": i, "event_id": eid and eid[:128], "reason": str(e)[:300]})
        try:
            seqs, dup = self.spool.append(good, peer, sender, now)
        except SpoolFull:
            return await self._refuse(send, 507, "spool_full", "the spool is full; nothing from this batch was "
                                                               "stored (raise spool.max_bytes or archive the spool)", peer)
        self.budget.append((now, len(raw)))
        self.counts["accepted_total"] += len(seqs)
        self.counts["duplicates_total"] += dup
        self.counts["rejected_events_total"] += len(rejected)
        self.last_batch, self.last_sender, self.last_peer = now, sender, peer
        self.write_status()
        await self._json(send, 200, {"label": LABEL, "accepted": len(seqs), "duplicates": dup, "rejected": rejected,
                                     "first_seq": seqs[0] if seqs else None, "last_seq": seqs[-1] if seqs else None})

    async def _lifespan(self, receive, send):
        task = None
        while True:
            msg = await receive()
            if msg["type"] == "lifespan.startup":
                self.write_status()

                async def beat():
                    while True:
                        await asyncio.sleep(HEARTBEAT_S)
                        self.write_status()
                task = asyncio.create_task(beat())
                await send({"type": "lifespan.startup.complete"})
            elif msg["type"] == "lifespan.shutdown":
                if task:
                    task.cancel()
                with contextlib.suppress(OSError):              # the API sees "not running" at once
                    self.spool.write_status({**self.status(), "heartbeat_epoch": 0})
                await send({"type": "lifespan.shutdown.complete"})
                return


def build(cfg):
    """(app, host) after every start-up check; raises RangeConfigError or KeyFileError."""
    host, nets = check_listener(cfg)
    key = load_key(cfg.key_file)
    return IngestApp(cfg, key, Spool(cfg.spool_dir, cfg.spool_max_bytes), nets, bind=f"{host}:{cfg.port}"), host


def main(argv):
    ap = argparse.ArgumentParser(prog="python -m src.range.ingest")
    ap.add_argument("--config", default=CONFIG_PATH)
    args = ap.parse_args(argv)
    try:
        app, host = build(load_range_config(args.config))
    except (RangeConfigError, KeyFileError, OSError) as e:
        print(f"refusing to start: {e}", file=sys.stderr)
        return 2
    import uvicorn
    cfg = app.cfg
    print(f"range ingest on http://{host}:{cfg.port}{EVENTS_PATH} -- accepting signed batches from "
          f"{', '.join(cfg.allowed_sources)} only; spool {cfg.spool_dir}. Ctrl+C stops it.", file=sys.stderr)
    uvicorn.run(app, host=host, port=cfg.port, limit_concurrency=16, timeout_keep_alive=5, proxy_headers=False,
                server_header=False, access_log=False, lifespan="on")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
