"""python -m src.range.keygen [--config configs/range_ingest.yaml]: create the shared ingest key (never overwrites)."""
import argparse
import sys

from src.range.auth import generate_key
from src.range.config import CONFIG_PATH, RangeConfigError, load_range_config


def main(argv):
    ap = argparse.ArgumentParser(prog="python -m src.range.keygen")
    ap.add_argument("--config", default=CONFIG_PATH)
    args = ap.parse_args(argv)
    try:
        path = load_range_config(args.config).key_file
        generate_key(path)
    except FileExistsError:
        print(f"refusing: {path} already exists (delete it yourself to rotate the key)", file=sys.stderr)
        return 1
    except (RangeConfigError, OSError) as e:
        print(f"refusing: {e}", file=sys.stderr)
        return 2
    print(f"wrote {path} (mode 0600). Copy it to the Windows laptop by hand (USB stick); do not paste it anywhere.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
