"""Drafts on the hub: who sees which change, what is frozen, what survives an interruption, and
that every write there is shows up in the comparison."""

import contextlib
import hashlib
import http.client
import io
import json
import re
import sqlite3
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

from PIL import Image as Pil

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import MARKER
from test_hub import ROOT
from test_hub_accounts import WithAccounts
from test_hub_live import CLARA, LETTER, OTTO, LiveCase, keys_of
from hub import allowlist, backup, live, roles, submissions

HILDA, UNKNOWN, ROSA, EMIL, FRIDA, JONAS, KARLA, LEO = 2, 3, 5, 6, 9, 13, 14, 15
CONTRACT, FAIR, REGISTER, CLARAS_PHOTO, LARGE, UNNAMED, UNUSED = 4, 1, 1, 6, 20, 31, 2
COMMENT = b"HELDBACK comment"


def picture(seed=1, form="JPEG", size=(120, 80), **more) -> bytes:
    exif = Pil.Exif()
    exif[0x010F] = "HELDBACK camera"
    exif.get_ifd(0x8825)[1] = "N"
    exif.get_ifd(0x8769)[0x9003] = "1999:08:07 06:05:04"
    out = io.BytesIO()
    if form == "JPEG":
        more["comment"] = COMMENT
    Pil.new("RGB", size, (seed * 40 % 256, 90, 120)).save(out, form, exif=exif, **more)
    return out.getvalue()


def of_size(length: int) -> bytes:
    return b"%PDF-" + b"x" * (length - 5)


class DraftCase(WithAccounts, LiveCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        case = cls("elsewhere")
        _, cls.edda = case.editor()
        _, cls.emma = case.editor("Emma Second", "eleven loud kettles")

    def setUp(self):
        self.addCleanup(self.clean)

    def clean(self):
        self.db("UPDATE drafts SET state = 'draft'")
        for cookie in (self.edda, self.emma):
            self.call("/api/draft", "DELETE", cookie=cookie)

    def call(self, path, method="GET", body=None, cookie=None, raw=None, about=None, project="shown"):
        """(status, answer). A change names the tree that is shown, as the page does."""
        cookie = cookie or self.edda
        if project == "shown" and method != "GET" and not path.startswith("/api/draft"):
            project = self.tree(cookie)["id"]
        if project not in (None, "shown"):
            path += f"{'&' if '?' in path else '?'}project={project}"
        headers = {"X_Contribution": quote(json.dumps(about))} if about is not None else {}
        if raw is None and body is not None:
            raw, headers["Content_Type"] = json.dumps(body).encode(), "application/json"
        status, self.headers, answer = self.ask(path, method, raw, cookie=cookie, **headers)
        kind = self.headers["Content-Type"] or ""
        return status, json.loads(answer) if answer and kind.startswith("application/json") else answer

    def ok(self, path, method="GET", body=None, cookie=None, **more):
        status, answer = self.call(path, method, body, cookie, **more)
        self.assertIn(status, (200, 201, 204), f"{method} {path}: {answer}")
        return answer

    def tree(self, cookie=None) -> dict:
        return json.loads(self.ask("/api/member/tree", cookie=cookie or self.edda)[2])

    def person(self, number, cookie=None, project=None) -> dict | None:
        return next((p for p in self.ok("/api/persons", cookie=cookie, project=project) if p["id"] == number), None)

    def work(self, number, what, cookie=None):
        return self.ok(f"/api/persons/{number}", "PATCH", {"occupation": what}, cookie)

    def changes(self, cookie=None) -> list[dict]:
        return self.ok("/api/draft/changes", cookie=cookie)

    def trees(self) -> set[str]:
        return {f.name for f in (self.data / "trees").iterdir()}

    def files(self) -> set[str]:
        return {f.name for f in (self.data / "files").iterdir()}

    def rows(self, tree_id, sql):
        with contextlib.closing(live.read_only(live.tree_folder(self.data, tree_id) / live.DB_NAME)) as db:
            return db.execute(sql).fetchall()


class Apart(DraftCase):
    def test_two_editors_and_live_do_not_see_each_others_changes(self):
        before = self.ok("/api/persons", cookie=self.ada)
        self.work(CLARA, "beekeeper")
        self.work(CLARA, "miller", self.emma)
        self.assertEqual(self.person(CLARA)["occupation"], "beekeeper")
        self.assertEqual(self.person(CLARA, self.emma)["occupation"], "miller")
        for cookie in (self.ada, self.cookie):
            self.assertEqual(self.ok("/api/persons", cookie=cookie), before)
        self.work(OTTO, "innkeeper", self.ada)
        self.addCleanup(self.work, OTTO, None, self.ada)
        self.assertEqual(self.person(OTTO, self.cookie)["occupation"], "innkeeper", "live at once")
        self.assertIsNone(self.person(OTTO)["occupation"], "a draft stays as it was made")
        tree = self.tree()
        self.assertEqual(self.person(CLARA, project=tree["live"])["occupation"], None, "looking at live")
        for path in ("/api/persons", f"/api/images/{LARGE}/file"):
            for cookie in (self.emma, self.ada, self.cookie):
                self.assertEqual(self.call(path, cookie=cookie, project=tree["draft"])[0], 404)
            self.assertEqual(self.call(path, project=tree["draft"])[0], 200)

    def test_the_first_change_makes_the_draft(self):
        self.assertEqual(self.ok("/api/draft")["state"], None)
        self.person(CLARA)
        self.assertEqual(self.ok("/api/draft")["state"], None, "reading makes none")
        live_id = self.tree()["id"]
        self.work(CLARA, "beekeeper")
        state = self.ok("/api/draft")
        self.assertEqual((state["state"], state["count"], state["live_moved"], state["conflicts"]), ("draft", 1, False, 0))
        self.assertEqual(self.tree()["id"], state["id"])
        self.assertNotEqual(state["id"], live_id)
        self.work(CLARA, "miller")
        self.assertEqual(self.headers["X-Tree"], state["id"])

    def test_a_refused_or_empty_first_change_makes_none(self):
        trees = self.trees()
        for path, method, body, status in (
                ("/api/persons/999", "PATCH", {"occupation": "x"}, 404), ("/api/persons/4", "PATCH", {"birth_year": "x"}, 422),
                ("/api/relations", "POST", {"type": "spouse", "person_a_id": 1, "person_b_id": 2}, 200),
                ("/api/persons/4", "PATCH", {"nickname": None}, 200)):
            self.assertEqual(self.call(path, method, body)[0], status, path)
            self.assertEqual(self.ok("/api/draft")["state"], None)
        self.assertEqual(self.trees(), trees)
        self.assertEqual(self.headers["Content-Type"], "application/json")

    def test_a_change_says_which_tree_it_is_for(self):
        """The number of somebody new in a draft is somebody else in the next one."""
        live_id = self.tree()["id"]
        self.assertEqual(self.call(f"/api/persons/{CLARA}", "PATCH", {"sex": "F"}, project=None)[0], 422)
        self.work(CLARA, "beekeeper")
        draft = self.tree()["id"]
        self.assertEqual(self.call(f"/api/persons/{CLARA}", "PATCH", {"sex": "F"}, project=live_id)[0], 409)
        self.assertEqual(self.call(f"/api/persons/{CLARA}", "PATCH", {"sex": "F"}, self.ada, project=draft)[0], 409)
        self.ok("/api/draft", "DELETE")
        self.assertEqual(self.call(f"/api/persons/{CLARA}", "PATCH", {"sex": "F"}, project=draft)[0], 409)
        self.assertEqual(self.ok("/api/draft")["state"], None)

    def test_first_changes_at_the_same_moment_make_one_draft(self):
        live_id = self.tree()["id"]

        def add(n):
            return self.ask(f"/api/persons?project={live_id}", "POST", json.dumps({"first_name": f"N{n}"}).encode(),
                            cookie=self.edda, Content_Type="application/json")[0]
        with ThreadPoolExecutor(8) as pool:
            answers = sorted(pool.map(add, range(8)))
        self.assertEqual(answers, [200] + [409] * 7)
        self.assertEqual(self.db("SELECT COUNT(*) FROM drafts"), [(1,)])
        self.assertEqual(len(self.changes()), 1)

    def test_suggestions_while_typing_are_for_whoever_can_type(self):
        self.ok(f"/api/persons/{CLARA}", "PATCH", {"birth_place": "Draftville", "occupation": "beekeeper"})
        for path, new in (("/api/places", "Draftville"), ("/api/field-values", "beekeeper")):
            mine, live_now = json.dumps(self.ok(path)), json.dumps(self.ok(path, cookie=self.ada))
            self.assertIn(new, mine)
            self.assertNotIn(new, live_now)
            self.assertNotIn(MARKER, mine + live_now)
            self.assertFalse(keys_of(json.loads(mine)) & allowlist.PATHS)
            self.assertEqual(self.call(path, cookie=self.cookie)[0], 403)

    def test_a_viewer_and_a_guest_change_nothing(self):
        live_id = self.tree()["live"]
        guest = self.enter(self.event())
        for entry in [(e.method, e.path) for e in allowlist.ENTRIES if e.writes] + [
                r for r, may in roles.OWN.items() if may == roles.EDITORS and r[0] != "GET" and r[1] != "/api/session"]:
            method, path = entry[0], re.sub(r"{\w+(:int)?}", "1", entry[1])
            self.assertEqual(self.call(path, method, {}, self.cookie, project=live_id)[0], 403, path)
            self.assertEqual(self.call(path, method, {}, guest, project=live_id)[0], 401, path)


# Every write of the allowlist: what is done before it, then the request itself. `{0}` is the id in
# the answer of the step before.
WRITES = {
    "create_person": [("/api/persons", {"first_name": "Nora", "last_name": "Sample"})],
    "update_person": [(f"/api/persons/{CLARA}", {"occupation": "beekeeper", "hidden_auto_events": ["birth"]})],
    "delete_person": [(f"/api/persons/{LEO}", None)],
    "merge_persons": [(f"/api/persons/{ROSA}/merge-into/{KARLA}", {})],
    "date_images": [("/api/images/given-date", {"image_ids": [8], "date": "1950s"})],
    "create_relation": [("/api/relations", {"type": "spouse", "person_a_id": EMIL, "person_b_id": FRIDA})],
    "update_relation": [("/api/relations/10", {"divorce_year": 1980})],
    "delete_relation": [("/api/relations/12", None)],
    "create_event": [("/api/events", {"title": "Harvest", "date": "1900-08", "person_id": CLARA})],
    "update_event": [(f"/api/events/{FAIR}", {"place": "Newtown"})],
    "delete_event": [(f"/api/events/{FAIR}", None)],
    "add_event_image": [(f"/api/events/{FAIR}/images", {"image_id": 8})],
    "remove_event_image": [("/api/event-images/1", None)],
    "add_event_person": [(f"/api/events/{FAIR}/persons", {"person_id": EMIL})],
    "patch_event_person": [("/api/event-persons/1", {"featured": True})],
    "remove_event_person": [("/api/event-persons/1", None)],
    "add_event_description_citation": [(f"/api/events/{FAIR}/description-citations", {"marker": 1, "source_id": REGISTER})],
    "delete_event_description_citation": [
        (f"/api/events/{FAIR}/description-citations", {"marker": 1, "source_id": REGISTER}),
        ("/api/event-description-citations/{0}", None)],
    "promote_event_to_source": [(f"/api/events/{FAIR}/promote-to-source", {})],
    "create_text_document": [("/api/documents/text", {"title": "Memoir", "content": "Long ago", "person_ids": [CLARA]})],
    "update_text_document_body": [(f"/api/documents/{LETTER}/text", {"content": "Dear all"})],
    "update_document": [(f"/api/documents/{CONTRACT}", {"title": "Deed", "date": "1899-01"})],
    "delete_document": [(f"/api/documents/{CONTRACT}", None)],
    "bulk_delete_documents": [("/api/documents/bulk-delete", {"document_ids": [CONTRACT, 5]})],
    "delete_document_primary_file": [("page", CONTRACT), (f"/api/documents/{CONTRACT}/file", None)],
    "delete_document_file": [(f"/api/documents/{LETTER}/files/1", None)],
    "link_person_to_document": [(f"/api/documents/{CONTRACT}/persons/{OTTO}", {})],
    "unlink_person_from_document": [(f"/api/documents/{CONTRACT}/persons/{CLARA}", None)],
    "attach_document_image": [(f"/api/documents/{CONTRACT}/images", {"image_id": 8, "caption": "At home"})],
    "detach_document_image": [(f"/api/documents/{CONTRACT}/images", {"image_id": 8}),
                              (f"/api/documents/{CONTRACT}/images/8", None)],
    "add_document_citation": [(f"/api/documents/{LETTER}/citations", {"marker": 1, "source_id": REGISTER})],
    "delete_document_citation": [(f"/api/documents/{LETTER}/citations", {"marker": 1, "source_id": REGISTER}),
                                 ("/api/document-citations/{0}", None)],
    "add_document_description_citation": [
        (f"/api/documents/{CONTRACT}/description-citations", {"marker": 1, "custom_label": "Told by Otto"})],
    "delete_document_description_citation": [("/api/document-description-citations/1", None)],
    "promote_document_to_source": [(f"/api/documents/{CONTRACT}/promote-to-source", {})],
    "create_doc_note": [(f"/api/documents/{CONTRACT}/notes", {"content": "Hard to read"})],
    "update_doc_note": [("/api/document-notes/1", {"content": "Read again"})],
    "delete_doc_note": [("/api/document-notes/1", None)],
    "add_doc_note_citation": [("/api/document-notes/1/citations", {"marker": 1, "source_id": REGISTER})],
    "delete_doc_note_citation": [("/api/document-notes/1/citations", {"marker": 1, "source_id": REGISTER}),
                                 ("/api/document-note-citations/{0}", None)],
    "create_document_type": [("/api/document-types", {"key": "diary", "label": "Diary"})],
    "update_document_type": [("/api/document-types/10", {"label": "Letters"})],
    "delete_document_type": [("/api/document-types/9", None)],
    "create_note": [(f"/api/persons/{OTTO}/notes", {"content": "He kept an inn"})],
    "update_note": [("/api/notes/1", {"content": "Told anew [1]"})],
    "delete_note": [("/api/notes/1", None)],
    "add_note_citation": [("/api/notes/1/citations", {"marker": 2, "source_id": REGISTER})],
    "update_note_citation": [("/api/note-citations/1", {"detail": "page 9"})],
    "delete_note_citation": [("/api/note-citations/1", None)],
    "create_source": [("/api/sources", {"title": "Census", "url": "https://example.org/census"})],
    "update_source": [(f"/api/sources/{REGISTER}", {"author": "A clerk"})],
    "delete_source": [(f"/api/sources/{UNUSED}", None)],
    "add_citation": [(f"/api/persons/{CLARA}/citations", {"source_id": REGISTER, "fact": "birth"})],
    "update_citation": [("/api/citations/1", {"detail": "page 4"})],
    "delete_citation": [("/api/citations/1", None)],
    "delete_image": [("/api/images/8", None)],
    "bulk_delete_images": [("/api/images/bulk-delete", {"image_ids": [1, 8]})],
    # The hub's own
    "PATCH /api/images/{image_id:int}": [("/api/images/8", {"date": "1901-02-03"})],
    "POST /api/images/{image_id:int}/faces": [("/api/images/8/faces", {"box": [30, 5, 50, 40], "person_id": EMIL})],
    "PUT /api/faces/{face_id:int}/person": [(f"/api/faces/{UNNAMED}/person", {"person_id": KARLA})],
    "DELETE /api/faces/{face_id:int}": [("/api/faces/8", None)],
    "POST /api/uploads/photo": [("photo", None)],
    "POST /api/uploads/document": [("document", None)],
    "POST /api/uploads/documents/{doc_id:int}/page": [("page", CONTRACT)],
}
METHODS = {e.handler: e.method for e in allowlist.ENTRIES if e.writes}
# The key of one's own app changes no tree, and what that app has sent goes through test_hub_upload.
ELSEWHERE = {"POST /api/key", "DELETE /api/key", "DELETE /api/upload", "POST /api/upload/answer", "POST /api/upload/take"}
OWN_WRITES = {f"{m} {p}" for (m, p), may in roles.OWN.items()
              if may == roles.EDITORS and m != "GET" and not p.startswith(("/api/draft", "/api/session"))} - ELSEWHERE


class Comparison(DraftCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        case = cls()
        case.assertEqual(case.ok("/api/sources", "POST", {"title": "Nobody cites it"}, case.ada)["id"], UNUSED)

    def step(self, name, path, body, before=()):
        """(status, answer)"""
        if path in ("photo", "document"):
            return self.call(f"/api/uploads/{path}", "POST", raw=picture(), about={"filename": "a.jpg"})
        if path == "page":
            return self.call(f"/api/uploads/documents/{body}/page", "POST", raw=picture(3), about={"filename": "b.jpg"})
        return self.call(path.format(*before), METHODS.get(name) or name.split()[0], body)

    def test_every_listed_write_shows_up_and_can_be_taken_over(self):
        self.assertEqual(set(WRITES), set(METHODS) | OWN_WRITES, "a write nobody has tried")
        for name, steps in WRITES.items():
            with self.subTest(name):
                numbers = []
                for path, body in steps[:-1]:       # they all add something
                    status, answer = self.step(name, path, body) if path == "page" else self.call(path, "POST", body)
                    self.assertIn(status, (200, 201), answer)
                    numbers = [answer["id"]]
                before = {c["id"] for c in self.changes()} if steps[1:] else set()
                status, answer = self.step(name, *steps[-1], numbers)
                self.assertEqual(status, 200, answer)
                after = {c["id"] for c in self.changes()}
                self.assertNotEqual(after, before, "the comparison does not see it")
                self.assertFalse(keys_of(self.changes()) & allowlist.PATHS)
                # The same changes on a fresh copy of live: nothing is refused, nothing gets lost.
                self.assertEqual(self.ok("/api/draft/update", "POST", {})["count"], len(after))
                self.assertEqual(self.ok("/api/draft")["conflicts"], 0)
                self.clean()

    def test_undoing_everything_gives_live(self):
        """One by one, in the order of the list, until nothing is left."""
        for name, steps in WRITES.items():
            if len(steps) == 1 and name not in ("delete_person", "merge_persons", "delete_source"):
                with self.subTest(name):        # some speak of what an earlier one deleted
                    self.assertIn(self.step(name, *steps[0])[0], (200, 404))
        shown = self.changes()
        self.assertGreater(len(shown), 25)
        while shown:
            undone = self.ok(f"/api/draft/changes/{shown[0]['id']}", "DELETE")
            self.assertEqual(set(undone["undone"]), {shown[0]["id"], *shown[0]["undone_with"]})
            left = self.changes()
            self.assertEqual({c["id"] for c in left}, {c["id"] for c in shown} - set(undone["undone"]))
            shown = left
        tree = self.tree()
        for table in ("persons", "relations", "documents", "document_files", "images", "events", "event_persons",
                      "person_notes", "sources", "citations", "document_types", "document_persons", "note_citations"):
            sql = f"SELECT * FROM {table} ORDER BY 1, 2"
            self.assertEqual(self.rows(tree["draft"], sql), self.rows(tree["live"], sql), table)

    def test_what_a_change_says(self):
        note = self.ok(f"/api/persons/{OTTO}/notes", "POST", {"content": f"Knew @[Clara](#pid-{CLARA})"})["id"]
        nora = self.ok("/api/persons", "POST", {"first_name": "Nora"})["id"]
        self.ok("/api/relations", "POST", {"type": "parent", "person_a_id": LEO, "person_b_id": nora})
        self.work(CLARA, "beekeeper")
        by_kind = {(c["kind"], c["action"]): c for c in self.changes()}
        work = by_kind["persons", "changed"]
        self.assertEqual((work["number"], work["field"], work["before"], work["after"]),
                         (CLARA, "occupation", None, "beekeeper"))
        said = by_kind["person_notes", "new"]
        self.assertEqual((said["number"], said["after"]["person"], said["after"]["content"]),
                         (note, OTTO, f"Knew @[Clara](#pid-{CLARA})"))
        person, relation = by_kind["persons", "new"], by_kind["relations", "new"]
        self.assertEqual((relation["after"]["person_a"], relation["after"]["person_b"]), (LEO, nora))
        self.assertEqual((person["undone_with"], relation["undone_with"]), ([relation["id"]], []))

    def test_a_list_of_occupations_is_one_change(self):
        jobs = [{"what": "miller", "place": "Exampleville", "date_from": "1920", "date_to": "1935"}, {"what": "baker", "date_from": "1936"},
                {"what": "sexton", "place": "Old Church"}]
        edited = [{**jobs[1], "place": "New Street"}, jobs[2], {"what": "beekeeper", "date_to": "1960-05"}]
        for said in (jobs, edited):
            self.ok(f"/api/persons/{CLARA}", "PATCH", {"occupations": said})
            self.assertEqual(self.person(CLARA)["occupations"], said)
        self.assertEqual([(c["number"], c["field"], c["before"], c["after"]) for c in self.changes()], [(CLARA, "occupation", None, edited)])
        self.assertEqual(self.person(CLARA, self.ada)["occupations"], [])


class Ending(DraftCase):
    def test_a_submitted_draft_takes_no_write(self):
        self.work(CLARA, "beekeeper")
        change = self.changes()[0]["id"]
        state = self.ok("/api/draft/submit", "POST", {"message": " She kept bees. "})
        self.assertEqual((state["state"], state["message"], state["count"]), ("submitted", "She kept bees.", 1))
        tree, path = self.tree()["id"], live.tree_folder(self.data, self.tree()["id"]) / live.DB_NAME
        dump = list(live.read_only(path).iterdump())
        tried = 0
        for entry in allowlist.ENTRIES:
            if entry.writes:
                steps = WRITES[entry.handler]
                where, body = steps[-1]
                status, _ = self.call(where.format(1), entry.method, body, project=tree)
                self.assertEqual(status, 409, where)
                tried += 1
        for kind in ("photo", "document", f"documents/{CONTRACT}/page"):
            self.assertEqual(self.call(f"/api/uploads/{kind}", "POST", raw=picture(), about={})[0], 409)
        for where, method, body in ((f"/api/draft/changes/{change}", "DELETE", None), ("/api/draft/update", "POST", {}),
                                    ("/api/draft/submit", "POST", {}), ("/api/draft", "DELETE", None),
                                    (f"/api/faces/{UNNAMED}/person", "PUT", {"person_id": 1}),
                                    ("/api/images/8", "PATCH", {"date": None})):
            self.assertEqual(self.call(where, method, body)[0], 409, where)
        self.assertGreater(tried, 50)
        self.assertEqual(list(live.read_only(path).iterdump()), dump)
        self.assertEqual(self.person(CLARA)["occupation"], "beekeeper", "it can still be read")
        self.assertIsNone(self.person(CLARA, self.ada)["occupation"])

    def test_submitting_while_writing(self):
        """Whatever was answered with 200 is in what was submitted, and nothing else."""
        self.work(CLARA, "beekeeper")
        tree = self.tree()["id"]

        def go(n):
            if n == 6:
                return self.ask("/api/draft/submit", "POST", b"{}", cookie=self.edda, Content_Type="application/json")[0]
            return self.ask(f"/api/persons?project={tree}", "POST", json.dumps({"first_name": f"N{n}"}).encode(),
                            cookie=self.edda, Content_Type="application/json")[0]
        with ThreadPoolExecutor(12) as pool:
            answers = list(pool.map(go, range(12)))
        self.assertEqual(answers.pop(6), 200)
        self.assertLessEqual(set(answers), {200, 409})
        self.assertEqual(len(self.changes()), 1 + answers.count(200))

    def test_a_returned_draft_goes_on(self):
        self.work(CLARA, "beekeeper")
        self.ok("/api/draft/submit", "POST", {})
        self.db("UPDATE drafts SET state = 'returned', answer = 'Since when?'")
        self.assertEqual(self.ok("/api/draft")["answer"], "Since when?")
        self.work(CLARA, "beekeeper since 1930")
        self.assertEqual(self.ok("/api/draft/submit", "POST", {})["state"], "submitted")

    def test_nothing_is_not_submitted(self):
        self.assertEqual(self.call("/api/draft/submit", "POST", {})[0], 404)
        self.work(CLARA, "beekeeper")
        self.work(CLARA, None)
        self.assertEqual(self.call("/api/draft/submit", "POST", {})[0], 409)

    def test_a_decided_draft_makes_room_for_the_next(self):
        self.work(CLARA, "beekeeper")
        self.db("UPDATE drafts SET state = 'accepted'")
        self.addCleanup(self.db, "DELETE FROM drafts")
        self.assertEqual(self.ok("/api/draft")["state"], None)
        self.work(CLARA, "miller")
        self.assertEqual(self.db("SELECT state FROM drafts ORDER BY state"), [("accepted",), ("draft",)])

    def test_thrown_away(self):
        trees, files = self.trees(), self.files()
        photo = self.ok("/api/uploads/photo", "POST", raw=picture(7), about={"filename": "x.jpg"})["id"]
        self.ok(f"/api/documents/{LETTER}/text", "PUT", {"content": "Only here"})
        self.assertEqual(len(self.files() - files), 2)
        self.assertEqual(self.call(f"/api/images/{photo}/file")[0], 200)
        self.ok("/api/draft", "DELETE")
        self.assertEqual((self.trees(), self.files()), (trees, files))
        self.assertEqual(self.ok("/api/draft")["state"], None)
        self.assertEqual(self.call(f"/api/images/{photo}/file")[0], 404)


class LiveMovesOn(DraftCase):
    def undo_live(self, number, **fields):
        self.addCleanup(self.ok, f"/api/persons/{number}", "PATCH", fields, self.ada)

    def test_what_does_not_touch_is_taken_over(self):
        self.work(CLARA, "beekeeper")
        nora = self.ok("/api/persons", "POST", {"first_name": "Nora"})["id"]
        new = self.ok("/api/persons", "POST", {"first_name": "Newcomer"}, self.ada)["id"]
        self.addCleanup(self.ok, f"/api/persons/{new}", "DELETE", None, self.ada)
        self.assertEqual(new, nora, "the same number in two trees")
        state = self.ok("/api/draft")
        self.assertEqual((state["live_moved"], state["conflicts"], state["count"]), (True, 0, 2))
        state = self.ok("/api/draft/update", "POST", {})
        self.assertEqual((state["live_moved"], state["count"]), (False, 2))
        self.assertEqual(self.tree()["id"], state["id"])
        names = [p["first_name"] for p in self.ok("/api/persons")]
        self.assertEqual((names.count("Nora"), names.count("Newcomer")), (1, 1))
        self.assertEqual(self.person(CLARA)["occupation"], "beekeeper")

    def test_a_conflict_is_shown_and_not_decided(self):
        self.work(CLARA, "beekeeper")
        self.work(OTTO, "innkeeper")
        self.work(CLARA, "miller", self.ada)
        self.undo_live(CLARA, occupation=None)
        shown = self.ok("/api/draft/conflicts")
        self.assertEqual([(c["number"], c["before"], c["live"], c["after"]) for c in shown],
                         [(CLARA, None, "miller", "beekeeper")])
        conflict, tree, trees = shown[0]["id"], self.tree(), self.trees()
        status, answer = self.call("/api/draft/update", "POST", {})
        self.assertEqual((status, answer["open"]), (409, [{"id": conflict, "reason": "undecided", "because": []}]))
        self.assertEqual((self.tree(), self.trees()), (tree, trees), "nothing has happened")
        self.assertEqual(self.call("/api/draft/update", "POST", {"choices": {"unknown": "live"}})[0], 409)
        for bad in ({"value": 5}, "mine", {"value": "x", "more": 1}):
            self.assertEqual(self.call("/api/draft/update", "POST", {"choices": {conflict: bad}})[0], 422, bad)
        self.assertEqual((self.tree(), self.trees()), (tree, trees))
        self.ok("/api/draft/update", "POST", {"choices": {conflict: "draft"}})
        self.assertEqual(self.person(CLARA)["occupation"], "beekeeper")
        change = next(c for c in self.changes() if c["number"] == CLARA)
        self.assertEqual((change["before"], change["after"]), ("miller", "beekeeper"), "the review sees what it replaces")
        for says, result, count in (("live", "potter", 1), ({"value": "both"}, "both", 2)):
            self.work(CLARA, "potter" if says == "live" else "smith", self.ada)
            conflict = self.ok("/api/draft/conflicts")
            if conflict:
                state = self.ok("/api/draft/update", "POST", {"choices": {conflict[0]["id"]: says}})
                self.assertEqual((self.person(CLARA)["occupation"], state["count"]), (result, count))
            self.work(CLARA, "beekeeper")

    def test_somebody_deleted_in_live(self):
        new = self.ok("/api/persons", "POST", {"first_name": "Shortlived"}, self.ada)["id"]
        self.work(new, "potter")
        self.ok(f"/api/persons/{new}", "DELETE", None, self.ada)
        conflict = self.ok("/api/draft/conflicts")
        self.assertEqual([(c["action"], c["number"], c["live"]) for c in conflict], [("restored", new, None)])
        self.assertEqual(self.ok("/api/draft/update", "POST", {"choices": {conflict[0]["id"]: "live"}})["count"], 0)
        self.assertIsNone(self.person(new))

    def test_files_stay_while_a_version_names_them(self):
        letter = self.rows(self.tree()["live"], "SELECT stored_name FROM documents WHERE id = 1")[0][0]
        text = self.ok(f"/api/documents/{LETTER}/text", cookie=self.ada)["content"]
        self.work(CLARA, "beekeeper")
        self.ok(f"/api/documents/{LETTER}/text", "PUT", {"content": "In the draft"})
        self.assertEqual(self.ok(f"/api/documents/{LETTER}/text", cookie=self.ada)["content"], text)
        self.ok(f"/api/documents/{LETTER}/text", "PUT", {"content": "In live"}, self.ada)
        self.addCleanup(self.ok, f"/api/documents/{LETTER}/text", "PUT", {"content": text}, self.ada)
        self.work(CLARA, "miller", self.emma)
        self.ok("/api/draft", "DELETE", cookie=self.emma)       # tidies up
        self.assertIn(letter, self.files(), "the base of a draft names it")
        self.ok("/api/draft", "DELETE")
        self.assertIn(letter, self.files(), "the state before the administrator's work names it")
        self.db("DELETE FROM history")
        self.work(CLARA, "miller", self.emma)
        self.ok("/api/draft", "DELETE", cookie=self.emma)
        self.assertNotIn(letter, self.files())
        self.assertEqual(self.ok(f"/api/documents/{LETTER}/text", cookie=self.cookie)["content"], "In live")


class Refusals(DraftCase):
    def test_nothing_private_and_nothing_about_a_placeholder(self):
        tried = [(f"/api/persons/{CLARA}", "PATCH", {"is_private": True}), ("/api/events", "POST", {"is_private": 1}),
                 ("/api/relations/1", "PATCH", {"is_private": None}), ("/api/notes/1", "PATCH", {"is_private": True}),
                 (f"/api/persons/{UNKNOWN}", "PATCH", {"nickname": "Somebody"}),
                 (f"/api/persons/{UNKNOWN}/notes", "POST", {"content": "x"}),
                 ("/api/relations/5", "PATCH", {"marriage_year": 1908}),
                 (f"/api/faces/{UNNAMED}/person", "PUT", {"person_id": UNKNOWN}),
                 (f"/api/persons/{ROSA}/merge-into/{UNKNOWN}", "POST", {})]
        for cookie in (self.edda, self.ada):
            for path, method, body in tried:
                self.assertEqual(self.call(path, method, body, cookie)[0], 422, path)
        self.ok("/api/relations/1", "PATCH", {"is_private": False, "marriage_place": "Exampleville"})

    def test_somebody_with_an_event_is_merged(self):
        self.ok(f"/api/events/{FAIR}/persons", "POST", {"person_id": ROSA})
        self.ok(f"/api/persons/{ROSA}/merge-into/{KARLA}", "POST", {})
        self.assertIn(FAIR, [e["id"] for e in self.ok(f"/api/persons/{KARLA}/events")])

    def test_a_relation_that_cannot_be(self):
        self.ok("/api/relations", "POST", {"type": "parent", "person_a_id": LEO, "person_b_id": FRIDA})
        for body in ({"type": "parent", "person_a_id": LEO, "person_b_id": CLARA},
                     {"type": "parent", "person_a_id": LEO, "person_b_id": JONAS}):
            status, _ = self.call("/api/relations", "POST", body)
            self.assertIn(status, (400, 409), body)
        self.assertEqual(self.call(f"/api/persons/{LEO}/merge-into/{CLARA}", "POST", {})[0], 409, "their own ancestor")
        self.assertEqual(self.call(f"/api/persons/{LEO}/merge-into/{CLARA}", "POST", {}, self.ada)[0], 409)
        self.assertIsNotNone(self.person(LEO, self.ada), "all of it was taken back")

    def test_a_value_of_the_wrong_kind(self):
        for path, method, body in (
                (f"/api/persons/{CLARA}", "PATCH", {"birth_year": "soon"}), (f"/api/persons/{CLARA}", "PATCH", {"sex": {}}),
                (f"/api/persons/{CLARA}", "PATCH", {"hidden_auto_events": "{"}), ("/api/persons", "POST", {"name": 5}),
                (f"/api/persons/{CLARA}", "PATCH", {"hidden_auto_events": [1]}), ("/api/persons", "POST", []),
                (f"/api/persons/{CLARA}", "PATCH", {"birth_year": 10**30}), ("/api/persons", "POST", {}),
                ("/api/relations", "POST", {"type": "spouse", "person_a_id": [1], "person_b_id": 2}),
                ("/api/document-types/1", "PATCH", {"sort_order": "x"}), ("/api/images/8", "PATCH", {"date": "1950-13"}),
                ("/api/images/given-date", "POST", {"image_ids": [8], "date": "about 1950"}),
                (f"/api/events/{FAIR}/images", "POST", {"image_id": 999}), ("/api/note-citations/1", "PATCH", {"source_id": 999}),
                (f"/api/sources/{REGISTER}", "PATCH", {"url": "javascript:alert(1)"}),
                (f"/api/sources/{REGISTER}", "DELETE", None),       # texts cite it
                (f"/api/images/{CLARAS_PHOTO}/faces", "POST", {"box": [0, 0, 65, 48], "person_id": CLARA}),
                (f"/api/images/{CLARAS_PHOTO}/faces", "POST", {"box": [9, 9, 9, 20], "person_id": CLARA})):
            status, answer = self.call(path, method, body)
            self.assertIn(status, (400, 422), f"{path} {body}: {answer}")
        self.assertEqual(self.ok("/api/draft")["state"], None)
        self.assertNotIn("Traceback", self.hub.log_path.read_text())

    def test_a_number_nobody_has(self):
        for path, method, body in ((f"/api/persons/{10**30}", "DELETE", None), ("/api/faces/999", "DELETE", None),
                                   ("/api/images/999/faces", "POST", {"box": [1, 1, 2, 2], "person_id": 1}),
                                   ("/api/faces/1/person", "PUT", {"person_id": 999}),
                                   ("/api/draft/changes/nothing", "DELETE", None)):
            self.assertEqual(self.call(path, method, body)[0], 404, path)


class Uploads(DraftCase):
    def send(self, kind, content, cookie=None, **about):
        return self.call(f"/api/uploads/{kind}", "POST", raw=content, about=about, cookie=cookie)

    def stored(self, number, path=None):
        return self.ok(path or f"/api/images/{number}/file")

    def test_a_photo_loses_everything_but_its_picture(self):
        for form in ("JPEG", "PNG", "WEBP"):
            content = picture(5, form)
            self.assertIn(b"HELDBACK", content)
            status, photo = self.send("photo", content, filename="C:\\x\\a.png")
            self.assertEqual((status, photo["exif_date"]), (200, "1999-08-07T06:05:04"), form)
            kept = self.stored(photo["id"])
            self.assertNotIn(b"HELDBACK", kept)
            with Pil.open(io.BytesIO(kept)) as opened:
                self.assertEqual((opened.format, opened.size, len(opened.getexif())), ("JPEG", (120, 80), 0))
                self.assertLessEqual(set(opened.info), {"jfif", "jfif_version", "jfif_unit", "jfif_density"})
        row = self.rows(self.tree()["id"], f"SELECT path, content_hash FROM images WHERE id = {photo['id']}")[0]
        self.assertEqual(row, (f"{row[0][:36]}/{hashlib.sha256(kept).hexdigest()}.jpg", hashlib.sha256(content).hexdigest()))
        self.assertNotIn("HELDBACK", json.dumps(self.changes()))

    def test_it_stands_upright(self):
        exif = Pil.Exif()
        exif[0x0112] = 6
        out = io.BytesIO()
        Pil.new("RGB", (120, 80)).save(out, "JPEG", exif=exif)
        with Pil.open(io.BytesIO(self.stored(self.send("photo", out.getvalue())[1]["id"]))) as opened:
            self.assertEqual(opened.size, (80, 120))

    def test_the_same_photo_again(self):
        first, again = (self.send("photo", picture(6))[1]["id"] for _ in range(2))
        self.assertEqual(first, again)
        self.assertEqual(len(self.changes()), 1)

    def test_what_is_refused(self):
        page = b"<html><script>alert(1)</script>"
        for kind, content, status in (("photo", page, 415), ("photo", of_size(900), 415), ("photo", b"", 415),
                                      ("photo", picture()[:-100], 422), ("document", b"MZ\x00\x01\x02", 415),
                                      ("document", b"", 415)):
            self.assertEqual(self.send(kind, content)[0], status, (kind, content[:20]))
        self.assertEqual(self.call("/api/uploads/document", "POST", raw=b"x", about={"path": "/etc"})[0], 422)
        with contextlib.closing(http.client.HTTPConnection("127.0.0.1", self.hub.port, timeout=30)) as conn:
            conn.request("POST", f"/api/uploads/document?project={self.tree()['id']}", b"", {
                "Content-Length": str(submissions.MAX_PHOTO_BYTES + 1), "Cookie": self.edda, "Origin": self.hub.origin,
                "X-Contribution": "{}"})
            self.assertEqual(conn.getresponse().status, 413)
        self.assertEqual(self.send("document", of_size(99), person_ids=[999])[0], 404)
        self.assertEqual(self.ok("/api/draft")["state"], None)
        self.assertEqual(list((self.data / "submissions" / "incoming").iterdir()), [])
        document = self.send("document", page, filename="page.html")[1]
        self.assertEqual((document["filename"], document["mime_type"]), ("page.txt", "text/plain"))
        self.stored(0, f"/api/documents/{document['id']}/file")
        self.assertTrue(self.headers["Content-Type"].startswith("text/plain"))

    def test_a_document_of_two_pages(self):
        document = self.send("document", of_size(500), filename="deed.exe", title="Deed", date="1899-03", person_ids=[CLARA])[1]
        self.assertEqual((document["filename"], document["mime_type"], document["year"], document["persons"][0]["id"]),
                         ("deed.pdf", "application/pdf", 1899, CLARA))
        for _ in range(2):
            pages = self.send(f"documents/{document['id']}/page", picture(8), filename="back.png")[1]["files"]
        self.assertEqual([p["filename"] for p in pages], ["back.jpg"])
        self.assertNotIn(b"HELDBACK", self.stored(0, f"/api/documents/{document['id']}/files/{pages[0]['id']}"))
        self.assertEqual(self.send(f"documents/{LETTER}/page", picture(8))[0], 400)

    def test_the_administrators_is_live_at_once(self):
        photo = self.send("photo", picture(9), self.ada)[1]["id"]
        self.assertEqual(self.call(f"/api/images/{photo}/file", cookie=self.cookie)[0], 200)
        self.ok(f"/api/images/{photo}", "DELETE", None, self.ada)

    def test_a_draft_has_room_for_so_much(self):
        from hub.drafts import Access
        from hub.submissions import Refused
        self.send("photo", picture(4))
        account = self.db("SELECT id FROM accounts WHERE name = 'Edda Editor'")[0][0]
        conn = sqlite3.connect(self.data / "hub.db")
        conn.row_factory = sqlite3.Row
        self.addCleanup(conn.close)
        tree = Access(self.data, None, conn, "", account, True, None)
        tree.file_room(100, 2**20)
        with self.assertRaises(Refused) as refused:
            tree.file_room(100, 200)
        self.assertEqual(refused.exception.status, 507)


CRASH = """
import os, pathlib, sys
from hub import database, drafts, live
data, when = pathlib.Path(sys.argv[1]), sys.argv[2]
conn = database.connect(data)
real, times = live.copy_tree, []
def copy(*args):
    times.append(1)
    if when == f'before {len(times)}':
        os._exit(7)
    made = real(*args)
    if when == f'after {len(times)}':
        os._exit(7)
    return made
live.copy_tree = copy
if when.startswith('removing'):
    live.remove_trees = lambda *args: os._exit(7)
own = conn.execute('SELECT * FROM drafts').fetchone()
if when == 'removing, discard':
    drafts.discard(conn, data, own)
elif own:
    drafts.bring_up_to_date(conn, data, own, live.current(conn)['tree_id'], {})
else:
    drafts.make(conn, data, live.current(conn)['tree_id'], sys.argv[3])
"""


class Interrupted(DraftCase):
    def crash(self, when):
        account = self.db("SELECT id FROM accounts WHERE name = 'Edda Editor'")[0][0]
        self.hub.stop()
        done = subprocess.run([sys.executable, "-c", CRASH, str(self.data), when, account], cwd=ROOT,
                              capture_output=True, text=True)
        self.assertEqual(done.returncode, 7, done.stderr)

    def test_a_crash_while_a_draft_is_made_leaves_none(self):
        trees = self.trees()
        for when in ("before 1", "after 1", "before 2", "after 2"):
            self.crash(when)
            self.assertEqual(len(self.trees()) - len(trees), {"before 1": 0, "after 1": 1, "before 2": 1, "after 2": 2}[when])
            self.hub.start()
            self.assertEqual((self.trees(), self.db("SELECT * FROM drafts")), (trees, []), when)
            self.assertEqual(self.ok("/api/draft")["state"], None)
        self.work(CLARA, "beekeeper")
        self.assertEqual(len(self.changes()), 1)

    def test_a_crash_while_it_is_brought_up_to_date(self):
        """The draft of before or the one of after, never something between."""
        trees = len(self.trees())
        self.work(CLARA, "beekeeper")
        for when in ("after 1", "after 2", "removing, update"):
            self.crash(when)
            self.hub.start()
            self.assertEqual(len(self.trees()), trees + 2, when)
            self.assertEqual([c["after"] for c in self.changes()], ["beekeeper"], when)
        self.crash("removing, discard")
        self.hub.start()
        self.assertEqual((len(self.trees()), self.ok("/api/draft")["state"]), (trees, None))

    def test_a_restart_changes_nothing(self):
        """Not even for somebody with old notes and no note, for whom the schema makes one."""
        self.ok("/api/notes/1", "DELETE")
        self.ok(f"/api/persons/{OTTO}", "PATCH", {"notes": "An old remark"}, self.ada)
        self.addCleanup(self.ok, f"/api/persons/{OTTO}", "PATCH", {"notes": None}, self.ada)
        photo = self.ok("/api/uploads/photo", "POST", raw=picture(2), about={})["id"]
        before = self.changes(), self.ok("/api/draft"), self.trees(), self.files()
        self.hub.stop()
        self.hub.start()
        self.assertEqual((self.changes(), self.ok("/api/draft"), self.trees(), self.files()), before)
        self.assertEqual(self.call(f"/api/images/{photo}/file")[0], 200)
        self.assertEqual(self.ok(f"/api/persons/{CLARA}/notes"), [])

    def test_a_backup_holds_drafts(self):
        self.ok("/api/uploads/photo", "POST", raw=picture(3), about={})
        copy = self.root / "backup-with-draft"
        backup.snapshot(self.data, copy)
        self.assertEqual(backup.problems(copy), [])
        self.assertEqual({f.name for f in (copy / "trees").iterdir()}, self.trees())
        self.assertEqual({f.name for f in (copy / "files").iterdir()}, self.files())

    def test_a_change_still_in_the_write_ahead_file_is_copied(self):
        live_id = self.tree()["live"]
        path = live.tree_folder(self.data, live_id) / live.DB_NAME
        with contextlib.closing(sqlite3.connect(path)) as open_:
            reading = open_.execute("SELECT * FROM persons")      # not finished: keeps the file from being folded in
            reading.fetchone()
            self.work(HILDA, "weaver", self.ada)
            self.addCleanup(self.work, HILDA, None, self.ada)
            self.assertGreater(path.with_name(path.name + "-wal").stat().st_size, 0)
            self.work(CLARA, "beekeeper")
            self.assertEqual(self.person(HILDA)["occupation"], "weaver")


if __name__ == "__main__":
    unittest.main()
