import gc
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import threading
import unicodedata
import uuid
import zipfile
from contextlib import closing
from datetime import datetime
from pathlib import Path, PureWindowsPath
from typing import Iterable

from .database import DEFAULT_DOCUMENT_TYPES, STABLE_ID_TABLES
from . import library_roots, positions, privacy


def ensure_stable_ids(db_path: Path) -> int:
    """Fill in any missing `stable_id` in the **source** database. Returns the count.

    This has to run against the source, not the export copy. An id invented in
    the copy is thrown away with it, so the same person would leave under a
    different identity on every send and the recipient's merge would see a
    stranger each time — which is exactly the failure the column exists to
    prevent. `images.stable_id` was backfilled that way and had this bug.

    Startup migration (`_backfill_stable_ids`) normally gets there first; this
    is the guard for a row created since, because an export does not restart
    the process.
    """
    filled = 0
    conn = sqlite3.connect(str(db_path))
    try:
        for table in STABLE_ID_TABLES:
            try:
                ids = [
                    r[0] for r in conn.execute(
                        f"SELECT id FROM {table} WHERE stable_id IS NULL"
                    ).fetchall()
                ]
            except sqlite3.OperationalError:
                continue        # table or column not there yet
            for row_id in ids:
                conn.execute(
                    f"UPDATE {table} SET stable_id=? WHERE id=?",
                    (str(uuid.uuid4()), row_id),
                )
            filled += len(ids)
        conn.commit()
    finally:
        conn.close()
        gc.collect()
    return filled


def _sha256_file(path: Path) -> str | None:
    try:
        h = hashlib.sha256()
        with open(path, 'rb') as f:
            for chunk in iter(lambda: f.read(65536), b''):
                h.update(chunk)
        return h.hexdigest()
    except Exception:
        return None


def _build_local_image_index(projects_dir: Path, exclude_id: str) -> dict[str, str]:
    """Return {key → abs_path} index of all images in existing local projects.

    Keys have the form ``stid:<stable_id>`` or ``hash:<content_hash>``.
    Only files that actually exist on disk are indexed.
    Silently skips projects whose DB doesn't have the identity columns yet.
    """
    index: dict[str, str] = {}
    try:
        dirs = list(projects_dir.iterdir())
    except Exception:
        return index
    for proj_dir in dirs:
        if not proj_dir.is_dir() or proj_dir.name == exclude_id:
            continue
        db_path = proj_dir / "photo_organizer.db"
        if not db_path.exists():
            continue
        try:
            conn = sqlite3.connect(str(db_path))
            conn.row_factory = sqlite3.Row
            try:
                rows = conn.execute(
                    "SELECT path, stable_id, content_hash FROM images "
                    "WHERE stable_id IS NOT NULL OR content_hash IS NOT NULL"
                ).fetchall()
            except Exception:
                rows = []  # old schema without identity columns
            finally:
                conn.close()
            for row in rows:
                if not Path(row['path']).is_file():
                    continue
                if row['stable_id']:
                    index.setdefault(f"stid:{row['stable_id']}", row['path'])
                if row['content_hash']:
                    index.setdefault(f"hash:{row['content_hash']}", row['path'])
        except Exception:
            pass
    return index


def _make_id(name: str) -> str:
    ascii_name = unicodedata.normalize("NFD", name).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^\w\s]", "", ascii_name.lower()).strip()
    slug = re.sub(r"\s+", "_", slug) or "project"
    ts = int(datetime.now().timestamp())
    return f"{slug}_{ts}"


def _vacuum_copy(source: Path, dest: Path) -> None:
    """Create a clean, WAL-free copy of a SQLite DB using VACUUM INTO."""
    conn = sqlite3.connect(str(source))
    try:
        conn.execute(f"VACUUM INTO '{str(dest)}'")
        with closing(sqlite3.connect(str(dest))) as copy, copy:
            positions.settle(copy)      # what an older version of the app left behind does not travel
    finally:
        conn.close()
        gc.collect()


def _columns(conn: sqlite3.Connection, table: str) -> list[str]:
    """Column names of a table, or [] when an older schema does not have it.

    Asked of the schema on purpose. Catching the failure of a statement instead
    cannot tell a missing table from a foreign key that refused the delete, and
    that is how private rows used to survive into the archive.
    """
    return [r[1] for r in conn.execute(f'PRAGMA table_info("{table}")')]


def _delete_from(conn: sqlite3.Connection, table: str, where_clause: str) -> None:
    """Delete rows from a table that an older schema may not have."""
    if _columns(conn, table):
        conn.execute(f"DELETE FROM {table} WHERE {where_clause}")


def _delete_images_where(conn: sqlite3.Connection, where_clause: str) -> None:
    """Delete the images `where_clause` selects, children first.

    Every image delete in this module goes through here. The ids are settled
    before anything is deleted, because a clause usually asks about `faces`,
    which this empties on the way.

    `images.duplicate_of` points back into the same table and declares no
    action, so a duplicate that stays has to let go of an original that leaves.
    It then becomes an ordinary unscanned photo, as `_release_duplicates_of` in
    `main.py` does.
    """
    ids = _id_csv(r[0] for r in conn.execute(f"SELECT id FROM images WHERE {where_clause}"))
    if not ids:
        return
    for table in ("event_images", "document_images", "faces"):
        _delete_from(conn, table, f"image_id IN ({ids})")
    if "duplicate_of" in _columns(conn, "images"):
        conn.execute(
            "UPDATE images SET duplicate_of = NULL, scan_status = CASE WHEN scan_status IN "
            "('exact_duplicate', 'near_duplicate') THEN 'pending' ELSE scan_status END "
            f"WHERE duplicate_of IN ({ids})"
        )
    conn.execute(f"DELETE FROM images WHERE id IN ({ids})")


def _delete_images(conn: sqlite3.Connection, keep_subquery: str) -> None:
    """Delete images (and dependent rows) that don't match keep_subquery."""
    _delete_images_where(conn, f"id NOT IN ({keep_subquery})")


def _noise_cluster(conn: sqlite3.Connection) -> int:
    """The id of the cluster unnamed faces belong to, created if missing."""
    row = conn.execute("SELECT id FROM clusters WHERE label = -1").fetchone()
    if row:
        return row[0]
    return conn.execute("INSERT INTO clusters (label, person_id) VALUES (-1, NULL)").lastrowid


def _delete_document_children(conn: sqlite3.Connection, where_clause: str) -> None:
    """Remove rows hanging off documents matched by where_clause (on document_id).

    `transcript_pages` is here for an export that carries its scans: the app
    keeps a transcript when its document is deleted, but in the copy it is the
    text of a document that is not travelling.
    """
    for table in ("document_citations", "document_images", "document_files",
                  "document_description_citations", "transcript_pages"):
        _delete_from(conn, table, where_clause)


def _delete_documents(conn: sqlite3.Connection, where_clause: str) -> None:
    """Delete the documents `where_clause` selects, children first.

    Every document delete in this module goes through here. The export
    connection runs with **foreign keys on**, and the child tables disagree
    about what that means: `document_persons`, `document_images` and
    `document_files` cascade, `sources` and `transcript_pages` set null, and
    `document_notes` / `document_citations` /
    `document_description_citations` declare no action at all — so a document
    carrying a note cannot be deleted until the note is gone, and the attempt
    fails the whole statement. Hand-rolling the order at each call site is what
    left a person-scoped export unable to drop anybody who had written a note
    on a document.
    """
    inner = f"SELECT id FROM documents WHERE {where_clause}"
    _delete_from(conn, "document_note_citations",
                 f"note_id IN (SELECT id FROM document_notes WHERE document_id IN ({inner}))")
    _delete_from(conn, "document_notes", f"document_id IN ({inner})")
    _delete_document_children(conn, f"document_id IN ({inner})")
    # Cascaded by the FK, but the export is explicit about its deletes so the
    # shipped database never depends on which pragma was in force.
    conn.execute(f"DELETE FROM document_persons WHERE document_id IN ({inner})")
    conn.execute(f"DELETE FROM documents WHERE {where_clause}")


def _delete_events(conn: sqlite3.Connection, where_clause: str) -> None:
    """Delete the events `where_clause` selects, children first.

    Every event delete in this module goes through here. `event_images`,
    `event_persons` and `event_description_citations` all declare no ON DELETE
    action — the tables `create_all()` builds come from the models, so the
    CASCADE written in the migration block never applies — and this connection
    runs with foreign keys **on**, so an event still carrying any of them
    cannot be deleted and the failing statement takes the whole delete with it.
    That is how a private event with photos would otherwise survive into a ZIP.
    """
    inner = f"SELECT id FROM events WHERE {where_clause}"
    conn.execute(f"DELETE FROM event_images WHERE event_id IN ({inner})")
    _delete_from(conn, "event_description_citations", f"event_id IN ({inner})")
    conn.execute(f"DELETE FROM event_persons WHERE event_id IN ({inner})")
    conn.execute(f"DELETE FROM events WHERE {where_clause}")


def _delete_relation_citations(conn: sqlite3.Connection, rel_where: str) -> None:
    """Drop the marriage citations of the relations `rel_where` selects.

    Must run **before** the relations themselves. `citations.relation_id`
    (v15+) is a plain FK with no cascade, and foreign keys are on for this
    connection, so deleting the marriage first fails the constraint.
    """
    if "relation_id" in _columns(conn, "citations"):
        conn.execute(
            f"DELETE FROM citations WHERE relation_id IN (SELECT id FROM relations WHERE {rel_where})"
        )


def _keep_clause(kept_ids: Iterable[int] | None) -> str:
    """An ` AND id NOT IN (…)` fragment, or "" when nothing is exempt.

    Hand-picked records are exempt from the *person* filter only. Everything
    after it still applies — a record marked private, or of a kind the profile
    switched off, does not come back because somebody ticked it. Naming a
    record says "this one belongs in the archive despite whose it is", not
    "ignore the rules".
    """
    ids = _id_csv(kept_ids)
    return f" AND id NOT IN ({ids})" if ids else ""


def _id_csv(ids: Iterable[int] | None) -> str:
    """A comma-separated id list, or "" when there is nothing to list."""
    return ",".join(str(int(i)) for i in (ids or []))


def _delete_persons(
    conn: sqlite3.Connection, where_clause: str,
    keep_document_ids: Iterable[int] | None = None,
    drop_unowned: bool = True,
) -> None:
    """Delete persons matching where_clause after cleaning up all FK child tables.

    `drop_unowned` also drops the documents that belong to the project rather
    than to anyone, which is right when the export is narrowed to some people
    and wrong when a few are taken out of a whole one.
    """
    conn.execute(f"""
        DELETE FROM note_citations
        WHERE note_id IN (SELECT id FROM person_notes WHERE person_id IN (SELECT id FROM persons WHERE {where_clause}))
    """)
    conn.execute(f"DELETE FROM person_notes WHERE person_id IN (SELECT id FROM persons WHERE {where_clause})")
    conn.execute(f"DELETE FROM citations WHERE person_id IN (SELECT id FROM persons WHERE {where_clause})")
    conn.execute(f"DELETE FROM event_persons WHERE person_id IN (SELECT id FROM persons WHERE {where_clause})")
    # A document owned by someone leaving the export but linked to someone
    # staying changes hands instead of being deleted — the rule `delete_person`
    # in `main.py` already follows. `document_persons` is what every document
    # listing joins on, so the document is on the kept person's page; deleting
    # it because of who happens to hold `documents.person_id` would take it off
    # a page the exported project still shows.
    kept = f"SELECT id FROM persons WHERE NOT ({where_clause})"
    conn.execute(f"""
        UPDATE documents SET person_id = (
            SELECT dp.person_id FROM document_persons dp
            WHERE dp.document_id = documents.id AND dp.person_id IN ({kept})
            ORDER BY dp.person_id LIMIT 1
        )
        WHERE person_id IN (SELECT id FROM persons WHERE {where_clause})
          AND EXISTS (
            SELECT 1 FROM document_persons dp2
            WHERE dp2.document_id = documents.id AND dp2.person_id IN ({kept})
          )
    """)
    # A hand-picked document outlives its owner: it stays in the archive while
    # they leave it, so the column naming them has to let go first or the delete
    # below fails the foreign key. It becomes a document of the project, which
    # is what an archive holding a document without its owner actually has.
    # Ordered after the hand-over above, so a co-linked person who is staying
    # still gets it and only a genuinely ownerless one falls through to NULL.
    kept_csv = _id_csv(keep_document_ids)
    if kept_csv:
        conn.execute(
            f"UPDATE documents SET person_id = NULL "
            f"WHERE person_id IN (SELECT id FROM persons WHERE {where_clause}) "
            f"AND id IN ({kept_csv})"
        )
    conn.execute(f"DELETE FROM document_persons WHERE person_id IN (SELECT id FROM persons WHERE {where_clause})")
    keep = _keep_clause(keep_document_ids)
    _delete_documents(conn, f"person_id IN (SELECT id FROM persons WHERE {where_clause}){keep}")
    # Documents nobody owns belong to the project as a whole, not to anyone in
    # the narrowed selection, so an export scoped to a person or cluster set
    # leaves them behind. `person_id IN (…)` above is never true of NULL, which
    # is why this needs a statement of its own.
    if drop_unowned:
        _delete_documents(
            conn,
            "person_id IS NULL AND id NOT IN (SELECT document_id FROM document_persons)" + keep,
        )
    _delete_relation_citations(conn, f"""
        person_a_id IN (SELECT id FROM persons WHERE {where_clause})
     OR person_b_id IN (SELECT id FROM persons WHERE {where_clause})
    """)
    conn.execute(f"""
        DELETE FROM relations
        WHERE person_a_id IN (SELECT id FROM persons WHERE {where_clause})
           OR person_b_id IN (SELECT id FROM persons WHERE {where_clause})
    """)
    # CASCADE would handle these two but we are explicit.
    _delete_from(conn, positions.TABLE, f"person_id IN (SELECT id FROM persons WHERE {where_clause})")
    _delete_from(conn, "person_subclusters", f"person_id IN (SELECT id FROM persons WHERE {where_clause})")
    conn.execute(f"DELETE FROM persons WHERE {where_clause}")


# Everything a person row carries beyond who they are and how they connect.
# Redaction empties these; the name parts, `sex` and `stable_id` stay behind.
# The lists behind `occupation` and `education` are rows, deleted beside it.
_REDACTED_COLUMNS = (
    "birth_year", "birth_date", "birth_place",
    "christening_year", "christening_date", "christening_place",
    "death_year", "death_date", "death_place",
    "burial_year", "burial_date", "burial_place",
    "occupation", "religion", "nationality", "cause_of_death", "education",
    "notes", "hidden_auto_events", "thumbnail_face_id",
)


# Of a relation, when one of the two is redacted: it is about them as much as about the other one.
_REDACTED_MARRIAGE = ("marriage_year", "marriage_date", "marriage_place", "divorce_year", "divorce_date", "divorce_place")


def _id_list(conn: sqlite3.Connection, where_clause: str) -> str:
    """Resolve a persons `where_clause` to a literal id list, or "" if empty.

    The strip helpers below *update* some of the rows they select, so a clause
    naming a column one of them is about to blank would match a shrinking set
    as the statement ran. Resolving once removes the whole class of problem.
    """
    ids = [r[0] for r in conn.execute(f"SELECT id FROM persons WHERE {where_clause}")]
    return ",".join(str(i) for i in ids)


def _delete_notes(conn: sqlite3.Connection, where_clause: str) -> None:
    """Delete the person notes `where_clause` selects. Citations first."""
    conn.execute(
        f"DELETE FROM note_citations WHERE note_id IN "
        f"(SELECT id FROM person_notes WHERE {where_clause})"
    )
    conn.execute(f"DELETE FROM person_notes WHERE {where_clause}")


def _strip_notes(conn: sqlite3.Connection, id_list: str) -> None:
    """Remove these people's own written material."""
    _delete_notes(conn, f"person_id IN ({id_list})")


def _strip_events(conn: sqlite3.Connection, id_list: str) -> None:
    """Unlink these people from every event.

    The events themselves are left to the orphan sweep in `build_export_db`,
    which knows the full child list — an event that still has other
    participants is somebody else's event and stays.
    """
    conn.execute(f"DELETE FROM event_persons WHERE person_id IN ({id_list})")


def _strip_photos(conn: sqlite3.Connection, id_list: str) -> None:
    """Take these people's name off their faces.

    Only half the job: which images travel at all is decided much earlier, from
    the cluster derivation in `build_export_db`. This is what keeps a photo that
    travels for somebody else's sake from arriving labelled with theirs.
    """
    conn.execute(f"DELETE FROM person_subclusters WHERE person_id IN ({id_list})")
    conn.execute(f"UPDATE clusters SET person_id = NULL WHERE person_id IN ({id_list})")


def _strip_documents(conn: sqlite3.Connection, id_list: str) -> None:
    """Remove these people's documents, handing over the shared ones first.

    A document that somebody outside `id_list` is also linked to is *their*
    document too, and it stays with them — the same rule `_delete_persons` and
    `delete_person` in `main.py` both follow. `documents.person_id` records only
    who uploaded it; `document_persons` is what every listing joins on.
    """
    kept = f"SELECT id FROM persons WHERE id NOT IN ({id_list})"
    conn.execute(f"""
        UPDATE documents SET person_id = (
            SELECT dp.person_id FROM document_persons dp
            WHERE dp.document_id = documents.id AND dp.person_id IN ({kept})
            ORDER BY dp.person_id LIMIT 1
        )
        WHERE person_id IN ({id_list})
          AND EXISTS (
            SELECT 1 FROM document_persons dp2
            WHERE dp2.document_id = documents.id AND dp2.person_id IN ({kept})
          )
    """)
    conn.execute(f"DELETE FROM document_persons WHERE person_id IN ({id_list})")
    _delete_documents(conn, f"person_id IN ({id_list})")


# What a `strip` rule can hold back, mapped to the helper that does it. Mirrors
# `CONTENT_KINDS` in `share_filter.py`; a kind added there needs an entry here
# or the rule is accepted, previewed, and then quietly ignored by the export.
_STRIP_HANDLERS = {
    "notes": _strip_notes,
    "events": _strip_events,
    "images": _strip_photos,
    "documents": _strip_documents,
}


def apply_content_strips(
    conn: sqlite3.Connection, strips: dict[str, list[int]] | None,
) -> None:
    """Hold back material from people who are otherwise fully in the archive.

    Excluding somebody removes them from the tree and breaks the line through
    them; redaction empties them entirely and is decided by whether they are
    alive. This is the third answer — *they belong in the tree, their papers are
    not what this archive is about* — which is the ordinary case when a relative
    asked about their own side of the family.
    """
    for kind, handler in _STRIP_HANDLERS.items():
        ids = (strips or {}).get(kind) or []
        if ids:
            handler(conn, ",".join(str(int(i)) for i in ids))


def _redact_persons(conn: sqlite3.Connection, where_clause: str) -> int:
    """Empty out matching persons without removing them. Returns how many.

    Deleting a living person from a shared branch is the obvious thing to do and
    the wrong one: they are usually the link between the generation the
    recipient knows and the one they are researching, and taking them out leaves
    two halves of a family with nothing joining them. So the row and both its
    `relations` survive — the chain holds — while everything that makes it a
    biography goes.

    Redaction is every content strip at once plus the person's own columns,
    built from the same helpers rather than a second copy of them: the two
    features answer different questions but do the same work underneath, and a
    table added to one and forgotten in the other is how a leak gets in.

    The name parts and `sex` stay. They are what makes the surviving link
    legible ("this is your aunt"), and a chain of blanks is not a tree anybody
    can read. A profile that cannot share even that should exclude rather than
    redact.

    Their photographs are handled earlier, where the export decides which
    clusters travel: see `redact_person_ids` in `build_export_db`.
    """
    id_list = _id_list(conn, where_clause)
    if not id_list:
        return 0

    _strip_notes(conn, id_list)
    conn.execute(f"DELETE FROM citations WHERE person_id IN ({id_list})")
    _strip_events(conn, id_list)
    _strip_photos(conn, id_list)
    _strip_documents(conn, id_list)
    _delete_from(conn, positions.TABLE, f"person_id IN ({id_list})")

    conn.execute(
        "UPDATE persons SET " + ", ".join(f"{c} = NULL" for c in _REDACTED_COLUMNS)
        + f" WHERE id IN ({id_list})"
    )
    touching = f"person_a_id IN ({id_list}) OR person_b_id IN ({id_list})"
    _delete_relation_citations(conn, touching)
    marriage = [c for c in _columns(conn, "relations") if c in _REDACTED_MARRIAGE]
    conn.execute("UPDATE relations SET " + ", ".join(f"{c} = NULL" for c in marriage) + f" WHERE {touching}")
    return id_list.count(",") + 1


# ── privacy ───────────────────────────────────────────────────────────────────
#
# What is held back is decided in `privacy.py`. This is the part that removes it
# from a copy, in three steps: `strip_private` before anything is selected,
# `settle_private_people` once it is known who travels, and `verify_private_gone`
# last. Nothing here swallows an error: a statement that fails has left
# something behind.

# Tables whose rows cite a source.
_CITING_TABLES = ("citations", "note_citations", "document_citations",
                  "document_description_citations", "document_note_citations",
                  "event_description_citations")


def held_back(conn: sqlite3.Connection) -> privacy.HeldBack:
    """`privacy.held_back` over a plain sqlite3 connection."""
    return privacy.held_back(lambda sql: conn.execute(sql).fetchall())


def strip_private(conn: sqlite3.Connection, held: privacy.HeldBack) -> None:
    """Remove everything held back, except the rows of the private people.

    Those rows stay until the selection is known, because whether one of them
    holds the tree together depends on who else travels.
    """
    people = _id_csv(held.persons)
    own_clusters = _id_csv(held.person_clusters)
    private_clusters = _id_csv(held.clusters - set(held.person_clusters))

    # First, so that its id cannot be one that a delete below has just freed.
    noise = _noise_cluster(conn)

    _delete_events(conn, f"id IN ({_id_csv(held.events)})")
    _delete_documents(conn, f"id IN ({_id_csv(held.documents)})")
    notes = _id_csv(held.notes)
    _delete_from(conn, "note_citations", f"note_id IN ({notes})")
    _delete_from(conn, "person_notes", f"id IN ({notes})")

    if people:
        _strip_events(conn, people)
        _strip_documents(conn, people)
    _delete_from(conn, "citations", f"id IN ({_id_csv(held.citations)})")
    conn.execute(f"DELETE FROM relations WHERE id IN ({_id_csv(held.relations)})")

    # A held-back person's faces are deleted rather than made unknown: an
    # embedding is still about them, and an unnamed face asks to be named.
    conn.execute(f"DELETE FROM faces WHERE cluster_id IN ({own_clusters})")
    _delete_images_where(conn, f"id IN ({_id_csv(held.images)})")
    conn.execute(
        f"UPDATE faces SET cluster_id = {noise}, manually_assigned = 0 "
        f"WHERE cluster_id IN ({private_clusters})"
    )
    conn.execute(f"DELETE FROM clusters WHERE id IN ({_id_csv(held.clusters)})")
    if "is_private" in _columns(conn, "clusters"):
        conn.execute(f"UPDATE clusters SET is_private = 0 WHERE id = {noise}")
    if people:
        _delete_from(conn, "person_subclusters", f"person_id IN ({people})")
        _delete_from(conn, positions.TABLE, f"person_id IN ({people})")
    if "thumbnail_face_id" in _columns(conn, "persons"):
        conn.execute("UPDATE persons SET thumbnail_face_id = NULL "
                     "WHERE thumbnail_face_id NOT IN (SELECT id FROM faces)")

    sources = _id_csv(held.sources)
    if sources:
        for table in _CITING_TABLES:
            _delete_from(conn, table, f"source_id IN ({sources})")
        conn.execute(f"DELETE FROM sources WHERE id IN ({sources})")


def _strip_pulled(conn: sqlite3.Connection, left_out: dict[str, Iterable[int]]) -> None:
    """Remove records that came from somebody else's branch, with everything on them."""
    def ids(table: str) -> set[int]:
        return {int(i) for i in left_out.get(table) or ()}

    people, sources = ids("persons"), ids("sources")
    clusters = {c: p for c, p in conn.execute(
        "SELECT id, person_id FROM clusters WHERE person_id IS NOT NULL AND label != -1") if p in people}
    relations = _id_csv(ids("relations"))
    _delete_relation_citations(conn, f"id IN ({relations})")
    strip_private(conn, privacy.HeldBack(
        persons=people, relations=ids("relations"), notes=ids("person_notes"), documents=ids("documents"),
        events=ids("events"), images=ids("images"), sources=sources, clusters=set(clusters),
        person_clusters=clusters))
    _delete_persons(conn, f"id IN ({_id_csv(people)})", drop_unowned=False)


def settle_private_people(conn: sqlite3.Connection, held: privacy.HeldBack) -> None:
    """Turn the private people the tree hangs on into placeholders, drop the rest."""
    present = {r[0] for r in conn.execute("SELECT id FROM persons")}
    private = present & held.persons
    if not private:
        return
    kept = privacy.placeholder_ids(
        private, present - private,
        conn.execute("SELECT person_a_id, person_b_id FROM relations").fetchall(),
    )
    _delete_persons(conn, f"id IN ({_id_csv(private - kept)})", drop_unowned=False)
    if not kept:
        return

    ids = _id_csv(kept)
    # Every column but these, so that one added later is blank by default.
    blank = [c for c in _columns(conn, "persons")
             if c not in ("id", "stable_id", "is_private", "is_placeholder")]
    # One received from somebody else keeps the id its owner knows it by, and so do its relations.
    known = {r[0] for r in conn.execute(f"SELECT id FROM persons WHERE is_placeholder = 1 AND id IN ({ids})")}
    for pid, stable_id in conn.execute(f"SELECT id, stable_id FROM persons WHERE id IN ({_id_csv(kept - known)})").fetchall():
        conn.execute("UPDATE persons SET stable_id = ? WHERE id = ?", (privacy.placeholder_stable_id(stable_id), pid))
    conn.execute(
        "UPDATE persons SET is_private = 0, is_placeholder = 1, "
        + ", ".join(f'"{c}" = NULL' for c in blank) + f" WHERE id IN ({ids})"
    )

    touching = f"person_a_id IN ({ids}) OR person_b_id IN ({ids})"
    blank = [c for c in _columns(conn, "relations")
             if c not in ("id", "stable_id", "type", "person_a_id", "person_b_id", "is_private")]
    own = _id_csv(kept - known)
    for rid, stable_id in conn.execute(
            f"SELECT id, stable_id FROM relations WHERE person_a_id IN ({own}) OR person_b_id IN ({own})").fetchall():
        conn.execute("UPDATE relations SET stable_id = ? WHERE id = ?",
                     (privacy.placeholder_stable_id(stable_id), rid))
    conn.execute("UPDATE relations SET " + ", ".join(f'"{c}" = NULL' for c in blank)
                 + f" WHERE {touching}")


def _linking_texts(conn: sqlite3.Connection) -> Iterable[tuple[str, str, int, str]]:
    """Every text value holding an internal link: (table, column, rowid, text).

    Read off the schema, so a text column added later is covered without anyone
    remembering to list it.
    """
    for (table,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
        for col in _columns(conn, table):
            for rowid, text in conn.execute(
                    f'SELECT rowid, "{col}" FROM "{table}" '
                    f'WHERE typeof("{col}") = \'text\' AND "{col}" LIKE \'%](#%\'').fetchall():
                yield table, col, rowid, text


def _absence_tests(conn: sqlite3.Connection):
    """Three predicates: is this person, this document, this photo absent from the copy?"""
    where = " WHERE is_placeholder = 0" if "is_placeholder" in _columns(conn, "persons") else ""
    people = {r[0] for r in conn.execute("SELECT id FROM persons" + where)}
    documents = {r[0] for r in conn.execute("SELECT id FROM documents")}
    images = {r[0] for r in conn.execute("SELECT id FROM images")}
    return (lambda i: i not in people), (lambda i: i not in documents), (lambda i: i not in images)


def neutralise_absent_mentions(conn: sqlite3.Connection) -> None:
    """Take the name out of every mention of somebody who is not in the copy, and the words of
    every link to a document or a photo that is not."""
    absent = _absence_tests(conn)
    for table, col, rowid, text in list(_linking_texts(conn)):
        clean = privacy.neutralise_mentions(text, *absent)
        if clean != text:
            conn.execute(f'UPDATE "{table}" SET "{col}" = ? WHERE rowid = ?', (clean, rowid))


def text_document_bodies(conn: sqlite3.Connection, docs_dir: Path) -> dict[str, bytes]:
    """{stored name: body} of the text documents in the finished copy `conn`, without the
    name of anybody who is not in it.

    The body is a file, which the filter of the database does not see. An export writes
    these bytes instead of the file. Everything else in the body stays byte for byte.
    """
    if "is_text" not in _columns(conn, "documents"):
        return {}
    absent = _absence_tests(conn)
    bodies: dict[str, bytes] = {}
    for doc_id, name in conn.execute("SELECT id, stored_name FROM documents WHERE is_text = 1"):
        if not (docs_dir / name).is_file():
            continue
        text = (docs_dir / name).read_bytes().decode("utf-8", "surrogateescape")
        clean = privacy.neutralise_mentions(text, *absent)
        if privacy.mentions_absent(clean, *absent):
            raise privacy.PrivacyError(
                f"The export was stopped: text document {doc_id} still mentions somebody who is not in it")
        bodies[name] = clean.encode("utf-8", "surrogateescape")
    return bodies


def _forget_absent_in_scans(conn: sqlite3.Connection, everyone: set[int]) -> None:
    """Take what the scans say about people who are not in the copy out of it.

    A match keeps names as plain JSON, and a report or an answer repeats them in its own words, so
    there is no link to neutralise. The matches of the others stay; the reports can be made again.
    """
    person_gone, *_ = _absence_tests(conn)
    if not any(person_gone(i) for i in everyone):
        return
    for table, columns in (("transcript_pages", ("corroboration", "relevance_note")),
                           ("transcript_batches", ("analysis", "analysis_steps")),
                           ("transcript_questions", ("answer", "steps"))):
        present = [c for c in columns if c in _columns(conn, table)]
        if present:
            conn.execute(f"UPDATE {table} SET " + ", ".join(f"{c} = NULL" for c in present))


def _origins(conn: sqlite3.Connection) -> set[tuple[str, str]]:
    """The records in the copy that have a mark of where they came from."""
    if not _columns(conn, "hub_links"):
        return set()
    return {(kind, r[0]) for (kind,) in conn.execute("SELECT DISTINCT kind FROM hub_links").fetchall() if _columns(conn, kind)
            for r in conn.execute(f"SELECT stable_id FROM {kind} WHERE stable_id IN (SELECT local_id FROM hub_links WHERE kind = ?)",
                                  (kind,))}


def _cited_sources(conn: sqlite3.Connection) -> set[int]:
    return {r[0] for table in _CITING_TABLES if _columns(conn, table)
            for r in conn.execute(f"SELECT source_id FROM {table} WHERE source_id IS NOT NULL")}


def verify_private_gone(
    conn: sqlite3.Connection, held: privacy.HeldBack, broken_before: set[tuple] = frozenset(),
) -> None:
    """Raise `PrivacyError` if the finished copy still holds anything private.

    Asks the result rather than trusting the steps above. `broken_before` lists
    the foreign key violations the source already had, which are not this
    export's doing.
    """
    problems: list[str] = []
    tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")]

    def count(what: str, sql: str) -> None:
        n = conn.execute(sql).fetchone()[0]
        if n:
            problems.append(f"{what}: {n}")

    for table in tables:
        cols = _columns(conn, table)
        if "is_private" in cols:
            count(f"private {table}", f'SELECT COUNT(*) FROM "{table}" WHERE is_private = 1')
        # Whoever is still here of the held-back people has nothing attached.
        if "person_id" in cols and held.persons:
            count(f"{table} of private people",
                  f'SELECT COUNT(*) FROM "{table}" WHERE person_id IN ({_id_csv(held.persons)})')
    for table, ids in (("person_notes", held.notes), ("documents", held.documents),
                       ("events", held.events), ("images", held.images),
                       ("clusters", held.clusters), ("sources", held.sources),
                       ("relations", held.relations), ("citations", held.citations)):
        if ids and table in tables:
            count(f"held-back {table}", f"SELECT COUNT(*) FROM {table} WHERE id IN ({_id_csv(ids)})")

    if held.persons:
        ids = _id_csv(held.persons)
        blank = [c for c in _columns(conn, "persons")
                 if c not in ("id", "stable_id", "is_private", "is_placeholder")]
        count("private people with data",
              f"SELECT COUNT(*) FROM persons WHERE id IN ({ids}) AND (is_placeholder = 0 OR "
              + " OR ".join(f'"{c}" IS NOT NULL' for c in blank) + ")")
        blank = [c for c in _columns(conn, "relations")
                 if c not in ("id", "stable_id", "type", "person_a_id", "person_b_id", "is_private")]
        count("placeholder relations with data",
              f"SELECT COUNT(*) FROM relations WHERE (person_a_id IN ({ids}) OR person_b_id IN ({ids})) "
              "AND (" + " OR ".join(f'"{c}" IS NOT NULL' for c in blank) + ")")

    absent = _absence_tests(conn)
    linking = {f"{table}.{col}" for table, col, _r, text in _linking_texts(conn)
               if privacy.mentions_absent(text, *absent)}
    if linking:
        problems.append("mentions of absent people or records in " + ", ".join(sorted(linking)))

    broken = {tuple(r) for r in conn.execute("PRAGMA foreign_key_check")} - set(broken_before)
    if broken:
        problems.append("rows left without their parent in " + ", ".join(sorted({b[0] for b in broken})))

    if problems:
        raise privacy.PrivacyError("The export was stopped, private data was left in it: "
                                   + "; ".join(problems))


def _made_from(conn: sqlite3.Connection) -> list[tuple[int, int | None, int | None]]:
    """(source, document, event) of every source made from one. The two columns become empty when
    their target goes, so this is read before anything is deleted."""
    columns = _columns(conn, "sources")
    if not {"document_id", "event_id"} <= set(columns):
        return []
    return conn.execute("SELECT id, document_id, event_id FROM sources "
                        "WHERE document_id IS NOT NULL OR event_id IS NOT NULL").fetchall()


def _keep_only(conn: sqlite3.Connection, only: dict[str, Iterable[int]],
               made_from: list[tuple[int, int | None, int | None]]) -> None:
    """Delete every photo, document and event that is not on the list, and the sources made from
    them: their title usually repeats that of what stays at home.

    A kind the list does not name keeps nothing. The list only takes away: what a filter before
    it removed does not come back.
    """
    kept = {kind: {int(i) for i in only.get(kind) or ()} for kind in ("images", "documents", "events")}
    gone = [(source,) for source, document, event in made_from
            if document is not None and document not in kept["documents"]
            or event is not None and event not in kept["events"]]
    # Tables rather than numbers in the statement, which has a largest length.
    conn.execute("CREATE TEMP TABLE going (kind TEXT, id INTEGER, PRIMARY KEY (kind, id))")
    conn.executemany("INSERT INTO going VALUES (?, ?)", ((k, i) for k, ids in kept.items() for i in ids))
    for table in _CITING_TABLES:
        if _columns(conn, table):
            conn.executemany(f"DELETE FROM {table} WHERE source_id = ?", gone)
    conn.executemany("DELETE FROM sources WHERE id = ?", gone)
    _delete_events(conn, "id NOT IN (SELECT id FROM going WHERE kind = 'events')")
    _delete_documents(conn, "id NOT IN (SELECT id FROM going WHERE kind = 'documents')")
    _delete_images_where(conn, "id NOT IN (SELECT id FROM going WHERE kind = 'images')")
    conn.execute("DROP TABLE going")


def _used_types(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("SELECT DISTINCT doc_type FROM documents WHERE doc_type IS NOT NULL")} \
        if "doc_type" in _columns(conn, "documents") and _columns(conn, "document_types") else set()


def _forget_unused_types(conn: sqlite3.Connection, used_before: set[str]) -> None:
    """The name of a category all of whose documents stay at home says what they are. One of the app's
    own stays, under the name the app gave it."""
    own = {key: label for key, label, _ in DEFAULT_DOCUMENT_TYPES}
    for key in used_before - _used_types(conn):
        if key in own:
            conn.execute("UPDATE document_types SET label = ? WHERE key = ?", (own[key], key))
        else:
            conn.execute("DELETE FROM document_types WHERE key = ?", (key,))


def _drop_empty_roots(conn: sqlite3.Connection) -> None:
    """A photo folder none of whose photos goes: its name and path are nobody else's business."""
    if "root_id" in _columns(conn, "images"):
        _delete_from(conn, "library_roots", "id NOT IN (SELECT root_id FROM images WHERE root_id IS NOT NULL)")


def private_copy(source_db_path: Path, dest_db_path: Path) -> None:
    """A whole copy of the database with everything private taken out.

    For an export that selects nobody in particular and reads the database
    itself, which is what GEDCOM does.
    """
    ensure_stable_ids(source_db_path)
    _vacuum_copy(source_db_path, dest_db_path)
    conn = sqlite3.connect(str(dest_db_path))
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        broken = {tuple(r) for r in conn.execute("PRAGMA foreign_key_check")}
        held = held_back(conn)
        strip_private(conn, held)
        settle_private_people(conn, held)
        neutralise_absent_mentions(conn)
        verify_private_gone(conn, held, broken)
        conn.commit()
    finally:
        conn.close()
        gc.collect()


def build_export_db(
    source_db_path: Path,
    dest_db_path: Path,
    cluster_ids: list[int] | None,
    include_genealogy: bool = True,
    person_ids: list[int] | None = None,
    include_faceless: bool = True,
    include_notes: bool = True,
    include_sources: bool = True,
    include_events: bool = True,
    include_documents: bool = True,
    include_images: bool = True,
    include_scans: bool = False,
    redact_person_ids: list[int] | None = None,
    strip_content: dict[str, list[int]] | None = None,
    photo_person_ids: list[int] | None = None,
    records: dict[str, dict[str, list[int]]] | None = None,
    hash_missing: bool = True,
    left_out: dict[str, Iterable[int]] | None = None,
    keep_origins: bool = False,
    only: dict[str, Iterable[int]] | None = None,
) -> dict[int, tuple[str, str]]:
    """
    Copy source DB to dest, optionally filter to specific cluster IDs, rewrite image
    paths to relative form.  Returns {image_id: (original_abs_path, new_rel_path)}.

    `redact_person_ids` names people who stay in the archive as links between
    generations but carry nothing else — see `_redact_persons`. They must also
    be excluded from the cluster derivation below, or the photographs the
    redaction was for would travel anyway.

    `strip_content` is `{kind: person ids}` for people who travel in full except
    for one body of material — see `apply_content_strips`. Its `images` list
    joins `redact_person_ids` in being kept out of that same cluster
    derivation, for the same reason.

    `records` holds documents, events, images and notes named outright:
    `{"include": {"documents": [...], "events": [...], "images": [...]}, "exclude": {…}}`. The
    include side is exempt from the *person* filter and from nothing else; the
    exclude side is dropped after it. Everything else in a profile is expressed
    through people, and these two exist for what that vocabulary cannot reach.

    `photo_person_ids` narrows *which images travel* without narrowing who keeps
    their name on the ones that do. A photograph comes along when somebody in
    this set appears in it; everyone else in the export is still recognised on
    the photographs that arrive. None means every included person's pictures
    are wanted.

    `hash_missing` fills in content hashes that were never computed, by reading
    the files. The share preview turns it off: it throws the copy away.

    `left_out` is `{table: ids}` of records pulled from somebody else's branch and not
    ticked for sending on. They go before the selection, whatever it names, and leave no
    "?" behind. `keep_origins` keeps the marks that say which those are, for a full copy of
    the project: without them the copy would publish them.

    `only` is `{"images": ids, "documents": ids, "events": ids}`, what may go by the decision of
    `share_decide.py`. Whatever is not on it is deleted after all other filters, see `_keep_only`.
    None means no list; an empty one means nothing goes.

    Raises `privacy.PrivacyError` when the result still holds something private.
    """
    # Identity is settled in the source, before the copy is taken, so that the
    # same row leaves under the same id every time it is exported. Both ZIP
    # builders come through here, which is why the call is here and not in each
    # of them.
    ensure_stable_ids(source_db_path)

    _vacuum_copy(source_db_path, dest_db_path)

    conn = sqlite3.connect(str(dest_db_path))
    try:
        conn.execute("PRAGMA journal_mode=DELETE")
        conn.execute("PRAGMA foreign_keys=ON")

        # AI assistant conversations never leave the machine. This copy is of the
        # *whole* database, so the absence of an export toggle is not protection —
        # only an unconditional delete is. Children first, so the block does not
        # depend on cascade behaviour.
        for _chat_table in ("chat_tool_calls", "chat_messages", "chat_threads"):
            _delete_from(conn, _chat_table, "1=1")

        # Share profiles are working state, and the one table here whose leak
        # would be a disclosure about *third parties*: it records who else this
        # archive is shared with, and on what terms. The recipient of this ZIP
        # has no business knowing that. Unconditional, like the chat tables —
        # an export toggle would be a way to get it wrong.
        _delete_from(conn, "share_decisions", "1=1")
        _delete_from(conn, "share_profiles", "1=1")

        # The family hub's inbox and publication record: what relatives wrote, by
        # name, before anybody decided about it. Unconditional for the same reason.
        for _hub_table in ("hub_submissions", "hub_publications"):
            _delete_from(conn, _hub_table, "1=1")
        _delete_from(conn, "hub_pulls", "1=1")
        if not keep_origins:
            _delete_from(conn, "hub_links", "1=1")

        # Transcript batches go the same way **by default**, and for one more
        # reason: a page row holds an absolute path into a folder on this
        # machine and the full text of a document that may never have been
        # imported into the project at all. Copy-then-filter means a table
        # nobody deletes is a table that ships.
        #
        # `include_scans` is the deliberate exception, asked for and off unless
        # asked for: carrying a folder of half-triaged register photographs to
        # another machine means carrying the photographs too, and that is the
        # single largest thing this archive can contain.
        if not include_scans:
            for _scan_table in ("transcript_questions", "transcript_pages", "transcript_batches"):
                _delete_from(conn, _scan_table, "1=1")

        # ── Privacy, first half (always applied) ──────────────────────────────
        # Before the selection, so no choice made below can reach anything
        # private, a record named outright included.
        broken_before = {tuple(r) for r in conn.execute("PRAGMA foreign_key_check")}
        held = held_back(conn)
        made_from, types_before = _made_from(conn), _used_types(conn)
        strip_private(conn, held)
        if left_out:
            _strip_pulled(conn, left_out)
        conn.commit()
        cited_before = _cited_sources(conn)
        everyone = {r[0] for r in conn.execute("SELECT id FROM persons")}
        origins = _origins(conn) if keep_origins else set()

        named = (records or {}).get("include") or {}
        # Photos named outright travel whoever is on them. "-1" matches nothing.
        named_images = _id_csv(named.get("images")) or "-1"

        if person_ids is not None:
            # `None` means "no person filter"; an **empty list** means "a filter
            # that keeps nobody". Conflating the two — which `len(...) > 0` did —
            # made a selection that resolved to nobody export the entire family,
            # which is the worst way this code can be wrong. The share endpoint
            # refuses an empty selection before it gets here, but one caller-side
            # check is thin cover for that outcome.
            pids_str = ",".join(str(x) for x in person_ids) or "NULL"
            drop_persons = f"id NOT IN ({pids_str})" if person_ids else "1=1"

            # Derive cluster IDs linked to these persons — but not to the ones
            # being redacted. A redacted person's photographs are the largest
            # thing about them, and blanking their columns after their cluster
            # has already pulled every picture of them into the archive redacts
            # nothing. Faces of theirs in a photo that travels for somebody
            # else's sake end up in the noise cluster, unnamed.
            no_photos = set(redact_person_ids or []) | set((strip_content or {}).get("images") or [])
            photo_pids = [p for p in person_ids if p not in no_photos]
            photo_pids_str = ",".join(str(x) for x in photo_pids) or "NULL"
            family_cluster_ids = [
                r[0] for r in conn.execute(
                    f"SELECT id FROM clusters WHERE person_id IN ({photo_pids_str}) AND label != -1"
                ).fetchall()
            ]

            # Two different questions, and conflating them was the trap here.
            # *Which images travel* can be scoped to a few near relatives; *who
            # keeps their name* on those images must not be, or a photo arrives
            # with half the family unlabelled. So the source set narrows and the
            # cluster set does not.
            source_pids = [p for p in photo_pids if p in set(photo_person_ids)] \
                if photo_person_ids is not None else photo_pids
            source_cluster_ids = [
                r[0] for r in conn.execute(
                    "SELECT id FROM clusters WHERE person_id IN (%s) AND label != -1"
                    % (",".join(str(x) for x in source_pids) or "NULL")
                ).fetchall()
            ] if photo_person_ids is not None else family_cluster_ids

            # SQLite's `NOT IN (NULL)` is never true, so an empty list is "-1".
            cids_str = ",".join(str(x) for x in family_cluster_ids) or "-1"
            keep_from = ",".join(str(x) for x in source_cluster_ids) or "-1"
            _delete_images_where(
                conn,
                f"id NOT IN (SELECT image_id FROM faces WHERE cluster_id IN ({keep_from})) "
                f"AND id NOT IN ({named_images})",
            )
            noise_id = _noise_cluster(conn)
            conn.execute(f"""
                UPDATE faces
                SET cluster_id = {noise_id},
                    manually_assigned = 0
                WHERE cluster_id NOT IN (
                    SELECT id FROM clusters WHERE id IN ({cids_str}) OR label = -1
                )
            """)
            conn.execute(f"DELETE FROM clusters WHERE id NOT IN ({cids_str}) AND label != -1")

            # Filter persons and relations to the selected family group.
            _delete_persons(
                conn, drop_persons, named.get("documents"),
            )
            conn.commit()

        elif cluster_ids is not None and len(cluster_ids) > 0:
            ids_str = ",".join(str(x) for x in cluster_ids)
            keep_images = f"SELECT DISTINCT image_id FROM faces WHERE cluster_id IN ({ids_str})"

            # 1. Remove event_images + faces for excluded images, then the images themselves.
            _delete_images(conn, keep_images)

            # 2. Ensure noise cluster exists — unselected faces move here so
            #    their embeddings survive for re-clustering in the new collection.
            noise_id = _noise_cluster(conn)

            # 3. Move (not delete) faces from unselected named clusters to noise.
            conn.execute(f"""
                UPDATE faces
                SET cluster_id = {noise_id},
                    manually_assigned = 0
                WHERE cluster_id NOT IN (
                    SELECT id FROM clusters WHERE id IN ({ids_str}) OR label = -1
                )
            """)

            # 4. Delete unselected named clusters (faces are now in noise).
            conn.execute(f"DELETE FROM clusters WHERE id NOT IN ({ids_str}) AND label != -1")

            if include_genealogy:
                # Keep only persons linked to the remaining (selected) clusters.
                # A private person's cluster is gone already, but whether they
                # were selected still decides if they can be a placeholder.
                private_selected = _id_csv(
                    held.person_clusters[c] for c in cluster_ids if c in held.person_clusters) or "-1"
                _delete_persons(
                    conn,
                    "id NOT IN (SELECT person_id FROM clusters WHERE person_id IS NOT NULL) "
                    f"AND id NOT IN ({private_selected})")
            else:
                # clusters.person_id references persons, so unlink before deleting.
                conn.execute("UPDATE clusters SET person_id = NULL")
                _delete_persons(conn, "1=1")  # delete all persons
            conn.commit()

        elif not include_genealogy:
            # Full-project export without genealogy.
            conn.execute("UPDATE clusters SET person_id = NULL")
            _delete_persons(conn, "1=1")
            conn.commit()

        # ── Content strips ────────────────────────────────────────────────────
        # Before redaction, so a person who is both stripped and redacted has
        # the work done once; and before the events sweep below, which is what
        # clears an event left with no participants.
        if strip_content:
            apply_content_strips(conn, strip_content)
            conn.commit()

        # ── Redaction ─────────────────────────────────────────────────────────
        # Straight after the person filter, so everything downstream sees the
        # emptied rows: the events block below drops any event redaction left
        # without participants, and the content toggles apply to what remains.
        if redact_person_ids:
            still_here = [
                r[0] for r in conn.execute(
                    "SELECT id FROM persons WHERE id IN (%s)"
                    % ",".join(str(x) for x in redact_person_ids)
                ).fetchall()
            ]
            if still_here:
                _redact_persons(conn, "id IN (%s)" % ",".join(str(x) for x in still_here))
                conn.commit()

        # ── Images ───────────────────────────────────────────────────────────────
        if not include_images:
            _delete_images(conn, "0")   # delete all image files + faces
            conn.commit()
        elif not include_faceless:
            _delete_images_where(
                conn, f"id NOT IN (SELECT image_id FROM faces) AND id NOT IN ({named_images})")
            conn.commit()

        # ── Notes ─────────────────────────────────────────────────────────────
        if not include_notes:
            conn.execute("DELETE FROM note_citations")
            conn.execute("DELETE FROM person_notes")
            conn.execute("DELETE FROM document_note_citations")
            conn.execute("DELETE FROM document_notes")
            conn.commit()

        # ── Sources & Citations ───────────────────────────────────────────────
        if not include_sources:
            # Every table that can point at a source has to let go first: the
            # FKs declare no action and foreign keys are on for this
            # connection, so one surviving reference fails `DELETE FROM
            # sources` and raises out of the whole export.
            conn.execute("DELETE FROM note_citations WHERE source_id IS NOT NULL")
            conn.execute("DELETE FROM document_note_citations WHERE source_id IS NOT NULL")
            for table in ("document_citations", "document_description_citations",
                          "event_description_citations"):
                _delete_from(conn, table, "source_id IS NOT NULL")
            conn.execute("DELETE FROM citations")
            conn.execute("DELETE FROM sources")
            conn.commit()

        # ── Events ────────────────────────────────────────────────────────────
        if not include_events:
            _delete_events(conn, "1=1")
            conn.commit()
        else:
            # Remove events that lost all participants during person filtering.
            # One named outright stays even so; that is what naming it means.
            _delete_events(
                conn, "id NOT IN (SELECT event_id FROM event_persons)" + _keep_clause(named.get("events")))
            conn.commit()

        # ── Documents ─────────────────────────────────────────────────────────
        if not include_documents:
            _delete_documents(conn, "1=1")
            conn.commit()

        # ── Records named outright ────────────────────────────────────────────
        # After the person filter and the content strips.
        _drop = (records or {}).get("exclude") or {}
        if _drop.get("documents"):
            _delete_documents(
                conn, "id IN (%s)" % ",".join(str(int(i)) for i in _drop["documents"]))
            conn.commit()
        if _drop.get("events"):
            _delete_events(
                conn, "id IN (%s)" % ",".join(str(int(i)) for i in _drop["events"]))
            conn.commit()

        if _drop.get("images"):
            _delete_images_where(conn, "id IN (%s)" % _id_csv(_drop["images"]))
            conn.commit()
        if _drop.get("notes"):
            _delete_notes(conn, "id IN (%s)" % _id_csv(_drop["notes"]))
            conn.commit()

        # ── What the profile lets go ──────────────────────────────────────────
        # Before the second half of privacy, so that its sweep of sources, the
        # mentions and the final check see what is really left.
        if only is not None:
            _keep_only(conn, only, made_from)
            conn.commit()

        # ── Privacy, second half (always applied) ─────────────────────────────
        _drop_empty_roots(conn)
        _forget_unused_types(conn, types_before)
        settle_private_people(conn, held)
        if person_ids is not None or cluster_ids:
            # A source that only those left out were cited from is about them.
            alone = _id_csv(cited_before - _cited_sources(conn))
            conn.execute(f"DELETE FROM sources WHERE id IN ({alone})")
        if include_scans:
            _forget_absent_in_scans(conn, everyone)
        if keep_origins:
            # The mark of a record that stays behind holds its original id, from which a "?" could be told to be them.
            conn.executemany("DELETE FROM hub_links WHERE kind = ? AND local_id = ?", origins - _origins(conn))
        neutralise_absent_mentions(conn)
        verify_private_gone(conn, held, broken_before)
        conn.commit()

        rows = conn.execute(
            "SELECT id, path, stable_id, content_hash, source_path FROM images"
        ).fetchall()
        path_map: dict[int, tuple[str, str]] = {}
        for img_id, orig_path, stable_id, content_hash, src_path in rows:
            filename = Path(orig_path).name
            new_rel = f"images/{img_id}_{filename}"
            path_map[img_id] = (orig_path, new_rel)

            # `stable_id` is already set — `ensure_stable_ids` filled it in on
            # the source above, which is the only place it may be invented.
            # `content_hash` is derived from the file, so computing it here
            # gives the same answer every time and costs the source nothing.
            new_stable = stable_id
            new_hash = content_hash
            if not new_hash and hash_missing:
                p = Path(orig_path)
                if p.exists():
                    new_hash = _sha256_file(p)
            # source_path must capture the ORIGINAL absolute path before it's
            # changed to the relative ZIP-internal path.
            new_src = src_path if src_path else orig_path

            conn.execute(
                "UPDATE images SET path=?, stable_id=?, content_hash=?, source_path=? WHERE id=?",
                (new_rel, new_stable, new_hash, new_src, img_id),
            )

        conn.commit()
        # A deleted row's bytes stay in the file's free pages until it is
        # rewritten, readable by anyone who opens the archive in a hex editor.
        conn.execute("VACUUM")
    finally:
        conn.close()
        gc.collect()

    return path_map


def _stage_scan_files(tmp_db: Path) -> dict[int, tuple[str, str]]:
    """Point every transcript page at a copy inside the archive.

    A page row's `source_path` is an absolute path into a folder on **this**
    machine, which is exactly the thing that does not survive being carried to
    another one. So the file travels with the archive and the column is
    rewritten to the archive-relative name, the same shape `images.path` uses;
    `import_project_zip` turns it back into an absolute path on arrival.

    Returns `{page_id: (path on this machine, path inside the ZIP)}` for the
    caller to write. A page whose file has already gone keeps its original path:
    the transcript is still readable and the path still says where it came from,
    which is more use than a null.
    """
    out: dict[int, tuple[str, str]] = {}
    conn = sqlite3.connect(str(tmp_db))
    try:
        try:
            rows = conn.execute(
                "SELECT id, source_path, filename FROM transcript_pages"
            ).fetchall()
        except sqlite3.OperationalError:
            return out                      # pre-v12 database — no such table
        for page_id, source_path, filename in rows:
            if not source_path:
                continue
            src = Path(source_path)
            if not src.is_file():
                continue
            # The id prefix keeps two pages with the same filename apart, and
            # the substitution keeps a register's own naming out of the archive
            # path where it might not be a legal filename on the other machine.
            safe = re.sub(r"[^A-Za-z0-9._-]", "_", filename or src.name)
            rel = f"scans/{page_id}_{safe}"
            out[page_id] = (str(src), rel)
            conn.execute(
                "UPDATE transcript_pages SET source_path=? WHERE id=?", (rel, page_id)
            )
        conn.commit()
    finally:
        conn.close()
        gc.collect()
    return out


def _share_manifest(share_info: dict, export_db: Path) -> dict:
    """The `share.json` that travels beside `project.json`.

    A project ZIP arriving by email says nothing about itself: the recipient
    sees a filename, and the merge screen offers to fold in a few hundred
    strangers. This says who sent it, when, under which profile, and how much of
    what is inside — so the person merging it can tell an updated copy of a
    branch they already have from something new, and can recognise the same
    archive arriving twice.

    `export_id` is minted per export rather than per profile, so it identifies
    this *sending* and not the relationship.
    """
    counts: dict[str, int] = {}
    conn = sqlite3.connect(str(export_db))
    try:
        for table in ("persons", "relations", "documents", "events",
                      "sources", "person_notes", "images"):
            try:
                counts[table] = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            except sqlite3.OperationalError:
                pass
    finally:
        conn.close()
        gc.collect()

    return {
        "export_id":   str(uuid.uuid4()),
        "exported_at": datetime.now().isoformat(timespec="seconds"),
        "profile":     share_info.get("profile"),
        "sender":      share_info.get("sender"),
        "source_project_id": share_info.get("source_project_id"),
        "living_policy":     share_info.get("living_policy"),
        "redacted_persons":  share_info.get("redacted_persons", 0),
        # {kind: how many people had that material held back}. Empty when the
        # profile stripped nothing, so the receiving side can tell "nothing was
        # withheld" from "this build did not record it".
        "stripped":          share_info.get("stripped") or {},
        # {person_id, max_degree, ...} when the sender scoped the photographs to
        # one person's near relatives, else null. Neither the rules nor whose relatives:
        # they would name somebody or something that was left out.
        "photo_kinship":     share_info.get("photo_kinship"),
        "counts":      counts,
    }


def create_project_zip(
    source_db_path: Path,
    project_info: dict,
    cluster_ids: list[int] | None,
    include_genealogy: bool = True,
    person_ids: list[int] | None = None,
    include_faceless: bool = True,
    include_notes: bool = True,
    include_sources: bool = True,
    include_events: bool = True,
    include_documents: bool = True,
    include_images: bool = True,
    include_scans: bool = False,
    redact_person_ids: list[int] | None = None,
    strip_content: dict[str, list[int]] | None = None,
    photo_person_ids: list[int] | None = None,
    records: dict[str, dict[str, list[int]]] | None = None,
    share_info: dict | None = None,
    left_out: dict[str, Iterable[int]] | None = None,
    keep_origins: bool = False,
    only: dict[str, Iterable[int]] | None = None,
) -> io.BytesIO:
    """Build a self-contained project ZIP (DB + images + documents) and return it as a BytesIO."""
    import tempfile

    docs_dir = source_db_path.parent / "documents"

    buf = io.BytesIO()
    # ignore_cleanup_errors=True: on Windows the SQLite file may still have a
    # transient OS-level lock even after conn.close() + gc.collect(); letting the
    # OS clean the temp dir later is safe since the data is already in `buf`.
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        tmp_db = Path(tmpdir) / "project.db"
        path_map = build_export_db(
            source_db_path, tmp_db, cluster_ids,
            include_genealogy, person_ids, include_faceless,
            include_notes, include_sources, include_events,
            include_documents, include_images, include_scans,
            redact_person_ids, strip_content, photo_person_ids, records,
            left_out=left_out, keep_origins=keep_origins, only=only,
        )
        # Before the DB is written into the archive: the rewrite happens inside it.
        scan_map = _stage_scan_files(tmp_db) if include_scans else {}

        # Collect document files that are still referenced in the exported DB.
        doc_stored_names: list[str] = []
        text_bodies: dict[str, bytes] = {}
        if docs_dir.exists():
            doc_conn = sqlite3.connect(str(tmp_db))
            try:
                doc_stored_names = [
                    r[0] for r in doc_conn.execute(
                        "SELECT stored_name FROM documents "
                        "UNION ALL SELECT stored_name FROM document_files"
                    ).fetchall()
                ]
                text_bodies = text_document_bodies(doc_conn, docs_dir)
            finally:
                doc_conn.close()
                gc.collect()

        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
            zf.writestr(
                "project.json",
                json.dumps(project_info, ensure_ascii=False, indent=2),
            )
            if share_info:
                zf.writestr(
                    "share.json",
                    json.dumps(_share_manifest(share_info, tmp_db), ensure_ascii=False, indent=2),
                )
            zf.write(str(tmp_db), "project.db")

            # Images
            for _img_id, (orig_path, new_rel) in path_map.items():
                p = Path(orig_path)
                if p.exists():
                    zf.write(str(p), new_rel)

            # Documents — only files still referenced in the exported DB
            for stored_name in doc_stored_names:
                doc_file = docs_dir / stored_name
                if stored_name in text_bodies:
                    zf.writestr(f"documents/{stored_name}", text_bodies[stored_name])
                elif doc_file.exists():
                    zf.write(str(doc_file), f"documents/{stored_name}")

            # Scans — the source files of a transcript batch, when asked for
            for _pid, (orig_path, new_rel) in scan_map.items():
                sp = Path(orig_path)
                if sp.is_file():
                    zf.write(str(sp), new_rel)

    buf.seek(0)
    return buf


class NonSeekableWriter:
    """Hide seek()/tell() from zipfile so it uses its streaming code path.

    On Windows, os.fdopen(pipe_fd, 'wb') returns a BufferedWriter that reports
    seekable() == True and whose tell() only tracks the buffer, not the total
    bytes written. zipfile trusts that, records bogus local-header offsets and
    emits a central directory pointing into the middle of the archive — the
    result opens as a handful of garbage entries and fails its CRC check.
    Exposing only write()/flush() makes zipfile wrap this in its own _Tellable
    byte counter and emit data descriptors, producing a valid streamed ZIP.
    """

    def __init__(self, fp):
        self._fp = fp

    def write(self, data):
        return self._fp.write(data)

    def flush(self):
        return self._fp.flush()


def stream_project_zip(
    source_db_path: Path,
    project_info: dict,
    cluster_ids: list[int] | None,
    include_genealogy: bool = True,
    person_ids: list[int] | None = None,
    include_faceless: bool = True,
    include_notes: bool = True,
    include_sources: bool = True,
    include_events: bool = True,
    include_documents: bool = True,
    include_images: bool = True,
    include_scans: bool = False,
    redact_person_ids: list[int] | None = None,
    strip_content: dict[str, list[int]] | None = None,
    photo_person_ids: list[int] | None = None,
    records: dict[str, dict[str, list[int]]] | None = None,
    share_info: dict | None = None,
    left_out: dict[str, Iterable[int]] | None = None,
    keep_origins: bool = False,
    only: dict[str, Iterable[int]] | None = None,
):
    """Generator that yields ZIP bytes progressively via OS pipe.

    All heavy work (build_export_db, file I/O) runs inside _producer() so HTTP
    headers are sent before any blocking occurs and exceptions surface in logs.
    """
    import tempfile, traceback, time

    docs_dir = source_db_path.parent / "documents"
    read_fd, write_fd = os.pipe()
    exc: list = []

    def _producer():
        t0 = time.monotonic()
        print(f"[export] producer thread started", flush=True)
        try:
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
                with os.fdopen(write_fd, 'wb') as wf:
                    with zipfile.ZipFile(NonSeekableWriter(wf), 'w', zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
                        # project.json written first → first ZIP bytes flow immediately
                        zf.writestr(
                            "project.json",
                            json.dumps(project_info, ensure_ascii=False, indent=2),
                        )
                        print(f"[export] project.json written ({time.monotonic()-t0:.2f}s)", flush=True)

                        tmp_db = Path(tmpdir) / "project.db"
                        print(f"[export] starting build_export_db", flush=True)
                        path_map = build_export_db(
                            source_db_path, tmp_db, cluster_ids,
                            include_genealogy, person_ids, include_faceless,
                            include_notes, include_sources, include_events,
                            include_documents, include_images, include_scans,
                            redact_person_ids, strip_content, photo_person_ids, records,
                            left_out=left_out, keep_origins=keep_origins, only=only,
                        )
                        # This must happen **before** `project.db` is written
                        # into the stream — the streaming builder writes the
                        # database first, and the rewrite is inside it.
                        scan_map = _stage_scan_files(tmp_db) if include_scans else {}
                        print(f"[export] build_export_db done ({time.monotonic()-t0:.2f}s), {len(path_map)} images", flush=True)

                        doc_stored_names: list[str] = []
                        text_bodies: dict[str, bytes] = {}
                        if docs_dir.exists():
                            doc_conn = sqlite3.connect(str(tmp_db))
                            try:
                                doc_stored_names = [
                                    r[0] for r in doc_conn.execute(
                                        "SELECT stored_name FROM documents "
                                        "UNION ALL SELECT stored_name FROM document_files"
                                    ).fetchall()
                                ]
                                text_bodies = text_document_bodies(doc_conn, docs_dir)
                            finally:
                                doc_conn.close()
                                gc.collect()

                        # Unlike the buffered builder, this one cannot write
                        # `share.json` next to `project.json` at the top: its
                        # counts are read out of the export DB, which does not
                        # exist until `build_export_db` has run. It only has to
                        # precede `project.db` to be found before the bulk of
                        # the archive is read.
                        if share_info:
                            zf.writestr(
                                "share.json",
                                json.dumps(_share_manifest(share_info, tmp_db), ensure_ascii=False, indent=2),
                            )

                        print(f"[export] writing project.db ({time.monotonic()-t0:.2f}s)", flush=True)
                        zf.write(str(tmp_db), "project.db")
                        print(f"[export] project.db written ({time.monotonic()-t0:.2f}s)", flush=True)

                        for _img_id, (orig_path, new_rel) in path_map.items():
                            p = Path(orig_path)
                            if p.exists():
                                zf.write(str(p), new_rel)
                        print(f"[export] images written ({time.monotonic()-t0:.2f}s)", flush=True)

                        for stored_name in doc_stored_names:
                            doc_file = docs_dir / stored_name
                            if stored_name in text_bodies:
                                zf.writestr(f"documents/{stored_name}", text_bodies[stored_name])
                            elif doc_file.exists():
                                zf.write(str(doc_file), f"documents/{stored_name}")
                        print(f"[export] documents written ({time.monotonic()-t0:.2f}s)", flush=True)

                        for _pid, (orig_path, new_rel) in scan_map.items():
                            sp = Path(orig_path)
                            if sp.is_file():
                                zf.write(str(sp), new_rel)
                        print(f"[export] {len(scan_map)} scans written, closing ZIP ({time.monotonic()-t0:.2f}s)", flush=True)
        except Exception as e:
            print(f"[export] PRODUCER ERROR at {time.monotonic()-t0:.2f}s: {e!r}", flush=True)
            traceback.print_exc()
            exc.append(e)
            # Ensure write end closes so reader sees EOF (already closed by context manager
            # if we got past os.fdopen, but guard for errors before that point)
            try:
                os.close(write_fd)
            except OSError:
                pass

    t = threading.Thread(target=_producer, daemon=True)
    t.start()
    try:
        with os.fdopen(read_fd, 'rb') as rf:
            while True:
                chunk = rf.read(65536)
                if not chunk:
                    break
                yield chunk
    finally:
        t.join()
    if exc:
        raise exc[0]


def import_project_zip(zip_data: bytes, projects_dir: Path) -> dict:
    """
    Extract a project ZIP into a new project folder.
    Rewrites the relative image paths (images/<id>_<name>) back to absolute paths.
    Returns the new project info dict (with is_active=False).
    """
    with zipfile.ZipFile(io.BytesIO(zip_data), "r") as zf:
        names = zf.namelist()
        if "project.json" not in names:
            raise ValueError("Invalid archive: missing project.json")
        if "project.db" not in names:
            raise ValueError("Invalid archive: missing project.db")

        with zf.open("project.json") as f:
            project_info = json.loads(f.read())

        # `_make_id` stamps the id with the current second, so two archives of
        # the same name imported inside one second collide — and the second one
        # then extracts *over* the first project's files. Rare, but the failure
        # is silent data loss, so the directory has to be claimed rather than
        # assumed free.
        base_id = _make_id(project_info.get("name", "imported"))
        new_id, suffix = base_id, 2
        while (projects_dir / new_id).exists():
            new_id = f"{base_id}_{suffix}"
            suffix += 1
        project_dir = projects_dir / new_id
        project_dir.mkdir(parents=True, exist_ok=True)
        try:
            return _fill_project(zf, project_info, projects_dir, project_dir)
        except BaseException:
            # One that is not finished was not looked at to the end, so it must not be there to open.
            shutil.rmtree(project_dir, ignore_errors=True)
            raise


def _fill_project(zf: zipfile.ZipFile, project_info: dict, projects_dir: Path, project_dir: Path) -> dict:
    new_id = project_dir.name
    project_dir_resolved = project_dir.resolve()
    for member in zf.infolist():
        target = (project_dir / member.filename).resolve()
        if not target.is_relative_to(project_dir_resolved):
            raise ValueError(f"Unsafe path in ZIP: {member.filename}")
        zf.extract(member, str(project_dir))

    project_info["id"] = new_id
    (project_dir / "project.json").write_text(
        json.dumps(project_info, ensure_ascii=False),
        encoding="utf-8",
    )

    src_db = project_dir / "project.db"
    dest_db = project_dir / "photo_organizer.db"
    if src_db.exists():
        src_db.rename(dest_db)

    _refuse_paths_outside(dest_db, project_dir)

    images_reused = 0
    images_new = 0
    scans_restored = 0
    images_waiting = 0   # not in the archive, kept in a photo folder not found here
    if dest_db.exists():
        # Ensure identity columns exist even in legacy imported DBs
        _ensure_identity_columns(dest_db)

        # Build index of every image already on this machine (excluding the new project)
        local_index = _build_local_image_index(projects_dir, exclude_id=new_id)
        cfg = library_roots.read_config(projects_dir)
        local_roots = library_roots.local_roots_index(projects_dir, new_id, cfg)
        conn = sqlite3.connect(str(dest_db))
        conn.row_factory = sqlite3.Row
        try:
            has_roots = _mark_archive_roots(conn)
            # The sender's library roots, and where each probably is here: a guess,
            # good for finding a photo by its content and for nothing else.
            archive_roots: dict[int, tuple[str | None, str | None]] = {}
            if has_roots:
                for r in conn.execute(
                        "SELECT id, stable_id, last_known_path FROM library_roots WHERE kind = ?",
                        (library_roots.EXTERNAL_KIND,)):
                    archive_roots[r[0]] = (library_roots.guess_root_location(r[1], r[2], local_roots, cfg), r[2])
            keep_root = set()
            rows = conn.execute(
                "SELECT id, path, stable_id, content_hash, source_path"
                + (", root_id, rel_path" if has_roots else "") + " FROM images"
            ).fetchall()
            for row in rows:
                img_id   = row['id']
                rel_path = row['path']
                stable_id    = row['stable_id']
                content_hash = row['content_hash']
                source_path  = row['source_path']

                local_path: str | None = None
                root_loc, root_lkp = (
                    archive_roots.get(row['root_id'], (None, None)) if has_roots else (None, None))
                root_rel = row['rel_path'] if has_roots else None

                # Step 1 — stable_id match (same logical image)
                if stable_id:
                    local_path = local_index.get(f"stid:{stable_id}")

                # Step 2 — content_hash match (identical content, possibly different origin)
                if not local_path and content_hash:
                    local_path = local_index.get(f"hash:{content_hash}")

                # Step 3 — the same photo in one of this machine's photo folders:
                # under the sender's root where it is here, or at its original
                # path (as is, or translated through a local root). Only a file
                # with the same content hash counts.
                if not local_path:
                    local_path = library_roots.find_local_copy(
                        content_hash, root_loc, root_rel, source_path, local_roots, _sha256_file)

                if local_path:
                    conn.execute(
                        "UPDATE images SET path=? WHERE id=?", (local_path, img_id)
                    )
                    # Delete the redundant extracted copy to free disk space immediately
                    extracted = project_dir / rel_path
                    if extracted.is_file():
                        try:
                            extracted.unlink()
                        except Exception:
                            pass
                    images_reused += 1
                elif root_lkp and root_rel and not (project_dir / rel_path).is_file():
                    # Not in the archive — the sender did not have the file at
                    # hand either — and not found here. Keep it in its photo
                    # folder, so it shows as "folder not available" and Locate
                    # can bring it back later. Its old path is somebody else's
                    # word about this machine: nothing is read from there.
                    keep_root.add(img_id)
                    conn.execute(
                        "UPDATE images SET path=?, source_path=COALESCE(source_path, ?) WHERE id=?",
                        (library_roots.waiting_path(project_dir, img_id, root_rel),
                         library_roots.original_path(root_lkp, root_rel), img_id))
                    images_waiting += 1
                elif Path(rel_path).suffix.lower() not in library_roots.PICTURES:
                    # A file of the project that is no photo, its database for one.
                    conn.execute("UPDATE images SET path=? WHERE id=?",
                                 (library_roots.waiting_path(project_dir, img_id, rel_path), img_id))
                else:
                    abs_path = str(project_dir / rel_path)
                    conn.execute(
                        "UPDATE images SET path=? WHERE id=?", (abs_path, img_id)
                    )
                    images_new += 1

            # An image that waits for its folder keeps the sender's root. Every
            # other one has a path on this machine now, and the sender's
            # assignment describes the sender's folders, so it is cleared and
            # activation derives a root from the local path
            # (library_roots.assign_unrooted). An archive from before library
            # roots has no such columns.
            if has_roots:
                conn.execute(
                    "UPDATE images SET root_id = NULL, rel_path = NULL WHERE id NOT IN (%s)"
                    % ",".join(str(i) for i in keep_root) if keep_root else
                    "UPDATE images SET root_id = NULL, rel_path = NULL")
                # A folder nothing waits for would only be listed as not available.
                conn.execute("DELETE FROM library_roots WHERE kind != ? AND id NOT IN "
                             "(SELECT root_id FROM images WHERE root_id IS NOT NULL)", (library_roots.PROJECT_KIND,))
            conn.commit()
        finally:
            conn.close()
            gc.collect()

        scans_restored = _restore_scan_paths(dest_db, project_dir)

    project_info["is_active"] = False
    project_info["images_reused"] = images_reused
    project_info["images_new"] = images_new
    project_info["scans_restored"] = scans_restored
    project_info["images_waiting"] = images_waiting
    return project_info


def _mark_archive_roots(conn: sqlite3.Connection) -> bool:
    """Mark the photo folders of an archive as such; False if it is from before there were any."""
    def columns(table: str) -> set[str]:
        names = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
        if any(name != name.lower() for name in names):     # the same column to SQLite, another one to us
            raise ValueError("The database of the archive is not one of ours")
        return names

    roots = columns("library_roots")
    if roots:
        if "from_archive" not in roots:
            conn.execute("ALTER TABLE library_roots ADD COLUMN from_archive BOOLEAN NOT NULL DEFAULT 0")
        conn.execute("UPDATE library_roots SET from_archive = 1")
        if conn.execute("SELECT 1 FROM library_roots WHERE from_archive IS NOT 1").fetchone():
            raise ValueError("The database of the archive is not one of ours")   # a table can ignore an update
    rooted = {"root_id", "rel_path"} & columns("images")
    if rooted and (len(rooted) < 2 or not roots):
        raise ValueError("The database of the archive is not one of ours")
    return bool(rooted)


def _refuse_paths_outside(db_path: Path, project_dir: Path) -> None:
    """An archive can come from anybody, and its rows say which files are read, replaced and
    deleted from now on. An export of ours names nothing outside the project."""
    conn = sqlite3.connect(str(db_path))
    try:
        # What could still change a row after it was looked at. Ours have neither.
        if conn.execute("SELECT 1 FROM sqlite_master WHERE type IN ('trigger', 'view')").fetchone() or any(
                c[6] in (2, 3) for (t,) in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
                for c in conn.execute("SELECT * FROM pragma_table_xinfo(?)", (t,))):
            raise ValueError("The database of the archive is not one of ours")
        for table, column in (("documents", "stored_name"), ("document_files", "stored_name"), ("images", "path")):
            if not conn.execute("SELECT 1 FROM pragma_table_info(?) WHERE name = ? COLLATE NOCASE", (table, column)).fetchone():
                continue                        # an archive from before the table
            # Any error from here on refuses the archive, a name that is no text included.
            for name in [str(r[0]) for r in conn.execute(f"SELECT {column} FROM {table} WHERE {column} IS NOT NULL")]:
                if column == "path":
                    inside = (project_dir / name).resolve().is_relative_to(project_dir.resolve())
                else:       # a plain name, on every system
                    inside = name != ".." and PureWindowsPath(name).name == name or name == ""
                if not inside:
                    raise ValueError(f"Unsafe path in {table}")
    finally:
        conn.close()
        gc.collect()


def _restore_scan_paths(dest_db: Path, project_dir: Path) -> int:
    """Turn the archive-relative scan paths back into paths on this machine.

    The mirror of `_stage_scan_files`. Only a picture or a PDF that arrived in
    the archive's `scans/` is a page's file. Every other row loses its path: an
    archive exported from a machine where the file had already gone carries the
    path it had *there*, and here that could be any file. The transcript stays,
    and the batch still says which folder it was read from.
    """
    restored = 0
    conn = sqlite3.connect(str(dest_db))
    try:
        if not conn.execute("PRAGMA table_info(transcript_pages)").fetchone():
            return 0                       # archive predates the transcript tables
        rows = conn.execute("SELECT id, source_path FROM transcript_pages WHERE source_path IS NOT NULL").fetchall()
        conn.execute("UPDATE transcript_pages SET source_path = NULL")
        if conn.execute("SELECT 1 FROM transcript_pages WHERE source_path IS NOT NULL").fetchone():
            raise ValueError("The database of the archive is not one of ours")   # a table can ignore an update
        scans = str(project_dir / "scans")
        for page_id, rel in rows:
            if not str(rel).startswith("scans/"):
                continue
            extracted = library_roots.file_of_archive(scans, rel[len("scans/"):], library_roots.SCANS)
            if not extracted or not Path(extracted).is_file():
                continue
            conn.execute(
                "UPDATE transcript_pages SET source_path=? WHERE id=?",
                (extracted, page_id),
            )
            restored += 1
        conn.commit()
    finally:
        conn.close()
        gc.collect()
    return restored


def _ensure_identity_columns(db_path: Path) -> None:
    """Add stable_id/content_hash/source_path to images if missing (legacy DBs)."""
    conn = sqlite3.connect(str(db_path))
    try:
        for col in ("stable_id TEXT", "content_hash TEXT", "source_path TEXT"):
            try:
                conn.execute(f"ALTER TABLE images ADD COLUMN {col}")
                conn.commit()
            except Exception:
                pass
    finally:
        conn.close()
