"""A real hub on a free port, in its production settings (Secure cookies, https Origin)."""

import ast
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from hub.access import MAX_FAILURES, redact_path
from hub.app import create_app
from hub.settings import Settings


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


class Answer:
    def __init__(self, response):
        self.status = response.status
        self.headers = response.headers
        self.text = response.read().decode()

    def json(self):
        return json.loads(self.text)

    def cookie(self) -> str | None:
        """`name=value` of the session cookie, as a browser would send it back."""
        value = self.headers.get("Set-Cookie")
        return value.split(";")[0] if value else None


class Hub:
    def __init__(self, data_dir: Path, settings: dict[str, str]):
        self.data_dir = data_dir
        self.settings = settings
        self.log_path = data_dir.with_name(data_dir.name + ".log")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.origin = f"https://127.0.0.1:{self.port}"

    def start(self):
        env = {**os.environ, "HUB_DATA_DIR": str(self.data_dir), "HUB_PORT": str(self.port), **self.settings}
        env.pop("HUB_DEV_INSECURE", None)
        with open(self.log_path, "ab") as log:
            self.process = subprocess.Popen([sys.executable, "-m", "hub"], cwd=ROOT, env=env,
                                            stdout=log, stderr=log)
        deadline = time.monotonic() + 30
        while True:
            try:
                self("/")
                return
            except OSError:        # refused, or a first answer that is slow
                if self.process.poll() is not None or time.monotonic() > deadline:
                    self.stop()
                    raise RuntimeError(self.log_path.read_text()[-3000:])
                time.sleep(0.1)

    def stop(self):
        self.process.terminate()
        self.process.wait(10)

    def __call__(self, path, body=None, method=None, key=None, cookie=None, address=None, origin="own",
                 **headers) -> Answer:
        """`address` is what the reverse proxy would report; each has its own attempt limit."""
        method = method or ("POST" if body is not None else "GET")
        headers = {k.replace("_", "-"): v for k, v in headers.items()}
        if key:
            headers["Authorization"] = f"Bearer {key}"
        if cookie:
            headers["Cookie"] = cookie
        if address:
            headers["X-Forwarded-For"] = address
        if method != "GET" and origin and not key:
            headers["Origin"] = self.origin if origin == "own" else origin
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data, headers, method=method)
        try:
            with OPENER.open(request, timeout=10) as response:
                return Answer(response)
        except urllib.error.HTTPError as error:
            with error:
                return Answer(error)


def admin(data_dir: Path, *args) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-m", "hub.admin", *args], cwd=ROOT, text=True,
                          capture_output=True, env={**os.environ, "HUB_DATA_DIR": str(data_dir)})


def new_branch(data_dir: Path, title: str) -> tuple[str, str]:
    out = admin(data_dir, "create", title)
    if out.returncode:
        raise RuntimeError(out.stderr)
    return (re.search(r"^Branch: +(\S+)$", out.stdout, re.M)[1],
            re.search(r"^Publisher key: +(\S+)$", out.stdout, re.M)[1])


def in_days(days: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def stand_in_page(folder: Path) -> Path:
    """For the built page, which check.sh builds anew while the tests run."""
    (folder / "assets").mkdir(parents=True)
    (folder / "hub.html").write_text("<p>built page</p>", encoding="utf-8")
    (folder / "event.html").write_text("<p>event page</p>", encoding="utf-8")
    (folder / "manifest.webmanifest").write_text("{}", encoding="utf-8")
    (folder / "assets" / "hub-1.js").write_text("1", encoding="utf-8")
    return folder


class HubCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.root, True)
        cls.data = cls.root / "data"
        cls.data.mkdir()
        cls.branch, cls.key = new_branch(cls.data, "Oak branch")
        cls.other_branch, cls.other_key = new_branch(cls.data, "Pine branch")
        cls.page = stand_in_page(cls.root / "page")
        cls.hub = Hub(cls.data, {"HUB_PAGE_DIR": str(cls.page)})
        cls.hub.start()
        cls.addClassCleanup(cls.hub.stop)

    def db(self, sql, *args):
        conn = sqlite3.connect(self.data / "hub.db")
        try:
            rows = conn.execute(sql, args).fetchall()
            conn.commit()
            return rows
        finally:
            conn.close()

    def member(self, name="Test Member", key=None, **more) -> dict:
        answer = self.hub("/api/publisher/members", {"name": name, **more}, key=key or self.key)
        self.assertEqual(answer.status, 201, answer.text)
        return answer.json()

    def event(self, days=1.0, key=None) -> dict:
        answer = self.hub("/api/publisher/events", {"name": "Test Party", "expires_at": in_days(days)},
                          key=key or self.key)
        self.assertEqual(answer.status, 201, answer.text)
        return answer.json()

    def enter(self, link: dict, cookie=None) -> str:
        answer = self.hub(link["path"], method="POST", cookie=cookie)
        self.assertEqual(answer.status, 303, answer.text)
        return answer.cookie()


class Health(HubCase):
    def test_it_says_ok_and_nothing_else(self):
        answer = self.hub("/healthz")
        self.assertEqual((answer.status, answer.text), (200, "ok"))
        self.assertTrue(answer.headers["Content-Type"].startswith("text/plain"))
        self.assertNotIn("Server", answer.headers)
        self.assertIsNone(answer.cookie())


class Links(HubCase):
    def test_get_opens_nothing_and_post_does(self):
        for link, inside in ((self.member(), "/api/member/branches"), (self.event(), "/api/event")):
            before = self.db("SELECT COUNT(*) FROM sessions")
            shown = self.hub(link["path"])
            self.assertEqual(shown.status, 200)
            self.assertIsNone(shown.cookie())
            self.assertEqual(self.db("SELECT COUNT(*) FROM sessions"), before)
            for private in ("Oak branch", "Test Member", "Test Party"):
                self.assertNotIn(private, shown.text)

            entered = self.hub(link["path"], method="POST")
            self.assertEqual(entered.status, 303)
            flags = entered.headers["Set-Cookie"].lower()
            for flag in ("__host-", "httponly", "secure", "samesite=lax", "path=/"):
                self.assertIn(flag, flags)
            self.assertEqual(self.hub(inside, cookie=entered.cookie()).status, 200)
            self.assertEqual(self.hub(entered.headers["Location"], cookie=entered.cookie()).status, 200)
            self.assertEqual(self.hub(link["path"], method="POST").status, 303, "a link works repeatedly")

    def test_revoked_links_end_open_sessions(self):
        for link, inside, kind in ((self.member(), "/api/member/branches", "members"),
                                   (self.event(), "/api/event", "events")):
            cookie = self.enter(link)
            self.assertEqual(self.hub(inside, cookie=cookie).status, 200)
            revoked = self.hub(f"/api/publisher/{kind}/{link['id']}", method="DELETE", key=self.key)
            self.assertEqual(revoked.status, 204)
            self.assertEqual(self.hub(inside, cookie=cookie).status, 401)
            self.assertEqual(self.hub(link["path"]).status, 404)
            self.assertEqual(self.hub(link["path"], method="POST").status, 404)

    def test_expired_event_link_is_refused(self):
        link = self.event()
        cookie = self.enter(link)
        self.db("UPDATE event_links SET expires_at = ? WHERE id = ?", int(time.time()) - 1, link["id"])
        self.assertEqual(self.hub("/api/event", cookie=cookie).status, 401)
        self.assertEqual(self.hub(link["path"]).status, 404)
        self.assertEqual(self.hub(link["path"], method="POST").status, 404)

    def test_event_links_must_expire(self):
        for body in ({"name": "A"}, {"name": "A", "expires_at": in_days(-1)},
                     {"name": "A", "expires_at": in_days(400)}):
            self.assertEqual(self.hub("/api/publisher/events", body, key=self.key).status, 422, body)

    def test_a_second_link_adds_its_branch(self):
        first = self.member()
        cookie = self.enter(first)
        both = self.enter(self.member(key=self.other_key, can_download=True), cookie)
        self.assertNotEqual(both, cookie)
        self.assertEqual(self.hub("/api/member/branches", cookie=both).json(), [
            {"id": self.branch, "title": "Oak branch", "can_download": False},
            {"id": self.other_branch, "title": "Pine branch", "can_download": True}])
        self.assertEqual(self.hub("/api/member/branches", cookie=cookie).status, 401)
        self.hub(f"/api/publisher/members/{first['id']}", method="DELETE", key=self.key)
        left = self.hub("/api/member/branches", cookie=both).json()
        self.assertEqual([b["title"] for b in left], ["Pine branch"])

    def test_other_sites_cannot_post(self):
        path = self.member()["path"]
        refused = [{"origin": "https://elsewhere.example"}, {"origin": None}, {"origin": "null"},
                   {"origin": self.hub.origin.replace("https", "http")},
                   {"origin": "null", "Sec_Fetch_Site": "cross-site"}]
        for how in refused:
            answer = self.hub(path, method="POST", **how)
            self.assertEqual((answer.status, answer.cookie()), (403, None), how)
        # What browsers send for the plain form, because of our own Referrer-Policy.
        self.assertEqual(self.hub(path, method="POST", origin="null", Sec_Fetch_Site="same-origin").status, 303)

    def test_headers_on_every_kind_of_answer(self):
        link = self.member()
        answers = [self.hub(link["path"]), self.hub("/"), self.hub("/nowhere"), self.hub("/static/hub.css"),
                   self.hub("/api/member/branches"), self.hub(link["path"], method="POST", origin="https://x.example"),
                   self.hub(link["path"], method="POST"), self.hub("/api/publisher/branch", key=self.key)]
        for a in answers:
            self.assertIn("noindex", a.headers["X-Robots-Tag"])
            self.assertEqual(a.headers["Referrer-Policy"], "no-referrer")
            self.assertEqual(a.headers["X-Content-Type-Options"], "nosniff")
            self.assertIn("default-src 'none'", a.headers["Content-Security-Policy"])
            self.assertNotIn("unsafe", a.headers["Content-Security-Policy"])
            self.assertIn("frame-ancestors 'none'", a.headers["Content-Security-Policy"])

    def test_only_the_page_of_a_link_may_send_a_form(self):
        """Its button works without a script; every other page sends with one."""
        link = self.member()["path"]
        for path, allowed in ((link, "'self'"), ("/", "'none'"), ("/join", "'none'"), ("/nowhere", "'none'"), (link + "x", "'none'")):
            with self.subTest(path):
                self.assertIn(f"form-action {allowed};", self.hub(path).headers["Content-Security-Policy"])


class RelativesPage(HubCase):
    def test_anybody_gets_the_page(self):
        """It is where one signs in, and holds nothing itself."""
        self.assertEqual(self.hub("/").status, 200)
        answer = self.hub("/", cookie=self.enter(self.member()))
        self.assertEqual((answer.status, answer.text), (200, "<p>built page</p>"))
        self.assertEqual(answer.headers["Cache-Control"], "no-store")

    def test_only_a_guest_gets_the_event_page(self):
        self.assertEqual(self.hub("/upload", cookie=self.enter(self.member())).status, 401)
        self.assertEqual(self.hub("/upload").status, 401)
        answer = self.hub("/upload", cookie=self.enter(self.event()))
        self.assertEqual((answer.status, answer.text), (200, "<p>event page</p>"))

    def test_files_of_the_page(self):
        script, manifest = self.hub("/app/assets/hub-1.js"), self.hub("/app/manifest.webmanifest")
        self.assertIn("immutable", script.headers["Cache-Control"])
        self.assertIn("javascript", script.headers["Content-Type"])
        self.assertEqual(manifest.headers["Content-Type"], "application/manifest+json")
        self.assertEqual(manifest.headers["Cache-Control"], "no-store")
        self.assertIn("manifest-src 'self'", manifest.headers["Content-Security-Policy"])
        for missing in ("/app/nothing.js", "/app/assets/nothing.js", "/app/%2e%2e/secret"):
            self.assertEqual(self.hub(missing).status, 404)

    def test_a_missing_build_is_said_plainly(self):
        built = self.page / "hub.html"
        built.rename(self.page / "away")
        self.addCleanup((self.page / "away").rename, built)
        self.assertEqual(self.hub("/", cookie=self.enter(self.member())).status, 503)


class Boundaries(HubCase):
    def test_wrong_credentials_are_refused_on_every_endpoint(self):
        """Reads the endpoints from the app, so later ones are covered too."""
        event, member = self.enter(self.event()), self.enter(self.member())
        routes = list(all_routes(create_app(Settings(self.data, True, "", 0)).routes))
        checked = {"/api/member": 0, "/api/event": 0, "/api/publisher": 0, "/api/download": 0}
        reads_only = self.member("Only reads")["path"].split("/")[-1]
        for path, methods in routes:
            area = next((a for a in checked if path == a or path.startswith(a + "/")), None)
            if area is None:
                continue
            path = re.sub(r"{[^}]+}", "1", path)
            wrong = {"/api/member": [{"cookie": event}, {"key": self.key}, {}],
                     "/api/event": [{"cookie": member}, {"key": self.key}, {}],
                     "/api/publisher": [{"cookie": event}, {"cookie": member}, {}],
                     "/api/download": [{"cookie": event}, {"cookie": member}, {"key": self.key}, {"key": reads_only}, {}]}[area]
            for method in methods:
                for credential in wrong:
                    answer = self.hub(path, method=method, Origin=self.hub.origin, **credential)
                    self.assertEqual(answer.status, 401, f"{method} {path} {credential.keys()}")
                    checked[area] += 1
        self.assertTrue(all(checked.values()), checked)

    def test_a_session_value_does_not_work_as_another_kind(self):
        event, member = self.enter(self.event()), self.enter(self.member())
        as_member = "__Host-hub_member=" + event.split("=", 1)[1]
        as_event = "__Host-hub_event=" + member.split("=", 1)[1]
        self.assertEqual(self.hub("/api/member/branches", cookie=as_member).status, 401)
        self.assertEqual(self.hub("/api/event", cookie=as_event).status, 401)
        self.assertEqual(self.hub(self.event()["path"].replace("/e/", "/i/")).status, 404)

    def test_a_key_stays_in_its_branch(self):
        for kind, theirs, inside in (("members", self.member(key=self.other_key), "/api/member/branches"),
                                     ("events", self.event(key=self.other_key), "/api/event")):
            cookie = self.enter(theirs)
            listed = self.hub(f"/api/publisher/{kind}", key=self.key).json()
            self.assertNotIn(theirs["id"], [x["id"] for x in listed])
            foreign = self.hub(f"/api/publisher/{kind}/{theirs['id']}", method="DELETE", key=self.key)
            unknown = self.hub(f"/api/publisher/{kind}/nothing", method="DELETE", key=self.key)
            self.assertEqual((foreign.status, foreign.text), (unknown.status, unknown.text))
            self.assertEqual(foreign.status, 404)
            self.assertEqual(self.hub(inside, cookie=cookie).status, 200, "still open")
            self.assertIn(theirs["id"], [x["id"] for x in self.hub(f"/api/publisher/{kind}", key=self.other_key).json()])
        self.assertEqual(self.hub("/api/publisher/branch", key=self.key).json(),
                         {"id": self.branch, "title": "Oak branch", "has_tree": False})

    def test_lists_never_show_a_token(self):
        member, event = self.member(), self.event()
        for kind, link in (("members", member), ("events", event)):
            text = self.hub(f"/api/publisher/{kind}", key=self.key).text
            self.assertIn(link["id"], text)
            self.assertNotIn(link["path"].split("/")[-1], text)
            self.assertNotIn("hash", text)

    def test_admin_lists_and_revokes_a_branch(self):
        branch, key = new_branch(self.data, "Short branch")
        cookie = self.enter(self.member(key=key))
        listed = admin(self.data, "list").stdout
        self.assertIn("Short branch", listed)
        self.assertNotIn(key, listed)
        self.assertEqual(admin(self.data, "revoke", branch).returncode, 0)
        self.assertEqual(self.hub("/api/publisher/branch", key=key).status, 401)
        self.assertEqual(self.hub("/api/member/branches", cookie=cookie).status, 401)
        self.assertEqual(self.hub("/api/publisher/branch", key=self.key).status, 200)
        self.assertEqual(admin(self.data, "revoke", "nothing").returncode, 1)


def all_routes(routes):
    """(path, methods) of every endpoint, whether or not FastAPI keeps routers nested."""
    for route in routes:
        if getattr(route, "methods", None):
            yield route.path, route.methods
        elif hasattr(route, "effective_route_contexts"):
            for context in route.effective_route_contexts():
                yield context.path, context.methods


class Attempts(HubCase):
    def test_wrong_tokens_are_slowed_down(self):
        good = self.member()
        cookie = self.enter(good)
        guesses = [lambda n: self.hub(f"/i/wrong{n}", address="192.0.2.1"),
                   lambda n: self.hub(f"/e/wrong{n}", method="POST", address="192.0.2.1"),
                   lambda n: self.hub("/api/publisher/branch", key=f"wrong{n}", address="192.0.2.1")]
        for n in range(MAX_FAILURES):
            self.assertIn(guesses[n % 3](n).status, (401, 404))
        for guess in guesses:
            answer = guess(99)
            self.assertEqual(answer.status, 429)
            self.assertGreater(int(answer.headers["Retry-After"]), 0)
        self.assertEqual(self.hub(good["path"], address="192.0.2.1").status, 429)
        self.assertEqual(self.hub("/api/publisher/branch", key=self.key, address="192.0.2.1").status, 429)
        self.assertEqual(self.hub("/api/member/branches", cookie=cookie, address="192.0.2.1").status, 200)
        self.assertEqual(self.hub(good["path"], address="192.0.2.2").status, 200)

    def test_a_revoked_link_is_not_a_guess(self):
        link = self.member()
        self.hub(f"/api/publisher/members/{link['id']}", method="DELETE", key=self.key)
        for _ in range(MAX_FAILURES + 2):
            self.assertEqual(self.hub(link["path"], address="192.0.2.3").status, 404)

    def test_an_ipv6_network_counts_as_one(self):
        for n in range(MAX_FAILURES):
            self.hub("/i/wrong", address=f"2001:db8:0:1::{n + 1}")
        self.assertEqual(self.hub("/i/wrong", address="2001:db8:0:1::ffff").status, 429)
        self.assertEqual(self.hub("/i/wrong", address="2001:db8:0:2::1").status, 404)


class Secrets(HubCase):
    def test_no_plain_token_in_the_database_or_the_log(self):
        member, event = self.member(), self.event()
        tokens = [self.key, self.other_key] + [link["path"].split("/")[-1] for link in (member, event)]
        for link in (member, event):
            self.hub(link["path"])
            tokens.append(self.enter(link).split("=", 1)[1])
        typed_wrong = "Q" * 43
        for path in (f"/i/{typed_wrong}", f"/i/{typed_wrong}/", f"//i/{typed_wrong}", f"/%69/{typed_wrong}",
                     f"/I/{typed_wrong}", f"/?t={typed_wrong}", "/i/shortguess"):
            self.hub(path)
        self.hub("/api/publisher/branch", key=self.key)
        self.hub("/api/publisher/branch", key=typed_wrong)

        log = self.hub.log_path.read_text()
        self.assertIn("/i/*** ", log, "the access log must be on, or this proves nothing")
        self.assertIn("/e/*** ", log)
        stored = {f.name: f.read_bytes() for f in self.data.rglob("*") if f.is_file()}
        self.assertIn("hub.db", stored)
        for token in tokens + [typed_wrong, "shortguess"]:
            self.assertGreaterEqual(len(token), 10)
            self.assertNotIn(token, log)
            for name, content in stored.items():
                self.assertNotIn(token.encode(), content, name)

    def test_redaction_drops_queries_and_keeps_ordinary_paths(self):
        self.assertEqual(redact_path("/api/member/people?q=Somebody"), "/api/member/people")
        self.assertEqual(redact_path("/api/publisher/members/0123456789abcdef"),
                         "/api/publisher/members/0123456789abcdef")


class Program(unittest.TestCase):
    def test_refuses_to_start_without_a_data_folder(self):
        for value in ("", str(ROOT / "no-such-folder")):
            for module in ("hub", "hub.admin"):
                out = subprocess.run([sys.executable, "-m", module, *(["list"] if module == "hub.admin" else [])],
                                     cwd=ROOT, env={**os.environ, "HUB_DATA_DIR": value},
                                     capture_output=True, text=True, timeout=30)
                self.assertEqual(out.returncode, 1)
                self.assertIn("HUB_DATA_DIR", out.stderr)

    def test_schema_is_versioned_and_starting_twice_changes_nothing(self):
        with tempfile.TemporaryDirectory() as folder:
            def schema():
                conn = sqlite3.connect(Path(folder) / "hub.db")
                try:
                    return (conn.execute("PRAGMA user_version").fetchone()[0],
                            conn.execute("SELECT name, sql FROM sqlite_master ORDER BY name").fetchall())
                finally:
                    conn.close()
            self.assertEqual(admin(Path(folder), "list").returncode, 0)
            first = schema()
            self.assertGreaterEqual(first[0], 1)
            self.assertLessEqual({"branches", "publisher_keys", "members", "event_links", "sessions",
                                  "submissions"}, {name for name, _ in first[1]})
            self.assertEqual(admin(Path(folder), "list").returncode, 0)
            self.assertEqual(schema(), first)

    def test_only_one_module_loads_the_app(self):
        """The schema, the date of a photo, the occupations and the comparison of two trees may be used anywhere, they open nothing. The
        handlers open a project when they are imported, so only hub/desktop.py loads them, and only
        when it is told where."""
        harmless = {"backend.database", "backend.open_project", "backend.photo_date", "backend.positions", "backend.privacy",
                    "backend.pull_compare", "backend.tree_apply", "backend.tree_compare"}
        files = list((ROOT / "hub").rglob("*.py"))
        self.assertTrue(files)
        for file in files:
            for node in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
                names = []
                if isinstance(node, ast.Import):
                    names = [a.name for a in node.names]
                elif isinstance(node, ast.ImportFrom) and not node.level:
                    names = [node.module] if node.module != "backend" else [f"backend.{a.name}" for a in node.names]
                app = {name for name in names if name.split(".")[0] == "backend"}
                if file.name != "desktop.py":
                    self.assertLessEqual(app, harmless, file)
        modules = ", ".join(f"hub.{f.stem}" for f in files if not f.stem.startswith("__"))
        loaded = subprocess.run([sys.executable, "-c", f"import sys, hub.__main__, {modules}; print(*sys.modules)"],
                                cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(loaded.returncode, 0, loaded.stderr)
        self.assertLessEqual({m for m in loaded.stdout.split() if m.split(".")[0] == "backend"},
                             {"backend", *harmless})


if __name__ == "__main__":
    unittest.main()
