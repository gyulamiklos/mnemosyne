"""What the first page of the hub shows, and its search.

Both answer from the tree the caller sees (`Access.reading`), so the numbers in them open the
right pages. Only the news come from live, since a draft does not have what went live after it was
made: their pictures name live as their `project`, and who or what they are about has a number
only if the caller's tree has it too.

An answer holds what the page draws and no more. A person comes as in every list of the hub: the
name in its parts, the years and the place, a face and the closest relatives, because a name alone
does not tell which of two namesakes it is.
"""

import json
import re
import sqlite3
from collections import defaultdict
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Callable, Iterable

from PIL import Image as Picture
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from backend.database import Cluster, Document, DocumentPerson, Event, EventImage, Face, Image, Person, PersonNote, Relation

from . import accounts, drafts, live, sight
from .tree import fold

DAYS_AHEAD, MOST_DAYS = 45, 5
MOST_NEWS, NEWS_PHOTOS, NEWS_ENTRIES = 5, 6, 30
OLDEST = 110            # nobody is congratulated on a birthday after this, whatever the tree does not know
MOST_FOUND = 8
NAME_PARTS = ("name", "title", "last_name", "first_name", "middle_name", "nickname")
_NAMED = re.compile(r"@?\[([^\]]*)\]\(#[^)]*\)")     # how a text names somebody


def plain(text: str | None) -> str | None:
    return text and _NAMED.sub(r"\1", text)


# --- people ----------------------------------------------------------------------------

def faces_of(db: Session, people: Iterable[Person]) -> dict[int, int]:
    """The face of each on their latest photo, as `_best_thumb_id` of the app chooses it, or the
    same person would look different in the lists of a phone and in the tree of a computer. Who sees
    only the tree sees the face and not that there is a photo (sight.py)."""
    best: dict[int, int] = {}
    for face, person in db.execute(
            select(Face.id, Cluster.person_id).join(Cluster, Cluster.id == Face.cluster_id).outerjoin(Image, Image.id == Face.image_id)
            .where(Cluster.person_id.in_([p.id for p in people]), ~Face.dismissed)
            .order_by(Image.date.desc().nulls_last(), Face.id)):
        best.setdefault(person, face)
    return best


def box_of(face: Face) -> list[float]:
    """In pixels of the photo: left, top, right, bottom."""
    return json.loads(face.bbox_json)


def _name(person: Person) -> dict:
    if person.is_placeholder:
        return {"is_placeholder": True}
    return {f: getattr(person, f) for f in NAME_PARTS}


def told_people(db: Session, people: list[Person]) -> list[dict]:
    """In the same order. A placeholder has nothing but its relatives."""
    faces, near = faces_of(db, people), relatives(db, [p.id for p in people])
    return [{"id": p.id, **_name(p), "birth_year": p.birth_year, "birth_date": p.birth_date, "birth_place": p.birth_place,
             "death_year": p.death_year, "death_date": p.death_date, "face": faces.get(p.id), "family": near[p.id]}
            for p in people]


def people_of(db: Session, stable_ids: Iterable[str | None]) -> list[dict]:
    """Who the members are in the tree."""
    return told_people(db, db.scalars(select(Person).where(Person.stable_id.in_([i for i in stable_ids if i]), ~Person.is_placeholder)).all())


def relatives(db: Session, ids: list[int]) -> dict[int, dict[str, list[dict]]]:
    """Names only. Siblings, who are nowhere written down, only for whom there is nobody closer."""
    near = {i: {"spouses": [], "parents": [], "children": [], "siblings": []} for i in ids}

    def add(person: int, kind: str, other: int) -> None:
        if person in near and other != person and other not in near[person][kind]:
            near[person][kind].append(other)
    wanted = Relation.person_a_id.in_(ids), Relation.person_b_id.in_(ids)
    for r in db.scalars(select(Relation).where(or_(*wanted)).order_by(Relation.id)):
        if r.type == "spouse":
            add(r.person_a_id, "spouses", r.person_b_id)
            add(r.person_b_id, "spouses", r.person_a_id)
        elif r.type == "parent":
            add(r.person_a_id, "children", r.person_b_id)
            add(r.person_b_id, "parents", r.person_a_id)
    parents = {p for i in ids if not near[i]["spouses"] and not near[i]["children"] for p in near[i]["parents"]}
    for r in db.scalars(select(Relation).where(Relation.type == "parent", Relation.person_a_id.in_(parents)).order_by(Relation.id)):
        for i in ids:
            if r.person_a_id in near[i]["parents"]:
                add(i, "siblings", r.person_b_id)
    everybody = {o for mine in near.values() for some in mine.values() for o in some}
    known = {p.id: p for p in db.scalars(select(Person).where(Person.id.in_(everybody)))}
    return {i: {kind: [_name(known[o]) for o in some] for kind, some in mine.items()} for i, mine in near.items()}


# --- photos ----------------------------------------------------------------------------

@lru_cache(maxsize=2**17)      # above the photos of any family, or a walk through all would find none kept
def _measured(path: Path) -> tuple[int, int] | None:
    """Kept for good: a stored file is named by its content and never changes."""
    try:
        with Picture.open(path) as picture:
            return picture.size
    except (OSError, ValueError, Picture.DecompressionBombError):
        return None


def told_photos(db: Session, photos: Iterable[Image], most: int) -> list[dict]:
    """The first `most` that can be opened. The page needs the size to leave room for them."""
    out = []
    for photo in photos:
        if len(out) == most:
            break
        if size := _measured(db.info["project"].image_file(photo.path)):
            out.append({"id": photo.id, "width": size[0], "height": size[1]})
    return out


def photos_of_events(db: Session, events: Iterable[int]) -> dict[int, list[Image]]:
    out: dict[int, list[Image]] = defaultdict(list)
    for event, photo in db.execute(select(EventImage.event_id, Image).join(Image, Image.id == EventImage.image_id)
                                   .where(EventImage.event_id.in_(list(events))).order_by(EventImage.id)):
        out[event].append(photo)
    return out


def told_event(event: Event) -> dict:
    return {"id": event.id, "title": plain(event.title), "date": event.date or (event.year and str(event.year)), "place": event.place}


def lead(db: Session, today: date) -> dict | None:
    """The photo that opens the page: each day that of another event, a wide one if it has one."""
    events = db.scalars(select(Event).where(Event.id.in_(select(EventImage.event_id)), Event.title.is_not(None)).order_by(Event.id)).all()
    for turn in range(min(len(events), 5)):      # a file that cannot be read is no reason for an empty page
        event = events[(today.toordinal() + turn) % len(events)]
        photos = told_photos(db, photos_of_events(db, [event.id])[event.id], 12)
        if photos:
            wide = next((p for p in photos if p["width"] >= 1.2 * p["height"]), photos[0])
            return {"photo": wide, "event": told_event(event)}
    photos = told_photos(db, db.scalars(select(Image).order_by(Image.id.desc()).limit(5)), 1)
    return {"photo": photos[0], "event": None} if photos else None


# --- the days to come ------------------------------------------------------------------

def next_time(day: str | None, today: date) -> tuple[int, int] | None:
    """(how many years it will be, in how many days). None without a full date."""
    try:
        first = date.fromisoformat(day) if day and len(day) == 10 else None
    except ValueError:
        return None
    if first is None:
        return None
    for year in (today.year, today.year + 1):
        try:
            again = first.replace(year=year)
        except ValueError:          # the 29th of February
            again = date(year, 3, 1)
        if again >= today:
            return year - first.year, (again - today).days
    return None


def days(db: Session, today: date) -> list[dict]:
    """Birthdays, anniversaries of events, and events that are still to come."""
    found = []
    alive = select(Person).where(~Person.is_placeholder, Person.birth_date.is_not(None), Person.death_date.is_(None),
                                 Person.death_year.is_(None), Person.burial_date.is_(None), Person.burial_year.is_(None))
    for kind, day_of, most, rows in (("birthday", lambda p: p.birth_date, OLDEST, db.scalars(alive)),
                                     ("anniversary", lambda e: e.date, 10**4, db.scalars(select(Event).where(Event.title.is_not(None))))):
        for row in rows:
            when = next_time(day_of(row), today)
            if when and when[1] <= DAYS_AHEAD and (0 < when[0] <= most or when[0] == 0 and kind == "anniversary"):
                found.append((when[1], kind if when[0] else "event", row.id, when[0], row))
    found = sorted(found, key=lambda f: f[:3])[:MOST_DAYS]
    people = {p["id"]: p for p in told_people(db, [f[4] for f in found if f[1] == "birthday"])}
    pictures = photos_of_events(db, [f[2] for f in found if f[1] != "birthday"])
    out = []
    for in_days, kind, number, years, row in found:
        what = {"person": people[number]} if kind == "birthday" else {
            "event": told_event(row), "photo": next((p["id"] for p in told_photos(db, pictures[number], 1)), None)}
        out.append({"kind": kind, "years": years, "in_days": in_days, **what})
    return out


# --- what is new -----------------------------------------------------------------------

def still_true(entries: Iterable[sqlite3.Row]) -> list[sqlite3.Row]:
    """Without what was taken back, the latest first. `entries` are the whole history, the oldest
    first: going back to before an entry takes away it and all that came after, and going back
    to before that brings them back."""
    now: list[sqlite3.Row] = []
    before: dict[str, list[sqlite3.Row]] = {}
    for entry in entries:
        before[entry["id"]] = now
        now = before.get(entry["back_to"], []) if entry["what"] == "back" else [*now, entry]
    return now[::-1]


def news(conn: sqlite3.Connection, db: Session, number_of: Callable[[type, str], int | None], seen: str) -> list[dict]:
    """The latest proposals that went live, not what an administrator writes straight into the tree. `db` is live, `number_of` says a record's number in
    the tree the caller sees. What is not in live any more is not news. Whoever does not see
    everything (`seen`) is not told either that somebody has a new story or was changed: it can
    be in what they do not see."""
    current = [e for e in still_true(conn.execute("SELECT id, what, back_to, direct FROM history ORDER BY number")) if not e["direct"]]
    out: list[dict] = []
    for entry in current[:NEWS_ENTRIES]:
        row = conn.execute("SELECT * FROM history WHERE id = ?", (entry["id"],)).fetchone()
        authors = [_author(conn, db, name) for name in json.loads(row["proposed_by"])]
        for line in _lines(conn, db, row, number_of, seen == sight.EVERYTHING):
            out.append({"id": f"{row['id']}-{line['kind']}", "at": row["at"], "by": authors, **line})
        if len(out) >= MOST_NEWS:
            break
    return out[:MOST_NEWS]


def _author(conn: sqlite3.Connection, db: Session, name: str) -> dict:
    """With a face, if only one member has this name, or had it before, and is somebody in the tree."""
    key = accounts.name_key(name)
    known = {r[0] for r in conn.execute("""SELECT person FROM accounts WHERE name_key = ? UNION
                                           SELECT person FROM members WHERE name = ? AND approved_at IS NOT NULL UNION
                                           SELECT COALESCE(a.person, m.person) FROM former_names f LEFT JOIN accounts a ON a.id = f.account_id
                                           LEFT JOIN members m ON m.id = f.member_id AND m.approved_at IS NOT NULL
                                           WHERE f.name_key = ?""", (key, name, key))}
    person = db.scalar(select(Person).where(Person.stable_id == next(iter(known)), ~Person.is_placeholder)) if len(known) == 1 else None
    return {"name": name, "face": faces_of(db, [person]).get(person.id) if person else None}


def _lines(conn: sqlite3.Connection, db: Session, entry: sqlite3.Row, number_of, everything: bool) -> list[dict]:
    """One decision in a few lines: photos, events, stories, documents, people."""
    images, events, notes, documents, people, changed = _touched(conn, db, entry)
    if not everything:
        notes, documents, changed = [], [], []

    def said(kind: str, rows: list, about: Callable, **more) -> dict:
        return {"kind": kind, "count": len(rows), "about": about(rows[0]) if rows else None, "photos": [], **more}

    def of_person(p: Person) -> dict:
        return {"kind": "person", "id": number_of(Person, p.stable_id), **_name(p)}

    def of_titled(kind: type, name: str) -> Callable:
        return lambda r: {"kind": name, "id": number_of(kind, r.stable_id), "title": plain(r.title)}
    lines = []
    if images:
        shown = db.scalars(select(Event).join(EventImage, EventImage.event_id == Event.id)
                           .where(EventImage.image_id.in_([i.id for i in images])).order_by(Event.id)).first()
        lines.append({**said("photos", images, lambda _: of_titled(Event, "event")(shown) if shown else None),
                      "photos": told_photos(db, images, NEWS_PHOTOS)})
        events = [e for e in events if e is not shown]      # told with its photos
    if events:
        lines.append(said("event", events, of_titled(Event, "event")))
    if notes:
        lines.append(said("story", notes, of_person))
    if documents:
        lines.append(said("document", documents, of_titled(Document, "document")))
    if people:
        lines.append(said("new_person", people, of_person))
    if changed := [p for p in changed if p not in people and p not in notes]:
        lines.append(said("person", changed, of_person))
    return lines


def _touched(conn: sqlite3.Connection, db: Session, entry: sqlite3.Row) -> tuple[list, ...]:
    items = json.loads(entry["items"])
    if entry["what"] == "proposal":
        def those(kind: type, table: str, action: str = "new") -> list:
            return _present(db, kind, [i["record"]["key"] for i in items if i["kind"] == table and i["action"] == action and i["record"]])
        told_about = those(PersonNote, "person_notes") + those(PersonNote, "person_notes", "changed")
        writers = [n.person for n in told_about if not n.person.is_placeholder]
        return (those(Image, "images"), those(Event, "events"), list(dict.fromkeys(writers)), those(Document, "documents"),
                [p for p in those(Person, "persons") if not p.is_placeholder],
                [p for p in those(Person, "persons", "changed") if not p.is_placeholder])
    images, notes, documents, new, changed = [], [], [], [], []
    for item in items:
        row = conn.execute("SELECT kind, result FROM submissions WHERE id = ? AND status = 'accepted'", (item["id"],)).fetchone()
        result = json.loads(row["result"] or "{}") if row else {}
        image = db.get(Image, result["image_id"]) if result.get("image_id") else None
        person = db.get(Person, result["person_id"]) if result.get("person_id") else None
        text = db.get(Document, result["document_id"]) if result.get("document_id") else None
        if row and row["kind"] == "photo" and image:
            images.append(image)
        elif text and row["kind"] == "story":       # about a photo with nobody named on it
            documents.append(text)
        elif person and not person.is_placeholder:
            {"story": notes, "relative": new}.get(row["kind"], changed).append(person)
    return tuple(list(dict.fromkeys(some)) for some in (images, [], notes, documents, new, changed))


def _present(db: Session, kind: type, keys: list[str]) -> list:
    there = {r.stable_id: r for r in db.scalars(select(kind).where(kind.stable_id.in_(keys)))}
    return [there[k] for k in dict.fromkeys(keys) if k in there]


# --- all of it, and the search ---------------------------------------------------------

def page(tree: drafts.Access, person: str | None, today: date) -> dict:
    """`person` is who is signed in, as a stable id."""
    with tree.reading() as db, tree.live_session() as live_db:
        def number_of(kind: type, stable_id: str) -> int | None:
            return db.scalar(select(kind.id).where(kind.stable_id == stable_id))
        me = db.scalar(select(Person).where(Person.stable_id == person, ~Person.is_placeholder)) if person else None
        return {"tree": tree.tree_id, "live": tree.live_id, "title": live.current(tree.conn)["title"],
                "me": told_people(db, [me])[0] if me else None,
                "lead": lead(db, today), "days": days(db, today), "news": news(tree.conn, live_db, number_of, tree.sight)}


def search(tree: drafts.Access, query: str) -> dict:
    """Every word has to be somewhere in the record; accents and case do not matter."""
    words = fold(query).split()

    def has(*parts) -> bool:
        text = " ".join(fold(plain(str(p))) for p in parts if p is not None)
        return all(w in text for w in words)
    with tree.reading() as db:
        if not words:
            return {"tree": tree.tree_id, **{k: {"total": 0, "items": []} for k in ("people", "events", "documents")}}
        people = [p for p in db.scalars(select(Person).where(~Person.is_placeholder))
                  if has(*(getattr(p, f) for f in NAME_PARTS), p.birth_year, p.death_year, p.birth_place, p.death_place, p.occupation)]
        # Whose name begins with what was typed comes first.
        people.sort(key=lambda p: (not any(fold(n).startswith(words[0]) for n in (p.last_name, p.first_name, p.nickname)),
                                   fold(p.last_name or p.name), fold(p.first_name), p.id))
        events = [e for e in db.scalars(select(Event)) if has(e.title, e.date, e.year, e.place, e.description)]
        documents = [d for d in db.scalars(select(Document)) if has(d.title or d.filename, d.date, d.year, d.description)]
        for some in (events, documents):
            some.sort(key=lambda r: (not has(r.title), r.date or str(r.year or "9999"), r.id))
        shown = documents[:MOST_FOUND]
        return {"tree": tree.tree_id,
                "people": {"total": len(people), "items": told_people(db, people[:MOST_FOUND])},
                "events": {"total": len(events), "items": [told_event(e) for e in events[:MOST_FOUND]]},
                "documents": {"total": len(documents), "items": _told_documents(db, shown)}}


def _told_documents(db: Session, documents: list[Document]) -> list[dict]:
    """With whom each is about: two baptism records look the same without."""
    about: dict[int, list[Person]] = defaultdict(list)
    for document, person in db.execute(select(DocumentPerson.document_id, Person).join(Person, Person.id == DocumentPerson.person_id)
                                       .where(DocumentPerson.document_id.in_([d.id for d in documents])).order_by(DocumentPerson.person_id)):
        about[document].append(person)
    return [{"id": d.id, "title": plain(d.title) or d.filename, "date": d.date or (d.year and str(d.year)),
             "people": [_name(p) for p in about[d.id][:3]]} for d in documents]
