"""Backend use cases (design §5, §7). Phase 4.6.3: session ingestion.

Ingestion = integrity before the read -> raw_adapter.read_raw_alerts (Stage 4.5, unchanged; read once, tau=None)
through hashing openers -> post-read checks -> reload expectations. Nothing here reads labels.csv.
"""
import os
import time

from src.backend.audit import utc_now
from src.backend.integrity import HashingOpener, IntegrityError, scenario_files, verify_before
from src.backend.schemas import files_of
from src.backend.sessions import JobError
from src.data import raw_manifest as rm
from src.predict import raw_adapter as ra
from src.predict.predictor import InputError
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

