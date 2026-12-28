"""What the editor of a share profile shows beside its numbers: the single objects with the reason
for each, what stays because of one event or one standing answer, and what could be named to stay.

It decides nothing. Every answer comes from `share_decide.decide`. Plain rows in, no FastAPI and no
ORM, like there.
"""

import re
from collections import Counter
from pathlib import PurePosixPath, PureWindowsPath
from typing import Any, Callable, Iterable

from . import photo_date, share_decide
from .places import fold, place_parts, split_levels
from .share_decide import GO, STAY, Data, Decided

# Photos stay for these because the user said something, not because of who is on them.
TOLD = ("never", "event", "document", "folder", "period", "photos_with")


def _file_name(path: str | None) -> str:
    return (PureWindowsPath if "\\" in (path or "") else PurePosixPath)(path or "").name


def _day(row: dict) -> str | None:
    if date := photo_date.day(row) if "exif_date" in row else row.get("date"):
        return str(date)[:10]
    return str(row["year"]) if row.get("year") else None


def _group(pairs: Iterable[tuple[int, int]]) -> dict[int, list[int]]:
    out: dict[int, list[int]] = {}
    for one, other in pairs:
        if other not in out.setdefault(one, []):
            out[one].append(other)
    return out


def _people_on(data: Data, kind: str) -> dict[int, list[int]]:
    if kind == "images":
        return _group((i, data.clusters[c]) for i, c, dismissed in data.faces if c in data.clusters and not dismissed)
    if kind == "documents":
        return _group([*data.document_persons, *((i, r["person_id"]) for i, r in data.documents.items() if r["person_id"])])
    if kind == "events":
        return _group(data.event_persons)
    if kind == "notes":
        return {i: [r["person_id"]] for i, r in data.notes.items() if r["person_id"]}
    return {}


def find(rows: Callable[[str], Iterable[Any]], data: Data, decided: Decided, stay: list | None, kind: str, *,
         answer: str = GO, because: str = "", q: str = "", offset: int = 0, limit: int = 60, one: int | None = None,
         numbers: bool = False, since: dict[str, int] | None = None) -> dict:
    """One page of the objects of a kind with this answer, and how many there are with each answer.

    `because` narrows it to one reason: `event:5`, `document:5`, `stay:0` for the first standing
    answer, `reason:never`, or `new` for what has a number above the one in `since`. Every word of `q` has to stand somewhere about the object: its people,
    event, place, folder, year, title or file name. `one` is a single object, whatever its answer.
    With `numbers` there is no page, only the ids of all that it would go through.
    """
    def table(sql: str) -> dict[int, tuple]:
        return {r[0]: tuple(r[1:]) for r in rows(sql)}

    names = {i: " ".join(filter(None, r)) for i, r in table("SELECT id, name, nickname FROM persons").items()}
    events = table("SELECT id, title, place, date, year FROM events")
    people = _people_on(data, kind)
    label: Callable[[int], str]
    hint: Callable[[int], str | None] = lambda i: None
    extra: Callable[[int], Iterable[str | None]] = lambda i: ()

    if kind == "persons":
        records = {p["id"]: p for p in data.persons}
        label = lambda i: names[i]                                                          # noqa: E731
    elif kind == "images":
        records = data.images
        path = table("SELECT id, path FROM images")
        roots = table("SELECT id, name FROM library_roots")
        in_events = _group((image, event) for event, image in data.event_images if event in events)
        label = lambda i: _file_name(path[i][0])                                            # noqa: E731
        extra = lambda i: (records[i]["rel_path"], *roots.get(records[i]["root_id"], ()),   # noqa: E731
                           *(t for e in in_events.get(i, ()) for t in events[e][:2]))
    elif kind == "documents":
        records = data.documents
        written = table("SELECT id, title, filename, doc_type FROM documents")
        label = lambda i: written[i][0] or written[i][1] or ""                              # noqa: E731
        hint = lambda i: written[i][2]                                                      # noqa: E731
        extra = lambda i: written[i][1:]                                                    # noqa: E731
    elif kind == "events":
        records = data.events
        label = lambda i: events[i][0] or ""                                                # noqa: E731
        hint = lambda i: events[i][1]                                                       # noqa: E731
    else:
        records = data.notes
        noted = table("SELECT id, title, content FROM person_notes")
        label = lambda i: noted[i][0] or (noted[i][1] or "")[:80]                           # noqa: E731

    verdicts = decided.verdicts[kind]
    why, _, number = because.partition(":")

    def wanted(i: int) -> bool:
        verdict = verdicts[i]
        if why == "new":
            return i > (since or {}).get(kind, 0)
        if why == "reason":
            return verdict.reason == number
        if why == "stay":
            return entry is not None and _of_entry(decided, verdict, entry)
        return not why or verdict.ref == {"kind": f"{why}s", "id": int(number)}

    entry = stay[int(number)] if why == "stay" and stay and int(number) < len(stay) else None
    words = fold(q).split()

    def hit(i: int) -> bool:
        if not words:
            return True
        about = [label(i), hint(i), _day(records[i]), *(names.get(p) for p in people.get(i, ())), *extra(i)]
        text = fold(" ".join(filter(None, about)))
        return all(w in text for w in words)

    found = [i for i in records if wanted(i) and hit(i)] if one is None else [one] if one in records else []
    here = [i for i in found if verdicts[i].answer == answer] if one is None else found
    if kind in ("persons", "notes"):
        here.sort(key=lambda i: fold(names.get(people.get(i, [i])[0]) if kind == "notes" else names[i]))
    else:                       # the newest first, and what has no date at the end
        here.sort(key=lambda i: (_day(records[i]) or "", i), reverse=True)

    def about(verdict: share_decide.Verdict) -> str | None:
        """The name of the event or document the reason points at."""
        ref = verdict.ref
        if verdict.reason == "event":
            return events[ref["id"]][0]
        if verdict.reason == "document":
            title, filename = next(iter(rows(f"SELECT title, filename FROM documents WHERE id = {int(ref['id'])}")))
            return title or filename
        return None

    answers = {a: sum(1 for i in found if verdicts[i].answer == a) for a in (GO, share_decide.WAIT, STAY)}
    if numbers:
        return {"answers": answers, "items": [], "ids": here}
    return {
        "answers": answers,
        "items": [{"id": i, "label": label(i), "hint": hint(i), "date": _day(records[i]), "person_ids": people.get(i, []),
                   "answer": verdicts[i].answer, "reason": verdicts[i].reason, "ref": verdicts[i].ref,
                   "ref_label": about(verdicts[i])} for i in here[offset:offset + limit]],
    }


def _of_entry(decided: Decided, verdict: share_decide.Verdict, entry: dict) -> bool:
    """It stays because of this standing answer, or because its event does."""
    if verdict.reason == "event":
        verdict = decided.verdicts["events"][verdict.ref["id"]]
    return verdict.answer == STAY and verdict.reason == entry.get("by") and verdict.ref == entry


def at_home(rows: Callable[[str], Iterable[Any]], data: Data, decided: Decided, stay: list | None) -> dict:
    """What the user said should stay, and what stays with each of it."""
    images, documents = decided.verdicts["images"], decided.verdicts["documents"]
    photos_of, papers_of = _group((v.ref["id"], i) for i, v in images.items() if v.reason == "event"), \
        _group((v.ref["id"], i) for i, v in documents.items() if v.reason == "event")
    in_event = _group(data.event_images)
    titles = {r[0]: (r[1], r[2]) for r in rows("SELECT id, title, date FROM events")}

    events = []
    for number in sorted(decided.never["events"]):
        title, _ = titles[number]
        photos = photos_of.get(number, [])
        events.append({
            "id": number, "label": title or "", "date": _day(data.events[number]), "images": len(photos),
            "documents": len(papers_of.get(number, ())), "cover": photos[0] if photos else None,
            # Chosen one by one before, so they go in spite of it.
            "still_go": [i for i in in_event.get(number, ()) if images[i].answer == GO]})

    standing = []
    for entry in stay or []:
        photos = [i for i, v in images.items() if _of_entry(decided, v, entry)]
        standing.append({
            "images": len(photos), "cover": photos[0] if photos else None,
            "documents": sum(_of_entry(decided, v, entry) for v in documents.values()),
            "events": sum(_of_entry(decided, v, entry) for v in decided.verdicts["events"].values())})
    return {
        "events": events, "stay": standing,
        "singles": {k: sum(v.reason == "never" for v in decided.verdicts[k].values()) for k in ("images", "documents", "notes")},
        "images": sum(v.answer == STAY and v.reason in TOLD for v in images.values()),
    }


def choices(rows: Callable[[str], Iterable[Any]]) -> dict:
    """The folders and places that can be told to stay, each with how much is there now, and the
    `stable_id` of everybody, by which a standing answer names a person."""
    roots = {r[0]: (r[1], r[2]) for r in rows("SELECT id, stable_id, name FROM library_roots") if r[1]}
    count: Counter = Counter()
    for root, path in rows("SELECT root_id, rel_path FROM images WHERE root_id IS NOT NULL"):
        parts = [p for p in re.split(r"[\\/]", path or "") if p][:-1]
        count.update((root, "/".join(parts[:n])) for n in range(len(parts) + 1))
    folders = [{"root": roots[root][0], "name": roots[root][1], "path": path, "images": n}
               for (root, path), n in count.items() if root in roots]
    folders.sort(key=lambda f: (fold(f["name"]), fold(f["path"])))

    used: Counter = Counter(r[0] for r in rows("SELECT place FROM events WHERE place IS NOT NULL AND TRIM(place) != ''"))
    levels = {place: share_decide._place_levels(place) for place in used}
    named: dict[str, str] = {}
    for place in used:
        above = split_levels(place_parts(place)["canonical"])
        for value in (", ".join(above[n:]) for n in range(len(above))):
            named.setdefault(fold(value), value)
    places = []
    for value in named.values():
        whole = share_decide._place_levels(value)
        places.append({"value": value, "events": sum(n for p, n in used.items() if share_decide._covers(whole, levels[p]))})
    places.sort(key=lambda p: (-p["events"], fold(p["value"])))
    people = {r[0]: r[1] for r in rows("SELECT id, stable_id FROM persons WHERE stable_id IS NOT NULL")}
    return {"folders": folders, "places": places, "people": people}
