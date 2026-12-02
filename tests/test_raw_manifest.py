"""Stage 4.6.1: trusted SHA-256 manifest of the raw AIT-ADS files.

Synthetic trees exercise every link of the trust chain (published anchor -> archive -> member bytes -> extracted
files; labels -> model manifest; server configs -> git blobs; audit counts) and every break. Real-data tests (skipped
without data/raw) re-verify the committed configs/raw_data_manifest.json end to end.
"""
import copy
import hashlib
import json
import os
import zipfile

import pytest

from src.data import raw_manifest as rm
from src.data.labels import ROOT, load_config

SC = ("alpha", "beta")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def blob_sha1(b):
    return hashlib.sha1(b"blob %d\0" % len(b) + b).hexdigest()


def put(root, rel, data):
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return p


def make_tree(root, scenarios=SC, compression=zipfile.ZIP_DEFLATED):
    """A miniature of the real layout. Returns the anchor matching the files it wrote."""
    members = {}
    for i, sc in enumerate(scenarios):
        members[f"{sc}_wazuh.json"] = b"".join(b'{"w": %d, "n": %d}\n' % (i, k) for k in range(3 + i))
        members[f"{sc}_aminer.json"] = b'{"a": %d}\n{"a": 2}' % i            # no trailing newline: 2 lines
    for name, data in members.items():
        put(root, f"{rm.RAW_DIR}/{name}", data)
    zp = root / rm.ZIP
    with zipfile.ZipFile(zp, "w", compression) as z:
        for name, data in members.items():
            z.writestr(name, data)
    labels = b"scenario,attack,start,end\n" + b"".join(b"%s,dirb,1.0,2.0\n" % s.encode() for s in scenarios)
    put(root, rm.LABELS, labels)
    rows = ["file,git_blob_sha1,commit,url"]
    for sc in scenarios:
        y = f"{sc}-host:\n  ipv4_addresses: [10.0.0.1]\n".encode()
        put(root, f"{rm.CONFIG_DIR}/{sc}.yaml", y)
        rows.append(f"{sc}.yaml,{blob_sha1(y)},abc123,https://example.invalid/{sc}.yaml")
    put(root, rm.SERVER_CONFIGS_MANIFEST, ("\n".join(rows) + "\n").encode())
    audit = [{"path": n, "bytes": len(d), "scalars": {"lines": d.count(b"\n") + (not d.endswith(b"\n"))}}
             for n, d in members.items()]
    put(root, rm.AUDIT_SUMMARY, json.dumps(audit).encode())
    put(root, rm.MODEL_MANIFEST, json.dumps({"data": {rm.LABELS: sha(labels)}}).encode())
    return anchor_for(root)


def anchor_for(root):
    a = copy.deepcopy(rm.ANCHOR)
    for rel, key in ((rm.ZIP, "ait_ads.zip"), (rm.LABELS, "labels.csv")):
        b = (root / rel).read_bytes()
        a["files"][key] = {"bytes": len(b), "md5": hashlib.md5(b).hexdigest()}
    return a


def build(root, anchor, scenarios=SC):
    return rm.build_manifest(root=str(root), scenarios=list(scenarios), anchor=anchor)


# --- canonical JSON and self-hash ------------------------------------------------------------------------------

def test_canonical_json_is_sorted_compact_utf8_and_rejects_nan():
    assert rm.canonical_json({"b": 1, "a": ["é", {"d": 2, "c": True}]}) == '{"a":["é",{"c":true,"d":2}],"b":1}'.encode()
    with pytest.raises(ValueError):
        rm.canonical_json({"x": float("nan")})


def test_self_hash_excludes_its_own_field_and_ignores_layout(tmp_path):
    m = build(tmp_path, make_tree(tmp_path))
    body = {k: v for k, v in m.items() if k != "manifest_sha256"}
    assert m["manifest_sha256"] == sha(rm.canonical_json(body))
    assert rm.self_hash(m) == rm.self_hash(json.loads(json.dumps(m, indent=4)))      # whitespace/key order irrelevant


# --- the complete chain on a synthetic tree ----------------------------------------------------------------------

def test_build_records_every_link_and_is_deterministic(tmp_path):
    anchor = make_tree(tmp_path)
    m = build(tmp_path, anchor)
    assert build(tmp_path, anchor) == m
    assert m["scenarios"] == list(SC) and m["anchor"] == anchor
    w = m["files"][f"{rm.RAW_DIR}/alpha_wazuh.json"]
    data = (tmp_path / rm.RAW_DIR / "alpha_wazuh.json").read_bytes()
    assert w == {"kind": "wazuh", "scenario": "alpha", "sha256": sha(data), "bytes": len(data), "lines": 3,
                 "zip_member": "alpha_wazuh.json", "zip_crc32": w["zip_crc32"]}
    assert m["files"][f"{rm.RAW_DIR}/beta_aminer.json"]["lines"] == 2
    lab = (tmp_path / rm.LABELS).read_bytes()
    assert m["files"][rm.LABELS] == {"kind": "labels", "sha256": sha(lab), "bytes": len(lab),
                                     "md5": hashlib.md5(lab).hexdigest()}
    y = (tmp_path / rm.CONFIG_DIR / "beta.yaml").read_bytes()
    assert m["files"][f"{rm.CONFIG_DIR}/beta.yaml"] == {"kind": "server_config", "scenario": "beta", "sha256": sha(y),
                                                        "bytes": len(y), "git_blob_sha1": blob_sha1(y),
                                                        "source_commit": "abc123"}
    assert m["archive"]["sha256"] == sha((tmp_path / rm.ZIP).read_bytes())
    assert set(m["evidence"]) == {rm.AUDIT_SUMMARY, rm.SERVER_CONFIGS_MANIFEST, rm.MODEL_MANIFEST}
    assert len(m["files"]) == 2 * len(SC) + 1 + len(SC)
    assert rm.self_hash(m) == m["manifest_sha256"]


def _flip(p, at=0):
    b = bytearray(p.read_bytes())
    b[at] ^= 0x01
    p.write_bytes(bytes(b))


def _break_member(t):
    _flip(t / rm.RAW_DIR / "alpha_wazuh.json", 5)                  # same size, different bytes than the zip member


def _extra_member(t):
    with zipfile.ZipFile(t / rm.ZIP, "a") as z:
        z.writestr("gamma_wazuh.json", b"{}\n")


def _dir_member(t):
    with zipfile.ZipFile(t / rm.ZIP, "a") as z:
        z.writestr("../alpha_wazuh.json", b"{}\n")


def _drop_member(t):
    src = zipfile.ZipFile(t / rm.ZIP)
    keep = [(i, src.read(i)) for i in src.infolist() if i.filename != "beta_aminer.json"]
    src.close()
    with zipfile.ZipFile(t / rm.ZIP, "w") as z:
        for i, d in keep:
            z.writestr(i, d)


def _labels_vs_model(t):
    p = t / rm.MODEL_MANIFEST
    p.write_text(json.dumps({"data": {rm.LABELS: "0" * 64}}))


def _config_blob(t):
    (t / rm.CONFIG_DIR / "alpha.yaml").write_bytes(b"alpha-host:\n  ipv4_addresses: [10.0.0.2]\n")


def _config_row_missing(t):
    p = t / rm.SERVER_CONFIGS_MANIFEST
    p.write_text("\n".join(p.read_text().splitlines()[:-1]) + "\n")


def _audit_lines(t):
    p = t / rm.AUDIT_SUMMARY
    a = json.loads(p.read_text())
    a[0]["scalars"]["lines"] += 1
    p.write_text(json.dumps(a))


def _audit_bytes(t):
    p = t / rm.AUDIT_SUMMARY
    a = json.loads(p.read_text())
    a[1]["bytes"] += 1
    p.write_text(json.dumps(a))


def _missing_file(t):
    os.remove(t / rm.RAW_DIR / "beta_wazuh.json")


def _symlink(t):
    p = t / rm.RAW_DIR / "beta_aminer.json"
    outside = t.parent / (t.name + "_outside.json")
    outside.write_bytes(p.read_bytes())
    os.remove(p)
    os.symlink(outside, p)


BREAKS = [                       # (name, mutate tree AFTER the anchor is taken?, mutation, expected message part)
    ("archive md5 differs from published anchor", True, lambda t: _flip(t / rm.ZIP, 100), "ait_ads.zip"),
    ("labels md5 differs from published anchor", True, lambda t: _flip(t / rm.LABELS, 0), "labels.csv"),
    ("extracted file differs from zip member", False, _break_member, "differs from zip member"),
    ("extra zip member", False, _extra_member, "zip members"),
    ("zip member with a directory part", False, _dir_member, "zip members"),
    ("missing zip member", False, _drop_member, "zip members"),
    ("labels sha256 differs from model manifest", False, _labels_vs_model, "model manifest"),
    ("server config differs from official git blob", False, _config_blob, "git blob"),
    ("server config missing from its manifest", False, _config_row_missing, "server_configs_manifest"),
    ("line count differs from audit", False, _audit_lines, "lines"),
    ("byte count differs from audit", False, _audit_bytes, "bytes"),
    ("extracted file missing", False, _missing_file, "missing"),
    ("extracted file is a symlink", False, _symlink, "regular file"),
]


@pytest.mark.parametrize("name,after_anchor,mutate,why", BREAKS, ids=[b[0] for b in BREAKS])
def test_every_broken_link_refuses_to_build(tmp_path, name, after_anchor, mutate, why):
    root = tmp_path / "root"
    anchor = make_tree(root)
    mutate(root)
    if not after_anchor:
        anchor = anchor_for(root)                  # the anchor itself still matches: the break is further down
    with pytest.raises(rm.ManifestError, match=why):
        build(root, anchor)


def test_corrupted_zip_member_fails_crc(tmp_path):
    root = tmp_path / "root"
    make_tree(root, compression=zipfile.ZIP_STORED)
    raw = bytearray((root / rm.ZIP).read_bytes())
    i = raw.index(b'{"w": 0, "n": 1}')                # inside alpha_wazuh.json's stored data
    raw[i + 7] ^= 0x01
    (root / rm.ZIP).write_bytes(bytes(raw))
    with pytest.raises(rm.ManifestError, match="alpha_wazuh.json"):
        build(root, anchor_for(root))


def test_unconfigured_scenario_set_is_rejected(tmp_path):
    anchor = make_tree(tmp_path)
    with pytest.raises(rm.ManifestError, match="zip members"):
        build(tmp_path, anchor, scenarios=["alpha"])
    with pytest.raises(rm.ManifestError, match="scenario"):
        build(tmp_path, anchor, scenarios=["../x"])


# --- writing ---------------------------------------------------------------------------------------------------

def test_write_is_atomic_and_never_silently_replaces_a_different_manifest(tmp_path):
    m = build(tmp_path, make_tree(tmp_path))
    out = tmp_path / "configs" / "raw_data_manifest.json"
    rm.write_manifest(m, str(out))
    first = out.read_bytes()
    rm.write_manifest(m, str(out))                                   # identical content: no-op
    assert out.read_bytes() == first and first.endswith(b"\n")
    other = dict(m, scenarios=["alpha"])
    other["manifest_sha256"] = rm.self_hash(other)
    with pytest.raises(rm.ManifestError, match="replace"):
        rm.write_manifest(other, str(out))
    assert out.read_bytes() == first
    rm.write_manifest(other, str(out), replace=True)
    assert rm.load_manifest(str(out)) == other
    assert not [p.name for p in out.parent.iterdir() if p.name.endswith(".tmp")]       # no temp files left


def test_build_does_not_modify_the_tree(tmp_path):
    make_tree(tmp_path)
    anchor = anchor_for(tmp_path)
    before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in tmp_path.rglob("*") if p.is_file()}
    build(tmp_path, anchor)
    after = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in tmp_path.rglob("*") if p.is_file()}
    assert after == before


# --- strict loading and per-file verification ------------------------------------------------------------------

@pytest.fixture
def written(tmp_path):
    m = build(tmp_path, make_tree(tmp_path))
    out = tmp_path / "m.json"
    rm.write_manifest(m, str(out))
    return tmp_path, out, m


def test_load_round_trip(written):
    _, out, m = written
    assert rm.load_manifest(str(out)) == m


@pytest.mark.parametrize("edit,why", [
    (lambda s: s.replace('"lines": 3', '"lines": 4', 1), "manifest_sha256"),
    (lambda s: s.replace('{', '{"manifest_version": 1, ', 1), "duplicate key"),
    (lambda s: s.replace('{', '{"extra": 1, ', 1), "keys"),
    (lambda s: s[:-10], "JSON"),
    (lambda s: s.replace('"lines": 3', '"lines": NaN', 1), "JSON"),
])
def test_load_rejects_tampered_or_malformed_manifest(written, edit, why):
    _, out, _ = written
    out.write_text(edit(out.read_text()))
    with pytest.raises(rm.ManifestError, match=why):
        rm.load_manifest(str(out))


def test_load_rejects_oversize_manifest(written, monkeypatch):
    _, out, _ = written
    monkeypatch.setattr(rm, "MAX_MANIFEST_BYTES", 100)
    with pytest.raises(rm.ManifestError, match="larger than"):
        rm.load_manifest(str(out))


def test_verify_file_accepts_the_recorded_bytes_only(written):
    root, _, m = written
    rel = f"{rm.RAW_DIR}/alpha_wazuh.json"
    assert rm.verify_file(m, rel, root=str(root))["sha256"] == m["files"][rel]["sha256"]
    _flip(root / rel, 3)
    with pytest.raises(rm.ManifestError, match="sha256"):
        rm.verify_file(m, rel, root=str(root))
    (root / rel).write_bytes((root / rel).read_bytes() + b"\n")
    with pytest.raises(rm.ManifestError, match="size"):
        rm.verify_file(m, rel, root=str(root))


@pytest.mark.parametrize("rel", ["../etc/passwd", "/etc/passwd", f"{rm.RAW_DIR}/../../x", "data/raw/ait_ads/nope.json",
                                 "", "data\x00/x"])
def test_verify_file_rejects_paths_not_in_the_manifest(written, rel):
    root, _, m = written
    with pytest.raises(rm.ManifestError, match="not in the manifest"):
        rm.verify_file(m, rel, root=str(root))


def test_verify_file_rejects_symlink_escaping_the_root(written, tmp_path_factory):
    root, _, m = written
    rel = f"{rm.RAW_DIR}/alpha_aminer.json"
    outside = tmp_path_factory.mktemp("outside") / "a.json"
    outside.write_bytes((root / rel).read_bytes())
    os.remove(root / rel)
    os.symlink(outside, root / rel)
    with pytest.raises(rm.ManifestError, match="regular file"):
        rm.verify_file(m, rel, root=str(root))


# --- the committed manifest (real data) ------------------------------------------------------------------------

HAVE_RAW = os.path.isfile(os.path.join(ROOT, rm.ZIP))
needs_raw = pytest.mark.skipif(not HAVE_RAW, reason="data/raw/ait_ads not present")


def test_layout_constants_match_pipeline_config():
    cfg = load_config()
    assert os.path.join(ROOT, rm.RAW_DIR) == cfg["paths"]["raw_dir"]
    assert os.path.join(ROOT, rm.CONFIG_DIR) == cfg["paths"]["server_configs_dir"]
    m = rm.load_manifest()
    assert m["scenarios"] == cfg["scenarios"]


@needs_raw
def test_committed_manifest_equals_a_fresh_build_of_the_full_chain():
    assert rm.build_manifest() == rm.load_manifest()


@needs_raw
def test_every_committed_entry_verifies_against_the_files_on_disk():
    m = rm.load_manifest()
    assert len(m["files"]) == 16 + 1 + 8
    for rel in m["files"]:
        rm.verify_file(m, rel)
