"""The tree as the page draws it, and one person of it with everything that is told about them.

As in home.py the answers come from the tree the caller sees, hold what the page draws and no
more, and leave out what is empty. A placeholder is there with its relations and nothing else.
"""

import json

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from backend import photo_date, positions
from backend.database import (Cluster, Document, DocumentFile, DocumentPerson, Event, EventPerson, Face, Image, Person,
                              PersonNote, Relation)

from . import drafts, home, live

SHOWN = ("sex", "birth_year", "birth_date", "birth_place", "death_year", "death_date")
LIFE = ("sex", "birth_year", "birth_date", "birth_place", "christening_year", "christening_date", "christening_place",
        "death_year", "death_date", "death_place", "burial_year", "burial_date", "burial_place",
        "occupation", "religion", "nationality", "education", "cause_of_death")


def _said(row, fields: tuple[str, ...]) -> dict:
    return {f: value for f in fields if (value := getattr(row, f)) not in (None, "")}


def whole(tree: drafts.Access, me: str | None) -> dict:
    """Everybody and how they belong together. `me` is who is signed in, as a stable id."""
    with tree.reading() as db:
        people = db.scalars(select(Person).order_by(Person.id)).all()
        faces = home.faces_of(db, people)
        shapes = {i: _shape(box) for i, box in db.execute(select(Face.id, Face.bbox_json).where(Face.id.in_(faces.values())))}
        relations = db.scalars(select(Relation).where(Relation.type.in_(("parent", "spouse"))).order_by(Relation.id)).all()
        mine = live.person_number(db, me) if me else None
        return {
            "tree": tree.tree_id, "me": mine, "start": mine or _start(tree, db, people, relations),
            "people": [{"id": p.id, "is_placeholder": True} if p.is_placeholder else
                       {"id": p.id, **_said(p, (*home.NAME_PARTS, *SHOWN)), **({"face": faces[p.id], "face_shape": shapes[faces[p.id]]} if p.id in faces else {})}
                       for p in people],
            "relations": [{"type": r.type, "a": r.person_a_id, "b": r.person_b_id, **_said(r, ("marriage_year",))} for r in relations],
        }


def _shape(box: str) -> float:
    """Width by height. The thumbnail of a face is always a square, whatever shape the face had."""
    left, top, right, bottom = json.loads(box)
    return round(max(0.4, min(2.5, (right - left) / max(bottom - top, 1))), 2)


def _start(tree: drafts.Access, db: Session, people: list[Person], relations: list[Relation]) -> int | None:
    """Whom the sender of the tree had pinned, else whoever has the most close relatives."""
    pinned = live.current(tree.conn)["start"]
    if pinned and (number := live.person_number(db, pinned)):
        return number
    near: dict[int, int] = {}
    for r in relations:
        for one in (r.person_a_id, r.person_b_id):
            near[one] = near.get(one, 0) + 1
    return max((p.id for p in people if not p.is_placeholder), key=lambda i: (near.get(i, 0), -i), default=None)


def one(tree: drafts.Access, number: int) -> dict | None:
    if number.bit_length() > 63:        # larger than SQLite knows
        return None
    with tree.reading() as db:
        person = db.get(Person, number)
        if person is None:
            return None
        family = _family(db, number)
        if person.is_placeholder:
            return {"tree": tree.tree_id, "person": {"id": number, "is_placeholder": True}, "family": family}
        photos = db.scalars(select(Image).where(Image.id.in_(
            select(Face.image_id).join(Cluster, Cluster.id == Face.cluster_id).where(Cluster.person_id == number, ~Face.dismissed)))
            .order_by(Image.date.is_(None), Image.date, Image.id)).all()
        taken = {i.id: photo_date.day(i) for i in photos}
        notes = db.scalars(select(PersonNote).where(PersonNote.person_id == number).order_by(PersonNote.sort_order, PersonNote.id))
        events = db.scalars(select(Event).where(Event.id.in_(select(EventPerson.event_id).where(EventPerson.person_id == number)))).all()
        return {
            "tree": tree.tree_id,
            "person": {"id": number, **_said(person, (*home.NAME_PARTS, *LIFE)), **_positions(person), **_portrait(db, person)},
            "family": family,
            "photos": [{**p, "date": taken[p["id"]]} for p in home.told_photos(db, photos, len(photos))],
            "stories": [{"id": n.id, "title": home.plain(n.title), "content": n.content} for n in notes],
            "events": sorted((home.told_event(e) for e in events), key=lambda e: (e["date"] or "9999", e["id"])),
            "documents": _documents(db, number),
        }


def _positions(person: Person) -> dict[str, list[dict]]:
    """The lists of occupations and schools, where one text does not say it all."""
    return {name: value for kind, name in positions.LISTS.items() if isinstance(value := positions.of(person, kind), list)}


def _family(db: Session, number: int) -> dict[str, list[dict]]:
    """Each as in every list, with years and relatives of their own; a spouse with the marriage."""
    marriages: dict[int, dict] = {}
    parents, children = [], []
    for r in db.scalars(select(Relation).where(or_(Relation.person_a_id == number, Relation.person_b_id == number)).order_by(Relation.id)):
        other = r.person_b_id if r.person_a_id == number else r.person_a_id
        if r.type == "spouse":
            marriages.setdefault(other, _said(r, ("marriage_year", "marriage_place", "divorce_year")))
        elif r.type == "parent":
            (children if r.person_a_id == number else parents).append(other)
    siblings = db.scalars(select(Relation.person_b_id).where(
        Relation.type == "parent", Relation.person_a_id.in_(parents), Relation.person_b_id != number)).all()
    ids = {*marriages, *parents, *children, *siblings}
    rows = db.scalars(select(Person).where(Person.id.in_(ids))).all()
    told = {p["id"]: p for p in home.told_people(db, rows)}
    sex = {p.id: p.sex for p in rows}

    def by_birth(some) -> list[dict]:
        return sorted((told[i] for i in dict.fromkeys(some)), key=lambda p: (p["birth_date"] or str(p["birth_year"] or "9999"), p["id"]))
    return {
        "parents": sorted((told[i] for i in dict.fromkeys(parents)), key=lambda p: (sex[p["id"]] == "F", p["id"])),
        "spouses": sorted(({**told[i], **how} for i, how in marriages.items()), key=lambda p: (p.get("marriage_year") or 9999, p["id"])),
        "children": by_birth(children), "siblings": by_birth(siblings),
    }


def _portrait(db: Session, person: Person) -> dict:
    """The photo with the person's face and where on it the face is, so that the page can show
    more of it, and sharper, than the small square of the lists. That square is what is left for
    somebody who does not see photos."""
    face = db.get(Face, home.faces_of(db, [person]).get(person.id, 0))
    if face and face.image is None:
        return {"portrait": None, "face": face.id}
    sizes = home.told_photos(db, [face.image], 1) if face else []
    return {"portrait": {**sizes[0], "box": home.box_of(face)} if sizes else None}


def _documents(db: Session, number: int) -> list[dict]:
    rows = db.scalars(select(Document).where(or_(
        Document.person_id == number, Document.id.in_(select(DocumentPerson.document_id).where(DocumentPerson.person_id == number))))).all()
    pages: dict[int, list[int]] = {}
    for page in db.scalars(select(DocumentFile).where(DocumentFile.document_id.in_([d.id for d in rows]))
                           .order_by(DocumentFile.sort_order, DocumentFile.id)):
        if page.stored_name != live.NO_FILE:
            pages.setdefault(page.document_id, []).append(page.id)
    told = [{"id": d.id, "title": home.plain(d.title) or d.filename, "date": d.date or (d.year and str(d.year)),
             "description": d.description, "type": "text" if d.is_text else (d.mime_type or "").partition("/")[0],
             "has_file": d.stored_name != live.NO_FILE, "pages": pages.get(d.id, [])} for d in rows]
    return sorted(told, key=lambda d: (d["date"] or "9999", d["id"]))
