"""The app's own window: an installed Chrome, Edge or Chromium in app mode.

launcher.py makes one AppWindow and leaves it in `current`; without it (development, or
MNEMOSYNE_BROWSER=tab) `current` is None and the UI is an ordinary browser tab.

When is the window closed? The browser runs on a profile folder of its own, so the process
started here normally lives exactly as long as its windows. Two cases break that, and there
the pages themselves say when they come and go (`page()`):

* the browser hands the window to a process that already runs on the profile and returns at
  once, for example when a window outlived a crash of the app;
* on macOS the browser stays running after its last window is closed.

Standard library only, and importing it opens no project: a second launch uses it before
the backend is imported.
"""

import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Callable

# A browser that ends sooner than this may only have passed the window on. Generous, since
# a cold start is slow, and taking that for a closed window would stop an app in use.
HANDOVER_SECONDS = 20.0
# A reload says goodbye too, and comes back under a new id.
PAGE_GRACE_SECONDS = 10.0

_MAC_APPS = ('Google Chrome', 'Microsoft Edge', 'Chromium')
_WINDOWS_PATHS = (r'Google\Chrome\Application\chrome.exe', r'Microsoft\Edge\Application\msedge.exe',
                  r'Chromium\Application\chrome.exe')
_LINUX_COMMANDS = ('google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable',
                   'chromium', 'chromium-browser')


def find_browser(platform: str = sys.platform, env=os.environ,
                 exists: Callable[[str], bool] = os.path.isfile, which=shutil.which) -> str | None:
    """The program that can open an app window, or None."""
    if platform == 'win32':
        folders = [env.get(name) for name in ('PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA')]
        candidates = [f'{folder}\\{path}' for path in _WINDOWS_PATHS for folder in folders if folder]
    elif platform == 'darwin':
        folders = ['/Applications', f"{env.get('HOME', '')}/Applications"]
        candidates = [f'{folder}/{name}.app/Contents/MacOS/{name}' for name in _MAC_APPS for folder in folders]
    else:
        return next((path for path in map(which, _LINUX_COMMANDS) if path), None)
    return next((path for path in candidates if exists(path)), None)


def _start(command: list[str]) -> subprocess.Popen:
    # A group of its own, so that Ctrl+C in the app's terminal reaches only the app.
    own_group = ({'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP} if sys.platform == 'win32'
                 else {'start_new_session': True})
    return subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, **own_group)


class AppWindow:
    def __init__(self, browser: str, profile: Path, open_tab: Callable[[str], object],
                 before_start: Callable[[], None] = lambda: None, start=_start,
                 clock: Callable[[], float] = time.monotonic, stays_running: bool = sys.platform == 'darwin'):
        self._browser = browser
        self._profile = profile
        self._open_tab = open_tab            # used when the browser turns out not to work
        self._before_start = before_start
        self._start = start
        self._clock = clock
        self._stays_running = stays_running  # the process outlives its windows (macOS)
        self._lock = threading.RLock()
        self._running: list = []             # browser processes started here and not ended
        self._handed_over = False
        self._ended = False
        self._tab = False
        self._closing = False
        self._pages: set[str] = set()
        self._page_seen = False
        self._last_goodbye = 0.0

    def open(self, url: str) -> bool:
        """Open a window. False once the app is on its way out."""
        with self._lock:
            if self._closing:
                return False
            if self._tab:
                self._open_tab(url)
                return True
            try:
                self._before_start()
                self._profile.mkdir(parents=True, exist_ok=True)
                process = self._start([
                    self._browser, f'--app={url}', f'--user-data-dir={self._profile}',
                    '--no-first-run', '--no-default-browser-check', '--disable-background-mode',
                    '--disable-component-update', '--hide-crash-restore-bubble'])
            except OSError:
                self._fall_back(url)
                return True
            started = self._clock()
            self._running.append(process)
            self._ended = self._handed_over = False
            self._page_seen = bool(self._pages)
        threading.Thread(target=self._wait, args=(process, url, started), daemon=True, name='app-window').start()
        return True

    def _fall_back(self, url: str) -> None:
        # A tab cannot be watched, so from here on only the power button quits.
        self._tab = True
        self._open_tab(url)

    def _wait(self, process, url: str, started: float) -> None:
        code = process.wait()
        with self._lock:
            quick = self._clock() - started < HANDOVER_SECONDS
            self._running.remove(process)
            if self._closing or self._running:
                return
            if quick and code == 0:
                self._handed_over = True
            elif quick and not self._page_seen:
                self._fall_back(url)
            else:
                self._ended = True
                self._pages.clear()          # a killed browser sends no goodbye

    def page(self, page_id: str, is_open: bool) -> None:
        """A page of the app says that it was loaded, or that it goes away."""
        with self._lock:
            if is_open:
                self._pages.add(page_id)
                self._page_seen = True
            elif page_id in self._pages:
                self._pages.remove(page_id)
                self._last_goodbye = self._clock()

    def is_closed(self) -> bool:
        with self._lock:
            if self._tab:
                return False
            if self._ended:
                return True
            if self._handed_over or (self._running and self._stays_running):
                return (self._page_seen and not self._pages
                        and self._clock() - self._last_goodbye >= PAGE_GRACE_SECONDS)
            return False

    def should_quit(self, busy: Callable[[], bool]) -> bool:
        """True when the window is closed and nothing runs; from then on none opens."""
        if not self.is_closed() or busy():
            return False
        with self._lock:
            if self.is_closed():             # a second launch may have opened one meanwhile
                self._closing = True
            return self._closing

    def close(self) -> None:
        """Close what was opened here, and wait briefly so that the profile is free again."""
        with self._lock:
            self._closing = True
            running = list(self._running)
        for process in running:
            process.terminate()
        for process in running:
            try:
                process.wait(3)
            except subprocess.TimeoutExpired:
                pass


current: AppWindow | None = None


def close_current() -> None:
    if current is not None:
        current.close()
