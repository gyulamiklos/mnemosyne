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
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend import app_window
from backend.app_window import (HANDOVER_SECONDS, PAGE_GRACE_SECONDS, TAB, AppWindow, Browser, choose,
                                installed_browsers, usual_browser)


def paths(*args, **kwargs):
    return [browser.path for browser in installed_browsers(*args, **kwargs)]


class FindBrowser(unittest.TestCase):
    def test_windows_prefers_chrome_and_falls_back_to_edge(self):
        env = {"PROGRAMFILES": r"C:\Program Files", "PROGRAMFILES(X86)": r"C:\Program Files (x86)",
               "LOCALAPPDATA": r"C:\Users\Test\AppData\Local"}
        edge = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
        chrome = r"C:\Users\Test\AppData\Local\Google\Chrome\Application\chrome.exe"
        self.assertEqual(paths("win32", env, {edge}.__contains__), [edge])
        self.assertEqual(paths("win32", env, {edge, chrome}.__contains__), [chrome, edge])
        self.assertEqual(paths("win32", {}, lambda path: True), [])
        brave = r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"
        vivaldi = r"C:\Users\Test\AppData\Local\Vivaldi\Application\vivaldi.exe"
        self.assertEqual(paths("win32", env, {vivaldi, brave}.__contains__), [brave, vivaldi])

    def test_mac_looks_in_both_application_folders(self):
        own = "/Users/test/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
        env = {"HOME": "/Users/test"}
        self.assertEqual(paths("darwin", env, {edge}.__contains__), [edge])
        self.assertEqual(paths("darwin", env, {edge, own}.__contains__), [own, edge])
        self.assertEqual(paths("darwin", env, lambda path: False), [])
        brave = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
        vivaldi = "/Users/test/Applications/Vivaldi.app/Contents/MacOS/Vivaldi"
        self.assertEqual(paths("darwin", env, {vivaldi, brave}.__contains__), [brave, vivaldi])

    def test_linux_looks_on_the_path(self):
        installed = {"chromium": "/usr/bin/chromium", "microsoft-edge": "/usr/bin/microsoft-edge"}
        self.assertEqual(paths("linux", which=installed.get), ["/usr/bin/microsoft-edge", "/usr/bin/chromium"])
        self.assertEqual(paths("linux", which={"firefox": "/usr/bin/firefox"}.get), [])
        installed = {"vivaldi-stable": "/usr/bin/vivaldi-stable", "brave-browser": "/usr/bin/brave-browser"}
        self.assertEqual(paths("linux", which=installed.get), ["/usr/bin/brave-browser", "/usr/bin/vivaldi-stable"])


class ChooseBrowser(unittest.TestCase):
    FOUND = [Browser(id, id, f"/bin/{id}") for id in ("chrome", "brave")]

    def chosen(self, choice, usual=None, found=FOUND):
        browser = choose(found, choice, lambda: usual)
        return browser and browser.id

    def test_the_choice_then_the_usual_one_then_the_first(self):
        self.assertEqual(self.chosen("brave", usual="chrome"), "brave")
        self.assertEqual(self.chosen(None, usual="brave"), "brave")
        self.assertEqual(self.chosen(None), "chrome")

    def test_a_removed_browser_is_replaced_by_another(self):
        self.assertEqual(self.chosen("vivaldi"), "chrome")
        self.assertEqual(self.chosen("vivaldi", usual="brave"), "brave")
        self.assertEqual(self.chosen(None, usual="edge"), "chrome")
        self.assertIsNone(self.chosen("vivaldi", found=[]))

    def test_a_tab_when_chosen(self):
        self.assertIsNone(self.chosen(TAB, usual="chrome"))

    def test_the_usual_browser_is_known_by_the_name_the_system_gives_it(self):
        for name, id in {
            "ChromeHTML": "chrome", "MSEdgeHTM": "edge", "ChromiumHTM.ABC": "chromium", "BraveHTML": "brave",
            "VivaldiHTM.ABC": "vivaldi", "FirefoxURL-308046B0AF4A39CB": None,
            "com.google.chrome": "chrome", "com.microsoft.edgemac": "edge", "org.chromium.chromium": "chromium",
            "com.brave.browser": "brave", "com.vivaldi.vivaldi": "vivaldi", "com.apple.safari": None,
            "google-chrome.desktop\n": "chrome", "microsoft-edge.desktop\n": "edge", "chromium_chromium.desktop\n": "chromium",
            "brave-browser.desktop\n": "brave", "vivaldi-stable.desktop\n": "vivaldi", "firefox.desktop\n": None, "": None,
        }.items():
            with self.subTest(name), patch.object(app_window, "_usual_browser_name", lambda: name):
                self.assertEqual(usual_browser(), id)
        with patch.object(app_window, "_usual_browser_name", side_effect=OSError):
            self.assertIsNone(usual_browser())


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
open({calls!r} + '.by', 'a').write(os.path.basename(sys.argv[0]) + ' ' + next(a for a in sys.argv if a.startswith('--user-data-dir=')) + '\\n')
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
        self.browser = self.install("google-chrome")
        # Nothing else on the path: a browser of this computer would open a real window.
        self.env = {**os.environ, "MNEMOSYNE_APP_DIR": str(self.app_dir), "PATH": str(self.bin)}
        self.env.pop("MNEMOSYNE_BROWSER", None)

    def install(self, command):
        browser = self.bin / command
        browser.write_text(BROWSER.format(python=sys.executable, calls=str(self.calls)))
        browser.chmod(0o755)
        return browser

    def opened_by(self):
        """Command and profile folder of every window."""
        lines = Path(f"{self.calls}.by").read_text().splitlines()
        return [tuple(line.split(f" --user-data-dir={self.app_dir}/.mnemosyne-window/")) for line in lines]

    def setting(self, choice=None):
        body = None if choice is None else json.dumps({"choice": choice}).encode()
        with urllib.request.urlopen(urllib.request.Request(
                f"http://127.0.0.1:{self.port()}/api/app/browser", data=body,
                headers={"Content-Type": "application/json"})) as answer:
            return json.loads(answer.read())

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

    def test_every_browser_opens_the_window_and_closing_it_quits(self):
        commands = {"edge": "microsoft-edge", "chromium": "chromium", "brave": "brave-browser", "vivaldi": "vivaldi"}
        for command in commands.values():
            self.install(command)
        # Each start opens what the one before it chose; the first has nothing chosen.
        expected = [("google-chrome", "chrome")]
        choices = [*commands, None]
        for count, choice in enumerate(choices, 1):
            app = self.launch()
            window = self.windows(count)[-1]
            self.assertEqual(self.opened_by(), expected)
            if choice:
                self.assertEqual(self.setting(choice)["choice"], choice)
                expected.append((commands[choice], choice))
            os.kill(window, signal.SIGKILL)
            self.assertEqual(app.wait(30), 0)

    def test_a_removed_browser_falls_back_to_another(self):
        self.install("vivaldi")
        app = self.launch()
        first = self.windows(1)[0]
        self.assertEqual([b["id"] for b in self.setting("vivaldi")["browsers"]], ["chrome", "vivaldi"])
        with self.assertRaises(urllib.error.HTTPError):
            self.setting("edge")
        os.kill(first, signal.SIGKILL)
        self.assertEqual(app.wait(30), 0)
        (self.bin / "vivaldi").unlink()
        self.launch()
        self.windows(2)
        self.assertEqual(self.opened_by()[1], ("google-chrome", "chrome"))
        self.assertEqual(self.setting(), {"choice": "chrome", "browsers": [{"id": "chrome", "name": "Google Chrome"}]})

    def test_a_tab_when_chosen(self):
        opened = self.folder / "opened"
        self.install_tab(opened)
        app = self.launch()
        first = self.windows(1)[0]
        self.assertEqual(self.setting("tab")["choice"], "tab")
        os.kill(first, signal.SIGKILL)
        self.assertEqual(app.wait(30), 0)
        app = self.launch()
        deadline = time.monotonic() + 60
        while not opened.exists() or not opened.read_text().strip():
            self.assertLess(time.monotonic(), deadline, "no tab")
            time.sleep(0.1)
        self.assertEqual(len(self.windows(1)), 1, "a window was opened as well")
        self.assertIsNone(app.poll())

    def install_tab(self, opened):
        tab = self.bin / "tab"
        tab.write_text(f'#!/bin/sh\necho "$1" >> {opened}\n')
        tab.chmod(0o755)
        self.env["BROWSER"] = str(tab)

    def test_a_tab_on_request(self):
        opened = self.folder / "opened"
        self.install_tab(opened)
        self.env["MNEMOSYNE_BROWSER"] = "tab"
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

    def test_the_power_button_closes_a_browser_behind_a_script(self):
        self.browser.rename(self.bin / "real")
        self.browser.write_text(f'#!/bin/sh\n"{self.bin}/real" "$@" || true\n')
        self.browser.chmod(0o755)
        self.test_the_power_button_closes_the_window()


if __name__ == "__main__":
    unittest.main()
