"""Append-only JSONL audit log (design §11): one canonical-JSON object per event, rotated by size.
Callers pass only identifiers, codes and counts -- never request bodies, IPs, alert rows or label contents."""
import logging
import logging.handlers
import os
from datetime import datetime, timezone

from src.data.raw_manifest import canonical_json


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class AuditLog:
    def __init__(self, path, max_bytes, backups, instance_id):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.instance_id = instance_id
        self.handler = logging.handlers.RotatingFileHandler(path, maxBytes=max_bytes, backupCount=backups,
                                                            encoding="utf-8")
        self.handler.setFormatter(logging.Formatter("%(message)s"))
        self.log = logging.getLogger(f"src.backend.audit.{instance_id}")
        self.log.propagate = False
        self.log.setLevel(logging.INFO)
        self.log.addHandler(self.handler)

    def event(self, event, **fields):
        rec = {"ts_utc": utc_now(), "event": event, "instance_id": self.instance_id, **fields}
        self.log.info(canonical_json(rec).decode("utf-8"))

    def close(self):
        self.log.removeHandler(self.handler)
        self.handler.close()
