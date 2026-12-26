"""The tree the hub keeps itself: a project database with the desktop app's schema.

    <data>/trees/<id>/photo_organizer.db    one tree; hub.db says which one is live, which
                                            belong to a draft (drafts.py), and which are
                                            earlier states of live (history.py)
    <data>/files/<sha256>.<ext>             photos and documents of all trees, each once
    <data>/kept/<sha256>/                   faces and smaller sizes, made when first asked for

In a tree `images.path` is `<stable_id>/<file>` (it has to be unique, and two photos may have the
same content) and `documents.stored_name` is the file. No path of the disk is in the database.
"""

import hashlib
import json
import os
import re
import shutil
import sqlite3
import threading
from contextlib import closing
from datetime import datetime
from pathlib import Path
from typing import Callable

from sqlalchemy import Boolean, DateTime, Float, Integer, String, create_engine, select
from sqlalchemy.orm import Session

from backend.database import Base, Event, Face, Image, Person, Relation, configure_engine, configure_readonly_engine, init_db_schema
from backend.open_project import OpenProject
from backend.tree_apply import Files, flushed, flushed_folder

from . import access, package_format as fmt, sight
from .package_format import PackageError

DB_NAME = "photo_organizer.db"
NO_FILE = "-"      # a document whose file the sender did not have either
# What the schema wants and a package does not have.
FILLED_IN = {"images": {"mtime": 0.0, "scan_status": "done"}, "faces": {"embedding": b""},
             "event_persons": {"featured": 0}}

WEB_ADDRESS = re.compile(r"https?://|www\.", re.I)      # as in the package: anything else may be a path, or a script
RELATIONS = ("parent", "spouse", "sibling")

# Held by everything that changes a tree, adds a file, or removes trees and files. So no file is
# taken for unused between being stored and being named by a row, a draft is not written to while
# it is being submitted, and there is one writer at a time. The hub is one process (__main__.py).
changing = threading.Lock()


class NotEmpty(Exception):
    """There is a live tree already, and an upload never replaces one."""


def tree_folder(data_dir: Path, tree_id: str) -> Path:
    return data_dir / "trees" / tree_id


def files_folder(data_dir: Path) -> Path:
    return data_dir / "files"


def current(conn: sqlite3.Connection) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM live_tree").fetchone()


def known_trees(conn: sqlite3.Connection) -> set[str]:
    """Every tree there is. `tidy` deletes the others, and the files only they used."""
    known = {r[0] for r in conn.execute("SELECT tree_id FROM live_tree")}
    # A backup made before there were drafts, or a history, has no table for them.
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    if "drafts" in tables:
        known |= {i for r in conn.execute("SELECT tree_id, base_id FROM drafts") for i in r if i}
    if "uploads" in tables:
        known |= {r[0] for r in conn.execute("SELECT tree_id FROM uploads WHERE tree_id IS NOT NULL")}
    if "history" in tables:
        known |= {r[0] for r in conn.execute("SELECT was FROM history WHERE kept")}
    return known


def size_of(data_dir: Path, tree_id: str) -> int:
    """How much a tree takes with its files, each counted as often as a record has it."""
    project = HubProject(data_dir, tree_id)
    database = project.folder / DB_NAME
    with closing(read_only(database)) as db:
        files = [project.image_file(p) for (p,) in db.execute("SELECT path FROM images")]
        files += [project.documents / n for (n,) in db.execute(
            "SELECT stored_name FROM documents UNION ALL SELECT stored_name FROM document_files") if n]
    return sum(p.stat().st_size for p in (database, *files) if p.is_file())


# --- answering from it -----------------------------------------------------------------

class HubProject(OpenProject):
    def __init__(self, data_dir: Path, tree_id: str):
        data_dir = data_dir.resolve()    # HUB_DATA_DIR may be relative
        self.id = tree_id
        self.data_dir = data_dir
        self.folder = tree_folder(data_dir, tree_id)
        self.documents = files_folder(data_dir)

    def image_file(self, stored: str) -> Path:
        return self.documents / Path(stored).name

    def kept(self, source: Path, name: str, make: Callable[[], bytes]) -> bytes:
        path = self.data_dir / "kept" / source.stem / f"{name}.jpg"
        try:
            return path.read_bytes()
        except FileNotFoundError:
            pass
        content = make()
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_name(f"{access.new_id()}.part")
        part.write_bytes(content)
        os.replace(part, path)
        return content

    def write_text(self, text: str, ending: str) -> str:
        """Always a new file: the old one may be in live and in every draft."""
        return Files(self.documents).write(text, ending)

    def remove_file(self, stored: str) -> None:
        """Nothing here: `tidy_files` removes it once no tree names it."""


def person_number(db: Session, stable_id: str) -> int | None:
    return db.scalar(select(Person.id).where(Person.stable_id == stable_id, ~Person.is_placeholder))


def person_stable_id(db: Session, number: int) -> str | None:
    if number.bit_length() > 63:    # larger than SQLite knows
        return None
    return db.scalar(select(Person.stable_id).where(Person.id == number, ~Person.is_placeholder))


def photo_stable_id(db: Session, number: int) -> str | None:
    return None if number.bit_length() > 63 else db.scalar(select(Image.stable_id).where(Image.id == number))


def event_stable_id(db: Session, number: int) -> str | None:
    return None if number.bit_length() > 63 else db.scalar(select(Event.stable_id).where(Event.id == number))


def has_unnamed_face(db: Session, photo: str, box: list[float]) -> bool:
    faces = db.scalars(select(Face).join(Image, Image.id == Face.image_id).where(Image.stable_id == photo))
    return any(not f.dismissed and not (f.cluster and f.cluster.person_id) and json.loads(f.bbox_json) == box for f in faces)


class Trees:
    """Sessions on the trees. They cannot write: `query_only` is set on every connection."""

    def __init__(self):
        self._engines = {}
        self._lock = threading.Lock()

    def session(self, project: HubProject, seen: str = sight.EVERYTHING) -> Session:
        """`seen` is how much of the tree is there. For what a caller asks for, `drafts.Access` says it."""
        def configure(engine) -> None:
            if seen != sight.EVERYTHING:
                sight.narrow(engine, seen)
            configure_readonly_engine(engine)

        with self._lock:
            engine = self._engines.get((project.id, seen))
            if engine is None:
                engine = self._engines[project.id, seen] = make_engine(project.folder / DB_NAME, configure)
        return Session(engine, autoflush=False, info={"project": project})

    def forget(self, tree_id: str) -> None:
        with self._lock:
            engines = [self._engines.pop(key) for key in list(self._engines) if key[0] == tree_id]
        for engine in engines:
            engine.dispose()

    def close(self) -> None:
        for engine in self._engines.values():
            engine.dispose()


def make_engine(path: Path, configure):
    engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})
    configure(engine)
    return engine


# --- filling it ------------------------------------------------------------------------

def fill(conn: sqlite3.Connection, data_dir: Path, branch_id: str, unpacked: Path, manifest: dict,
         start: str | None = None) -> None:
    """Make the live tree of an empty hub from a package `packages.unpack` has checked. `start` is
    the stable id of whom the tree opens on; somebody who is not in it is as good as nobody."""
    with changing:
        if current(conn):
            raise NotEmpty
        tree_id = access.new_id()
        folder = tree_folder(data_dir, tree_id)
        folder.mkdir(parents=True)
        try:
            _write_tree(unpacked, folder / DB_NAME, files_folder(data_dir))
            with closing(read_only(folder / DB_NAME)) as db:
                known = db.execute("SELECT 1 FROM persons WHERE stable_id = ? AND NOT is_placeholder", (start,)).fetchone()
            conn.execute("INSERT INTO live_tree (tree_id, branch_id, title, since, start) VALUES (?, ?, ?, ?, ?)",
                         (tree_id, branch_id, manifest["title"], access.now(), start if known else None))
        except BaseException:
            shutil.rmtree(folder, ignore_errors=True)
            raise


def receive(data_dir: Path, unpacked: Path) -> str:
    """A tree out of a checked package, of which hub.db knows nothing yet. `changing` must be held."""
    tree_id = access.new_id()
    folder = tree_folder(data_dir, tree_id)
    folder.mkdir(parents=True)
    try:
        _write_tree(unpacked, folder / DB_NAME, files_folder(data_dir))
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    return tree_id


def _write_tree(unpacked: Path, dest: Path, files: Path) -> None:
    with closing(sqlite3.connect(f"{(unpacked / fmt.DATABASE).resolve().as_uri()}?mode=ro", uri=True)) as sent:
        refuse_private(sent)
        tables = {t: [dict(zip(fmt.TABLES[t], r)) for r in rows] for t, rows in fmt.read_rows(sent).items()}
    files.mkdir(exist_ok=True)
    for image in tables["images"]:
        name = store(unpacked / "images" / f"{image['stable_id']}.jpg", files)
        image["path"] = f"{image['stable_id']}/{name}"
        # In a project this is the hash of the original, by which a desktop app knows its photo.
        image["content_hash"] = image["original_hash"]
        for only_in_package in ("original_hash", "width", "height"):
            del image[only_in_package]
    for row in tables["documents"]:
        if row["is_text"] and row["stored_name"]:
            try:
                (unpacked / "documents" / row["stored_name"]).read_text(encoding="utf-8")
            except UnicodeDecodeError:
                raise PackageError("documents: a text that is none")
    for row in tables["documents"] + tables["document_files"]:
        row["stored_name"] = store(unpacked / "documents" / row["stored_name"], files) if row["stored_name"] else NO_FILE

    engine = make_engine(dest, configure_engine)
    try:
        init_db_schema(engine)
    finally:
        engine.dispose()
    with closing(sqlite3.connect(dest)) as db:
        try:
            with db:
                for number, kind in enumerate(tables.pop("document_types"), 100):
                    db.execute("""INSERT INTO document_types (key, label, sort_order) VALUES (?, ?, ?)
                                  ON CONFLICT (key) DO UPDATE SET label = excluded.label""",
                               (kind["key"], kind["label"], number))
                for table, rows in tables.items():
                    for row in rows:
                        row |= FILLED_IN.get(table, {})
                        db.execute(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})",
                                   list(row.values()))
        except sqlite3.IntegrityError as error:
            raise PackageError(f"a row the tree cannot hold: {error}") from error
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise PackageError("a row points at something that is not in the package")
        refuse_private(db)
    _upgrade(dest, notes=True)
    _check_readable(dest)


def store(source: Path, files: Path) -> str:
    """Put a file among the others under its hash. One that is there already is the same."""
    with open(source, "rb") as file:
        name = hashlib.file_digest(file, "sha256").hexdigest() + source.suffix
    if not (files / name).exists():
        part = files / f"{access.new_id()}.part"
        try:
            os.link(source, part)      # a second name; the hub never changes a stored file
        except OSError:
            shutil.copyfile(source, part)
        flushed(part)       # before hub.db says that the tree has it, and the original goes
        os.replace(part, files / name)
        flushed_folder(files)
    return name


def refuse_private(db: sqlite3.Connection) -> None:
    """Nothing private may be in a tree of the hub, not even marked as such."""
    columns = {t: [c[1] for c in db.execute(f'PRAGMA table_info("{t}")')] for (t,) in
               db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()}

    def refuse_if(what: str, sql: str) -> None:
        if db.execute(f"SELECT EXISTS ({sql})").fetchone()[0]:
            raise PackageError(f"it holds {what}")

    for table, names in columns.items():
        if "is_private" in names:
            refuse_if(f"a private record in {table}", f"SELECT 1 FROM {table} WHERE is_private IS NOT 0")

    # A placeholder stands for somebody private, so it may say that they exist and no more.
    hidden = "(SELECT id FROM persons WHERE is_placeholder IS NOT 0)"

    def said(table: str, *structure: str) -> str:
        return " OR ".join(f'"{c}" IS NOT NULL' for c in columns[table] if c not in structure)

    refuse_if("a placeholder with data", f"""SELECT 1 FROM persons WHERE id IN {hidden} AND ({
        said('persons', 'id', 'stable_id', 'is_private', 'is_placeholder')})""")
    refuse_if("a placeholder's relation with data", f"""SELECT 1 FROM relations
        WHERE (person_a_id IN {hidden} OR person_b_id IN {hidden}) AND ({
        said('relations', 'id', 'stable_id', 'type', 'person_a_id', 'person_b_id', 'is_private')})""")
    for table, names in columns.items():
        if "person_id" in names:
            refuse_if(f"something about a placeholder in {table}",
                      f"SELECT 1 FROM {table} WHERE person_id IN {hidden}")


def _is_number(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value.bit_length() < 64


# SQLite stores a text in a column of numbers, and neither a package nor a handler that takes a
# plain dict has to come from a program of ours.
_FITS = (
    (Boolean, lambda v: isinstance(v, bool) or v in (0, 1)),
    (DateTime, lambda v: isinstance(v, datetime)),
    (Float, lambda v: isinstance(v, float) or _is_number(v)),
    (Integer, _is_number),
    (String, lambda v: isinstance(v, str)),
)


def unfit(column, value) -> str | None:
    """Why no tree may hold this value in this column of a mapper, without repeating it."""
    kind = column.columns[0].type
    fits = next((check for type_, check in _FITS if isinstance(kind, type_)), None)
    if value is not None and fits and not fits(value):
        return f"{column.key} cannot be this"
    if value and column.key == "hidden_auto_events" and not _is_list_of_texts(value):
        return f"{column.key} cannot be this"
    if value and column.key == "url" and not WEB_ADDRESS.match(value):
        return "An address begins with http:// or https://"
    return None


def _is_list_of_texts(value: str) -> bool:
    try:
        said = json.loads(value)
    except (ValueError, RecursionError):
        return False
    return isinstance(said, list) and all(isinstance(v, str) for v in said)


def _check_readable(path: Path) -> None:
    """One value nobody can read would break the whole list it is in, for everybody."""
    engine = make_engine(path, configure_readonly_engine)
    try:
        with Session(engine) as db:
            for mapper in Base.registry.mappers:
                if mapper.local_table.name in fmt.TABLES:
                    for row in db.query(mapper.class_):
                        for column in mapper.column_attrs:
                            if wrong := unfit(column, getattr(row, column.key)):
                                raise PackageError(f"{mapper.local_table.name}: {wrong}")
            if db.scalar(select(Relation.id).where(Relation.type.not_in(RELATIONS)).limit(1)):
                raise PackageError("relations: unknown type")
    except (ValueError, TypeError) as error:
        raise PackageError(f"a value that cannot be read: {type(error).__name__}") from error
    finally:
        engine.dispose()


# --- copies ----------------------------------------------------------------------------

def copy_sqlite(source: Path, dest: Path) -> None:
    """Also what is still in the write-ahead file."""
    with closing(sqlite3.connect(source, timeout=10)) as from_, closing(sqlite3.connect(dest)) as to:
        from_.backup(to)
        to.execute("PRAGMA journal_mode = DELETE")    # one file, without -wal and -shm


def copy_tree(data_dir: Path, tree_id: str) -> str:
    """The id of the copy, of which hub.db knows nothing yet: `start` would remove it."""
    source = tree_folder(data_dir, tree_id) / DB_NAME
    if not source.is_file():
        raise FileNotFoundError(f"the database of tree {tree_id} is missing")
    copy_id = access.new_id()
    folder = tree_folder(data_dir, copy_id)
    folder.mkdir(parents=True)
    try:
        copy_sqlite(source, folder / DB_NAME)
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    return copy_id


def remove_trees(data_dir: Path, *tree_ids: str | None) -> None:
    for tree_id in filter(None, tree_ids):
        shutil.rmtree(tree_folder(data_dir, tree_id), ignore_errors=True)


# --- looking after it ------------------------------------------------------------------

_FILE = re.compile(r"[0-9a-f]{64}(\.[a-z0-9]{1,10})?")


def file_names(db: sqlite3.Connection) -> set[str]:
    """The files a tree needs, by their names in the files folder."""
    named = {r[0].rpartition("/")[2] for r in db.execute(
        """SELECT path FROM images UNION SELECT stored_name FROM documents
           UNION SELECT stored_name FROM document_files""")} - {NO_FILE}
    if wrong := [n for n in named if not _FILE.fullmatch(n)]:
        raise ValueError(f"{len(wrong)} file names of a tree are not hashes")
    return named


def read_only(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)


def _upgrade(path: Path, notes: bool = False) -> None:
    """Bring a tree to the schema of this version.

    `init_db_schema` also turns the old `persons.notes` into a note, of whoever has none, each
    time it runs. That may happen once, before the first copy is made: later it would give live
    and every draft a different new note, and bring a deleted one back.
    """
    with closing(sqlite3.connect(path)) as db:
        there = {n for (n,) in db.execute("SELECT id FROM person_notes")}
    engine = make_engine(path, configure_engine)
    try:
        init_db_schema(engine)
    finally:
        engine.dispose()
    if not notes:
        with closing(sqlite3.connect(path)) as db, db:
            made = [(n,) for (n,) in db.execute("SELECT id FROM person_notes") if n not in there]
            db.executemany("DELETE FROM person_notes WHERE id = ?", made)


def start(conn: sqlite3.Connection, data_dir: Path) -> None:
    """Bring the trees to the schema of this version and remove what an interruption left."""
    known = known_trees(conn)
    for tree_id in known:
        path = tree_folder(data_dir, tree_id) / DB_NAME
        if not path.is_file():       # SQLite would make an empty one
            raise FileNotFoundError(f"the database of tree {tree_id} is missing")
        _upgrade(path)
    for folder in _inside(data_dir / "trees"):
        if folder.name not in known:
            shutil.rmtree(folder, ignore_errors=True)
    tidy_files(conn, data_dir)


def tidy_files(conn: sqlite3.Connection, data_dir: Path) -> None:
    """Remove the files no tree names any more. While the hub runs, `changing` must be held."""
    used: set[str] = set()
    for tree_id in known_trees(conn):
        with closing(read_only(tree_folder(data_dir, tree_id) / DB_NAME)) as db:
            used |= file_names(db)
    for file in _inside(files_folder(data_dir)):
        if file.name not in used:
            file.unlink(missing_ok=True)
    stems = {name.partition(".")[0] for name in used}
    for folder in _inside(data_dir / "kept"):
        if folder.name not in stems:
            shutil.rmtree(folder, ignore_errors=True)


def _inside(folder: Path) -> list[Path]:
    return list(folder.iterdir()) if folder.is_dir() else []
