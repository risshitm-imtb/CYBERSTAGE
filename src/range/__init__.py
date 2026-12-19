"""Live cyber-range telemetry (Phase 12, Mac side).

Real sensor events (Suricata, Wazuh, optionally Zeek and auditd) from the isolated lab VMs hosted on a separate Windows
laptop. They are a third data source, kept apart from the other two:

  * synthetic simulation (app/sim, sim/attack.py): scripted, fictional events;
  * AIT-ADS research replay (src/backend sessions): the only data the validated model rf_recency_v1 is evaluated on;
  * live cyber-range telemetry (this package): observed by sensors, shown as received, NEVER sent to the model.

Nothing in this package imports src.predict, src.features, src.sequence, src.preprocessing or the model artifacts
(tests/test_range.py checks the imports). schema, auth, normalise and sender use only the standard library, so the
Windows side can run the sender with a plain Python 3 install.

Disabled by default: configs/range_ingest.yaml has `enabled: false`.
"""
