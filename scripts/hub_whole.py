#!/usr/bin/env python3
"""Points 1 to 8 of the end-to-end check, and then the hub they leave behind, for scripts/browser/hub_whole.mjs.

    MNEMOSYNE_APP_DIR=<scratch> scripts/hub_whole.py <empty folder>

Plays tests/test_hub_whole.py, starts a hub on its data, prints one line of JSON and runs until it is stopped.
"""

import json
import os
import signal
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]

from hub_sample import start  # noqa: E402


def main() -> None:
    if "MNEMOSYNE_APP_DIR" not in os.environ or len(sys.argv) != 2:
        raise SystemExit(__doc__)
    folder = Path(sys.argv[1]).resolve()
    folder.mkdir(parents=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    played = subprocess.run([sys.executable, "-W", "ignore", "-m", "unittest", "test_hub_whole"], cwd=ROOT / "tests", text=True,
                            capture_output=True, env={**os.environ, "HUB_WHOLE_KEEP": str(folder)})
    if played.returncode:
        raise SystemExit(played.stderr)
    hub, address = start(folder / "data")
    try:
        print(json.dumps(json.loads((folder / "who.json").read_text(encoding="utf-8")) | {"address": address}), flush=True)
        hub.wait()
    finally:
        hub.terminate()
        hub.wait(10)


if __name__ == "__main__":
    main()
