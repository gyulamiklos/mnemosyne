"""Nothing private leaves: every export path, against the invented family."""

import io
import shutil
import sqlite3
import sys
import tempfile
import unittest
import uuid
import zipfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import MARKER
from backend import export_utils, gedcom_export, gedcom_import, merge_import, privacy, share_filter
from backend.privacy import (PrivacyError, neutralise_mentions, placeholder_ids,
                             placeholder_stable_id)

EVERYONE = list(range(1, 16))


class SampleCase(unittest.TestCase):
    """One sample per class; each test works on its own copy of the database."""

    @classmethod
    def setUpClass(cls):
        cls.root = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.root, True)
        cls.project = sample.build(cls.root)

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.db = self.project / "photo_organizer.db"

    def export(self, name="out.db", **kwargs):
        dest = self.tmp / name
        paths = export_utils.build_export_db(self.db, dest, kwargs.pop("cluster_ids", None), **kwargs)
        conn = sqlite3.connect(dest)
        self.addCleanup(conn.close)
        self.paths = paths
        return conn

    def ids(self, conn, table, where="1=1"):
        return {r[0] for r in conn.execute(f"SELECT id FROM {table} WHERE {where}")}

    def assert_clean(self, blob: bytes, where: str):
        self.assertNotIn(MARKER.encode(), blob, where)

    def assert_zip_clean(self, data: bytes):
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            for name in zf.namelist():
                self.assert_clean(name.encode(), name)
                self.assert_clean(zf.read(name), name)
            return zf.namelist()

    def edit(self, *statements):
        """Change a private copy of the project database."""
        self.db = self.tmp / "photo_organizer.db"
        src = sqlite3.connect(self.project / "photo_organizer.db")
        dst = sqlite3.connect(self.db)
        src.backup(dst)
        src.close()
        for sql in statements:
            dst.execute(sql)
        dst.commit()
        dst.close()


class PrivateKinds(SampleCase):
    def test_photo_with_a_duplicate(self):
        out = self.export()
        self.assertNotIn(sample.PRIVATE_PHOTO, self.ids(out, "images"))
        self.assertNotIn(sample.PRIVATE_PHOTO, self.paths)

    def test_a_copy_of_a_private_photo_stays_too(self):
        out = self.export()
        self.assertNotIn(sample.ITS_DUPLICATE, self.ids(out, "images"))
        # The other way round the original is not private and only loses its copy.
        images = self.ids(out, "images")
        self.assertIn(sample.CLARA, images)
        self.assertNotIn(sample.PRIVATE_COPY, images)

    def test_kept_duplicate_lets_go_of_an_original_that_is_not_selected(self):
        self.edit("UPDATE images SET duplicate_of=%d, scan_status='near_duplicate' WHERE id=%d"
                  % (sample.OTTO, sample.CLARA))
        out = self.export(person_ids=[4])
        self.assertEqual(self.ids(out, "images"), {sample.CLARA})
        self.assertEqual(out.execute("SELECT duplicate_of, scan_status FROM images").fetchone(),
                         (None, "pending"))

    def test_photos_of_people(self):
        images = self.ids(self.export(), "images")
        self.assertNotIn(sample.ONLY_PRIVATE, images)
        self.assertLessEqual({sample.GROUP, sample.LANDSCAPE}, images)

    def test_faces_and_clusters(self):
        out = self.export()
        self.assertEqual(self.ids(out, "clusters"), {1, 2, 3, 5, 6})
        # The private person's face is deleted, the private cluster's is unnamed.
        self.assertEqual(self.ids(out, "faces"), {1, 2, 6, 7, 8})
        self.assertEqual(out.execute("SELECT cluster_id FROM faces WHERE id=7").fetchone(), (1,))

    def test_relations(self):
        self.assertFalse({16, 17} & self.ids(self.export(), "relations"))

    def test_documents(self):
        out = self.export()
        self.assertEqual(self.ids(out, "documents"), {1, 4, 5})
        self.assertEqual(out.execute("SELECT person_id FROM documents WHERE id=4").fetchone(), (4,))
        self.assertEqual(out.execute("SELECT person_id FROM document_persons WHERE document_id=4").fetchall(), [(4,)])

    def test_notes(self):
        self.assertEqual(self.ids(self.export(), "person_notes"), {1})

    def test_events(self):
        out = self.export()
        self.assertEqual(self.ids(out, "events"), {1})
        self.assertEqual({r[0] for r in out.execute("SELECT person_id FROM event_persons")}, {1, 2})

    def test_sources_and_citations(self):
        out = self.export()
        self.assertEqual(self.ids(out, "sources"), {1})
        self.assertEqual(out.execute("SELECT person_id FROM citations").fetchall(), [(1,)])

    def test_sources_of_people_who_stay_at_home(self):
        self.edit("INSERT INTO sources (id, stable_id, title) VALUES (20, 's20', 'Interview'), (21, 's21', 'Cited by nobody')",
                  "INSERT INTO citations (source_id, person_id, fact) VALUES (20, 14, 'birth')")
        self.assertEqual(self.ids(self.export("some.db", person_ids=[1, 4, 5]), "sources"), {1, 21})
        self.assertEqual(self.ids(self.export("all.db"), "sources"), {1, 20, 21})

    def test_a_redacted_couple_loses_its_marriage(self):
        self.edit("INSERT INTO citations (source_id, person_id, relation_id, fact) VALUES (1, 13, 10, 'marriage')",
                  "UPDATE relations SET marriage_place = 'Newtown', divorce_year = 1999 WHERE id = 10")
        out = self.export(person_ids=EVERYONE, redact_person_ids=[13, 14])
        self.assertEqual(out.execute("SELECT marriage_year, marriage_place, divorce_year FROM relations WHERE id = 10").fetchall(),
                         [(None, None, None)])
        self.assertEqual(self.ids(out, "citations", "relation_id = 10"), set())
        self.assertEqual(out.execute("SELECT marriage_year FROM relations WHERE id = 1").fetchone(), (1878,))

    def test_where_a_record_came_from_does_not_say_who_a_question_mark_is(self):
        self.edit("INSERT INTO hub_links (branch_id, kind, remote_id, local_id, is_pulled) "
                  "SELECT 'b', 'persons', 'far-' || id, stable_id, 1 FROM persons")
        out = self.export(keep_origins=True)
        self.assertEqual({r[0] for r in out.execute("SELECT remote_id FROM hub_links")},
                         {f"far-{i}" for i in EVERYONE if i not in sample.PRIVATE_PERSONS})

    def test_transcript_of_a_private_document(self):
        out = self.export(include_scans=True)
        self.assertEqual(self.ids(out, "transcript_pages"), {2})

    def test_missing_table_of_an_older_schema_is_tolerated(self):
        self.edit("DROP TABLE document_description_citations", "DROP TABLE person_subclusters")
        self.assertEqual(self.ids(self.export(), "documents"), {1, 4, 5})


class Categories(SampleCase):
    """The name somebody gave to a kind of document says what kind of document there is."""

    def types(self, **kwargs):
        return {r[0] for r in self.export(f"{len(kwargs)}.db", **kwargs).execute("SELECT key FROM document_types")}

    def test_only_what_is_used_by_none_or_by_one_that_goes(self):
        self.edit("INSERT INTO document_types (key, label, sort_order) VALUES ('secret', 'Secret', 50), "
                  "('shared', 'Shared', 51), ('unused', 'Unused', 52)",
                  "UPDATE document_types SET label = 'My own word' WHERE key = 'will'",
                  "UPDATE documents SET doc_type = 'will' WHERE id = 1",
                  "UPDATE documents SET doc_type = 'secret' WHERE id IN (2, 3)",
                  "UPDATE documents SET doc_type = 'shared' WHERE id = 4",
                  "UPDATE documents SET doc_type = 'letter' WHERE id = 5")
        whole = self.types()
        self.assertNotIn("secret", whole)
        self.assertLessEqual({"shared", "unused", "letter"}, whole)
        some = self.types(person_ids=[1, 2])
        self.assertNotIn(b"My own word", (self.tmp / "1.db").read_bytes())
        self.assertIn(b"My own word", (self.tmp / "0.db").read_bytes())
        self.assertFalse({"secret", "shared"} & some)
        self.assertLessEqual({"unused", "letter", "other"}, some, "those of the app itself are always there")


class WholeArchive(SampleCase):
    """The marker search: nothing held back in any file of any archive."""

    def zip(self, **kwargs):
        return export_utils.create_project_zip(self.db, {"id": "x", "name": "Sample"}, None, **kwargs).getvalue()

    def test_zip(self):
        names = self.assert_zip_clean(self.zip())
        self.assertIn("images/1_group.jpg", names)
        self.assertIn("documents/doc1.txt", names)

    def test_zip_with_scans(self):
        self.assert_zip_clean(self.zip(include_scans=True))

    def test_zip_with_scans_that_name_somebody(self):
        """What the program found out about a scan holds names without a link."""
        self.edit(f"""UPDATE transcript_pages SET corroboration = '[{{"person_id": 3, "first_name": "{MARKER}"}}]',
                      relevance_note = 'About {MARKER}'""",
                  f"UPDATE transcript_batches SET analysis = 'By {MARKER}', analysis_steps = '{MARKER}'",
                  f"INSERT INTO transcript_questions (batch_id, question, answer, steps) VALUES (1, 'Who?', '{MARKER}', '{MARKER}')")
        self.assert_zip_clean(self.zip(include_scans=True))

    def test_streamed_zip(self):
        self.assert_zip_clean(b"".join(
            export_utils.stream_project_zip(self.db, {"id": "x", "name": "Sample"}, None)))

    def test_narrowed_zips(self):
        for people in ([1, 2, 3, 4], [6, 7, 8, 9], [3], EVERYONE):
            with self.subTest(people=people):
                self.assert_zip_clean(self.zip(person_ids=people))

    def test_selected_by_cluster(self):
        for genealogy in (True, False):
            with self.subTest(genealogy=genealogy):
                out = self.export(f"c{genealogy}.db", cluster_ids=[2, 4, 5], include_genealogy=genealogy)
                self.assertNotIn(sample.ONLY_PRIVATE, self.ids(out, "images"))
                self.assert_clean((self.tmp / f"c{genealogy}.db").read_bytes(), "db")
        out = sqlite3.connect(self.tmp / "cTrue.db")
        self.addCleanup(out.close)
        self.assertEqual(self.ids(out, "persons"), {1, 3, 4})

    def test_gedcom(self):
        for mode in ("primary", "all"):
            with self.subTest(photo_mode=mode):
                data = gedcom_export.build_gedcom_zip(self.db, self.project / "documents", mode).getvalue()
                self.assert_zip_clean(data)
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            ged = zf.read("family.ged").decode()
        record = ged.split("0 @I3@ INDI")[1].split("\r\n0 ")[0].strip().splitlines()
        self.assertTrue(record)
        self.assertEqual({line.split()[1] for line in record}, {"FAMS", "FAMC"})
        self.assertNotIn("@I10@", ged)
        self.assertIn("Childhood", ged)


class Verification(SampleCase):
    def test_a_broken_step_stops_the_export(self):
        steps = ("_delete_images_where", "_delete_documents", "_delete_events", "_strip_events",
                 "neutralise_absent_mentions", "settle_private_people")
        for step in steps:
            with self.subTest(step=step), mock.patch.object(export_utils, step, lambda *a, **k: None):
                with self.assertRaises((PrivacyError, sqlite3.IntegrityError)):
                    export_utils.create_project_zip(self.db, {"id": "x", "name": "S"}, None)

    def test_the_verification_itself_raises(self):
        with mock.patch.object(export_utils, "_delete_documents", lambda *a, **k: None):
            with self.assertRaisesRegex(PrivacyError, "documents"):
                self.export()

    def test_a_broken_step_stops_the_other_paths(self):
        with mock.patch.object(export_utils, "_delete_documents", lambda *a, **k: None), \
                mock.patch("traceback.print_exc"), mock.patch("builtins.print"):
            with self.assertRaises(PrivacyError):
                gedcom_export.build_gedcom_zip(self.db, self.project / "documents")
            with self.assertRaises(PrivacyError):
                list(export_utils.stream_project_zip(self.db, {"id": "x"}, None))


class PlaceholderRule(unittest.TestCase):
    def test_rule(self):
        cases = {
            "between two": ({2}, {1, 3}, [(1, 2), (2, 3)], {2}),
            "chain of two": ({2, 3}, {1, 4}, [(1, 2), (2, 3), (3, 4)], {2, 3}),
            "leaf": ({2}, {1}, [(1, 2)], set()),
            "leaf chain": ({2, 3}, {1}, [(1, 2), (2, 3)], set()),
            "leaf on a kept one": ({2, 4}, {1, 3}, [(1, 2), (2, 3), (2, 4)], {2}),
            "same neighbour twice": ({2}, {1}, [(1, 2), (2, 1)], set()),
            "private family beside one relative": ({2, 3, 4}, {1}, [(1, 2), (2, 3), (3, 4), (4, 2)], set()),
            "nobody travels": ({1, 2, 3}, set(), [(1, 2), (2, 3), (3, 1)], set()),
        }
        for name, (private, travelling, relations, expected) in cases.items():
            with self.subTest(name):
                self.assertEqual(placeholder_ids(private, travelling, relations), expected)


class Placeholders(SampleCase):
    def connected(self, conn, a, b):
        near = {}
        for x, y in conn.execute("SELECT person_a_id, person_b_id FROM relations"):
            near.setdefault(x, set()).add(y)
            near.setdefault(y, set()).add(x)
        seen, todo = {a}, [a]
        while todo:
            step = near.get(todo.pop(), set()) - seen
            seen |= step
            todo.extend(step)
        return b in seen

    def test_who_becomes_one(self):
        out = self.export()
        self.assertEqual(self.ids(out, "persons", "is_placeholder=1"), sample.PLACEHOLDERS)
        self.assertNotIn(10, self.ids(out, "persons"))
        self.assertTrue(self.connected(out, 1, 4))
        self.assertTrue(self.connected(out, 6, 9))
        self.assertFalse(self.connected(out, 6, 11), "a private relation joins nobody")

    def test_it_carries_only_relations(self):
        out = self.export()
        out.row_factory = sqlite3.Row
        original = {r[0] for r in sqlite3.connect(self.db).execute("SELECT stable_id FROM persons")}
        for row in out.execute("SELECT * FROM persons WHERE is_placeholder=1"):
            filled = {k for k in row.keys() if row[k] is not None}
            self.assertEqual(filled, {"id", "stable_id", "is_private", "is_placeholder"})
            self.assertNotIn(row["stable_id"], original)
            self.assertEqual(uuid.UUID(row["stable_id"]).version, 5)
        marriage = out.execute("SELECT * FROM relations WHERE id=5").fetchone()
        self.assertIsNone(marriage["marriage_year"])
        self.assertIsNone(marriage["marriage_place"])

    def test_same_id_twice(self):
        sql = "SELECT id, stable_id FROM persons WHERE is_placeholder=1 ORDER BY id"
        self.assertEqual(self.export("a.db").execute(sql).fetchall(), self.export("b.db").execute(sql).fetchall())

    def test_only_a_selection_that_needs_it_gets_one(self):
        self.assertEqual(self.ids(self.export(person_ids=[3, 4]), "persons"), {4})
        self.assertEqual(self.ids(self.export("b.db", person_ids=[1, 4]), "persons"), {1, 4})

    def test_mentions(self):
        out = self.export()
        self.assertEqual(out.execute("SELECT description FROM documents WHERE id=1").fetchone()[0],
                         "To ?, about @[Sample Otto](#pid-1).")
        self.assertEqual(out.execute("SELECT content FROM person_notes WHERE id=1").fetchone()[0],
                         "Raised by ?; see ?.")
        for text, clean in {
            "@[A [B] C](#pid-3)": "?", "[A](#pid-3)": "?", "[2] and [A](#people-1,3)": "[2] and ?",
            "[A](#people-1,2)": "[A](#people-1,2)", "[x](http://a.b)": "[x](http://a.b)",
        }.items():
            self.assertEqual(neutralise_mentions(text, lambda i: i == 3, lambda i: False), clean)


class TextDocumentBodies(SampleCase):
    """The body of a text document is a file, so the filter of the database does not reach it."""
    CLEAN = b"Dear ?, greetings from @[Sample Otto](#pid-1)."

    def bodies(self, data: bytes, start: str):
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            return [zf.read(n) for n in zf.namelist() if n.startswith(start)]

    def test_every_archive_loses_the_name_and_keeps_the_rest(self):
        info, original = {"id": "x", "name": "Sample"}, self.project / "documents" / "doc1.txt"
        before = original.read_bytes()
        self.assertIn(MARKER.encode(), before)
        for name, data, start in (
            ("zip", export_utils.create_project_zip(self.db, info, None).getvalue(), "documents/doc1.txt"),
            ("stream", b"".join(export_utils.stream_project_zip(self.db, info, None)), "documents/doc1.txt"),
            ("gedcom", gedcom_export.build_gedcom_zip(self.db, self.project / "documents").getvalue(), "media/doc_1_file1.txt"),
        ):
            with self.subTest(archive=name):
                self.assertEqual(self.bodies(data, start), [self.CLEAN])
        self.assertEqual(original.read_bytes(), before)

    def test_other_bytes_are_left_alone(self):
        docs = self.tmp / "documents"
        docs.mkdir()
        (docs / "doc1.txt").write_bytes(b"\xff one\r\n[A](#pid-3)\r\n")
        bodies = export_utils.text_document_bodies(self.export(), docs)
        self.assertEqual(bodies["doc1.txt"], b"\xff one\r\n?\r\n")

    def test_a_name_that_cannot_be_taken_out_stops_the_export(self):
        exported = self.export()
        with mock.patch.object(privacy, "neutralise_mentions", lambda text, *a: text):
            with self.assertRaisesRegex(PrivacyError, "text document"):
                export_utils.text_document_bodies(exported, self.project / "documents")


class NamedPhotos(SampleCase):
    def records(self, **sides):
        rules = {side: [{"rule": "images", "ids": ids}] for side, ids in sides.items()}
        return {side: share_filter.resolve_record_ids(rules, side) for side in ("include", "exclude")}

    def test_include_and_exclude(self):
        out = self.export(person_ids=[4], records=self.records(include=[sample.LANDSCAPE, sample.OTTO]))
        self.assertEqual(self.ids(out, "images"), {sample.CLARA, sample.LANDSCAPE, sample.OTTO})
        out = self.export("b.db", person_ids=EVERYONE, records=self.records(exclude=[sample.CLARA]))
        self.assertNotIn(sample.CLARA, self.ids(out, "images"))
        self.assertIn(sample.OTTO, self.ids(out, "images"))

    def test_private_stays_out_even_if_named(self):
        named = [sample.PRIVATE_PHOTO, sample.ITS_DUPLICATE, sample.ONLY_PRIVATE, sample.PRIVATE_COPY]
        out = self.export(person_ids=[4], records=self.records(include=named))
        self.assertEqual(self.ids(out, "images"), {sample.CLARA})


class Merging(SampleCase):
    def archive(self):
        return export_utils.create_project_zip(self.db, {"id": "x", "name": "Sample"}, None).getvalue()

    def snapshot(self, db, where="1=1"):
        conn = sqlite3.connect(db)
        try:
            return {t: conn.execute(f"SELECT * FROM {t} ORDER BY id").fetchall()
                    for t in ("persons", "relations")}
        finally:
            conn.close()

    def merge(self, data, db):
        incoming = merge_import.read_zip_db(data)
        conn = sqlite3.connect(db)
        conn.row_factory = sqlite3.Row
        people = [dict(r) for r in conn.execute("SELECT * FROM persons")]
        relations = [dict(r) for r in conn.execute("SELECT * FROM relations")]
        conn.close()
        preview = merge_import.build_merge_preview(incoming, people, relations)
        stats, self.rollback = merge_import.execute_merge(
            incoming, preview, db, db.parent / "documents", data,
            {"include_images": False, "merge_strategy": "incoming_priority"})
        return stats, preview

    def test_into_a_project_with_the_real_person(self):
        data = self.archive()
        self.edit()
        before = self.snapshot(self.db)
        stats, preview = self.merge(data, self.db)
        self.assertEqual(self.snapshot(self.db), before)
        self.assertEqual(stats["persons_created"], 0)
        match = next(r for r in preview if r["incoming_id"] == 3)
        self.assertEqual((match["merge_with_id"], match["is_placeholder"]), (3, True))

    def test_into_a_stranger_project_twice_then_the_real_people(self):
        data = self.archive()
        self.edit("DELETE FROM images")
        # An empty project: same schema, nobody in it.
        conn = sqlite3.connect(self.db)
        conn.execute("PRAGMA foreign_keys=OFF")
        for (table,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
            if table not in ("schema_version", "document_types"):
                conn.execute(f"DELETE FROM {table}")
        conn.commit()
        conn.close()
        self.merge(data, self.db)
        first = self.snapshot(self.db)
        self.assertEqual(len(first["persons"]), 14)
        conn = sqlite3.connect(self.db)
        self.addCleanup(conn.close)
        self.assertEqual(len(self.ids(conn, "persons", "is_placeholder=1 AND name IS NULL")), 3)
        self.merge(data, self.db)
        self.assertEqual(self.snapshot(self.db), first)

        # The sender opens them up: the "?" becomes the person, nobody is doubled.
        opened = self.tmp / "opened"
        opened.mkdir()
        src = sqlite3.connect(self.project / "photo_organizer.db")
        dst = sqlite3.connect(opened / "photo_organizer.db")
        src.backup(dst)
        src.close()
        dst.execute("UPDATE persons SET is_private=0")
        dst.commit()
        dst.close()
        full = export_utils.create_project_zip(
            opened / "photo_organizer.db", {"id": "x", "name": "S"}, None).getvalue()
        self.merge(full, self.db)
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM persons").fetchone(), (15,))
        self.assertEqual(self.ids(conn, "persons", "is_placeholder=1"), set())

    def empty(self):
        """A project with nobody in it."""
        self.edit()
        conn = sqlite3.connect(self.db)
        conn.execute("PRAGMA foreign_keys=OFF")
        for (table,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
            if table not in ("schema_version", "document_types"):
                conn.execute(f"DELETE FROM {table}")
        conn.commit()
        self.addCleanup(conn.close)
        return conn

    def test_undo_leaves_a_row_that_only_has_the_same_number(self):
        data = self.archive()
        conn = self.empty()
        conn.execute("INSERT INTO persons (id, stable_id, name) VALUES (900, 'own', 'Own Olga')")
        conn.commit()
        self.merge(data, self.db)
        highest, source = conn.execute("SELECT MAX(id), source_id FROM citations").fetchone()
        conn.execute("DELETE FROM citations WHERE id = ?", (highest,))
        conn.execute("INSERT INTO citations (source_id, person_id, fact) VALUES (?, 900, 'birth')", (source,))
        conn.commit()
        self.assertEqual(self.ids(conn, "citations", "person_id = 900"), {highest}, "SQLite gives the number out again")
        gedcom_import.store_rollback(self.db, self.rollback)
        gedcom_import.execute_rollback(self.db, self.db.parent / "documents")
        self.assertEqual(self.ids(conn, "citations"), {highest})
        self.assertEqual(self.ids(conn, "persons"), {900})

    def test_an_undo_that_failed_can_be_tried_again(self):
        self.edit("DELETE FROM citations WHERE id = 1")
        text = self.tmp / "away" / "letter.txt"
        gedcom_import.store_rollback(self.db, {
            "deleted_rows": [("citations", 1, {"id": 1, "source_id": 1, "person_id": 1, "fact": "birth"})],
            "updated_files": [{"path": str(text), "before": b"Dear Otto"}]})
        with self.assertRaises(FileNotFoundError):
            gedcom_import.execute_rollback(self.db, self.tmp)
        text.parent.mkdir()
        gedcom_import.execute_rollback(self.db, self.tmp)
        self.assertEqual(text.read_bytes(), b"Dear Otto")
        conn = sqlite3.connect(self.db)
        self.addCleanup(conn.close)
        self.assertEqual(self.ids(conn, "citations", "id = 1"), {1})

    def test_import_as_a_new_project(self):
        target = self.tmp / "imported"
        target.mkdir()
        info = export_utils.import_project_zip(self.archive(), target)
        conn = sqlite3.connect(target / info["id"] / "photo_organizer.db")
        self.addCleanup(conn.close)
        self.assertEqual(self.ids(conn, "persons", "is_placeholder=1"), sample.PLACEHOLDERS)


if __name__ == "__main__":
    unittest.main()
