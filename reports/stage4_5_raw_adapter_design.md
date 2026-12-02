# Stage 4.5 — Raw Alert Input Adapter

Module: `src/predict/raw_adapter.py` · tests: `tests/test_raw_adapter.py` · base: Stage 4.4 commit `75a6173`.

## Purpose

Turn raw AIT-ADS alert files (`<scenario>_wazuh.json`, `<scenario>_aminer.json`) into the exact input of the
frozen `Predictor.predict()`, without a second parser or feature pipeline and without any future information.

## Decisions (approved)

| # | Question | Decision |
|---|---|---|
| Q1 | Replay of many tau per scenario | Parse once with `tau=None`, let `Predictor.predict` cut. Verified equal to the per-tau causal path on all 186 checkpoints. `read_raw_alerts(tau=...)` stays the strictly causal path. |
| Q2 | Single-pass live streaming | Deferred. Sources must be stable and re-readable (Wazuh is read twice). |
| Q3 | Malformed records | `on_error="raise"` (default, `InputError` naming `file:line`); `"skip"` is opt-in and every skip is reported. |
| Q4 | Module location | `src/predict/raw_adapter.py` |
| Q5 | Traceability columns | None in the output (exactly `t, source, alert_type, host_role`); file and line only in errors and the report. |

## Predictor input contract (from `src/predict/predictor.py`)

- `alerts`: DataFrame or iterable of mappings with `t, source, alert_type, host_role` (extra columns ignored).
- `t`: real epoch seconds in [1990-01-01, 2100-01-01) UTC, or ISO-8601 with offset / tz-aware datetime.
- `source` ∈ {wazuh, suricata, aminer}; `alert_type` non-empty, no surrounding whitespace, not `UNK`,
  `nonempty_bins`, `R:*`, `src:*`; `host_role` string or missing (→ `unmapped`).
- Stable sort by `t`, duplicates kept; only `t < tau` used; no dedup or mirror removal inside the predictor.

## Reused unchanged

`alert_records.iter_alert_rows`, `wazuh_row`, `aminer_row`, `_iso_us`, `_fast_us`, `_is_suricata`
(hash-checked by the model at load), `host_roles.load_ip_roles`, `pipeline.yaml` `dedup` (hash-pinned),
`predictor.parse_time`, `_in_range`, `normalise_alerts`, `InputError`, reserved type constants.

## Data flow

```
<sc>_wazuh.json ──lines──► _Cut (time from @timestamp; t >= tau: count, skip; t < tau: validate) ─┐ read twice:
<sc>_aminer.json ─lines──► _Cut (time from DetectionTimestamp[-1]; same rule)                     │ pass 2 replays
server_configs/<sc>.yaml ─► load_roles ─► {ip: role}       pipeline.yaml ─► dedup                │ pass-1 decision,
                                      ▼                                                           │ bytes re-hashed
        alert_records.iter_alert_rows (UNCHANGED): eve keys of the prefix, 1:1 mirror drop,
        unpaired mirrors + content duplicates kept, roles (unknown IP -> unmapped)
                                      ▼
        project to (t, source, alert_type, host_role) ─► normalise_alerts (stable sort + contract)
                                      ▼
        AdapterResult(alerts, report)  ─►  Predictor.predict(alerts, tau)   (predict_raw)
```

## Interface

```python
RawSource(wazuh, aminer=None)          # paths or zero-arg callables -> context-managed iterable of byte lines
RawSource.for_scenario(scenario)       # data/raw/ait_ads/<sc>_{wazuh,aminer}.json
load_roles(scenario, server_configs_dir=None) -> {ip: role}
read_raw_alerts(source, roles, tau=None, *, on_error="raise") -> AdapterResult(alerts, report)
predict_raw(predictor, source, roles, tau=None, *, on_error="raise") -> (PredictionResult, AdapterReport)
AdapterReport: tau, stats (iter_alert_rows counters for the prefix), excluded_at_or_after_tau,
               out_of_order_lines, rejected_total, rejected (first 100 RejectedRecord(file, line_no, reason))
```

## Rules

- **Causality.** Each line's alert time is read first (Wazuh `@timestamp` as `...Z`, AMiner
  `LogData.DetectionTimestamp[-1]`, both range-checked). Lines with `t >= tau` are counted and never inspected
  further, so they cannot change the output, the pairing or the error behaviour. Lines whose time cannot be read
  are rejected whatever tau is.
- **Pairing.** Mirror pairing runs on the prefix only. On AIT-ADS every mirror has the same `@timestamp` as its eve
  twin (306,635 pairs, Δ = 0), so the prefix pairing equals training's whole-file pairing (0 mismatches at 1,616
  random tau). On other data the result stays causal but may differ from whole-file pairing (tested with a crafted
  late twin).
- **Validation.** Every field the shared parser touches is checked first and named in the reason: `rule`,
  `rule.description`, `rule.level`, `rule.id`, `agent.ip` (string), `data.alert.signature_id`, `data.timestamp`
  (offset must be UTC because `_iso_us` ignores it), `predecoder.timestamp`, `full_log`, AMiner component
  type/name, `AMiner.ID` (string). Times must equal those of `wazuh_row` / `aminer_row`. Alert types must satisfy
  the predictor contract. Lines over 1 MiB are rejected (longest AIT-ADS line: 3,974 bytes).
- **Unknown alerts.** New rule ids, signatures or AMiner components pass through as new `W:` / `S:` / `A:` types;
  the predictor maps them to UNK features and reports them (`unknown_type_alerts`), never as benign.
- **No IPs, no labels.** IPs are used only for the role lookup inside the parser; diagnostics never print them.
  `labels.csv` and processed data are never opened (tested).
- **Determinism.** File order (Wazuh, then AMiner) + stable sort by `t`, the same tie order as the training parquet.
- **Memory.** Lines are streamed; kept state is one byte per line (pass decision), the eve-key counter, the
  duplicate hash set and the output prefix.

## Verification (Stage 4.5)

- russellmitchell: raw path with `tau=None` equals `data/processed/alerts/russellmitchell.parquet` (4 columns,
  stable-sorted) and its extraction statistics; 12 random tau prefixes equal the processed prefix; its 24
  checkpoints reproduce Phase 3C fixed-B labels and vote shares within 1e-12, by both the causal and replay paths.
- Opt-in `RAW_ADAPTER_FULL=1`: the same for all 8 scenarios and all 186 checkpoints.

## Known limits

- Wazuh input must be read twice; live streams and stdin are unsupported (Q2).
- The adapter's own code is not covered by the manifest hash; it only composes hash-checked functions and is
  pinned by the parity tests.
- Each call re-reads the source (about 20 s for the largest scenarios, wilson and wheeler; 1.5 s for
  russellmitchell); use the Q1 replay path for many tau.
- `fast.log` predecoder times are treated as UTC (audited for AIT-ADS).
