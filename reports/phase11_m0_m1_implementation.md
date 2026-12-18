# Phase 11: M0 and M1 implementation, M2 feasibility research

**Date:** 2026-12-18. **Status:** M0 and M1 implemented and verified; M2 documented. **Not started:** M3 or later.
**Nothing was staged, committed, pushed, reset, cleaned or stashed.** Evidence (screenshots, logs, the browser e2e
script) is in `reports/phase11_m0_m1_screens/`.

## 1. Action needed from you: restart the API

The running API (pid 37217, started 10 Dec) is the **old code**. I did not restart it, as instructed. Until you
restart it, the updated page sends `precondition` and the old server answers **400 (unknown key)** to every live
prediction and timeline. Fixture mode (`?fixtures=1`) and all tests use the new code.

## 2. Bugs fixed, with reproduction and the test that proves each fix

| ID | Before (reproduced in the audit) | Fix | Proving tests |
|---|---|---|---|
| D-1 | Settings promised "backup and restore on the Dossiers page"; the page had no such control (`p11/dosbk.mjs`: controls `[]`). | Settings now names the real controls: "Export backup and Import backup on the Dossiers page", and the Investigations equivalent. | `phase11.test.mjs` "D-2 and D-1: the Dossiers page has the backup controls Settings now describes"; e2e "D-1 Settings points at Export backup / Import backup on the Dossiers page" |
| D-2 | No portable dossier file; clearing site data lost every dossier (audit e2e check failed). | `exportDossiers` / `importDossiers` in `app/js/dossiers.js` (kind `cyberstage.dossiers`, v1). Import validates the whole file first, refuses corrupt, foreign or damaged files and any import over the 4 MB cap with "Nothing was imported", never overwrites an existing dossier, and reports added and skipped counts. Dossiers page: Export backup, Import backup. | 4 unit tests (round trip, no overwrite, corrupt/foreign/damaged, 4 MB cap); e2e: export → clear storage → reload (list empty) → import → stored dossiers deep-equal to before; corrupt file refused and nothing changed |
| G-1 | No Previous event control (`transport.prevEvent` existed, unbound). | "Prev event" button (`sim-prev-ev`), and the `,` / `.` keys on the playback toolbar. At the start it stays at 0 and says "No earlier event: this is the start of the run." | Unit: walks back over every event time; binding test. e2e: 10 real presses after 10 Next event, every press moved time back (306 → 234 → … → 3 → 0); key `,` after `.` (3 → 0) |
| G-2 | Previous stage did not exist anywhere. | `prevStageTime` (player), `prevStage` (transport), "Prev stage" button (`sim-prev-stage`), `N` key. Goes to the start of the stage under way, then each earlier stage, then 0, then says "No earlier attack stage: this is the start of the run." | Unit: walk over the order-a stage starts [300, 1585, 1825.4, 2544.8, 2791.9]; inverse of Next stage at every start. e2e: 2792 → 2545 → 1825 → 1585 → 300 → 0, then the message |
| R-1 | The service predicted with confident vote shares outside attack steps (russellmitchell: 0.862 and 0.872 at ¼ and ½ of the recording). | **Declared precondition** (your choice): every prediction and timeline request must carry `precondition: {attack_step_in_progress: true, declared_by: "analyst" or "orchestrator"}`. Missing → **422 `precondition_not_declared`**; `false` → **422 `precondition_not_met`**; malformed → **400**. All three fail before any model call. **History gate:** if τ minus the first alert is under the predictor's own recency window (7,200 s), the result is `status: "refused"` with warning `backend.insufficient_history` and evidence (alerts before τ, span, required span, ignored future alerts); the model is not called. In a timeline each τ is refused separately and the job completes. No alerts before τ: the existing `abstained` result, unchanged. UI: an unticked checkbox "An attack step is in progress at τ"; Predict and Run timeline send nothing until it is ticked; a refused result shows "Refused" and the reason, never a prediction. | `tests/test_backend_precondition.py`, 8 tests (17 cases): not declared → model never called (call counter); not met; 10 invalid forms → 400; a declared prediction is unchanged, deterministic, and the audit log records the declaration; the gate refuses without a model call; timeline statuses `[abstained, refused, refused]`; the gate boundary is exact and causal; **R-1 reproduction on raw russellmitchell** (τ 1642809289 undeclared → 422; first alert + 3,600 s → refused). Frontend: 3 unit tests; e2e: 0 requests without the tick, 1 request carrying the declaration with it, refused screen shows "Refused … The model was not asked." |

**What R-1 does and does not do.** The service now refuses when the caller does not declare that an attack step is
under way, or when history is too short. It cannot *detect* whether an attack is in progress: the declaration is the
analyst's (or a future orchestrator's) statement, recorded in the response envelope (`precondition_declaration`) and
in the audit log. Saying more would claim a detector the project does not have.

**Model and research boundaries.** `src/predict/predictor.py`, the feature pipeline and every hash-pinned file are
untouched. The gate sits in `src/backend/service.py`, before the model call. All 186 evaluation checkpoints have at
least 270,895 s of history, so the gate never refuses a validated checkpoint. Re-recorded fixture results are
identical apart from the added `precondition_declaration`.

## 3. M1: visual refinement

Same identity (dark premium, glass sidebar, globe), refined:

- **Gradient:** the ambient background is reduced to one radial field at 6 to 7 % opacity. No other gradients are
  added (the subnav fade is a mask).
- **Glass sidebar:** blur 12 px, saturation 120 %, more opaque tint, no floating shadow, no logo glow.
- **Glow:** removed from resting buttons and the active rail item. It now appears only on hover or focus of the
  primary actions (Predict, the Prediction home action, Start/Pause).
- **Typography and density:**
  - one shared title row (h1 28 px, 22 px on phones, with badge and source line);
  - lead text 15 px;
  - one card radius and one control radius everywhere;
  - tighter HUD and gaps;
  - the 1–3 numbering removed from Data Integrity cards.
- **Empty cards and gaps removed:**
  - Overview: status and actions are merged into one card, and the four tiles share one divided card;
  - Investigations: the chooser comes first, and "How an investigation works" is a collapsible 10-step list;
  - the long map note is now a compact legend plus "About this map".
- **First action above the fold at 1440×900:**
  - Simulation: Start at y ≈ 780 (before, the transport began at y ≈ 800 under a long note);
  - Prediction: "Open the replay" at y ≈ 327;
  - Investigations: the chooser first.
- **Prediction screen:** "Ready to replay" rows, an eight-scenario status list (Ready / Loading / Not loaded, from
  the API), and an aside covering input, output and the precondition, plus the last prediction in this tab.
- **Network and attack map:**
  - an attack-stage strip (done / now / planned, with times);
  - arcs end at the node rim with direction arrows;
  - flows aggregated per direction, with width by count and an "n×" label;
  - dashed "attacker contact" lines and a ring on reached hosts;
  - a "Now · step N of M" callout;
  - SVG text sized in viewBox units, so labels are readable (before, about 7 px);
  - phones: the stage strip scrolls inside its own row.
- **Mobile subnav:** the active tab scrolls into view, and the row fades at the edge when it overflows.

### Screenshots

`reports/phase11_m0_m1_screens/`:
- `before/` and `after/`: 9 routes × 3 widths (1440, 768, 390) × 2 themes, 54 each;
- `scene_before/` and `scene_after/`: the map at three moments mid-attack.

`after/` was taken after the last CSS change. All 54 after-shots have exactly one h1, no horizontal overflow and no
page errors.

### Design inspector, before → after (all seven inspected screens)

| Screen | Removed | Remaining |
|---|---|---|
| Simulation | button-fx, heavy-shadow, radius-mix, ragged-row, app-title-size | gradient, covered-text, below-fold, heavy-borders |
| Investigations | button-fx, heavy-shadow, radius-mix, below-fold, panel-void, app-title-size | gradient, covered-text, ragged-row, heavy-borders |
| Model | button-fx, heavy-shadow, radius-mix, icon-chips, app-title-size | gradient, covered-text, edge-text, heavy-borders |
| Overview | button-fx, heavy-shadow, panel-void, app-title-size | gradient, covered-text, heavy-borders |
| Data Integrity | button-fx, heavy-shadow, app-title-size | gradient, covered-text, heavy-borders |
| Dossiers | button-fx, heavy-shadow, app-title-size | gradient, heavy-borders |
| Prediction | (no before run) | gradient, covered-text, edge-text, heavy-borders |

What the remaining findings are:
- **gradient:** the one approved ambient field.
- **covered-text (768):** the sticky top bar passes over scrolled headings, which is intended.
- **edge-text (390):** the subnav tab row, which scrolls sideways and fades at the edge.
- **below-fold (Simulation 1440):** the scene, transport and guide are on screen 1; the feed is below.
- **ragged-row (Investigations 1440):** the chooser grid against the selected-scenario panel (161 px).
- **heavy-borders:** a warning only.

A one-off `no-title` on Model was a timing flake: the h1 is present, and two re-runs were clean. Full list:
`inspector_before_after.txt`.

## 4. Test results

| Suite | Result |
|---|---|
| JS unit (`node --test app/test/*.test.mjs`) | **143 / 143 pass** (includes 12 new in `phase11.test.mjs`) |
| New backend regression (`tests/test_backend_precondition.py`) | **17 / 17 pass** |
| Full Python suite (`pytest -q tests`, run with the API idle) | **966 passed**, 0 failed (40 warnings; 9 min 28 s). The audit log did not grow during the run. |
| M0 browser e2e (`m0_e2e.mjs`, fixture mode) | **15 / 15 pass**, no uncaught exceptions |
| Interaction suite 1440 and 390 (touch) | **0 failures** in both |
| Responsive sweep: 20 routes × 320/390/768/1024/1440 | **100 / 100 dark, 100 / 100 light** (one h1, no overflow, no errors) |

**One regression found and fixed during verification.** At 390 px the new stage strip pushed Home and Simulation to
429 px wide. The cause was an absolutely positioned screen-reader label escaping its scroller. Adding
`position: relative` to `.sim-stg` brought the width back to 390; both the sweep and the shots confirm it.

## 5. Model checksum verification

- `models/rf_recency_v1/manifest.json`: **all 9 model files (final + 8 folds) match their SHA-256**.
- 60 of 62 data, config and source hashes match.
- The two that do not, `src/predict/artifacts.py` and `src/predict/config.py`, are **pre-existing**. Commit 75a6173
  (Stage 4.4) edited them after training, neither has working-tree changes, and neither is in `INFERENCE_SOURCES`.
- `Predictor.load()` succeeds.
- `git diff` on `src/features src/sequence src/training src/models src/data src/preprocessing src/predict configs
  models` is **empty**.
- No new file under `configs/`: `phase3d.py` hashes `configs/*.yaml`, so the lab template is in `lab/`.

## 6. Session preservation

- `GET /api/v1/sessions` returned `[]` before and after (read-only GET).
- All browser checks used fixture mode in throwaway browser profiles. No live session was created, selected or
  deleted in M0/M1.
- Both servers are untouched: pid 37217 (API) and pid 37219 (static), both started 10 Dec.

## 7. Exact files changed

**Backend (R-1):**
- `src/backend/schemas.py`
- `src/backend/service.py`
- `src/backend/app.py`
- `src/backend/settings.py`
- `docs/api.md`

**Backend tests:**
- `tests/test_backend_precondition.py` (new)
- `tests/test_backend_sessions.py`
- `tests/test_backend_predictions.py`
- `tests/test_backend_overlay.py`
- `tests/test_backend_activity.py`
- `tests/test_backend_hardening.py`
- `tests/test_backend_docs.py`
- `tests/test_frontend_fixtures.py`

**Frontend M0:**
- `app/js/dossiers.js`
- `app/js/views/dossiers.js`
- `app/js/views/settings.js`
- `app/js/sim/player.js`
- `app/js/sim/transport.js`
- `app/js/views/simulation.js`
- `app/js/api.js`
- `app/js/components/declare.js` (new)
- `app/js/views/judge.js`
- `app/js/views/replay.js`
- `app/js/model/prediction.js`
- `app/js/model/errors.js`
- `app/js/dossier/build.js`
- `app/js/views/workspace.js`

**Frontend M1:**
- `app/styles/theme.css`
- `app/styles/app.css`
- `app/styles/components.css`
- `app/js/components/title.js` (new)
- `app/js/views/investigations.js`
- `app/js/views/overview.js`
- `app/js/views/integrity.js`
- `app/js/views/evidence.js`
- `app/js/views/judge.js`
- `app/js/sim/topology.js`
- `app/js/sim/scene.js`
- `app/js/views/simulation.js`
- `app/js/shell.js`

**Frontend tests:**
- `app/test/phase11.test.mjs` (new)
- `app/test/replay.test.mjs`
- `app/test/phase10.test.mjs`
- `app/test/theme.test.mjs` (adds the "11 approved (M1)" effect note)

**Fixtures:** `app/test/fixtures/` re-recorded with `FRONTEND_FIXTURES_WRITE=1` (your approval).
- New prediction files: `…_b70939d0`, `…_40703d37`, `…_79802ffd`.
- New timeline file: `timelines_fc898a4c`.
- New state files: `state_insufficient_history__…_79802ffd`, `state_invalid_input__…_79802ffd`,
  `state_job_queue_full__…_fc898a4c`.
- Six superseded fixture files deleted (old hashes `28c541b3`, `54b49948`, `1e3dddac`, `bab14117`, and two state
  files).
- Other fixture files were rewritten by the recorder with unchanged results.

**M2 (documentation only):**
- `reports/phase11_m2_virtualisation_feasibility.md`
- `lab/range.example.yaml` (read by nothing)

**This report and evidence:** `reports/phase11_m0_m1_implementation.md`, `reports/phase11_m0_m1_screens/`.

## 8. M2: feasibility result (no installs)

See `reports/phase11_m2_virtualisation_feasibility.md`.
- **Recommendation:** spike **UTM (QEMU backend) first**, with **VMware Fusion Pro** as the fallback.
- **Fusion is stronger** on CLI snapshots (`vmrun snapshot` / `revertToSnapshot`) and documented subnet control.
- **UTM's weak points:**
  - no snapshot command in `utmctl` in any source found, so snapshots go through `qemu-img` with the VM off, on
    uncompressed qcow2;
  - `utmctl` is documented only by third parties.
- **Fusion's open risk:** no source confirms macOS 27 support.
- **Both** need the host pf anchor, because host-only networking gives the host an address on the lab bridge.
- **Storage:** everything goes under `/Volumes/<LAB_SSD>/cyberstage-lab/`. M3 must refuse unless the volume is
  mounted, APFS, not the boot volume, and has at least 100 GiB free.
- **Sizing:** worst case about 65 GB. Recommended drive: at least 250 GB, APFS, 10 Gbit/s or Thunderbolt.

## 9. Remaining limitations

- **API restart needed** (section 1). Live predictions fail until then.
- **The declaration is not detection.** R-1 enforces a stated precondition and a history minimum. It cannot know by
  itself whether an attack step is under way.
- **The history gate uses the predictor's own 7,200 s window** by default. It is a backend setting, not in YAML.
- **Inspector findings** listed in section 3 remain, each explained.
- **Prediction-screen scenario states** depend on what the API reports. In fixture mode Santos shows "Loading" from
  the recorded fixture.
- **Not run:** a screen reader and real mobile devices (Safari is not allowed; Firefox is not installed). Responsive
  checks used Chromium emulation.
- **M2's four pass/fail spike questions** need an installed hypervisor and wait for M3 approval and the external SSD.
