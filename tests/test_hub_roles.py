"""Accounts and the live tree, and every route of the hub as every role and as nobody."""

import json
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from test_hub_accounts import ADA, EDDA, WithAccounts, cookies
from test_hub_live import CLARA, OTTO, LiveCase
from hub import roles


class InTheTree(WithAccounts, LiveCase):
    def test_everybody_with_an_account_sees_the_tree(self):
        _, editor = self.editor()
        for cookie in (self.ada, editor):
            self.assertEqual(self.ask("/api/persons", cookie=cookie)[2], self.ask("/api/persons")[2])
            self.assertEqual(self.hub("/api/member/tree", cookie=cookie).json()["title"], "Oak family")

    def test_who_somebody_is(self):
        account_id, cookie = self.editor("Clara Herself", "fifteen white doves", person_id=CLARA)
        self.assertEqual(self.hub("/api/session", cookie=cookie).json()["person_id"], CLARA)
        self.assertEqual(self.db("SELECT person FROM accounts WHERE id = ?", account_id), [(self.stable("persons", CLARA),)])

        def is_now(number):
            return self.as_ada(f"/api/admin/members/{account_id}/person", {"person_id": number}, "PUT").status
        self.assertEqual(is_now(OTTO), 204)
        self.assertEqual(self.hub("/api/session", cookie=cookie).json()["person_id"], OTTO)
        for nobody in (min(sample.PLACEHOLDERS), 9999, -1, 10**30):
            self.assertEqual(is_now(nobody), 422, nobody)
        self.assertEqual(is_now(None), 204)
        self.assertIsNone(self.hub("/api/session", cookie=cookie).json()["person_id"])

    def test_a_viewer_is_invited_and_removed(self):
        link = self.invite("Vera Viewer", "viewer", person_id=CLARA)
        cookie = self.enter(link)
        self.assertEqual(self.hub("/api/session", cookie=cookie).json(),
                         {"name": "Vera Viewer", "role": "viewer", "person_id": CLARA})
        self.assertIn(link["id"], [v["id"] for v in self.listed()["viewers"]])
        self.assertEqual(self.ask("/api/persons", cookie=cookie)[0], 200)
        self.assertEqual(self.as_ada(f"/api/admin/members/{link['id']}/role", {"role": "editor"}, "PUT").status, 409)
        self.assertEqual(self.as_ada(f"/api/admin/members/{link['id']}/person", {"person_id": OTTO}, "PUT").status, 204)
        self.assertEqual(self.hub("/api/session", cookie=cookie).json()["person_id"], OTTO)
        self.assertEqual(self.as_ada(f"/api/admin/members/{link['id']}/sessions", method="DELETE").status, 204)
        self.assertEqual(self.inside(cookie), 401)
        cookie = self.enter(link)
        self.assertEqual(self.as_ada(f"/api/admin/members/{link['id']}", method="DELETE").status, 204)
        self.assertEqual(self.inside(cookie), 401)
        self.assertEqual(self.hub(link["path"], method="POST").status, 404)

    def test_a_link_of_another_branch_is_not_the_administrators(self):
        other = self.member(key=self.other_key)
        cookie = self.enter(other)
        self.assertNotIn(other["id"], json.dumps(self.listed()))
        self.assertEqual(self.as_ada(f"/api/admin/members/{other['id']}", method="DELETE").status, 404)
        self.assertEqual(self.inside(cookie), 200)


class Table(WithAccounts, LiveCase):
    def test_every_route_as_every_role_and_as_nobody(self):
        """The table against the running hub. Refused is 401 or 403; anything else, also 404 for a
        number nobody has and 422 for an empty body, comes from behind the check."""
        family = self.as_ada("/api/admin/codes", {"name": "Reunion", "sight": "everything"}).json()["path"].removeprefix("/family#")
        code = self.member("Other App", can_download=True)["path"].split("/")[-1]
        self.editor()
        # Of somebody who is not among the callers: they withdraw their own on the way.
        app_key = self.hub("/api/key", {}, cookie=self.editor("Olga Own App", "nineteen grey herons")[1]).json()["key"]

        came = iter(range(9))

        def newcomer() -> str:
            joined = self.hub("/api/family/join", {"token": family, "name": f"Nina New {next(came)}", "password": "five kind lanterns"})
            return cookies(joined)["member"]

        def credentials() -> dict[str, dict]:
            return {roles.ADMIN: {"cookie": self.sign_in(*ADA)["account"]},
                    roles.EDITOR: {"cookie": self.sign_in(*EDDA)["account"]},
                    roles.VIEWER: {"cookie": self.enter(self.member())},
                    roles.NEWCOMER: {"cookie": newcomer()},
                    roles.GUEST: {"cookie": self.enter(self.event())},
                    roles.PUBLISHER: {"key": self.key}, roles.APP: {"key": app_key}, roles.CODE: {"key": code}, "nobody": {}}
        callers, called = credentials(), 0
        for (method, template), may in sorted(roles.TABLE.items()):
            path = re.sub(r"{\w+:int}", "1", template)
            path = re.sub(r"{\w+}", "nothing", path)
            for caller, credential in callers.items():
                called += 1
                answer = self.answer(path, method, credential)
                where = f"{method} {template} as {caller}: {answer}"
                self.assertLess(answer, 500, where)
                if roles.ANYBODY in may:
                    # Signing in with an empty body is 422, a link that does not exist 404.
                    self.assertNotIn(answer, (401, 403), where)
                elif caller in may:
                    self.assertNotIn(answer, (401, 403), where)
                else:
                    signed_in = caller in (roles.ADMIN, roles.EDITOR, roles.VIEWER, roles.NEWCOMER)
                    for_people = may <= {roles.ADMIN, roles.EDITOR, roles.VIEWER, roles.NEWCOMER}
                    self.assertEqual(answer, 403 if signed_in and for_people else 401, where)
            if (method, template) == ("DELETE", "/api/session"):
                callers = credentials()
        self.assertEqual(called, len(roles.TABLE) * 9)
        self.assertNotIn("Traceback", self.hub.log_path.read_text())

    def answer(self, path, method, credential) -> int:
        """Not through `self.hub()`, which reads the answer as text, and some are pictures."""
        headers = {"X_Forwarded_For": self.elsewhere()}
        if "key" in credential:
            headers["Authorization"] = f"Bearer {credential['key']}"
        return self.ask(path, method, None if method == "GET" else b"{}", cookie=credential.get("cookie"),
                        Content_Type="application/json", **headers)[0]

    def test_a_route_without_a_row_stops_the_start(self):
        for routes in (set(roles.TABLE) | {("GET", "/api/new")}, set(roles.TABLE) - {("GET", "/api/persons")}):
            with self.assertRaises(RuntimeError):
                roles.check_complete(routes)


class Pages(WithAccounts, LiveCase):
    def test_everybody_is_told_and_nothing_is_locked(self):
        _, editor = self.editor()
        hidden = lambda cookie: self.hub("/api/session", cookie=cookie).json().get("hidden")
        everybody = (self.ada, editor, self.cookie)
        self.assertEqual([hidden(c) for c in everybody], [None] * 3)
        self.assertEqual(self.as_ada("/api/admin/pages", {"hidden": ["photos", "connections"]}, "PUT").status, 204)
        self.assertEqual([hidden(c) for c in everybody], [["connections", "photos"]] * 3)
        # A photo of somebody's page still has to open, and the desktop app's own page asks for these.
        for path in ("/api/photos", "/api/connections"):
            self.assertEqual(self.ask(path)[0], 200)
        for wrong in ({}, {"hidden": ["tree"]}, {"hidden": None}, {"hidden": [], "more": 1}):
            self.assertEqual(self.as_ada("/api/admin/pages", wrong, "PUT").status, 422)
        self.assertEqual(self.hub("/api/admin/pages", {"hidden": []}, "PUT", cookie=editor).status, 403)
        self.assertEqual(hidden(self.ada), ["connections", "photos"])
        self.assertEqual(self.as_ada("/api/admin/pages", {"hidden": []}, "PUT").status, 204)
        self.assertEqual([hidden(c) for c in everybody], [None] * 3)


if __name__ == "__main__":
    unittest.main()
