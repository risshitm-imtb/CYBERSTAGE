"""python -m src.backend [--config configs/backend.yaml] [--range-config configs/range_ingest.yaml] -- one uvicorn
worker on a loopback address only."""
import argparse
import sys

import uvicorn

from src.backend.app import create_app
from src.backend.settings import SETTINGS_PATH, SettingsError, load_settings


def main(argv):
    ap = argparse.ArgumentParser(prog="python -m src.backend")
    ap.add_argument("--config", default=SETTINGS_PATH)
    ap.add_argument("--range-config", default=None, help="live cyber-range settings (default configs/range_ingest.yaml)")
    args = ap.parse_args(argv)
    try:
        s = load_settings(args.config)              # refuses any non-loopback host
    except SettingsError as e:
        print(f"refusing to start: {e}", file=sys.stderr)
        return 2
    uvicorn.run(create_app(s, range_config=args.range_config), host=s.host, port=s.port, limit_concurrency=32, timeout_keep_alive=5,
                proxy_headers=False, server_header=False, access_log=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
