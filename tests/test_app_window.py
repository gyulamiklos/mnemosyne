"""The app's own window: which browser opens it, and when its end is the end of the app.

Browsers are stand-ins here. The last class starts the real launcher with a small program in
the browser's place, found through PATH, so no window opens and none has to be installed.
"""

import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend import app_window
from backend.app_window import HANDOVER_SECONDS, PAGE_GRACE_SECONDS, AppWindow, find_browser


class FindBrowser(unittest.TestCase):
    def test_windows_prefers_chrome_and_falls_back_to_edge(self):
        env = {"PROGRAMFILES": r"C:\Program Files", "PROGRAMFILES(X86)": r"C:\Program Files (x86)",
               "LOCALAPPDATA": r"C:\Users\Test\AppData\Local"}
        edge = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
        chrome = r"C:\Users\Test\AppData\Local\Google\Chrome\Application\chrome.exe"
        self.assertEqual(find_browser("win32", env, {edge}.__contains__), edge)
        self.assertEqual(find_browser("win32", env, {edge, chrome}.__contains__), chrome)
        self.assertIsNone(find_browser("win32", {}, lambda path: True))

    def test_mac_looks_in_both_application_folders(self):
        own = "/Users/test/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
        env = {"HOME": "/Users/test"}
        self.assertEqual(find_browser("darwin", env, {edge}.__contains__), edge)
        self.assertEqual(find_browser("darwin", env, {edge, own}.__contains__), own)
        self.assertIsNone(find_browser("darwin", env, lambda path: False))

    def test_linux_looks_on_the_path(self):
        installed = {"chromium": "/usr/bin/chromium", "microsoft-edge": "/usr/bin/microsoft-edge"}
        self.assertEqual(find_browser("linux", which=installed.get), "/usr/bin/microsoft-edge")
        self.assertIsNone(find_browser("linux", which={"firefox": "/usr/bin/firefox"}.get))


class FakeProcess:
    def __init__(self):
        self.over = threading.Event()
        self.code = None

    def end(self, code=0):
        self.code = code
        self.over.set()

    terminate = end

    def wait(self, timeout=None):
        if not self.over.wait(timeout):
            raise subprocess.TimeoutExpired("browser", timeout)
        return self.code


class WhenToQuit(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder)
        self.now = 1000.0
        self.tabs, self.processes, self.commands = [], [], []
        self.window = self.make()

    def make(self, **options):
        def start(command):
            self.commands.append(command)
            self.processes.append(FakeProcess())
            return self.processes[-1]
        options = {"start": start, "stays_running": False, **options}
        return AppWindow("/fake/browser", self.folder / "profile", self.tabs.append,
                         clock=lambda: self.now, **options)

    def end(self, process, code=0):
        """End a process and wait until its watcher has dealt with it."""
        process.end(code)
        deadline = time.monotonic() + 5
        while process in self.window._running:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.005)
        with self.window._lock:
            pass

    def quits(self, busy=False):
        return self.window.should_quit(lambda: busy)

    def test_the_window_has_a_profile_of_its_own(self):
        self.window.open("http://localhost:1234")
        self.assertIn("--app=http://localhost:1234", self.commands[0])
        self.assertIn(f"--user-data-dir={self.folder / 'profile'}", self.commands[0])

    def test_closing_the_window_quits(self):
        self.window.open("u")
        self.now += HANDOVER_SECONDS + 1
        self.assertFalse(self.quits())
        self.end(self.processes[0])
        self.assertTrue(self.quits())
        self.assertFalse(self.window.open("u"), "a window opened on an app that is quitting")

    def test_running_work_is_finished_first(self):
        self.window.open("u")
        self.now += HANDOVER_SECONDS + 1
        self.end(self.processes[0])
        self.assertFalse(self.quits(busy=True))
        self.assertTrue(self.quits(busy=False))

    def test_a_new_window_while_work_runs_keeps_the_app(self):
        self.window.open("u")
        self.now += HANDOVER_SECONDS + 1
        self.end(self.processes[0])
        self.assertFalse(self.quits(busy=True))
        self.assertTrue(self.window.open("u"))
        self.assertFalse(self.quits())

    def test_a_window_opened_during_the_last_check_keeps_the_app(self):
        self.window.open("u")
        self.now += HANDOVER_SECONDS + 1
        self.end(self.processes[0])
        self.assertFalse(self.window.should_quit(lambda: not self.window.open("u")))

    def test_a_second_window_goes_to_the_first_process(self):
        self.window.open("u")
        self.window.open("u")
        self.end(self.processes[1])
        self.now += 3600
        self.assertFalse(self.quits())
        self.end(self.processes[0])
        self.assertTrue(self.quits())

    def test_a_window_handed_over_is_not_a_closed_one(self):
        self.window.open("u")
        self.now += 1
        self.end(self.processes[0])
        self.now += 3600
        self.assertFalse(self.quits(), "no page was seen yet")
        self.window.page("a", True)
        self.now += 3600
        self.assertFalse(self.quits())
        self.window.page("a", False)
        self.assertFalse(self.quits(), "this may be a reload")
        self.window.page("b", True)
        self.now += PAGE_GRACE_SECONDS + 1
        self.assertFalse(self.quits())
        self.window.page("b", False)
        self.now += PAGE_GRACE_SECONDS + 1
        self.assertTrue(self.quits())

    def test_goodbyes_do_not_count_while_the_process_can_be_watched(self):
        self.window.open("u")
        self.window.page("a", True)
        self.window.page("a", False)
        self.now += 3600
        self.assertFalse(self.quits())

    def test_on_a_mac_the_pages_decide(self):
        self.window = self.make(stays_running=True)
        self.window.open("u")
        self.now += 3600
        self.assertFalse(self.quits())
        self.window.page("a", True)
        self.window.page("a", False)
        self.now += PAGE_GRACE_SECONDS + 1
        self.assertTrue(self.quits())

    def test_a_browser_that_fails_is_replaced_by_a_tab(self):
        self.window.open("u")
        self.end(self.processes[0], code=1)
        self.assertEqual(self.tabs, ["u"])
        self.now += 3600
        self.assertFalse(self.quits())

    def test_a_browser_that_cannot_start_is_replaced_by_a_tab(self):
        def start(command):
            raise FileNotFoundError(command[0])
        self.window = self.make(start=start)
        self.assertTrue(self.window.open("u"))
        self.assertEqual(self.tabs, ["u"])
        self.assertFalse(self.quits())

    def test_a_browser_killed_soon_after_its_page_loaded_is_closed(self):
        self.window.open("u")
        self.window.page("a", True)
        self.end(self.processes[0], code=-9)
        self.assertEqual(self.tabs, [])
        self.assertTrue(self.quits())

    def test_quitting_from_the_app_closes_the_window(self):
        self.window.open("u")
        self.window.close()
        self.assertTrue(self.processes[0].over.is_set())
        self.assertEqual(self.tabs, [])


# Loads the page the way a browser does, as far as the app can tell, and stays open.
BROWSER = """#!{python}
import json, os, sys, time, urllib.request
url = next(a for a in sys.argv if a.startswith('--app='))[6:]
urllib.request.urlopen(urllib.request.Request(url + '/api/app/page', method='POST',
    data=json.dumps({{'id': str(os.getpid()), 'open': True}}).encode(),
    headers={{'Content-Type': 'application/json'}})).read()
open({calls!r}, 'a').write(f'{{os.getpid()}}\\n')
time.sleep(600)
"""


@unittest.skipUnless(sys.platform.startswith("linux"), "the stand-in is found the way Linux finds a browser")
class Launcher(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, ignore_errors=True)
        self.app_dir, self.bin, self.calls = self.folder / "app", self.folder / "bin", self.folder / "calls"
        self.app_dir.mkdir()
        self.bin.mkdir()
        self.browser = self.bin / "google-chrome"
        self.browser.write_text(BROWSER.format(python=sys.executable, calls=str(self.calls)))
        self.browser.chmod(0o755)
        self.env = {**os.environ, "MNEMOSYNE_APP_DIR": str(self.app_dir),
                    "PATH": f"{self.bin}:{os.environ['PATH']}"}
        self.env.pop("MNEMOSYNE_BROWSER", None)

    def launch(self):
        process = subprocess.Popen([sys.executable, "launcher.py"], cwd=ROOT, env=self.env,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        return process

    def windows(self, count):
        """The process ids of the windows, once there are `count`."""
        deadline = time.monotonic() + 60
        while True:
            pids = [int(line) for line in self.calls.read_text().split()] if self.calls.exists() else []
            if len(pids) >= count:
                return pids
            self.assertLess(time.monotonic(), deadline, "no window")
            time.sleep(0.1)

    def port(self):
        return json.loads((self.app_dir / ".mnemosyne-instance.json").read_text())["port"]

    def test_a_second_launch_opens_a_window_and_the_last_one_closed_quits(self):
        app = self.launch()
        first = self.windows(1)[0]
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port()}/api/projects") as answer:
            self.assertEqual(answer.status, 200)
        self.assertEqual(self.launch().wait(30), 0)
        second = self.windows(2)[1]
        os.kill(first, signal.SIGKILL)
        time.sleep(3)
        self.assertIsNone(app.poll(), "the app quit with a window still open")
        os.kill(second, signal.SIGKILL)
        self.assertEqual(app.wait(30), 0)
        self.assertFalse((self.app_dir / ".mnemosyne-instance.json").exists())

    def test_a_tab_on_request(self):
        opened = self.folder / "opened"
        tab = self.bin / "tab"
        tab.write_text(f'#!/bin/sh\necho "$1" >> {opened}\n')
        tab.chmod(0o755)
        self.env.update(MNEMOSYNE_BROWSER="tab", BROWSER=str(tab))
        app = self.launch()
        deadline = time.monotonic() + 60
        while not opened.exists() or not opened.read_text().strip():
            self.assertLess(time.monotonic(), deadline, "no tab")
            time.sleep(0.1)
        self.assertEqual(self.launch().wait(30), 0)
        self.assertEqual(opened.read_text().split(), [f"http://localhost:{self.port()}"] * 2)
        self.assertFalse(self.calls.exists(), "a window was opened as well")
        self.assertIsNone(app.poll())

    def test_what_counts_as_running_work(self):
        code = """
import launcher
from backend import hub_pull, hub_sync, main, maintenance, scanner, transcriber, updater
from unittest.mock import patch
assert not launcher._busy()
with patch.object(main, 'imports_running', ['a token']):
    assert launcher._busy()
for module in (scanner, transcriber, maintenance):
    with patch.object(module, 'get_status', lambda: {'running': True}):
        assert launcher._busy(), module
for job in (hub_sync.publishing, hub_sync.collecting, hub_pull.pulling):
    with patch.dict(job._state, running=True):
        assert launcher._busy(), job._name
for status, busy in (('downloading', True), ('applying', True), ('ready', False), ('error', False)):
    with patch.dict(updater._state, status=status):
        assert launcher._busy() is busy, status
"""
        done = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=self.env, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])

    def test_an_update_closes_the_window_before_it_ends_the_app(self):
        code = """
from unittest.mock import Mock, patch
from backend import app_window, updater
app_window.current = Mock()
with patch.object(updater.os, '_exit') as ended:
    updater._exit_app()
app_window.current.close.assert_called_once()
ended.assert_called_once_with(0)
"""
        done = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=self.env, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])

    def test_the_power_button_closes_the_window(self):
        app = self.launch()
        window = self.windows(1)[0]
        urllib.request.urlopen(urllib.request.Request(
            f"http://127.0.0.1:{self.port()}/api/app/quit", data=b"", method="POST")).read()
        self.assertEqual(app.wait(30), 0)
        with self.assertRaises(ProcessLookupError):
            os.kill(window, 0)


if __name__ == "__main__":
    unittest.main()
