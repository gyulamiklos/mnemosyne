"""Hides private people, and all that hangs on them, from the assistant's queries.

The tools reach `persons` from some twenty places. A check at each is a check
the next tool forgets, so the filter sits on the session instead: inside
`private_view` every ORM query is answered as if the held-back rows were not
there, and a person who holds the tree together is loaded as a blank "?".

What is held back is decided by `privacy.held_back`, the same function the
exports use. Records that are private themselves are still filtered by the
tools' own `_priv_ok`, which lets `get_document` say that one exists.
"""

from contextlib import contextmanager
from typing import Any

from sqlalchemy import event, or_
from sqlalchemy.orm import Session, with_loader_criteria
from sqlalchemy.orm.attributes import set_committed_value

from .. import database as d
from ..privacy import HeldBack, held_back, neutralise_mentions, placeholder_ids

_KEPT = {"id", "stable_id", "is_private", "is_placeholder"}


class PrivateView:
    """What is hidden during one `private_view`, and the text filter to match."""

    def __init__(self, held: HeldBack, placeholders: set[int], relations: set[int]):
        self.held = held
        self.placeholders = placeholders
        self.gone = held.persons - placeholders
        self.relations = relations      # those of a removed person

    def scrub(self, value: Any) -> Any:
        """Take held-back names out of the mentions in a tool result."""
        if isinstance(value, str):
            return neutralise_mentions(
                value, lambda i: i in self.held.persons, lambda i: i in self.held.documents,
                lambda i: i in self.held.images)
        if isinstance(value, dict):
            return {k: self.scrub(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self.scrub(v) for v in value]
        return value


def _criteria(v: PrivateView, private_documents: set[int]) -> list:
    people = v.held.persons

    def hide(model, column, ids):
        # NULL never compares, so an unlinked row needs its own clause.
        return with_loader_criteria(model, or_(column.is_(None), column.notin_(ids)), include_aliases=True)

    return [
        hide(d.Person, d.Person.id, v.gone),
        hide(d.Relation, d.Relation.id, v.held.relations | v.relations),
        hide(d.PersonNote, d.PersonNote.id, v.held.notes),
        hide(d.Citation, d.Citation.id, v.held.citations),
        hide(d.PersonSubcluster, d.PersonSubcluster.person_id, people),
        hide(d.PersonPosition, d.PersonPosition.person_id, people),
        hide(d.Cluster, d.Cluster.id, v.held.clusters),
        hide(d.EventPerson, d.EventPerson.person_id, people),
        hide(d.DocumentPerson, d.DocumentPerson.person_id, people),
        hide(d.Document, d.Document.id, v.held.documents - private_documents),
        # A document that is private itself is hidden by the tools; what hangs on it goes here too.
        hide(d.DocumentNote, d.DocumentNote.document_id, v.held.documents),
        hide(d.DocumentFile, d.DocumentFile.document_id, v.held.documents),
        hide(d.Event, d.Event.id, v.held.events),
        hide(d.Image, d.Image.id, v.held.images),
        hide(d.Source, d.Source.id, v.held.sources),
    ]


@contextmanager
def private_view(db: Session, allow_private: bool = False):
    """Yield a `PrivateView` while it is in force, or None when nothing is hidden."""
    if allow_private or db.info.get("private_view"):
        yield db.info.get("private_view")
        return

    conn = db.connection()
    held = held_back(lambda sql: conn.exec_driver_sql(sql).fetchall())
    if held == HeldBack():
        yield None
        return
    rels = conn.exec_driver_sql("SELECT id, person_a_id, person_b_id FROM relations").fetchall()
    everyone = {r[0] for r in conn.exec_driver_sql("SELECT id FROM persons")}
    placeholders = placeholder_ids(
        held.persons, everyone - held.persons,
        [(r[1], r[2]) for r in rels if r[0] not in held.relations])
    gone = held.persons - placeholders
    view = PrivateView(held, placeholders, {r[0] for r in rels if r[1] in gone or r[2] in gone})
    private_documents = {r[0] for r in conn.exec_driver_sql(
        "SELECT id FROM documents WHERE is_private = 1")}
    options = _criteria(view, private_documents)

    def is_hidden(obj: Any) -> bool:
        if isinstance(obj, d.Person):
            return obj.id in held.persons
        if isinstance(obj, d.Relation):
            return obj.person_a_id in held.persons or obj.person_b_id in held.persons
        return isinstance(obj, d.Document) and obj.person_id in held.persons

    def on_execute(state):
        if state.is_select:
            state.statement = state.statement.options(*options)

    def on_load(_session, obj):
        # `set_committed_value` leaves no trace of a change, so nothing here can
        # ever be flushed back into the project.
        if not is_hidden(obj):
            return
        if isinstance(obj, d.Person):
            for col in d.Person.__table__.columns.keys():
                if col not in _KEPT:
                    set_committed_value(obj, col, None)
        elif isinstance(obj, d.Relation):
            for col in ("marriage_year", "marriage_place", "divorce_year", "divorce_place"):
                set_committed_value(obj, col, None)
        else:
            set_committed_value(obj, "person_id", None)

    def forget():
        # Loaded before the view, or blanked by it: either way the wrong version
        # for whoever asks next.
        for obj in list(db.identity_map.values()):
            if not isinstance(obj, d.Base) or obj in db.dirty:
                continue
            if isinstance(obj, (d.Person, d.Relation, d.Document, d.Event, d.Image, d.Source,
                                d.PersonNote, d.Citation, d.Cluster, d.EventPerson,
                                d.DocumentPerson, d.DocumentNote, d.DocumentFile, d.PersonSubcluster,
                                d.PersonPosition)):
                db.expunge(obj)

    forget()
    event.listen(db, "do_orm_execute", on_execute)
    event.listen(db, "loaded_as_persistent", on_load)
    db.info["private_view"] = view
    try:
        yield view
    finally:
        db.info.pop("private_view", None)
        event.remove(db, "do_orm_execute", on_execute)
        event.remove(db, "loaded_as_persistent", on_load)
        forget()
