"""Ground-truth intervals, attack cases and the stage mapping (original action labels are preserved)."""
import os

import pandas as pd
import yaml

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
UNKNOWN = "UNKNOWN"   # unlabelled time: never treated as benign


def load_config(path=None):
    with open(path or os.path.join(ROOT, "configs", "pipeline.yaml")) as fh:
        cfg = yaml.safe_load(fh)
    for k, v in cfg["paths"].items():
        cfg["paths"][k] = os.path.join(ROOT, v)
    return cfg


def load_stage_mapping(path=None):
    with open(path or os.path.join(ROOT, "configs", "stage_mapping.yaml")) as fh:
        return {a: v["stage"] for a, v in yaml.safe_load(fh).items()}


def load_labels(cfg):
    """labels.csv sorted chronologically per scenario, with case ('A'/'B') and stage columns added."""
    df = pd.read_csv(os.path.join(cfg["paths"]["raw_dir"], "labels.csv"))
    unknown = set(df.attack) - set(cfg["case_a_actions"]) - set(cfg["case_b_actions"])
    if unknown:
        raise ValueError(f"labels.csv has actions not in config: {unknown}")
    df["case"] = df.attack.map(lambda a: "A" if a in cfg["case_a_actions"] else "B")
    df["stage"] = df.attack.map(load_stage_mapping())
    return df.sort_values(["scenario", "start"], kind="stable").reset_index(drop=True)
