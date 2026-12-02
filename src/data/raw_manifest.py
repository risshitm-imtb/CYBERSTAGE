"""Stage 4.6.1: trusted SHA-256 manifest of the raw AIT-ADS files (configs/raw_data_manifest.json).

Built once from an unbroken trust chain and refused on any break (reports/stage4_6_backend_design.md §5.1):
  1. anchor   -- the Zenodo record's published md5 and size of ait_ads.zip and labels.csv (pinned in ANCHOR);
  2. archive  -- local ait_ads.zip matches the anchor;
  3. members  -- the zip holds exactly <scenario>_{wazuh,aminer}.json for the configured scenarios; each member's
                 decompressed bytes (CRC-32 checked) equal the extracted file under data/raw/ait_ads;
  4. labels   -- labels.csv matches the anchor and the SHA-256 pinned in the model manifest;
  5. configs  -- each server_configs/<scenario>.yaml matches its official git blob SHA-1
                 (configs/server_configs_manifest.csv);
  6. audit    -- bytes and lines of every alert file equal results/audit_raw_summary.json;
  7. self-hash: manifest_sha256 = SHA-256 of canonical_json(manifest without its manifest_sha256 key).
Read-only on data/raw. Usage: python -m src.data.raw_manifest build [--replace] | verify
"""
import csv
import hashlib
import io
import json
import os
import re
import sys
import tempfile
import zipfile
import zlib

from src.data.labels import ROOT, load_config

RAW_DIR = "data/raw/ait_ads"
CONFIG_DIR = "data/raw/server_configs"
ZIP = f"{RAW_DIR}/ait_ads.zip"
LABELS = f"{RAW_DIR}/labels.csv"
SERVER_CONFIGS_MANIFEST = "configs/server_configs_manifest.csv"
AUDIT_SUMMARY = "results/audit_raw_summary.json"
MODEL_MANIFEST = "models/rf_recency_v1/manifest.json"
MANIFEST_PATH = "configs/raw_data_manifest.json"
MANIFEST_VERSION = 1
MAX_MANIFEST_BYTES = 1 << 20
KINDS = ("wazuh", "aminer")
TOP_KEYS = {"manifest_version", "anchor", "archive", "files", "scenarios", "evidence", "manifest_sha256"}
ANCHOR = {   # https://zenodo.org/api/records/8263181, retrieved 2026-12-02 (version 1, is_last: true)
    "source": "Zenodo", "doi": "10.5281/zenodo.8263181", "record": "8263181", "version": "1",
    "api_url": "https://zenodo.org/api/records/8263181", "retrieved_utc": "2026-12-02",
    "files": {"ait_ads.zip": {"bytes": 96202946, "md5": "43db6b1f0996e0024befd617706c50e9"},
              "labels.csv": {"bytes": 3703, "md5": "60ff33796c77fd2136c4d1a4bc841bd9"}},
}
_SCENARIO = re.compile(r"[A-Za-z0-9_-]{1,64}")
_HEX64 = re.compile(r"[0-9a-f]{64}")


class ManifestError(ValueError):
    pass


def canonical_json(obj):
    """Deterministic bytes: sorted keys, no whitespace, UTF-8, NaN/Infinity rejected (design §11.1)."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def self_hash(m):
    return hashlib.sha256(canonical_json({k: v for k, v in m.items() if k != "manifest_sha256"})).hexdigest()


def _digest(fh):
    """Stream -> sha256, md5, bytes, lines (newline count, plus one for an unterminated last line)."""
    s, m, n, lines, last = hashlib.sha256(), hashlib.md5(), 0, 0, b"\n"
    for b in iter(lambda: fh.read(1 << 20), b""):
        s.update(b), m.update(b)
        n += len(b)
        lines += b.count(b"\n")
        last = b[-1:]
    return {"sha256": s.hexdigest(), "md5": m.hexdigest(), "bytes": n, "lines": lines + (last != b"\n")}


def _regular(root, rel):
    """Absolute path of rel: must exist, be a regular file (not a symlink) and resolve inside root."""
    p = os.path.join(root, rel)
    if not os.path.lexists(p):
        raise ManifestError(f"{rel}: missing")
    if os.path.islink(p) or not os.path.isfile(p):
        raise ManifestError(f"{rel}: not a regular file")
    base = os.path.realpath(root)
    if os.path.commonpath([base, os.path.realpath(p)]) != base:
        raise ManifestError(f"{rel}: resolves outside {base}")
    return p


def _file_digest(root, rel):
    with open(_regular(root, rel), "rb") as fh:
        return _digest(fh)


def _strict_json(data, what):
    def no_dups(pairs):
        d = {}
        for k, v in pairs:
            if k in d:
                raise ManifestError(f"{what}: duplicate key {k!r}")
            d[k] = v
        return d

    def no_constants(c):
        raise ValueError(f"non-standard constant {c}")

    try:
        return json.loads(data, object_pairs_hook=no_dups, parse_constant=no_constants)
    except ManifestError:
        raise
    except (ValueError, RecursionError) as e:
        raise ManifestError(f"{what}: invalid JSON ({str(e)[:120]})") from None


def _read_small(root, rel, limit=8 << 20):
    with open(_regular(root, rel), "rb") as fh:
        data = fh.read(limit + 1)
    if len(data) > limit:
        raise ManifestError(f"{rel}: larger than {limit} bytes")
    return data


def build_manifest(root=ROOT, scenarios=None, anchor=ANCHOR):
    """Verify the whole chain and return the manifest dict; raises ManifestError at the first broken link."""
    scenarios = list(load_config()["scenarios"] if scenarios is None else scenarios)
    bad = [s for s in scenarios if not (isinstance(s, str) and _SCENARIO.fullmatch(s))]
    if bad or not scenarios or len(set(scenarios)) != len(scenarios):
        raise ManifestError(f"invalid scenario list {scenarios!r}")
    files = {}

    # 1-2. archive against the published anchor
    za = anchor["files"]["ait_ads.zip"]
    arc = _file_digest(root, ZIP)
    if (arc["bytes"], arc["md5"]) != (za["bytes"], za["md5"]):
        raise ManifestError(f"ait_ads.zip: md5/size {arc['md5']}/{arc['bytes']} differ from the published anchor "
                            f"{za['md5']}/{za['bytes']}")

    # audit counts (step 6) for the alert files
    audit = {e["path"]: e for e in _strict_json(_read_small(root, AUDIT_SUMMARY), AUDIT_SUMMARY)}

    # 3. members == extracted files
    expected = sorted(f"{sc}_{k}.json" for sc in scenarios for k in KINDS)
    with zipfile.ZipFile(_regular(root, ZIP)) as z:
        infos = z.infolist()
        names = sorted(i.filename for i in infos)
        if names != expected:
            raise ManifestError(f"zip members {names[:20]} differ from the expected {expected[:20]}")
        for info in infos:
            name = info.filename
            try:
                with z.open(info) as fh:
                    mem = _digest(fh)
            except (zipfile.BadZipFile, zlib.error, EOFError, OSError) as e:
                raise ManifestError(f"zip member {name}: unreadable or corrupt ({str(e)[:120]})") from None
            rel = f"{RAW_DIR}/{name}"
            ext = _file_digest(root, rel)
            if (ext["bytes"], ext["sha256"]) != (mem["bytes"], mem["sha256"]):
                raise ManifestError(f"{rel}: differs from zip member {name}")
            a = audit.get(name)
            if a is None:
                raise ManifestError(f"{rel}: no entry in {AUDIT_SUMMARY}")
            if ext["bytes"] != a["bytes"]:
                raise ManifestError(f"{rel}: {ext['bytes']} bytes != audit {a['bytes']} bytes")
            if ext["lines"] != a["scalars"]["lines"]:
                raise ManifestError(f"{rel}: {ext['lines']} lines != audit {a['scalars']['lines']} lines")
            sc, kind = name[:-5].rsplit("_", 1)
            files[rel] = {"kind": kind, "scenario": sc, "sha256": ext["sha256"], "bytes": ext["bytes"],
                          "lines": ext["lines"], "zip_member": name, "zip_crc32": info.CRC}

    # 4. labels: published anchor + model manifest
    la = anchor["files"]["labels.csv"]
    lab = _file_digest(root, LABELS)
    if (lab["bytes"], lab["md5"]) != (la["bytes"], la["md5"]):
        raise ManifestError(f"labels.csv: md5/size {lab['md5']}/{lab['bytes']} differ from the published anchor")
    pinned = _strict_json(_read_small(root, MODEL_MANIFEST), MODEL_MANIFEST).get("data", {}).get(LABELS)
    if lab["sha256"] != pinned:
        raise ManifestError(f"labels.csv: sha256 {lab['sha256']} differs from the model manifest ({pinned})")
    files[LABELS] = {"kind": "labels", "sha256": lab["sha256"], "bytes": lab["bytes"], "md5": lab["md5"]}

    # 5. server configs: official git blobs
    rows = {r["file"]: r for r in csv.DictReader(io.StringIO(_read_small(root, SERVER_CONFIGS_MANIFEST).decode()))}
    for sc in scenarios:
        rel, row = f"{CONFIG_DIR}/{sc}.yaml", rows.get(f"{sc}.yaml")
        if row is None:
            raise ManifestError(f"{rel}: no row in {SERVER_CONFIGS_MANIFEST}")
        data = _read_small(root, rel)
        blob = hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()
        if blob != row["git_blob_sha1"]:
            raise ManifestError(f"{rel}: git blob sha1 {blob} differs from the official {row['git_blob_sha1']}")
        files[rel] = {"kind": "server_config", "scenario": sc, "sha256": hashlib.sha256(data).hexdigest(),
                      "bytes": len(data), "git_blob_sha1": blob, "source_commit": row["commit"]}

    m = {"manifest_version": MANIFEST_VERSION, "anchor": anchor, "scenarios": scenarios, "files": files,
         "archive": {"path": ZIP, "bytes": arc["bytes"], "md5": arc["md5"], "sha256": arc["sha256"]},
         "evidence": {rel: _file_digest(root, rel)["sha256"]
                      for rel in (AUDIT_SUMMARY, SERVER_CONFIGS_MANIFEST, MODEL_MANIFEST)}}
    m["manifest_sha256"] = self_hash(m)
    return m


def _check(m, what):
    if not isinstance(m, dict) or set(m) != TOP_KEYS:
        got = sorted(m) if isinstance(m, dict) else type(m).__name__
        raise ManifestError(f"{what}: unexpected keys {got}; expected {sorted(TOP_KEYS)}")
    if m["manifest_version"] != MANIFEST_VERSION:
        raise ManifestError(f"{what}: unsupported manifest_version {m['manifest_version']!r}")
    if not isinstance(m["files"], dict) or not m["files"]:
        raise ManifestError(f"{what}: files must be a non-empty object")
    for rel, e in m["files"].items():
        parts = rel.split("/")
        if rel.startswith("/") or "\x00" in rel or any(p in ("", ".", "..") for p in parts):
            raise ManifestError(f"{what}: unsafe path {rel!r}")
        if not (isinstance(e, dict) and isinstance(e.get("sha256"), str) and _HEX64.fullmatch(e["sha256"])
                and type(e.get("bytes")) is int and e["bytes"] >= 0):
            raise ManifestError(f"{what}: entry {rel!r} needs a sha256 and a byte count")
    if m["manifest_sha256"] != self_hash(m):
        raise ManifestError(f"{what}: manifest_sha256 mismatch (manifest edited or corrupted)")


def write_manifest(m, path=None, replace=False):
    """Atomic write (temp file + rename). An existing, different manifest is replaced only with replace=True."""
    path = path or os.path.join(ROOT, MANIFEST_PATH)
    _check(m, "manifest to write")
    text = (json.dumps(m, indent=2, sort_keys=True, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")
    if os.path.exists(path):
        with open(path, "rb") as fh:
            if fh.read() == text:
                return path
        if not replace:
            raise ManifestError(f"{path} exists with different content; pass replace=True (--replace) to replace it")
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".raw_manifest.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    return path


def load_manifest(path=None):
    """Strictly parsed and self-hash-checked manifest (duplicate keys, NaN, unknown keys, > 1 MiB rejected)."""
    path = path or os.path.join(ROOT, MANIFEST_PATH)
    with open(path, "rb") as fh:
        data = fh.read(MAX_MANIFEST_BYTES + 1)
    if len(data) > MAX_MANIFEST_BYTES:
        raise ManifestError(f"{path}: larger than {MAX_MANIFEST_BYTES} bytes")
    m = _strict_json(data, path)
    _check(m, path)
    return m


def verify_file(m, rel, root=ROOT):
    """Re-hash one manifest entry on disk; only manifest keys are accepted (no client-chosen paths)."""
    if not isinstance(rel, str) or rel not in m["files"]:
        raise ManifestError(f"{rel!r} is not in the manifest")
    e = m["files"][rel]
    got = _file_digest(root, rel)
    if got["bytes"] != e["bytes"]:
        raise ManifestError(f"{rel}: size {got['bytes']} != manifest {e['bytes']}")
    if got["sha256"] != e["sha256"]:
        raise ManifestError(f"{rel}: sha256 {got['sha256']} != manifest {e['sha256']}")
    return e


def main(argv):
    if argv[:1] == ["build"] and set(argv[1:]) <= {"--replace"}:
        m = build_manifest()
        path = write_manifest(m, replace="--replace" in argv)
        print(f"wrote {os.path.relpath(path, ROOT)}: {len(m['files'])} files, manifest_sha256 {m['manifest_sha256']}")
    elif argv == ["verify"]:
        m = load_manifest()
        if build_manifest() != m:
            raise ManifestError("committed manifest differs from a fresh build of the chain")
        for rel in m["files"]:
            verify_file(m, rel)
        print(f"ok: full chain re-verified, {len(m['files'])} files, manifest_sha256 {m['manifest_sha256']}")
    else:
        print(__doc__.strip().splitlines()[-1], file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
