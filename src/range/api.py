"""Read-only live cyber-range routes on the CyberStage API (loopback only, behind the existing Guard).

  GET /api/v1/range/status                     connection state, counters, ingest address
  GET /api/v1/range/events?after=<seq>&limit=  events after the cursor, plus a CyberStage summary

Both answer 503 range_disabled unless configs/range_ingest.yaml has enabled: true. They only read the spool the
ingest listener writes; nothing here accepts telemetry, and nothing here calls the model: every response says so.
"""
import collections
import time

from starlette.responses import JSONResponse
from starlette.routing import Route

from src.backend.schemas import RequestError
from src.backend.sessions import StoreError
from src.range.config import CONFIG_PATH, RangeConfigError, load_range_config
from src.range.spool import Reader, connection_state, utc_iso

LABEL = "LIVE CYBER-RANGE TELEMETRY"
ML_NOTE = {"used": False,
           "note": "Live cyber-range telemetry is never sent to the rf_recency_v1 model. The model is validated only "
                   "on AIT-ADS recorded replay; detections here come from the lab's own sensors."}
SUMMARY_NOTE = ("Computed by CyberStage from the events received so far (at most the newest 5,000). It is not a "
                "sensor detection and not an ML prediction.")


class RangeState:
    def __init__(self, cfg, error=None):
        self.cfg, self.error = cfg, error
        self.reader = Reader(cfg.spool_dir) if cfg and cfg.enabled else None

    @classmethod
    def load(cls, path=None):
        try:
            return cls(load_range_config(path or CONFIG_PATH))
        except RangeConfigError as e:
            return cls(None, str(e))


def _state(request):
    st = request.app.state.runtime.range
    if st.cfg is None:
        raise StoreError(503, "range_disabled", f"range telemetry is off: configs/range_ingest.yaml is invalid ({st.error})")
    if not st.cfg.enabled:
        raise StoreError(503, "range_disabled", "range telemetry is off (enabled: false in configs/range_ingest.yaml)")
    return st


def summary(records):
    by_sensor = collections.defaultdict(lambda: {"events": 0, "detections": 0})
    hosts = collections.defaultdict(lambda: {"events": 0, "detections": 0})
    kinds = collections.Counter()
    for r in records:
        e = r["event"]
        kinds[e["kind"]] += 1
        by_sensor[e["sensor"]]["events"] += 1
        by_sensor[e["sensor"]]["detections"] += e["kind"] == "detection"
        name = e.get("host") or (e.get("dst") or {}).get("host") or (e.get("dst") or {}).get("ip")
        if name:
            hosts[name]["events"] += 1
            hosts[name]["detections"] += e["kind"] == "detection"
    top = sorted(hosts.items(), key=lambda kv: (-kv[1]["detections"], -kv[1]["events"], kv[0]))[:8]
    ts = [r["event"]["t"] for r in records]
    return {"kind": "cyberstage_summary", "note": SUMMARY_NOTE, "events": len(records),
            "detections": kinds["detection"], "observations": kinds["observation"], "health": kinds["health"],
            "by_sensor": dict(sorted(by_sensor.items())), "hosts": [{"host": k, **v} for k, v in top],
            "first_t": min(ts) if ts else None, "last_t": max(ts) if ts else None}


async def range_status(request):
    st, now = _state(request), time.time()
    s = st.reader.status()
    st.reader.refresh()
    state = connection_state(s, now, st.cfg.stale_after_s)
    last = (s or {}).get("last_batch_epoch")
    return JSONResponse({
        "label": LABEL, "origin": "range", "enabled": True, "ml": ML_NOTE,
        "connection": {"state": state, "bind": (s or {}).get("bind") or f"{st.cfg.bind_host}:{st.cfg.port}",
                       "allowed_sources": list(st.cfg.allowed_sources), "stale_after_s": st.cfg.stale_after_s,
                       "last_batch_utc": last and utc_iso(last), "age_s": round(now - last, 1) if last else None,
                       "last_sender": (s or {}).get("last_sender"), "last_peer": (s or {}).get("last_peer"),
                       "heartbeat_utc": (s or {}).get("heartbeat_utc") if state != "not_running" else None},
        "counts": {k: (s or {}).get(k, 0) for k in ("accepted_total", "duplicates_total", "rejected_events_total",
                                                     "refused_requests_total")},
        "last_refusal": (s or {}).get("last_refusal"), "events_total": st.reader.total,
        "spool": {"bytes": (s or {}).get("spool_bytes"), "max_bytes": st.cfg.spool_max_bytes}})


def _int_param(request, name, default, lo, hi):
    v = request.query_params.get(name)
    if v is None:
        return default
    if not v.isdigit() or not lo <= int(v) <= hi:
        raise RequestError(400, "invalid_request", f"{name} must be an integer from {lo} to {hi}")
    return int(v)


async def range_events(request):
    st = _state(request)
    after = _int_param(request, "after", 0, 0, 10**12)
    limit = _int_param(request, "limit", min(200, st.cfg.max_page), 1, st.cfg.max_page)
    page, kept = st.reader.page(after, limit)
    return JSONResponse({"label": LABEL, "origin": "range", "ml": ML_NOTE, "events": page,
                         "next_after": page[-1]["seq"] if page else after, "total": st.reader.total,
                         "summary": summary(kept)})


def routes(api):
    return [Route(f"{api}/range/status", range_status, methods=["GET"]),
            Route(f"{api}/range/events", range_events, methods=["GET"])]
