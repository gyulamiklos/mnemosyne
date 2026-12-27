"""Several occupations and schools of a person: kept, moved and held back as part of the person.
The way home from the hub's live tree is in test_hub_take_home.py."""

import io
import json
import sqlite3
import sys
import tempfile
import unittest
import urllib.error
import zipfile
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from sample_family import MARKER, PRIVATE_PERSONS
from test_backend import dump
from test_photo_date import Case, ServerCase
from backend import database as d, export_utils, gedcom_export, gedcom_import, hub_package, hub_sync, positions
from backend.ai.private_view import private_view
from backend.ai.tools import REGISTRY, ToolContext
from hub import live, outgoing, package_format as fmt
from hub.tree import Tree

OTTO, HILDA, CLARA, LEO = 1, 2, 4, 15
JOBS = [{"what": "miller", "place": "Exampleville", "date_from": "1870", "date_to": "1885-03"},
        {"what": "innkeeper", "place": "The Golden Example", "date_from": "1885-04-01"},
        {"what": "beekeeper"}]
SCHOOLS = [{"what": "milling", "place": "Example Trade School", "date_from": "1864", "date_to": "1868"},
           {"place": "Village school"}]
WHOLE = {"occupation": JOBS, "education": SCHOOLS}


class Values(unittest.TestCase):
    def test_the_shortest_form(self):
        self.assertIsNone(positions.value_of([]))
        self.assertIsNone(positions.value_of([{"what": " ", "place": None}]))
        self.assertEqual(positions.value_of([{"what": "miller ", "place": None}]), "miller")
        self.assertEqual(positions.value_of([{"what": "miller", "date_from": "1870"}]), [{"what": "miller", "date_from": "1870"}])
        self.assertEqual([positions.main(v) for v in (None, "miller", JOBS, SCHOOLS[1:])], [None, "miller", "miller", "Village school"])

    def test_who_knows_of_one_only(self):
        self.assertEqual(positions.with_main(JOBS, "baker"), [{**JOBS[0], "what": "baker"}, *JOBS[1:]])
        self.assertEqual(positions.with_main(JOBS, None), JOBS[1:])
        self.assertEqual(positions.with_main("miller", ""), None)
        self.assertEqual(positions.with_main(None, "miller"), "miller")

    def test_two_lists(self):
        self.assertEqual(positions.joined("Miller", JOBS), JOBS)
        self.assertEqual(positions.joined(JOBS, "baker"), [*JOBS, {"what": "baker"}])
        self.assertTrue(positions.adds_only("miller", JOBS))
        self.assertFalse(positions.adds_only("baker", JOBS))
        self.assertFalse(positions.adds_only(JOBS, "miller"))

    def test_what_is_refused(self):
        for wrong in (5, [5], [{"what": 5}], [{"other": "x"}], [{"date_from": "1900"}], [{"what": "x", "date_to": "1900-13"}],
                      [{"what": "x", "date_from": "about 1900"}], [{"what": "x"}] * 51):
            with self.assertRaises(ValueError, msg=wrong):
                positions.clean(wrong)


class ListCase(Case):
    """Otto has three occupations, one without years, and two schools."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.write(OTTO, WHOLE)

    @classmethod
    def write(cls, person, lists, db=None):
        with closing(sqlite3.connect(db or cls.db, timeout=20)) as conn, conn:
            for kind, value in lists.items():
                positions.write(conn, person, kind, value)

    def read(self, db=None):
        with closing(sqlite3.connect(db or self.db)) as conn:
            return positions.read(conn)

    def whole(self, db, person=OTTO):
        self.assertEqual(self.read(db)[person], WHOLE)
        self.assertEqual(self.sql("SELECT occupation, education FROM persons WHERE id = ?", person, db=db), [("miller", "milling")])


class Migration(Case):
    def start(self):
        engine = create_engine(f"sqlite:///{self.db}")
        d.configure_engine(engine)
        d.init_db_schema(engine)
        engine.dispose()
        return dump(self.db)

    def test_one_text_becomes_the_first_entry_and_twice_is_no_harm(self):
        self.sql("UPDATE persons SET occupation = 'miller, innkeeper', education = 'milling' WHERE id = ?", OTTO)
        self.sql("DROP TABLE person_positions")
        self.sql("UPDATE schema_version SET version = 26")
        first = self.start()
        self.assertEqual(first["schema_version"], [(28,)])
        self.assertEqual(self.sql("SELECT kind, what, place, date_from, date_to FROM person_positions WHERE person_id = ? ORDER BY kind", OTTO),
                         [("education", "milling", None, None, None), ("occupation", "miller, innkeeper", None, None, None)])
        self.assertEqual(self.start(), first)

        # An older version of the app writes the column only.
        with closing(sqlite3.connect(self.db)) as conn, conn:
            positions.write(conn, OTTO, "occupation", JOBS)
        self.sql("UPDATE persons SET occupation = 'baker' WHERE id = ?", OTTO)
        again = self.start()
        with closing(sqlite3.connect(self.db)) as conn:
            self.assertEqual(positions.read(conn)[OTTO]["occupation"], [{**JOBS[0], "what": "baker"}, *JOBS[1:]])
        self.assertEqual(self.start(), again)


    def test_blanks_around_a_text_and_one_emptied_by_an_older_version(self):
        self.sql("UPDATE persons SET occupation = ' miller ', education = NULL WHERE id = ?", OTTO)
        self.sql("DELETE FROM person_positions")
        first = self.start()
        self.assertEqual(self.sql("SELECT occupation FROM persons WHERE id = ?", OTTO), [("miller",)])
        self.assertEqual(self.start(), first)
        with closing(sqlite3.connect(self.db)) as conn, conn:
            positions.write(conn, OTTO, "occupation", JOBS)
        self.sql("UPDATE persons SET occupation = NULL WHERE id = ?", OTTO)
        with closing(sqlite3.connect(self.db)) as conn:
            self.assertIsNone(positions.read(conn)[OTTO]["occupation"])
        self.start()
        self.assertEqual(self.sql("SELECT * FROM person_positions WHERE person_id = ?", OTTO), [])


class Gedcom(ListCase):
    def test_there_and_back(self):
        with zipfile.ZipFile(gedcom_export.build_gedcom_zip(self.db, self.db.parent / "documents", "none")) as zf:
            text = zf.read("family.ged")
        for line in ("1 OCCU miller\n2 DATE FROM 1870 TO MAR 1885\n2 PLAC Exampleville\n1 OCCU innkeeper\n2 DATE FROM 1 APR 1885\n",
                     "1 OCCU beekeeper\n1 EDUC milling\n", "1 EDUC\n2 PLAC Village school\n"):
            self.assertIn(line, text.decode().replace("\r\n", "\n"))
        parsed, _ = gedcom_import.load_gedcom(text, "family.ged")
        self.assertEqual({k: parsed["individuals"]["@I1@"][k] for k in WHOLE}, WHOLE)
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "photo_organizer.db"
            engine = create_engine(f"sqlite:///{db}")
            d.init_db_schema(engine)
            engine.dispose()
            gedcom_import.execute_import(parsed, [], db, Path(tmp), None, {})
            [(otto,)] = self.sql("SELECT id FROM persons WHERE first_name = 'Otto'", db=db)
            self.whole(db, otto)
            # Into somebody who is here: more of the same is taken, something else is left alone.
            for mine, after in (("miller", JOBS), ("baker", "baker")):
                self.write(otto, {"occupation": mine}, db)
                _, undo = gedcom_import.execute_import(parsed, [{"xref": x, "action": "merge" if x == "@I1@" else "skip", "merge_with_id": otto}
                                                                for x in parsed["individuals"]], db, Path(tmp), None, {})
                gedcom_import.store_rollback(db, undo)
                self.assertEqual(self.read(db)[otto]["occupation"], after)
                gedcom_import.execute_rollback(db, Path(tmp))
                self.assertEqual(self.read(db)[otto]["occupation"], mine)

    def test_an_undo_where_the_number_of_an_entry_is_taken(self):
        [(taken,)] = self.sql("SELECT MIN(id) FROM person_positions WHERE person_id = ?", OTTO)
        self.write(CLARA, {"occupation": None})
        gedcom_import.store_rollback(self.db, {"deleted_rows": [("person_positions", taken, {
            "id": taken, "person_id": CLARA, "kind": "occupation", "what": "weaver", "place": None, "date_from": None, "date_to": None, "sort_order": 0})]})
        gedcom_import.execute_rollback(self.db, self.db.parent / "documents")
        self.assertEqual(self.sql("SELECT what FROM person_positions WHERE person_id = ? AND kind = 'occupation'", CLARA), [("weaver",)])
        self.whole(self.db)

    def test_what_other_programs_write(self):
        lines = gedcom_import._parse_lines("0 @I1@ INDI\n1 OCCU\n2 DATE 1920\n1 OCCU baker\n2 DATE ABT 1900\n2 AGNC Example Mill\n1 OCCU baker\n"
                                           "1 OCCU smith\n2 DATE BET 1901 AND 1903\n1 OCCU\n2 DATE 1930\n1 EDUC\n2 DATE 1910\n1 EDUC school\n2 DATE unknown")
        person = gedcom_import._parse_gedcom(lines)["individuals"]["@I1@"]
        self.assertEqual(person["occupation"], [{"what": "baker", "place": "Example Mill", "date_from": "1900", "date_to": "1900"},
                                                {"what": "smith", "date_from": "1901", "date_to": "1903"}])
        self.assertEqual(person["education"], "school")
        for kind in ("occupation", "education"):
            positions.clean(person[kind])


class Package(ListCase):
    def package(self, **selection):
        folder = Path(tempfile.mkdtemp(dir=self.app))
        built = hub_package.build(self.db, folder / "there.zip", "branch", "Family", self.app / "cache", **selection)
        return folder, fmt.unpack(built.path, folder / "there", "branch", 2**30, lambda size: None)

    def test_to_the_hub_and_back(self):
        folder, manifest = self.package()
        self.assertEqual(manifest["format"], 3)
        self.whole(folder / "there" / fmt.DATABASE)
        shown = Tree(folder / "there", {})
        self.addCleanup(shown.close)
        [(sid,)] = self.sql("SELECT stable_id FROM persons WHERE id = ?", OTTO)
        self.assertEqual({k: shown.person(sid)["life"][k] for k in ("occupations", "educations")}, {"occupations": JOBS, "educations": SCHOOLS})
        project = live.HubProject(folder / "data", live.receive(folder / "data", folder / "there"))
        self.whole(project.folder / live.DB_NAME)
        (folder / "work").mkdir()
        back = outgoing.write(project, "branch", "Family", folder / "work")
        self.assertEqual(fmt.unpack(back, folder / "back", "branch", 2**30, lambda size: None)["format"], 3)
        self.whole(folder / "back" / fmt.DATABASE)

    def test_one_text_needs_no_new_format(self):
        self.write(OTTO, {"occupation": "miller", "education": None})
        self.addCleanup(self.write, OTTO, WHOLE)
        folder, manifest = self.package()
        self.assertEqual(manifest["format"], 1)
        self.assertEqual(self.sql("SELECT name FROM sqlite_master WHERE name = 'person_positions'", db=folder / "there" / fmt.DATABASE), [])
        tree = live.tree_folder(folder / "data", live.receive(folder / "data", folder / "there")) / live.DB_NAME
        self.assertEqual(self.read(tree)[OTTO], {"occupation": "miller", "education": None})
        self.assertEqual(self.sql("SELECT what FROM person_positions WHERE person_id = ?", OTTO, db=tree), [("miller",)])

    def test_the_review_says_who_changed(self):
        def items():
            return hub_sync.package_items(self.package()[0] / "there" / fmt.DATABASE)["people"]
        before = items()
        self.write(OTTO, {"occupation": [*JOBS[:2], {"what": "sexton"}]})
        self.addCleanup(self.write, OTTO, WHOLE)
        after = items()
        self.assertEqual([s for s in after if after[s] != before[s]], [self.sql("SELECT stable_id FROM persons WHERE id = ?", OTTO)[0][0]])

    def test_an_entry_the_app_could_not_have_made(self):
        folder, _ = self.package()
        with closing(sqlite3.connect(folder / "there" / fmt.DATABASE)) as conn:
            fmt.check_rows(conn)
            for wrong in ("SET kind = 'other'", "SET date_from = 'soon'", "SET what = 5", "SET what = 'baker'", "SET sort_order = 'x'"):
                conn.execute(f"UPDATE person_positions {wrong} WHERE id = (SELECT MIN(id) FROM person_positions)")
                with self.assertRaises(fmt.PackageError, msg=wrong):
                    fmt.check_rows(conn)
                conn.rollback()


class HeldBack(ListCase):
    """Everybody has a list, and whose entries may not leave says so in each of them."""
    LEFT, EMPTIED = "LEFTOUT", "EMPTIED"

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        for person, word in ((CLARA, cls.LEFT), (LEO, cls.EMPTIED)):
            cls.write(person, {kind: [{"what": f"{word}{n}", "place": f"{word} place", "date_from": "1950"} for n in range(3)] for kind in WHOLE})

    def nothing_of(self, data: bytes, *words):
        for word in words:
            self.assertNotIn(word.encode(), data)

    def export(self, **selection):
        out = Path(tempfile.mkdtemp(dir=self.app)) / "out.db"
        export_utils.build_export_db(self.db, out, None, hash_missing=False, **selection)
        self.whole(out)
        return out, out.read_bytes()

    def test_private_people(self):
        self.assertEqual(len(self.sql("SELECT 1 FROM person_positions WHERE what LIKE ? OR place LIKE ?", f"{MARKER}%", f"{MARKER}%")),
                         3 * len(PRIVATE_PERSONS))
        self.nothing_of(self.export()[1], MARKER)
        with zipfile.ZipFile(gedcom_export.build_gedcom_zip(self.db, self.db.parent / "documents", "none")) as zf:
            self.nothing_of(zf.read("family.ged"), MARKER)

    def test_left_out_and_emptied(self):
        everybody = {r[0] for r in self.sql("SELECT id FROM persons")}
        selection = {"person_ids": sorted(everybody - {CLARA}), "redact_person_ids": [LEO]}
        out, data = self.export(**selection)
        self.nothing_of(data, MARKER, self.LEFT, self.EMPTIED)
        self.assertEqual(self.sql("SELECT COUNT(*) FROM persons WHERE id = ?", LEO, db=out), [(1,)])
        self.assertEqual({r[0] for r in self.sql("SELECT DISTINCT person_id FROM person_positions", db=out)}, {OTTO})
        folder = Path(tempfile.mkdtemp(dir=self.app))
        built = hub_package.build(self.db, folder / "there.zip", "branch", "Family", self.app / "cache", **selection)
        with zipfile.ZipFile(built.path) as zf:
            self.nothing_of(zf.read(fmt.DATABASE), MARKER, self.LEFT, self.EMPTIED)

    def test_entries_whose_person_is_gone(self):
        """An older version of the app undoes an import without them, and empties the column only."""
        self.sql("INSERT INTO person_positions (person_id, kind, what, sort_order) VALUES (9999, 'occupation', 'ORPHAN', 0)")
        self.addCleanup(self.sql, "DELETE FROM person_positions WHERE person_id = 9999")
        self.sql("UPDATE persons SET occupation = NULL, education = NULL WHERE id = ?", LEO)
        self.addCleanup(self.sql, "UPDATE persons SET occupation = ?, education = ? WHERE id = ?", *[f"{self.EMPTIED}0"] * 2, LEO)
        for selection in ({}, {"person_ids": [OTTO]}):
            self.nothing_of(self.export(**selection)[1], "ORPHAN", self.EMPTIED, MARKER)
        folder = Path(tempfile.mkdtemp(dir=self.app))
        built = hub_package.build(self.db, folder / "there.zip", "branch", "Family", self.app / "cache")
        with zipfile.ZipFile(built.path) as zf:
            self.nothing_of(zf.read(fmt.DATABASE), "ORPHAN", self.EMPTIED, MARKER)

    def test_no_people_at_all(self):
        out = self.app / "photos.db"
        export_utils.build_export_db(self.db, out, None, include_genealogy=False, hash_missing=False)
        self.assertEqual(self.sql("SELECT COUNT(*) FROM person_positions", db=out), [(0,)])

    def test_the_assistant(self):
        engine = create_engine(f"sqlite:///{self.db}")
        self.addCleanup(engine.dispose)
        with Session(engine) as session:
            with private_view(session):
                ctx = ToolContext(db=session, allow_private=False, docs_dir=self.db.parent / "documents")
                self.assertNotIn(MARKER, json.dumps([REGISTRY.execute("get_person", {"person_id": p}, ctx) for p in PRIVATE_PERSONS], default=str))
                self.assertEqual(REGISTRY.execute("search_persons", {"occupation": MARKER}, ctx)["persons"], [])
                self.assertEqual([p["id"] for p in REGISTRY.execute("search_persons", {"occupation": "BEEKEEPER"}, ctx)["persons"]], [OTTO])
                told = REGISTRY.execute("get_person", {"person_id": OTTO}, ctx)["person"]
                self.assertEqual((told["occupations"], told["educations"]), (JOBS, SCHOOLS))


class Archives(ServerCase):
    def setUp(self):
        self.home = "sample_1"
        self.call(f"/api/persons/{OTTO}", {"occupations": JOBS, "educations": SCHOOLS}, "PATCH")

    activate, go_home, archive = (getattr(__import__("test_photo_date").Archives, n) for n in ("activate", "go_home", "archive"))

    def of(self, project, name="Otto"):
        db = self.app / "projects" / project / "photo_organizer.db"
        with closing(sqlite3.connect(db)) as conn:
            values = positions.read(conn)
            return [values[i] for (i,) in conn.execute("SELECT id FROM persons WHERE first_name = ?", (name,))]

    def import_new(self, data):
        made = self.upload("/api/projects/import", data)["id"]
        self.addCleanup(self.go_home)
        self.call("/api/persons")
        return made

    def altered(self, data, *statements):
        with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(io.BytesIO(data)) as zf:
            db, out = Path(tmp) / "project.db", io.BytesIO()
            db.write_bytes(zf.read("project.db"))
            for statement in statements:
                self.sql(statement, db=db)
            with zipfile.ZipFile(out, "w") as new:
                for name in zf.namelist():
                    new.writestr(name, db.read_bytes() if name == "project.db" else zf.read(name))
        return out.getvalue()

    BEFORE = ("DROP TABLE person_positions", "UPDATE schema_version SET version = 26")

    def merge(self, data, action, options={}):
        seen = self.upload("/api/import/merge/preview", data)
        self.call("/api/import/merge/confirm", {"token": seen["token"], "options": options, "decisions": [
            {"incoming_id": p["incoming_id"], "action": action, "merge_with_id": p["incoming_id"] if action == "merge" else None}
            for p in seen["persons"]]})
        return next(p for p in seen["persons"] if p["first_name"] == "Otto")

    def test_a_project_there_and_back(self):
        self.assertEqual(self.of(self.import_new(self.archive())), [WHOLE])

    def test_a_shared_archive(self):
        made = self.call("/api/share-profiles", {"name": "Cousins", "rules": {"include": [{"rule": "everyone"}], "ask": None}, "options": {"living_policy": "include"}})
        self.assertEqual(self.of(self.import_new(self.archive(f"/api/share-profiles/{made['id']}/export"))), [WHOLE])

    def test_an_archive_from_before(self):
        old = self.altered(self.archive(), *self.BEFORE)
        plain = {"occupation": "miller", "education": "milling"}
        self.assertEqual(self.of(self.import_new(old)), [plain])
        self.go_home()
        self.merge(old, "merge")
        self.assertEqual(self.of(self.home), [WHOLE], "what is known here stays")
        self.merge(old, "merge", {"merge_strategy": "incoming_priority"})
        self.assertEqual(self.of(self.home), [WHOLE], "the first alone takes nothing away")

    def test_a_merge(self):
        data = self.archive()
        empty = self.call("/api/projects", {"name": "Empty"})["id"]
        self.activate(empty)
        self.addCleanup(self.go_home)
        self.merge(data, "create")
        self.assertEqual(self.of(empty), [WHOLE])
        self.call("/api/import/gedcom/rollback", method="POST")
        self.assertEqual(self.of(empty), [])
        db = self.app / "projects" / empty / "photo_organizer.db"
        self.assertEqual(self.sql("SELECT COUNT(*) FROM person_positions", db=db), [(0,)])

    def test_a_merge_with_somebody_here(self):
        data = self.archive()
        for mine, after, new in ((None, WHOLE["occupation"], True), ("miller", WHOLE["occupation"], True), ("baker", "baker", False)):
            with self.subTest(mine):
                self.call(f"/api/persons/{OTTO}", {"occupations": mine, "educations": SCHOOLS}, "PATCH")
                seen = self.merge(data, "merge")
                self.assertEqual("occupation" in seen["new_fields"], new)
                self.assertEqual(self.of(self.home), [{"occupation": after, "education": SCHOOLS}])
                self.call("/api/import/gedcom/rollback", method="POST")
                self.assertEqual(self.of(self.home), [{"occupation": mine, "education": SCHOOLS}])


class TheApp(ServerCase):
    def setUp(self):
        self.call(f"/api/persons/{OTTO}", {"occupations": JOBS, "educations": SCHOOLS}, "PATCH")

    def test_the_list_and_the_first_one(self):
        otto = self.call(f"/api/persons/{OTTO}", {"occupations": [*reversed(JOBS)]}, "PATCH")
        self.assertEqual((otto["occupation"], otto["occupations"], otto["education"], otto["educations"]),
                         ("beekeeper", [*reversed(JOBS)], "milling", SCHOOLS))
        self.assertEqual(self.call(f"/api/persons/{OTTO}", {"occupation": "baker"}, "PATCH")["occupations"], [{"what": "baker"}, JOBS[1], JOBS[0]])
        self.assertEqual(self.call(f"/api/persons/{OTTO}", {"occupation": None}, "PATCH")["occupations"], [JOBS[1], JOBS[0]])
        gone = self.call(f"/api/persons/{OTTO}", {"occupations": [], "educations": None}, "PATCH")
        self.assertEqual((gone["occupation"], gone["occupations"], gone["education"], gone["educations"]), (None, [], None, []))
        self.assertEqual(self.sql("SELECT COUNT(*) FROM person_positions WHERE person_id = ?", OTTO), [(0,)])

    def test_what_cannot_be_leaves_all_as_it_was(self):
        for wrong in ({"occupations": [{"what": "x", "date_from": "soon"}]}, {"occupation": 5}, {"educations": [{"date_to": "1900"}]}):
            with self.assertRaises(urllib.error.HTTPError) as refused:
                self.call(f"/api/persons/{OTTO}", {"nickname": "never", **wrong}, "PATCH")
            self.assertEqual(refused.exception.code, 422)
            refused.exception.close()
        otto = next(p for p in self.call("/api/persons") if p["id"] == OTTO)
        self.assertEqual((otto["nickname"], otto["occupations"]), (None, JOBS))

    def test_new_merged_and_deleted(self):
        new = self.call("/api/persons", {"name": "Example Vera", "occupations": [{"what": "Miller"}, {"what": "baker", "date_from": "1899"}], "education": "milling"})
        self.assertEqual((new["occupation"], len(new["occupations"]), new["educations"]), ("Miller", 2, [{"what": "milling"}]))
        otto = self.call(f"/api/persons/{new['id']}/merge-into/{OTTO}", {}, "POST")
        self.assertEqual((otto["occupations"], otto["educations"]), ([*JOBS, {"what": "baker", "date_from": "1899"}], SCHOOLS))
        self.assertEqual(self.sql("SELECT COUNT(*) FROM person_positions WHERE person_id = ?", new["id"]), [(0,)])
        new = self.call("/api/persons", {"name": "Example Vera", "occupation": "baker"})
        self.call(f"/api/persons/{new['id']}", method="DELETE")
        self.assertEqual(self.sql("SELECT COUNT(*) FROM person_positions WHERE person_id = ?", new["id"]), [(0,)])

    def test_what_is_offered_while_typing(self):
        offered = self.call("/api/field-values")
        self.assertLessEqual({"miller", "innkeeper", "beekeeper"}, {v["value"] for v in offered["occupation"]})
        self.assertIn("The Golden Example", {v["value"] for v in offered["occupation_place"]})
        self.assertIn("Village school", {v["value"] for v in offered["education_place"]})


if __name__ == "__main__":
    unittest.main()
