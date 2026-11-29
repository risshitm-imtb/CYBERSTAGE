# Project instructions

ML mini project: predict the next attack step/stage from partial IDS alert sequences (AIT-ADS).
Priority is scientific validity over speed.

## Environment
- Python: `/opt/miniconda3/envs/cyberstage/bin/python` (3.12). Do not use system python3 (3.9, missing pkgs).
- Do not install packages, download data or train models without explicit user approval.

## Data rules
- `data/raw/` is read-only. Never modify or delete raw dataset files. It is git-ignored.
- Process JSON files by streaming line by line (JSONL); never load a whole file into RAM.
- Alert time: Wazuh `@timestamp`, AMiner `LogData.DetectionTimestamp[-1]` (validated in reports/dataset_audit.md).
- Phase matching is half-open `[start, end)`; `labels.csv` row order is NOT chronological — sort by `start`.

## Scientific rules
- Preserve original attack-action labels; any stage taxonomy is an extra column (reports/attack_label_mapping.md).
- Do not invent labels or attack events. Do not silently change the research question.
- Validation is leave-one-scenario-out; fit vocabularies, filters, scalers and transition counts inside the fold.
- Never use label-derived filtering (e.g. official filter.py), raw IPs, absolute timestamps or future bins as inputs.

## Workflow
- Stop and wait for user approval at the end of each phase.
- Tests: `/opt/miniconda3/envs/cyberstage/bin/python -m pytest -q tests`
