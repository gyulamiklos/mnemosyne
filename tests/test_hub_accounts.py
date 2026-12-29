"""Signing in with a password, invitations and the administrator's endpoints. What accounts see of
the tree, and the whole table of routes and roles, are in test_hub_roles.py."""

import contextlib
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_hub import ROOT, HubCase
from hub import access, accounts, database, roles
from hub.app import MAX_ACCOUNT_FAILURES

ADA, EDDA = ("Ada Admin", "seven green bottles"), ("Edda Editor", "nine quiet harbours")
WRONG = '{"detail":"The name or the password is wrong"}'


def command(data_dir: Path, *args, password="") -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-m", "hub.admin", *args], cwd=ROOT, text=True, capture_output=True,
                          input=password + "\n", env={**os.environ, "HUB_DATA_DIR": str(data_dir)})


def cookies(answer) -> dict[str, str]:
    """Kind → `name=value`."""
    pairs = [c.split(";")[0] for c in answer.headers.get_all("Set-Cookie") or []]
    return {re.match(r"__Host-hub_(\w+)=", p)[1]: p for p in pairs}


class WithAccounts:
    """Ada is the administrator. For HubCase and what is built on it."""
    asked = 0

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        made = command(cls.data, "administrator", ADA[0], password=ADA[1])
        if made.returncode:
            raise RuntimeError(made.stderr)
        cls.ada = cls("elsewhere").sign_in(*ADA)["account"]

    def elsewhere(self) -> str:
        """An address nobody has used, so that one test does not slow down the next."""
        WithAccounts.asked += 1
        return f"10.1.{WithAccounts.asked // 250}.{WithAccounts.asked % 250 + 1}"

    def try_password(self, name, password, address=None, cookie=None):
        return self.hub("/api/session", {"name": name, "password": password}, cookie=cookie,
                        address=address or self.elsewhere())

    def sign_in(self, name, password, cookie=None) -> dict[str, str]:
        answer = self.try_password(name, password, cookie=cookie)
        self.assertEqual(answer.status, 200, answer.text)
        return cookies(answer)

    def as_ada(self, path, body=None, method=None):
        return self.hub(path, body, method, cookie=self.ada)

    def invite(self, name="Somebody", role="editor", **more) -> dict:
        answer = self.as_ada("/api/admin/invitations", {"name": name, "role": role, **more})
        self.assertEqual(answer.status, 201, answer.text)
        return answer.json()

    def accept(self, invitation, name, password, address=None):
        token = invitation if isinstance(invitation, str) else invitation["path"].removeprefix("/join#")
        return self.hub("/api/invitations/accept", {"token": token, "name": name, "password": password},
                        address=address or self.elsewhere())

    def editor(self, name=EDDA[0], password=EDDA[1], publishes=False, **more) -> tuple[str, str]:
        """(id, session cookie). Their work is reviewed, unless the test is about publishing."""
        answer = self.accept(self.invite(name, **more), name, password)
        self.assertEqual(answer.status, 201, answer.text)
        self.assertEqual(answer.json()["role"], "editor")
        account_id = self.id_of(name)
        if not publishes:
            self.as_ada(f"/api/admin/members/{account_id}/publishes", {"publishes": False}, method="PUT")
        return account_id, cookies(answer)["account"]

    def listed(self) -> dict:
        return self.as_ada("/api/admin/members").json()

    def id_of(self, name) -> str:
        return next(a["id"] for a in self.listed()["accounts"] if a["name"] == name)

    def inside(self, cookie) -> int:
        return self.hub("/api/session", cookie=cookie).status


class SigningIn(WithAccounts, HubCase):
    def test_the_administrator_signs_in_and_out(self):
        answer = self.try_password("  ada   ADMIN ", ADA[1])
        self.assertEqual((answer.status, answer.json()),
                         (200, {"name": "Ada Admin", "role": "administrator", "person_id": None, "tree": False}))
        for flags in answer.headers.get_all("Set-Cookie"):
            for flag in ("__host-", "httponly", "secure", "samesite=lax", "path=/"):
                self.assertIn(flag, flags.lower())
        cookie = cookies(answer)["account"]
        self.assertEqual(self.hub("/api/session", cookie=cookie).json()["name"], "Ada Admin")
        self.assertEqual(self.hub("/api/session", method="DELETE", cookie=cookie).status, 204)
        self.assertEqual(self.inside(cookie), 401)
        self.assertEqual(self.inside(self.ada), 200, "another browser stays signed in")

    def test_a_wrong_password_and_an_unknown_name_look_the_same(self):
        wrong = self.try_password(ADA[0], "not the password")
        unknown = self.try_password("Nobody At All", "not the password")
        self.assertEqual((wrong.status, wrong.text), (401, WRONG))
        self.assertEqual((unknown.status, unknown.text), (401, WRONG))
        self.assertEqual((cookies(wrong), cookies(unknown)), ({}, {}))
        with contextlib.closing(database.connect(self.data)) as conn, \
                mock.patch.object(accounts, "_scrypt", wraps=accounts._scrypt) as work:
            for name in (ADA[0], "Nobody At All"):
                self.assertIsNone(accounts.right_password(conn, name, "not the password"))
            first, second = (c.args[2:] for c in work.call_args_list)
            self.assertEqual(first, second, "as much work for a name that does not exist")

    def test_a_name_is_slowed_down_but_its_owner_gets_in(self):
        """Whoever guesses comes from many addresses. An unknown name is slowed down as well, or
        the difference would tell which names there are."""
        self.editor("Olga Owner", "eleven brass kettles")
        at_home = self.sign_in("Olga Owner", "eleven brass kettles")
        for name in ("Olga Owner", "Nobody There"):
            with ThreadPoolExecutor(4) as pool:
                tries = list(pool.map(lambda _: self.try_password(name, "guessing again"),
                                      range(MAX_ACCOUNT_FAILURES + 4)))
            self.assertEqual(sorted(a.status for a in tries), [401] * MAX_ACCOUNT_FAILURES + [429] * 4)
            slowed = self.try_password(name, "eleven brass kettles")
            self.assertEqual(slowed.status, 429)
            self.assertGreater(int(slowed.headers["Retry-After"]), 0)
        self.assertEqual(self.inside(at_home["account"]), 200, "an open session goes on")
        self.sign_in("Olga Owner", "eleven brass kettles", cookie=at_home["browser"])
        self.assertEqual(self.try_password("Nobody There", "x", cookie=at_home["browser"]).status, 429)
        self.assertEqual(self.try_password(ADA[0], "x", cookie=at_home["browser"]).status, 401,
                         "a known browser is known for its own name only")
        for _ in range(MAX_ACCOUNT_FAILURES):
            self.try_password("Olga Owner", "guessing again", cookie=at_home["browser"])
        self.assertEqual(self.try_password("Olga Owner", "guessing again", cookie=at_home["browser"]).status, 429)

    def test_an_address_is_slowed_down(self):
        address = self.elsewhere()
        for n in range(access.MAX_FAILURES):
            self.assertEqual(self.try_password(f"Guess {n}", "x", address).status, 401)
        self.assertEqual(self.try_password(*ADA, address).status, 429)
        self.assertEqual(self.accept("nothing", "A", "x", address).status, 429, "one count for everything")
        self.assertEqual(self.try_password(*ADA).status, 200)

    def test_signing_in_often_is_not_an_attack(self):
        address = self.elsewhere()
        for _ in range(access.MAX_FAILURES + 1):
            self.assertEqual(self.try_password(*ADA, address).status, 200)

    def test_nobody_waits_longer_than_the_window(self):
        limit = access.AttemptLimit(3)
        with mock.patch.object(access.time, "monotonic") as clock:
            clock.return_value = 1000.0
            self.assertEqual([limit.begin("x") for _ in range(3)], [0, 0, 0])
            for later in range(0, access.FAILURE_WINDOW_SECONDS, 10):
                clock.return_value = 1000.0 + later
                self.assertGreater(limit.begin("x"), 0)
            clock.return_value = 1001.0 + access.FAILURE_WINDOW_SECONDS
            self.assertEqual(limit.begin("x"), 0)

    def test_a_changed_password_ends_the_other_sessions(self):
        self.editor("Pia Changes", "twelve wooden spoons")
        here, there = (self.sign_in("Pia Changes", "twelve wooden spoons") for _ in range(2))

        def change(current, new):
            return self.hub("/api/session/password", {"current": current, "new": new}, "PUT", cookie=here["account"])
        self.assertEqual(change("not the password", "thirteen paper boats").status, 422)
        self.assertEqual(change("twelve wooden spoons", "short").status, 422)
        self.assertEqual(self.inside(there["account"]), 200)
        answer = change("twelve wooden spoons", "thirteen paper boats")
        self.assertEqual(answer.status, 204, answer.text)
        self.assertEqual((self.inside(here["account"]), self.inside(there["account"])), (200, 401))
        self.assertEqual(self.try_password("Pia Changes", "twelve wooden spoons").status, 401)
        self.sign_in("Pia Changes", "thirteen paper boats")
        self.assertEqual(self.db("SELECT COUNT(*) FROM known_browsers k JOIN accounts a ON a.id = k.account_id"
                                 " WHERE a.name = 'Pia Changes'"), [(2,)], "the old browsers are strangers again")

    def test_an_open_browser_cannot_guess_the_present_password(self):
        _, cookie = self.editor("Greta Guesses", "fourteen tin soldiers")
        body = {"current": "guessing again", "new": "fifteen glass marbles"}
        for _ in range(MAX_ACCOUNT_FAILURES):
            self.assertEqual(self.hub("/api/session/password", body, "PUT", cookie=cookie).status, 422)
        body["current"] = "fourteen tin soldiers"
        slowed = self.hub("/api/session/password", body, "PUT", cookie=cookie)
        self.assertEqual(slowed.status, 429)
        self.assertGreater(int(slowed.headers["Retry-After"]), 0, "the page says how long to wait")
        self.assertEqual(self.inside(cookie), 200)
        self.sign_in("Greta Guesses", "fourteen tin soldiers")

    def test_the_page_can_tell_a_wrong_present_password_from_a_poor_new_one(self):
        _, cookie = self.editor("Tilda Tells", "fourteen tin soldiers")

        def refused(current, new):
            answer = self.hub("/api/session/password", {"current": current, "new": new}, "PUT", cookie=cookie)
            self.assertEqual(answer.status, 422, answer.text)
            return answer.json()["detail"]
        wrong = refused("guessing again", "fifteen glass marbles")
        api = (ROOT / "frontend/src/hub/api.ts").read_text(encoding="utf-8")
        self.assertIn(f"PASSWORD_WRONG = '{wrong}'", api)
        self.assertEqual(refused("guessing again", "tilda tells"), wrong, "the present one is judged first")
        self.assertNotEqual(refused("fourteen tin soldiers", "tilda tells"), wrong)

    def test_another_name_takes_the_password_and_ends_the_other_sessions(self):
        account_id, _ = self.editor("Nora Before", "twelve wooden spoons")
        self.editor("Nils Neighbour", "twelve wooden forks")
        here, there = (self.sign_in("Nora Before", "twelve wooden spoons") for _ in range(2))
        app_key = self.hub("/api/key", {}, cookie=here["account"]).json()["key"]

        def change(name, password="twelve wooden spoons"):
            return self.hub("/api/session/name", {"name": name, "password": password}, "PUT", cookie=here["account"]).status
        self.assertEqual((change("Nora After", "not the password"), change("Nora After", "")), (422, 422))
        self.assertEqual(change("Twelve Wooden Spoons"), 422, "the password must not be the name")
        self.assertEqual((change("nils  NEIGHBOUR"), change("ada admin")), (409, 409))
        self.assertEqual(self.inside(there["account"]), 200)
        self.assertEqual(change("Nora After"), 204)
        self.assertEqual((self.inside(here["account"]), self.inside(there["account"])), (200, 401))
        self.assertEqual(self.hub("/api/session", cookie=here["account"]).json()["name"], "Nora After")
        self.assertEqual(self.try_password("Nora Before", "twelve wooden spoons").status, 401)
        self.sign_in("Nora After", "twelve wooden spoons")
        self.assertNotIn(self.hub("/api/app/branch", key=app_key).status, (401, 403), "the desktop app stays connected")
        self.assertEqual(self.accept(self.invite("X"), "Nora Before", "twenty silver coins").status, 409, "it stays hers")
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}", method="DELETE").status, 204)
        self.assertEqual(self.accept(self.invite("X"), "Nora Before", "twenty silver coins").status, 201)

    def test_an_open_browser_cannot_guess_the_password_with_a_name(self):
        _, cookie = self.editor("Gerd Guesses", "fourteen tin soldiers")
        body = {"name": "Gerd Else", "password": "guessing again"}
        for _ in range(MAX_ACCOUNT_FAILURES):
            self.assertEqual(self.hub("/api/session/name", body, "PUT", cookie=cookie).status, 422)
        body["password"] = "fourteen tin soldiers"
        self.assertEqual(self.hub("/api/session/name", body, "PUT", cookie=cookie).status, 429)

    def test_a_password_reset_wins_over_what_is_going_on(self):
        """Somebody signed in with the old password, or was changing it, while it was reset."""
        self.editor("Rita Reset", "sixteen velvet chairs")
        with contextlib.closing(database.connect(self.data)) as conn:
            before = accounts.by_name(conn, "Rita Reset")
            done = command(self.data, "password", "rita reset", password="seventeen iron gates")
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIsNone(accounts.open_session(conn, before, None))
            self.assertFalse(accounts.set_password(conn, before, "eighteen lost buttons"))
            self.assertFalse(accounts.rename(conn, before, "Rita Another", None))
        self.sign_in("Rita Reset", "seventeen iron gates")

    def test_an_expired_session_is_over(self):
        _, cookie = self.editor("Xenia Expires", "nineteen blue ribbons")
        self.db("UPDATE account_sessions SET expires_at = ? WHERE token_hash = ?", access.now() - 1,
                access.hash_token(cookie.split("=", 1)[1]))
        self.assertEqual(self.inside(cookie), 401)

    def test_a_session_value_does_not_work_as_another_kind(self):
        value = self.ada.split("=", 1)[1]
        for path, kind in (("/api/member/branches", "member"), ("/api/event", "event")):
            self.assertEqual(self.hub(path, cookie=f"__Host-hub_{kind}={value}").status, 401)
        for other in (self.enter(self.member()), self.enter(self.event()), self.sign_in(*ADA)["browser"]):
            self.assertEqual(self.inside("__Host-hub_account=" + other.split("=", 1)[1]), 401)

    def test_other_sites_cannot_ask_for_anything(self):
        """Every route that changes something and works with a cookie or without a credential."""
        with_key = {roles.PUBLISHER, roles.APP, roles.CODE}
        tried = 0
        for (method, path), may in roles.TABLE.items():
            if method == "GET" or may & with_key:
                continue
            tried += 1
            for how in ({"origin": "https://elsewhere.example"}, {"origin": None},
                        {"origin": "null", "Sec_Fetch_Site": "cross-site"}):
                answer = self.hub(re.sub(r"{[^}]+}", "1", path), {"name": ADA[0], "password": ADA[1]}, method,
                                  cookie=self.ada, **how)
                self.assertEqual((answer.status, answer.text), (403, '{"detail":"Request from another site"}'), path)
        self.assertGreater(tried, 10)
        self.assertEqual(self.inside(self.ada), 200)


class Passwords(unittest.TestCase):
    def test_what_is_refused(self):
        for bad in ("", "seven77", "passwort", "jelszo-123", "password1234", "Password 1234", "JELSZÓ-jelszó", "qwertyuiop12",
                    "aaaaaaaaaaaaaaaa", "abababababab", "Otto Example", "x" * 201):
            with self.assertRaises(accounts.BadPassword, msg=bad) as why:
                accounts.check_new_password(bad, "Otto  Example")
            if len(bad) > 5:
                self.assertNotIn(bad, str(why.exception))
        for good in ("seven green bottles", "árvíztűrő tükörfúró", "k9!vR2#mQ7zx"):
            accounts.check_new_password(good, "Otto Example")

    def test_every_common_one_can_be_reached(self):
        """An entry that is too short, or is not written the way it is compared, does nothing."""
        for entry in accounts.COMMON:
            self.assertGreaterEqual(len(entry), accounts.MIN_PASSWORD, entry)
            self.assertEqual(accounts._plain(entry), entry)

    def test_the_same_password_is_stored_differently(self):
        first, second = (accounts.hash_password("seven green bottles") for _ in range(2))
        self.assertNotEqual(first.split("$")[4:], second.split("$")[4:])
        self.assertTrue(accounts.password_fits("seven green bottles", first))
        self.assertFalse(accounts.password_fits("seven green bottle", first))
        self.assertTrue(accounts.password_fits("cafe\u0301 au lait at noon", accounts.hash_password("caf\u00e9 au lait at noon")))


class Invitations(WithAccounts, HubCase):
    def test_it_works_once(self):
        invitation = self.invite("Ivo")
        self.assertIn(invitation["id"], [i["id"] for i in self.listed()["invitations"]])
        self.assertEqual(self.accept(invitation, "Ivo First", "twenty silver coins").status, 201)
        self.assertNotIn(invitation["id"], [i["id"] for i in self.listed()["invitations"]])
        again = self.accept(invitation, "Ivo Second", "twenty silver coins")
        never = self.accept("nothing", "Ivo Second", "twenty silver coins")
        self.assertEqual((again.status, again.text, cookies(again)), (404, never.text, {}))
        self.assertEqual(self.try_password("Ivo Second", "twenty silver coins").status, 401)

    def test_two_at_the_same_moment(self):
        invitation = self.invite("Twice")
        with ThreadPoolExecutor(2) as pool:
            answers = list(pool.map(lambda n: self.accept(invitation, f"Twice {n}", "one candle burning"), range(2)))
        self.assertEqual(sorted(a.status for a in answers), [201, 404])
        self.assertEqual(self.db("SELECT COUNT(*) FROM accounts WHERE name LIKE 'Twice%'"), [(1,)])

    def test_an_expired_or_withdrawn_one_is_refused(self):
        expired, withdrawn = self.invite("Late"), self.invite("Withdrawn")
        self.assertEqual(self.db("SELECT expires_at - created_at FROM invitations WHERE id = ?", expired["id"]),
                         [(14 * 24 * 3600,)])
        self.db("UPDATE invitations SET expires_at = ? WHERE id = ?", access.now() - 1, expired["id"])
        self.assertEqual(self.as_ada(f"/api/admin/members/{withdrawn['id']}", method="DELETE").status, 204)
        self.assertEqual([i for i in self.listed()["invitations"] if i["name"] in ("Late", "Withdrawn")], [])
        for invitation in (expired, withdrawn):
            self.assertEqual(self.accept(invitation, "Too Late", "two stone bridges").status, 404)

    def test_a_bad_password_or_a_taken_name_does_not_use_it_up(self):
        invitation = self.invite("Nora")
        self.assertEqual(self.accept(invitation, "Nora", "short").status, 422)
        self.assertEqual(self.accept(invitation, "ada  admin", "three copper pots").status, 409)
        self.assertEqual(self.accept(invitation, "  ", "three copper pots").status, 422)
        self.assertEqual(self.accept(invitation, "Nora", "three copper pots").status, 201)

    def test_asking_for_names_with_an_invitation_is_slowed_down(self):
        invitation, address = self.invite("Curious"), self.elsewhere()
        with ThreadPoolExecutor(2) as pool:
            tries = list(pool.map(lambda _: self.accept(invitation, ADA[0], "four paper lamps", address).status,
                                  range(access.MAX_FAILURES)))
        self.assertEqual(set(tries), {409})
        self.assertEqual(self.accept(invitation, "Curious", "four paper lamps", address).status, 429)

    def test_a_request_cannot_choose_its_role(self):
        invitation = self.invite("Sly")
        body = {"token": invitation["path"].removeprefix("/join#"), "name": "Sly", "password": "five loud geese",
                "role": "administrator", "id": self.id_of(ADA[0])}
        self.assertEqual(self.hub("/api/invitations/accept", body, address=self.elsewhere()).json()["role"], "editor")
        for role in ("administrator", "guest", ""):
            self.assertEqual(self.as_ada("/api/admin/invitations", {"name": "X", "role": role}).status, 422)

    def test_no_secret_in_the_database_the_log_or_an_answer(self):
        invitation = self.invite("Quiet")
        token, password = invitation["path"].removeprefix("/join#"), "six sleeping foxes"
        entered = cookies(self.accept(invitation, "Quiet", password))
        signed = self.sign_in("Quiet", password)
        half = self.hub("/api/session", {"password": password}, address=self.elsewhere())
        self.assertEqual(half.status, 422)
        long = self.hub("/api/session", {"name": "Quiet", "password": password * 100}, address=self.elsewhere())
        self.assertEqual(long.status, 422)
        seen = half.text + long.text + json.dumps(self.listed())
        secrets = [token, password, ADA[1], *(c.split("=", 1)[1] for c in (*entered.values(), *signed.values()))]
        log = self.hub.log_path.read_text()
        self.assertIn("/api/invitations/accept", log)
        stored = b"".join(f.read_bytes() for f in self.data.rglob("*") if f.is_file())
        for secret in secrets:
            self.assertNotIn(secret, seen)
            self.assertNotIn(secret, log)
            self.assertNotIn(secret.encode(), stored)
        for word in ("hash", "scrypt"):
            self.assertNotIn(word, seen)


class Administrator(WithAccounts, HubCase):
    def test_a_removed_member_is_out_at_once(self):
        account_id, cookie = self.editor("Remo Removed", "seven old clocks")
        self.assertEqual(self.inside(cookie), 200)
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}", method="DELETE").status, 204)
        self.assertEqual(self.inside(cookie), 401)
        refused = self.try_password("Remo Removed", "seven old clocks")
        self.assertEqual((refused.status, refused.text), (401, WRONG))
        self.assertEqual(self.db("SELECT name, password_hash FROM accounts WHERE id = ?", account_id),
                         [("Remo Removed", "")], "the name stays for what they contributed")
        self.assertNotIn("Remo Removed", json.dumps(self.listed()))
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}", method="DELETE").status, 404)
        self.editor("Remo Removed", "eight new clocks")
        self.assertEqual(self.inside(cookie), 401)

    def test_a_role_counts_from_the_next_request(self):
        account_id, cookie = self.editor("Rolf Role", "nine round tables")
        for role, status in (("administrator", 200), ("editor", 403)):
            self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}/role", {"role": role}, "PUT").status, 204)
            self.assertEqual(self.hub("/api/admin/members", cookie=cookie).status, status)
            self.assertEqual(self.hub("/api/session", cookie=cookie).json()["role"], role)
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}/role", {"role": "viewer"}, "PUT").status, 422)

    def test_nobody_raises_their_own_role(self):
        account_id, cookie = self.editor("Ernst Eager", "ten narrow lanes")
        answer = self.hub(f"/api/admin/members/{account_id}/role", {"role": "administrator"}, "PUT", cookie=cookie)
        self.assertEqual(answer.status, 403)
        self.assertEqual(self.hub("/api/session", cookie=cookie).json()["role"], "editor")

    def test_ending_the_sessions(self):
        account_id, cookie = self.editor("Selma Sessions", "eleven grey geese")
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}/sessions", method="DELETE").status, 204)
        self.assertEqual(self.inside(cookie), 401)
        self.sign_in("Selma Sessions", "eleven grey geese")

    def test_an_unknown_id(self):
        for method, tail, body in (("DELETE", "", None), ("DELETE", "/sessions", None),
                                   ("PUT", "/role", {"role": "editor"}), ("PUT", "/person", {"person_id": None})):
            self.assertEqual(self.as_ada(f"/api/admin/members/nothing{tail}", body, method).status, 404, tail)

    def test_a_viewer_needs_a_tree(self):
        self.assertEqual(self.as_ada("/api/admin/invitations", {"name": "V", "role": "viewer"}).status, 409)
        self.assertEqual(self.as_ada("/api/admin/invitations", {"name": "V", "role": "editor", "person_id": 1}).status, 422)

    def test_the_commands_on_the_server(self):
        self.assertIn(ADA[0], command(self.data, "accounts").stdout)
        for args, password, why in ((("administrator", "Bad"), "short", "at least 8"),
                                    (("administrator", " ada admin "), "twelve long roads", "already"),
                                    (("administrator", " "), "twelve long roads", "empty"),
                                    (("password", "Nobody"), "twelve long roads", "No account"),
                                    (("password", ADA[0]), "password1234", "too easy")):
            done = command(self.data, *args, password=password)
            self.assertEqual(done.returncode, 1, args)
            self.assertIn(why, done.stderr)
        self.assertEqual(self.inside(self.ada), 200)


class LastAdministrator(WithAccounts, HubCase):
    def test_the_last_one_stays(self):
        ada = self.id_of(ADA[0])

        def demote(who, by):
            return self.hub(f"/api/admin/members/{who}/role", {"role": "editor"}, "PUT", cookie=by).status
        self.editor("Not Enough", "thirteen warm loaves")
        self.assertEqual(demote(ada, self.ada), 409)
        self.assertEqual(self.as_ada(f"/api/admin/members/{ada}", method="DELETE").status, 409)
        self.assertEqual(self.as_ada("/api/admin/members").status, 200)

        second, cookie = self.editor("Second Admin", "fourteen cold rivers")
        self.as_ada(f"/api/admin/members/{second}/role", {"role": "administrator"}, "PUT")
        with ThreadPoolExecutor(2) as pool:     # each takes the role from the other
            answers = list(pool.map(lambda pair: demote(*pair), ((ada, cookie), (second, self.ada))))
        self.assertIn(204, answers)
        self.assertEqual(self.db("SELECT COUNT(*) FROM accounts WHERE role = 'administrator'"), [(1,)])


class Migration(unittest.TestCase):
    def test_a_hub_from_before_accounts_keeps_its_links(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            with mock.patch.object(database, "MIGRATIONS", database.MIGRATIONS[:4]):
                database.migrate(data)
            with contextlib.closing(sqlite3.connect(data / database.DB_NAME)) as conn:
                conn.execute("INSERT INTO branches (id, title, created_at) VALUES ('b', 'Oak', 1)")
                conn.execute("INSERT INTO members (id, branch_id, name, token_hash, created_at) VALUES ('m', 'b', 'Vera', 'h', 1)")
                conn.commit()
            for _ in range(2):
                database.migrate(data)
            with contextlib.closing(database.connect(data)) as conn:
                self.assertEqual(tuple(conn.execute("SELECT name, person FROM members").fetchone()), ("Vera", None))
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM accounts").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
