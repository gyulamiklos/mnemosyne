"""Every way into the hub: what may be reached is stated here a second time, by hand and by what a
path is for, and compared with the running program. A new route, or one that opens to more people,
fails here until somebody has said so."""

import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_hub_accounts import ADA, cookies
from test_hub_live import CLARA, LiveCase
from test_hub_roles import WithAccounts
from backend import hub_package
from hub import accounts, app as hub_app, roles
from hub.settings import Settings

ANYBODY, GUEST, PUBLISHER, APP, CODE = roles.ANYBODY, roles.GUEST, roles.PUBLISHER, roles.APP, roles.CODE
ADMIN, EDITOR, VIEWER, NEWCOMER = roles.ADMIN, roles.EDITOR, roles.VIEWER, roles.NEWCOMER
PEOPLE = {ADMIN, EDITOR, VIEWER, NEWCOMER}

# The first rule that fits says who may call. A rule is a method ("*": any) and a pattern of the whole path.
STATED = [
    ("GET", r"/|/join|/family|/healthz", {ANYBODY}),
    ("GET", r"/upload", {GUEST}),
    ("*", r"/[ie]/{token}", {ANYBODY}),
    ("POST", r"/api/session|/api/invitations/(look|accept)|/api/family/(look|join)", {ANYBODY}),
    ("PUT", r"/api/session/person", {VIEWER, NEWCOMER}),
    ("*", r"/api/session(/password|/name)?", PEOPLE),
    ("*", r"/api/(admin|review|history)(/.*)?", {ADMIN}),
    ("*", r"/api/event(/photos)?", {GUEST}),
    ("*", r"/api/publisher/.*", {PUBLISHER}),
    ("*", r"/api/app/.*", {APP}),
    ("GET", r"/api/download/.*", {CODE}),
    ("GET", r"/api/member/tree", PEOPLE),
    ("*", r"/api/member/branches(/.*)?", {VIEWER}),
    ("POST", r"/api/contributions(/photo|/recording)?", {VIEWER}),
    ("*", r"/api/(draft|key|upload|uploads)(/.*)?", {ADMIN, EDITOR}),
    ("GET", r"/api/(places|field-values)", {ADMIN, EDITOR}),
    ("GET", r"/api/(home|search|tree|timeline|people|photos|persons|relations|images|clusters|connections|faces|events"
            r"|documents|document-types|notes|sources)(/.*)?", PEOPLE),
    # What is left changes the tree.
    ("POST|PUT|PATCH|DELETE", r"/api/(persons|relations|images|faces|events|event-images|event-persons|event-description-citations"
                              r"|documents|document-citations|document-description-citations|document-notes|document-note-citations"
                              r"|document-types|notes|note-citations|sources|citations)(/.*)?", {ADMIN, EDITOR}),
]
# Files of the page itself, which `authorize` does not see.
MOUNTED = {"/app", "/static"}


def stated(method: str, path: str) -> set[str] | None:
    return next((who for methods, pattern, who in STATED
                 if (methods == "*" or method in methods.split("|")) and re.fullmatch(pattern, path)), None)


def faults(app) -> list[str]:
    """What the program lets in and nobody has stated."""
    out, routes = [], set(hub_app.own_routes(app))
    for method, path in sorted(routes):
        may = stated(method, path)
        if may is None:
            out.append(f"{method} {path}: no stated role")
        elif may != roles.TABLE.get((method, path)):
            out.append(f"{method} {path}: stated for {sorted(may)}, open for {sorted(roles.TABLE.get((method, path), ()))}")
    counted = {path for _, path in routes}
    for route in app.routes:
        path = getattr(route, "path", None)
        if path is None and hasattr(route, "effective_route_contexts"):
            continue        # a router; its routes are counted
        if path not in counted | MOUNTED:
            out.append(f"{type(route).__name__} {path}: beside the table")
    return out


class Stated(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.settings = Settings(Path(folder.name), True, "127.0.0.1", 0)

    def test_every_route_has_a_stated_role(self):
        app = hub_app.create_app(self.settings)
        self.assertGreater(len(set(hub_app.own_routes(app))), 150)
        self.assertEqual(faults(app), [])

    def test_a_route_without_one_is_noticed(self):
        """A new path, a new method, a role that grew, and what goes past `authorize`."""
        app = hub_app.create_app(self.settings)
        app.add_api_route("/api/secrets", lambda: 1, methods=["GET"])
        app.mount("/files", hub_app.StaticFiles(directory="."))
        app.add_api_websocket_route("/talk", lambda: 1)
        with mock.patch.dict(roles.TABLE, {("GET", "/api/review"): roles.READERS}):
            found = faults(app)
        self.assertEqual([f.split(":")[0] for f in found],
                         ["GET /api/review", "GET /api/secrets", "Mount /files", "APIWebSocketRoute /talk"])
        with mock.patch.dict(roles.TABLE):
            del roles.TABLE["GET", "/api/review"]
            with self.assertRaises(RuntimeError):
                hub_app.create_app(self.settings)


class Called(WithAccounts, LiveCase):
    @classmethod
    def setUpClass(cls):
        """The other branch is published. Of this one there is nothing to read but the tree."""
        super().setUpClass()
        built = hub_package.build(cls.project / "photo_organizer.db", cls.root / "other.zip", cls.other_branch, "Pine branch",
                                  cls.root / "cache")
        hub_package.send(built.path, f"http://127.0.0.1:{cls.hub.port}", cls.other_key)

    def call(self, method, path, credential, body=b"{}") -> tuple[int, bytes]:
        headers = {"X_Forwarded_For": self.elsewhere()}
        if "key" in credential:
            headers["Authorization"] = f"Bearer {credential['key']}"
        status, _, answer = self.ask(path, method, None if method == "GET" else body, cookie=credential.get("cookie"),
                                     Content_Type="application/json", **headers)
        return status, answer

    @staticmethod
    def routes(**ids):
        """(method, template, path) with a number the tree has, and `nothing` for an id nobody gave."""
        for method, template in sorted(roles.TABLE):
            path = re.sub(r"{\w+:int}", str(CLARA), template)
            yield method, template, re.sub(r"{(\w+)}", lambda m: ids.get(m[1], "nothing"), path)

    def family(self) -> str:
        return self.as_ada("/api/admin/codes", {"name": "Reunion", "sight": "everything"}).json()["path"].removeprefix("/family#")

    def newcomer(self, token, name) -> str:
        joined = self.hub("/api/family/join", {"token": token, "name": name, "password": "five kind lanterns"},
                          address=self.elsewhere())
        self.assertEqual(joined.status, 201, joined.text)
        return cookies(joined)["member"]

    def app_key(self, cookie) -> str:
        return self.hub("/api/key", {}, cookie=cookie).json()["key"]

    def test_every_route_as_everybody_it_is_and_is_not_for(self):
        family, count = self.family(), iter(range(100))
        code = self.member("Other App", can_download=True)["path"].split("/")[-1]
        self.editor()
        key = self.app_key(self.editor("Olga Own App", "nineteen grey herons")[1])

        def callers() -> dict[str, dict]:
            return {ADMIN: {"cookie": self.sign_in(*ADA)["account"]},
                    EDITOR: {"cookie": self.sign_in("Edda Editor", "nine quiet harbours")["account"]},
                    VIEWER: {"cookie": self.enter(self.member(key=self.other_key), self.enter(self.member()))}, NEWCOMER: {"cookie": self.newcomer(family, f"Nina {next(count)}")},
                    GUEST: {"cookie": self.enter(self.event())}, PUBLISHER: {"key": self.key}, APP: {"key": key},
                    CODE: {"key": code}, "nobody": {}}
        now = callers()
        for method, template, path in self.routes(branch_id=self.other_branch):
            may = stated(method, template)
            for who, credential in now.items():
                status, answer = self.call(method, path, credential)
                with self.subTest(route=f"{method} {template}", caller=who, status=status):
                    self.assertLess(status, 500)
                    if may == {ANYBODY} or who in may:
                        self.assertNotIn(status, (401, 403))
                    else:
                        self.assertEqual(status, 403 if who in PEOPLE and may <= PEOPLE else 401)
                        if template != "/upload":       # a page and not JSON
                            self.assertEqual(set(json.loads(answer)), {"detail"})
            if (method, template) == ("DELETE", "/api/session"):
                now = callers()
        self.assertNotIn("Traceback", self.hub.log_path.read_text())

    def ended(self) -> dict[str, dict]:
        """Whatever once opened something and must not any more, each tried while it still did."""
        out, family = {}, self.family()

        def keep(what, credential, path="/api/session"):
            self.assertEqual(self.call("GET", path, credential)[0], 200, what)
            out[what] = credential

        def was(*answers):
            self.assertEqual([a.status for a in answers], [204] * len(answers))
        self.editor("Sten Signed Out", "fourteen red barns")
        keep("signed out", {"cookie": self.sign_in("Sten Signed Out", "fourteen red barns")["account"]})
        gone, cookie = self.editor("Rita Removed", "eleven calm rivers")
        keep("a removed account", {"cookie": cookie})
        keep("the app key of a removed account", {"key": self.app_key(cookie)}, "/api/app/branch")
        _, cookie = self.editor("Kurt Key", "sixteen tall pines")
        keep("a withdrawn app key", {"key": self.app_key(cookie)}, "/api/app/branch")
        was(self.hub("/api/key", method="DELETE", cookie=cookie))
        _, cookie = self.editor("Ella Expired", "eighteen slow clouds")
        keep("an expired session", {"cookie": cookie})
        self.db("UPDATE account_sessions SET expires_at = 1 WHERE token_hash = ?", accounts.hash_token(cookie.split("=")[1]))
        viewer = self.member("Vic Withdrawn")
        keep("a withdrawn link", {"cookie": self.enter(viewer)})
        loader = self.member("Lars Loader", can_download=True)
        keep("a withdrawn connection code", {"key": loader["path"].split("/")[-1]}, "/api/download/branch")
        keep("a newcomer who was sent away", {"cookie": self.newcomer(family, "Sam Sent Away")})
        [(away,)] = self.db("SELECT id FROM members WHERE name = 'Sam Sent Away'")
        party = self.event()
        keep("a withdrawn guest", {"cookie": self.enter(party)}, "/api/event")
        late = self.event()
        keep("a guest after the party", {"cookie": self.enter(late)}, "/api/event")
        self.db("UPDATE event_links SET expires_at = 1 WHERE id = ?", late["id"])
        was(self.hub("/api/session", method="DELETE", cookie=out["signed out"]["cookie"]),
            *(self.as_ada(f"/api/admin/members/{i}", method="DELETE") for i in (gone, away)),
            *(self.hub(f"/api/publisher/members/{m['id']}", method="DELETE", key=self.key) for m in (viewer, loader)),
            self.hub(f"/api/publisher/events/{party['id']}", method="DELETE", key=self.key))
        return out

    def test_what_has_ended_opens_nothing(self):
        """The same answer as for somebody who never had anything, on every route."""
        ended = self.ended()
        self.assertEqual(len(ended), 10)
        for method, template, path in self.routes():
            if stated(method, template) == {ANYBODY}:
                continue
            for what, credential in ended.items():
                status, answer = self.call(method, path, credential)
                with self.subTest(route=f"{method} {template}", caller=what):
                    self.assertEqual(status, 401, answer[:200])

    def test_another_branch_opens_nothing_of_this_one(self):
        """Its key and its link, with the ids that this branch really has."""
        member, party = self.member("Olive Only Here"), self.event()
        sent = self.hub("/api/contributions?project=" + self.json("/api/member/tree")["id"], {
            "kind": "story", "client_id": "every-route-000001", "person": CLARA, "text": "Whispered here"}, cookie=self.enter(member))
        self.assertEqual(sent.status, 201, sent.text)
        [(submission,)] = self.db("SELECT id FROM submissions WHERE repeat_key = 'every-route-000001'")
        before = self.kept()
        ids = {"branch_id": self.branch, "member_id": member["id"], "link_id": party["id"], "submission_id": submission}
        bodies = {"/api/publisher/submissions/{submission_id}/saved": {"sha256": "0" * 64},
                  "/api/publisher/submissions/{submission_id}/status": {"status": "rejected"}}
        theirs = {"key": {"key": self.other_key}, "link": {"cookie": self.enter(self.member("Pia Pine", key=self.other_key))}}
        for method, template, path in self.routes(**ids):
            may = stated(method, template)
            who = "key" if may == {PUBLISHER} else "link" if VIEWER in may else None
            if who is None or template.startswith("/api/session"):
                continue
            status, answer = self.call(method, path, theirs[who], json.dumps(bodies.get(template, {})).encode())
            with self.subTest(route=f"{method} {template}", status=status):
                self.assertNotIn(status, (401, 500))
                for said in (member["id"], party["id"], submission, "Olive", "Whispered", "Clara", "Oak"):
                    self.assertNotIn(said.encode(), answer)
                if "{" in template or who == "link" and template != "/api/member/branches":
                    self.assertGreaterEqual(status, 400)
        self.assertEqual(self.kept(), before)

    def kept(self) -> list:
        return [self.db(f"SELECT * FROM {t} WHERE branch_id = ? ORDER BY rowid", self.branch)
                for t in ("members", "event_links", "submissions", "live_tree")]


if __name__ == "__main__":
    unittest.main()
