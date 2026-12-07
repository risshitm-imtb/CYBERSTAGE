"""Raw-file integrity for ingestion (design §5.2-5.3).

Before the read: every file of the scenario is re-hashed against configs/raw_data_manifest.json (regular file,
inside the data root, size + SHA-256). During the read: the Stage 4.5 adapter gets HashingOpener callables, which
yield the file's lines unchanged while hashing them; each pass must end with the manifest's SHA-256, size and line
count, so the bytes the adapter parsed are exactly the verified bytes. Paths come only from manifest keys.
"""
import hashlib
from contextlib import contextmanager

from src.data import raw_manifest as rm
from src.predict.raw_adapter import MAX_LINE_BYTES


class IntegrityError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


class Cancelled(Exception):
    pass


def scenario_files(sc):
    """Manifest keys of one scenario's inputs (the only files ingestion may open)."""
    return {"wazuh": f"{rm.RAW_DIR}/{sc}_wazuh.json", "aminer": f"{rm.RAW_DIR}/{sc}_aminer.json",
            "server_config": f"{rm.CONFIG_DIR}/{sc}.yaml"}


def verify_before(manifest, rel, root, code="integrity_mismatch"):
    try:
        return rm.verify_file(manifest, rel, root=root)
    except rm.ManifestError as e:
        raise IntegrityError("raw_file_missing" if str(e).endswith(": missing") else code, str(e)) from None
    except OSError as e:
        raise IntegrityError(code, f"{rel}: unreadable ({e.strerror})") from None


def _open(path):
    return open(path, "rb")


class HashingOpener:
    """Zero-argument opener for raw_adapter.RawSource; counts the passes that ended with the verified bytes."""

    def __init__(self, root, rel, entry, cancel):
        self.path = rm._regular(root, rel)         # same containment / regular-file rule as the manifest checks
        self.rel, self.entry, self.cancel = rel, entry, cancel
        self.verified_passes = 0

    @contextmanager
    def __call__(self):
        with _open(self.path) as fh:
            yield self._lines(fh)

    def _lines(self, fh):
        h, size, n = hashlib.sha256(), 0, 0
        while True:
            if self.cancel.is_set():
                raise Cancelled
            line = fh.readline(MAX_LINE_BYTES + 1)
            if not line:
                break
            h.update(line)
            size += len(line)
            if len(line) > MAX_LINE_BYTES and not line.endswith(b"\n"):     # hash the rest; the adapter rejects it
                while (rest := fh.readline(MAX_LINE_BYTES)):
                    h.update(rest)
                    size += len(rest)
                    if rest.endswith(b"\n"):
                        break
            n += 1
            yield line
        e = self.entry
        if (h.hexdigest(), size, n) != (e["sha256"], e["bytes"], e["lines"]):
            raise IntegrityError("read_changed_during_ingestion",
                                 f"{self.rel}: bytes read differ from the verified file (sha256/size/lines)")
        self.verified_passes += 1
