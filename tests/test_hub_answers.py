"""A hub that answers nonsense gets a clear message out of the app, and nothing of it into the project."""

import http.server
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from test_backend import Server, dump
from test_packages_checked import BRANCH, package


class HostileHub(http.server.BaseHTTPRequestHandler):
    """Says whatever `says` holds for the end of a path, or for "*"."""
    says: dict[str, bytes] = {}
    status = 200

    def answer(self):
        self.rfile.read(int(self.headers["Content-Length"] or 0))
        path = self.path.partition("?")[0]
        body = next((b for end, b in self.says.items() if path.endswith(end)), self.says.get("*", b"null"))
        self.send_response(self.status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_PUT = do_DELETE = answer

    def log_message(self, *_):
        pass


class NonsenseFromTheHub(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.app_dir = cls.root / "app"
        cls.app_dir.mkdir()
        cls.project = sample.build(cls.app_dir)
        server = Server(cls.app_dir)
        cls.app = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)
        hub = http.server.ThreadingHTTPServer(("127.0.0.1", 0), HostileHub)
        cls.addClassCleanup(hub.server_close)
        cls.addClassCleanup(hub.shutdown)
        threading.Thread(target=hub.serve_forever, daemon=True).start()
        cls.address = f"http://127.0.0.1:{hub.server_port}"
        cls.app("/api/hub/settings", {"url": cls.address, "key": "key"}, "PUT")

    def setUp(self):
        HostileHub.says, HostileHub.status = {}, 200

    def tearDown(self):
        self.assertNotIn("Exception in ASGI application", (self.app_dir / "server.log").read_text())

    def asked(self, path, body=None, method=None) -> tuple[int, str]:
        """(status, message)"""
        try:
            self.app(path, body, method)
        except urllib.error.HTTPError as error:
            with error:
                said = error.read().decode()
                return error.code, json.loads(said)["detail"] if error.code == 502 else said
        return 200, ""

    def job(self, start, status, body=None) -> dict:
        self.app(start, body, "POST")
        deadline = time.monotonic() + 60
        while (state := self.app(status))["running"]:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)
        self.assertIsNotNone(state["error"], start)
        return state["error"]

    ODD = (b"[" * 200_000, b"5", b"[5]", b'"x"', b"null", b"{}", b'{"id": 5, "title": "x"}', b'{"id": "../../x", "title": "x"}',
           b'{"id": "b", "title": "\\ud800"}', b'{"id": "b", "title": ["x"]}', b'{"id": "b", "title": "x", "bytes": "9"}',
           b'{"id": "b", "title": "x", "bytes": NaN}', b'{"id": "b", "title": "x", "bytes": -1}')

    def test_what_the_page_asks_for_at_once(self):
        link = f"{self.address}/i/{'x' * 43}"
        for says in self.ODD:
            HostileHub.says = {"*": says}
            for path, body, method in (("/api/hub/test", {}, "POST"), ("/api/hub/tree", None, None),
                                       ("/api/hub/connect", {"code": "", "url": self.address, "key": "key"}, "POST"),
                                       ("/api/hub/branches", {"code": link}, "POST")):
                with self.subTest(path, says=says[:60]):
                    status, message = self.asked(path, body, method)
                    self.assertEqual(status, 502, message)
                    self.assertIn("The hub's answer", message)
        for says in (b"[" * 200_000, b"5", b"[5]", b'["\\ud800"]', b"{}", b"null"):
            HostileHub.says = {"*": says}
            for path in ("/api/hub/members", "/api/hub/events"):
                for body in (None, {"name": "x", "expires_at": "2050-01-01T00:00:00Z"}):
                    with self.subTest(path, says=says[:60], body=body):
                        status, message = self.asked(path, body)
                        self.assertEqual(status, 502, message)
                        self.assertIn("The hub's answer", message)

    def test_a_refusal_that_is_nonsense(self):
        HostileHub.status = 418
        for says in (b"[" * 200_000, b'{"detail": ' + b"[" * 200_000, b'{"detail": "\\ud800"}', b'{"detail": {}}', b"\xff", b"[]"):
            HostileHub.says = {"*": says}
            with self.subTest(says[:60]):
                status, message = self.asked("/api/hub/tree")
                self.assertEqual(status, 502, message)
                self.assertIn("The hub refused", message)
        HostileHub.says = {"*": json.dumps({"detail": "x" * 10**6}).encode()}
        self.assertLess(len(self.asked("/api/hub/tree")[1]), 2000)

    def test_what_takes_time(self):
        fetch = ("/api/hub/inbox/fetch", "/api/hub/inbox/status")
        for says in self.ODD:
            HostileHub.says = {"*": says}
            with self.subTest(says=says[:60]):
                self.assertIn("The hub's answer", self.job(*fetch)["message"])
                self.assertIn("The hub's answer", self.job("/api/hub/review", "/api/hub/publish/status", {
                    "rules": {"include": [{"rule": "everyone"}]}, "options": {"living_policy": "include"}})["message"])
        for says in (b"[]", b"{}", b'{"items": 5, "total": 1}', b'{"items": [], "total": "x"}', b'{"items": [{}]}', b"null"):
            HostileHub.says = {"/branch": b'{"id": "b", "title": "x"}', "/submissions": says}
            with self.subTest(submissions=says):
                self.assertIn("The hub's answer", self.job(*fetch)["message"])

    def test_a_package_with_a_bad_value_never_reaches_the_project(self):
        branch = {"id": BRANCH, "title": "Oak", "bytes": 100_000}
        HostileHub.says = {"/branch": json.dumps(branch).encode()}
        self.app("/api/hub/branches", {"code": f"{self.address}/i/{'x' * 43}"})
        before = dump(self.project / "photo_organizer.db")
        for reason, statement in (("images: exif_date", "UPDATE images SET exif_date = 'garbage'"),
                                  ("persons: birth_year", "UPDATE persons SET birth_year = 'abc'"),
                                  ("relations: unknown type", "UPDATE relations SET type = 'owner'"),
                                  ("sources: An address", "UPDATE sources SET url = 'javascript:alert(1)'")):
            HostileHub.says["/package"] = package(self.root, statement).read_bytes()
            with self.subTest(reason):
                error = self.job(f"/api/hub/branches/{BRANCH}/pull", "/api/hub/pull/status")
                self.assertIn("The package arrived damaged", error["message"])
                self.assertIn(reason, error["message"])
        for says in (b"", b"PK\3\4", b"[" * 100_000):
            HostileHub.says["/package"] = says
            self.assertIn("The package arrived damaged", self.job(f"/api/hub/branches/{BRANCH}/pull", "/api/hub/pull/status")["message"])
        self.assertEqual(dump(self.project / "photo_organizer.db"), before)
        self.assertEqual(self.asked("/api/images")[0], 200)


if __name__ == "__main__":
    unittest.main()
