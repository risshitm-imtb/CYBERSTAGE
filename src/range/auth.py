"""Request signing for the range ingest (standard library only).

HMAC-SHA256 over "<unix seconds>\n<raw body>" with a shared 32-byte key. The key itself never crosses the network, a
captured request expires after max_skew_s, and a replay inside that window only re-sends event ids the spool already
holds (duplicates are dropped). The body is not encrypted: lab telemetry, on the lab's own network segment.

    X-CyberStage-Timestamp: 1734500000
    X-CyberStage-Signature: sha256=<hex>

Key file: 64 hex characters (python -m src.range.keygen writes one, mode 0600).
"""
import hashlib
import hmac
import os
import re
import secrets
import stat

HEADER_TS = "x-cyberstage-timestamp"
HEADER_SIG = "x-cyberstage-signature"
KEY_RE = re.compile(r"[0-9a-f]{64}")


class KeyFileError(ValueError):
    pass


def signature(key, ts, body):
    return "sha256=" + hmac.new(key, str(ts).encode() + b"\n" + body, hashlib.sha256).hexdigest()


def verify(key, ts, sig, body, now, max_skew_s):
    """None when the request is authentic and fresh, else an error code."""
    if not ts or not sig:
        return "signature_missing"
    if not ts.isdigit() or len(ts) > 12:
        return "signature_invalid"
    if abs(now - int(ts)) > max_skew_s:
        return "signature_expired"
    if not hmac.compare_digest(signature(key, ts, body), sig):
        return "signature_invalid"
    return None


def load_key(path, check_permissions=True):
    try:
        st = os.stat(path)
        with open(path, encoding="ascii") as fh:
            text = fh.read().strip()
    except (OSError, UnicodeDecodeError) as e:
        raise KeyFileError(f"cannot read the key file {path}: {e}") from None
    if not KEY_RE.fullmatch(text):
        raise KeyFileError(f"{path} must hold exactly 64 lowercase hex characters (python -m src.range.keygen)")
    if check_permissions and os.name == "posix" and st.st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        raise KeyFileError(f"{path} is readable by other users: chmod 600 {path}")
    return bytes.fromhex(text)


def generate_key(path):
    """Write a new random key; never overwrites an existing file."""
    os.makedirs(os.path.dirname(path) or ".", mode=0o700, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as fh:
        fh.write(secrets.token_hex(32) + "\n")
    return path
