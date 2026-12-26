"""Three versions of the invented family, compared completely and put together again."""

import hashlib
import json
import re
import shutil
import sqlite3
import sys
import tempfile
import unittest
import unittest.mock
from collections import Counter
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from backend import positions, pull_compare, tree_apply, tree_compare as c
from backend.database import Base
from test_backend import Server

OTTO, HILDA, CLARA, ROSA, EMIL, FRIDA, JONAS, KARLA, LEO = 1, 2, 4, 5, 6, 9, 13, 14, 15


def dump(conn: sqlite3.Connection, files: Path) -> dict[str, Counter]:
    """What a tree says, column by column and without `tree_compare`: every table of the
    comparison, numbers replaced by what they point at. Of clusters only whose they are."""
    def rows(sql):
        cur = conn.execute(sql)
        names = [d[0] for d in cur.description]
        return [dict(zip(names, r)) for r in cur]

    ids = {t: {r["id"]: r["stable_id"] for r in rows(f"SELECT id, stable_id FROM {t}")}
           for t in ("persons", "relations", "images", "events", "documents", "person_notes", "sources")}
    ids["faces"] = {r["id"]: f"{ids['images'][r['image_id']]} {r['bbox_json']}" for r in rows("SELECT * FROM faces")}
    ids["clusters"] = {r["id"]: ids["persons"].get(r["person_id"]) for r in rows("SELECT * FROM clusters")}
    ids["document_notes"] = {r["id"]: f"{ids['documents'][r['document_id']]} {r['content']}"
                             for r in rows("SELECT * FROM document_notes")}
    out = {}
    for table in c.READ:
        if table == "clusters":
            continue
        to = {f["from"]: f["table"] for f in rows(f"PRAGMA foreign_key_list({table})")}
        if table == "persons":
            to["thumbnail_face_id"] = "faces"
        said = []
        for row in rows(f"SELECT * FROM {table}"):
            for column in ("id", "updated_at", "root_id", "rel_path", "source_path"):
                row.pop(column, None)
            for column, target in to.items():
                if column in row:
                    row[column] = ids[target].get(row[column])
            for column, value in row.items():
                if isinstance(value, str) and "](#" in value:
                    row[column] = re.sub(r"#(pid|doc)-(\d+)", lambda m: "#" + str(
                        ids["persons" if m[1] == "pid" else "documents"].get(int(m[2]))), value)
            if table == "documents" and row["is_text"]:
                text = (files / row.pop("stored_name")).read_text(encoding="utf-8")
                row["body"] = re.sub(r"#pid-(\d+)", lambda m: "#" + str(ids["persons"].get(int(m[1]))), text)
            said.append(json.dumps(row, sort_keys=True, default=repr))
        out[table] = Counter(said)
    return out


def open_to_all(db: sqlite3.Connection) -> None:
    for table in Base.metadata.sorted_tables:
        if "is_private" in table.columns:
            db.execute(f"UPDATE {table.name} SET is_private = 0")


class TreeCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.folder)
        project = sample.build(cls.folder)
        cls.docs = cls.folder / "files"
        cls.docs.mkdir()
        cls.start = cls.folder / "start.db"
        with closing(sqlite3.connect(project / "photo_organizer.db")) as db, closing(sqlite3.connect(cls.start)) as out:
            open_to_all(db)
            cls.by_content(db, project / "documents")
            # A scanned letter of two pages beside the texts, and one of everything the family lacks.
            db.execute("""INSERT INTO documents (id, stable_id, person_id, stored_name, filename, mime_type, title,
                doc_type, date, year, is_text, is_private) VALUES (6, 'scan', 1, ?, 'front.jpg', 'image/jpeg',
                'Scan', 'letter', '1890-05', 1890, 0, 0)""", (cls.store(b"front", ".jpg"),))
            db.execute("INSERT INTO document_files (id, document_id, stored_name, filename, mime_type, sort_order) "
                       "VALUES (9, 6, ?, 'back.jpg', 'image/jpeg', 1)", (cls.store(b"back", ".jpg"),))
            db.execute("INSERT INTO document_persons VALUES (6, 1, NULL)")
            db.execute("INSERT INTO document_note_citations (note_id, source_id, marker) VALUES (1, 1, 1)")
            db.execute("INSERT INTO event_description_citations (event_id, source_id, marker) VALUES (1, 1, 1)")
            db.commit()
            db.backup(out)

    @classmethod
    def by_content(cls, db, documents: Path):
        """Names the files of a project as the hub does."""
        for table in ("documents", "document_files"):
            for number, name in db.execute(f"SELECT id, stored_name FROM {table}").fetchall():
                db.execute(f"UPDATE {table} SET stored_name = ? WHERE id = ?",
                           (cls.store((documents / name).read_bytes(), Path(name).suffix), number))

    @classmethod
    def store(cls, content: bytes, ending: str) -> str:
        name = hashlib.sha256(content).hexdigest() + ending
        (cls.docs / name).write_bytes(content)
        return name

    def setUp(self):
        self.files = tree_apply.Files(self.docs)
        self.base, self.draft, self.live = (self.copy() for _ in range(3))

    def copy(self) -> sqlite3.Connection:
        conn = sqlite3.connect(":memory:")
        self.addCleanup(conn.close)
        with closing(sqlite3.connect(self.start)) as start:
            start.backup(conn)
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def change(self, conn, *statements):
        for sql in statements:
            conn.execute(*((sql,) if isinstance(sql, str) else sql))
            if "occupation" in str(sql):        # as the app does it: the list and the column say the same
                positions.settle(conn)
        conn.commit()

    def theirs(self, *statements):
        self.change(self.draft, *statements)

    def mine(self, *statements):
        self.change(self.live, *statements)

    def trees(self):
        base = tree_apply.read(self.base, self.files)
        return base, tree_apply.read(self.draft, self.files, base), tree_apply.read(self.live, self.files, base)

    def items(self):
        return c.compare(*self.trees())

    def one(self, kind, action=None, field=None):
        found = [i for i in self.items() if i.kind == kind and action in (None, i.action) and field in (None, i.field)]
        self.assertEqual(len(found), 1, found)
        return found[0]

    def apply(self, choices):
        base, theirs, _ = self.trees()
        return tree_apply.apply(self.live, base, theirs, choices, self.files)

    def take(self, *items, how=c.TAKE):
        return self.apply({i.id: how for i in items})

    def reasons(self, outcome):
        return {r.id: r.reason for r in outcome.refused}

    def value(self, sql, conn=None):
        return (conn or self.live).execute(sql).fetchone()

    def same(self, a, b):
        self.maxDiff = None
        a, b = dump(a, self.docs), dump(b, self.docs)
        for table in a:
            self.assertEqual(a[table], b[table], table)


# One of each kind of record: how it is added, changed and deleted. `None`: it has nothing to change.
PLAIN = {
    "persons": ("INSERT INTO persons (stable_id, name, first_name, last_name, birth_date, birth_year) "
                "VALUES ('nora', 'Sample Nora', 'Nora', 'Sample', '1901-02', 1901)",
                "UPDATE persons SET occupation = 'beekeeper' WHERE id = 4", "DELETE FROM persons WHERE id = 90"),
    "relations": ("INSERT INTO relations (stable_id, type, person_a_id, person_b_id) VALUES ('r', 'spouse', 6, 9)",
                  "UPDATE relations SET marriage_place = 'Newtown' WHERE id = 10",
                  "DELETE FROM relations WHERE id = 12"),
    "images": ("INSERT INTO images (stable_id, path, mtime, exif_date, scan_status) VALUES ('p', 'p/x.jpg', 1, "
               "'1950-01-01 00:00:00.000000', 'done')",
               "UPDATE images SET exif_date = '1951-01-01 00:00:00.000000' WHERE id = 8",
               "DELETE FROM images WHERE id = 5"),
    "faces": ("INSERT INTO faces (image_id, bbox_json, embedding, det_score, cluster_id) VALUES (8, '[5,5,9,9]', x'', 1, 3)",
              "UPDATE faces SET cluster_id = 3 WHERE id = 7", "DELETE FROM faces WHERE id = 2"),
    "events": ("INSERT INTO events (stable_id, event_type, title, year) VALUES ('e', 'custom', 'Harvest', 1900)",
               "UPDATE events SET place = 'Newtown' WHERE id = 1", "DELETE FROM events WHERE id = 90"),
    "event_persons": ("INSERT INTO event_persons (event_id, person_id, role, featured) VALUES (1, 6, 'participant', 0)",
                      "UPDATE event_persons SET role = 'host' WHERE event_id = 1 AND person_id = 2",
                      "DELETE FROM event_persons WHERE event_id = 1 AND person_id = 1"),
    "event_images": ("INSERT INTO event_images (event_id, image_id) VALUES (1, 8)", None,
                     "DELETE FROM event_images WHERE event_id = 1 AND image_id = 1"),
    "document_types": ("INSERT INTO document_types (key, label, sort_order) VALUES ('diary', 'Diary', 70)",
                       "UPDATE document_types SET label = 'Letters' WHERE key = 'letter'",
                       "DELETE FROM document_types WHERE key = 'photo'"),
    "documents": ("INSERT INTO documents (stable_id, stored_name, filename, title, is_text) "
                  "VALUES ('d', '-', 'd.pdf', 'Deed', 0)",
                  "UPDATE documents SET date = '1891', year = 1891 WHERE id = 6",
                  "DELETE FROM documents WHERE id = 90"),
    "document_files": ("INSERT INTO document_files (document_id, stored_name, filename, sort_order) "
                       "VALUES (6, 'z.jpg', 'z.jpg', 2)",
                       "UPDATE document_files SET sort_order = 5 WHERE id = 9",
                       "DELETE FROM document_files WHERE id = 1"),
    "document_persons": ("INSERT INTO document_persons VALUES (6, 6, NULL)",
                         "UPDATE document_persons SET role = 'author' WHERE document_id = 6",
                         "DELETE FROM document_persons WHERE document_id = 4 AND person_id = 4"),
    "document_images": ("INSERT INTO document_images (document_id, image_id, sort_order) VALUES (1, 8, 2)",
                        "UPDATE document_images SET caption = 'At home' WHERE document_id = 1",
                        "DELETE FROM document_images WHERE document_id = 1"),
    "document_notes": ("INSERT INTO document_notes (document_id, content, sort_order) VALUES (6, 'Hard to read', 0)",
                       "UPDATE document_notes SET content = 'Read again [1]' WHERE id = 1",
                       "DELETE FROM document_notes WHERE id = 90"),
    "person_notes": ("INSERT INTO person_notes (stable_id, person_id, content, sort_order) VALUES ('n', 6, 'A miller', 0)",
                     "UPDATE person_notes SET content = 'Told anew [1]' WHERE id = 1",
                     "DELETE FROM person_notes WHERE id = 90"),
    "sources": ("INSERT INTO sources (stable_id, title) VALUES ('s', 'Census')",
                "UPDATE sources SET author = 'A clerk' WHERE id = 1", "DELETE FROM sources WHERE id = 90"),
    "citations": ("INSERT INTO citations (source_id, person_id, fact) VALUES (1, 6, 'birth')",
                  "UPDATE citations SET detail = 'page 4' WHERE id = 1", "DELETE FROM citations WHERE id = 1"),
}
# A record nothing hangs on, for the deletions of 90 above.
SPARE = {
    "persons": "INSERT INTO persons (id, stable_id, name, first_name, last_name) VALUES (90, 'x', 'Example Una', 'Una', 'Example')",
    "events": "INSERT INTO events (id, stable_id, event_type, title) VALUES (90, 'x', 'custom', 'Spare')",
    "documents": "INSERT INTO documents (id, stable_id, stored_name, filename, title) VALUES (90, 'x', '-', 'x', 'Spare')",
    "document_notes": "INSERT INTO document_notes (id, document_id, content, sort_order) VALUES (90, 1, 'Spare', 1)",
    "person_notes": "INSERT INTO person_notes (id, stable_id, person_id, content, sort_order) VALUES (90, 'x', 4, 'Spare', 1)",
    "sources": "INSERT INTO sources (id, stable_id, title) VALUES (90, 'x', 'Spare')",
}
# What live did to the record that PLAIN deletes or changes, for a conflict.
ALSO = {
    "persons": "UPDATE persons SET occupation = 'miller', nickname = 'Q' WHERE id IN (4, 90)",
    "relations": "UPDATE relations SET marriage_place = 'Oldtown', marriage_year = 1 WHERE id IN (10, 12)",
    "images": "UPDATE images SET exif_date = '1949-01-01 00:00:00.000000' WHERE id IN (5, 8)",
    "faces": "UPDATE faces SET cluster_id = 6 WHERE id IN (2, 7)",
    "events": "UPDATE events SET place = 'Oldtown' WHERE id IN (1, 90)",
    "event_persons": "UPDATE event_persons SET role = 'guest' WHERE event_id = 1",
    "document_types": "UPDATE document_types SET label = 'Mine' WHERE key IN ('letter', 'photo')",
    "documents": "UPDATE documents SET date = '1880', year = 1880 WHERE id IN (6, 90)",
    "document_files": "UPDATE document_files SET sort_order = 7 WHERE id IN (1, 9)",
    "document_persons": "UPDATE document_persons SET role = 'owner' WHERE document_id IN (4, 6)",
    "document_images": "UPDATE document_images SET caption = 'Mine' WHERE document_id = 1",
    "document_notes": "UPDATE document_notes SET content = 'Mine' WHERE id IN (1, 90)",
    "person_notes": "UPDATE person_notes SET content = 'Mine' WHERE id IN (1, 90)",
    "sources": "UPDATE sources SET author = 'Mine' WHERE id IN (1, 90)",
    "citations": "UPDATE citations SET detail = 'mine' WHERE id = 1",
}
NOTHING_TO_CHANGE = {"event_images"}


class EveryKind(TreeCase):
    def setUp(self):
        super().setUp()
        for conn in (self.base, self.draft, self.live):
            self.change(conn, *SPARE.values())

    def restart(self):
        """The three trees as at the start."""
        for conn in (self.base, self.draft, self.live):
            with closing(sqlite3.connect(self.start)) as start:
                start.backup(conn)
            self.change(conn, *SPARE.values())

    def test_the_lists_name_every_kind(self):
        self.assertEqual(set(PLAIN), set(c.KINDS))
        self.assertEqual(set(ALSO) | NOTHING_TO_CHANGE, set(c.KINDS))

    def test_new_changed_and_deleted(self):
        for kind, statements in PLAIN.items():
            for action, sql in zip((c.NEW, c.CHANGED, c.DELETED), statements):
                if sql is None:
                    self.assertIn(kind, NOTHING_TO_CHANGE)
                    continue
                with self.subTest(kind, action=action):
                    self.restart()
                    before = list(self.live.iterdump())
                    self.theirs(sql)
                    item = self.one(kind, action)
                    self.assertEqual(self.items(), [item])
                    self.assertFalse(item.conflict)
                    self.apply({})
                    self.assertEqual(list(self.live.iterdump()), before)
                    outcome = self.take(item)
                    self.assertEqual(outcome.refused, [])
                    self.same(self.live, self.draft)
                    self.assertEqual(self.items(), [])

    def test_changed_on_both_sides(self):
        for kind, mine in ALSO.items():
            for action, sql in ((c.CHANGED, PLAIN[kind][1]), (c.DELETED, PLAIN[kind][2])):
                with self.subTest(kind, action=action):
                    self.restart()
                    self.theirs(sql)
                    self.mine(mine)
                    item = self.one(kind, action)
                    self.assertTrue(item.conflict)
                    before = list(self.live.iterdump())
                    self.assertEqual(self.reasons(self.take(item)), {item.id: c.UNDECIDED})
                    self.take(item, how=c.MINE)
                    self.assertEqual(list(self.live.iterdump()), before)
                    outcome = self.take(item, how=c.THEIRS)
                    self.assertEqual([i.id for i in outcome.applied], [item.id])
                    self.assertEqual(self.items(), [])

    def test_deleted_here_and_changed_there(self):
        for kind, (_, change, delete) in PLAIN.items():
            if change is None:
                continue
            with self.subTest(kind):
                self.restart()
                # The same record: the one that is changed.
                key = change.partition(" WHERE ")[2]
                self.theirs(change)
                rows = [tuple(r) for r in self.draft.execute(f"SELECT * FROM {kind} WHERE {key}")]
                self.mine(*self.without(kind, key))
                items = [i for i in self.items() if i.kind == kind]
                self.assertEqual([(i.action, i.conflict) for i in items], [(c.RESTORED, True)])
                outcome = self.take(*items, how=c.THEIRS)
                self.assertEqual(outcome.refused, [])
                self.assertEqual(len(rows), self.value(f"SELECT COUNT(*) FROM {kind} WHERE {key}")[0])
                self.same(self.live, self.draft)

    def without(self, kind, key):
        """Deletes a record of the invented family with everything that hangs on it."""
        id_of = f"(SELECT id FROM {kind} WHERE {key})" if kind != "document_persons" else ""
        yield from {
            "persons": [f"DELETE FROM {t} WHERE {w}" for t, w in (
                ("citations", "person_id = 4"), ("person_subclusters", "person_id = 4"),
                ("note_citations", "note_id IN (SELECT id FROM person_notes WHERE person_id = 4)"),
                ("person_notes", "person_id = 4"), ("event_persons", "person_id = 4"),
                ("document_persons", "person_id = 4"), ("relations", "person_a_id = 4 OR person_b_id = 4"))]
            + ["UPDATE clusters SET person_id = NULL WHERE person_id = 4",
               "UPDATE documents SET person_id = 3 WHERE id = 4", "UPDATE documents SET person_id = NULL WHERE person_id = 4"],
            "images": ["UPDATE persons SET thumbnail_face_id = NULL WHERE id = 1", "DELETE FROM faces WHERE image_id = 8"],
            "events": [f"DELETE FROM {t} WHERE event_id = 1" for t in
                       ("event_persons", "event_images", "event_description_citations")],
            "document_persons": ["UPDATE documents SET person_id = NULL WHERE id = 6"],
            "documents": [f"DELETE FROM {t} WHERE document_id = 6" for t in ("document_files", "document_persons")],
            "document_notes": [f"DELETE FROM document_note_citations WHERE note_id IN {id_of}"],
            "person_notes": [f"DELETE FROM note_citations WHERE note_id IN {id_of}"],
            "sources": [f"DELETE FROM {t} WHERE source_id = 1" for t in ("citations", *c.MARKS)],
            "faces": ["UPDATE persons SET thumbnail_face_id = NULL WHERE thumbnail_face_id = 7"],
        }.get(kind, [])
        yield f"DELETE FROM {kind} WHERE {key}"


class Together(TreeCase):
    """Everything at once, and what depends on what."""

    EVERYTHING = [sql for kind in PLAIN for sql in PLAIN[kind] if sql and " 90" not in sql]

    def big_draft(self):
        self.theirs(
            *self.EVERYTHING,
            # Somebody new with everything that can hang on them.
            "INSERT INTO persons (id, stable_id, name, first_name, last_name, notes) "
            "VALUES (50, 'ada', 'Sample Ada', 'Ada', 'Sample', 'Child of @[Clara](#pid-4)')",
            "INSERT INTO relations (stable_id, type, person_a_id, person_b_id) VALUES ('ada1', 'parent', 4, 50)",
            "INSERT INTO images (id, stable_id, path, mtime, scan_status) VALUES (50, 'ph', 'ph/x.jpg', 1, 'done')",
            "INSERT INTO clusters (id, label, person_id) VALUES (50, 50, 50)",
            "INSERT INTO faces (id, image_id, bbox_json, embedding, det_score, cluster_id) VALUES (50, 50, '[1,2,3,4]', x'00', 1, 50)",
            "UPDATE persons SET thumbnail_face_id = 50 WHERE id = 50",
            "INSERT INTO sources (id, stable_id, title, document_id, event_id) VALUES (50, 'src', 'Memoir', 1, 1)",
            "INSERT INTO citations (source_id, person_id, relation_id, fact) VALUES (50, 50, NULL, 'birth')",
            "INSERT INTO person_notes (id, stable_id, person_id, content, sort_order) VALUES (50, 'nt', 50, 'See [1]', 0)",
            "INSERT INTO note_citations (note_id, source_id, marker) VALUES (50, 50, 1)",
            "UPDATE document_description_citations SET source_id = 50 WHERE document_id = 1",
            "INSERT INTO document_citations (document_id, source_id, marker, custom_label) VALUES (1, NULL, 2, 'Hearsay')",
            ("UPDATE documents SET stored_name = ? WHERE id = 1",
             (self.store(b"Dear @[Ada](#pid-50) and @[Otto](#pid-1) [2]", ".md"),)),
            "UPDATE persons SET hidden_auto_events = '[\"birth\"]', middle_name = 'Maria', name = 'Sample Clara Maria' WHERE id = 4",
            # And somebody who goes, with what the app does then.
            "DELETE FROM citations WHERE person_id = 11 OR relation_id = 17",
            "DELETE FROM relations WHERE person_a_id = 11 OR person_b_id = 11",
            "DELETE FROM persons WHERE id = 11")

    def test_everything_gives_their_tree(self):
        self.big_draft()
        items = self.items()
        self.assertFalse([i for i in items if i.conflict])
        outcome = self.take(*items)
        self.assertEqual((outcome.refused, outcome.without), ([], []))
        self.same(self.live, self.draft)
        self.assertEqual(self.items(), [])

    def test_nothing_leaves_live_as_it_is(self):
        self.big_draft()
        before = list(self.live.iterdump())
        self.assertEqual(self.apply({}).applied, [])
        self.assertEqual(list(self.live.iterdump()), before)

    def test_each_one_alone_or_refused_for_a_reason(self):
        """Any single item gives a sound tree, or is refused because it needs another."""
        self.big_draft()
        base, theirs, _ = self.trees()
        for item in self.items():
            with self.subTest(item.kind, action=item.action, field=item.field):
                conn = self.copy()
                outcome = tree_apply.apply(conn, base, theirs, {item.id: c.TAKE}, self.files)
                self.assertEqual(self.reasons(outcome), {item.id: c.NEEDS} if item.needs else {})
                self.assertIsNone(conn.execute("PRAGMA foreign_key_check").fetchone())

    def test_new_numbers_never_mix_people_up(self):
        self.theirs("INSERT INTO persons (id, stable_id, name) VALUES (50, 'ada', 'Ada')",
                    "UPDATE persons SET notes = 'Knew @[Ada](#pid-50)' WHERE id = 9")
        self.mine("INSERT INTO persons (id, stable_id, name) VALUES (50, 'bea', 'Bea')")
        self.take(*self.items())
        (number,) = self.value("SELECT id FROM persons WHERE stable_id = 'ada'")
        self.assertNotEqual(number, 50)
        self.assertEqual(self.value("SELECT notes FROM persons WHERE id = 9"), (f"Knew @[Ada](#pid-{number})",))

    def test_a_new_person_refused_takes_along_what_hangs_on_them(self):
        self.big_draft()
        items = self.items()
        ada = next(i for i in items if i.key == ("persons", "ada"))
        outcome = self.take(*(i for i in items if i is not ada))
        refused = {(i.kind, i.field) for i in items if i.id in self.reasons(outcome)}
        self.assertEqual(refused, {("relations", None), ("faces", None), ("citations", None),
                                   ("person_notes", None), ("documents", "body"), ("documents", "body_sources")})
        self.assertEqual({r.reason for r in outcome.refused}, {c.NEEDS})
        relation = next(i for i in items if i.key == ("relations", "ada1"))
        self.assertEqual(next(r.because for r in outcome.refused if r.id == relation.id), (ada.id,))
        self.assertIsNone(self.value("SELECT 1 FROM relations WHERE stable_id = 'ada1'"))

    def test_a_new_person_without_the_photo_of_their_portrait(self):
        self.big_draft()
        items = self.items()
        photo = next(i for i in items if i.key == ("images", "ph"))
        outcome = self.take(*(i for i in items if i is not photo))
        ada = next(i for i in items if i.key == ("persons", "ada"))
        self.assertEqual(outcome.without, [(ada.id, "portrait")])
        self.assertEqual(self.value("SELECT name, thumbnail_face_id FROM persons WHERE stable_id = 'ada'"), ("Sample Ada", None))

    def test_a_text_and_its_citations_go_together(self):
        self.theirs("UPDATE person_notes SET content = 'Now [1] and [2]' WHERE id = 1",
                    "INSERT INTO note_citations (note_id, source_id, marker) VALUES (1, 3, 2)")
        text, marks = self.one("person_notes", field="content"), self.one("person_notes", field="content_sources")
        self.assertEqual(self.reasons(self.take(text)), {text.id: c.NEEDS})
        self.assertEqual(self.take(text, marks).refused, [])
        self.same(self.live, self.draft)

    def test_a_page_that_became_the_first_one(self):
        back = self.store(b"back", ".jpg")
        self.theirs(("UPDATE documents SET stored_name = ?, filename = 'back.jpg' WHERE id = 6", (back,)),
                    "DELETE FROM document_files WHERE id = 9")
        first, page = self.one("documents"), self.one("document_files")
        for alone in (first, page):
            self.assertEqual(self.reasons(self.take(alone)), {alone.id: c.NEEDS})
        self.take(first, page)
        self.same(self.live, self.draft)

    def test_both_added_different_things(self):
        self.theirs("INSERT INTO document_notes (id, document_id, content, sort_order) VALUES (30, 6, 'theirs', 0)",
                    "INSERT INTO event_persons (event_id, person_id, role, featured) VALUES (1, 6, 'participant', 0)")
        self.mine("INSERT INTO document_notes (id, document_id, content, sort_order) VALUES (30, 6, 'mine', 0)",
                  "INSERT INTO event_persons (event_id, person_id, role, featured) VALUES (1, 9, 'participant', 0)")
        items = self.items()
        self.assertEqual({(i.kind, i.action, i.conflict) for i in items},
                         {("document_notes", c.NEW, False), ("event_persons", c.NEW, False)})
        self.take(*items)
        self.assertEqual({r[0] for r in self.live.execute("SELECT content FROM document_notes WHERE document_id = 6")},
                         {"mine", "theirs"})
        self.assertEqual({r[0] for r in self.live.execute("SELECT person_id FROM event_persons WHERE event_id = 1")},
                         {1, 2, 3, 6, 9})

    def test_the_same_change_on_both_sides_is_none(self):
        for conn in (self.draft, self.live):
            self.change(conn, *self.EVERYTHING)
        self.assertEqual(self.items(), [])

    def test_another_value_in_a_conflict(self):
        self.theirs("UPDATE persons SET birth_date = '1911-01-02', birth_year = 1911 WHERE id = 4")
        self.mine("UPDATE persons SET birth_date = '1912', birth_year = 1912 WHERE id = 4")
        item = self.one("persons")
        self.assertEqual((item.base, item.old, item.new, item.conflict), ("1910", "1912", "1911-01-02", True))
        self.apply({item.id: {"value": "1913-04"}})
        self.assertEqual(self.value("SELECT birth_date, birth_year FROM persons WHERE id = 4"), ("1913-04", 1913))
        with self.assertRaises(ValueError):
            self.apply({self.one("persons").id: {"value": 7}})

    def test_an_outdated_item_is_refused(self):
        self.theirs("UPDATE persons SET occupation = 'beekeeper' WHERE id = 4")
        shown = self.one("persons")
        self.mine("UPDATE persons SET occupation = 'miller' WHERE id = 4")
        self.assertEqual(self.reasons(self.take(shown, how=c.THEIRS)), {shown.id: c.OUTDATED})
        self.assertEqual(self.value("SELECT occupation FROM persons WHERE id = 4"), ("miller",))

    def test_a_name_follows_its_parts(self):
        self.theirs("UPDATE persons SET last_name = 'Newname', name = 'Newname Clara' WHERE id = 4")
        self.mine("UPDATE persons SET first_name = 'Klara', name = 'Sample Klara' WHERE id = 4")
        self.take(*self.items())
        self.assertEqual(self.value("SELECT name FROM persons WHERE id = 4"), ("Newname Klara",))

    def test_a_mention_of_somebody_who_is_in_neither_tree(self):
        add = "INSERT INTO persons (id, stable_id, name, first_name) VALUES (80, 'una', 'Una', 'Una')"
        self.change(self.base, add)
        self.theirs(add, "UPDATE persons SET notes = 'A friend of [Una](#pid-80)' WHERE id = 6", "DELETE FROM persons WHERE id = 80")
        change = self.one("persons", c.CHANGED, "notes")
        self.assertEqual(change.new, "A friend of [Una](#pid-0)")
        self.take(change)
        self.assertEqual(self.items(), [])

    def test_a_mention_in_a_name(self):
        self.theirs("UPDATE persons SET title = '@[x](#pid-1)', name = '@[x](#pid-1) Sample Clara' WHERE id = 4")
        self.take(*self.items())
        self.same(self.live, self.draft)

    def test_an_error_in_the_middle_changes_nothing(self):
        self.big_draft()
        before = list(self.live.iterdump())
        with unittest.mock.patch.object(tree_apply._Writer, "_group_faces", side_effect=OSError):
            with self.assertRaises(OSError):
                self.take(*self.items())
        self.assertFalse(self.live.in_transaction)
        self.assertEqual(list(self.live.iterdump()), before)

    def test_a_result_that_is_not_as_it_should_be_is_not_kept(self):
        self.theirs(PLAIN["faces"][1])
        before = list(self.live.iterdump())
        with unittest.mock.patch.object(tree_apply._Writer, "_group_faces"):
            with self.assertRaises(RuntimeError):
                self.take(*self.items())
        self.assertEqual(list(self.live.iterdump()), before)


class Deleting(TreeCase):
    GUSTAV_GONE = ("DELETE FROM citations WHERE person_id = 11 OR relation_id = 17",
                   "DELETE FROM relations WHERE person_a_id = 11 OR person_b_id = 11", "DELETE FROM persons WHERE id = 11")

    def test_one_item_says_what_goes_along(self):
        self.theirs(*self.GUSTAV_GONE)
        item = self.one("persons", c.DELETED)
        self.assertEqual(self.items(), [item])
        self.assertEqual(Counter(kind for kind, _ in item.along), {"relations": 2, "citations": 1})
        self.take(item)
        self.same(self.live, self.draft)

    def test_something_new_here_hangs_on_it(self):
        self.theirs(*self.GUSTAV_GONE)
        self.mine("INSERT INTO person_notes (stable_id, person_id, content, sort_order) VALUES ('new', 11, 'Found', 0)")
        item = self.one("persons", c.DELETED)
        self.assertTrue(item.conflict)
        self.assertIn(("person_notes", "new"), item.along)
        self.assertEqual(self.reasons(self.take(item)), {item.id: c.UNDECIDED})
        self.take(item, how=c.THEIRS)
        self.assertIsNone(self.value("SELECT 1 FROM person_notes WHERE stable_id = 'new'"))

    def test_a_new_mention_here_is_a_conflict(self):
        self.theirs(*self.GUSTAV_GONE)
        self.mine("UPDATE persons SET notes = 'Met @[Gustav](#pid-11)' WHERE id = 9")
        self.assertTrue(self.one("persons", c.DELETED).conflict)

    def test_a_document_goes_to_somebody_else_first(self):
        self.theirs("DELETE FROM document_persons WHERE document_id = 4 AND person_id = 3",
                    "UPDATE documents SET person_id = 4 WHERE id = 4")
        self.take(*self.items())
        self.assertEqual(self.value("SELECT person_id FROM documents WHERE id = 4"), (4,))
        self.same(self.live, self.draft)

    def test_people_put_together_there(self):
        """Ida's marriage is moved to Frida and Ida is deleted: the marriage is not lost with her."""
        self.theirs("UPDATE relations SET person_b_id = 9 WHERE id = 17", "DELETE FROM persons WHERE id = 12")
        moved, gone = self.one("relations"), self.one("persons", c.DELETED)
        self.assertEqual((gone.along, gone.needs), ((), (moved.id,)))
        self.assertEqual(self.reasons(self.take(gone)), {gone.id: c.NEEDS})
        self.take(gone, moved)
        self.same(self.live, self.draft)

    def test_a_deleted_photo_or_source_leaves_the_rest(self):
        self.theirs("UPDATE persons SET thumbnail_face_id = NULL WHERE id = 1", "DELETE FROM faces WHERE image_id = 8",
                    "DELETE FROM images WHERE id = 8", "DELETE FROM note_citations WHERE source_id = 3",
                    "DELETE FROM sources WHERE id = 3",
                    "UPDATE images SET duplicate_of = NULL, scan_status = 'pending' WHERE duplicate_of = 6",
                    "UPDATE persons SET thumbnail_face_id = NULL WHERE id = 4",
                    *(f"DELETE FROM {t} WHERE image_id = 6" for t in ("faces", "document_images", "event_images")),
                    "DELETE FROM images WHERE id = 6")
        self.assertEqual({(i.kind, i.action) for i in self.items()}, {("images", c.DELETED), ("sources", c.DELETED)})
        self.take(*self.items())
        self.same(self.live, self.draft)

    def test_somebody_deleted_here_whom_they_need(self):
        self.mine(*self.GUSTAV_GONE)
        self.theirs("INSERT INTO person_notes (stable_id, person_id, content, sort_order) VALUES ('new', 11, 'Found', 0)")
        note, person = self.one("person_notes"), self.one("persons")
        self.assertEqual((person.action, person.conflict, note.needs), (c.RESTORED, True, (person.id,)))
        self.assertEqual(self.reasons(self.take(note)), {note.id: c.NEEDS})
        self.apply({note.id: c.TAKE, person.id: c.THEIRS})
        self.same(self.live, self.draft)        # with his marriage and his parent

    def test_a_number_used_again_here(self):
        """Leo was deleted here and somebody new got his number. Bringing him back mixes nobody up."""
        self.mine("DELETE FROM relations WHERE person_b_id = 15", "DELETE FROM persons WHERE id = 15",
                  "INSERT INTO persons (id, stable_id, name) VALUES (15, 'other', 'Other')")
        self.theirs("UPDATE persons SET occupation = 'smith' WHERE id = 15")
        self.take(self.one("persons"), how=c.THEIRS)
        self.assertEqual(self.value("SELECT name FROM persons WHERE id = 15"), ("Other",))
        (number,) = self.value("SELECT id FROM persons WHERE occupation = 'smith'")
        self.assertEqual(self.value(f"SELECT COUNT(*) FROM relations WHERE person_b_id = {number}"), (2,))


class Impossible(TreeCase):
    def refused(self, *statements, mine=()):
        self.theirs(*statements)
        self.mine(*mine)
        items = self.items()
        outcome = self.apply({i.id: c.THEIRS for i in items})
        self.assertIsNone(self.value("PRAGMA foreign_key_check"))
        return self.reasons(outcome), {i.record: i.id for i in items}

    @staticmethod
    def parent(name, a, b, kind="parent"):
        return f"INSERT INTO relations (stable_id, type, person_a_id, person_b_id) VALUES ('{name}', '{kind}', {a}, {b})"

    def test_a_parent_loop(self):
        reasons, ids = self.refused(self.parent("loop", 15, 1))
        self.assertEqual(reasons, {ids["loop"]: c.LOOP})

    def test_a_loop_that_only_both_changes_make(self):
        reasons, ids = self.refused(self.parent("a", 9, 12), mine=[self.parent("b", 12, 6)])
        self.assertEqual(reasons, {ids["a"]: c.LOOP})

    def test_a_loop_because_a_deletion_was_refused(self):
        self.theirs("DELETE FROM relations WHERE id = 11", self.parent("turned", 15, 13))
        turned = self.one("relations", c.NEW)
        self.assertEqual(self.reasons(self.take(turned)), {turned.id: c.LOOP})
        self.assertEqual(self.take(*self.items()).refused, [])

    def test_with_oneself_twice_and_a_third_parent(self):
        reasons, ids = self.refused(self.parent("self", 9, 9, "spouse"), self.parent("again", 2, 1, "spouse"),
                                    self.parent("third", 5, 15))
        self.assertEqual(reasons, {ids["self"]: c.WITH_SELF, ids["again"]: c.TWICE, ids["third"]: c.THIRD_PARENT})

    def test_what_was_wrong_before_blames_nobody(self):
        for conn in (self.base, self.draft, self.live):
            self.change(conn, self.parent("old", 15, 1))
        reasons, _ = self.refused("UPDATE persons SET occupation = 'smith' WHERE id = 15",
                                  "UPDATE relations SET marriage_year = 1 WHERE stable_id = 'old'")
        self.assertEqual(reasons, {})

    def test_a_placeholder_says_nothing(self):
        for conn in (self.base, self.draft, self.live):
            self.change(conn, "INSERT INTO persons (id, stable_id, is_placeholder) VALUES (60, 'hidden', 1)")
        reasons, ids = self.refused("UPDATE persons SET occupation = 'smith' WHERE id = 60",
                                    "INSERT INTO event_persons (event_id, person_id, role, featured) VALUES (1, 60, 'x', 0)",
                                    self.parent("allowed", 60, 1))
        self.assertEqual(set(reasons.values()), {c.PLACEHOLDER})
        self.assertNotIn(ids["allowed"], reasons)

    def test_a_private_record_or_another_database_is_not_compared(self):
        self.theirs("UPDATE persons SET is_private = 1 WHERE id = 4")
        with self.assertRaises(c.PrivateRecord):
            self.items()
        self.theirs("UPDATE persons SET is_private = 0 WHERE id = 4")
        self.assertEqual(self.items(), [])
        self.theirs("PRAGMA foreign_keys = OFF")
        self.theirs(*(f"UPDATE {t} SET id = id + 500" for t in ("persons", "documents", "sources")),
                    *(f"UPDATE {t} SET {column} = {column} + 500" for t in c.READ
                      for column in ("person_id", "person_a_id", "person_b_id", "document_id", "source_id")
                      if column in {r[1] for r in self.draft.execute(f"PRAGMA table_info({t})")}))
        with self.assertRaisesRegex(c.NotOneTree, "copies"):
            self.items()


class ThroughTheApp(TreeCase):
    """The changes are made by the real endpoints, with everything they do besides."""

    def test_what_the_app_did_is_taken_over(self):
        app = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, app)
        project = sample.build(app)
        database = project / "photo_organizer.db"
        with closing(sqlite3.connect(database)) as db:
            open_to_all(db)
            db.commit()
            db.backup(self.base)
        self.by_content(self.base, project / "documents")
        self.base.commit()
        self.base.backup(self.live)

        with Server(app) as call:
            def post(path, **body):
                return call(path, body, "POST")

            def patch(path, **body):
                return call(path, body, "PATCH")

            def delete(path):
                return call(path, None, "DELETE")

            patch("/api/persons/4", last_name="Newname", birth_date="1911-03-04", hidden_auto_events=["birth"])
            ada = post("/api/persons", first_name="Ada", last_name="Sample", sex="F")["id"]
            post("/api/relations", type="parent", person_a_id=9, person_b_id=ada)
            patch("/api/relations/10", divorce_year=1980)
            post("/api/persons/12/merge-into/5")                # Ida and Rosa were one
            post("/api/clusters/7/link-person", person_id=None)
            post("/api/clusters/3/merge-into/2")                # Hilda's faces are Otto's
            delete("/api/persons/2")                            # and she never was
            cluster = post("/api/clusters", face_ids=[7])["cluster_id"]
            post(f"/api/clusters/{cluster}/link-person", person_id=ada)
            patch("/api/faces/1", cluster_id=cluster)
            event = post("/api/events", event_type="custom", title="Harvest", date="1900-08", person_id=ada,
                         extra_person_ids=[1])["id"]
            post(f"/api/events/{event}/images", image_id=8)
            patch("/api/events/1", place="Newtown", description=f"With @[Ada](#pid-{ada}) [1]")
            source = post("/api/events/1/promote-to-source")["id"]
            post(f"/api/events/{event}/description-citations", source_id=source, marker=1)
            delete("/api/events/2")
            call("/api/documents/1/text", {"content": f"Dear @[Ada](#pid-{ada}) and @[Otto](#pid-1)"}, "PUT")
            text = post("/api/documents/text", title="Memoir", content=f"By @[Ada](#pid-{ada})", person_ids=[ada])["id"]
            post(f"/api/documents/{text}/images", image_id=8, caption="At home")
            delete("/api/documents/4/persons/3")
            patch("/api/documents/5", title="Plan", doc_type="other", date="1899")
            delete("/api/documents/2")
            patch("/api/document-notes/1", content="Read again")
            post("/api/documents/5/notes", content="Of the first house")
            note = post(f"/api/persons/{ada}/notes", title="Life", content="See [1]")["id"]
            post(f"/api/notes/{note}/citations", source_id=1, marker=1, detail="page 9")
            patch("/api/notes/1", content="Told anew")
            patch("/api/citations/1", detail="page 4")
            post("/api/document-types", key="diary", label="Diary")
            delete("/api/images/5")
        with closing(sqlite3.connect(database)) as db:
            db.backup(self.draft)
        self.by_content(self.draft, project / "documents")
        self.draft.commit()

        items = self.items()
        self.assertFalse([i for i in items if i.conflict])
        outcome = self.take(*items)
        self.assertEqual((outcome.refused, outcome.without), ([], []))
        self.same(self.live, self.draft)
        self.assertEqual(self.items(), [])


class Schema(TreeCase):
    def test_every_column_is_compared_or_left_out_for_a_reason(self):
        there = {t: {r[1] for r in self.base.execute(f"PRAGMA table_info({t})")} for (t,) in
                 self.base.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")}
        known = c.accounted_for()
        self.assertEqual(set(there), set(known))
        self.assertLessEqual({t.name for t in Base.metadata.sorted_tables}, set(known))
        for table, columns in known.items():
            if isinstance(columns, str):
                self.assertTrue(columns.strip(), table)
                continue
            self.assertEqual(there[table], set(columns), table)
            self.assertTrue(all(reason.strip() for reason in columns.values()), table)

    def test_every_compared_column_makes_a_difference(self):
        """Not only named in the list: another value in the column is an item."""
        other = {"INTEGER": 77, "BOOLEAN": 1, "FLOAT": 7.5}
        for kind, table in c.TABLES.items():
            types = {r[1]: r[2] for r in self.draft.execute(f"PRAGMA table_info({kind})")}
            for f in table.fields:
                if f.how not in ("value", "date", "flag", "list", "file") or f.name in table.known_by:
                    continue
                for column in f.columns:
                    with self.subTest(kind, column=column):
                        with closing(self.copy()) as conn:
                            row = ("(SELECT MIN(rowid) FROM documents WHERE is_text = 0)" if f.how == "file"
                                   else f"(SELECT MIN(rowid) FROM {kind})")
                            new = '["birth"]' if f.how == "list" else other.get(types[column], "1777")
                            (old,) = conn.execute(f"SELECT {column} FROM {kind} WHERE rowid = {row}").fetchone()
                            new = int(not old) if f.how == "flag" else new
                            conn.execute(f"UPDATE {kind} SET {column} = ? WHERE rowid = {row}", (new,))
                            base = tree_apply.read(self.base, self.files)
                            self.assertTrue(c.compare(base, tree_apply.read(conn, self.files, base), base))

    def test_branches_compares_nothing_that_is_not_here(self):
        for kind, fields in pull_compare.FIELDS.items():
            self.assertLessEqual(set(fields) - {pull_compare.SET_FIELD}, {f.name for f in c.TABLES[kind].fields}, kind)


if __name__ == "__main__":
    unittest.main()
