# Phase 6 · S6: Model Intelligence redesign

Status: **implemented and verified, awaiting approval.** Nothing is committed, staged, pushed or tagged. S7 has not started.

The Model screen is now an evaluation workspace built only from `GET /model`, plus `GET /status` for which models the server loaded. It has these parts:
- an identity header;
- an architecture flow;
- a nested leave-one-scenario-out (LOSO) method panel;
- a model-set training matrix;
- an evaluation-coverage chart;
- interval plots for the reliability tables;
- a fold comparison;
- a "not served by the API" panel for the research metrics;
- the documented limitations;
- an integrity and provenance section.

The backend, API contract, ML, data, methodology and protected paths are unchanged.

Operational safety: the live e2e now **stops immediately** if any session exists before it runs. It identifies its own session only from its own `POST /sessions` 202 response, and deletes only that session. The session list was empty both before and after this stage's live run (§5).

## 1 What the screen shows, and where every value comes from

| Section | Content | Source |
|---|---|---|
| **Header** | "Random Forest + recency features"; `rf_recency_v1`; status pill; training commit; the precondition, verbatim. Four facts: Model set (9: final + 8 LOSO folds), Targets (one forest each, 8 and 5 classes), Evaluation (186 held-out checkpoints, 8 scenarios, 25 / 50 / 75 % of each step), Integrity (11 SHA-256 recorded, "9 of 9 loaded and hash-checked by the server"). | `model_id`, `status`, `training_commit`, `precondition`, `models`, `targets`, `classes`, `reliability.source`, `reliability.*sha256`; `GET /status` → `models.loaded`. The family name is the model card's (§Model, candidate B), held in a one-entry map with the id as fallback. |
| **How a prediction is made** | Input (alerts before τ) → causal features → one Random Forest per target (served class counts) → **model output: tree-vote share per class**. A "Not a probability" tip carries the served `vote_share_note`. One line keeps model output, ground truth and evaluation results apart. | Structure from `MODEL_CARD.md` §Model (cited on the panel); counts from `classes`. |
| **Nested LOSO validation** | Outer loop, inner loop (indented), outer fit, then evaluation. The counts (8 / 7 / 6, 186) are computed from the response. | `reports/phase3c_nested_validation.md` §1.2, §2 (cited); counts from `models` and `source.rows_used`. |
| **Model set** (fold-model map) | A 9 × 8 matrix showing the scenarios each model was trained on; fold:X holds out exactly X. A Loaded column; the row of the selected table is marked. Explains which model answers a held-out session and which a final session. | `models` (fold:X never saw X, per the model card); `GET /status` `models.loaded`. |
| **Evaluation coverage** | Checkpoints per scenario as bars (24 each, wheeler 18), plus both verification flags. | `source.rows_per_scenario`, `verified_against_fold_models`, `verified_against_labels`, `source.path`. |
| **Reliability by vote-share band** | The existing **selector, unchanged in behaviour** (Final + 8 folds; pressed buttons; focus kept; same note). For each target: an interval plot (dot = accuracy, whisker = served 95 % interval, hollow dot + pill = Small sample) **above the unchanged band tables**, cell for cell. The method caption is unchanged. | `reliability.tables[key].targets`, `method`. |
| **Fold comparison** (robustness) | A Low / Mid / High radio. For each target, one row per table: "All 8" and "Without X". A dashed line marks the All-8 value, and the selected table is marked. The text states that a row shows how much one scenario moves the pooled result, and is **not** that fold model's own test score. | The same served cells. Fold table X pools the other scenarios (`kind: procedure_heldout_other_scenarios`). |
| **Research results not served by the API** | Macro-F1, balanced accuracy, stage-level macro-F1, per-class results, per-scenario results and robustness, each with the document and section that reports it. **No values**: the panel says so. | Static pointers: `MODEL_CARD.md` (served path), `reports/phase3c_nested_validation.md` §3, §4.1–4.4, `reports/phase3b_robustness.md` §2–3, §2.4, `reports/phase3d_robustness.md` §2. |
| **Limitations** | Scope (8 simulated scenarios of one testbed; UNK features elsewhere); the final model has no held-out data; the served vote-share note verbatim; band edges chosen after inspection; intervals approximate with 7–8 clusters; not an attack detector (see the precondition). Links to the model card's §Limitations. | Served text and flags (`vote_share_note`, `bands_chosen_after_inspection`); scope wording from `MODEL_CARD.md` §Limitations. |
| **Artifact integrity and provenance** | The 2 evaluation hashes (reliability artifact, source predictions), then **Model files (9)** in the existing disclosure, then a new **Evaluation method details** disclosure (statistic, band value, interval, resampling, replicates, seed, rounding, evaluation kind). Evaluation rows, build environment, the artifact note (verbatim) and the model-card path follow. All 11 Copy actions are kept. | `reliability.reliability_sha256`, `source.sha256`, `model_files_sha256`, `method`, `build_environment`, `note`, `model_card`. |

**Terminology.** Model output is called "tree-vote share" and always carries "not a probability". Evaluation results are "accuracy per vote-share band on held-out checkpoints, historical accuracy, not a probability". Ground truth is "the annotated attack steps those checkpoints were scored against". No text on the page says confidence, certainty or calibrated (checked). Nothing implies generalisation beyond the 8 scenarios.

**Macro-F1 and balanced accuracy.** These are not hardcoded anywhere. The Chrome checks assert that these values from the model card and Phase 3C report do not appear on the page: 0.623, 0.757, 0.769, 0.654, 0.781, 0.540, 0.700. Four other values (0.800, 0.824, 0.862, 0.797) also occur among the served interval values, so they cannot be used as a test.

## 2 Design decisions

| Decision | Why |
|---|---|
| **The selector is kept exactly**: pressed buttons, Tab between them, Enter or Space selects, focus stays on the chosen button, tablet 4-column and phone 3-column grid with 44 px targets. The figures (matrix row, fold rows) follow the selection. | §2 "Preserve the existing selector and its exact behaviour". |
| **Interval plots are plain HTML** on a fixed 0–1 accuracy scale, not SVG. | Crisp at every width, with no resize handling. Only served values are drawn: an empty band shows "No checkpoints" with no dot, and a missing interval shows no whisker. Each row carries one screen-reader sentence, and the tables stay the full accessible record. |
| **Chart inks**: `--chart-1` for the dots and whiskers (the system's ink series, as on the Replay "now" run), `--chart-2` for the coverage bars and the matrix's trained-on marks, accent for the held-out ring. No status colours are used for evaluation values; Small sample uses the existing warning pill **and** a hollow dot. | A single series needs no categorical hue; colour is never the only signal. |
| **The fold comparison is framed as a leave-one-scenario-out sensitivity view.** | The served fold tables pool the other scenarios. Calling a row "fold model X's score" would be wrong, so the panel text says it is not. |
| **Per-scenario results are not derived** (for example by subtracting fold tables from the final table). | That would create a metric the API does not serve; per-scenario results are pointed to in the research reports instead. |
| **Status-driven redraw**: the screen redraws only when `GET /status` → `models.loaded` changes, or retries after an error. | Keeps focus, scroll and the "Copied" feedback stable under the 30 s status poll. |
| **Copy feedback**: the button shows ✓ "Copied" (or "Failed") for 1.6 s, and the live region announces it, as before. | §7 hash copying. |
| **Shared tooltip clamp**: `components/tip.js` now keeps a bubble inside the `<main>` column as well as the viewport. | The vote-share bubble slid under the fixed sidebar. The change is 3 lines, applies to all screens, and the S5 Replay checks were re-run (58/58). |
| **Model column stays visible on narrow screens**: the matrix scrolls inside its panel (a focusable region with a label) with the Model column sticky. | §10 mobile. The 768 px overflow it caused was found by the checks: hidden screen-reader spans escaped the scroller, fixed with `position: relative`. |
| **Motion**: none added. The screen's entrance is the shell's approved `enter` animation, which is off under reduced motion (checked). | §9 of the design system. |

The SOC collage reference image was never supplied, so the design follows the Phase 6 design system only.

## 3 Changed files (S6)

| File | Change |
|---|---|
| `app/js/views/model.js` | Rewritten view (332 lines): the sections above. Kept unchanged: the selector, `bandTable`, `hashTable`, the `copy:` keys, `filesOpen` state, `keepFocus`, error frame with Retry, retry on the next status poll, "last good data stays visible". |
| `app/js/model/modelscreen.js` | +71 lines, pure functions: `modelFamily`, `modelSet`, `coverage`, `bandPoints`, `foldPoints`, `notServed`. Existing exports unchanged. |
| `app/js/components/interval.js` | **New** (53 lines): `intervalPlot`, `barList`, `sentence`. |
| `app/js/components/tip.js` | Bubble clamped to the content column (3 lines). |
| `app/styles/app.css` | The Model block replaced by the S6 block. The table, hash, disclosure and phone-stacking rules are kept; the old skeleton heights are removed. No shadow, gradient or animation in app.css (the D1/G6 test passes). |
| `app/test/model.test.mjs` | +5 tests: model set, coverage, interval points cell for cell (with empty band and missing interval), fold comparison, the not-served panel carrying no values. |

Not changed: backend, `api.js`, fixtures, theme tokens. Protected paths: `git status --short -- src configs models data results tests scripts docs app/vendor app/fonts` prints 0 lines.

## 4 Test results

| Suite | Result |
|---|---|
| JS unit and regression (`node --test app/test/*.test.mjs`) | **73/73** (68 + 5 new) |
| Python regression (`pytest -q tests`, run alone) | **949 passed, 40 warnings in 549.09s (0:09:09)** |
| Chrome fixture checks (`p6s6/checks.mjs`) | **43/43**, listed below |
| WebKit (`p6s6/wkplan.mjs` harness) | **14/14**: 6 layouts; fold:wheeler selection cell for cell with focus kept; band radio ← → with focus kept; both disclosures and 11 hashes; disclosures survive a re-render; tooltip on focus inside the column; unreachable state; phone 44 px buttons and sticky matrix column |
| Live, read-only (`p6s6/live.mjs`: GET only, no sessions) | **4/4**: dark 1440, light 1440 and dark 390 equal live `GET /model` (11 hashes, final tables) and `GET /status` (9 of 9 loaded); only `GET /model` and `GET /status` sent; live Copy equals the served hash |
| Live end-to-end journey (`p6s6/e2e.mjs`) | **34/34**, including the Model steps (served id, commit, precondition, vote-share note, artifact note). Hard stop on pre-existing sessions; sessions before `[]`, after `[]`. |
| S5 Replay regression after the `tip.js` change (`p6s5/checks.mjs` run as `p6s6/s5checks.mjs`, screenshots to the scratchpad) | **58/58** |

What the 43 Chrome checks cover:
- 6 layouts: themes × 1440 / 768 / 390, with no overflow, no console errors and no API traffic;
- the header equals the response, plus architecture class counts, the model-set matrix, the coverage bars and both verification flags;
- the not-served panel shows paths, not values;
- terminology: every "probability" negated, no confidence or certainty wording;
- the limitations;
- **all 9 selections**: pressed state, focus kept, kind text, both tables cell for cell, both interval plots, and the matrix and fold rows marked;
- selector keyboard (Tab, Enter, Space);
- band radio (← → Home End) with rows equal to the served band in all 9 tables;
- the reference line equals the All-8 value;
- 11 hashes in server order with full values;
- **Copy on all 11**: the clipboard holds the full SHA-256, the button says "Copied", the live region announces it, and the button reverts;
- method details from the artifact;
- disclosure state survives a re-render, and Enter toggles a summary;
- tooltip on focus inside the column, with Escape to dismiss;
- phone 44 px targets and the matrix scrolling in its panel;
- loading (aria-busy, static skeleton hidden from assistive technology), unreachable (Retry keeps focus), not_ready, programming_error, origin_forbidden, and loading at 390;
- reduced motion;
- Overview, Sessions, Replay and Settings still render without errors.

How the e2e was adapted from S5 (`p6s6/e2e.mjs`): if `GET /sessions` lists any session, it prints `STOP …` and exits with code 2 before touching anything. The rest is the S5 copy: the id comes from this run's own `POST /sessions` 202 response, and only that id is deleted.

## 5 Known limitations

- **Macro-F1, balanced accuracy, per-class, per-scenario and robustness results are not shown.** The API does not serve them, so they are named with their documents (§1).
- **Some text is static:** the model-family name, the architecture's stage wording, the nested-loop description and the document pointers come from the model card and research reports. Every number on the page comes from the response.
- **Not tested in WebKit:** the WebKit harness cannot read the clipboard, so Copy is verified in Chrome (all 11 hashes) and live. Safari.app itself was not run.
- **The fold comparison** shows the served band across tables; it cannot show per-scenario scores, which are not served.
- **The status-driven Loaded column** shows "—" until the first `GET /status` answer arrives.
- **Full-page screenshots** at 1440 px show the fixed sidebar ending at the viewport height. This is a capture artefact.
- **The SOC collage reference image** was never supplied.

## 6 Screenshots (`reports/phase6_s6_screens/`, 44 files)

| Brief item | Files |
|---|---|
| Main Model screen | `model_main_{dark,light}_{1440,768,390}.jpg` (full page), `model_top_{dark,light}_1440.jpg`, `live_model_{dark_1440,light_1440,dark_390}.jpg` (live backend) |
| Selected fold models | `model_selected_fold_fox_dark_1440.jpg`, `model_selected_fold_wheeler_dark_1440.jpg`, `model_fold_comparison_low_dark_1440.jpg` |
| Expanded provenance | `model_provenance_expanded_{dark,light}_1440.jpg` (+ `_full`) |
| Artifact hashes and copy | `model_hash_copied_dark_1440.jpg`, `model_mobile_hashes_dark_390.jpg` |
| Mobile layouts | `model_mobile_{header,reliability,fold_comparison,matrix_scrolled}_dark_390.jpg`, `model_mobile_{reliability,matrix_scrolled}_light_390.jpg` |
| Tooltip | `model_tooltip_vote_share_dark_1440.jpg` |
| Loading and error states | `model_state_loading_dark_{1440,390}.jpg`, `model_state_{unreachable,not_ready,programming_error,origin_forbidden}_dark_1440.jpg` |
| WebKit | `wk_model_{dark,light}_{1440,768,390}.png`, `wk_model_selected_wheeler_dark_1440.png`, `wk_model_provenance_dark_1440.png`, `wk_model_tooltip_dark_1440.png`, `wk_model_unreachable_dark_1440.png`, `wk_model_matrix_dark_390.png` |
