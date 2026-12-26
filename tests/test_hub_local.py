"""docs/hub-local.md step by step: scripts/hub-local.sh from an empty folder, the real desktop
backend with the invented family, and people who open what the hub hands out.

What needs a second address is skipped on a computer that is on no home network."""

import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from hub_sample import Browser
from sample_family import MARKER
from test_backend import Server
from test_hub import ROOT, stand_in_page
from test_hub_contributions import picture
from hub import backup, settings

SCRIPT = ROOT / "scripts" / "hub-local.sh"
NAME, PASSWORD = "Test Administrator", "a-made-up-password"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def answers(address: str) -> bool:
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(address + "/healthz", timeout=3) as answer:
            return answer.read() == b"ok"
    except (urllib.error.URLError, OSError):
        return False


class HomeCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.base, self.port = self.root / "home" / "hub", free_port()
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("HUB_")} | {
            "MNEMOSYNE_HUB_DIR": str(self.base), "HUB_PORT": str(self.port),
            "HUB_PAGE_DIR": str(stand_in_page(self.root / "page"))}
        self.here = f"http://127.0.0.1:{self.port}"
        self.running = None
        self.addCleanup(self.stop)

    def run_script(self, *args, said="", **env):
        return subprocess.run(["bash", str(SCRIPT), *args], cwd=self.root, input=said, text=True,
                              capture_output=True, timeout=120, env=self.env | env)

    def start(self, *args, said="") -> str:
        """What it printed until the hub answered."""
        out = self.root / "out"
        with open(out, "w") as printed:
            self.running = subprocess.Popen(["bash", str(SCRIPT), *args], cwd=self.root, text=True, env=self.env,
                                            stdin=subprocess.PIPE, stdout=printed, stderr=subprocess.STDOUT)
        self.running.stdin.write(said)
        self.running.stdin.close()
        deadline = time.monotonic() + 90
        while "Ctrl+C stops the hub" not in (text := out.read_text()):
            self.assertIsNone(self.running.poll(), text)
            self.assertLess(time.monotonic(), deadline, text)
            time.sleep(0.1)
        return text

    def stop(self):
        if self.running and self.running.poll() is None:
            self.running.send_signal(signal.SIGINT)
            self.running.wait(30)
        self.running = None

    def first_start(self, *args) -> tuple[str, str]:
        """(what it printed, the publisher key)"""
        text = self.start(*args, said=f"Oak family\n{NAME}\n{PASSWORD}\n")
        return text, re.search(r"Publisher key +(\S+)", text)[1]

    def signed_in(self, address=None) -> Browser:
        browser = Browser(address or self.here)
        browser("/api/session", {"name": NAME, "password": PASSWORD})
        return browser

    def published(self, key: str, refused: str | None = None) -> dict:
        """The desktop app connects, reviews and publishes. Answers what the review said. `refused`: what
        the hub says instead of taking it."""
        app = self.root / "app"
        if not app.exists():
            app.mkdir()
            project = sample.build(app) / "project.json"
            project.write_text(json.dumps(json.loads(project.read_text(encoding="utf-8")) | {"default_proband_id": 13}), encoding="utf-8")
        with Server(app) as local:
            def finished(job, refused=None):
                deadline = time.monotonic() + 60
                while (state := local("/api/hub/publish/status"))["running"]:
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(0.05)
                self.assertEqual(state["id"], job)
                if refused:
                    self.assertIn(refused, state["error"]["message"])
                else:
                    self.assertIsNone(state["error"])
                return state["result"]
            local("/api/hub/settings", {"url": self.here, "key": key}, "PUT")
            self.assertEqual(local("/api/hub/test", method="POST"), {"title": "Oak family"})
            rules, options = {"include": [{"rule": "everyone"}], "ask": None}, {"living_policy": "include"}
            profile = local("/api/share-profiles", {"name": "Relatives", "rules": rules, "options": options})
            seen = finished(local("/api/hub/review", {"rules": rules, "options": options})["job"])["hub"]
            finished(local("/api/hub/publish", {"profile_id": profile["id"], "digest": seen["digest"],
                                                "first": seen["first"]})["job"], refused)
            week = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
            self.links = [local("/api/hub/members", {"name": "Somebody"})["link"],
                          local("/api/hub/events", {"name": "Garden party", "expires_at": week})["link"]]
        return seen


class AtHome(HomeCase):
    def test_the_guide_from_an_empty_folder(self):
        text, key = self.first_start()
        self.assertIn("not reachable", text)
        self.assertNotIn(PASSWORD, text)
        self.assertEqual(self.base.stat().st_mode & 0o077, 0, "only for the user")

        # Empty until the first upload, and that one is live at once.
        admin = self.signed_in()
        with self.assertRaises(urllib.error.HTTPError) as empty:
            admin("/api/persons")
        self.assertEqual(empty.exception.code, 404)
        empty.exception.close()
        self.assertTrue(self.published(key)["first"])
        people = admin("/api/persons")
        self.assertGreater(len(people), 5)
        self.assertNotIn(MARKER, str(people))
        self.assertEqual(admin("/api/tree")["start"], 13, "whom the app has pinned")

        # An invitation, accepted, and something sent in.
        link = admin("/api/admin/invitations", {"name": "Dora", "role": "viewer", "person_id": None})["link"]
        self.assertTrue(link.startswith(self.here), link)
        self.assertTrue(all(at.startswith(self.here) for at in self.links), self.links)
        viewer = Browser(self.here)
        viewer(link.removeprefix(self.here), b"")
        self.assertEqual(len(viewer("/api/persons")), len(people))
        viewer("/api/contributions/photo", picture(120), about={"filename": "a.jpg", "note": "The old house"})

        # A copy while it runs, then a change the copy does not have.
        copied = self.run_script("copy", "elsewhere")
        self.assertEqual(copied.returncode, 0, copied.stderr)
        [copy] = (self.root / "elsewhere").iterdir()
        self.assertEqual(backup.problems(copy), [])
        tree = admin("/api/member/tree")["id"]
        admin(f"/api/persons/4?project={tree}", {"occupation": "astronaut"}, "PATCH")
        waiting = len(admin("/api/review")["items"])
        self.assertEqual(waiting, 1)

        # Stopped and started again: everything is there, sessions too, and nothing is asked.
        refused = self.run_script("restore", str(copy))
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("running", refused.stderr)
        self.stop()
        self.assertFalse(answers(self.here))
        text = self.start()
        self.assertNotIn("Publisher key", text)
        self.assertEqual({p["id"]: p["occupation"] for p in admin("/api/persons")}[4], "astronaut")
        self.assertEqual(len(viewer("/api/persons")), len(people))
        self.assertEqual(len(admin("/api/review")["items"]), waiting)

        # A second upload is refused, because nobody could read it, and changes nothing of the hub's tree.
        self.assertFalse(self.published(key, refused="keeps this tree itself")["first"])
        self.assertEqual({p["id"]: p["occupation"] for p in admin("/api/persons")}[4], "astronaut")

        # Put back.
        self.stop()
        done = self.run_script("restore", str(copy))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.start()
        self.assertNotEqual({p["id"]: p["occupation"] for p in self.signed_in()("/api/persons")}[4], "astronaut")
        self.assertEqual(len(admin("/api/review")["items"]), waiting)
        self.assertEqual(backup.problems(copy), [], "the copy itself is not used up")
        self.assertEqual(len([p for p in self.base.iterdir() if p.name.startswith("data.before-")]), 1)

    def test_a_damaged_copy_is_refused_and_a_forgotten_password_can_be_set(self):
        _, key = self.first_start()
        self.published(key)
        self.assertEqual(self.run_script("copy").returncode, 0)
        [copy] = (self.base / "copies").iterdir()
        self.stop()
        # Not in place: the copy on the same disk shares its files with the hub.
        broken = self.root / "broken"
        shutil.copytree(copy, broken)
        victim = next((broken / "files").iterdir())
        victim.write_bytes(b"something else")
        refused = self.run_script("restore", str(broken))
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("nothing was changed", refused.stderr)
        self.assertEqual(self.run_script("admin", "password", NAME, said="another-long-one\n").returncode, 0)
        self.start()
        browser = Browser(self.here)
        browser("/api/session", {"name": NAME, "password": "another-long-one"})
        self.assertTrue(browser("/api/persons"))

    def test_the_first_start_goes_on_where_it_was_broken_off(self):
        short = self.run_script(said=f"Oak family\n{NAME}\nshort\n")
        self.assertNotEqual(short.returncode, 0)
        text, _ = self.first_start()
        self.assertIn(NAME, text)
        second = self.run_script()
        self.assertIn("running", second.stderr)
        self.assertTrue(answers(self.here))

    def test_nothing_is_kept_in_the_repository(self):
        for args, env in ((["--wifi=192.168.0.1"], {"MNEMOSYNE_HUB_DIR": str(ROOT / "hub-data")}),
                          (["copy", str(ROOT / "copy")], {})):
            (self.base / "data").mkdir(parents=True, exist_ok=True)
            (self.base / "data" / "hub.db").touch()
            out = self.run_script(*args, **env)
            self.assertNotEqual(out.returncode, 0)
            self.assertIn("repository", out.stderr)
        self.assertFalse((ROOT / "hub-data").exists() or (ROOT / "copy").exists())


class HomeNetwork(HomeCase):
    def test_phones_reach_it_only_with_the_switch(self):
        text, key = self.first_start("--wifi") if self.on_a_network() else self.skipTest("no home network")
        address = re.search(r"Open +(http://\S+)", text)[1]
        self.assertNotIn("127.0.0.1", address)
        self.assertIn("no HTTPS", text)
        self.assertTrue(answers(address) and answers(self.here))
        self.published(key)

        # Links work on a phone, wherever they were asked for: in the app, or on this computer.
        self.assertTrue(all(at.startswith(address) for at in self.links), self.links)
        for browser in (self.signed_in(), self.signed_in(address)):
            made = browser("/api/admin/invitations", {"name": "Dora", "role": "viewer", "person_id": None})
            self.assertTrue(made["link"].startswith(address), made["link"])
            phone = Browser(address)
            phone(made["path"], b"")
            self.assertTrue(phone("/api/persons"))
        self.the_app_uses_the_code_of_the_page(address)
        # Another site is refused as before.
        foreign = Browser(address)
        foreign_request = urllib.request.Request(address + "/api/session", b"{}", {
            "Origin": "http://example.com", "Content-Type": "application/json"})
        with self.assertRaises(urllib.error.HTTPError) as refused:
            foreign.opener.open(foreign_request, timeout=10)
        self.assertEqual(refused.exception.code, 403)
        refused.exception.close()

        self.stop()
        self.start()
        self.assertTrue(answers(self.here))
        self.assertFalse(answers(address), "without the switch only this computer")

    def the_app_uses_the_code_of_the_page(self, address):
        code = self.signed_in(address)("/api/key", {})["code"]
        folder = self.root / "another-app"
        folder.mkdir()
        sample.build(folder)
        with Server(folder) as local:
            with self.assertRaises(urllib.error.HTTPError) as asked:
                local("/api/hub/connect", {"code": code})
            with asked.exception as error:
                said = json.loads(error.read())
            self.assertEqual((said["code"], said["address"]), ("open_network", address))
            self.assertFalse(local("/api/hub/status")["configured"])
            self.assertTrue(local("/api/hub/connect", {"code": code, "open_network": True})["open_network"])
            # Once for each address, not once for each code.
            again = self.signed_in(address)("/api/key", {})["code"]
            self.assertEqual(local("/api/hub/connect", {"code": again})["title"], "Oak family")

    def on_a_network(self) -> bool:
        # It finds the address first, then shows the usage.
        return self.run_script("--wifi", "--nonsense").returncode == 2

    def test_plain_http_cannot_get_out_by_accident(self):
        def loaded(**env):
            kept = {k: os.environ.pop(k) for k in list(os.environ) if k.startswith("HUB_")}
            os.environ.update({"HUB_DATA_DIR": str(self.root), **env})
            try:
                return settings.load_settings()
            finally:
                for k in ("HUB_DATA_DIR", *env):
                    os.environ.pop(k, None)
                os.environ.update(kept)
        self.assertTrue(loaded().secure)
        self.assertEqual(loaded(HUB_DEV_INSECURE="1", HUB_WIFI="192.168.1.5").wifi, "192.168.1.5")
        for wrong in ({"HUB_WIFI": "192.168.1.5"}, {"HUB_DEV_INSECURE": "1", "HUB_HOST": "0.0.0.0"},
                      {"HUB_DEV_INSECURE": "1", "HUB_HOST": "192.168.1.5"},
                      *({"HUB_DEV_INSECURE": "1", "HUB_WIFI": a} for a in
                        ("0.0.0.0", "127.0.0.1", "203.0.113.10", "100.64.0.1", "::", "home"))):
            with self.assertRaises(settings.SettingsError, msg=wrong):
                loaded(**wrong)


if __name__ == "__main__":
    unittest.main()
