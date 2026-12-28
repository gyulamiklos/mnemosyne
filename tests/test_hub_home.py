"""The first page of the hub, its search, and what somebody without a session can have: the page
itself and the name on an invitation."""

import json
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from sample_family import MARKER
from test_hub import HubCase
from test_hub_accounts import EDDA, WithAccounts
from test_hub_drafts import EMIL, FAIR, HILDA, LEO, UNKNOWN, DraftCase
from test_hub_live import CLARA, LETTER, OTTO, keys_of
from test_hub_review import ReviewCase
from hub import access, app, home

FIELDS = {"id", "name", "title", "last_name", "first_name", "middle_name", "nickname", "birth_year", "birth_date",
          "birth_place", "death_year", "death_date", "face", "family", "spouses", "parents", "children", "siblings",
          "is_placeholder"}


class Counting(unittest.TestCase):
    def test_the_next_time_a_day_comes(self):
        today = date(2026, 12, 24)
        for day, expected in (("1990-12-24", (36, 0)), ("1990-12-23", (37, 364)), ("1997-01-02", (30, 9)),
                              ("1996-02-29", (31, 67)), ("1990", None), ("1990-12", None), ("1990-13-40", None),
                              ("", None), (None, None)):
            self.assertEqual(home.next_time(day, today), expected, day)
        self.assertEqual(home.next_time("1996-02-29", date(2028, 2, 1)), (32, 28))

    def test_what_was_taken_back_is_no_news(self):
        def of(*rows):
            return [e["id"] for e in home.still_true([dict(zip(("id", "what", "back_to"), r)) for r in rows])]
        a, b, c = (("a", "proposal", None), ("b", "contributions", None), ("c", "proposal", None))
        self.assertEqual(of(a, b, c), ["c", "b", "a"])
        self.assertEqual(of(a, b, ("x", "back", "b")), ["a"])
        self.assertEqual(of(a, b, ("x", "back", "b"), c), ["c", "a"])
        self.assertEqual(of(a, b, ("x", "back", "a"), ("y", "back", "x")), ["b", "a"], "the way back was taken back")


class FirstPage(ReviewCase):
    def home(self, cookie=None, today="2026-06-10") -> dict:
        return self.ok(f"/api/home?today={today}", cookie=cookie)

    def test_everybody_sees_the_same_live_tree_and_nothing_held_back(self):
        pages = [self.home(cookie) for cookie in (self.ada, self.edda, self.cookie)]
        self.assertEqual(pages[0], pages[1])
        self.assertEqual(pages[0], pages[2])
        page = pages[0]
        self.assertEqual(page["tree"], page["live"])
        self.assertEqual(page["title"], "Oak family")
        self.assertIsNone(page["me"])
        self.assertEqual(page["lead"]["event"]["title"], "Village fair")
        status, headers, _ = self.ask(f"/api/images/{page['lead']['photo']['id']}/file")
        self.assertEqual((status, headers.get_content_maintype()), (200, "image"))
        for text in (json.dumps(page), json.dumps(self.ok("/api/search?q=a"))):
            self.assertNotIn(MARKER, text)
            self.assertNotIn(str(self.data), text)

    def test_who_i_am(self):
        self.addCleanup(self.is_somebody, None)
        self.is_somebody(CLARA)
        me = self.home(self.ada)["me"]
        self.assertEqual((me["id"], me["first_name"], me["birth_year"]), (CLARA, "Clara", 1910))
        self.assertEqual([p.get("first_name") for p in me["family"]["parents"]], [None, "Rosa"], "one is held back")
        self.assertLessEqual(keys_of(me), FIELDS)
        self.assertIsNone(self.home(self.cookie)["me"], "only the administrator is Clara")

    def test_the_administrator_sees_who_the_members_are(self):
        self.addCleanup(self.is_somebody, None)
        self.is_somebody(CLARA)
        listed = self.ada_does("/api/admin/members")
        self.assertEqual([(p["id"], p["first_name"]) for p in listed["people"]], [(CLARA, "Clara")])
        self.assertEqual(listed["tree"], self.live_id())
        self.assertNotIn(MARKER, json.dumps(listed))

    def is_somebody(self, number):
        self.db("UPDATE accounts SET person = ? WHERE name_key = 'ada admin'", number and self.stable("persons", number))

    def test_birthdays_and_anniversaries(self):
        def born(number, day):
            self.ada_does(f"/api/persons/{number}", "PATCH", {"birth_date": day})
        for number, day, before in ((LEO, "1970-06-15", "1970"), (CLARA, "1910-06-12", "1910"), (OTTO, "1850-06-11", "1850")):
            self.addCleanup(born, number, before)
            born(number, day)
        self.ada_does(f"/api/events/{FAIR}", "PATCH", {"date": "1890-06-20"})
        self.addCleanup(self.ada_does, f"/api/events/{FAIR}", "PATCH", {"date": "1890"})
        days = self.home()["days"]
        self.assertEqual([(d["kind"], d["years"], d["in_days"]) for d in days], [("birthday", 56, 5), ("anniversary", 136, 10)],
                         "the dead have no birthday here")
        self.assertEqual((days[0]["person"]["id"], days[1]["event"]["id"]), (LEO, FAIR))
        self.assertIsNotNone(days[1]["photo"])
        self.assertEqual(self.home(today="2026-06-15")["days"][0]["in_days"], 0, "today is the reader's")
        self.assertEqual(self.home(today="2026-08-01")["days"], [])
        self.assertEqual(self.call("/api/home?today=soon")[0], 422)

    def test_an_event_still_to_come(self):
        fair = lambda day: self.ada_does(f"/api/events/{FAIR}", "PATCH", {"date": day})
        self.addCleanup(fair, "1890")
        for day, told in (("2026-06-17", [("event", 0, 7)]), ("2026-06-10", [("event", 0, 0)]), ("2026-06-09", []), ("2027-06-17", []), ("2026-09-17", [])):
            fair(day)
            self.assertEqual([(d["kind"], d["years"], d["in_days"]) for d in self.home()["days"]], told, day)

    def test_only_an_administrator_hears_that_a_restart_is_due(self):
        """Asked without the running hub, which would look for the mark of this computer."""
        def told(role: str) -> bool:
            with mock.patch.object(app, "identity", return_value=("Somebody", role, None)), \
                    mock.patch.object(home, "page", return_value={}):
                return app.show_home(None, None, None).get("restart_due", False)

        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.object(app, "RESTART_DUE", Path(folder) / "reboot-required"):
            self.assertFalse(told("administrator"))
            app.RESTART_DUE.touch()
            self.assertEqual([told(r) for r in ("administrator", "editor", "viewer", "newcomer")], [True, False, False, False])

    def test_an_administrator_hears_when_the_packages_are_old(self):
        def told(role: str = "administrator") -> bool:
            with mock.patch.object(app, "identity", return_value=("Somebody", role, None)), \
                    mock.patch.object(home, "page", return_value={}):
                return app.show_home(None, None, None).get("packages_old", False)

        with tempfile.TemporaryDirectory() as folder, mock.patch.object(app, "PACKAGES", Path(folder) / "lock"):
            self.assertFalse(told(), "at home there is no such file")
            for days, old in ((0, False), (60, False), (61, True)):
                app.PACKAGES.write_text(f"# Renewed {date.today() - timedelta(days=days)}\nsegno==1.0\n")
                self.assertEqual(told(), old, days)
            self.assertEqual([told(r) for r in ("editor", "viewer", "newcomer")], [False] * 3)
            app.PACKAGES.write_text("segno==1.0\n")
            self.assertFalse(told())

    def test_news_are_what_went_live_and_disappear_when_it_goes_back(self):
        self.ok(f"/api/persons/{CLARA}", "PATCH", {"occupation": "beekeeper"})
        self.ok("/api/persons", "POST", {"first_name": "Nelly", "last_name": "Newborn", "name": "Newborn Nelly"})
        self.assertEqual(self.home(self.edda)["news"], [], "a draft is no news, not even to its editor")
        proposal = self.submit()
        self.assertEqual(self.home(self.ada)["news"], [], "nor is a proposal")
        self.assertEqual(self.decide(proposal, rest="accept")[0], 200)
        for cookie in (self.ada, self.edda, self.cookie):
            news = self.home(cookie)["news"]
            self.assertEqual({(n["kind"], n["about"]["first_name"]) for n in news}, {("person", "Clara"), ("new_person", "Nelly")})
            self.assertEqual([n["by"] for n in news], [[{"name": "Edda Editor", "face": None}]] * 2)
            for line in news:
                self.assertEqual(self.person(line["about"]["id"], cookie)["first_name"], line["about"]["first_name"])
        self.assertEqual(self.back(self.entries()[0]["id"])[0], 200)
        self.assertEqual(self.home(self.ada)["news"], [])

    def test_news_know_who_it_was_also_under_a_new_name(self):
        self.db("UPDATE accounts SET person = ? WHERE name_key = 'edda editor'", self.stable("persons", CLARA))
        self.work(OTTO, "innkeeper")
        self.assertEqual(self.decide(self.submit(), rest="accept")[0], 200)
        before = self.home(self.ada)["news"][0]["by"]
        self.assertEqual(before[0]["name"], "Edda Editor")
        self.assertIsNotNone(before[0]["face"])
        self.assertEqual(self.hub("/api/session/name", {"name": "Edda Else", "password": EDDA[1]}, "PUT", cookie=self.edda).status, 204)
        self.assertEqual(self.home(self.ada)["news"][0]["by"], before)
        self.assertEqual(self.entries()[0]["proposed_by"], ["Edda Editor"])

    def test_news_a_draft_does_not_have_yet(self):
        """Edda's draft was begun before Nelly came, so there her number opens nobody."""
        self.work(OTTO, "innkeeper")
        self.ok("/api/persons", "POST", {"first_name": "Nelly", "last_name": "Newborn", "name": "Newborn Nelly"}, self.emma)
        self.assertEqual(self.decide(self.submit(self.emma), rest="accept")[0], 200)
        page = self.home(self.edda)
        self.assertNotEqual(page["tree"], page["live"])
        self.assertEqual([(n["kind"], n["about"]["id"]) for n in page["news"]], [("new_person", None)])
        self.assertIsNotNone(self.home(self.cookie)["news"][0]["about"]["id"])

    def test_without_a_tree_of_theirs_there_is_nothing(self):
        stranger = self.enter(self.member(key=self.other_key))
        for path in ("/api/home", "/api/search?q=clara"):
            self.assertEqual(self.call(path, cookie=stranger)[0], 404, path)
            self.assertEqual(self.call(path, cookie=self.enter(self.event()))[0], 401, path)


class Search(DraftCase):
    def found(self, words, cookie=None) -> dict:
        return self.ok(f"/api/search?q={words}", cookie=cookie or self.cookie)

    def people(self, words, cookie=None) -> list[int]:
        return [p["id"] for p in self.found(words, cookie)["people"]["items"]]

    def test_people_events_and_documents(self):
        self.assertEqual(self.people("cl%C3%A1RA%20sample"), [CLARA], "accents and case do not matter")
        self.assertEqual(self.people("clara%201910"), [CLARA])
        self.assertEqual(self.people("clara%20nobody"), [], "every word has to be there")
        self.assertEqual([e["id"] for e in self.found("fair")["events"]["items"]], [FAIR])
        letter = self.found("letter")["documents"]["items"]
        self.assertEqual([(d["id"], d["people"][0]["first_name"]) for d in letter], [(LETTER, "Clara")])
        clara = self.found("clara")["people"]["items"][0]
        self.assertLessEqual(keys_of(clara), FIELDS)
        self.assertEqual(clara["death_year"], 1990)

    def test_a_long_list_is_cut_and_says_how_long_it_is(self):
        people = self.found("sample")["people"]
        self.assertEqual(len(people["items"]), min(people["total"], home.MOST_FOUND))
        self.assertGreater(people["total"], 4)

    def test_nothing_asked_and_nobody_held_back(self):
        nothing = {"total": 0, "items": []}
        for words in ("", "%20", MARKER, "%25", "_"):
            answer = self.found(words)
            self.assertEqual([answer[k] for k in ("people", "events", "documents")], [nothing] * 3, words)
        self.assertEqual(self.call("/api/search?q=" + "a" * 201)[0], 422)
        self.assertNotIn(UNKNOWN, self.people("a"))

    def test_an_editor_finds_their_own_draft(self):
        self.work(HILDA, "lighthouse keeper")
        self.assertEqual(self.people("lighthouse", self.edda), [HILDA])
        for cookie in (self.cookie, self.emma, self.ada):
            self.assertEqual(self.people("lighthouse", cookie), [])


class AtTheDoor(WithAccounts, HubCase):
    def look(self, token, address=None):
        return self.hub("/api/invitations/look", {"token": token}, address=address or self.elsewhere())

    def test_the_page_opens_for_anybody_and_holds_nothing(self):
        for path in ("/", "/join"):
            for cookie in (None, self.ada, self.enter(self.member()), self.enter(self.event())):
                answer = self.hub(path, cookie=cookie)
                self.assertEqual((answer.status, answer.text), (200, "<p>built page</p>"), path)
                self.assertEqual(answer.headers["Cache-Control"], "no-store")

    def test_an_invitation_says_who_and_stays_unused(self):
        invitation = self.invite("Iris")
        token = invitation["path"].removeprefix("/join#")
        for _ in range(2):
            answer = self.look(token)
            self.assertEqual((answer.status, answer.json()), (200, {"name": "Iris", "invited_by": "Ada Admin"}))
        self.assertEqual(self.accept(invitation, "Iris", "twelve paper boats").status, 201)
        used, never = self.look(token), self.look("nothing")
        self.assertEqual((used.status, used.text), (404, never.text))
        late = self.invite("Lena")
        self.db("UPDATE invitations SET expires_at = ? WHERE id = ?", access.now() - 1, late["id"])
        self.assertEqual(self.look(late["path"].removeprefix("/join#")).status, 404)

    def test_without_a_tree_nothing_waits_to_be_settled(self):
        """Every page asks this, so on a new hub it is an answer and no error."""
        answer = self.hub("/api/upload", cookie=self.ada)
        self.assertEqual((answer.status, answer.json()), (200, None))
        self.assertEqual(self.hub("/api/upload", cookie=self.enter(self.member())).status, 403)

    def test_guessing_an_invitation_is_slowed_down(self):
        address = self.elsewhere()
        tries = [self.look(f"guess {n}", address).status for n in range(access.MAX_FAILURES + 1)]
        self.assertEqual(tries, [404] * access.MAX_FAILURES + [429])

    def test_signing_out_ends_the_link_of_this_browser_too(self):
        link = self.member()
        own, elsewhere = self.enter(link), self.enter(link)
        both = f"{self.sign_in('Ada Admin', 'seven green bottles')['account']}; {own}"
        self.assertEqual(self.hub("/api/session", cookie=both).json()["role"], "administrator")
        gone = self.hub("/api/session", method="DELETE", cookie=both)
        self.assertEqual((gone.status, len(gone.headers.get_all("Set-Cookie"))), (204, 2))
        self.assertEqual([self.inside(c) for c in (both, own, elsewhere)], [401, 401, 200])
        self.assertEqual(self.inside(self.enter(link)), 200, "the link itself goes on")

    def test_the_members_page_names_nobody_without_a_tree(self):
        self.assertEqual((self.listed()["tree"], self.listed()["people"]), (None, []))

    def test_an_invitation_comes_with_its_whole_address_and_a_code(self):
        invitation = self.invite("Quentin")
        self.assertEqual(invitation["link"], self.hub_origin() + invitation["path"])
        self.assertTrue(invitation["qr"].startswith("<svg"))
        self.assertNotIn("script", invitation["qr"])

    def hub_origin(self) -> str:
        return self.hub.origin


if __name__ == "__main__":
    unittest.main()
