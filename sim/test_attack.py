"""Tests for sim/attack.py (Phase 8): python -m pytest -q sim"""
import ast
import ipaddress
import json
import re
from pathlib import Path

import attack

ROOT = Path(__file__).resolve().parent.parent
LAB, EXT = ipaddress.ip_network("198.51.100.0/24"), ipaddress.ip_network("203.0.113.0/24")


def test_deterministic_and_committed_file_is_current():
    assert attack.dumps(attack.generate()) == attack.dumps(attack.generate())
    assert attack.OUT.read_text(encoding="utf-8") == attack.dumps(attack.generate()), "run: python sim/attack.py"
    assert attack.main(["--check"]) == 0


def test_no_network_process_or_filesystem_capability():
    # the safety boundary in code: only these modules, and no call that could reach a host or start a process
    tree = ast.parse(Path(attack.__file__).read_text(encoding="utf-8"))
    imported = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    imported |= {n.module.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
    assert imported == {"argparse", "json", "random", "sys", "pathlib"}
    names = {n.attr if isinstance(n, ast.Attribute) else n.id for n in ast.walk(tree) if isinstance(n, (ast.Attribute, ast.Name))}
    assert not names & {"system", "popen", "exec", "eval", "connect", "socket", "urlopen", "unlink", "rmtree"}


def test_every_address_is_documentation_only_and_every_event_is_labelled():
    d = attack.generate()
    assert d["synthetic"] is True and "SIMULATED DATA" in d["notice"]
    for h in d["lab"]["hosts"]:
        ip = ipaddress.ip_address(h["ip"])
        assert ip in (EXT if h["zone"] == "external" else LAB)
    for t in d["templates"]:
        ids = [e["id"] for e in t["events"]]
        assert len(ids) == len(set(ids))
        assert [e["t"] for e in t["events"]] == sorted(e["t"] for e in t["events"])
        for e in t["events"]:
            assert e["origin"] == "simulation"
            assert 0 <= e["t"] <= t["duration_s"]
            assert not {"step", "stage", "label", "truth", "attack"} & (set(e) | set(e["fields"])), e  # no ground truth on events
            for a in (e["src"], e["dst"]):
                if a is not None:
                    assert ipaddress.ip_address(a) in LAB or ipaddress.ip_address(a) in EXT, a


def test_action_orders_match_the_documented_table():
    # reports/attack_label_mapping.md §2.1: "| fox, harrison, shaw, wardbeck | ns → ss → wpscan → ... |"
    abbr = {"ns": "network_scans", "ss": "service_scans", "rs": "reverse_shell", "pe": "privilege_escalation"}
    text = (ROOT / "reports" / "attack_label_mapping.md").read_text(encoding="utf-8")
    sec = text[text.index("### 2.1"):text.index("## 3.")]
    documented = {}
    for scen, seq in re.findall(r"^\| ([a-z, ]+) \| ([a-z_ →]+) \|", sec, re.M):
        for s in scen.split(", "):
            documented[s] = [abbr.get(x, x) for x in seq.split(" → ")]
    assert len(documented) == 8
    for t in attack.generate()["templates"]:
        for s in t["modelled_on"]:
            assert documented[s] == t["order"], s
        assert [s["step"] for s in t["script"]] == t["order"]
    assert sorted(s for t in attack.TEMPLATES for s in t["modelled_on"]) == sorted(documented)


def test_script_windows_are_ordered_and_cracking_leaves_no_lab_trace():
    for t in attack.generate()["templates"]:
        w = t["script"]
        assert all(a["t1"] < b["t0"] for a, b in zip(w, w[1:]))
        for s in w:
            if s["step"] == "cracking":
                inside = [e for e in t["events"] if s["t0"] <= e["t"] <= s["t1"] and attack.ATTACKER in (e["src"], e["dst"])]
                assert inside == []                 # documented: few victim-side traces


def test_file_is_valid_json_with_the_schema():
    d = json.loads(attack.OUT.read_text(encoding="utf-8"))
    assert d["schema"] == "cyberstage.sim.v1" and [t["key"] for t in d["templates"]] == ["order-a", "order-b", "order-c"]
