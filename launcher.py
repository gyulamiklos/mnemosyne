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
# answering opens a window on it and exits. This runs before backend is imported,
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


if str(BUNDLE_DIR) not in sys.path:
    sys.path.insert(0, str(BUNDLE_DIR))

from backend import app_window  # noqa: E402 — opens no project, unlike backend.main

WANTS_TAB = app_window.tab_by_variable()


def _show_running(port: int) -> bool:
    """Show the app that already runs. False if it was just quitting and is gone now."""
    import json
    import urllib.request
    answer = 'tab'
    if not WANTS_TAB:
        # The running app opens the window, because it has to know when that is closed.
        try:
            request = urllib.request.Request(f'http://127.0.0.1:{port}/api/app/window', data=b'', method='POST')
            with urllib.request.urlopen(request, timeout=10) as r:
                answer = json.loads(r.read())['result']
        except Exception:
            pass                                # an older version without this endpoint
    if answer == 'closing':
        deadline = time.time() + 30
        while time.time() < deadline:
            if _running_instance_port() is None:
                return False
            time.sleep(0.5)
    if answer != 'opened':
        webbrowser.open(f'http://localhost:{port}')
    return True


if __name__ == '__main__':
    _existing = _running_instance_port()
    if _existing is not None and _show_running(_existing):
        print(f'\n  Mnemosyne already runs -> http://localhost:{_existing}\n')
        sys.exit(0)

import uvicorn  # noqa: E402 — must be after sys.path setup
from backend.main import app  # noqa: E402
from backend.project_manager import project_manager  # noqa: E402


# ── Utilities ──────────────────────────────────────────────────────────────────

def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('', 0))
        return s.getsockname()[1]


def _busy() -> bool:
    """Work that goes on without a window and should not be cut off."""
    from backend import hub_pull, hub_sync, main, maintenance, scanner, transcriber, updater
    return (bool(main.imports_running) or any(module.get_status()['running'] for module in (scanner, transcriber, maintenance))
            or any(job.state()['running'] for job in (hub_sync.publishing, hub_sync.collecting, hub_pull.pulling))
            or updater.get_state()['status'] in ('downloading', 'applying'))


def _quit_with_window(window: app_window.AppWindow, server: uvicorn.Server) -> None:
    while not window.should_quit(_busy):
        time.sleep(1)
    # uvicorn lets a request that still runs finish. The timer is for one that never does:
    # nobody would see an app that hangs without a window.
    backstop = threading.Timer(600, lambda: os._exit(0))
    backstop.daemon = True
    backstop.start()
    server.should_exit = True


def _open_browser(port: int, server: uvicorn.Server) -> None:
    # Wait until the server actually responds before opening the browser
    import urllib.request
    deadline = time.time() + 30
    while time.time() < deadline:
        try:
            urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=1)
            break
        except Exception:
            time.sleep(0.5)
    if app_window.current is not None:
        app_window.current.open(f'http://localhost:{port}')
        _quit_with_window(app_window.current, server)
    else:
        _restore_system_library_path()
        webbrowser.open(f'http://localhost:{port}')


# ── Main ───────────────────────────────────────────────────────────────────────

if __name__ == '__main__':
    port = _free_port()
    _record_instance(port)
    _restore_system_library_path()              # asking for the usual browser starts a system program
    browser = None if WANTS_TAB else app_window.choose(app_window.installed_browsers(), project_manager.window_browser())
    if browser:
        app_window.current = app_window.AppWindow(
            # Two browsers must not share a profile: one written by a newer version may not open in the other.
            browser.path, Path(os.environ['MNEMOSYNE_APP_DIR']) / '.mnemosyne-window' / browser.id,
            open_tab=webbrowser.open, before_start=_restore_system_library_path)
    server = uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=port, log_level='warning'))
    threading.Thread(target=_open_browser, args=(port, server), daemon=True).start()

    print(f'\n  Mnemosyne -> http://localhost:{port}')
    print('  Bezarashoz nyomd Ctrl+C (vagy zard be ezt az ablakot)\n')

    try:
        server.run()
    except KeyboardInterrupt:
        pass                                    # uvicorn raises it again after its shutdown
    finally:
        app_window.close_current()
