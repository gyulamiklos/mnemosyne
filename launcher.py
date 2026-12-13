"""
Mnemosyne launcher — PyInstaller entry point and development runner.

Usage:
  python launcher.py          (development)
  ./dist/Mnemosyne/Mnemosyne  (packaged build)
"""

import mimetypes
import os
import sys
import socket
import threading
import time
import webbrowser
from pathlib import Path

# Windows registry often maps .js → text/plain; override to ensure correct MIME types
mimetypes.add_type('application/javascript', '.js')
mimetypes.add_type('application/javascript', '.mjs')
mimetypes.add_type('text/css', '.css')
mimetypes.add_type('image/svg+xml', '.svg')

# ── Path resolution: frozen (PyInstaller) vs development ──────────────────────
if getattr(sys, 'frozen', False):
    # _MEIPASS: where PyInstaller extracts bundled code/libs/assets
    BUNDLE_DIR = Path(sys._MEIPASS)
    # User data (projects, config) live next to the .exe, NOT in temp extraction dir
    APP_DIR = Path(sys.executable).parent
else:
    BUNDLE_DIR = Path(__file__).parent
    APP_DIR = Path(__file__).parent

os.environ.setdefault('MNEMOSYNE_APP_DIR', str(APP_DIR))
os.environ.setdefault('MNEMOSYNE_BUNDLE_DIR', str(BUNDLE_DIR))

# On Linux the PyInstaller bootloader points LD_LIBRARY_PATH at the bundle, and every
# child process inherits it. xdg-open then started the system browser against the
# bundle's older GLib, which died with a symbol lookup error, so the app ran with no
# window. The dynamic loader read the variable when this process started, so putting
# the original back changes only what children see, not how the app loads its own libs.
# It runs again right before the browser opens, because importing cv2 adds a path of
# its own to the variable after this point.
_ORIG_LD = os.environ.pop('LD_LIBRARY_PATH_ORIG', None)


def _restore_system_library_path() -> None:
    if not (getattr(sys, 'frozen', False) and sys.platform.startswith('linux')):
        return
    if _ORIG_LD is not None:
        os.environ['LD_LIBRARY_PATH'] = _ORIG_LD
    else:
        os.environ.pop('LD_LIBRARY_PATH', None)


_restore_system_library_path()

# ── One instance per app folder ───────────────────────────────────────────────
# Launching again from the menu used to start a second server on the same project
# databases. The running one records its port here; a later launch that finds it
# answering opens the browser on it and exits. This runs before backend is imported,
# because that import alone activates and migrates a project.
INSTANCE_FILE = Path(os.environ['MNEMOSYNE_APP_DIR']) / '.mnemosyne-instance.json'


def _running_instance_port() -> int | None:
    import json
    import urllib.request
    try:
        port = int(json.loads(INSTANCE_FILE.read_text(encoding='utf-8'))['port'])
        # Any server could hold a recycled port; only a Mnemosyne answers this shape.
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/update/status', timeout=2) as r:
            if 'current_version' in json.loads(r.read()):
                return port
    except Exception:
        pass
    return None


def _record_instance(port: int) -> None:
    import atexit
    import json
    try:
        INSTANCE_FILE.write_text(json.dumps({'port': port, 'pid': os.getpid()}), encoding='utf-8')
    except OSError:
        return                                  # a read-only folder only loses the check

    def _forget() -> None:
        try:
            if json.loads(INSTANCE_FILE.read_text(encoding='utf-8')).get('pid') == os.getpid():
                INSTANCE_FILE.unlink()
        except Exception:
            pass
    atexit.register(_forget)


if __name__ == '__main__':
    _existing = _running_instance_port()
    if _existing is not None:
        print(f'\n  Mnemosyne already runs -> http://localhost:{_existing}\n')
        webbrowser.open(f'http://localhost:{_existing}')
        sys.exit(0)

if str(BUNDLE_DIR) not in sys.path:
    sys.path.insert(0, str(BUNDLE_DIR))

import uvicorn  # noqa: E402 — must be after sys.path setup
from backend.main import app  # noqa: E402


# ── Utilities ──────────────────────────────────────────────────────────────────

def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('', 0))
        return s.getsockname()[1]


def _open_browser(port: int) -> None:
    # Wait until the server actually responds before opening the browser
    import urllib.request
    deadline = time.time() + 30
    while time.time() < deadline:
        try:
            urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=1)
            break
        except Exception:
            time.sleep(0.5)
    _restore_system_library_path()
    webbrowser.open(f'http://localhost:{port}')


# ── Main ───────────────────────────────────────────────────────────────────────

if __name__ == '__main__':
    port = _free_port()
    _record_instance(port)
    threading.Thread(target=_open_browser, args=(port,), daemon=True).start()

    print(f'\n  Mnemosyne -> http://localhost:{port}')
    print('  Bezarashoz nyomd Ctrl+C (vagy zard be ezt az ablakot)\n')

    uvicorn.run(app, host='127.0.0.1', port=port, log_level='warning')
