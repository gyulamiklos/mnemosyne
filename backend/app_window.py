"""The app's own window: an installed browser of the Chrome family in app mode.

launcher.py makes one AppWindow and leaves it in `current`; without it (development, or
MNEMOSYNE_BROWSER=tab, or that choice in the settings) `current` is None and the UI is an ordinary browser tab.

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
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Callable, NamedTuple

# A browser that ends sooner than this may only have passed the window on. Generous, since
# a cold start is slow, and taking that for a closed window would stop an app in use.
HANDOVER_SECONDS = 20.0
# A reload says goodbye too, and comes back under a new id.
PAGE_GRACE_SECONDS = 10.0

# The choice of a tab in the usual browser instead of a window.
TAB = 'tab'


class Browser(NamedTuple):
    id: str                     # what the choice is stored as, and the word its maker's names contain
    name: str
    path: str


# (id, name, below Program Files, commands on Linux). In this order when nothing was chosen and
# the usual browser cannot open an app window. On a Mac the name is also that of the app.
_KNOWN = (
    ('chrome', 'Google Chrome', r'Google\Chrome\Application\chrome.exe', ('google-chrome', 'google-chrome-stable')),
    ('edge', 'Microsoft Edge', r'Microsoft\Edge\Application\msedge.exe', ('microsoft-edge', 'microsoft-edge-stable')),
    ('chromium', 'Chromium', r'Chromium\Application\chrome.exe', ('chromium', 'chromium-browser')),
    ('brave', 'Brave Browser', r'BraveSoftware\Brave-Browser\Application\brave.exe',
     ('brave-browser', 'brave-browser-stable', 'brave')),
    ('vivaldi', 'Vivaldi', r'Vivaldi\Application\vivaldi.exe', ('vivaldi', 'vivaldi-stable')),
)


def tab_by_variable() -> bool:
    """MNEMOSYNE_BROWSER=tab beats the choice in the settings."""
    return os.environ.get('MNEMOSYNE_BROWSER', '').strip().lower() == TAB


def installed_browsers(platform: str = sys.platform, env=os.environ,
                       exists: Callable[[str], bool] = os.path.isfile, which=shutil.which) -> list[Browser]:
    """The browsers of this computer that can open an app window."""
    if platform == 'win32':
        folders = [env[name] for name in ('PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA') if env.get(name)]
    elif platform == 'darwin':
        folders = ['/Applications', f"{env.get('HOME', '')}/Applications"]
    found = []
    for id, name, windows_path, commands in _KNOWN:
        if platform == 'win32':
            path = next(filter(exists, (f'{folder}\\{windows_path}' for folder in folders)), None)
        elif platform == 'darwin':
            path = next(filter(exists, (f'{folder}/{name}.app/Contents/MacOS/{name}' for folder in folders)), None)
        else:
            path = next(filter(None, map(which, commands)), None)
        if path:
            found.append(Browser(id, name, path))
    return found


def _usual_browser_name() -> str:
    """What the system calls the user's usual browser: `BraveHTML`, `com.brave.browser`, `brave-browser.desktop`."""
    if sys.platform == 'win32':
        import winreg
        key = r'Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice'
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as choice:
            return winreg.QueryValueEx(choice, 'ProgId')[0]
    if sys.platform == 'darwin':
        import plistlib
        file = Path.home() / 'Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist'
        handlers = plistlib.loads(file.read_bytes()).get('LSHandlers', [])
        return next(h.get('LSHandlerRoleAll', '') for h in handlers if h.get('LSHandlerURLScheme') == 'https')
    return subprocess.run(['xdg-settings', 'get', 'default-web-browser'], capture_output=True, text=True,
                          stdin=subprocess.DEVNULL, timeout=5).stdout


def usual_browser() -> str | None:
    """The id of the user's usual browser, or None when it cannot open an app window or is not known."""
    try:
        name = _usual_browser_name().lower()
    except Exception:
        return None                     # only a preference, never a reason not to start
    return next((known[0] for known in _KNOWN if known[0] in name), None)


def choose(found: list[Browser], choice: str | None, usual: Callable[[], str | None] = usual_browser) -> Browser | None:
    """The browser for the window, or None for a tab. A chosen one that is gone counts as no choice."""
    if choice == TAB or not found:
        return None
    by_id = {browser.id: browser for browser in found}
    return by_id.get(choice) or by_id.get(usual()) or found[0]


class _Browser(subprocess.Popen):
    def terminate(self) -> None:
        """End its whole group: /usr/bin/brave-browser is a script that waits for the real program."""
        if sys.platform == 'win32':
            return super().terminate()
        deadline = time.monotonic() + 3
        try:
            os.killpg(self.pid, signal.SIGTERM)
            while time.monotonic() < deadline:
                self.poll()
                os.killpg(self.pid, 0)       # raises when none of them is left
                time.sleep(0.05)
        except OSError:
            pass


def _start(command: list[str]) -> subprocess.Popen:
    # A group of its own, so that Ctrl+C in the app's terminal reaches only the app.
    own_group = ({'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP} if sys.platform == 'win32'
                 else {'start_new_session': True})
    return _Browser(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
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
