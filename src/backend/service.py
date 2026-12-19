"""Backend use cases (design §5, §7): session ingestion, predictions and timelines.

Ingestion = integrity before the read -> raw_adapter.read_raw_alerts (Stage 4.5, unchanged; read once, tau=None)
through hashing openers -> post-read checks -> reload expectations.
Prediction = Predictor.predict(session frame, tau) of the session's own model (read-once replay: the predictor itself
excludes alerts at or after tau). Its result is returned unchanged inside an envelope; backend warnings are separate.
Phase 11 M0 (R-1): before the model is called, the declared precondition is recorded and the history before tau is
checked; with less history than the model's recency horizon the result is a refusal and the model is never called.
Nothing here reads labels.csv or the reference overlay.
"""
import hashlib
import math
import os
import time

import numpy as np

from src.backend.audit import utc_now
from src.backend.integrity import Cancelled, HashingOpener, IntegrityError, scenario_files, verify_before
from src.backend.schemas import RequestError, files_of
from src.backend.sessions import JobError
from src.data import raw_manifest as rm
from src.data.raw_manifest import canonical_json
from src.predict import raw_adapter as ra
from datetime import datetime, timezone

from src.predict.predictor import PRECONDITION, InputError, normalise_alerts, parse_time
from src.sequence.bins import SOURCES


def select_model(models, recipe):
    key = "final" if recipe["model"] == "final" else f"fold:{recipe['scenario']}"
    m = models.predictors[key].manifest
    return {"key": key, "selection": recipe["model"], "in_sample": key == "final", "model_id": m["model_id"],
            "training_commit": m["code"]["git_commit"]}


def _read(source, roles, on_error):            # seam for tests
    return ra.read_raw_alerts(source, roles, tau=None, on_error=on_error)


def ingest(manifest, root, session, set_state):
    """Runs in the worker slot. Returns the session payload, or raises JobError / Cancelled."""
    t0 = time.perf_counter()
    r = session.recipe
    sc, rels = r["scenario"], scenario_files(r["scenario"])
    try:
        entries = {k: verify_before(manifest, rel, root,
                                    "server_config_mismatch" if k == "server_config" else "integrity_mismatch")
                   for k, rel in rels.items()}
        try:
            roles = ra.load_roles(sc, os.path.join(root, rm.CONFIG_DIR))
        except InputError as e:
            raise JobError("adapter_input_error", f"server config: {e}") from None
        verify_before(manifest, rels["server_config"], root, "server_config_mismatch")   # unchanged while parsed
        w = HashingOpener(root, rels["wazuh"], entries["wazuh"], session.cancel)
        a = HashingOpener(root, rels["aminer"], entries["aminer"], session.cancel)
        try:
            res = _read(ra.RawSource(w, a), roles, r["on_error"])
        except InputError as e:
            raise JobError("adapter_input_error", str(e)) from None
        set_state("verifying")
        if (w.verified_passes, a.verified_passes) != (2, 1):
            raise IntegrityError("read_changed_during_ingestion", "not every pass over the raw files was verified")
    except IntegrityError as e:
        raise JobError(e.code, str(e)) from None
    rep, st = res.report, res.report.stats
    if st.get("read_wazuh_file", 0) + st.get("read_aminer_file", 0) + rep.rejected_total != \
            entries["wazuh"]["lines"] + entries["aminer"]["lines"]:
        raise JobError("line_count_mismatch", "adapter line counts differ from the manifest")
    names = files_of(sc)
    integrity = {"manifest_sha256": manifest["manifest_sha256"], "verified_utc": utc_now(),
                 "files": {n: {"sha256": entries[k]["sha256"], "bytes": entries[k]["bytes"],
                               "lines": entries[k].get("lines"), "verified_before_read": True,
                               "verified_during_read": k != "server_config", "verified_after_parse": k == "server_config"}
                           for n, k in zip(names, ("wazuh", "aminer", "server_config"))}}
    expect = {"model_id": session.model["model_id"], "training_commit": session.model["training_commit"],
              "raw_data_manifest_sha256": manifest["manifest_sha256"],
              "files_sha256": {n: integrity["files"][n]["sha256"] for n in names}}
    if "expect" in r and r["expect"] != expect:
        diff = sorted(k for k in expect if r["expect"][k] != expect[k])
        raise JobError("reload_mismatch", f"reloaded session differs from its recipe in {diff}", differs=diff)
    al = res.alerts
    data = {"t_first": float(al.t.iloc[0]) if len(al) else None, "t_last": float(al.t.iloc[-1]) if len(al) else None,
            "alerts": int(len(al)), "alerts_by_source": {s: int((al.source == s).sum()) for s in SOURCES}}
    return {"alerts": al, "report": rep.to_dict(), "integrity": integrity, "data": data, "expect": expect,
            "seconds": round(time.perf_counter() - t0, 3)}



# --- predictions -----------------------------------------------------------------------------------------------------

def _backend_warnings(session, predictor, result):
    w = []
    if session.model["in_sample"]:
        w.append({"code": "backend.in_sample_model",
                  "message": "The final model was trained on all eight AIT-ADS scenarios, including this one: the "
                             "prediction is in-sample and says nothing about generalisation."})
    rej = session.report["rejected_total"]
    if rej:
        w.append({"code": "backend.adapter_records_skipped",
                  "message": f"{rej} malformed raw records were skipped at ingestion (on_error='skip'); skipped "
                             "records can change Suricata/Wazuh mirror pairing."})
    tau, d = result["tau_epoch"], session.data
    if tau is not None and d["t_first"] is not None and (tau <= d["t_first"] or tau > d["t_last"] + predictor.cap_s):
        w.append({"code": "backend.tau_outside_ingested_range",
                  "message": "tau lies at or before the first ingested alert or more than the secs_since_last_alert "
                             f"cap ({predictor.cap_s} s) after the last one. Informational: the result is unchanged."})
    return w


def alert_times(frame):
    """Ascending alert times of a session frame, exactly as the predictor normalises them."""
    return normalise_alerts(frame).t.to_numpy(dtype=float)


def refusal(predictor, times, tau, min_history_s):
    """R-1 history gate, decided from alert times before tau only (causal). None when the model may be called (also
    when no alert precedes tau: the predictor then abstains with no_evidence, without calling the model); otherwise a
    result with status "refused" in the predictor's result shape, with no prediction. Invalid tau raises InputError."""
    if tau is None:
        if not len(times):
            return None
        tau_e = float(np.nextafter(times[-1], np.inf))                      # the predictor's default cut time
    else:
        tau_e = parse_time(tau, "tau")
    n = int(np.searchsorted(times, tau_e, side="left"))
    need = predictor.recency_s if min_history_s is None else min_history_s
    if n == 0 or tau_e - times[0] >= need:
        return None
    span = float(tau_e - times[0])
    e, m = predictor.manifest["models"][predictor.name], predictor.manifest
    return {"model": {"model_id": m["model_id"], "model": predictor.name, "held_out_scenario": e["held_out"],
                      "trained_on_scenarios": list(e["train_scenarios"]), "training_commit": m["code"]["git_commit"]},
            "tau_utc": datetime.fromtimestamp(tau_e, timezone.utc).isoformat(), "tau_epoch": tau_e,
            "precondition": PRECONDITION, "status": "refused", "prediction": None, "distribution": None,
            "confidence": None,
            "evidence": {"alerts_before_tau": n, "history_span_s": span, "required_history_s": need,
                         "ignored_future_alerts": int(len(times) - n)},
            "warnings": [{"code": "backend.insufficient_history",
                          "message": f"Only {span:.0f} s of alerts precede tau; the model needs at least {need:.0f} s "
                                     "(its recency horizon), otherwise missing history looks like 'no earlier attack "
                                     "activity'. No prediction was made."}],
            "consistency": None}


def predict(predictor, session, frame, tau, request_id, audit, job_id=None, declaration=None, times=None,
            min_history_s=None):
    """One prediction envelope. Predictor.InputError (invalid tau) propagates to the caller. declaration: the request's
    validated precondition declaration (schemas._precondition); times: alert_times(frame), passed by timelines."""
    times = alert_times(frame) if times is None else times
    result = refusal(predictor, times, tau, min_history_s) or predictor.predict(frame, tau=tau).to_dict()
    i = session.integrity
    env = {"request_id": request_id, "session_id": session.session_id, "scenario": session.recipe["scenario"],
           "model_selection": {k: session.model[k] for k in ("key", "selection", "in_sample")},
           "inputs": {"replay": "read_once", "adapter_on_error": session.recipe["on_error"],
                      "adapter_rejected_total": session.report["rejected_total"],
                      "manifest_sha256": i["manifest_sha256"],
                      "files_sha256": {n: f["sha256"] for n, f in i["files"].items()}},
           "precondition_declaration": declaration,
           "result": result,
           "backend_warnings": _backend_warnings(session, predictor, result)}
    p, c = result["prediction"] or {}, result["confidence"] or {}
    audit("prediction", request_id=request_id, job_id=job_id, session_id=session.session_id,
          scenario=session.recipe["scenario"], model_key=session.model["key"], model_id=session.model["model_id"],
          training_commit=session.model["training_commit"], manifest_sha256=i["manifest_sha256"],
          precondition_declaration=declaration,
          files_sha256=env["inputs"]["files_sha256"], tau_epoch=result["tau_epoch"], status=result["status"],
          predicted=p, top_vote_share={t: c[t]["top_vote_share"] for t in p},
          warnings=[x["code"] for x in result["warnings"]], backend_warnings=[x["code"] for x in env["backend_warnings"]],
          result_sha256=hashlib.sha256(canonical_json(result)).hexdigest())
    return env


def timeline(predictor, session, frame, taus, request_id, audit, job, declaration=None, min_history_s=None):
    """Predictions at every tau, in request order; fails fast on the first invalid tau; stops when cancelled. A tau
    with too little history is a per-tau refusal (status "refused"), not a failure of the timeline."""
    out, times = [], alert_times(frame)
    for k, tau in enumerate(taus):
        if job.cancel.is_set():
            raise Cancelled
        try:
            out.append(predict(predictor, session, frame, tau, request_id, audit, job_id=job.job_id,
                               declaration=declaration, times=times, min_history_s=min_history_s))
        except InputError as e:
            raise JobError("invalid_input", f"taus[{k}]: {e}", index=k) from None
        job.progress = {"done": k + 1, "total": len(taus)}
    return out


# --- alert activity (Stage 4.8.0: the /activity endpoint approved in Stage 4.6 rev 2 §6.1 row 9, never implemented) --

BIN_MIN_S, BIN_MAX_S = 60, 86400


def n_bins(t_first, t_last, bin_s):
    """Bins over [t0, t_last] with t0 = floor(t_first / bin_s) * bin_s (UTC-aligned); the last bin contains t_last."""
    t0 = math.floor(t_first / bin_s) * bin_s
    return int((t_last - t0) // bin_s) + 1


def min_bin_s(t_first, t_last, cap):
    """Exact smallest integer bin_s in [60, 86400] with n_bins(bin_s) <= cap (alignment can add a bin), or None."""
    b = max(BIN_MIN_S, math.ceil((t_last - t_first) / cap))
    while b <= BIN_MAX_S:
        if n_bins(t_first, t_last, b) <= cap:
            return b
        b += 1
    return None


def alert_types(frame, tau, window_s, session_id, top=8):
    """Expo (Live Attack): the most frequent alert types and host roles in [tau - window_s, tau), from the session's
    de-duplicated alert frame. Only alerts before tau are read, so nothing after the cut time is revealed."""
    t = frame.t.to_numpy(dtype=np.float64)
    lo, hi = np.searchsorted(t, tau - window_s, "left"), np.searchsorted(t, tau, "left")   # the frame is sorted by t
    w = frame.iloc[lo:hi]
    types = w.groupby(["alert_type", "source"], sort=False).size().sort_values(ascending=False, kind="stable").head(top)
    roles = w.host_role.value_counts(sort=True).head(top)
    return {"session_id": session_id, "tau": tau, "window_s": window_s, "total": int(len(w)),
            "types": [{"alert_type": a, "source": s, "count": int(n)} for (a, s), n in types.items()],
            "host_roles": [{"host_role": r, "count": int(n)} for r, n in roles.items()]}


def activity(frame, bin_s, cap, session_id):
    """Alert counts per half-open UTC-aligned bin and detector, from the session's de-duplicated alert frame
    (only its t and source columns are read). Raises RequestError when bin_s gives more than `cap` bins."""
    if len(frame) == 0:
        return {"session_id": session_id, "bin_s": bin_s, "t0": None, "n_bins": 0, "sources": list(SOURCES),
                "bins": []}
    t = frame.t.to_numpy(dtype=np.float64)
    t_first, t_last = float(t[0]), float(t[-1])            # the frame is sorted by t (normalise_alerts)
    n = n_bins(t_first, t_last, bin_s)
    if n > cap:
        m = min_bin_s(t_first, t_last, cap)
        raise RequestError(400, "invalid_request", f"bin_s too small: {n} bins > {cap}; use bin_s >= {m}",
                           n_bins=n, min_bin_s=m, max_bins=cap)
    t0 = float(math.floor(t_first / bin_s) * bin_s)
    idx = np.floor_divide(t - t0, bin_s).astype(np.int64)   # t - t0 is exact here, so edges land in the later bin
    src = frame.source.to_numpy()
    counts = {s: np.bincount(idx[src == s], minlength=n) for s in SOURCES}
    bins = [{"t_start": t0 + i * bin_s, **{s: int(counts[s][i]) for s in SOURCES}} for i in range(n)]
    return {"session_id": session_id, "bin_s": bin_s, "t0": t0, "n_bins": n, "sources": list(SOURCES), "bins": bins}
