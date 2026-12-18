# Phase 7: Judge Experience and UI Transformation

Date: 2026-12-14 · Branch `main` · HEAD `2205674` (no commit made) · Base: Phase 6 S7/S8 working tree

This report covers Phase 7 of the dashboard (`app/`). It adds a guided **Judge Mode**, which is now the default, and
keeps every earlier screen as **Analyst Mode**. It also redesigns the sidebar and the palette in both themes. No
backend, API, ML, dataset or research file changed (§17). Nothing was staged, committed or pushed.

---

## 1. Original assessment

At the start of Phase 7, CyberStage had five screens: Overview, Sessions, Attack Replay, Model Intelligence and
Settings. They were built in Phases 5–6 and refined in S7/S8. The screens were correct and well tested: 73 JS tests,
949 pytest tests, and per-stage Chrome and WebKit checks. They were, however, built for an analyst who already knows
the project.

| Area | Finding before Phase 7 |
|---|---|
| Entry point | The Overview: an integrity and telemetry dashboard. A first-time viewer sees panels, not a story. |
| Purpose | Nowhere on screen does it say that CyberStage predicts the *next* step of an attack already in progress, and is neither a detector nor a blocker. |
| Demo path | Showing a prediction took four screens and about ten decisions (Sessions → Start → form → wait → Open replay → choose τ → Predict). |
| Replay | Dense by design: the timeline, model-output band, ground-truth overlay, evidence, warnings and audit inputs all on one page. Correct for analysis, too much for a 90-second explanation. |
| Results | The research results (macro-F1, LOSO) lived in `reports/`. The Model screen says that the API serves no evaluation metric, and does not show them. |
| Explanation | The vote share was explained accurately but in technical terms; no screen explained a prediction in plain words. |
| Visual | A graphite dark theme with an electric-blue accent: consistent, but closer to an admin console than a "command platform". |

## 2. `attack.py`: investigation and decision

**Finding: no `attack.py` exists.** I searched for it:

- `find . -iname "*attack*.py"` in the project, excluding `.git`: no match.
- `find ~ -iname attack.py`, excluding `~/Library`: no match.
- The dataset archive lists 16 files, none of them `.py`.

The name appears only in the Phase 5 reports, always as a **paused, separate workstream**:

- `phase5_2_sessions.md:222` and `phase5_3_replay.md:287`: "The paused `attack.py` / live-telemetry investigation: untouched".
- `phase5_2_implementation_plan.md:230` and `phase5_3_implementation_plan.md:320`: "a separate workstream; nothing for it was written".
- `phase5_4_model.md:338`: "No file named `attack.py` (or `attack*.py`) exists in the project".

**Decision: no integration and no file created.**

- Context: the brief asks for a decision about `attack.py`'s role. The file does not exist.
- Rejected alternative: writing one, for example to "generate" or "simulate" attacks for the demo. That would:
  - invent attack events (forbidden by CLAUDE.md);
  - add an unreviewed live-telemetry path;
  - fall outside "do not silently change the research question".
- Consequence: the demo uses the existing, verified path. It replays recorded AIT-ADS scenarios through `POST /sessions`, then predicts on that session with `POST …/predictions`. Every alert on screen is a recorded alert.
- If the live-telemetry workstream resumes, it needs its own plan and approval.

## 3. Information architecture

```
CyberStage
├── Judge Mode (default: "/", "#/judge/<stage>")        guided, five stages, Back / Next on every stage
│   1 intro     Project overview          what it is / is not; OBSERVE → ANALYSE → PREDICT; model + data facts
│   2 scenario  Attack scenario           8 scenarios; raw log lines vs alerts; reuse or start a held-out session
│   3 replay    Attack replay             observed vs hidden telemetry; τ; one explicit Predict
│   4 explain   Prediction explained      the last prediction of this tab, in plain words
│   5 results   Model performance         documented research results, each with its source
└── Analyst Mode ("#/overview", "#/sessions", "#/replay/<sid>", "#/model")   unchanged screens
    Settings ("#/settings")               shared by both modes
```

- **Routing** (`app/js/routes.js`):
  - `DEFAULT_ROUTE` is `"judge"`. An unknown stage falls back to `intro`.
  - `modeOf(name)` returns `judge` for the Judge route and `analyst` for every other route.
  - A malformed replay id (`#/replay/not-a-session`) still goes to the Overview, as before Phase 7.
- **Mode state:**
  - The shell sets `<html data-mode>` on every route.
  - The sidebar shows the current mode's navigation.
  - The breadcrumb shows the mode and the stage (e.g. "Judge Mode · Attack replay").
  - The document title follows the route (e.g. "Judge Mode: Attack replay · CyberStage").
- **Judge session:**
  - The session chosen in stage 2 is kept per tab in `sessionStorage` (`nsr.judge.sid.v1`, `app/js/judgestate.js`).
  - Only a well-formed id is stored or read back.
  - A session that has gone (expired, deleted, server restarted) drops the id and sends the judge back to stage 2.
- **Judge prediction:**
  - Stage 4 reads the tab's last prediction from memory (`lastprediction.js`, introduced in Phase 6).
  - Nothing about a prediction is stored on disk or in browser storage.

## 4. Judge Mode

Implementation: `app/js/views/judge.js` (view) and `app/js/model/judge.js` (pure content).

**Shared frame:**
- A five-step progress bar at the top, made of links: the current step is marked, earlier steps are shown as done.
- A sticky glass footer with the previous stage, "Step n of 5" and **Next: <stage>**. The last stage offers "Open Analyst Mode".
- From any stage, the judge always has one obvious next action.

| Stage | What the judge sees | Where every fact comes from |
|---|---|---|
| 1 Project overview | Headline "Predicting an attacker's next move"; tags *Predicts the next step of an attack in progress*, *Not an attack detector*, *Does not block or stop attacks*, *Runs offline on recorded data*; the problem / why cards; OBSERVE → ANALYSE → PREDICT; Model · Dataset · Validation facts | Model family and id from `GET /model` (`modelFamily`); class counts from `GET /model` `classes`; scenario count from `GET /scenarios`; method text from `MODEL_CARD.md` (windows 10 s / 1 min / 5 min / 15 min, recency horizon 2 h, 500 trees) |
| 2 Attack scenario | Eight scenario cards: Wazuh and AMiner **raw log lines**, file state, the number of documented attack steps. A detail panel shows the documented action order ("reference only, never shown to the model"), raw log lines read vs **alerts after de-duplication** (per detector), and **Replay this attack**, or **Start a session for X** when none exists. | Cards from `GET /scenarios` + `GET /sessions` (the list, which does not extend any session's TTL); raw lines and alerts from the session view's `integrity.files[*].lines` and `data.alerts_by_source`; action order from `attack_label_mapping.md §2.1` |
| 3 Attack replay | Context chips: "Held-out model fold:X: never trained on X", alert count, time span. Legend zones **Observed · sent to the model** and **Hidden from the model**. The telemetry strip in *observed-only* mode, with τ halfway. τ step buttons, a large **Predict the next step** button, a three-step how-to, and the answer: next action (with a plain sentence), the next new stage, vote shares ("not a probability"), alerts used vs ignored, and **Explain this prediction**. | `GET /sessions/{sid}`, `GET …/activity`, and `POST …/predictions` with `{tau}` only. Nothing predicts on open or when τ moves. |
| 4 Prediction explained | The verdict (action and the next new stage, with the server's consistency sentence); **How strongly the trees agree** (top-5 vote-share bars, the agreement sentence, the server's exact note in a disclosure); **What the model looked at** (alerts before τ, ignored after τ, detectors seen, history, model and whether it saw this scenario); **How the model decides** (count / remember / vote); **How often answers like this were right before** (held-out reliability band) | Only the one remembered response, plus the method text from `MODEL_CARD.md`. The page says that the server does not explain individual predictions. |
| 5 Model performance | A "research results, not live API answers" note. Headline **0.757** next-action macro-F1 at 50 % [0.68–0.81]; balanced accuracy 0.781; next-stage macro-F1 0.824; majority baseline 0.025. A LOSO diagram; the comparison with simpler approaches, with 95 % interval lines; the two metrics in plain words; the 25 / 50 / 75 % trend; strengths, weaknesses, limitations; per-action F1 in a disclosure | Constants in `model/judge.js`, each carrying its report and section (table in §9). The API serves no metric, and the screen never claims it does. |

**Wording decisions:**

1. **Vote share.** Shown as "On average, the 500 decision trees put 65 % of their weight on this answer. That is agreement among the trees, not the chance that the attacker will do it." This is the mean of the 500 trees' class probabilities. Nothing on screen calls it a probability, confidence or certainty.
2. **Next stage.**
   - The served `next_stage` target is the next *different* stage (`src/predict/predictor.py`, `implied_next_stage`). Its classes never include RECON.
   - A first draft labelled it "the stage this action belongs to". That is wrong: for `service_scans`, it would have implied RECON.
   - All labels now read **"Next new stage" / "The next new stage the attack will enter"**, with the note "The stage of the next action; when that action is a scan (reconnaissance), the first stage after the scans".
3. **No feature importance and no causes.**
   - The model card's impurity importances are global, and the card says not to use them per prediction. Judge Mode shows none.
   - The weaknesses list cites only the documented causes: the 4 : 4 wpscan/dirb split, and missing in-step evidence / time-window labels.
   - A Chrome check confirms that the explanation page contains no "importance", "because the attacker", "caused by" or "confidence of".
4. **Stage colours were not used.**
   - Five categorical stage hues would have competed with the detector series (blue, magenta, neutral) and with the reserved status colours.
   - Each step's stage is named in text instead; the cards show neutral step dots.
5. **Default τ.**
   - τ opens halfway through the session, so the hidden part is visible at once. End moves τ to the end of the session (`t_last + 1 s`).
   - With fixture data, only τ = end has a recorded prediction. Predicting elsewhere shows the "fixture: read-only" error frame, which is the intended fixture behaviour.

**Session handling:**
- Stage 2 reuses a **ready held-out** session when one exists, and otherwise starts one with `{scenario, model: "held_out", on_error: "raise"}`. Starting records the recipe like the Sessions screen does, and polls only the page's own new session.
- A scenario that has only a final-model session gets a held-out session instead: the final model was trained on that scenario, and the page says so.
- **Judge Mode never deletes a session.** There is no delete control anywhere in it (enforced by a unit test).

## 5. Analyst Mode

- Every Phase 5–6 screen is unchanged in behaviour: Overview, Sessions, Attack Replay, Model Intelligence and Settings.
  - They are reached through the mode switch or their URLs.
  - The Overview is the Analyst home: the mode switch opens it, and malformed replay links still land there.
- Judge Mode reuses the existing services and components instead of duplicating them:
  - `api.js`;
  - the telemetry strip (`components/strip.js`), with a new `observedOnly` option that omits the model-output band and the ground-truth overlay. The default path is unchanged; the Analyst Replay still draws both;
  - `predictionView` / `resultState` (`model/prediction.js`);
  - `tauRange` / `clampTau`;
  - `lanes` / `pickBinS` / `binLabel`;
  - `errorFrame`;
  - `rememberRecipe`;
  - `rememberPrediction` / `lastPrediction`;
  - `modelFamily`.
- Analyst regression results are in §13.

## 6. Visual transformation

The palette tokens changed in `app/styles/theme.css` (both themes). The dark block and its no-JS copy are still identical (tested).

| Token | Dark before → after | Light before → after |
|---|---|---|
| ground / ground-2 | `#0a0c10` / `#0e1116` → **`#07090d` / `#0b0e13`** (obsidian) | unchanged |
| surface / raised / active | `#13171d` / `#1a1f27` / `#232a34` → **`#11151c` / `#181d26` / `#212833`** | unchanged |
| accent (= `--hue`, `--chart-3`) | `#4d8dff` → **`#3cc8ee`** (electric cyan); ink `#03141b` | `#0a5cff` → **`#0866b8`** (deep cerulean: cyan fails contrast on white) |
| new: `--ice`, `--violet`, `--violet-soft`, `--accent-soft`, `--accent-line` | `#b4dcff`, `#a993ff`, … | `#2f5f8f`, `#5b43c9`, … |
| ambient fields | blue / cyan / deep → **cyan / violet / deep** | same change, lower alpha |

- **Unchanged:**
  - Detector series (Wazuh `#4d8dff`, AMiner `#d468b8`, Suricata `#8f9bad` in dark). They were re-validated against the new surface with the dataviz validator, in lane order:
    - Wazuh ↔ AMiner passes all checks: CVD ΔE 10.5, normal-vision ΔE 21.7, contrast ≥ 3.
    - Suricata ↔ Wazuh passes CVD (ΔE 14.0) and normal vision (ΔE 15.5). Suricata alone trips the chroma floor, because it is neutral on purpose; this is the same as the S5 record.
  - Status colours, typography (Geist / Geist Mono) and radii.
- **Roles:**
  - Cyan marks the interactive path and "observed": CTAs, τ steps, the current step, the observed zone, the selected-model bar.
  - Violet marks **model output**: predicted-answer rules, the top vote bar, the Predict icon in the flow.
- **Judge density:**
  - Display type is 30–52 px for titles, the body is 15–17 px, and cards have 24 px padding.
  - There is one primary action per stage: Next / Replay this attack / Predict / Explain.

## 7. Sidebar and navigation

- **Mode switch:**
  - A two-option segmented control at the top of the sidebar (Judge / Analyst, with icons).
  - The active mode has `aria-current="true"` and a cyan ring.
- **Judge navigation:**
  - "Presentation · 5 steps": an ordered list of numbered steps joined by a vertical rail.
  - The current step has `aria-current="step"` and a filled cyan number.
- **Analyst navigation:** the existing groups (Monitor / Investigate / Model & data).
- **Mode change:** the incoming group fades in (`enter`, 180 ms).
- **Both modes:** Settings and Collapse stay in the foot.
- **Responsive:**
  - ≥ 1101 px: expanded, or a collapsible 68 px rail. In the rail, the mode switch stacks and steps show only their numbers, with the existing hover/focus tooltips (`data-label`, e.g. "3 · Attack replay").
  - 641–1100 px: the rail by default, and a drawer from the header menu button. The drawer keeps the S2 behaviour: inert background, Escape/scrim close, focus returns to the button.
  - ≤ 640 px: a drawer only.
- **Brand:** the brand link now leads to `#/judge/intro`.
- **Breadcrumb:** it now truncates with an ellipsis instead of pushing the header actions. WebKit showed a 4 px overflow at 390 px before this fix (§11).

## 8. Animation and glass

All effects live in `theme.css`. Each carries the note "Phase 7 approved (J1)", matching the brief's Part 4 approval.

| Effect | Where | Fallbacks |
|---|---|---|
| Glass (blur 18 px, saturate 150 %) | The sticky Judge footer, joining the existing glass header, menus and dialogs. Data panels stay solid. | Opaque without `backdrop-filter`, under reduced transparency, and in forced colours |
| Light | Active mode and active nav item (cyan glow); Predict button (soft ring); selected scenario card; hero radial field; hairline elevation on Judge cards | None in forced colours |
| Stage entrance | `jg-in`: opacity + 8 px rise, 260 ms; children staggered 0 / 40 / 80 / 120 ms | Off under `prefers-reduced-motion` (vendor rule) and Settings → Motion: Reduced (checked) |
| Mode switch | The navigation group fades in (`enter`) | Same |
| Vote bars | `jg-grow` (scaleX, 520 ms), once, on the explanation page only | Same |
| Hover / press | Colour transitions 140 ms; press `translateY(1px)` (existing tokens) | Same |

- Nothing loops, apart from the existing loading spinner.
- Every keyframe animates only `transform` / `opacity` (tested).
- `app.css` contains no gradient, shadow or blur (tested).
- Comparison and checkpoint bars have no grow animation. In full-page captures, bars below the fold were caught at scale 0. Static bars are robust, and still clear.

## 9. API and research-data mapping

**Live (served):**

| On screen | Source |
|---|---|
| Model family / id / status, number of action and stage classes | `GET /model` → `model_id`, `status`, `classes.next_action` (8), `classes.next_stage` (5) |
| Scenario list, raw Wazuh / AMiner line counts, file presence | `GET /scenarios` → `scenarios[].files[*].lines / present` |
| Existing sessions (reuse) | `GET /sessions` (the list; does not refresh TTL) |
| Raw log lines read, alerts after de-duplication, per detector | Session view → `integrity.files[*_wazuh.json, *_aminer.json].lines`, `data.alerts`, `data.alerts_by_source` |
| Held-out model key / in-sample flag | `model.key`, `model.in_sample` (session) and `model_selection` (prediction) |
| Telemetry strip | `GET /sessions/{sid}/activity?bin_s=…` |
| Next action, next new stage, vote shares, alerts used / ignored, detectors seen, history span, consistency, server note, held-out reliability band | `POST /sessions/{sid}/predictions {tau}` → `result.prediction`, `result.confidence.*.top_vote_share`, `result.distribution`, `result.evidence`, `result.consistency`, `result.confidence.note`, `result.confidence.heldout_reliability` |

**Documented research results** (constants in `app/js/model/judge.js`; each source shown on screen):

| Figure | Value | Source |
|---|---|---|
| Next-action macro-F1 at 25 / 50 / 75 % | 0.623 [0.540, 0.700] / **0.757 [0.677, 0.812]** / 0.769 [0.684, 0.831] | `phase3c_nested_validation.md §4.1` = `MODEL_CARD.md` expected performance |
| Balanced accuracy, next action | 0.654 / 0.781 / 0.797 | `phase3c_nested_validation.md §4.2` |
| Next-stage macro-F1 | 0.800 / 0.824 / 0.862 | `phase3c_nested_validation.md §4.4` |
| Majority baseline / transition baseline at 50 % | 0.025 / 0.096 | `phase3_experiments.md §5.1 / §5.2` |
| RF on window counts only at 50 % | 0.525 [0.438, 0.594] | `phase3c_nested_validation.md §4.1` (A original) |
| Per-action F1 / recall at 50 % | e.g. wpscan 0.31 / 0.25, privilege_escalation 0.55 / 0.38, cracking 1.00 | `phase3c_nested_validation.md §4.3` |
| Per-scenario macro-F1 at 50 % | fox 0.54 … harrison / shaw / wardbeck 0.83 | `phase3c_nested_validation.md §3` |
| Action order per scenario | basic / dirb-first; wheeler without cracking | `attack_label_mapping.md §2.1` |
| 62 checkpoint steps, 8 scenarios, 8 actions, 186 held-out checkpoints | | `phase3c_nested_validation.md`; `MODEL_CARD.md` |

A unit test reads `MODEL_CARD.md` and checks that every macro-F1 value shown is in it. It also checks that every
cited source file exists, and that the selected comparison row equals the headline.

## 10. Screenshot inspection

- **Folders:**
  - `reports/phase7_judge_experience_screens/before/`: 44 shots. These are the S7/S8 "after" set, i.e. the UI as it stood before Phase 7. Judge Mode did not exist then, so it has no "before".
  - `…/after/`: 72 shots in fixture mode.
- **What the "after" set covers:**
  - Judge stages at 1440 / 1024 / 768 / 390 in dark, and 1440 / 390 in light.
  - Replay with a prediction; the explanation; a scenario without a session.
  - Empty states (no prediction, no session).
  - All five Analyst screens in both themes.
  - The Judge and Analyst drawers, the collapsed rail, and the tablet rail.
  - Loading and unreachable states.
- **Every shot:** 0 px horizontal overflow and no console error.

| Found while inspecting | Fix |
|---|---|
| Cards and sections pushed down by the page-wide `section + section { margin-top: 48px }` | `.jg section + section { margin-top: 0 }`: Judge spaces with grid gaps |
| Comparison and checkpoint bars empty in full-page captures (bars below the fold caught at scale 0) | Grow animation kept only for the vote bars |
| Phone: "What the model looked at" squeezed its labels to one word per line | Single column at ≤ 640 px; values wrap |
| Phone: footer labels clipped ("ext: Model performance") | Short labels on phones ("Back", "Next: Performance") |
| Phone: a wrapped tag overflowed its fixed 34 px pill | `min-height` with vertical padding |
| Phone / tablet: the selected scenario's details sat below eight cards | Selecting a card scrolls the details into view (instant under reduced motion) |
| Light theme: "Drag the white line" (the line is dark there) | "Drag the τ line" |
| Unreachable API: the error frame squeezed into one card column, next to an empty detail panel | The detail panel is hidden; the error spans the width |
| "Next stage" read as the stage of the next action | Corrected to the next *new* stage (§4) |

- **Capture artifact (not a defect):** full-page captures render the sticky footer and the 900 px sidebar at the viewport position, mid-page. In a browser, both stay pinned.

## 11. Responsive validation

| Check | Result |
|---|---|
| Chrome: 5 stages × 1440 / 1024 / 768 / 390 (seeded session) | 0 px overflow; no footer button clipped (`checks.mjs` §12) |
| Chrome: 72 capture jobs (Judge, Analyst, drawers, rail, states) | 0 px overflow, no console errors |
| WebKit (WKWebView harness): intro / scenario / replay / results × dark 1440, light 1440, dark 390, light 768 | 24/24 checks pass, after the breadcrumb fix. Before it: results at 390 px overflowed by 4 px (the long Judge crumb pushed the theme button out) |
| Layouts | Desktop: two-column scenario stage, sticky detail panel. ≤ 1100 px: one column, rail / drawer. ≤ 840 px: cards and flow stack, step labels show only for the current step. ≤ 640 px: τ bar stacks, full-width Predict, short footer labels |

Safari.app itself remains untested. The WebKit results come from the WKWebView harness only.

## 12. Accessibility

- **Contrast** (new pairs, WCAG ratio), all ≥ 4.5:
  - Dark: accent ink on accent 9.55; accent text on surface 9.31; violet on raised 6.68; muted on surface 7.89; faint on surface 6.99.
  - Light: white on accent 5.83; accent on ground 5.34; violet on raised 6.39.
  - `theme.test.mjs` passes 8/8.
- **Semantics:**
  - Steps are an ordered list with `aria-current="step"`; the mode switch is a `role="group"` labelled "Mode".
  - Scenario cards are buttons with `aria-pressed`.
  - The detail panel and the result are `aria-live="polite"`.
  - Predict uses `aria-disabled` / `aria-busy`, so it stays focusable.
  - The research note is `role="note"`; vote and comparison bars have visually hidden text equivalents.
  - All icons are `aria-hidden`.
- **Keyboard:**
  - Tab reaches the five steps first, then the content and the footer. Enter follows a step.
  - τ: ← → (Shift ×10), Home / End; Enter predicts.
  - The existing skip link, focus on `<main>` after a route change, and drawer focus return all still work.
- **Motion and transparency:**
  - `prefers-reduced-motion` and Settings → Motion: Reduced turn off the stage entrance (checked).
  - Reduced transparency makes the footer opaque.
  - Forced colours remove the glass, glow and shadows.

## 13. Test results

| Suite | Result |
|---|---|
| JS unit (`node --test app/test/*.test.mjs`) | **81/81 pass**. 73 before Phase 7; +1 routes test, +7 in the new `judge.test.mjs` (the 7th was added in final verification, §19.2) |
| Chrome checks, Phase 7 (`checks.mjs`, fixture mode) | **54/54 pass**: 50 at first, +4 in final verification (§19.2) |
| WebKit plan, Phase 7 | **24/24 pass** |
| Regression S3 Overview (`checks_s3`) | 24 pass, 9 fail: 7 are intended changes, 2 were already obsolete. Details below. |
| Regression S4 Sessions (`checks_s4`) | 61 pass, 1 fail (keyboard budget, below), in 3 of 3 final runs. With a 16-Tab budget: 62/62. Before final verification, one of three runs also failed "header Start … picking one updates the facts". That was a real Phase 6 defect, the dialog menu being clipped; it was fixed in §19.2, and the check then passed 3/3 |
| Regression S5 Replay (`s5checks`) | **58/58 pass** |
| Regression S6 Model (`checks_s6`) | **43/43 pass** |
| Regression S7 refinement (`s7checks`) | **43/43 pass** |
| pytest (`python -m pytest -q tests`, run alone) | **949 passed**, 40 warnings, 551.91 s (same count as at S7/S8). Final run, after all edits: 949 passed, 40 warnings, 545.70 s |
| Live (§14, §19.1) | Read-only check **6/6 pass**. The session-creating journey was first held back because a pre-existing session was present (§14). It ran once the server was empty: **13/13 pass** (§19.1) |

**Regression failures explained (no regression script was edited):**

- **6 × S3 "default route … nav current, crumb, title".** S3's G1 said "the Overview is home". Phase 7 makes Judge Mode the default by design. The replacement checks are §1 of `checks.mjs` and the Phase 7 routes test in `shell.test.mjs`. That routes test is the one existing test I changed: it now expects `DEFAULT_ROUTE = "judge"`, with a comment naming the change.
- **1 × S3 "brand goes home to the Overview".** The brand now opens the Judge overview by design. The Overview stays one click away through the mode switch, which is covered by `checks.mjs` §3.
- **2 × S3 "last prediction … the Replay answer".** These already failed in the S7/S8 run. They assume the Replay predicts on open, which S5 removed; S7 check 6 replaced them, and it passes.
- **1 × S4 "Tab: shell, then Refresh …".** The check tabs exactly 14 times. The mode switch adds two tab stops (Judge, Analyst), so its target moves past the budget. With 16 Tabs, the order is unchanged and the check passes.

**Test-file changes, each for an intended behaviour change:**
1. `shell.test.mjs`: the default route is now `judge`; a malformed replay id still goes to `overview`; a new Phase 7 routes test.
2. `theme.test.mjs`: the approval-note pattern also accepts "Phase 7 approved (J1)". The rule itself is unchanged: every gradient, blur, shadow and loop must carry an approval note.
3. `judge.test.mjs` (new; 7 tests). It covers:
   - source files exist, and the figures match the model card;
   - scenario, action and stage coverage against the served classes;
   - the vote-share wording;
   - stage navigation;
   - the session-id store;
   - the context-chip time span (§19.2);
   - view safety: no `deleteSession` / `getReference` / `startTimeline`; one `api.predict` call, reachable only from the Predict button, Enter on τ, or the error frame's "Try again"; `createSession` only with the held-out recipe; the strip in observed-only mode.

## 14. Session safety

All live tests followed the Phase 7 Part 7 rules:

- **Fixture mode** for all visual, Chrome and WebKit checks: no API traffic.
- **The live Judge journey** (`live_judge.mjs`):
  1. Recorded the complete session list first.
  2. Would have stopped (exit 2) on any pre-existing session, because it writes.
  3. Never selected anything for deletion in the UI. Judge Mode has no delete control.
  4. Took the id only from its own `POST /sessions` 202 response body.
  5. Deleted only that id.
  6. Checked that the final list equals the original.
  7. Would have stopped on unclear ownership (no 202, or an id that already existed).
- **Result:** a pre-existing session (`MUzQtRp5.jtN3…`, santos, held-out, ready, created 05:39 UTC) was on the server
  when the live tests were due. It was not created by any Phase 7 run: every earlier run used fixtures. Under rule 2, the
  writing journey (`live_judge.mjs`, which would create and delete its own wilson session) was held back at that time. It ran
  later, once the server held no session (§19.1). Only the
  strictly read-only check `live_ro.mjs` ran:
  - It opened Judge intro, scenario and results against the live API.
  - It requested only `GET /status`, `/model`, `/scenarios` and the `/sessions` list, never a session path.
  - The session list, **including that session's `last_used_utc`**, was identical before and after: no TTL refresh, nothing touched.
  - With live data, the scenario stage marked santos "Ready to replay". Nothing was clicked.
- **Judge Mode behaviour:**
  - It reads the session list without opening (and so extending) other sessions.
  - It opens a session only after the user picks it, or after it started that session itself.
  - It never deletes anything.

## 15. Limitations

- **Untested paths:**
  - **Safari.app** was not tested; only the WKWebView harness ran. It was blocked by Safari's automation setting (§19.3).
  - **Fixture mode cannot start a session:** there is no recorded `POST /sessions`, so the page shows the read-only error. The Start path is verified by the live journey (§19.1).
  - **Fixture mode predicts only at τ = end;** other τ values show the fixture error frame.
- **Session and memory behaviour:**
  - **The explanation lives in memory.** Reloading the tab, or opening stage 4 in a new tab, shows "No prediction yet". This is by design: no prediction is persisted.
  - **Sessions that judges start are not cleaned up by Judge Mode.** They expire on the server's idle TTL (1 h), or can be deleted in Analyst → Sessions.
- **Content:**
  - **Scenario descriptions are limited to documented facts:** the action order, line counts and files. The scenarios' YAML host configs hold IPs and hostnames, not narrative, and are not shown.
  - **No per-prediction explanation beyond what the API returns.** The server does not serve feature attributions, and the model card warns against using the global importances per prediction.
- **Design trade-offs:**
  - **The light theme's accent** changed from electric blue to deep cerulean, because cyan cannot meet 4.5:1 on white.
  - **The S4 "header Start" check failed in 1 of 3 runs.** It was a real defect (the dialog clipped its menu) and is fixed (§19.2).
  - **The full-page screenshot artifact** for sticky elements (§10).

## 16. Files changed in Phase 7

| File | Change |
|---|---|
| `app/js/views/judge.js` | **new**: Judge Mode view (five stages, stepper, footer). In final verification: the server precondition is shown with each answer, the replay lead is reworded, and the `span()` chip is fixed (§19.2) |
| `app/js/model/judge.js` | **new**: documented results with sources, scenario facts, plain wording, stage navigation |
| `app/js/judgestate.js` | **new**: per-tab Judge session id (validated) |
| `app/js/routes.js` | Judge route and stages, `DEFAULT_ROUTE = "judge"`, `modeOf`, `stageIndex` |
| `app/js/main.js` | registers the Judge view; passes the stage to the shell; titles |
| `app/js/shell.js` | mode state (`data-mode`), step / mode `aria-current`, crumb with stage |
| `app/js/components/strip.js` | `observedOnly` option (default path unchanged) |
| `app/index.html` | mode switch, Judge step navigation, Analyst group wrapper, brand → Judge, 8 new icons |
| `app/styles/theme.css` | Phase 7 palette (both themes), J1 effects and fallbacks. In final verification: the dialog is solid, without `backdrop-filter`, so its menus are no longer clipped (§19.2) |
| `app/styles/app.css` | sidebar mode/step layout, Judge layout, breadcrumb truncation |
| `app/test/judge.test.mjs` | **new**: 7 tests |
| `app/test/shell.test.mjs` | default route → judge; Phase 7 routes test |
| `app/test/theme.test.mjs` | accepts the J1 approval note |
| `reports/phase7_judge_experience.md`, `reports/phase7_judge_experience_screens/` | this report; 44 before + 72 after screenshots (recaptured after final verification) + 8 in `final/` (6 live, 2 dialog menu) |

## 17. Protected-path verification

```
GIT_OPTIONAL_LOCKS=0 git status --porcelain -- src configs models data results tests scripts docs app/vendor app/fonts
→ 0 entries
git rev-parse --short HEAD → 2205674 (unchanged) · git diff --cached → 0 files (nothing staged) · branch main
```
`data/raw/` was not opened for writing. No package was installed, no data downloaded, no model trained.
`attack.py` does not exist and was not created (§2).

## 18. Readiness assessment

**Superseded by §19.9.** The live journey has since run (13/13). Safari.app is still untested.

| Criterion | Status |
|---|---|
| Judge Mode opens by default, five stages, 60–90 s path | Done. Path: intro → Next → (a ready held-out session is preselected) → Replay this attack → End → Predict → Explain → Next → results. The 60–90 s is the design target; it was not timed with a real audience |
| Real backend data only; documented descriptions only | Done (§9); figures traceable and tested against the model card |
| Explicit Predict; no auto-prediction; observed vs hidden shown | Done; Chrome and WebKit checks count the requests |
| Vote share explained correctly; no invented importance or causes | Done; wording tested |
| Research results labelled as reports, not API data | Done |
| Analyst Mode keeps all screens and behaviour | Done; S5 / S6 / S7 regressions pass; the S3 / S4 differences are intended (§13) |
| Visual transformation, sidebar, glass, motion, both themes | Done; contrast ≥ 4.5 on all new pairs; reduced-motion, reduced-transparency and forced-colours fallbacks |
| Responsive 1440 / 1024 / 768 / 390 | Done; Chrome and WebKit, 0 px overflow |
| Tests, protected paths, session safety | 81 JS · 949 pytest · 54 Chrome · 24 WebKit · 6 live read-only · 13 live journey; protected paths 0; no foreign session touched (§19.5, §19.6) |

**Open before a live demo** (updated in §19):
1. ~~Run `live_judge.mjs` once the server has no sessions.~~ Done: 13/13 (§19.1).
2. Try the flow once in Safari.app, which is untested (§19.3).
3. Rehearse placing τ inside the attack (§19.6).

Starting the held-out session before the demo saves the judges the load: 23 s for wilson in the live run (§19.1).

## 19. Final verification and release readiness

Done after the Phase 7 report above, at your request. This section **supersedes** the earlier statements where they
differ. §13, §15, §16 and §18 have been updated in place and point here.

### 19.1 Live integration test

The server held **no session** when the writing test was due. The santos session noted in §14 had ended on the server's
idle TTL; its tombstone shows that, and nothing touched it. I ran `live_judge.mjs` under the Part 7 rules, against the
running API at 127.0.0.1:8000. An isolated second server was not needed.

**Result: 13/13 checks pass.**

| # | Required | Observed |
|---|---|---|
| 1 | Judge Mode opens | `#/` opened Judge stage 1 with the live model and scenario facts |
| 2 | Scenario selection works | wilson picked from the eight live scenario cards |
| 3 | Start session works | `POST /sessions {scenario: wilson, model: held_out, on_error: raise}` returned 202. The id was taken from **that** response body. The page polled until the session was ready, in **23 s** |
| 4 | Telemetry loads | 634,246 raw log lines verified, giving 569,208 alerts. The strip showed the observed part only |
| 5 | No prediction before Predict | From page load until the click, **0** prediction requests, including no CORS preflight. Moving τ also sent none |
| 6 | Backend prediction displayed | **Exactly one** `POST …/predictions {tau}`. The displayed action, stage and vote shares equal the response body |
| 7 | Explanation accurate | Stage 4 shows the same answer, the top-5 vote shares, the "used / ignored" counts and the server note, all from that one response |
| 8 | Session lifecycle | Only the test's own id was deleted (200). The final session list `[]` equals the original `[]` |

**A second live run inside the attack** (`live_attack.mjs`) followed the same rules: own wilson session, own id deleted
(200), final list equal to the original.

- **UI path:** keyboard only, 21 × Shift+→ and 1 × →, moved τ from its default to 2022-02-07 11:05:08 UTC, inside the
  `dirb` step. Predict returned **webshell | Initial access**; the documented next step is `wpscan`. Screenshot:
  `final/live_replay_in_attack_result_dark_1440.jpg`.
- **API predictions at the midpoint of each documented wilson step:**

| Step at τ | Predicted next (vote share) | Documented next |
|---|---|---|
| network_scans | service_scans (0.718) | service_scans ✓ |
| service_scans | dirb (0.598) | dirb ✓ |
| dirb | webshell (0.648) | wpscan ✗ |
| wpscan | webshell (0.830) | webshell ✓ |
| webshell | cracking (0.634) | cracking ✓ |
| cracking | reverse_shell (0.974) | reverse_shell ✓ |
| reverse_shell | reverse_shell (0.958) | privilege_escalation ✗ |
| privilege_escalation | END (0.788) | END ✓ |

- **6 of 8 are correct.** The documented step times come from wilson's `labels.csv`, read only to choose test τ values;
  no label reached the model or the UI.
- **The two misses are the weaknesses §4 / results already state:** `wpscan` is rarely predicted, and after a reverse shell,
  privilege escalation is often missed.
- This is one scenario and eight points. It is a demo sanity check, not a new result.

### 19.2 Genuine defects found and fixed in final verification

| Defect | Evidence | Fix | Regression check |
|---|---|---|---|
| **Default τ may fall outside the attack, and the answer then looked authoritative.** wilson's default τ (the midpoint, 2022-02-05 23:55 UTC) is about 11 h before the main attack (2022-02-07 10:57–11:48 UTC). There the model answered `service_scans` (0.996) with nothing saying the model assumes an attack step is in progress | `final/live_replay_default_tau_dark_1440.jpg` (captured before the fix) | The replay result and the explanation now show the server's own `precondition` text, verbatim. The replay lead says to place τ inside the attack. The default τ is unchanged: the live API serves no ground truth to place it better, and guessing would invent information | `checks.mjs`: "the answer carries the server's precondition verbatim" and "the explanation repeats …" |
| **Context chip showed a wrong span**, e.g. "2022-02-03 00:00 to 23:50 UTC" for a six-day scenario. The end date was dropped whenever the times differed by more than a day | same screenshot | `span()` repeats the end date unless both ends fall on the same day | `judge.test.mjs`: same-day and multi-day cases |
| **Analyst → Sessions → Start session → Scenario menu: no option could be seen or clicked.** This is the cause of the S4 "header Start" check that failed intermittently (§13). Phase 6 G6 gave `.dialog` a `backdrop-filter`, which makes the dialog the containing block of its `position: fixed` menu, so the dialog's overflow clipped the menu. S4 only passed when its own `scrollIntoView` scrolled the option into the clip, and that raced the menu's close-on-scroll | `final/dialog_menu_before_fix_dark_1440.jpg` (menu open, nothing visible); `elementFromPoint` hit the dialog for all 8 options | The dialog is now **solid** (`--surface`, no `backdrop-filter`): without the blur, a translucent tint let page text show through. The menu list keeps its blur. `theme.css`, one rule | `checks.mjs` §14, dark and light: all 8 options pass `elementFromPoint` without scrolling, and a real mouse click on the 3rd selects it. S4 "header Start" passed in 3 of 3 runs |

No test was weakened. The one S4 failure that remains is the known Tab budget (§13), and it is unchanged.

### 19.3 Safari.app

**Not tested. Blocked by settings I did not change.**

- **AppleScript to Safari:** "AppleEvent timed out (-1712)". A Safari instance in automation mode (pid 39077, started
  2026-12-10, parent `launchd`) was already running. It was not started by this session and was left untouched.
- **`safaridriver`:** creating a session returned HTTP 500: *"You must enable 'Allow remote automation' in the Developer
  section of Safari Settings."* Enabling it is a change to your browser's settings, so I did not make it.
- **What did run:** the WKWebView harness, i.e. the WebKit engine without Safari's chrome, toolbars or settings. It ran
  24/24, covering:
  - the mode switch, the drawer and the rail;
  - both themes, the scenario stage, the replay with τ, Predict and the explanation;
  - 390 px overflow.

  The brief says this is not a substitute, and it is not reported as one.
- **To close this gap (≈ 10 min, by hand):** open `http://127.0.0.1:5173/` in Safari. Then:
  1. Switch Judge ⇄ Analyst.
  2. Open and close the drawer in Responsive Design Mode at 390 px.
  3. Toggle the theme.
  4. Pick a scenario.
  5. Move τ with the mouse and the keyboard.
  6. Predict, then Explain.
  7. In Analyst → Sessions, open Start session and pick a scenario from the menu, then Cancel. This creates nothing.

### 19.4 Screenshot review

**Sets reviewed by eye:**
- the recaptured `after/` set (72 shots, fixture mode, including the precondition line and the solid dialog);
- `before/` (44 shots);
- `final/`: 6 live shots plus the dialog menu before and after the fix.

**What works for a judging panel:**
- **Stage 1 says what the project is in one line,** "Predicting an attacker's next move". The scope chips say what it is
  not: not a detector, does not block.
- **The five-step rail and the numbered tabs show where the presenter is.**
- **Stage 3 makes the observed vs hidden split visible.** The legend boxes say "sent to the model" vs "hidden from the
  model". The hidden side is hatched and dimmed, and the τ line is labelled "Model input · before τ | Not used for
  prediction".
- **The answer cards are large and plain.** "Next action: service_scans, probing the services on those ports (nmap)". Each
  vote share is labelled "not a probability".
- **The explanation separates three things:** what the trees agreed on, what the model looked at, and how often similar
  answers were right before.
- **Visual quality:**
  - The dark palette, glass chrome and accent colours are consistent across all ten screens. Spacing is even, and type is
    clearly ranked.
  - It reads as a finished product, not a lab notebook.
  - The light theme is clean, but less distinctive.

**What a judge will still struggle with:**
1. **On multi-day scenarios, the attack cannot be found on the timeline.** wilson spans six days dominated by daily
   benign cycles. Its 51-minute attack is about 6–7 px wide at 1440 px and does not look different. The UI cannot mark it:
   the live API serves no ground truth, because the reference overlay is disabled. **The presenter must place τ** (§19.6).
2. **Stage 5 (results) is dense.** Four cards of bullet text in small type. It works as a reference to point at. It is too
   much to read aloud in a 90 s demo; the 0.757 headline and the leave-one-out picture are the parts to show.
3. **The keyboard τ tooltip covers part of the legend.** When τ was moved by keyboard, the strip's τ-bin tooltip (S5
   behaviour, not Phase 7) stays open after Predict. It covers the "Hidden from the model" legend; at 390 px it covers most
   of the legend. Moving the pointer or focus away closes it. Not changed, being minor and outside this phase.
4. **Full-page captures show the sticky footer and sidebar mid-page.** This is a capture artifact (§10), not what a
   browser shows.

### 19.5 Final regression (after all final-verification edits)

| Suite | Result |
|---|---|
| JS unit | **81/81** (+1: `span`) |
| Chrome Phase 7 checks (`checks.mjs`) | **54/54** (+4: precondition × 2, dialog menu × 2) |
| WebKit plan (WKWebView) | **24/24** |
| S3 Overview | 24 / 33. The same 9 explained failures as §13 (7 intended, 2 already obsolete) |
| S4 Sessions | 61 / 62 in **3 of 3 runs**. The only failure is the Tab budget (§13). "Header Start" passed 3/3 |
| S4 with 16 Tabs | **62/62** |
| S5 Replay | **58/58** |
| S6 Model | **43/43** |
| S7 refinement | **43/43** |
| pytest, run alone | **949 passed, 40 warnings, 545.70 s** |
| Live | `live_judge.mjs` **13/13**; `live_attack.mjs` completed, with 6/8 correct at the step midpoints (§19.1); `live_ro.mjs` 6/6 earlier |
| Protected paths | **0 entries**; HEAD `2205674`; nothing staged |

### 19.6 Session safety

**Every live script followed Part 7:**
1. It recorded the full list.
2. It exited if any session existed.
3. It never deleted anything through the UI.
4. It took its id only from its own 202 body.
5. It deleted only that id.
6. It checked that the final list equals the original.

**Results:**
- Both writing runs began and ended with `[]`.
- The pre-existing santos session (§14) was never opened, refreshed or deleted. It ended on its own idle TTL.
- The safaridriver task was stopped. The foreign automation Safari was not touched.

**Presenter guidance for the live demo** (wilson, held-out):
1. Start the session about 30 s before presenting.
2. On stage 3, focus the τ handle and press Shift+→ 21 times, then → once. In the live run this moved τ from the default
   to 2022-02-07 11:05 UTC. Keep pressing → until τ reads about **2022-02-07 11:34 UTC**, inside the documented
   `cracking` step. Rehearse the exact count on the demo machine.
3. Predict. At the `cracking` midpoint, the live API answered **reverse_shell (0.974)**, which is correct.
4. As a fallback, fox is a 3-minute scenario where any τ is inside the attack.

### 19.7 Project assessment

| Question | Answer |
|---|---|
| Understood quickly? | **Yes, with a presenter.** Stage 1 states the task and its limits in one screen. An unguided judge will understand the idea but not where to put τ |
| Demo in 60–90 s? | **Yes, if rehearsed and with the session started beforehand.** Intro (10 s), scenario (10 s), replay with a prepared τ and Predict (25 s), explanation (20 s), results headline (15 s). The session load adds about 23 s if started live. Not timed with a real audience |
| Scenario workflow straightforward? | **Yes.** Eight cards; a ready session is preselected; one "Replay this attack" button |
| Timeline understandable? | **Partly.** The observed vs hidden split is clear. On six-day scenarios the attack is not visually distinguishable from benign activity |
| Observed vs future clear? | **Yes.** It appears in the legend, the hatching, the τ label and the "used / ignored" counts. The request log confirms that only Predict sends data |
| ML methodology explainable without overload? | **Yes.** "Count, remember, vote" on stage 4. Leave-one-scenario-out is a single picture on stage 5. The detail is behind disclosures |
| Research claims accurate? | **Yes.** Every figure carries its report source and is tested against the model card. The vote share is never called a probability. The precondition is now shown with every answer. No feature importance or causal claim is made |
| Analyst Mode keeps its capabilities? | **Yes.** S5/S6/S7 pass in full; the S3/S4 differences are intended (§13). One Analyst defect, the dialog menu, was found and fixed |
| Premium commercial look? | **Largely yes** in dark: consistent, restrained and polished. Stage 5's text density and the plain light theme are the weakest parts |

### 19.8 Remaining limitations

1. **Safari.app untested** (§19.3).
2. **On multi-day scenarios the attack is not visible** on the timeline, and the UI cannot mark it without ground truth.
3. **The default τ (midpoint) can sit outside the attack.** The precondition line now says what that means, but the answer
   there is not meaningful.
4. **τ can only be set by drag, click or keys.** There is no time-entry field, so a prepared τ takes 20–30 key presses
   on wilson.
5. **The reference overlay is disabled on the live server,** so the replay cannot show the true next step for comparison.
6. **The keyboard τ tooltip covers part of the legend** after Predict (§19.4).
7. **Earlier limitations still apply** (§15): an in-memory explanation, sessions left to the TTL, and fixture mode
   predicting only at τ = end.
8. **The live screenshots in `final/` predate the chip fix.** They show the old wrong chip span; the fix is covered by a
   unit test and by the fixture captures.

### 19.9 Recommendation

**GO for a rehearsed, presenter-driven demonstration.** Conditions:
- the session is started beforehand (or fox is used);
- τ is placed inside the attack, as in §19.6;
- Safari is checked by hand once (§19.3), or the demo runs in Chrome.

**NO-GO for unattended use by a judge.** Without guidance, a judge is likely to predict at the default τ, outside the
attack, and the timeline gives no cue where the attack is.

The code, tests and session handling raise no release blocker. The open items are about demo conditions and an untested
browser, not correctness.
