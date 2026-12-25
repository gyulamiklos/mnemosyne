"""The photos and the events as the page shows them: all of them in a line, and each by itself.

As in home.py and people.py the answers come from the tree the caller sees and hold what the page
draws and no more. The line of photos is only their sizes and days, so that the page knows at once
how long it is and where a year begins; the pictures are fetched as somebody comes to them.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.database import Cluster, Document, DocumentImage, Event, EventImage, EventPerson, Face, Image, Person

from . import drafts, home

SHOWN_OF_EVENT = 3      # photos of an event on the timeline


def _day(photo: Image) -> str | None:
    return photo.exif_date.date().isoformat() if photo.exif_date else None


def dated(db: Session, photos: list[Image]) -> list[dict]:
    days = {p.id: _day(p) for p in photos}
    return [{**p, "date": days[p["id"]]} for p in home.told_photos(db, photos, len(photos))]


def photos(tree: drafts.Access) -> dict:
    """The newest first, those without a day last."""
    with tree.reading() as db:
        rows = db.scalars(select(Image).order_by(Image.exif_date.is_(None), Image.exif_date.desc(), Image.id.desc())).all()
        return {"tree": tree.tree_id, "photos": dated(db, rows)}


def files(db: Session) -> list[tuple[int, str | None, str]]:
    """Of every photo its number, the hash of the original and the stored file."""
    return [tuple(row) for row in db.execute(select(Image.id, Image.content_hash, Image.path).order_by(Image.id))]


def by_number(db: Session, numbers: set[int]) -> list[dict]:
    return dated(db, db.scalars(select(Image).where(Image.id.in_(numbers))).all())


def photo(tree: drafts.Access, number: int) -> dict | None:
    """Who is on it and where, when it was, and what somebody has told about it."""
    if number.bit_length() > 63:        # larger than SQLite knows
        return None
    with tree.reading() as db:
        image = db.get(Image, number)
        if image is None or not (told := dated(db, [image])):
            return None
        found = db.execute(select(Face, Person).outerjoin(Cluster, Cluster.id == Face.cluster_id).outerjoin(Person, Person.id == Cluster.person_id)
                           .where(Face.image_id == number, ~Face.dismissed).order_by(Face.id)).all()
        people = {p["id"]: p for p in home.told_people(db, list(dict.fromkeys(p for _, p in found if p)))}
        faces = [{"id": f.id, "box": home.box_of(f), "person": people[p.id] if p else None} for f, p in found]
        events = db.scalars(select(Event).where(Event.id.in_(select(EventImage.event_id).where(EventImage.image_id == number)))).all()
        texts = db.scalars(select(Document).where(Document.is_text, Document.id.in_(
            select(DocumentImage.document_id).where(DocumentImage.image_id == number))).order_by(Document.id)).all()
        return {"tree": tree.tree_id, "photo": told[0],
                "faces": sorted(faces, key=lambda f: (f["box"][0] + f["box"][2], f["id"])),       # from left to right, as one names them
                "events": sorted((home.told_event(e) for e in events), key=_by_day),
                "texts": [{"id": d.id, "title": home.plain(d.title) or d.filename} for d in texts]}


def _by_day(event: dict) -> tuple:
    return event["date"] or "9999", event["id"]


def events(tree: drafts.Access) -> dict:
    """The newest first, those without a day last, each with its first photos."""
    with tree.reading() as db:
        rows = db.scalars(select(Event)).all()
        pictures = home.photos_of_events(db, [e.id for e in rows])
        told = [{**home.told_event(e), "photos": home.told_photos(db, pictures[e.id], SHOWN_OF_EVENT)} for e in rows]
        dated, undated = [e for e in told if e["date"]], [e for e in told if not e["date"]]
        return {"tree": tree.tree_id, "events": sorted(dated, key=_by_day, reverse=True) + sorted(undated, key=lambda e: e["id"])}


def events_by_stable_id(db: Session, ids: set[str]) -> dict[str, dict]:
    return {e.stable_id: home.told_event(e) for e in db.scalars(select(Event).where(Event.stable_id.in_(ids)))}


def event(tree: drafts.Access, number: int) -> dict | None:
    if number.bit_length() > 63:
        return None
    with tree.reading() as db:
        row = db.get(Event, number)
        if row is None:
            return None
        there = db.scalars(select(Person).join(EventPerson, EventPerson.person_id == Person.id)
                           .where(EventPerson.event_id == number).order_by(EventPerson.role != "primary", EventPerson.id)).all()
        return {"tree": tree.tree_id, "event": {**home.told_event(row), "description": row.description},
                "photos": dated(db, home.photos_of_events(db, [number])[number]),
                "people": home.told_people(db, list(dict.fromkeys(there)))}
