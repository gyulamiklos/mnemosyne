"""How much of the tree somebody sees who came in with a family code (family.py).

    nothing  <  tree  <  photos  <  everything

It holds in two places. Every route says how much one has to see to call it (`allowlist.Entry.sight`,
`roles.SIGHT`). And whoever sees less than everything reads the tree through `narrow`, where the
tables themselves hold no more: the search, the first page and every count are made from these, so
none of them has to leave anything out. What is not named here is not there, a new table or column
of the desktop app included.
"""

import sqlite3

from sqlalchemy import event

from backend.privacy import neutralise_mentions

NOTHING, TREE, PHOTOS, EVERYTHING = "nothing", "tree", "photos", "everything"
IN_ORDER = (NOTHING, TREE, PHOTOS, EVERYTHING)
# Of whoever sees the tree, while a portrait is cut out: the photos it is cut out of, and nobody
# is told anything about them.
PORTRAIT_FILES = "portrait files"


def enough(has: str, needed: str) -> bool:
    return IN_ORDER.index(has) >= IN_ORDER.index(needed)


_PERSON = """id stable_id name title last_name first_name middle_name nickname sex
    birth_year birth_place birth_date christening_year christening_place christening_date
    death_year death_place death_date burial_year burial_place burial_date is_private is_placeholder"""
_RELATION = """id stable_id person_a_id person_b_id type marriage_year marriage_place divorce_year
    divorce_place is_private"""
_CLUSTER = "id label person_id is_private"
_FACE = "id image_id bbox_json det_score cluster_id manually_assigned dismissed"

# Table → its columns. Occupation, religion, cause of death and the like are told with the notes.
_TREE = {"persons": _PERSON, "relations": _RELATION, "clusters": _CLUSTER, "faces": _FACE}
SHOWN = {
    NOTHING: {},
    TREE: _TREE,
    PORTRAIT_FILES: {"faces": _FACE, "images": "id path"},
    PHOTOS: _TREE | {
        "images": "id stable_id path mtime exif_date given_date scan_status scanned_at is_private missing_since",
        "events": "id stable_id event_type title date year place description created_at updated_at is_private",
        "event_persons": "id event_id person_id role featured",
        "event_images": "id event_id image_id",
    },
}

# The one face of each person that stands for them, chosen as `home.faces_of` does.
_PORTRAITS = """CREATE TEMP VIEW portraits AS SELECT face_id, person_id FROM (
    SELECT f.id AS face_id, c.person_id AS person_id, ROW_NUMBER() OVER (
        PARTITION BY c.person_id ORDER BY COALESCE(i.given_date, i.exif_date) DESC NULLS LAST, f.id) AS place
    FROM main.faces f JOIN main.clusters c ON c.id = f.cluster_id JOIN main.images i ON i.id = f.image_id
    WHERE c.person_id IS NOT NULL AND NOT f.dismissed) WHERE place = 1"""
_ONLY = {
    (TREE, "faces"): "id IN (SELECT face_id FROM temp.portraits)",
    (TREE, "clusters"): "person_id IS NOT NULL",
    (PORTRAIT_FILES, "faces"): "id IN (SELECT face_id FROM temp.portraits)",
    (PORTRAIT_FILES, "images"): """id IN (SELECT image_id FROM main.faces
        WHERE id IN (SELECT face_id FROM temp.portraits))""",
}
_INSTEAD = {
    (TREE, "persons", "thumbnail_face_id"):
        "(SELECT face_id FROM temp.portraits p WHERE p.person_id = main.persons.id)",
    # A text may name a document by its title.
    (PHOTOS, "events", "title"): "without_documents(title)",
    (PHOTOS, "events", "description"): "without_documents(description)",
}


def _without_documents(text: str | None) -> str | None:
    return text and neutralise_mentions(str(text), lambda _: False, lambda _: True)


def narrow(engine, sight: str) -> None:
    """Every connection of `engine` gets a temporary view over each table. SQLite takes a temporary
    one before the table of the same name, so no query has to know about it. To be called before
    the connection is made read-only."""
    shown = SHOWN[sight]

    @event.listens_for(engine, "connect")
    def cover(conn: sqlite3.Connection, _) -> None:
        conn.create_function("without_documents", 1, _without_documents, deterministic=True)
        conn.execute(_PORTRAITS)
        for (table,) in conn.execute("SELECT name FROM main.sqlite_master WHERE type IN ('table', 'view') "
                                     "AND name NOT LIKE 'sqlite_%'").fetchall():
            named = shown.get(table, "").split()
            columns = ", ".join(
                f'{_INSTEAD[sight, table, c]} AS "{c}"' if (sight, table, c) in _INSTEAD else
                f'"{c}"' if c in named else f'NULL AS "{c}"'
                for c in (row[1] for row in conn.execute(f'PRAGMA main.table_info("{table}")')))
            rows = _ONLY.get((sight, table), "1") if named else "0"
            conn.execute(f'CREATE TEMP VIEW "{table}" AS SELECT {columns} FROM main."{table}" WHERE {rows}')
