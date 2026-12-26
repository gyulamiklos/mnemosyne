"""What "private" means, in one place.

Three consumers need the same answer: the exports (which delete), the share
preview (which counts) and the assistant (which hides). When each worked it out
for itself, a table learned by one was forgotten by another. So the set of
held-back rows is computed here, over plain SQL rows, and nothing here writes.

The module is free of FastAPI and SQLAlchemy, like `share_filter.py`.
"""

import re
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable

Rows = Callable[[str], Iterable[Any]]

# Fixed forever: it is what makes a placeholder keep its id between exports, and
# what lets the owner of the original recognise it.
PLACEHOLDER_NAMESPACE = uuid.UUID("6d1c9b1e-5f0a-4f0e-9a51-0f6f3b7c2d84")


class PrivacyError(RuntimeError):
    """The filtered copy still holds something private. The export must not ship."""


def placeholder_stable_id(stable_id: str) -> str:
    """The id a placeholder travels under. The same at every export, and it says
    nothing to anyone who does not already hold the original id."""
    return str(uuid.uuid5(PLACEHOLDER_NAMESPACE, stable_id))


def placeholder_ids(
    private: Iterable[int], travelling: Iterable[int], relations: Iterable[tuple[int, int]],
) -> set[int]:
    """Which private people stay on as "?" because the tree hangs on them.

    `relations` are the (person, person) pairs that may travel; the caller
    leaves out the ones that are private themselves.

    Someone with fewer than two neighbours connects nobody, and dropping them
    can leave the next one in that position, hence the loop. The second step
    catches what counting neighbours cannot: a wholly private family is a ring
    in which everybody has two neighbours, but it joins no travelling people.
    """
    travelling = set(travelling)
    left = set(private) - travelling
    near: dict[int, set[int]] = {}
    for a, b in relations:
        if a != b:
            near.setdefault(a, set()).add(b)
            near.setdefault(b, set()).add(a)

    while True:
        present = travelling | left
        loose = {p for p in left if len(near.get(p, set()) & present) < 2}
        if not loose:
            break
        left -= loose

    kept: set[int] = set()
    todo = set(left)
    while todo:
        group, frontier, touches = set(), [todo.pop()], set()
        while frontier:
            cur = frontier.pop()
            group.add(cur)
            touches |= near.get(cur, set()) & travelling
            step = near.get(cur, set()) & todo
            todo -= step
            frontier.extend(step)
        if len(touches) >= 2:
            kept |= group
    return kept


# ── mentions ──────────────────────────────────────────────────────────────────

# `@[Name](#pid-12)`, the same without the `@`, `[Title](#doc-7)` and
# `[Caption](#img-40)`. A label may hold one level of brackets of its own.
_LINK_RE = re.compile(
    r"@?\[(?:[^\[\]]|\[[^\[\]]*\])*\]\(#(pid|people|doc|img)-([\d,]+)\)")
# What the pattern above could not read. It may swallow too much of the line,
# which is the right way round for a name that must not get out.
_LOOSE_LINK_RE = re.compile(r"@?\[[^\n]*?\]\(#(pid|people|doc|img)-([\d,]+)\)")
_TARGET_RE = re.compile(r"\]\(#(pid|people|doc|img)-([\d,]+)\)")

HIDDEN_LABEL = "?"     # what a private person is called in the tree as well


Absent = Callable[[int], bool]


def _is_there(_number: int) -> bool:
    return False


def _target_gone(m: re.Match, absent_person: Absent, absent_document: Absent, absent_image: Absent) -> bool:
    test = {"doc": absent_document, "img": absent_image}.get(m.group(1), absent_person)
    return any(test(int(i)) for i in m.group(2).split(",") if i)


def neutralise_mentions(text: str, absent_person: Absent, absent_document: Absent,
                        absent_image: Absent = _is_there) -> str:
    """Replace links to absent people, documents and photos, label included, with `?`."""
    def gone(m: re.Match) -> bool:
        return _target_gone(m, absent_person, absent_document, absent_image)

    def sub(m: re.Match) -> str:
        return HIDDEN_LABEL if gone(m) else m.group(0)

    text = _LINK_RE.sub(sub, text)
    if any(gone(m) for m in _TARGET_RE.finditer(text)):
        text = _LOOSE_LINK_RE.sub(sub, text)
    return text


_LABELLED_LINK_RE = re.compile(
    r"(@?)\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\(#(pid|people|doc)-([\d,]+)\)")


def remap_mentions(
    text: str, person: Callable[[int], Any], document: Callable[[int], Any],
) -> str:
    """Point internal links at other ids. A target that maps to None loses its link and
    keeps its label, so that it cannot point at whoever has that number here."""
    def sub(m: re.Match) -> str:
        new_id = document if m.group(3) == "doc" else person
        ids = [str(n) for i in m.group(4).split(",") if i and (n := new_id(int(i))) is not None]
        return f"{m.group(1)}[{m.group(2)}](#{m.group(3)}-{','.join(ids)})" if ids else m.group(2)

    return _LABELLED_LINK_RE.sub(sub, text)


def mentions_absent(text: str, absent_person: Absent, absent_document: Absent,
                    absent_image: Absent = _is_there) -> bool:
    return any(_target_gone(m, absent_person, absent_document, absent_image) for m in _TARGET_RE.finditer(text))


# ── what is held back ─────────────────────────────────────────────────────────

@dataclass
class HeldBack:
    """Row ids that may not leave, whatever is selected."""
    persons: set[int] = field(default_factory=set)      # private, or a placeholder already
    relations: set[int] = field(default_factory=set)    # private themselves
    notes: set[int] = field(default_factory=set)
    documents: set[int] = field(default_factory=set)
    events: set[int] = field(default_factory=set)
    images: set[int] = field(default_factory=set)
    clusters: set[int] = field(default_factory=set)     # private, or of a held-back person
    sources: set[int] = field(default_factory=set)
    citations: set[int] = field(default_factory=set)    # of facts and marriages
    # cluster id → held-back person, for a selection that is made by cluster
    person_clusters: dict[int, int] = field(default_factory=dict)


# Every table that points at a source, and how to tell that the row pointing
# there is itself held back.
_SOURCE_REFS = (
    ("citations", "SELECT source_id, person_id, relation_id, id FROM citations"),
    ("note_citations", "SELECT source_id, note_id FROM note_citations"),
    ("document_citations", "SELECT source_id, document_id FROM document_citations"),
    ("document_description_citations",
     "SELECT source_id, document_id FROM document_description_citations"),
    ("document_note_citations",
     "SELECT c.source_id, n.document_id FROM document_note_citations c "
     "JOIN document_notes n ON n.id = c.note_id"),
    ("event_description_citations",
     "SELECT source_id, event_id FROM event_description_citations"),
)


def held_back(rows: Rows) -> HeldBack:
    """Work out every held-back row. `rows` runs a SELECT and returns tuples.

    An older schema may lack a table or a column. That is asked of the schema;
    a query that fails for any other reason fails the caller.
    """
    tables = {r[0] for r in rows("SELECT name FROM sqlite_master WHERE type='table'")}
    columns: dict[str, set[str]] = {
        t: {r[1] for r in rows(f'PRAGMA table_info("{t}")')} for t in tables
    }

    def ids(sql: str) -> set[int]:
        return {r[0] for r in rows(sql)}

    def marked(table: str) -> set[int]:
        if "is_private" not in columns.get(table, set()):
            return set()
        return ids(f"SELECT id FROM {table} WHERE is_private = 1")

    h = HeldBack(
        persons=marked("persons"), relations=marked("relations"), notes=marked("person_notes"),
        documents=marked("documents"), events=marked("events"), images=marked("images"),
    )
    if "is_placeholder" in columns.get("persons", set()):
        h.persons |= ids("SELECT id FROM persons WHERE is_placeholder = 1")
    p = h.persons

    # Relations a held-back person is part of: their marriage citations go too.
    touching = set(h.relations)
    if p:
        touching |= {r[0] for r in rows("SELECT id, person_a_id, person_b_id FROM relations")
                     if r[1] in p or r[2] in p}
        h.notes |= {r[0] for r in rows("SELECT id, person_id FROM person_notes") if r[1] in p}

        # A document or an event shared with somebody else is theirs as well.
        about: dict[int, set[int]] = {}
        for doc, owner in rows("SELECT id, person_id FROM documents WHERE person_id IS NOT NULL"):
            about.setdefault(doc, set()).add(owner)
        for doc, pid in rows("SELECT document_id, person_id FROM document_persons"):
            about.setdefault(doc, set()).add(pid)
        h.documents |= {doc for doc, who in about.items() if who <= p}

        present: dict[int, set[int]] = {}
        for ev, pid in rows("SELECT event_id, person_id FROM event_persons"):
            present.setdefault(ev, set()).add(pid)
        h.events |= {ev for ev, who in present.items() if who <= p}

    private_clusters = marked("clusters")
    named = {cid: pid for cid, pid in rows(
        "SELECT id, person_id FROM clusters WHERE person_id IS NOT NULL AND label != -1")}
    h.person_clusters = {cid: pid for cid, pid in named.items() if pid in p}
    h.clusters = {r[0] for r in rows("SELECT id FROM clusters WHERE label != -1")
                  if r[0] in private_clusters or r[0] in h.person_clusters}

    # Photos on which a held-back person is the only one named.
    if h.person_clusters:
        shown: dict[int, set[int]] = {}
        for image, cluster in rows("SELECT image_id, cluster_id FROM faces WHERE cluster_id IS NOT NULL"):
            shown.setdefault(image, set()).add(cluster)
        others = {c for c, pid in named.items() if pid not in p and c not in private_clusters}
        h.images |= {i for i, cl in shown.items() if cl & set(h.person_clusters) and not cl & others}

    # A held-back photo's duplicates are the same picture under another row.
    if h.images:
        dup = "duplicate_of" if "duplicate_of" in columns["images"] else "NULL"
        sha = "content_hash" if "content_hash" in columns["images"] else "NULL"
        copies = [tuple(r) for r in rows(f"SELECT id, {dup}, {sha} FROM images")]
        while True:
            hashes = {c for i, _d, c in copies if c and i in h.images}
            more = {i for i, d, c in copies
                    if i not in h.images and (d in h.images or c in hashes)}
            if not more:
                break
            h.images |= more

    # A source goes when it was made from a held-back document or event, since
    # its title usually repeats theirs, or when only held-back rows cite it.
    linked = columns.get("sources", set())
    if "document_id" in linked:
        h.sources |= {r[0] for r in rows("SELECT id, document_id FROM sources") if r[1] in h.documents}
    if "event_id" in linked:
        h.sources |= {r[0] for r in rows("SELECT id, event_id FROM sources") if r[1] in h.events}
    cited_privately: set[int] = set()
    cited_openly: set[int] = set()
    cites: dict[int, int] = {}
    for table, sql in _SOURCE_REFS:
        if table not in tables:
            continue
        if table == "citations" and "relation_id" not in columns[table]:
            sql = "SELECT source_id, person_id, NULL, id FROM citations"
        for r in rows(sql):
            if r[0] is None:
                continue
            if table == "citations":
                hidden = r[1] in p or r[2] in touching
                cites[r[3]] = r[0]
                if hidden:
                    h.citations.add(r[3])
            elif table == "note_citations":
                hidden = r[1] in h.notes
            elif table == "event_description_citations":
                hidden = r[1] in h.events
            else:
                hidden = r[1] in h.documents
            (cited_privately if hidden else cited_openly).add(r[0])
    h.sources |= cited_privately - cited_openly
    h.citations |= {c for c, source in cites.items() if source in h.sources}
    return h
