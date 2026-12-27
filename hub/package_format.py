"""The package that travels from the local app to the hub, formats 1 to 3.

Both sides use this file, so they cannot disagree about it. The app writes with it
(`backend/hub_package.py`) and the hub reads with it (`hub/packages.py`). Standard library,
`backend/photo_date.py` and `backend/positions.py` only: the desktop build takes this module along and nothing else of the hub.

`TABLES` is the allowlist of what may leave the user's machine. A table or column that is
not named here stays at home. Adding one is a decision about privacy, and a new format.

Format 2 has `images.given_date`, the date of a photo given by hand. It is written only when a photo
has one, so a hub or an app of before still reads every other package, and refuses this one by its
number. Rows have the column in both formats; it is empty in one of format 1.

Format 3 has `person_positions`, the occupations and schools of a person, and the column of format 2.
It is written only when somebody has more to say than one text, which `persons.occupation` and
`persons.education` hold in every format. Rows have the table in all of them, empty before format 3.
"""

import base64
import hashlib
import json
import re
import sqlite3
import zipfile
import zlib
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterable

from backend import photo_date, positions      # neither imports anything of the app

FORMATS = (1, 2, 3)
SINCE_2 = {"images": {"given_date"}}
SINCE_3 = {positions.TABLE}
MANIFEST = "package.json"
DATABASE = "project.db"
WEB_EDGE = 2560
THUMB_EDGE = 480
APP_KEY = "app-"        # how the key of one person begins; that of a branch does not
CODE = "mnemosyne1-"    # how a connection code begins
# Why an app cannot fill an empty hub. The app tells the two apart by these words.
ONLY_AN_ADMINISTRATOR = "The hub has no tree yet, and only an administrator can send the first one"
SEVERAL_BRANCHES = "The hub has several branches, so it cannot tell which one the first tree belongs to"
MAX_ENTRIES = 200_000
MAX_DATABASE_BYTES = 512 * 2**20
MAX_VALUE_BYTES = 16 * 2**20     # one text; SQLite counts a whole row with it
MAX_ROWS = 2_000_000             # of all tables together


def connection_code(address: str, key: str) -> str:
    """The address of a hub and a key to it, in one piece to copy. It is as secret as the key, and
    looks like no address, so that nobody opens it in a browser, which would remember it."""
    said = json.dumps([address, key], separators=(",", ":")).encode()
    return CODE + base64.urlsafe_b64encode(hashlib.sha256(said).digest()[:4] + said).decode().rstrip("=")


def read_connection_code(code: str) -> tuple[str, str]:
    """(address, key). ValueError if it is not whole. Neither is checked here."""
    code = "".join(code.split())      # a mail may have broken it into lines
    raw = code.removeprefix(CODE)
    if raw == code or not re.fullmatch(r"[A-Za-z0-9_-]{1,2000}", raw):
        raise ValueError("not a connection code")
    data = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
    if hashlib.sha256(data[4:]).digest()[:4] != data[:4]:
        raise ValueError("a part of the code is missing")
    said = json.loads(data[4:])
    if not (isinstance(said, list) and len(said) == 2 and all(isinstance(s, str) for s in said)):
        raise ValueError("not a connection code")
    return said[0], said[1]


# `column>table` points at a row of that table. With a `?` the pointer may be emptied when
# its target does not travel; without it the row makes no sense alone and goes too.
_LAYOUT = {
    "persons": """id stable_id name title last_name first_name middle_name nickname sex
        birth_year birth_date birth_place christening_year christening_date christening_place
        death_year death_date death_place burial_year burial_date burial_place
        occupation religion nationality cause_of_death education notes hidden_auto_events
        thumbnail_face_id>faces? is_placeholder""",
    "person_positions": "id person_id>persons kind what place date_from date_to sort_order",
    "relations": """id stable_id type person_a_id>persons person_b_id>persons
        marriage_year marriage_place divorce_year divorce_place""",
    "images": "id stable_id exif_date content_hash original_hash width height given_date",
    "clusters": "id label person_id>persons",
    "faces": "id image_id>images cluster_id>clusters bbox_json det_score",
    "documents": """id stable_id person_id>persons? stored_name filename mime_type title
        doc_type year date description is_text""",
    "document_files": "id document_id>documents stored_name filename mime_type sort_order",
    "document_types": "key label",
    "document_persons": "document_id>documents person_id>persons role",
    "document_images": "document_id>documents image_id>images sort_order caption",
    "document_notes": "id document_id>documents title content sort_order",
    "document_citations": "id document_id>documents source_id>sources marker detail custom_label",
    "document_description_citations":
        "id document_id>documents source_id>sources marker detail custom_label",
    "document_note_citations": "id note_id>document_notes source_id>sources marker detail custom_label",
    "person_notes": "id stable_id person_id>persons title content sort_order",
    "note_citations": "id note_id>person_notes source_id>sources marker detail custom_label",
    "events": "id stable_id event_type title date year place description",
    "event_persons": "event_id>events person_id>persons role",
    "event_images": "event_id>events image_id>images",
    "event_description_citations":
        "id event_id>events source_id>sources marker detail custom_label",
    "sources": """id stable_id title source_type author year publisher location url description
        document_id>documents? event_id>events?""",
    "citations": "id source_id>sources person_id>persons relation_id>relations fact detail notes",
}

TABLES: dict[str, tuple[str, ...]] = {}
# table → [(column, the table it points at, may be emptied)]
REFERENCES: dict[str, list[tuple[str, str, bool]]] = {}
for _table, _columns in _LAYOUT.items():
    _split = [c.partition(">") for c in _columns.split()]
    TABLES[_table] = tuple(name for name, _, _ in _split)
    REFERENCES[_table] = [(name, target.rstrip("?"), target.endswith("?"))
                          for name, _, target in _split if target]

# What a column holds. Everything that is not named here is a text.
_NUMBERS = set("""id person_id person_a_id person_b_id relation_id image_id cluster_id document_id note_id source_id event_id
    thumbnail_face_id sort_order marker year birth_year christening_year death_year burial_year marriage_year divorce_year
    width height""".split())
_KINDS = {"det_score": "decimal", "is_text": "flag", "is_placeholder": "flag", "exif_date": "moment"}

WEB_ADDRESS = re.compile(r"https?://|www\.", re.I)      # anything else may be a path, or a script
RELATIONS = ("parent", "spouse", "sibling")

_STABLE_ID = re.compile(r"[A-Za-z0-9-]{1,64}")
_STORED_NAME = re.compile(r"[A-Za-z0-9-]{1,80}(\.[a-z0-9]{1,10})?")


class PackageError(Exception):
    """This is not a package of this format, or it is damaged."""


# --- what a value may be ---------------------------------------------------------------

def kind_of(table: str, column: str) -> str:
    if column in _NUMBERS or (table, column) == ("clusters", "label"):
        return "number"
    return _KINDS.get(column, "text")


def _is_number(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value.bit_length() < 64


# SQLite stores a text in a column of numbers, and neither a package nor a handler that takes a
# plain dict has to come from a program of ours. A moment is a text only in the database.
_FITS: dict[str, Callable[[Any], bool]] = {
    "flag": lambda v: isinstance(v, bool) or v in (0, 1),
    "moment": lambda v: isinstance(v, datetime),
    "decimal": lambda v: isinstance(v, float) or _is_number(v),
    "number": _is_number,
    "text": lambda v: isinstance(v, str),
}


def unfit(column: str, kind: str | None, value: Any) -> str | None:
    """Why no tree may hold this value in this column, without repeating it. No `kind`: it may be anything."""
    if value is not None and kind and not _FITS[kind](value):
        return f"{column} cannot be this"
    if value and column == "hidden_auto_events" and not _is_list_of_texts(value):
        return f"{column} cannot be this"
    if value and column == "url" and not WEB_ADDRESS.match(value):
        return "An address begins with http:// or https://"
    return None


def _is_list_of_texts(value: str) -> bool:
    try:
        said = json.loads(value)
    except (ValueError, RecursionError):
        return False
    return isinstance(said, list) and all(isinstance(v, str) for v in said)


def _is_stored_moment(value: Any) -> bool:
    """As a project keeps it: a day, or a day with a time, and no time zone."""
    try:
        return re.match(r"\d{4}-\d\d-\d\d", value) is not None and datetime.fromisoformat(value).tzinfo is None
    except (TypeError, ValueError):
        return False


def check_values(tables: dict[str, list[list]]) -> None:
    """One value nobody can read would break the whole list it is in, for everybody."""
    for table, columns in TABLES.items():
        kinds = [(at, column, kind_of(table, column)) for at, column in enumerate(columns)]
        for row in tables[table]:
            for at, column, kind in kinds:
                if kind == "moment":
                    wrong = None if row[at] is None or _is_stored_moment(row[at]) else f"{column} cannot be read"
                else:
                    wrong = unfit(column, kind, row[at])
                if wrong:
                    raise PackageError(f"{table}: {wrong}")
    at = TABLES["relations"].index("type")
    if any(row[at] not in RELATIONS for row in tables["relations"]):
        raise PackageError("relations: unknown type")


# --- the tables ------------------------------------------------------------------------

def format_of(tables: dict[str, list]) -> int:
    """The oldest format that can say it. The rows are dicts, or lists as `read_rows` gives them."""
    listed: dict[tuple, list[dict]] = {}
    for r in tables[positions.TABLE]:
        r = r if isinstance(r, dict) else dict(zip(TABLES[positions.TABLE], r))
        listed.setdefault((r["person_id"], r["kind"]), []).append(r)
    if any(isinstance(positions.value_of(rows), list) for rows in listed.values()):
        return 3
    at = TABLES["images"].index("given_date")
    return 2 if any((r["given_date"] if isinstance(r, dict) else r[at]) is not None for r in tables["images"]) else 1


def tables_in(number: int) -> list[str]:
    return [t for t in TABLES if number >= 3 or t not in SINCE_3]


def columns_in(number: int, table: str) -> tuple[str, ...]:
    return tuple(c for c in TABLES[table] if number >= 2 or c not in SINCE_2.get(table, ()))


def has_positions(conn: sqlite3.Connection) -> bool:
    return bool(conn.execute(f"PRAGMA table_info({positions.TABLE})").fetchone())


def has_given_dates(conn: sqlite3.Connection) -> bool:
    return any(r[1] == "given_date" for r in conn.execute("PRAGMA table_info(images)"))


def stored_format(conn: sqlite3.Connection) -> int:
    """Of the database of a package that was checked when it came."""
    return 3 if has_positions(conn) else 2 if has_given_dates(conn) else 1


def create_tables(conn: sqlite3.Connection, number: int) -> None:
    for table in tables_in(number):
        columns = columns_in(number, table)
        target = {name: other for name, other, _ in REFERENCES[table]}
        conn.execute(f"CREATE TABLE {table} (" + ", ".join(
            f"{c} INTEGER PRIMARY KEY" if c == "id" else
            f"{c} TEXT NOT NULL UNIQUE" if c == "stable_id" else
            f"{c} REFERENCES {target[c]}(id)" if c in target else c for c in columns) + ")")


def insert_rows(conn: sqlite3.Connection, tables: dict[str, list], number: int) -> None:
    """The rows have every column of `TABLES`; those the format does not have are left out."""
    for table in tables_in(number):
        columns = TABLES[table]
        there = columns_in(number, table)
        at = [columns.index(c) for c in there]
        conn.executemany(f"INSERT INTO {table} ({', '.join(there)}) VALUES ({', '.join('?' * len(there))})",
                         ([row[i] for i in at] for row in tables[table]))


def read_rows(conn: sqlite3.Connection) -> dict[str, list[list]]:
    """Every row of every table, in an order that does not depend on how they were written."""
    number = stored_format(conn)
    out: dict[str, list[list]] = {t: [] for t in TABLES}
    for table in tables_in(number):
        columns, there = TABLES[table], columns_in(number, table)
        out[table] = [list(r) for r in conn.execute(
            f"SELECT {', '.join(c if c in there else f'NULL AS {c}' for c in columns)} FROM {table} "
            f"ORDER BY {', '.join(there)}")]
    return out


def check_rows(conn: sqlite3.Connection) -> set[str]:
    """Check what the tables say, and return the files they need.

    File names are made of ids, so an id with a slash in it must not get past here.
    """
    if conn.execute("PRAGMA foreign_key_check").fetchone():
        raise PackageError("a row points at something that is not in the package")
    if has_positions(conn):
        _check_positions(conn)
    for table, columns in TABLES.items():
        if "stable_id" in columns:
            for (value,) in conn.execute(f"SELECT stable_id FROM {table}"):
                if not _STABLE_ID.fullmatch(str(value)):
                    raise PackageError(f"{table}: unusable stable_id")
    for (box,) in conn.execute("SELECT bbox_json FROM faces"):
        try:
            good = len(box := json.loads(box)) == 4 and all(type(v) is int for v in box)
        except (TypeError, ValueError):
            good = False
        if not good:
            raise PackageError("faces: unusable box")
    if has_given_dates(conn):
        for (date,) in conn.execute("SELECT given_date FROM images WHERE given_date IS NOT NULL"):
            try:
                good = isinstance(date, str) and photo_date.read(date) == date
            except ValueError:
                good = False
            if not good:
                raise PackageError("images: unusable date")
    files = set()
    for (image,) in conn.execute("SELECT stable_id FROM images"):
        files |= {f"images/{image}.jpg", f"thumbs/{image}.jpg"}
    stored = [r[0] for r in conn.execute(
        "SELECT stored_name FROM documents UNION ALL SELECT stored_name FROM document_files")]
    for name in stored:
        if name == "":      # the app did not have the file either
            continue
        if not isinstance(name, str) or not _STORED_NAME.fullmatch(name):
            raise PackageError("documents: unusable file name")
        if f"documents/{name}" in files:
            raise PackageError("documents: two documents share a file")
        files.add(f"documents/{name}")
    return files


def _check_positions(conn: sqlite3.Connection) -> None:
    """Every entry is one the app could have made, and the column of the person says the first."""
    listed: dict[tuple, list[dict]] = {}
    for person, kind, *parts, number in conn.execute(
            f"SELECT {', '.join(positions.COLUMNS)} FROM {positions.TABLE} ORDER BY sort_order, id"):
        if person is None or kind not in positions.KINDS or type(number) is not int:
            raise PackageError(f"{positions.TABLE}: unusable row")
        listed.setdefault((person, kind), []).append(dict(zip(positions.PARTS, parts)))
    said = {r[0]: dict(zip(positions.KINDS, r[1:])) for r in conn.execute(f"SELECT id, {', '.join(positions.KINDS)} FROM persons")}
    for (person, kind), rows in listed.items():
        try:
            good = positions.value_of(rows) == positions.clean(rows, limits=False) and positions.main(positions.value_of(rows)) == said[person][kind]
        except (ValueError, AttributeError, TypeError):
            good = False
        if not good:
            raise PackageError(f"{positions.TABLE}: unusable entry")


def digest(manifest: dict, tables: dict[str, list[list]], files: dict[str, str]) -> str:
    """What the user reviewed, as one number. `files` maps names to SHA-256.

    The time of publication is left out, so an unchanged project gives the same digest.
    """
    said = {k: v for k, v in manifest.items() if k not in ("digest", "published_at")}
    kept = {t: [c in columns_in(manifest["format"], t) for c in TABLES[t]] for t in SINCE_2}
    tables = {t: rows for t, rows in tables.items() if t in tables_in(manifest["format"])}
    tables = tables | {t: [[v for v, k in zip(row, keep) if k] for row in tables[t]] for t, keep in kept.items()}
    try:
        text = json.dumps([said, tables, files], sort_keys=True, ensure_ascii=True,
                          separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError) as error:
        raise PackageError(f"a value that is neither text nor a number: {error}")
    return hashlib.sha256(text.encode()).hexdigest()


def drop_loose_rows(tables: dict[str, list[dict]]) -> None:
    """Remove rows (or empty the pointer) whose target is not in `tables`."""
    while True:
        ids = {t: {r["id"] for r in rows} for t, rows in tables.items() if "id" in TABLES[t]}
        changed = False
        for table, references in REFERENCES.items():
            for column, target, may_be_empty in references:
                kept = []
                for row in tables[table]:
                    if row[column] is not None and row[column] not in ids[target]:
                        changed = True
                        if not may_be_empty:
                            continue
                        row[column] = None
                    kept.append(row)
                tables[table] = kept
        if not changed:
            return


def counts(tables: dict[str, Iterable]) -> dict[str, int]:
    return {t: len(list(tables[t])) for t in
            ("persons", "relations", "images", "documents", "events", "person_notes")}


# --- receiving -------------------------------------------------------------------------

def unpack(archive: Path, dest: Path, branch_id: str, max_bytes: int, need_space: Callable[[int], None]) -> dict:
    """Check the package and write its content to `dest`. Returns the manifest.

    Raises `PackageError` for anything unexpected. `need_space(bytes)` may raise to stop
    before anything is written. The hub does this with what an app sends, and an app with
    what a hub sends: neither trusts the other.
    """
    try:
        with zipfile.ZipFile(archive) as zf:
            return _unpack(zf, dest, branch_id, max_bytes, need_space)
    except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, sqlite3.Error,
            RuntimeError, OverflowError) as error:
        raise PackageError(f"damaged: {type(error).__name__}") from error


def _unpack(zf: zipfile.ZipFile, dest: Path, branch_id: str, max_bytes: int, need_space) -> dict:
    entries = {i.filename: i for i in zf.infolist()}
    if len(entries) != len(zf.infolist()) or len(entries) > MAX_ENTRIES:
        raise PackageError("too many files, or two with the same name")
    if sum(i.file_size for i in entries.values()) > max_bytes:
        raise PackageError("too large")
    for name, limit in ((MANIFEST, 2**20), (DATABASE, MAX_DATABASE_BYTES)):
        if name not in entries:
            raise PackageError(f"{name} is missing")
        if entries[name].file_size > limit:
            raise PackageError(f"{name} is too large")
    need_space(sum(i.file_size for i in entries.values()))

    manifest = _manifest(zf.read(MANIFEST), branch_id)
    dest.mkdir()
    sent = dest.with_name("sent.db")
    _extract(zf, DATABASE, sent)
    try:
        files, rows = _own_database(sent, dest / DATABASE, manifest["format"])
    finally:
        sent.unlink()
    # The names come from the checked rows, never from the archive, so no path in the
    # archive can choose where something is written.
    if files != set(entries) - {MANIFEST, DATABASE}:
        raise PackageError("the files do not match the tables")
    for folder in ("images", "thumbs", "documents"):
        (dest / folder).mkdir()
    hashes = {name: _extract(zf, name, dest / name) for name in files}
    at, text = (TABLES["documents"].index(c) for c in ("stored_name", "is_text"))
    for row in rows["documents"]:
        if row[text] and row[at]:
            try:
                (dest / "documents" / row[at]).read_text(encoding="utf-8")
            except UnicodeDecodeError as error:
                raise PackageError("documents: a text that is none") from error
    if digest(manifest, rows, hashes) != manifest["digest"]:
        raise PackageError("the digest does not match the content")
    return manifest


def _manifest(raw: bytes, branch_id: str) -> dict:
    try:
        manifest = json.loads(raw)
        if type(manifest["format"]) is not int or manifest["format"] not in FORMATS:
            raise PackageError(f"format {manifest['format']!r}, this program reads {' and '.join(map(str, FORMATS))}")
        for name in ("title", "published_at"):      # half a character can be neither stored nor shown
            str(manifest[name]).encode()
        good = (set(manifest) == {"format", "branch_id", "title", "published_at", "digest", "counts"}
                and all(isinstance(manifest[k], str) for k in ("title", "published_at", "digest"))
                and 0 < len(manifest["title"].strip()) <= 200 and isinstance(manifest["counts"], dict))
    except (ValueError, KeyError, TypeError) as error:
        raise PackageError(f"{MANIFEST} is not readable") from error
    if not good:
        raise PackageError(f"{MANIFEST} is not as expected")
    if manifest["branch_id"] != branch_id:
        raise PackageError("made for another branch")
    return manifest


def _extract(zf: zipfile.ZipFile, name: str, dest: Path) -> str:
    """Write one entry and return its SHA-256. zipfile checks the CRC and the size."""
    sha = hashlib.sha256()
    with zf.open(name) as source, open(dest, "wb") as out:
        while chunk := source.read(2**20):
            sha.update(chunk)
            out.write(chunk)
    return sha.hexdigest()


def _own_database(sent: Path, dest: Path, number: int) -> tuple[set[str], dict[str, list[list]]]:
    """Copy the expected rows into a database made here.

    A SQLite file can carry views, triggers and expressions. None of that is ever opened
    again after this, and what would give more than the file holds is refused before it is read.
    """
    conn = sqlite3.connect(f"{sent.as_uri()}?mode=ro&immutable=1", uri=True)
    try:
        conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, MAX_VALUE_BYTES)
        conn.execute("PRAGMA trusted_schema = OFF")
        conn.execute("PRAGMA ignore_check_constraints = ON")     # they would be worked out, and ours has none
        found, computed = {}, False
        for kind, name in conn.execute(
                "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").fetchall():
            if kind != "table" or name not in TABLES:
                raise PackageError(f"unexpected {kind} in {DATABASE}")
            columns = conn.execute(f"PRAGMA table_xinfo({name})").fetchall()
            computed |= any(default is not None or hidden for *_, default, _, hidden in columns)
            found[name] = {c[1] for c in columns}
        if found != {t: set(columns_in(number, t)) for t in tables_in(number)}:
            raise PackageError(f"{DATABASE} does not have the expected tables")
        if computed:
            raise PackageError(f"computed columns in {DATABASE}")
        if conn.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise PackageError(f"{DATABASE} is damaged")
        if sum(conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in found) > MAX_ROWS:
            raise PackageError(f"too many rows in {DATABASE}")
        rows = read_rows(conn)
    except sqlite3.DataError as error:       # SQLite's word for more than the limit
        raise PackageError(f"a value in {DATABASE} is too long") from error
    finally:
        conn.close()
    check_values(rows)
    conn = sqlite3.connect(dest)
    try:
        create_tables(conn, number)
        insert_rows(conn, rows, number)
        conn.commit()
        return check_rows(conn), rows
    finally:
        conn.close()
