# Live cyber-range telemetry (Phase 12)

CyberStage on the Mac receives **real sensor events** (Suricata, Wazuh, optionally Zeek) from the isolated Linux lab
VMs hosted on the Windows laptop, and shows them on the **Live Cyber-Range** page (`#/range`).

It is a third data source, kept apart from the other two:

| Source | What it is | Model |
|---|---|---|
| Attack Simulation (`#/simulation`) | Scripted, fictional events; rule matches computed in the browser | Never |
| **Live Cyber-Range (`#/range`)** | **What the lab's sensors reported, shown as received** | **Never** |
| AIT-ADS replay (Investigations → Replay) | Recorded research data | `rf_recency_v1`, validated (LOSO) |

The model was trained on AIT-ADS features and is **not validated for live lab telemetry**, so range events are never
sent to it. Every range response says so (`"ml": {"used": false}`). A "sensor detection" on the page means a Suricata
or Wazuh rule fired. The "CyberStage summary" panel is CyberStage's own counting, labelled as such.

## Architecture and safety model

```
Windows laptop                                         Mac (CyberStage)
  lab VMs: Suricata eve.json, Wazuh alerts.json
        │ (files readable by the sender)
  python -m src.range.sender ── HTTP POST, HMAC-signed JSON ──► python -m src.range.ingest   (LAN address, port 8765)
                                                                   │ validates, appends
                                                                   ▼
                                                                range/spool/events.jsonl  (git-ignored)
                                                                   │ read-only
                                                                python -m src.backend (127.0.0.1:8000, unchanged)
                                                                   │ GET /api/v1/range/status, /events
                                                                   ▼
                                                                dashboard #/range (127.0.0.1:5173)
```

- **The CyberStage API stays loopback-only.** Only the separate ingest listener opens a socket on a LAN address. It
  has two routes: `POST /api/v1/range/events` and `GET /api/v1/range/health`. Everything else is 404.
- **Off by default.** With `enabled: false` (the committed `configs/range_ingest.yaml`), the listener refuses to start
  and the API routes answer 503 `range_disabled`.
- **The listener refuses to start unless:**
  - `bind_host` is one explicit private, link-local or loopback IP address (never `0.0.0.0`, `::` or a public
    address);
  - `allowed_sources` is a non-empty list of private addresses or ranges no wider than /24;
  - the key file holds 64 hex characters and only the owner can read it.
- **Checks on every request, in order:**
  1. the source address is on the allow-list (else 403);
  2. it is the events route;
  3. the body is `application/json` and within the size cap;
  4. the request rate is within its limit;
  5. the HMAC signature and timestamp are valid;
  6. the batch is well formed;
  7. the events-per-minute budget is not exceeded;
  8. each event passes the schema.
- **Only JSON events are accepted.** No files, scripts or commands, and nothing is executed, forwarded, or sent to
  the model.
- **Authentication:** HMAC-SHA256 with a shared 32-byte key. The key never crosses the network.
  - Signatures expire after `max_clock_skew_s` (300 s), and re-sent events are dropped as duplicates by `event_id`.
  - The body is **not encrypted**. Use a private link between the two laptops (see Network).

## What you must supply

| Item | Where | Example (yours will differ) |
|---|---|---|
| The Mac's IP address on the link to the Windows laptop | `ingest.bind_host` | `192.168.137.2` |
| The Windows laptop's IP address on that link | `ingest.allowed_sources` | `[192.168.137.1]` |
| The shared key | generated on the Mac, copied to Windows by hand | `range/secrets/ingest.key` |
| Port (if 8765 is taken) | `ingest.port` | `8765` |
| Python 3.10+ on the Windows laptop | Windows | `py --version` |

Find the addresses with `ipconfig getifaddr en0` (Mac, Wi-Fi) and `ipconfig` (Windows). Check that the two laptops
can reach each other (for example `ping <MAC_IP>` from Windows) before starting.

## Setup on the Mac

```
python -m src.range.keygen                  # writes range/secrets/ingest.key (mode 0600); never overwrites
# edit configs/range_ingest.yaml: enabled: true, bind_host: <MAC_IP>, allowed_sources: [<WINDOWS_IP>]
python -m src.range.ingest                  # terminal 3: the listener (Ctrl+C stops it)
python -m src.backend                       # restart the API so /api/v1/range/* sees enabled: true
```

macOS may ask whether Python may accept incoming connections. Allow it only for this listener. The listener prints the
address and the allowed sources when it starts, and refuses with the reason when the configuration is unsafe.

## Setup on the Windows laptop

Copy the repository (or at least `src/__init__.py` and `src/range/`) and the key file. The sender needs only the
Python standard library.

```
py -m src.range.sender --url http://<MAC_IP>:8765 --check
py -m src.range.sender --url http://<MAC_IP>:8765 --key-file ingest.key --format suricata --file eve.json ^
   --sensor-id lab-web/suricata --host 10.66.0.20=lab-web --host 10.66.0.10=lab-att --follow
py -m src.range.sender --url http://<MAC_IP>:8765 --key-file ingest.key --format wazuh --file alerts.json ^
   --sensor-id lab-mgr/wazuh --follow
```

- `--format`: `suricata` (eve.json), `wazuh` (alerts.json), `zeek` (Zeek JSON logs, with `--zeek-log conn|http|dns`),
  or `normalised` (lines already in the event schema below).
- `--follow` keeps sending new lines as the file grows and handles rotation. `--from-end` skips lines already in the
  file. `--dry-run` prints the normalised events without sending.
- `--host IP=NAME` is the lab inventory. Host names come only from it; nothing is guessed.
- **Re-sending is safe:** every event id is derived from a hash of its raw line, so a second send gives duplicates,
  not new events.
- **Errors:**
  - 400, 401, 403 or 413: the sender stops and prints why. This is a configuration problem: wrong key, clocks more
    than 5 min apart, address not allowed, or a body too large.
  - Network errors, 429 and 5xx: it waits and retries the same batch.
- The sender must run where the sensor log files can be read and the Mac's address can be reached. How the VMs'
  `eve.json` and `alerts.json` reach it (a shared folder, a copy, or a sender inside a VM with a route to the Mac) is
  the Windows side's choice.

## Normalised event: `cyberstage.range.event.v1`

| Field | Required | Meaning |
|---|---|---|
| `event_id` | yes | Stable id, `[A-Za-z0-9._:/@+-]`, at most 128 characters. The same id twice is a duplicate |
| `t` | yes | Event time, epoch seconds UTC, from the sensor's own time field; at most 300 s in the future |
| `t_native` | no | The sensor's time string, verbatim |
| `sensor` | yes | `suricata`, `wazuh`, `zeek` or `auditd` |
| `sensor_id` | no | Which sensor instance, e.g. `lab-web/suricata` |
| `kind` | yes | `detection` (a sensor rule fired), `observation` (metadata or log record) or `health`. Zeek is never `detection` |
| `event_type` | yes | Native type: `S:<signature id>`, `W:<rule id>`, `Z:<log>`, `suricata:stats` |
| `severity` | no | The sensor's own number (0–15); never imputed |
| `severity_scale` | with `severity` | `suricata_priority` (1 = highest) or `wazuh_level` |
| `src`, `dst` | no | `{ip, port, host}`, any of them null |
| `host` | no | The host the event concerns |
| `description` | yes | Rule or signature text, at most 500 characters, no control characters |
| `raw_ref` | no | `{file, line, sha256}`: where the raw record is on the sensor side |
| `run_id` | no | Exercise label |

Unknown fields, wrong types and control characters are rejected with a reason; nothing is coerced. A batch is
`{"schema": "cyberstage.range.batch.v1", "sender": "<name>", "events": [ ... at most 200 ... ]}`. Valid events in a
batch are stored even when others are rejected; the response lists every rejection with its index and reason.

## Ingest protocol

```
POST /api/v1/range/events
Content-Type: application/json
X-CyberStage-Timestamp: <unix seconds>
X-CyberStage-Signature: sha256=<hex HMAC-SHA256(key, "<timestamp>\n" + body)>
```

| Status | Code | Meaning |
|---|---|---|
| 200 | | `{"label", "accepted", "duplicates", "rejected": [{index, event_id, reason}], "first_seq", "last_seq"}` |
| 400 | `invalid_batch` | Not JSON, wrong schema, empty or more than `max_events_per_batch` events, unknown keys |
| 401 | `signature_missing`, `signature_invalid`, `signature_expired` | No or wrong signature, or the timestamp is more than `max_clock_skew_s` from the Mac's clock |
| 403 | `source_forbidden` | The sender's address is not in `allowed_sources` |
| 404 / 405 | `not_found` / `method_not_allowed` | Any other route or method |
| 413 | `body_too_large` | Over `max_body_bytes` |
| 415 | `unsupported_media_type` | Not `application/json` |
| 429 | `rate_limited` | Over `max_requests_per_second` or `max_events_per_minute`; see `Retry-After` |
| 507 | `spool_full` | `range/spool/events.jsonl` reached `spool.max_bytes`; nothing from the batch was stored |

## Reading it back

`GET /api/v1/range/status` and `GET /api/v1/range/events?after=<seq>&limit=<n>` on the CyberStage API (see
`docs/api.md`). `connection.state` is one of:
- `not_running`: no heartbeat from the listener for 30 s;
- `waiting`: the listener is up, but no batch yet;
- `live`: a batch within `feed.stale_after_s`;
- `stale`: no batch for longer than that.

The page polls every 2 s and shows the newest 200 events.

## Tests

`python -m pytest -q tests/test_range.py` covers the default-off behaviour, every refusal, the limits, the
normalisers, the import separation from the model, and a real loopback round trip through the sender.
`node --test app/test/range.test.mjs` checks the page's labels and that it is read-only.
