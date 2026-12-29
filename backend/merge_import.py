"""
ZIP merge import — two-step flow mirroring gedcom_import.

Three-pass context-aware matching:
  Pass 1 — name + birth_year heuristic (same as gedcom_import)
  Pass 2 — family-context validation (confirm or downgrade to 'low')
  Pass 3 — relationship-guided discovery for still-unmatched persons

Also imports document_persons junction table.
"""
from __future__ import annotations

import io
import json
import mimetypes
import os
import sqlite3
import tempfile
import uuid
import zipfile
from pathlib import Path
from typing import Optional

from . import library_roots
from .export_utils import _build_local_image_index, _sha256_file
from .gedcom_import import (
    _name_norms,
    store_session, get_session, clear_session,
    store_rollback, _try_delete_file,
    _would_create_cycle,
)
from .image_utils import load_image_bgr
from .privacy import placeholder_stable_id, remap_mentions
from . import positions

# ── Fields ────────────────────────────────────────────────────────────────────

_READ_FIELDS = (
    'id', 'name', 'title', 'last_name', 'first_name', 'middle_name', 'nickname',
    'sex', 'occupation',
    'birth_year', 'birth_date', 'birth_place',
    'christening_year', 'christening_date', 'christening_place',
    'death_year', 'death_date', 'death_place',
    'burial_year', 'burial_date', 'burial_place',
)

# Asked for only where the incoming database has them: a missing column would
# drop the whole table.
_LATER_FIELDS = ('religion', 'nationality', 'cause_of_death', 'education', 'notes')

_MERGE_FIELDS = (
    'title', 'last_name', 'first_name', 'middle_name', 'nickname',
    'sex', 'occupation',
    'birth_year', 'birth_date', 'birth_place',
    'christening_year', 'christening_date', 'christening_place',
    'death_year', 'death_date', 'death_place',
    'burial_year', 'burial_date', 'burial_place',
) + _LATER_FIELDS

_NAME_PARTS = ('title', 'last_name', 'first_name', 'middle_name')

# Columns whose text can hold a link to a person or a document, by the id they
# have over there.
_LINKING_COLUMNS = {
    'persons': ('notes',), 'person_notes': ('content',), 'events': ('description',),
    'documents': ('description',), 'sources': ('description',),
}


def columns_of(fields) -> list[str]:
    """The columns behind compared fields: a date is stored with its year."""
    out: list[str] = []
    for f in fields:
        if f == 'date':
            out += ['date', 'year']
        elif f.endswith('_date'):
            out += [f, f.replace('_date', '_year')]
        else:
            out.append(f)
    return out


class _FolderArchive:
    """An unpacked hub package, read the way a ZIP is. Its files stay on the disk."""

    def __init__(self, folder: Path):
        self._folder = folder

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None

    def namelist(self) -> list[str]:
        return [p.relative_to(self._folder).as_posix() for p in self._folder.rglob('*') if p.is_file()]

    def read(self, name: str) -> bytes:
        return (self._folder / name).read_bytes()


def _open_archive(archive: bytes | Path):
    return _FolderArchive(archive) if isinstance(archive, Path) else zipfile.ZipFile(io.BytesIO(archive))


class _Choices:
    """What a pull from the family hub settled record by record (`hub_pull.py`).

    `{'known': {table: {incoming id: local id}}, 'create': {table: incoming ids},
    'fields': {table: {incoming id: fields to take over}}}`. A plain merge has none of
    this: it adds whatever it does not recognise and leaves the rest as it is.
    """

    def __init__(self, pull: Optional[dict]):
        self.on = pull is not None
        self._pull = pull or {}
        # The live tree offers the photos of a known event as a choice of their own.
        self.photos_are_asked = bool(self._pull.get('photos_are_asked'))
        self.created: set[tuple[str, int]] = set()

    def known(self, table: str, row: dict) -> Optional[int]:
        return self._pull.get('known', {}).get(table, {}).get(row['id'])

    def wanted(self, table: str, row: dict) -> bool:
        return not self.on or row['id'] in self._pull.get('create', {}).get(table, ())

    def chosen(self, table: str, row: dict) -> bool:
        """Somebody asked for this very record, so leaving it out has to be told."""
        return self.on and self.wanted(table, row)

    def fields(self, table: str, incoming_id: int) -> list[str]:
        return self._pull.get('fields', {}).get(table, {}).get(incoming_id, [])

    def corrects(self, image_id: int, here: int, there: int) -> bool:
        """Whether the other side put a face right: `there` is new on that photo, and `here`, the
        name the face has in this project, was on it last time. A name given here since then stays."""
        before, by_now = self._pull.get('were_on', {}).get(image_id, ((), ()))
        return here in before and there not in by_now

    def made(self, table: str, local_id: int) -> None:
        self.created.add((table, local_id))

    def joins(self, *records: tuple[str, Optional[int]]) -> bool:
        """Whether a row tying these records together may be added. In a pull one of them
        has to be new: a tie that is missing between known ones was removed here."""
        return not self.on or any(r in self.created for r in records)


def _safe_rows(conn: sqlite3.Connection, sql: str) -> list[dict]:
    """Execute a SELECT; return [] if the table/column doesn't exist."""
    try:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute(sql).fetchall()]
    except Exception:
        return []


def _has_column(conn: sqlite3.Connection, table: str, column: str) -> bool:
    """Whether an incoming (possibly older-schema) DB has a given column."""
    try:
        return any(r[1] == column for r in conn.execute(f"PRAGMA table_info({table})").fetchall())
    except Exception:
        return False


# ── Cross-database identity ───────────────────────────────────────────────────

def _find_by_stable_id(
    conn: sqlite3.Connection, table: str, stable_id: Optional[str],
) -> Optional[int]:
    """Local row id for an incoming `stable_id`, or None.

    This is what turns re-importing an updated archive into an update instead of
    a second copy of everything. It is checked before each section's own
    heuristic dedup, because it is the only one of them that is not a guess.
    """
    if not stable_id:
        return None
    try:
        row = conn.execute(
            f"SELECT id FROM {table} WHERE stable_id = ?", (stable_id,)
        ).fetchone()
    except sqlite3.OperationalError:
        return None     # local DB predates v19
    return row[0] if row else None


def _claim_stable_id(
    conn: sqlite3.Connection, table: str, stable_id: Optional[str],
) -> str:
    """The `stable_id` to store on a row being created from an incoming one.

    Normally the incoming id itself — carrying it over is the whole point, so
    that the *next* exchange in either direction recognises this row. A fresh
    one is minted in two cases: the archive predates v19 and has none, and the
    id is already taken locally by a row the user chose not to merge with. In
    that second case they have said these are different people, and two rows
    answering to one identity would make every later match ambiguous.
    """
    if stable_id and _find_by_stable_id(conn, table, stable_id) is None:
        return stable_id
    return str(uuid.uuid4())


def _placeholder_matches(incoming: list[dict], local: list[dict]) -> dict[int, int]:
    """{incoming person id: local person id} wherever a placeholder is involved.

    An archive may carry a "?" for somebody its sender holds back. It is known
    by the `uuid5` of the original's stable id, so it can be told from the
    receiver's own copy of the person; and the other way round, the real person
    can arrive after their placeholder did.
    """
    by_sid = {p['stable_id']: p['id'] for p in local if p.get('stable_id')}
    by_placeholder_sid = {placeholder_stable_id(s): i for s, i in by_sid.items()}
    out: dict[int, int] = {}
    for p in incoming:
        sid = p.get('stable_id')
        if not sid:
            continue
        if p.get('is_placeholder'):
            # The real person first: they may have the placeholder as well.
            found = by_placeholder_sid.get(sid) or by_sid.get(sid)
        else:
            found = None if sid in by_sid else by_sid.get(placeholder_stable_id(sid))
        if found is not None:
            out[p['id']] = found
    return out


# ── Read incoming ZIP DB ──────────────────────────────────────────────────────

def read_zip_db(zip_data: bytes | Path) -> dict:
    """
    Extract project.db from a Mnemosyne export ZIP (or the folder of an unpacked
    hub package) and read genealogy tables.
    Returns dict with keys: persons, relations, documents, document_persons,
    events, event_persons, event_description_citations.
    """
    share_manifest: Optional[dict] = None
    package: Optional[dict] = None
    with _open_archive(zip_data) as zf:
        if 'project.db' not in zf.namelist():
            raise ValueError("ZIP does not contain project.db")
        db_bytes = zf.read('project.db')
        # Written by a share-profile export (see `_share_manifest` in
        # `export_utils.py`). Absent from a plain project export and from
        # anything made before it existed, which is not an error — the merge
        # screen simply has nothing to say about where the archive came from.
        if 'share.json' in zf.namelist():
            try:
                share_manifest = json.loads(zf.read('share.json').decode('utf-8'))
            except (ValueError, UnicodeDecodeError):
                share_manifest = None
        if 'package.json' in zf.namelist():
            package = json.loads(zf.read('package.json').decode('utf-8'))

    with tempfile.NamedTemporaryFile(suffix='.db', delete=False) as tmp:
        tmp.write(db_bytes)
        tmp_path = tmp.name

    conn = sqlite3.connect(tmp_path)
    conn.row_factory = sqlite3.Row
    try:
        # `stable_id` (v19) is what makes a second merge of the same archive an
        # update rather than a duplicate. A ZIP exported before v19 has none, and
        # asking for the column would drop the whole table — hence the guard, the
        # same shape `relation_id` and `is_text` use below.
        def _sid(table: str) -> str:
            return ", stable_id" if _has_column(conn, table, "stable_id") else ""

        placeholder = ", is_placeholder" if _has_column(conn, "persons", "is_placeholder") else ""
        later = "".join(f", {c}" for c in _LATER_FIELDS if _has_column(conn, "persons", c))
        persons = _safe_rows(
            conn, f"SELECT {', '.join(_READ_FIELDS)}{later}{_sid('persons')}{placeholder} FROM persons")
        positions.told_by(conn, persons)        # several occupations and schools, see positions.py

        relations = _safe_rows(conn,
            "SELECT id, type, person_a_id, person_b_id, "
            f"marriage_year, marriage_place, divorce_year, divorce_place{_sid('relations')} FROM relations"
        )

        # is_text arrived in schema v6; older export ZIPs simply don't have it.
        is_text_col = ", is_text" if _has_column(conn, "documents", "is_text") else ""
        date_col = ", date" if _has_column(conn, "documents", "date") else ""
        documents = _safe_rows(conn,
            "SELECT id, person_id, stored_name, filename, mime_type, "
            f"title, doc_type, year{date_col}, description{is_text_col}{_sid('documents')} FROM documents"
        )

        document_persons = _safe_rows(conn,
            "SELECT document_id, person_id, role FROM document_persons"
        )

        # Body references and attached photos of in-app text documents (v6+).
        document_citations = _safe_rows(conn,
            "SELECT id, document_id, source_id, marker, detail, custom_label FROM document_citations"
        )
        document_images = _safe_rows(conn,
            "SELECT document_id, image_id, sort_order, caption FROM document_images"
        )
        # Extra files on a document beyond its primary one (v10+); older
        # export ZIPs simply don't have the table.
        document_files = _safe_rows(conn,
            "SELECT id, document_id, stored_name, filename, mime_type, sort_order FROM document_files"
        )
        # [n] references inside a document's description field (v11+).
        document_description_citations = _safe_rows(conn,
            "SELECT id, document_id, source_id, marker, detail, custom_label FROM document_description_citations"
        )

        person_notes = _safe_rows(conn,
            f"SELECT id, person_id, title, content, sort_order{_sid('person_notes')} FROM person_notes"
        )

        events = _safe_rows(conn,
            f"SELECT id, event_type, title, date, year, place, description{_sid('events')} FROM events"
        )

        event_persons = _safe_rows(conn,
            "SELECT event_id, person_id, role FROM event_persons"
        )

        event_description_citations = _safe_rows(conn,
            "SELECT id, event_id, source_id, marker, detail, custom_label FROM event_description_citations"
        )

        # Clusters: only named (label >= 0) with a person assigned.
        clusters = _safe_rows(conn,
            "SELECT id, label, person_id FROM clusters WHERE label >= 0 AND person_id IS NOT NULL"
        )

        named_cl_ids_sql = (
            "SELECT id FROM clusters WHERE label >= 0 AND person_id IS NOT NULL"
        )
        # Faces belonging to those named clusters (includes embeddings).
        # A hub package has no embeddings, and names its photos by stable_id.
        embedding = "embedding, det_score, cluster_id, manually_assigned" if package is None else \
            "NULL AS embedding, det_score, cluster_id, 0 AS manually_assigned"
        faces = _safe_rows(conn,
            f"SELECT id, image_id, bbox_json, {embedding} "
            f"FROM faces WHERE cluster_id IN ({named_cl_ids_sql})"
        )

        # Images referenced by those faces only.
        face_image_ids = ', '.join(str(f['image_id']) for f in faces) if faces else '0'
        # content_hash / source_path / root_id / rel_path let the merge find a
        # photo that is already on this machine (library_roots.find_local_copy);
        # an older ZIP lacks some of them.
        extra = "".join(f", {c}" for c in ("content_hash", "source_path", "root_id", "rel_path", "given_date")
                        if _has_column(conn, "images", c))
        location = "path, mtime, exif_date, scan_status, meta_json" if package is None else \
            ("'images/' || stable_id || '.jpg' AS path, NULL AS mtime, exif_date, "
             "'done' AS scan_status, NULL AS meta_json, stable_id, original_hash, width, height")
        images = _safe_rows(conn,
            f"SELECT id, {location}{extra} FROM images"
            + (f" WHERE id IN ({face_image_ids})" if package is None else "")
        )
        library_roots_rows = _safe_rows(conn,
            "SELECT id, stable_id, kind, last_known_path FROM library_roots")

        sources = _safe_rows(conn,
            "SELECT id, title, source_type, author, year, publisher, location, url, description, "
            f"document_id, event_id{_sid('sources')} FROM sources"
        )
        # relation_id (marriage citations) arrived in schema v15 — an older ZIP
        # has none, and asking for the column would drop every citation row.
        rel_col = ", relation_id" if _has_column(conn, "citations", "relation_id") else ""
        citations = _safe_rows(conn,
            f"SELECT id, source_id, person_id, fact, detail, notes{rel_col} FROM citations"
        )
        note_citations = _safe_rows(conn,
            "SELECT id, note_id, source_id, marker, detail, custom_label FROM note_citations"
        )
        event_images_data = _safe_rows(conn,
            "SELECT event_id, image_id FROM event_images"
        )
    finally:
        conn.close()
        Path(tmp_path).unlink(missing_ok=True)

    return {
        'persons':          persons,
        'relations':        relations,
        'documents':          documents,
        'document_persons':   document_persons,
        'document_citations': document_citations,
        'document_images':    document_images,
        'document_files':     document_files,
        'document_description_citations': document_description_citations,
        'person_notes':     person_notes,
        'events':           events,
        'event_persons':    event_persons,
        'event_description_citations': event_description_citations,
        'clusters':         clusters,
        'faces':            faces,
        'images':           images,
        'library_roots':    library_roots_rows,
        'sources':          sources,
        'citations':        citations,
        'note_citations':   note_citations,
        'event_images':     event_images_data,
        # None unless the archive came from a share profile.
        'share_manifest':   share_manifest,
        # The manifest of a package made for a hub, else None.
        'package':          package,
        # Deliberately absent: `share_profiles` and `share_decisions`. That is the sender's own record
        # of who they share with, the export strips it, and merging one into
        # the recipient's project would be meaningless — its rules name person
        # ids from a database that is not theirs.
    }


# ── Relation maps & context helpers ──────────────────────────────────────────

def _build_relation_maps(relations: list[dict]) -> tuple[dict, dict, dict]:
    """Build parents_of, children_of, spouses_of from a list of relation dicts."""
    parents_of:  dict[int, list[int]] = {}
    children_of: dict[int, list[int]] = {}
    spouses_of:  dict[int, list[int]] = {}

    for rel in relations:
        a = rel['person_a_id']
        b = rel['person_b_id']
        rtype = rel.get('type', '')
        if rtype == 'parent':
            parents_of.setdefault(b, []).append(a)
            children_of.setdefault(a, []).append(b)
        elif rtype == 'spouse':
            spouses_of.setdefault(a, []).append(b)
            spouses_of.setdefault(b, []).append(a)

    return parents_of, children_of, spouses_of


def _context_score(
    inc_id: int,
    ex_id:  int,
    remap:  dict[int, int],
    inc_par: dict, inc_chi: dict, inc_spo: dict,
    ex_par:  dict, ex_chi:  dict, ex_spo:  dict,
) -> int:
    """
    Score context alignment for a proposed match (inc_id → ex_id).
    +2 per confirmed parent, +3 per confirmed spouse, +1 per confirmed child.
    Mirrored negative values for each conflict. 0 = no verifiable context.
    """
    score = 0
    for inc_parent in inc_par.get(inc_id, []):
        ex_cand = remap.get(inc_parent)
        if ex_cand is not None:
            score += 2 if ex_cand in ex_par.get(ex_id, []) else -2
    for inc_spouse in inc_spo.get(inc_id, []):
        ex_cand = remap.get(inc_spouse)
        if ex_cand is not None:
            score += 3 if ex_cand in ex_spo.get(ex_id, []) else -3
    for inc_child in inc_chi.get(inc_id, []):
        ex_cand = remap.get(inc_child)
        if ex_cand is not None:
            score += 1 if ex_cand in ex_chi.get(ex_id, []) else -1
    return score


def _family_labels(
    person_id:    int,
    parents_of:   dict,
    spouses_of:   dict,
    persons_by_id: dict,
) -> list[dict]:
    """Return [{role, name, birth_year}] for parents and spouses of person_id."""
    result: list[dict] = []
    for pid in parents_of.get(person_id, []):
        p = persons_by_id.get(pid)
        if p:
            nm = ' '.join(x for x in [p.get('first_name'), p.get('last_name')] if x) or p.get('name') or '?'
            result.append({'role': 'parent', 'name': nm, 'birth_year': p.get('birth_year')})
    for pid in spouses_of.get(person_id, []):
        p = persons_by_id.get(pid)
        if p:
            nm = ' '.join(x for x in [p.get('first_name'), p.get('last_name')] if x) or p.get('name') or '?'
            result.append({'role': 'spouse', 'name': nm, 'birth_year': p.get('birth_year')})
    return result


def _name_year_ok(inc_norms: set, inc_year: Optional[int], candidate: dict) -> bool:
    """True if candidate name intersects inc_norms and birth years are compatible."""
    ex_norms = _name_norms(
        candidate.get('first_name'), candidate.get('last_name'), candidate.get('name')
    )
    if not ex_norms or not inc_norms.intersection(ex_norms):
        return False
    ex_year = candidate.get('birth_year')
    if inc_year and ex_year and abs(inc_year - ex_year) > 5:
        return False
    return True


def _extract_orig_filename(zip_path: str) -> str:
    """Extract original filename from ZIP path like 'images/42_photo.jpg' → 'photo.jpg'."""
    name = Path(zip_path).name          # "42_photo.jpg"
    underscore = name.find('_')
    return name[underscore + 1:] if underscore > 0 else name


# ── Match heuristic ───────────────────────────────────────────────────────────

def _fills(field: str, mine, theirs) -> bool:
    """Whether taking a field over loses nothing: it is empty here, or a list with more in it."""
    if mine is None:
        return theirs is not None
    return field in positions.KINDS and positions.adds_only(mine, theirs)


def _update_person(conn: sqlite3.Connection, person_id: int, updates: dict, before: dict, rollback: dict) -> None:
    rollback['merged_snapshots'].append({'id': person_id, 'before': before})
    columns = {k: v for k, v in updates.items() if k not in positions.KINDS}
    if columns:
        conn.execute(f"UPDATE persons SET {', '.join(f'{k} = ?' for k in columns)} WHERE id = ?",
                     [*columns.values(), person_id])
    for kind in updates.keys() & set(positions.KINDS):
        positions.write(conn, person_id, kind, updates[kind])
    conn.commit()


def _suggest_match(
    incoming: dict, existing: list[dict], skip_ids: Optional[set[int]] = None,
) -> Optional[dict]:
    """Scoring same as gedcom_import._suggest_match, works on plain dicts.

    `skip_ids` holds the existing people already claimed by an exact stable_id
    match. Offering one of them again would let a name coincidence outrank a
    known identity, and the person who really owns that row would then be
    reported as a conflict.
    """
    inc_norms = _name_norms(incoming.get('first_name'), incoming.get('last_name'), incoming.get('name'))
    inc_year  = incoming.get('birth_year')
    if not inc_norms:
        return None

    best_score = 0
    best: Optional[dict] = None

    for person in existing:
        if skip_ids and person['id'] in skip_ids:
            continue
        ex_norms = _name_norms(person.get('first_name'), person.get('last_name'), person.get('name'))
        if not ex_norms or not inc_norms.intersection(ex_norms):
            continue
        ex_year = person.get('birth_year')
        if inc_year and ex_year:
            if inc_year == ex_year:
                score = 100
            elif abs(inc_year - ex_year) <= 2:
                score = 80
            else:
                score = 30
        elif inc_year is None and ex_year is None:
            score = 70
        else:
            score = 55

        inc_bp = (incoming.get('birth_place') or '').strip().lower()
        ex_bp  = (person.get('birth_place') or '').strip().lower()
        if inc_bp and ex_bp and inc_bp == ex_bp:
            score += 15

        inc_dy = incoming.get('death_year')
        ex_dy  = person.get('death_year')
        if inc_dy and ex_dy:
            if inc_dy == ex_dy:
                score += 10
            elif abs(inc_dy - ex_dy) <= 2:
                score += 5

        inc_dp = (incoming.get('death_place') or '').strip().lower()
        ex_dp  = (person.get('death_place') or '').strip().lower()
        if inc_dp and ex_dp and inc_dp == ex_dp:
            score += 5

        if score > best_score:
            best_score = score
            best = person

    if not best or best_score < 30:
        return None

    conf = 'exact' if best_score >= 100 else 'high' if best_score >= 55 else 'low'
    return {
        'id':           best['id'],
        'name':         best.get('name') or '',
        'first_name':   best.get('first_name'),
        'last_name':    best.get('last_name'),
        'birth_year':   best.get('birth_year'),
        'confidence':   conf,
        'match_source': 'name',
    }


# ── Preview builder ───────────────────────────────────────────────────────────

def build_merge_preview(
    incoming_data:      dict,
    existing_persons:   list[dict],
    existing_relations: list[dict],
) -> list[dict]:
    """
    Return a per-person preview with three-pass context-aware matching.

    Each row includes:
      context_status  — 'confirmed' | 'conflict' | 'none'
      incoming_family — [{role, name, birth_year}] for parents + spouses
    """
    existing_by_id    = {p['id']: p for p in existing_persons}
    inc_persons_by_id = {p['id']: p for p in incoming_data['persons']}

    inc_par, inc_chi, inc_spo = _build_relation_maps(incoming_data['relations'])
    ex_par,  ex_chi,  ex_spo  = _build_relation_maps(existing_relations)

    # ── Pass 0: stable_id — the same row, not a person who looks like them ────
    # An archive exported from this project (or one it was merged into) carries
    # the ids its rows were created under, so these are identities rather than
    # guesses. They are claimed before anything else runs and are never
    # revisited: a name pass has no evidence that could outweigh this, and the
    # context validation below would happily reject a correct match because the
    # recipient reshaped the family around it.
    tentative_remap: dict[int, int] = {}
    claimed_ex_ids:  set[int]       = set()
    initial_matches: dict[int, Optional[dict]] = {}

    existing_by_sid = {
        p['stable_id']: p for p in existing_persons if p.get('stable_id')
    }
    via_placeholder = _placeholder_matches(incoming_data['persons'], existing_persons)
    for p in incoming_data['persons']:
        ex = existing_by_sid.get(p.get('stable_id')) if p.get('stable_id') else None
        if p['id'] in via_placeholder:
            ex = existing_by_id[via_placeholder[p['id']]]
        if not ex or ex['id'] in claimed_ex_ids:
            continue
        tentative_remap[p['id']] = ex['id']
        claimed_ex_ids.add(ex['id'])
        initial_matches[p['id']] = {
            'id':           ex['id'],
            'name':         ex.get('name') or '',
            'first_name':   ex.get('first_name'),
            'last_name':    ex.get('last_name'),
            'birth_year':   ex.get('birth_year'),
            'confidence':   'exact',
            'match_source': 'stable_id',
        }

    # ── Pass 1: Name + birth_year matching ───────────────────────────────────
    # Only for what Pass 0 left over. A person already identified is skipped,
    # and an existing row already claimed is off the table for everyone else.
    for p in incoming_data['persons']:
        if p['id'] in initial_matches:
            continue
        initial_matches[p['id']] = _suggest_match(p, existing_persons, skip_ids=claimed_ex_ids)

    # Claim exact matches before high-confidence ones to prevent theft.
    for target_conf in ('exact', 'high'):
        for p in incoming_data['persons']:
            if p['id'] in tentative_remap:
                continue
            m = initial_matches[p['id']]
            if m and m['confidence'] == target_conf and m['id'] not in claimed_ex_ids:
                tentative_remap[p['id']] = m['id']
                claimed_ex_ids.add(m['id'])

    # ── Pass 2: Context validation ────────────────────────────────────────────
    context_notes: dict[int, str] = {}
    # A stable_id match is an identity, not a suggestion — it is confirmed here
    # rather than scored, so a reshaped family cannot demote it.
    for inc_id, m in initial_matches.items():
        if m and m.get('match_source') == 'stable_id':
            context_notes[inc_id] = 'confirmed'

    for inc_id, ex_id in list(tentative_remap.items()):
        if context_notes.get(inc_id) == 'confirmed':
            continue
        cs = _context_score(
            inc_id, ex_id, tentative_remap,
            inc_par, inc_chi, inc_spo,
            ex_par,  ex_chi,  ex_spo,
        )
        if cs > 0:
            context_notes[inc_id] = 'confirmed'
        elif cs < 0:
            context_notes[inc_id] = 'conflict'
            # Downgrade to 'low': this person will appear in the Uncertain section.
            del tentative_remap[inc_id]
            claimed_ex_ids.discard(ex_id)
            m = initial_matches[inc_id]
            if m:
                initial_matches[inc_id] = {**m, 'confidence': 'low', 'context_conflict': True}

    # ── Pass 3: Relationship-guided discovery for unmatched persons ───────────
    for p in incoming_data['persons']:
        inc_id = p['id']
        if inc_id in tentative_remap:
            continue

        inc_norms = _name_norms(p.get('first_name'), p.get('last_name'), p.get('name'))
        if not inc_norms:
            continue

        inc_year     = p.get('birth_year')
        found_ex_id: Optional[int] = None

        # Via parent's children list in existing tree
        for parent_inc_id in inc_par.get(inc_id, []):
            parent_ex_id = tentative_remap.get(parent_inc_id)
            if parent_ex_id is None:
                continue
            for child_ex_id in ex_chi.get(parent_ex_id, []):
                if child_ex_id in claimed_ex_ids:
                    continue
                child_ex = existing_by_id.get(child_ex_id)
                if child_ex and _name_year_ok(inc_norms, inc_year, child_ex):
                    found_ex_id = child_ex_id
                    break
            if found_ex_id:
                break

        # Via spouse's spouse list in existing tree
        if found_ex_id is None:
            for spouse_inc_id in inc_spo.get(inc_id, []):
                spouse_ex_id = tentative_remap.get(spouse_inc_id)
                if spouse_ex_id is None:
                    continue
                for s2_ex_id in ex_spo.get(spouse_ex_id, []):
                    if s2_ex_id in claimed_ex_ids:
                        continue
                    s2_ex = existing_by_id.get(s2_ex_id)
                    if s2_ex and _name_year_ok(inc_norms, inc_year, s2_ex):
                        found_ex_id = s2_ex_id
                        break
                if found_ex_id:
                    break

        # Via child's parents list in existing tree
        if found_ex_id is None:
            for child_inc_id in inc_chi.get(inc_id, []):
                child_ex_id = tentative_remap.get(child_inc_id)
                if child_ex_id is None:
                    continue
                for parent_ex_id in ex_par.get(child_ex_id, []):
                    if parent_ex_id in claimed_ex_ids:
                        continue
                    parent_ex = existing_by_id.get(parent_ex_id)
                    if parent_ex and _name_year_ok(inc_norms, inc_year, parent_ex):
                        found_ex_id = parent_ex_id
                        break
                if found_ex_id:
                    break

        if found_ex_id is not None:
            found_ex = existing_by_id[found_ex_id]
            tentative_remap[inc_id] = found_ex_id
            claimed_ex_ids.add(found_ex_id)
            initial_matches[inc_id] = {
                'id':           found_ex_id,
                'name':         found_ex.get('name') or '',
                'first_name':   found_ex.get('first_name'),
                'last_name':    found_ex.get('last_name'),
                'birth_year':   found_ex.get('birth_year'),
                'confidence':   'high',
                'match_source': 'family',
            }
            context_notes[inc_id] = 'confirmed'

    # ── Build final rows ──────────────────────────────────────────────────────
    rows = []
    for p in incoming_data['persons']:
        inc_id = p['id']
        match  = initial_matches.get(inc_id)
        ctx    = context_notes.get(inc_id, 'none')

        if match and match['confidence'] in ('exact', 'high'):
            default_action   = 'merge'
            default_merge_id = match['id']
            ex = existing_by_id.get(match['id'], {})
            new_fields = {
                f: p[f]
                for f in _MERGE_FIELDS
                if _fills(f, ex.get(f), p.get(f))
            }
            new_fields |= {k: positions.told(new_fields[k]) for k in positions.KINDS if k in new_fields}
        else:
            default_action   = 'create'
            default_merge_id = None
            new_fields       = {}

        rows.append({
            'incoming_id':     inc_id,
            'is_placeholder':  bool(p.get('is_placeholder')),
            'name':            p.get('name'),
            'first_name':      p.get('first_name'),
            'last_name':       p.get('last_name'),
            'birth_year':      p.get('birth_year'),
            'death_year':      p.get('death_year'),
            'sex':             p.get('sex'),
            'occupation':      positions.main(p.get('occupation')),
            'birth_place':     p.get('birth_place'),
            'suggested_match': match,
            'action':          default_action,
            'merge_with_id':   default_merge_id,
            'new_fields':      new_fields,
            'context_status':  ctx,
            'incoming_family': _family_labels(inc_id, inc_par, inc_spo, inc_persons_by_id),
        })

    _order = {'exact': 0, 'high': 1, 'low': 3}
    rows.sort(key=lambda r: _order.get(
        (r['suggested_match'] or {}).get('confidence', ''),
        2 if not r['suggested_match'] else 3,
    ))
    return rows


# ── Execute merge ─────────────────────────────────────────────────────────────

def execute_merge(
    incoming_data: dict,
    decisions:     list[dict],
    db_path:       Path,
    docs_dir:      Path,
    zip_data:      bytes | Path,
    options:       dict,
    pull:          Optional[dict] = None,
    rollback:      Optional[dict] = None,
) -> tuple[dict, dict]:
    """
    Apply merge decisions in a single connection.
    Returns (stats, rollback_data).
    options: {include_documents, include_events, merge_strategy: 'fill_missing'|'incoming_priority'}
    A decision may carry `fields`: then exactly these are taken over, empty ones included.
    `pull` settles the same for every other record, see `_Choices`. `rollback` may be a
    dict of the caller's, which is then filled in as the work goes on: if this raises, it
    says what to undo. Its `remaps` say which local row each incoming one became, and
    `created` which (table, id) are new here.
    """
    include_docs    = options.get('include_documents', True)
    include_events  = options.get('include_events', True)
    include_sources = options.get('include_sources', True)
    strategy        = options.get('merge_strategy', 'fill_missing')

    dec_map: dict[int, dict] = {d['incoming_id']: d for d in decisions}

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")

    stats = {
        'persons_created': 0, 'persons_merged':  0, 'persons_skipped': 0,
        'relations_added': 0, 'events_added':    0, 'documents_added': 0,
        'images_imported': 0, 'clusters_linked': 0, 'sources_added':   0,
        'not_taken': 0,     # chosen in a pull, but they do not fit
    }
    choices = _Choices(pull)
    rollback = {} if rollback is None else rollback
    rollback.update({
        'created_person_ids': [], 'added_relation_ids': [],
        'added_note_ids':     [], 'added_event_ids':    [],
        'added_documents':    [], 'merged_snapshots':   [],
        'added_source_ids':   [],
        'updated_thumbnails': [],   # [{person_id, old_thumbnail_face_id}]
        # image / cluster rollback
        'relinked_clusters':  [],   # [{id, old_person_id}]
        'added_cluster_ids':  [],
        'added_image_ids':    [],   # [{id, path, owns_file}] — see the images section
        'added_face_ids':     [],
        # Undone before everything else, see execute_rollback
        'added_rows':         [],   # [(table, rowid, {column: id})] of rows that tie records together
        'updated_rows':       [],   # [{table, id, before}]
        'updated_files':      [],   # [{path, before}]
        'added_root_ids':     [],
        'remaps':             {},
    })

    # Texts that came from over there, still pointing at the ids of over there.
    foreign_texts: set[tuple[str, str, int]] = set()
    foreign_files: list[Path] = []

    def came(table: str, local_id: int, columns=None) -> None:
        foreign_texts.update((table, c, local_id) for c in _LINKING_COLUMNS.get(table, ())
                             if columns is None or c in columns)

    def made(table: str, local_id: int) -> None:
        choices.made(table, local_id)
        came(table, local_id)

    def tie(table: str, or_ignore: bool = False, **values) -> None:
        cur = conn.execute(
            f"INSERT {'OR IGNORE ' if or_ignore else ''}INTO {table} ({', '.join(values)}) "
            f"VALUES ({', '.join('?' * len(values))})", [*values.values()])
        if cur.rowcount == 1:
            rollback['added_rows'].append((table, cur.lastrowid, {c: v for c, v in values.items() if c.endswith('_id')}))

    def take_over(table: str, row: dict, local_id: int) -> None:
        """The fields chosen for a record that is here already."""
        columns = [c for c in columns_of(choices.fields(table, row['id'])) if c not in ('people', 'body')]
        if not columns:
            return
        old = conn.execute(f"SELECT {', '.join(columns)} FROM {table} WHERE id = ?", (local_id,)).fetchone()
        rollback['updated_rows'].append({'table': table, 'id': local_id, 'before': dict(old)})
        conn.execute(f"UPDATE {table} SET {', '.join(f'{c} = ?' for c in columns)} WHERE id = ?",
                     [*(row.get(c) for c in columns), local_id])
        conn.commit()
        came(table, local_id, columns)

    # incoming_id → local DB id (None = skipped)
    id_remap: dict[int, Optional[int]] = {}

    # Cross-section remaps (populated by their respective sections)
    note_id_remap: dict[int, int]           = {}
    rel_id_remap:  dict[int, int]           = {}
    ev_id_remap:   dict[int, int]           = {}
    doc_id_remap:  dict[int, int]           = {}
    src_id_remap:  dict[int, int]           = {}
    img_id_remap:  dict[int, Optional[int]] = {}
    cl_id_remap:   dict[int, int]           = {}

    # ── 1. Persons ────────────────────────────────────────────────────────────
    via_placeholder = _placeholder_matches(
        incoming_data['persons'],
        [dict(r) for r in conn.execute("SELECT id, stable_id FROM persons")])
    listed = positions.read(conn)
    for p in incoming_data['persons']:
        inc_id = p['id']
        dec    = dec_map.get(inc_id, {})
        action = dec.get('action', 'create')

        if action == 'skip':
            id_remap[inc_id] = None
            stats['persons_skipped'] += 1
            continue

        local_id: Optional[int] = None

        # A placeholder brings nothing but its relations: it lands on the person
        # it stands for, or on nobody. Which one is a matter of identity, so it
        # goes before the decision made on the screen.
        if p.get('is_placeholder'):
            local_id = via_placeholder.get(inc_id) or (
                dec.get('merge_with_id') if action == 'merge' else None)
            if local_id is None:
                cur = conn.execute(
                    "INSERT INTO persons (stable_id, is_placeholder) VALUES (?, 1)",
                    (_claim_stable_id(conn, 'persons', p.get('stable_id')),))
                local_id = cur.lastrowid
                choices.made('persons', local_id)
                rollback['created_person_ids'].append(local_id)
                stats['persons_created'] += 1
            else:
                stats['persons_merged'] += 1
            conn.commit()
            id_remap[inc_id] = local_id
            continue

        # The person behind a placeholder received earlier: they take its place,
        # and with it the relations it was holding.
        stand_in = via_placeholder.get(inc_id)
        if stand_in is not None and dec.get('merge_with_id') in (None, stand_in):
            updates = {f: p.get(f) for f in _MERGE_FIELDS if p.get(f) is not None}
            updates.update(name=p.get('name'), stable_id=p.get('stable_id'), is_placeholder=0)
            old = dict(conn.execute("SELECT * FROM persons WHERE id = ?", (stand_in,)).fetchone()) | listed[stand_in]
            _update_person(conn, stand_in, updates, {f: old[f] for f in updates}, rollback)
            made('persons', stand_in)
            id_remap[inc_id] = stand_in
            stats['persons_merged'] += 1
            continue

        if action == 'merge' and dec.get('merge_with_id'):
            merge_id = dec['merge_with_id']
            ex = conn.execute("SELECT * FROM persons WHERE id = ?", (merge_id,)).fetchone()
            if ex:
                ex = dict(ex) | listed.get(merge_id, {})
                if 'fields' in dec:
                    updates = {c: p.get(c) for c in columns_of(dec['fields'])}
                    if any(c in updates for c in _NAME_PARTS):
                        parts = [updates.get(c, ex[c]) for c in _NAME_PARTS]
                        updates['name'] = ' '.join(x.strip() for x in parts if x and x.strip()) or p.get('name')
                elif strategy == 'fill_missing':
                    updates = {f: p.get(f) for f in _MERGE_FIELDS if _fills(f, ex[f], p.get(f))}
                else:
                    updates = {f: p.get(f) for f in _MERGE_FIELDS if p.get(f) is not None
                               # An older archive says the first of several only: that takes nothing away.
                               and not (f in positions.KINDS and positions.adds_only(p.get(f), ex[f]))}
                if updates:
                    _update_person(conn, merge_id, updates, {f: ex[f] for f in updates}, rollback)
                    listed[merge_id] = {**listed[merge_id], **{k: updates[k] for k in positions.KINDS if k in updates}}
                    came('persons', merge_id, updates)
                local_id = merge_id
                id_remap[inc_id] = merge_id
                stats['persons_merged'] += 1

        if local_id is None:
            name = ' '.join(x for x in [p.get('first_name'), p.get('last_name')] if x) or p.get('name') or 'Unknown'
            cur = conn.execute(
                "INSERT INTO persons "
                "(stable_id, name, title, first_name, last_name, middle_name, nickname, sex, occupation, "
                " birth_date, birth_year, birth_place, "
                " christening_date, christening_year, christening_place, "
                " death_date, death_year, death_place, "
                " burial_date, burial_year, burial_place, "
                " religion, nationality, cause_of_death, education, notes) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    _claim_stable_id(conn, 'persons', p.get('stable_id')),
                    name, p.get('title'), p.get('first_name'), p.get('last_name'),
                    p.get('middle_name'), p.get('nickname'), p.get('sex'), positions.main(p.get('occupation')),
                    p.get('birth_date'), p.get('birth_year'), p.get('birth_place'),
                    p.get('christening_date'), p.get('christening_year'), p.get('christening_place'),
                    p.get('death_date'), p.get('death_year'), p.get('death_place'),
                    p.get('burial_date'), p.get('burial_year'), p.get('burial_place'),
                    *(positions.main(p.get(f)) if f in positions.KINDS else p.get(f) for f in _LATER_FIELDS),
                ),
            )
            local_id = cur.lastrowid
            for kind in positions.KINDS:
                positions.write(conn, local_id, kind, p.get(kind))
            conn.commit()
            made('persons', local_id)
            id_remap[inc_id] = local_id
            rollback['created_person_ids'].append(local_id)
            stats['persons_created'] += 1

    # ── 2. Relations ──────────────────────────────────────────────────────────
    for rel in incoming_data['relations']:
        a = id_remap.get(rel['person_a_id'])
        b = id_remap.get(rel['person_b_id'])
        if a is None or b is None:
            continue

        known = choices.known('relations', rel) or _find_by_stable_id(conn, 'relations', rel.get('stable_id'))
        if known is not None:
            rel_id_remap[rel['id']] = known
            take_over('relations', rel, known)
            continue

        rtype = rel.get('type', 'parent')
        if rtype == 'spouse':
            dup = conn.execute(
                "SELECT id FROM relations WHERE type='spouse' AND "
                "((person_a_id=? AND person_b_id=?) OR (person_a_id=? AND person_b_id=?))",
                (a, b, b, a),
            ).fetchone()
        else:
            dup = conn.execute(
                "SELECT id FROM relations WHERE type=? AND person_a_id=? AND person_b_id=?",
                (rtype, a, b),
            ).fetchone()
        if dup:
            rel_id_remap[rel['id']] = dup[0]
            continue
        if not choices.wanted('relations', rel):
            continue

        if rtype == 'parent':
            if conn.execute("SELECT COUNT(*) FROM relations WHERE type='parent' AND person_b_id=?", (b,)).fetchone()[0] >= 2 \
                    or _would_create_cycle(a, b, conn):
                stats['not_taken'] += choices.chosen('relations', rel)
                continue

        cur = conn.execute(
            "INSERT INTO relations (stable_id, type, person_a_id, person_b_id, marriage_year, marriage_place, divorce_year, divorce_place) "
            "VALUES (?,?,?,?,?,?,?,?)",
            (_claim_stable_id(conn, 'relations', rel.get('stable_id')),
             rtype, a, b, rel.get('marriage_year'), rel.get('marriage_place'),
             rel.get('divorce_year'), rel.get('divorce_place')),
        )
        conn.commit()
        choices.made('relations', cur.lastrowid)
        rel_id_remap[rel['id']] = cur.lastrowid
        rollback['added_relation_ids'].append(cur.lastrowid)
        stats['relations_added'] += 1

    # ── 3. Person notes ───────────────────────────────────────────────────────
    for note in incoming_data.get('person_notes', []):
        local_pid = id_remap.get(note['person_id'])
        if local_pid is None:
            continue
        content = note.get('content') or ''
        title   = note.get('title') or ''
        # A note we have seen before is the same note even if its text has been
        # edited since — which is precisely the case the content check below
        # cannot recognise, and would import as a second copy.
        known = choices.known('person_notes', note) or \
            _find_by_stable_id(conn, 'person_notes', note.get('stable_id'))
        if known is not None:
            note_id_remap[note['id']] = known
            take_over('person_notes', note, known)
            continue
        # Skip if identical content already exists for this person.
        dup = conn.execute(
            "SELECT id FROM person_notes WHERE person_id = ? AND content = ?",
            (local_pid, content),
        ).fetchone()
        if dup:
            note_id_remap[note['id']] = dup[0]
            continue
        if not choices.wanted('person_notes', note):
            continue
        cur = conn.execute(
            "INSERT INTO person_notes (stable_id, person_id, title, content, sort_order, created_at, updated_at) "
            "VALUES (?,?,?,?,?,datetime('now'),datetime('now'))",
            (_claim_stable_id(conn, 'person_notes', note.get('stable_id')),
             local_pid, title, content, note.get('sort_order') or 0),
        )
        conn.commit()
        made('person_notes', cur.lastrowid)
        note_id_remap[note['id']] = cur.lastrowid
        rollback['added_note_ids'].append(cur.lastrowid)

    # ── 4. Events ─────────────────────────────────────────────────────────────
    if include_events:
        ep_by_event: dict[int, list[dict]] = {}
        for ep in incoming_data['event_persons']:
            ep_by_event.setdefault(ep['event_id'], []).append(ep)

        for ev in incoming_data['events']:
            ev_eps = ep_by_event.get(ev['id'], [])
            local_participants = [
                (id_remap[ep['person_id']], ep.get('role') or 'participant')
                for ep in ev_eps
                if ep['person_id'] in id_remap and id_remap[ep['person_id']] is not None
            ]
            known = choices.known('events', ev)
            if known is None and not local_participants and (ev_eps or not choices.chosen('events', ev)):
                stats['not_taken'] += choices.chosen('events', ev)      # nobody of it was taken
                continue

            ev_title  = ev.get('title')
            ev_date   = ev.get('date')
            first_pid = local_participants[0][0] if local_participants else None

            # An event we have seen before, whatever its title says now. The
            # title+date check below cannot recognise one whose title was
            # edited on either side, and imports it a second time.
            if known is None:
                known = _find_by_stable_id(conn, 'events', ev.get('stable_id'))
            if known is None and first_pid is not None:
                # The fallback: same first participant, same title, same date.
                # It returns the *event* id so the remap can be recorded — a
                # deduplicated event that left `ev_id_remap` empty dropped its
                # description citations, which point at an event id.
                dup = conn.execute(
                    "SELECT e.id FROM event_persons ep JOIN events e ON e.id = ep.event_id "
                    "WHERE ep.person_id=? "
                    "AND (e.title=? OR (e.title IS NULL AND ? IS NULL)) "
                    "AND (e.date=? OR (e.date IS NULL AND ? IS NULL))",
                    (first_pid, ev_title, ev_title, ev_date, ev_date),
                ).fetchone()
                known = dup[0] if dup else None
            if known is not None:
                ev_id_remap[ev['id']] = known
                take_over('events', ev, known)
                if 'people' in choices.fields('events', ev['id']):
                    present = {r[0] for r in conn.execute(
                        "SELECT person_id FROM event_persons WHERE event_id = ?", (known,))}
                    for pid, role in local_participants:
                        if pid not in present:
                            tie('event_persons', event_id=known, person_id=pid, role=role, featured=0)
                    conn.commit()
                continue
            if not choices.wanted('events', ev):
                continue

            cur = conn.execute(
                "INSERT INTO events (stable_id, event_type, title, date, year, place, description, created_at, updated_at) "
                "VALUES (?,?,?,?,?,?,?,datetime('now'),datetime('now'))",
                (_claim_stable_id(conn, 'events', ev.get('stable_id')),
                 ev.get('event_type', 'custom'), ev_title, ev_date,
                 ev.get('year'), ev.get('place'), ev.get('description')),
            )
            new_ev_id = cur.lastrowid
            made('events', new_ev_id)
            ev_id_remap[ev['id']] = new_ev_id
            for pid, role in local_participants:
                conn.execute(
                    # `featured` is NOT NULL with only a Python-side default, so
                    # a raw insert that omits it violates the constraint — and
                    # `OR IGNORE` swallows that, which is how every participant
                    # of every merged event was silently dropped, leaving the
                    # events in the project attached to nobody.
                    "INSERT OR IGNORE INTO event_persons (event_id, person_id, role, featured) "
                    "VALUES (?,?,?,0)",
                    (new_ev_id, pid, role),
                )
            conn.commit()

            rollback['added_event_ids'].append(new_ev_id)
            stats['events_added'] += 1

    # ── 5. Documents ──────────────────────────────────────────────────────────
    if include_docs:
        docs_dir.mkdir(parents=True, exist_ok=True)
        doc_id_remap = {}
        linked: dict[int, list[int]] = {}
        for dp in incoming_data.get('document_persons', []):
            linked.setdefault(dp['document_id'], []).append(dp['person_id'])
        # Incoming documents that turned out to be ones we already hold. They
        # keep their local id for the citation and link remaps below, but
        # nothing of theirs is written again — their bytes are on disk already.
        reused_doc_inc_ids: set[int] = set()
        try:
            with _open_archive(zip_data) as zf:
                zip_names = set(zf.namelist())
                for doc in incoming_data['documents']:
                    # A document with no owner belongs to the project, not to a
                    # person, so it has no decision to follow and comes across
                    # on its own. One with an owner we did not import does not.
                    unowned = doc['person_id'] is None
                    local_pid = None if unowned else id_remap.get(doc['person_id'])
                    known = choices.known('documents', doc)
                    chosen = known is None and choices.chosen('documents', doc)
                    if chosen and local_pid is None and not unowned:    # somebody else of it was taken
                        local_pid = next((p for d in linked.get(doc['id'], ()) if (p := id_remap.get(d)) is not None), None)
                    if known is None and local_pid is None and not unowned:
                        stats['not_taken'] += chosen
                        continue

                    # Documents had no dedup at all before `stable_id`: every
                    # re-import of the same archive wrote a second copy of every
                    # file to disk and a second row pointing at it. There is no
                    # heuristic fallback here on purpose — two scans of the same
                    # certificate are legitimately two documents, and only a
                    # shared identity says otherwise.
                    if known is None:
                        known = _find_by_stable_id(conn, 'documents', doc.get('stable_id'))
                    arc = f"documents/{doc['stored_name']}"
                    if known is not None:
                        doc_id_remap[doc['id']] = known
                        reused_doc_inc_ids.add(doc['id'])
                        take_over('documents', doc, known)
                        if 'body' in choices.fields('documents', doc['id']) and arc in zip_names:
                            body = docs_dir / conn.execute(
                                "SELECT stored_name FROM documents WHERE id = ?", (known,)).fetchone()[0]
                            rollback['updated_files'].append(
                                {'path': str(body), 'before': body.read_bytes() if body.is_file() else None})
                            body.write_bytes(zf.read(arc))
                            foreign_files.append(body)
                        continue
                    if not choices.wanted('documents', doc):
                        continue

                    if arc not in zip_names:
                        stats['not_taken'] += chosen
                        continue
                    ext = Path(doc['stored_name']).suffix
                    new_stored = f"{uuid.uuid4().hex}{ext}"
                    (docs_dir / new_stored).write_bytes(zf.read(arc))

                    mime = doc.get('mime_type') or mimetypes.guess_type(doc.get('filename') or '')[0] or 'application/octet-stream'
                    # Without is_text an imported chronicle would arrive as an
                    # opaque file: no Markdown rendering, no text editor.
                    cur = conn.execute(
                        "INSERT INTO documents "
                        "(stable_id, person_id, stored_name, filename, mime_type, title, doc_type, year, date, description, is_text, created_at) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,datetime('now'))",
                        (_claim_stable_id(conn, 'documents', doc.get('stable_id')),
                         local_pid, new_stored, doc.get('filename'), mime,
                         doc.get('title'), doc.get('doc_type'), doc.get('year'), doc.get('date'), doc.get('description'),
                         1 if doc.get('is_text') else 0),
                    )
                    new_doc_id = cur.lastrowid
                    doc_id_remap[doc['id']] = new_doc_id
                    conn.commit()
                    made('documents', new_doc_id)
                    if doc.get('is_text'):
                        foreign_files.append(docs_dir / new_stored)
                    rollback['added_documents'].append({'id': new_doc_id, 'stored_name': new_stored})
                    stats['documents_added'] += 1

                # Extra files beyond each document's primary one (v10+) — every
                # page of a scanned letter uploaded together in one go.
                for df in incoming_data.get('document_files', []):
                    new_doc_id = doc_id_remap.get(df['document_id'])
                    if new_doc_id is None or df['document_id'] in reused_doc_inc_ids:
                        continue    # already on this document — see reused_doc_inc_ids
                    arc = f"documents/{df['stored_name']}"
                    if arc not in zip_names:
                        continue
                    f_ext = Path(df['stored_name']).suffix
                    f_new_stored = f"{uuid.uuid4().hex}{f_ext}"
                    (docs_dir / f_new_stored).write_bytes(zf.read(arc))
                    f_mime = df.get('mime_type') or mimetypes.guess_type(df.get('filename') or '')[0] or 'application/octet-stream'
                    conn.execute(
                        "INSERT INTO document_files (document_id, stored_name, filename, mime_type, sort_order) "
                        "VALUES (?,?,?,?,?)",
                        (new_doc_id, f_new_stored, df.get('filename'), f_mime, df.get('sort_order') or 0),
                    )
                conn.commit()

            # Re-link additional persons via document_persons junction table.
            for dp in incoming_data.get('document_persons', []):
                new_doc_id = doc_id_remap.get(dp['document_id'])
                new_pid    = id_remap.get(dp['person_id'])
                if new_doc_id is None or new_pid is None:
                    continue
                if not (choices.joins(('documents', new_doc_id))
                        or 'people' in choices.fields('documents', dp['document_id'])):
                    continue
                tie('document_persons', or_ignore=True, document_id=new_doc_id, person_id=new_pid, role=dp.get('role'))
            conn.commit()

        except zipfile.BadZipFile:
            pass

    # ── 6. Images + Faces + Clusters ─────────────────────────────────────────
    if options.get('include_images', True) and incoming_data.get('package') is not None:
        _merge_package_photos(conn, incoming_data, zip_data, db_path, choices, id_remap,
                              img_id_remap, cl_id_remap, rollback, stats)
        _root_new_images(conn, db_path, rollback)
    elif options.get('include_images', True) and incoming_data.get('clusters'):
        imported_dir = db_path.parent / "imported" / "images"
        imported_dir.mkdir(parents=True, exist_ok=True)

        # Build set of local image mtimes for O(1) dedup.
        local_mtimes: dict[float, int] = {
            row[0]: row[1]
            for row in conn.execute("SELECT mtime, id FROM images").fetchall()
            if row[0] is not None
        }

        # Reset maps for this section (img_id_remap / cl_id_remap declared at top)
        img_id_remap = {}
        cl_id_remap  = {}

        incoming_faces    = incoming_data.get('faces', [])
        incoming_images   = incoming_data.get('images', [])
        incoming_images_by_id = {img['id']: img for img in incoming_images}

        # Where each incoming photo folder probably is on this machine, for
        # find_local_copy below. The active project's own roots count too.
        projects_dir = db_path.parent.parent
        lr_cfg = library_roots.read_config(projects_dir)
        lr_local = library_roots.local_roots_index(projects_dir, "", lr_cfg)
        lr_archive = {
            r['id']: library_roots.guess_root_location(r['stable_id'], r['last_known_path'], lr_local, lr_cfg)
            for r in incoming_data.get('library_roots', [])
            if r.get('kind') == library_roots.EXTERNAL_KIND
        }

        try:
            with _open_archive(zip_data) as zf:
                zip_names = set(zf.namelist())

                # ── 6a. Clusters ──────────────────────────────────────────────
                max_label_row = conn.execute("SELECT MAX(label) FROM clusters").fetchone()
                next_label = max(int(max_label_row[0] or -1) + 1, 0)

                for cl in incoming_data['clusters']:
                    local_pid = id_remap.get(cl['person_id'])
                    if local_pid is None:
                        continue

                    # Sample up to 15 faces to find the matching local cluster.
                    cl_faces = [f for f in incoming_faces if f['cluster_id'] == cl['id']][:15]
                    candidate_cl_ids: list[int] = []

                    for face in cl_faces:
                        inc_img = incoming_images_by_id.get(face['image_id'])
                        if not inc_img:
                            continue
                        local_img_id = local_mtimes.get(inc_img['mtime'])
                        if local_img_id is None:
                            continue
                        row = conn.execute(
                            "SELECT cluster_id FROM faces WHERE image_id = ? AND bbox_json = ?",
                            (local_img_id, face['bbox_json']),
                        ).fetchone()
                        if row and row[0] is not None:
                            candidate_cl_ids.append(row[0])

                    if candidate_cl_ids:
                        # Most common cluster among matched local faces.
                        best_cl_id = max(set(candidate_cl_ids), key=candidate_cl_ids.count)
                        old_pid_row = conn.execute(
                            "SELECT person_id FROM clusters WHERE id = ?", (best_cl_id,)
                        ).fetchone()
                        old_pid = old_pid_row[0] if old_pid_row else None
                        conn.execute(
                            "UPDATE clusters SET person_id = ? WHERE id = ?",
                            (local_pid, best_cl_id),
                        )
                        conn.commit()
                        if old_pid != local_pid:
                            rollback['relinked_clusters'].append({'id': best_cl_id, 'old_person_id': old_pid})
                    else:
                        # No matching local cluster — create a new named one.
                        cur = conn.execute(
                            "INSERT INTO clusters (label, person_id) VALUES (?, ?)",
                            (next_label, local_pid),
                        )
                        conn.commit()
                        best_cl_id = cur.lastrowid
                        next_label += 1
                        rollback['added_cluster_ids'].append(best_cl_id)

                    cl_id_remap[cl['id']] = best_cl_id
                    stats['clusters_linked'] += 1

                # ── 6b. Images ────────────────────────────────────────────────
                imported_cl_face_image_ids = {
                    f['image_id'] for f in incoming_faces
                    if f['cluster_id'] in cl_id_remap
                }

                for img in incoming_images:
                    if img['id'] not in imported_cl_face_image_ids:
                        img_id_remap[img['id']] = None
                        continue

                    # Dedup by mtime.
                    existing_id = local_mtimes.get(img['mtime'])
                    if existing_id is not None:
                        img_id_remap[img['id']] = existing_id
                        _take_given_date(conn, img, existing_id, rollback)
                        continue

                    # The same photo may already be on this machine, in one of
                    # its photo folders: reference it instead of copying it.
                    # `owns_file` tells a rollback whether the file is ours to
                    # delete — a referenced original never is.
                    found = library_roots.find_local_copy(
                        img.get('content_hash'), lr_archive.get(img.get('root_id')), img.get('rel_path'),
                        img.get('source_path'), lr_local, _sha256_file)
                    zip_path = img['path']   # e.g. "images/42_photo.jpg"
                    if found:
                        new_abs, owns_file = found, False
                        if conn.execute("SELECT 1 FROM images WHERE path = ?", (new_abs,)).fetchone():
                            img_id_remap[img['id']] = conn.execute(
                                "SELECT id FROM images WHERE path = ?", (new_abs,)).fetchone()[0]
                            _take_given_date(conn, img, img_id_remap[img['id']], rollback)
                            continue
                    else:
                        # Copy image file from ZIP.
                        if zip_path not in zip_names:
                            img_id_remap[img['id']] = None
                            continue

                        orig_fn     = _extract_orig_filename(zip_path)
                        new_name    = f"{uuid.uuid4().hex}_{orig_fn}"
                        new_abs     = str(imported_dir / new_name)
                        owns_file   = True
                        (imported_dir / new_name).write_bytes(zf.read(zip_path))
                        # Preserve original mtime so the scanner won't treat the file
                        # as changed and delete our imported faces on next scan.
                        if img['mtime']:
                            os.utime(new_abs, (img['mtime'], img['mtime']))

                    cur = conn.execute(
                        "INSERT INTO images (path, mtime, exif_date, given_date, scan_status, meta_json) "
                        "VALUES (?,?,?,?,?,?)",
                        (new_abs, img['mtime'], img.get('exif_date'), img.get('given_date'),
                         img.get('scan_status') or 'done', img.get('meta_json')),
                    )
                    conn.commit()
                    new_img_id = cur.lastrowid
                    img_id_remap[img['id']] = new_img_id
                    local_mtimes[img['mtime']] = new_img_id   # update cache
                    rollback['added_image_ids'].append({'id': new_img_id, 'path': new_abs, 'owns_file': owns_file})
                    stats['images_imported'] += 1

                # ── 6c. Faces ─────────────────────────────────────────────────
                for face in incoming_faces:
                    local_cl_id = cl_id_remap.get(face['cluster_id'])
                    if local_cl_id is None:
                        continue

                    local_img_id = img_id_remap.get(face['image_id'])
                    if local_img_id is None:
                        continue

                    # Skip if face already exists (existing image → face already in DB).
                    dup = conn.execute(
                        "SELECT id FROM faces WHERE image_id = ? AND bbox_json = ?",
                        (local_img_id, face['bbox_json']),
                    ).fetchone()
                    if dup:
                        # Ensure it's assigned to the correct cluster.
                        conn.execute(
                            "UPDATE faces SET cluster_id = ?, manually_assigned = 1 WHERE id = ? AND cluster_id != ?",
                            (local_cl_id, dup[0], local_cl_id),
                        )
                        conn.commit()
                        continue

                    # New face on a newly imported image.
                    cur = conn.execute(
                        "INSERT INTO faces "
                        "(image_id, bbox_json, embedding, det_score, cluster_id, manually_assigned) "
                        "VALUES (?,?,?,?,?,1)",
                        (local_img_id, face['bbox_json'], face.get('embedding'),
                         face.get('det_score') or 0.0, local_cl_id),
                    )
                    conn.commit()
                    rollback['added_face_ids'].append(cur.lastrowid)

        except zipfile.BadZipFile:
            pass

        _root_new_images(conn, db_path, rollback)

    # ── 7. Sources + Citations ────────────────────────────────────────────────
    if include_sources:
        for src in incoming_data.get('sources', []):
            # Identity first, then the title/author/year fallback — a source
            # whose title was corrected on either side is still the same source.
            known = choices.known('sources', src) or _find_by_stable_id(conn, 'sources', src.get('stable_id'))
            if known is None:
                dup = conn.execute(
                    "SELECT id FROM sources WHERE title IS ? AND author IS ? AND year IS ?",
                    (src.get('title'), src.get('author'), src.get('year')),
                ).fetchone()
                known = dup[0] if dup else None
            if known is not None:
                src_id_remap[src['id']] = known
                take_over('sources', src, known)
                continue
            if not choices.wanted('sources', src):
                continue
            local_doc_id = doc_id_remap.get(src['document_id']) if src.get('document_id') else None
            local_ev_id  = ev_id_remap.get(src['event_id'])    if src.get('event_id')    else None
            cur = conn.execute(
                "INSERT INTO sources "
                "(stable_id, title, source_type, author, year, publisher, location, url, description, document_id, event_id, created_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,datetime('now'))",
                (_claim_stable_id(conn, 'sources', src.get('stable_id')),
                 src.get('title'), src.get('source_type'), src.get('author'), src.get('year'),
                 src.get('publisher'), src.get('location'), src.get('url'), src.get('description'),
                 local_doc_id, local_ev_id),
            )
            conn.commit()
            new_src_id = cur.lastrowid
            made('sources', new_src_id)
            src_id_remap[src['id']] = new_src_id
            rollback['added_source_ids'].append(new_src_id)
            stats['sources_added'] += 1

        for cit in incoming_data.get('citations', []):
            local_pid    = id_remap.get(cit['person_id'])
            local_src_id = src_id_remap.get(cit['source_id'])
            if local_pid is None or local_src_id is None:
                continue
            # A marriage citation names a relation by id. The incoming ids mean
            # nothing here, so it comes across only if its marriage did — an
            # unremapped id would point at somebody else's marriage.
            local_rel_id = None
            if cit.get('relation_id') is not None:
                local_rel_id = rel_id_remap.get(cit['relation_id'])
                if local_rel_id is None:
                    continue
            dup = conn.execute(
                "SELECT id FROM citations WHERE person_id = ? AND source_id = ? AND fact IS ? "
                "AND relation_id IS ?",
                (local_pid, local_src_id, cit.get('fact'), local_rel_id),
            ).fetchone()
            if dup or not choices.joins(('persons', local_pid), ('sources', local_src_id),
                                        ('relations', local_rel_id)):
                continue
            tie('citations', source_id=local_src_id, person_id=local_pid, fact=cit.get('fact'),
                detail=cit.get('detail'), notes=cit.get('notes'), relation_id=local_rel_id)
        conn.commit()

        for nc in incoming_data.get('note_citations', []):
            local_note_id = note_id_remap.get(nc['note_id'])
            if local_note_id is None:
                continue
            # source_id is NULL for free-text citations — those have no source
            # to remap, but the label still has to come across.
            local_src_id = src_id_remap.get(nc['source_id']) if nc.get('source_id') else None
            if nc.get('source_id') and local_src_id is None:
                continue
            dup = conn.execute(
                "SELECT id FROM note_citations WHERE note_id = ? AND source_id IS ? AND marker IS ?",
                (local_note_id, local_src_id, nc.get('marker')),
            ).fetchone()
            if dup or not (choices.joins(('person_notes', local_note_id)) or choices.fields('person_notes', nc['note_id'])):
                continue
            tie('note_citations', note_id=local_note_id, source_id=local_src_id, marker=nc.get('marker'),
                detail=nc.get('detail'), custom_label=nc.get('custom_label'))
        conn.commit()

        # Body references of text documents — same shape, keyed to the document.
        for dc in incoming_data.get('document_citations', []):
            local_doc_id = doc_id_remap.get(dc['document_id'])
            if local_doc_id is None:
                continue
            local_src_id = src_id_remap.get(dc['source_id']) if dc.get('source_id') else None
            if dc.get('source_id') and local_src_id is None:
                continue
            dup = conn.execute(
                "SELECT id FROM document_citations WHERE document_id = ? AND marker IS ?",
                (local_doc_id, dc.get('marker')),
            ).fetchone()
            if dup or not (choices.joins(('documents', local_doc_id)) or choices.fields('documents', dc['document_id'])):
                continue
            tie('document_citations', document_id=local_doc_id, source_id=local_src_id, marker=dc.get('marker'),
                detail=dc.get('detail'), custom_label=dc.get('custom_label'))
        conn.commit()

        # References inside a document's description field — same shape again.
        for ddc in incoming_data.get('document_description_citations', []):
            local_doc_id = doc_id_remap.get(ddc['document_id'])
            if local_doc_id is None:
                continue
            local_src_id = src_id_remap.get(ddc['source_id']) if ddc.get('source_id') else None
            if ddc.get('source_id') and local_src_id is None:
                continue
            dup = conn.execute(
                "SELECT id FROM document_description_citations WHERE document_id = ? AND marker IS ?",
                (local_doc_id, ddc.get('marker')),
            ).fetchone()
            if dup or not (choices.joins(('documents', local_doc_id)) or choices.fields('documents', ddc['document_id'])):
                continue
            tie('document_description_citations', document_id=local_doc_id, source_id=local_src_id, marker=ddc.get('marker'),
                detail=ddc.get('detail'), custom_label=ddc.get('custom_label'))
        conn.commit()

        # References inside an event's description — the same shape once more,
        # keyed to the event rather than to a document.
        for edc in incoming_data.get('event_description_citations', []):
            local_ev_id = ev_id_remap.get(edc['event_id'])
            if local_ev_id is None:
                continue
            local_src_id = src_id_remap.get(edc['source_id']) if edc.get('source_id') else None
            if edc.get('source_id') and local_src_id is None:
                continue
            dup = conn.execute(
                "SELECT id FROM event_description_citations WHERE event_id = ? AND marker IS ?",
                (local_ev_id, edc.get('marker')),
            ).fetchone()
            if dup or not (choices.joins(('events', local_ev_id)) or choices.fields('events', edc['event_id'])):
                continue
            tie('event_description_citations', event_id=local_ev_id, source_id=local_src_id, marker=edc.get('marker'),
                detail=edc.get('detail'), custom_label=edc.get('custom_label'))
        conn.commit()

    # ── 8. Event images ───────────────────────────────────────────────────────
    if ev_id_remap and img_id_remap:
        for ei in incoming_data.get('event_images', []):
            local_ev_id  = ev_id_remap.get(ei['event_id'])
            local_img_id = img_id_remap.get(ei['image_id'])
            if local_ev_id is None or local_img_id is None:
                continue
            if choices.joins(('events', local_ev_id)) if choices.photos_are_asked \
                    else choices.joins(('events', local_ev_id), ('images', local_img_id)):
                tie('event_images', or_ignore=True, event_id=local_ev_id, image_id=local_img_id)
        conn.commit()

    # Photos attached to text documents. Only images that actually came across
    # can be linked — a merge import brings in faces of named clusters, so a
    # photo nobody is tagged in stays behind and its link is simply skipped.
    if doc_id_remap and img_id_remap:
        for di in incoming_data.get('document_images', []):
            local_doc_id = doc_id_remap.get(di['document_id'])
            local_img_id = img_id_remap.get(di['image_id'])
            if local_doc_id is None or local_img_id is None:
                continue
            if choices.joins(('documents', local_doc_id), ('images', local_img_id)):
                tie('document_images', or_ignore=True, document_id=local_doc_id, image_id=local_img_id,
                    sort_order=di.get('sort_order') or 0, caption=di.get('caption'))
        conn.commit()

    # ── 9. Auto-set thumbnail for persons without one ─────────────────────────
    for inc_cl_id, local_cl_id in cl_id_remap.items():
        cl_row = conn.execute(
            "SELECT person_id FROM clusters WHERE id = ?", (local_cl_id,)
        ).fetchone()
        if not cl_row or cl_row[0] is None:
            continue
        local_pid = cl_row[0]
        thumb_row = conn.execute(
            "SELECT thumbnail_face_id FROM persons WHERE id = ?", (local_pid,)
        ).fetchone()
        if not thumb_row or thumb_row[0] is not None:
            continue
        # Pick the highest-quality face from this cluster.
        face_row = conn.execute(
            "SELECT id FROM faces WHERE cluster_id = ? ORDER BY det_score DESC LIMIT 1",
            (local_cl_id,),
        ).fetchone()
        if face_row:
            rollback['updated_thumbnails'].append({
                'person_id': local_pid, 'old_thumbnail_face_id': None,
            })
            conn.execute(
                "UPDATE persons SET thumbnail_face_id = ? WHERE id = ?",
                (face_row[0], local_pid),
            )
    conn.commit()

    # ── 10. Links inside texts ────────────────────────────────────────────────
    # A mention names a person or a document by its id over there, which is
    # somebody else's here. Last, because every section adds to the remaps.
    for table, column, row_id in foreign_texts:
        text = conn.execute(f"SELECT {column} FROM {table} WHERE id = ?", (row_id,)).fetchone()[0]
        moved = remap_mentions(text or '', id_remap.get, doc_id_remap.get)
        if text and moved != text:
            conn.execute(f"UPDATE {table} SET {column} = ? WHERE id = ?", (moved, row_id))
    conn.commit()
    for path in foreign_files:
        text = path.read_bytes().decode('utf-8', 'replace')
        moved = remap_mentions(text, id_remap.get, doc_id_remap.get)
        if moved != text:
            path.write_bytes(moved.encode('utf-8'))

    rollback['created'] = choices.created
    rollback['remaps'] = {
        'persons': id_remap, 'relations': rel_id_remap, 'person_notes': note_id_remap, 'events': ev_id_remap,
        'documents': doc_id_remap, 'sources': src_id_remap, 'images': img_id_remap}
    conn.close()
    return stats, rollback


# ── Photos of a hub package ───────────────────────────────────────────────────

def _root_new_images(conn: sqlite3.Connection, db_path: Path, rollback: dict) -> None:
    """The merged photos join this project's library roots now rather than at the
    next activation (library_roots.assign_unrooted)."""
    def roots() -> set[int]:
        return {r[0] for r in conn.execute("SELECT id FROM library_roots")}

    before = roots()
    library_roots.assign_unrooted(
        conn, db_path.parent.name, db_path.parent,
        library_roots.roots_config(library_roots.read_config(db_path.parent.parent), db_path.parent.name))
    conn.commit()
    rollback['added_root_ids'] = sorted(roots() - before)


def _overlap(a: list[float], b: list[float]) -> float:
    both = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    either = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - both
    return both / either if either > 0 else 0


def _take_given_date(conn: sqlite3.Connection, img: dict, image_id: int, rollback: dict) -> None:
    """A photo that is here already gets the date somebody wrote on it there, if it is the same file
    and nobody has written one here."""
    if not img.get('given_date') or not img.get('content_hash'):
        return
    before = conn.execute("SELECT given_date FROM images WHERE id = ? AND given_date IS NULL AND content_hash = ?",
                          (image_id, img['content_hash'])).fetchone()
    if before:
        rollback['updated_rows'].append({'table': 'images', 'id': image_id, 'before': {'given_date': None}})
        conn.execute("UPDATE images SET given_date = ? WHERE id = ?", (img['given_date'], image_id))


def _merge_package_photos(
    conn: sqlite3.Connection, incoming: dict, archive: bytes | Path, db_path: Path, choices: _Choices,
    id_remap: dict, img_id_remap: dict, cl_id_remap: dict, rollback: dict, stats: dict,
) -> None:
    """Web images, with names on faces and no embeddings.

    A photo whose original is on this machine is referenced, never copied: in this
    project already, or in another one. Only otherwise is the web image saved. The
    boxes are in the coordinates of the web image, so they are scaled to the file that
    is used. A face somebody here has named or dismissed stays as it is, unless the name
    was put right over there since the last pull (`_Choices.corrects`).
    """
    images = {i['id']: i for i in incoming['images']}
    faces_on: dict[int, list[dict]] = {}
    for face in incoming['faces']:
        faces_on.setdefault(face['image_id'], []).append(face)
    person_of = {c['id']: id_remap.get(c['person_id']) for c in incoming['clusters']}
    elsewhere = _build_local_image_index(db_path.parent.parent, db_path.parent.name)
    folder = db_path.parent / "imported" / "images"
    clusters: dict[int, int] = {}

    def cluster_for(person_id: int) -> int:
        if person_id not in clusters:
            row = conn.execute(
                "SELECT id FROM clusters WHERE person_id = ? AND label != -1 AND is_private = 0 ORDER BY id",
                (person_id,)).fetchone()
            if row is None:
                label = max((conn.execute("SELECT MAX(label) FROM clusters").fetchone()[0] or 0) + 1, 0)
                row = [conn.execute("INSERT INTO clusters (label, person_id) VALUES (?, ?)",
                                    (label, person_id)).lastrowid]
                rollback['added_cluster_ids'].append(row[0])
                stats['clusters_linked'] += 1
            clusters[person_id] = row[0]
        return clusters[person_id]

    with _open_archive(archive) as zf:
        for img in images.values():
            original = img.get('original_hash')
            known = choices.known('images', img) or _find_by_stable_id(conn, 'images', img.get('stable_id'))
            if known is None:
                row = conn.execute("SELECT id FROM images WHERE content_hash IS NOT NULL AND content_hash IN (?, ?) "
                                   "ORDER BY id", (original, img.get('content_hash'))).fetchone()
                known = row and row[0]
            if known is None and not choices.wanted('images', img):
                img_id_remap[img['id']] = None
                continue
            name_them = known is None or not choices.on or 'people' in choices.fields('images', img['id'])
            if known is None:
                path = elsewhere.get(f"hash:{original}")
                owns_file = not (path and _sha256_file(Path(path)) == original)
                if owns_file:
                    folder.mkdir(parents=True, exist_ok=True)
                    path = str(folder / f"{uuid.uuid4().hex}_{img['stable_id']}.jpg")
                    Path(path).write_bytes(zf.read(img['path']))
                cur = conn.execute(
                    "INSERT OR IGNORE INTO images (stable_id, path, mtime, exif_date, given_date, scan_status, content_hash) "
                    "VALUES (?,?,?,?,?,'pending',?)",
                    (_claim_stable_id(conn, 'images', img.get('stable_id')), path, os.stat(path).st_mtime,
                     img.get('exif_date'), img.get('given_date'), img.get('content_hash') if owns_file else original))
                if cur.rowcount == 1:
                    known = cur.lastrowid
                    choices.made('images', known)
                    rollback['added_image_ids'].append({'id': known, 'path': path, 'owns_file': owns_file})
                    stats['images_imported'] += 1
                else:       # this project has that very file, and no hash for it yet
                    known = conn.execute("SELECT id FROM images WHERE path = ?", (path,)).fetchone()[0]
            img_id_remap[img['id']] = known
            named = [(f, person_of[f['cluster_id']]) for f in faces_on.get(img['id'], ())
                     if person_of.get(f['cluster_id']) is not None]
            if named and name_them:
                _name_faces(conn, img, known, named, cluster_for, cl_id_remap, rollback, choices)
            conn.commit()


def _name_faces(
    conn: sqlite3.Connection, img: dict, image_id: int, named: list[tuple[dict, int]], cluster_for,
    cl_id_remap: dict, rollback: dict, choices: _Choices,
) -> None:
    pixels = load_image_bgr(Path(conn.execute("SELECT path FROM images WHERE id = ?", (image_id,)).fetchone()[0]))
    if pixels is None or not img.get('width') or not img.get('height'):
        return      # not there now: without its size the boxes cannot be placed
    across, down = pixels.shape[1] / img['width'], pixels.shape[0] / img['height']
    here = [dict(r) for r in conn.execute(
        "SELECT f.id, f.bbox_json, f.dismissed, f.cluster_id, f.manually_assigned, c.person_id, c.is_private FROM faces f "
        "LEFT JOIN clusters c ON c.id = f.cluster_id WHERE f.image_id = ?", (image_id,))]
    for face, person_id in named:
        x1, y1, x2, y2 = json.loads(face['bbox_json'])
        box = [round(x1 * across, 1), round(y1 * down, 1), round(x2 * across, 1), round(y2 * down, 1)]
        found = max(here, key=lambda f: _overlap(json.loads(f['bbox_json']), box), default=None)
        if found is not None and _overlap(json.loads(found['bbox_json']), box) >= 0.5:
            if found['dismissed'] or found['person_id'] is not None and (
                    found['is_private'] or not choices.corrects(img['id'], found['person_id'], person_id)):
                continue
            cluster = cluster_for(person_id)
            rollback['updated_rows'].append({'table': 'faces', 'id': found['id'], 'before': {
                'cluster_id': found['cluster_id'], 'manually_assigned': found['manually_assigned']}})
            conn.execute("UPDATE faces SET cluster_id = ?, manually_assigned = 1 WHERE id = ?", (cluster, found['id']))
            found['person_id'] = person_id
        else:
            cluster = cluster_for(person_id)
            # An empty embedding: the clustering leaves such a face alone.
            cur = conn.execute(
                "INSERT INTO faces (image_id, bbox_json, embedding, det_score, cluster_id, manually_assigned, dismissed) "
                "VALUES (?,?,?,?,?,1,0)", (image_id, json.dumps(box), b"", face.get('det_score') or 0.0, cluster))
            rollback['added_face_ids'].append(cur.lastrowid)
        cl_id_remap[face['cluster_id']] = cluster
