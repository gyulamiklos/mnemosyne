"""One word of its own in every text of every table, on records that may leave and on records that
may not. Everything that leaves is then searched for the words.

The project is made from the schema: a new column gets its words by itself, and a new table counts
as one that never leaves until somebody says otherwise here (`HOME`, `ROOTED`).
"""

import datetime
import hashlib
import io
import json
import re
import shutil
import socketserver
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from contextlib import closing
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from PIL import Image as Pil
from sqlalchemy import DateTime, String, create_engine
from sqlalchemy.orm import Session

from backend import database as d, export_utils, gedcom_export
from backend.ai import primer
from backend.ai.tools import REGISTRY, ToolContext
from hub.package_format import TABLES as PACKAGE, connection_code
from test_backend import Server
from test_hub import HubCase
from test_hub_accounts import WithAccounts
from test_hub_take_home import Between, opened

PROJECT = "marked_1"

# Whose the row with this number is, in every table. 2 joins two relatives, 3 joins nobody.
PUBLIC, PRIVATE, PRIVATE_LEAF, LEFT_OUT, NAME_ONLY = 1, 2, 3, 4, 5
# These have records on the public person instead of a person of their own.
PRIVATE_RECORD, LEFT_OUT_RECORD, WAITING = 6, 7, 8
OWNERS = range(1, 9)
SPOUSE, CHILD = 9, 10       # two more people, who say nothing

HIDDEN = {PRIVATE, PRIVATE_LEAF, PRIVATE_RECORD}
KEPT = HIDDEN | {LEFT_OUT, LEFT_OUT_RECORD, WAITING}        # by the share profile of the tests
NAME = {"stable_id", "name", "title", "last_name", "first_name", "middle_name", "nickname"}

# Tables that stay at home whatever is asked for.
HOME = {t for t in d.Base.metadata.tables if t.startswith(("chat_", "share_", "hub_"))} - {"hub_links"}
SCANS = {"transcript_batches", "transcript_pages", "transcript_questions"}
# Which rows there are. Any other table gets one for whatever its foreign keys point at, and one
# that points at nothing gets one row, which must not leave.
PEOPLE = {PUBLIC, PRIVATE, PRIVATE_LEAF, LEFT_OUT, NAME_ONLY}
ROOTED = {
    "persons": PEOPLE, "hub_links": PEOPLE, "relations": PEOPLE | {PRIVATE_RECORD},
    "clusters": PEOPLE | {PRIVATE_RECORD}, "images": set(OWNERS), "documents": set(OWNERS),
    "document_types": set(OWNERS), "library_roots": set(OWNERS), "transcript_batches": {PUBLIC},
    "events": set(OWNERS) - {WAITING}, "person_notes": set(OWNERS) - {WAITING},
}
LOOKED_UP = {"document_types", "library_roots", "transcript_batches"}     # pointing at one says nothing about whose a row is

# Texts that are one of a few fixed words, or no text.
FIXED = {
    ("persons", "sex"): "F", ("relations", "type"): "spouse", ("person_positions", "kind"): "occupation",
    ("images", "scan_status"): "done", ("faces", "bbox_json"): "[1, 1, 40, 40]", ("documents", "mime_type"): "text/plain",
    ("document_files", "mime_type"): "image/jpeg", ("library_roots", "kind"): "external", ("citations", "fact"): "birth",
    ("hub_links", "kind"): "persons", ("share_decisions", "kind"): "images", ("share_decisions", "answer"): "never",
    ("share_decisions", "source"): "hand", ("chat_messages", "role"): "user", ("hub_submissions", "kind"): "story",
    ("hub_submissions", "status"): "accepted", ("hub_submissions", "hub_status"): "accepted", ("hub_submissions", "file_json"): None,
    ("transcript_batches", "status"): "done", ("transcript_pages", "status"): "done", ("transcript_pages", "mime_type"): "image/jpeg",
}
AS_JSON = {
    ("persons", "hidden_auto_events"): '["%s"]', ("images", "meta_json"): '{"make": "%s"}',
    ("transcript_pages", "corroboration"): '[{"first_name": "%s"}]',
    ("share_profiles", "rules_json"): '{"include": [], "note": "%s"}',
}
# No links in these: names, keys and files.
PLAIN = NAME | {"filename", "stored_name", "key", "label", "path", "source_path", "rel_path", "last_known_path", "url",
                "doc_type", "event_type", "source_type", "role", "occupation", "what", "custom_label"}
WORD = re.compile(rb"Wq\d{5}z")


class Words:
    """What each word is about: (owner, table, column). The search knows words, dates and hashes."""

    def __init__(self):
        self.about: dict[str, tuple[int, str, str]] = {}
        self.others: dict[bytes, str] = {}      # dates and hashes, as they are written → the same as in `about`

    def word(self, owner: int, table: str, column: str) -> str:
        said = f"Wq{len(self.about):05}z"
        self.about[said] = (owner, table, column)
        return said

    def day(self, owner: int, table: str, column: str) -> str:
        """A day nothing else has. Somebody who may be alive was born lately."""
        start = datetime.date(1991, 1, 1) if owner == NAME_ONLY and table == "persons" else datetime.date(1801, 1, 1)
        day = start + datetime.timedelta(days=len(self.about))
        said = day.isoformat()
        self.about[said] = (owner, table, column)
        self.others[said.encode()] = said
        self.others[f" {day.day} {gedcom_export._MONTHS[day.month - 1]} {day.year}".encode()] = said
        return said

    def own(self, value: str, owner: int, table: str, column: str) -> str:
        self.about[value] = (owner, table, column)
        self.others[value.encode()] = value
        return value

    def of(self, *owners: int, table: str | None = None) -> set[str]:
        return {w for w, (o, t, _) in self.about.items() if o in owners and table in (None, t)}

    def found(self, blob: bytes) -> set[str]:
        """In the bytes themselves, so in free pages and picture data too, and in what is packed in them."""
        out = {w.decode() for w in WORD.findall(blob)} | {w for said, w in self.others.items() if said in blob}
        if blob.startswith(b"SQLite format 3\0"):       # a long text can be cut in two in the file
            out |= self.found(texts_of(blob))
        elif (at := blob.find(b"PK\3\4")) >= 0:
            with zipfile.ZipFile(io.BytesIO(blob[at:])) as zf:
                for name in zf.namelist():
                    out |= self.found(name.encode()) | self.found(zf.read(name))
        return out

    def told(self, words) -> list:
        return sorted(self.about[w] for w in words)


def texts_of(blob: bytes) -> bytes:
    with closing(sqlite3.connect(":memory:")) as db:
        db.deserialize(blob.replace(b"\2\2", b"\1\1", 1) if blob[18:20] == b"\2\2" else blob)     # WAL needs a file
        tables = [t for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")]
        return "\n".join(str(v) for t in tables for row in db.execute(f'SELECT * FROM "{t}"')
                         for v in row if not isinstance(v, bytes)).encode()


def rows_there_are() -> dict[str, set[int]]:
    """{table: whose rows it has}."""
    there = {t: set(o) for t, o in ROOTED.items()}
    for table in d.Base.metadata.sorted_tables:
        if table.name not in there:
            targets = {f.column.table.name for f in table.foreign_keys} - LOOKED_UP
            there[table.name] = set().union(*(there[t] for t in targets)) or {PUBLIC}
    return there


class Marked:
    """The project on the disk, and its words."""

    def __init__(self, app_dir: Path):
        self.folder = app_dir / "projects" / PROJECT
        for name in ("images", "documents", "scans"):
            (self.folder / name).mkdir(parents=True)
        (self.folder / "project.json").write_text(json.dumps({"id": PROJECT, "name": "Marked", "created": "2020-01-01"}))
        self.db = self.folder / "photo_organizer.db"
        self.words, self.there = Words(), rows_there_are()
        self.labels = {}
        engine = create_engine(f"sqlite:///{self.db}")
        d.configure_engine(engine)
        d.init_db_schema(engine)
        self.stable: dict[tuple[str, int], str] = {}
        with Session(engine) as db:
            for table in d.Base.metadata.sorted_tables:
                for owner in sorted(self.there[table.name]):
                    db.execute(table.insert().values(self.row(table, owner)))
                    if table.name == "persons" and owner == NAME_ONLY:
                        self.the_quiet_ones(db)
                for values in self.crossing(table):
                    db.execute(table.insert().values(values))
            self.ties(db)
            db.commit()
        d.init_db_schema(engine)
        engine.dispose()

    def the_quiet_ones(self, db) -> None:
        for number, name in ((SPOUSE, "Spouse"), (CHILD, "Child")):
            db.execute(d.Person.__table__.insert().values(
                id=number, stable_id=f"quiet-{number}", name=name, first_name=name, sex="M", birth_year=1850, death_year=1900))

    def ties(self, db) -> None:
        """What makes the private person one that others are related through, and a photo and a document wait."""
        relation = d.Relation.__table__
        db.execute(relation.insert().values(id=20, stable_id="quiet-20", type="parent", person_a_id=PRIVATE, person_b_id=CHILD))
        db.execute(d.Face.__table__.insert().values(
            image_id=WAITING, cluster_id=LEFT_OUT, bbox_json="[1, 1, 40, 40]", embedding=b"", det_score=0.9))
        db.execute(d.DocumentPerson.__table__.insert().values(
            document_id=WAITING, person_id=LEFT_OUT, role=self.words.word(WAITING, "document_persons", "role")))

    # ── one row ──

    def points_at(self, table: str, column, owner: int):
        target = next(iter(column.foreign_keys)).column.table.name
        if (table, column.name) == ("relations", "person_a_id"):
            return PUBLIC if owner != PRIVATE_RECORD else SPOUSE
        if (table, column.name) == ("relations", "person_b_id"):
            return {PUBLIC: SPOUSE, PRIVATE_RECORD: CHILD}.get(owner, owner)
        if (table, column.name) in {("persons", "thumbnail_face_id"), ("images", "duplicate_of")}:
            return None
        if owner in self.there[target]:
            return owner
        return PUBLIC if target == "persons" or not column.nullable else None

    def row(self, table, owner: int, tag: int | None = None) -> dict:
        """`tag` is whose the words are, when the row itself is somebody's who may go."""
        tag, values = tag or owner, {}
        for column in table.columns:
            key = (table.name, column.name)
            if column.name == "id":
                if tag == owner and table.name != "document_types":     # the app has its own there
                    values["id"] = owner
            elif column.foreign_keys:
                values[column.name] = self.points_at(table.name, column, owner)
            elif isinstance(column.type, DateTime):
                values[column.name] = datetime.datetime(1900, 1, 1, 12)
            elif isinstance(column.type, String):
                values[column.name] = self.text(key, tag)
            elif column.name == "is_private":
                values["is_private"] = table.name == "persons" and owner in HIDDEN or owner == PRIVATE_RECORD
            elif column.name.endswith("year") and f"{column.name[:-4]}date" in table.columns:
                values[column.name] = None      # with the date below
            elif column.name.endswith("_year"):
                values[column.name] = 1888
            elif not column.nullable and column.default is None or column.name in ("label", "mtime", "marker", "det_score"):
                values[column.name] = b"" if "BLOB" in str(column.type) or "Binary" in str(column.type) else owner
        for name in [n for n in values if n.endswith("year") and values.get(f"{n[:-4]}date")]:
            values[name] = int(values[f"{name[:-4]}date"][:4])
        if table.name == "images":
            self.photo(values, tag)
        if table.name in ("documents", "document_files"):
            self.paper(values, tag, table.name)
        if table.name == "transcript_pages":
            values["source_path"] = str(self.folder / "scans" / values["filename"])
            self.jpeg(Path(values["source_path"]), tag, table.name)
        return values

    def text(self, key: tuple[str, str], owner: int):
        table, column = key
        if key in FIXED:
            return FIXED[key]
        if owner == NAME_ONLY and table == "persons" and column in ("death_date", "burial_date"):
            return None             # who has one is not alive
        if key == ("persons", "occupation"):    # the first of the list, see `backend/positions.py`
            return self.labels.setdefault(owner, self.words.word(owner, "person_positions", "what"))
        if table == "person_positions" and column == "what" and owner in self.labels:
            return self.labels.pop(owner)
        if key in {("images", "path"), ("images", "content_hash"), ("transcript_pages", "source_path")}:
            return None             # with the file
        if key == ("documents", "doc_type"):
            return self.labels["key", owner]
        if key == ("hub_links", "local_id"):
            return self.stable_id("persons", owner)
        if column in ("date", "date_from", "date_to", "given_date") or column.endswith("_date"):
            return self.words.day(owner, table, column)
        if column == "stable_id":
            return self.stable_id(table, owner)
        word = self.words.word(owner, table, column)
        if key in AS_JSON or column.endswith("_json"):
            return AS_JSON.get(key, '{"m": "%s"}') % word
        if key == ("document_types", "key"):
            self.labels["key", owner] = word
        if column == "url":
            return f"https://example.invalid/{word}"
        if owner == PUBLIC and column not in PLAIN and table not in HOME:
            return f"{word} {self.links(table, column)}"
        return word

    def stable_id(self, table: str, owner: int) -> str:
        if (table, owner) not in self.stable:
            self.stable[table, owner] = self.words.word(owner, table, "stable_id")
        return self.stable[table, owner]

    def links(self, table: str, column: str) -> str:
        """To everybody and everything that stays, each under words of its own."""
        out = []
        for owner in sorted(set(OWNERS) - {PUBLIC}):
            for kind, tie in (("persons", "@[%s](#pid-%d)"), ("documents", "[%s](#doc-%d)"), ("images", "[%s](#img-%d)")):
                if owner in self.there[kind] and (kind, owner) != ("persons", NAME_ONLY):
                    out.append(tie % (self.words.word(owner, kind, f"link in {table}.{column}"), owner))
        return " ".join(out)

    # ── files ──

    def jpeg(self, path: Path, owner: int, table: str) -> None:
        exif = Pil.Exif()
        exif[0x010E] = self.words.word(owner, table, "inside the picture")
        place = exif.get_ifd(0x8825)
        place[1], place[2], place[3], place[4] = "N", (10.0, 20.0, 30.0), "E", (40.0, 50.0, 0.0)
        exif[0x8825] = place
        number = len(self.words.about)
        Pil.new("RGB", (64, 48), (number % 256, number // 256, owner * 20)).save(path, "JPEG", exif=exif)

    def photo(self, values: dict, owner: int) -> None:
        name = f"{values['rel_path']}.jpg"
        path = self.folder / "images" / name
        self.jpeg(path, owner, "images")
        sha = self.words.own(hashlib.sha256(path.read_bytes()).hexdigest(), owner, "images", "content_hash")
        values |= {"path": str(path), "source_path": f"/old/{values['source_path']}/{name}", "content_hash": sha,
                   "rel_path": f"album/{name}", "mtime": path.stat().st_mtime, "exif_date": datetime.datetime(1900, 1, 1, 12, owner)}

    def paper(self, values: dict, owner: int, table: str) -> None:
        folder, ending = self.folder / "documents", ".txt" if table == "documents" else ".jpg"
        values["stored_name"] += ending
        values["filename"] += ending
        if table == "documents":
            values["is_text"] = True
            text = self.words.word(owner, table, "body")
            (folder / values["stored_name"]).write_text(
                f"{text} {self.links(table, 'body')}" if owner == PUBLIC else text, encoding="utf-8")
        else:
            self.jpeg(folder / values["stored_name"], owner, table)

    # ── rows between somebody who goes and somebody who does not ──

    def crossing(self, table):
        """For every row of two ends, each end in turn at somebody who stays and the rest at the
        public one. What the row says is about both."""
        ends = [c for c in table.columns if c.foreign_keys]
        if len(ends) < 2 or "stable_id" in table.columns or table.name in HOME:
            return
        targets = {c.name: next(iter(c.foreign_keys)).column.table.name for c in ends}
        records = {"events", "documents", "images"}
        plain = [{c.name: self.points_at(table.name, c, o) for c in ends} for o in self.there[table.name]]
        for owner in sorted(set(OWNERS) - {PUBLIC}):
            for end in ends:
                others = {t for n, t in targets.items() if n != end.name}
                if owner not in self.there[targets[end.name]] or (
                        # Otherwise the record would be the public person's as well.
                        owner in PEOPLE and targets[end.name] in records and others & {"persons", "clusters"}):
                    continue
                at = {c.name: owner if c is end else PUBLIC for c in ends}
                if at not in plain:
                    plain.append(at)
                    yield {**self.row(table, PUBLIC, tag=owner), **at}


# ── what may be in what leaves ────────────────────────────────────────────────

def never(words: Words, owners=HIDDEN) -> set[str]:
    """What stays at home whatever is asked for, `owners` included."""
    return words.of(*owners) | {w for w, (_, table, _) in words.about.items() if table in HOME}


def not_shared(words: Words) -> set[str]:
    """What a share profile that knows the living by name only may not let out."""
    return never(words, KEPT) | {
        w for w, (owner, table, column) in words.about.items() if owner == NAME_ONLY and not (
            table == "persons" and column in NAME or (table, column) == ("relations", "stable_id"))}


class MarkedCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        cls.marked = Marked(cls.app)
        cls.words = cls.marked.words
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)
        cls.profile = cls.make_profile()

    @classmethod
    def make_profile(cls) -> int:
        """Everybody, the living by name only, and one of each kind left out by hand."""
        number = cls.call("/api/share-profiles", {
            "name": "Cousins", "rules": {"include": [{"rule": "everyone"}], "ask": {}}, "options": {"living_policy": "redact"}})["id"]
        for kind, ids, answer in (("persons", [LEFT_OUT], "never"), ("images", [PUBLIC], "always"), ("documents", [PUBLIC], "always"),
                                  *((kind, [LEFT_OUT_RECORD], "never") for kind in ("images", "documents", "events", "notes"))):
            cls.call(f"/api/share-profiles/{number}/decide", {"kind": kind, "ids": ids, "answer": answer})
        return number

    def assert_none(self, forbidden: set[str], blob: bytes, where="") -> set[str]:
        found = self.words.found(blob)
        self.assertEqual(self.words.told(found & forbidden), [], where)
        return found

    def assert_there(self, found: set[str], tables, but=()) -> None:
        """The public one arrived whole. Without this an empty archive would pass."""
        gone = {(t, c) for o, t, c in self.words.told(self.words.of(PUBLIC) - found) if t in tables}
        self.assertEqual(gone - set(but), set())


class TheProject(MarkedCase):
    def test_every_text_has_a_word(self):
        """What has none is in `FIXED`, where somebody put it."""
        said: dict[int, set] = {o: {(t, c) for w, (whose, t, c) in self.words.about.items() if whose == o} for o in OWNERS}
        for table in d.Base.metadata.sorted_tables:
            for column in table.columns:
                key = (table.name, column.name)
                if not isinstance(column.type, String) or key in FIXED or key[0] in HOME and key[1] == "stable_id":
                    continue
                for owner in self.marked.there[table.name]:
                    if owner == NAME_ONLY and key in {("persons", "death_date"), ("persons", "burial_date")}:
                        continue
                    where = {("persons", "occupation"): ("person_positions", "what"), ("images", "path"): ("images", "rel_path"),
                             ("documents", "doc_type"): ("document_types", "key"), ("hub_links", "local_id"): ("persons", "stable_id"),
                             ("transcript_pages", "source_path"): ("transcript_pages", "filename")}.get(key, key)
                    self.assertIn(where, said[owner], f"{key} of {owner}")

    def test_who_is_what(self):
        """The rows are what their numbers say, by the app's own answer."""
        for kind, waiting in (("images", [WAITING]), ("documents", [WAITING]), ("events", []), ("persons", [])):
            for answer, expected in (("go", [PUBLIC]), ("wait", waiting)):
                seen = self.call(f"/api/share-profiles/{self.profile}/items?kind={kind}&answer={answer}")["items"]
                if kind != "persons":
                    self.assertEqual([i["id"] for i in seen], expected, (kind, answer))


class Archives(MarkedCase):
    def test_project_zip(self):
        """It knows nothing of share profiles, so left out, waiting and living are in it on purpose."""
        scans = set().union(*(self.words.of(*OWNERS, table=t) for t in SCANS))
        found = self.assert_none(never(self.words) | scans, self.call("/api/projects/export", raw=True))
        tables = set(d.Base.metadata.tables) - HOME - SCANS
        self.assert_there(found, tables)
        for owner in (LEFT_OUT, NAME_ONLY, LEFT_OUT_RECORD, WAITING):
            self.assertTrue(self.words.of(owner) & found)

    def test_project_zip_with_scans(self):
        self.assert_none(never(self.words), self.call("/api/projects/export?include_scans=true", raw=True))

    def test_narrowed_zips(self):
        everybody = ",".join(str(p) for p in (*sorted(PEOPLE), SPOUSE, CHILD))
        for query, more in ((f"person_ids={everybody}", set()), ("person_ids=1,9", {LEFT_OUT, NAME_ONLY}), ("person_ids=", PEOPLE),
                            (f"cluster_ids={PUBLIC},{PRIVATE},{PRIVATE_RECORD}", {LEFT_OUT, NAME_ONLY})):
            with self.subTest(query):
                found = self.words.found(self.call(f"/api/projects/export?{query}", raw=True))
                # What stands on the public person's own sources and photos goes with them.
                about = {w for w in self.words.of(*more) if self.words.about[w][1] in (
                    "persons", "person_positions", "person_notes", "relations", "documents", "document_types", "events", "images")}
                self.assertEqual(self.words.told(found & (never(self.words) | about)), [])

    def test_shared_archive(self):
        found = self.assert_none(not_shared(self.words), self.call(f"/api/share-profiles/{self.profile}/export", raw=True))
        self.assert_there(found, set(d.Base.metadata.tables) - HOME - SCANS - {"hub_links"})
        self.assertLessEqual({w for w in self.words.of(NAME_ONLY, table="persons") if self.words.about[w][2] in NAME}, found)

    def test_gedcom(self):
        for mode in ("none", "primary", "all"):
            with self.subTest(mode):
                found = self.assert_none(never(self.words), self.call(f"/api/export/gedcom?photo_mode={mode}", raw=True))
                self.assertTrue({("sources", "title"), ("events", "description"), ("person_notes", "content"), ("documents", "body")}
                                <= {(t, c) for o, t, c in self.words.told(found) if o == PUBLIC})

    def test_number_of_nobody(self):
        """The years of somebody who goes by name are numbers, which the search does not know."""
        with zipfile.ZipFile(io.BytesIO(self.call(f"/api/share-profiles/{self.profile}/export", raw=True))) as zf:
            blob = zf.read("project.db")
        with closing(sqlite3.connect(":memory:")) as db:
            db.deserialize(blob)
            db.row_factory = sqlite3.Row
            for owner, may in ((NAME_ONLY, NAME | {"sex"}), (PRIVATE, {"stable_id"})):
                row = db.execute("SELECT * FROM persons WHERE id = ?", (owner,)).fetchone()
                self.assertEqual({c for c in row.keys() if row[c] is not None} - {"id", "is_private", "is_placeholder"} - may, set())
                row = db.execute("SELECT * FROM relations WHERE id = ?", (owner,)).fetchone()
                self.assertEqual((row["marriage_year"], row["divorce_year"]), (None, None))
            self.assertEqual(db.execute("SELECT id FROM persons WHERE id IN (?, ?)", (PRIVATE_LEAF, LEFT_OUT)).fetchall(), [])


class TheSearchFinds(MarkedCase):
    """With one step of the filter switched off, and the check at its end too, the search says so."""

    def test_each_step(self):
        stopped = set()
        for step in ("_delete_events", "_delete_documents", "_delete_images_where", "_strip_events", "_strip_documents",
                     "neutralise_absent_mentions", "settle_private_people", "_forget_unused_types"):
            with self.subTest(step), mock.patch.object(export_utils, step, lambda *a, **k: None), \
                    mock.patch.object(export_utils, "verify_private_gone"), mock.patch.object(export_utils, "text_document_bodies", lambda *a: {}):
                try:
                    data = export_utils.create_project_zip(self.marked.db, {"id": "x", "name": "x"}, None).getvalue()
                except sqlite3.IntegrityError:      # the row that stayed held on to one that went
                    stopped.add(step)
                    continue
                self.assertTrue(self.words.found(data) & never(self.words))
        self.assertEqual(stopped, {"_delete_documents"}, "SQLite itself refuses this one, the others only the search sees")

    def test_a_table_nobody_told_the_export_about(self):
        with closing(sqlite3.connect(self.marked.db)) as db, db:
            db.execute("CREATE TABLE brand_new (id INTEGER, said TEXT)")
            db.execute("INSERT INTO brand_new VALUES (1, ?)", (self.words.word(PRIVATE, "brand_new", "said"),))
        try:
            data = export_utils.create_project_zip(self.marked.db, {"id": "x", "name": "x"}, None).getvalue()
        finally:
            with closing(sqlite3.connect(self.marked.db)) as db, db:
                db.execute("DROP TABLE brand_new")
        self.assertIn((PRIVATE, "brand_new", "said"), self.words.told(self.words.found(data) & never(self.words)))


class TheAssistant(MarkedCase):
    def test_no_tool_and_no_primer(self):
        engine = create_engine(f"sqlite:///{self.marked.db}")
        d.configure_readonly_engine(engine)
        self.addCleanup(engine.dispose)
        found = set()
        with Session(engine) as db:
            ctx = ToolContext(db=db, allow_private=False, docs_dir=self.marked.folder / "documents")
            for tool in REGISTRY.definitions():
                schema = tool["input_schema"]
                props, needed = schema.get("properties", {}), set(schema.get("required", []))
                for number in range(1, 11):
                    for text in ("Wq", ""):
                        args = {}
                        for key in needed | {"person_id", "person_ids", "query", "limit"} & set(props):
                            kind = props[key].get("type")
                            args[key] = 50 if key == "limit" else [PUBLIC, number] if kind == "array" else CHILD if key == "person_b_id" \
                                else number if kind == "integer" else text
                        said = json.dumps(REGISTRY.execute(tool["name"], args, ctx), ensure_ascii=False, default=str)
                        found |= self.assert_none(self.words.of(*HIDDEN), said.encode(), (tool["name"], args))
            for proband in (PUBLIC, PRIVATE):
                said = "\n".join(b["text"] for b in primer.build_system_blocks(db, proband_id=proband))
                self.assert_none(self.words.of(*HIDDEN), said.encode(), "primer")
        self.assertTrue({"persons", "events", "documents", "person_notes"} <= {self.words.about[w][1] for w in found})


# ── the hub ───────────────────────────────────────────────────────────────────

class MarkedHub(WithAccounts, HubCase):
    """A hub without a tree, and an app with the marked project. What the app says goes by here."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        Between.to, Between.said = f"http://127.0.0.1:{cls.hub.port}", []
        between = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Between)
        between.daemon_threads = True
        threading.Thread(target=between.serve_forever, daemon=True).start()
        cls.addClassCleanup(between.server_close)
        cls.addClassCleanup(between.shutdown)
        cls.address = f"http://127.0.0.1:{between.server_address[1]}"

    def setUp(self):
        super().setUp()
        self.app = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.app, True)
        self.marked = Marked(self.app)
        self.words = self.marked.words
        server = Server(self.app)
        self.call = server.__enter__()
        self.addCleanup(server.__exit__)
        self.profile = MarkedCase.make_profile.__func__(self)
        Between.said.clear()

    assert_none, assert_there = MarkedCase.assert_none, MarkedCase.assert_there

    def job(self, path: str, started: dict):
        deadline = time.monotonic() + 60
        while (state := self.call(path))["running"]:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)
        self.assertEqual((state["id"], state["error"]), (started["job"], None))
        return state["result"]

    def send(self, first: bool | None = None) -> dict:
        """As the user does: look at it, then send exactly that. `first` False: only into a published branch."""
        rules = next(p for p in self.call("/api/share-profiles") if p["id"] == self.profile)
        seen = self.job("/api/hub/publish/status", self.call("/api/hub/review", {
            "rules": rules["rules"], "options": rules["options"], "profile_id": self.profile}))["hub"]
        return self.job("/api/hub/publish/status", self.call("/api/hub/publish", {
            "profile_id": self.profile, "digest": seen["digest"], "first": seen["first"] if first is None else first}))

    def here(self, sql: str, *args) -> list[tuple]:
        with closing(sqlite3.connect(self.marked.db, timeout=20)) as db, db:
            return db.execute(sql, args).fetchall()

    def on_the_hub(self) -> set[str]:
        """In every file of the hub, its name and its log."""
        found = self.words.found(self.hub.log_path.read_bytes())
        for path in self.data.rglob("*"):
            if path.is_file():
                found |= self.words.found(str(path.relative_to(self.data)).encode()) | self.words.found(path.read_bytes())
        return found

    def said(self) -> set[str]:
        return set().union(*map(self.words.found, map(opened, Between.said)), *map(self.words.found, Between.said))

    def not_for_the_hub(self) -> set[str]:
        """What the profile keeps, and of the rest whatever the package has no column for."""
        extra = {("images", "content_hash"), ("documents", "body"), ("document_types", "key"), ("persons", "stable_id")}
        return not_shared(self.words) | {
            w for w, (_, table, column) in self.words.about.items()
            if not column.startswith("link in") and (table, column) not in extra and (column not in PACKAGE.get(table, ()) or column == "stored_name")}


class FirstTree(MarkedHub):
    def test_what_goes_up_and_what_comes_home(self):
        self.db("UPDATE branches SET revoked_at = 1")
        key = self.hub("/api/key", {"title": "Marked"}, cookie=self.ada).json()["key"]
        self.call("/api/hub/connect", {"code": connection_code(self.address, key)})
        self.send()
        self.assertEqual(self.words.told(self.said() & self.not_for_the_hub()), [])
        found = self.on_the_hub()
        self.assertEqual(self.words.told(found & self.not_for_the_hub()), [])
        gone = self.words.of(PUBLIC) - self.not_for_the_hub() - found
        self.assertEqual({self.words.about[w][1:] for w in gone if not self.words.about[w][2].startswith("link in")}, set())

        tree = self.hub("/api/member/tree", cookie=self.ada).json()["id"]

        def live(path, body=None, method="PATCH"):
            answer = self.hub(f"{path}?project={tree}", body, method, cookie=self.ada)
            self.assertLess(answer.status, 300, answer.text)
            return answer

        with self.subTest("home again"):
            # Somebody over there writes over everything they can reach, the "?" and the living included.
            for number in (PUBLIC, NAME_ONLY):
                live(f"/api/persons/{number}", {"birth_place": "From the hub", "religion": "From the hub"})
            live("/api/events/1", {"title": "From the hub", "description": "Nobody named"})
            live("/api/documents/1", {"title": "From the hub", "description": "Nobody named"})
            live("/api/notes/1", {"content": "From the hub"})
            before = self.rows()
            seen = self.job("/api/hub/pull/status", self.call("/api/hub/home/compare", method="POST"))
            self.assertEqual({r["here_id"] for rows in seen["records"].values() for r in rows if r["status"] == "only_here"}
                             & HIDDEN, set(), "what is private here is not even offered")
            named = json.dumps(seen["names"]).encode() + b"".join(
                json.dumps([c[side] for c in r["changes"] for side in ("base", "theirs")]).encode()
                for rows in seen["records"].values() for r in rows)
            self.assertEqual(self.words.told(self.words.found(named) & self.words.of(*HIDDEN)), [])
            Between.said.clear()
            take = {kind: {r["id"]: [c["field"] for c in r["changes"] if c["side"] != "mine"] for r in rows if r["changes"]}
                    for kind, rows in seen["records"].items()}
            self.job("/api/hub/pull/status", self.call("/api/hub/pull/apply", {"token": seen["token"], "fields": take}))
            self.assertEqual(self.words.told(self.said() & self.not_for_the_hub()), [], "taking says nothing")
            after = self.rows()
            self.assertEqual({k for k in before if k[1] not in (PUBLIC, NAME_ONLY) and after.get(k) != before[k]}, set())
            self.assertIn("From the hub", str(after["persons", PUBLIC]))
            kept = {c for c, (old, new) in enumerate(zip(before["persons", NAME_ONLY], after["persons", NAME_ONLY])) if old != new}
            self.assertEqual(len(kept), 2, "of the living the two that were taken, and no more")
            self.call("/api/import/gedcom/rollback", method="POST")
            self.assertEqual({k for k, v in self.rows().items() if before.get(k) != v}, set())

        with self.subTest("deleted over there"):
            for path in ("/api/notes/1", "/api/documents/1", "/api/images/1", "/api/events/1"):
                live(path, method="DELETE")
            self.hub.stop()
            self.hub.start()
            left = lambda: [p for name in ("files", "kept") if (self.data / name).is_dir()
                            for p in (self.data / name).rglob("*") if p.is_file()]
            self.assertTrue(left(), "an administrator can still go back to before it")
            self.hub.stop()
            with closing(sqlite3.connect(self.data / "hub.db", timeout=20)) as db, db:
                db.execute("UPDATE history SET kept = 0")       # as after 20 more entries
            self.hub.start()
            self.assertEqual(left(), [], "no file and no smaller size of one")

    def rows(self) -> dict[tuple[str, int], tuple]:
        """Every row of the project by table and number, but for what the app notes about the hub."""
        with closing(sqlite3.connect(self.marked.db, timeout=20)) as db:
            return {(t, r[0]): r for t in d.Base.metadata.tables if t not in HOME | {"hub_links", "document_persons"}
                    for r in db.execute(f"SELECT rowid, * FROM {t}")}


class LaterPackages(MarkedHub):
    """Of a published branch. The hub's own tree keeps no package, see `test_hub_deleted.py`."""
    def test_what_became_private_or_was_deleted(self):
        self.call("/api/hub/settings", {"url": self.address, "key": self.key}, "PUT")
        self.send(first=False)
        gone = set().union(*(self.words.of(PUBLIC, table=t) for t in ("events", "person_notes", "images"))) - self.not_for_the_hub()
        gone = {w for w in gone if not self.words.about[w][2].startswith("link in")}
        self.assertLessEqual(gone, self.on_the_hub())
        self.here("UPDATE events SET is_private = 1 WHERE id = 1")
        self.here("UPDATE images SET is_private = 1 WHERE id = 1")
        self.call("/api/notes/1", method="DELETE")
        Between.said.clear()
        self.send(first=False)
        self.assertEqual(self.words.told(self.said() & (gone | self.not_for_the_hub())), [])

        def in_packages():
            return set().union(*(self.words.found(p.name.encode()) | self.words.found(p.read_bytes())
                                 for p in (self.data / "packages").rglob("*") if p.is_file()))
        self.assertTrue(in_packages() & gone, "one version before is kept, to go back to")
        self.call("/api/persons/9", {"birth_place": "Exampleville"}, "PATCH")
        self.send(first=False)
        self.assertEqual(self.words.told(in_packages() & gone), [])
        self.assertEqual(self.words.told(self.on_the_hub() & self.not_for_the_hub()), [])


if __name__ == "__main__":
    unittest.main()
