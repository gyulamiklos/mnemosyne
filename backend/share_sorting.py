"""What waits in a share profile, put in groups, so that one glance and one key decide many.

It decides nothing: what waits, and which signals speak against it, comes from
`share_decide.decide`. Plain rows in, no FastAPI and no ORM, like there. The rules of the
grouping are in `docs/specs/2026-12-26-share-profiles.md` under *Sorting thousands*.
"""

from collections import Counter
from typing import Any, Callable, Iterable

from . import photo_date, share_decide
from .share_decide import GO, SIGNALS, STAY, WAIT, Data, Decided

MOST_GROUPS = 60        # more than this nobody goes through in one sitting
SMALL, LARGE = 8, 200   # a smaller group is joined to others, a larger month is split by day
COVER = 12


def _day(row: dict) -> str:
    """`2019-07-08`, `1931` for a year alone, or nothing."""
    if date := photo_date.day(row) if "exif_date" in row else row.get("date"):
        return str(date)[:10]
    return str(row["year"]) if row.get("year") else ""


def _span(days: Iterable[str]) -> tuple[str | None, str | None]:
    known = sorted(d for d in days if d)
    return (known[0], known[-1]) if known else (None, None)


def _joined(groups: dict[tuple, list[int]], small: int, wider: list[Callable[[int], tuple]]) -> dict[tuple, list[int]]:
    """Groups under `small` go together by the first of `wider`, what is still small by the next. An
    event keeps its name and stands alone as long as there are not too many groups."""
    for wide in wider:
        out: dict[tuple, list[int]] = {}
        loose = []
        for key, ids in groups.items():
            if len(ids) < small and not (key[0] == "event" and small == SMALL):
                loose.append(ids)
            else:
                out.setdefault(key, []).extend(ids)
        for ids in loose:               # a group is never split: it goes where its first one belongs
            out.setdefault(wide(ids[0]), []).extend(ids)
        groups = out
    return groups


def _photo_groups(data: Data, ids: list[int], event_of: dict[int, int], small: int) -> dict[tuple, list[int]]:
    day = {i: _day(data.images[i]) for i in ids}
    ids = sorted(ids, key=lambda i: (day[i], i))

    def folder(i: int) -> tuple:
        path = (data.images[i]["rel_path"] or "").replace("\\", "/")
        return data.images[i]["root_id"], path.rpartition("/")[0]

    groups: dict[tuple, list[int]] = {}
    for i in ids:
        event = event_of.get(i)
        groups.setdefault(("event", event) if event else ("folder", *folder(i), day[i][:7]), []).append(i)
    for key in [k for k, v in groups.items() if k[0] == "folder" and k[-1] and len(v) > LARGE * small // SMALL]:
        for i in groups.pop(key):
            groups.setdefault((*key[:-1], day[i]), []).append(i)
    return _joined(groups, small, [
        lambda i: ("time", day[i][:7]), lambda i: ("time", day[i][:4]), lambda i: ("time", day[i][:3]),
        lambda i: ("time", None)])          # the last few of every age, on one screen


def _document_groups(data: Data, ids: list[int], small: int) -> dict[tuple, list[int]]:
    first: dict[int, int] = {}
    for document, person in data.document_persons:
        first[document] = min(person, first.get(document, person))
    groups: dict[tuple, list[int]] = {}
    for i in sorted(ids, key=lambda i: (_day(data.documents[i]), i)):
        row = data.documents[i]
        groups.setdefault(("person", row["person_id"] or first.get(i), _day(row)[:3]), []).append(i)
    whose = {i: key[1] for key, those in groups.items() for i in those}
    return _joined(groups, small, [lambda i: ("person", whose[i], None), lambda i: ("time", None)])


def _brings(event: share_decide.Verdict) -> bool:
    """Its photos may be offered: it goes, or stays only until one of them does."""
    return event.answer == GO or event.reason == "no_photo"


def _cover(ids: list[int], with_faces: set[int]) -> list[int]:
    """Some of them to look at: those with faces first, spread over the time of the group."""
    faces = [i for i in ids if i in with_faces]
    if len(faces) < COVER:
        rest = [i for i in ids if i not in with_faces]
        shown = set(faces) | set(_spread(rest, COVER - len(faces)))
    else:
        shown = set(_spread(faces, COVER))
    return [i for i in ids if i in shown]


def _spread(ids: list[int], n: int) -> list[int]:
    return ids if len(ids) <= n else [ids[k * (len(ids) - 1) // max(1, n - 1)] for k in range(n)]


class _Whole:
    """What would stay at home if a whole event or folder did."""

    def __init__(self, data: Data, decided: Decided):
        self.data, self.decided = data, decided
        self.copies: dict[int, list[int]] = {}
        for image, picture in decided.same.items():
            self.copies.setdefault(picture, []).append(image)
        self.in_event: dict[int, set[int]] = {}
        for event, image in data.event_images:
            self.in_event.setdefault(event, set()).add(image)
        self.on_page: dict[int, set[int]] = {}
        for document, image in data.document_images:
            self.on_page.setdefault(document, set()).add(image)
        self.papers = share_decide.papers_of_events(data)
        self.folders: dict[tuple, tuple[Any, list[str], list[int]]] = {}
        for image, row in data.images.items():
            path = (row["rel_path"] or "").replace("\\", "/").rpartition("/")[0]
            self.folders.setdefault((row["root_id"], path), (row["root_id"], share_decide._path_parts(path), []))[2].append(image)

    def _would_stay(self, kind: str, ids: Iterable[int]) -> int:
        """What does not go already, or was chosen by hand, is no loss."""
        verdicts = self.decided.verdicts[kind]
        return sum(verdicts[i].answer != STAY and verdicts[i].reason != "always" for i in ids)

    def _pictures(self, images: Iterable[int]) -> set[int]:
        same = self.decided.same
        return {copy for image in images if image in same for copy in self.copies[same[image]]}

    def event(self, event: int) -> dict:
        papers = {d for d in self.papers.get(event, ()) if not self.decided.cited.get(d, set()) - {event}
                  and d in self.data.documents and self.decided.verdicts["documents"][d].reason != "always"}
        images = self._pictures(self.in_event.get(event, set()).union(*(self.on_page.get(d, ()) for d in papers)))
        return {"by": "event", "id": event, "images": self._would_stay("images", images),
                "documents": self._would_stay("documents", papers)}

    def folder(self, root: int | None, path: str) -> dict | None:
        stable = self.data.roots.get(root)
        if not stable:
            return None
        parts = share_decide._path_parts(path)
        inside = [i for r, there, ids in self.folders.values() if r == root and there[:len(parts)] == parts for i in ids]
        return {"by": "folder", "root": stable, "path": path, "documents": 0,
                "images": self._would_stay("images", self._pictures(inside))}


def sorting(rows: Callable[[str], Iterable[Any]], data: Data, decided: Decided, signal: str | None = None) -> dict:
    """The signals with how much each speaks against, the groups of what waits, and what could go too.

    With `signal` only what it speaks against is grouped. What several speak against is counted by
    each of them, so the numbers of the signals add up to more than what waits.
    """
    waits = {kind: decided.ids(kind, WAIT) for kind in ("images", "documents")}
    spoken = decided.spoken
    signals = [{"signal": s, **{kind: sum(s in spoken[kind][i] for i in waits[kind]) for kind in waits}} for s in SIGNALS]
    asked = {kind: [i for i in waits[kind] if signal is None or signal in spoken[kind][i]] for kind in waits}

    events = {r[0]: r[1] for r in rows("SELECT id, title FROM events")}
    when = {i: _day(r) for i, r in data.events.items()}
    event_of: dict[int, int] = {}
    by_picture: dict[int, int] = {}
    for event, image in sorted(data.event_images, key=lambda e: (when.get(e[0]) or "9", e[0])):
        if event in events and image in data.images:
            event_of.setdefault(image, event)
            by_picture.setdefault(decided.same[image], event)
    for image in data.images:           # a copy belongs where its other one does
        if image not in event_of and decided.same[image] in by_picture:
            event_of[image] = by_picture[decided.same[image]]

    small = SMALL
    while True:
        photos = _photo_groups(data, asked["images"], event_of, small)
        papers = _document_groups(data, asked["documents"], small)
        if len(photos) + len(papers) <= MOST_GROUPS or small > len(data.images) + len(data.documents):
            break
        small += small // 4

    named = {i for i, c, _, _ in data.portraits if c in data.clusters}
    with_faces = {i for i, *_ in data.portraits}
    on_picture = {decided.same[i] for i in named if i in decided.same}
    offered = [] if signal else [
        i for i, v in decided.verdicts["images"].items()
        if v.answer == STAY and v.reason == "nobody" and decided.same[i] not in on_picture
        and i in event_of and _brings(decided.verdicts["events"][event_of[i]])]
    offers = _photo_groups(data, offered, event_of, small) if offered else {}

    roots = {r[0]: r[1] for r in rows("SELECT id, name FROM library_roots")}
    whole = _Whole(data, decided) if photos else None

    def group(kind: str, key: tuple, ids: list[int], offer: bool = False) -> dict:
        records = data.images if kind == "images" else data.documents
        first, last = _span(_day(records[i]) for i in ids)
        by, title, more = key[0], None, None
        if by == "event":
            title = events[key[1]]
            more = whole.event(key[1]) if whole and not offer else None
        elif by == "folder":
            title = key[2].rpartition("/")[2] or roots.get(key[1])
            more = whole.folder(key[1], key[2]) if whole and not offer else None
        names: list[str] = []
        if by == "time" and kind == "images":       # what was joined, the largest first
            parts = Counter(events[event_of[i]] if i in event_of else
                            data.images[i]["rel_path"].replace("\\", "/").rpartition("/")[0].rpartition("/")[2] for i in ids if i in event_of or data.images[i]["rel_path"])
            names = [n for n, _ in parts.most_common() if n]
        # Only worth a button of its own where it keeps more than the first answer does, or later ones.
        if more and by == "event" and more["images"] + more["documents"] <= len(ids):
            more = None
        return {
            "key": ":".join([kind, "offer" if offer else "wait", *(str(k) for k in key)]), "kind": kind, "by": by, "offer": offer,
            "title": title, "person_id": key[1] if by == "person" else None, "from": first, "to": last, "whole": more,
            "names": names[:3], "more": len(names[3:]),
            "cover": _cover(ids, with_faces) if kind == "images" else ids[:COVER],
            "items": [{"id": i, "date": _day(records[i]) or None, "signals": list(spoken[kind].get(i, ())),
                       "people": spoken[kind].get(i, {}).get("outsider", [])} for i in ids]}

    def ordered(groups: dict[tuple, list[int]]) -> list[tuple]:
        return sorted(groups.items(), key=lambda g: (-len(g[1]), str(g[0])))

    answer = [group("images", k, ids) for k, ids in ordered(photos)]
    answer += [group("documents", k, ids) for k, ids in ordered(papers)]
    answer += [group("images", k, ids, offer=True) for k, ids in ordered(offers)]
    titles = {r[0]: (r[1] or r[2], r[3]) for r in rows("SELECT id, title, filename, mime_type FROM documents")} if papers else {}
    for g in answer:
        if g["kind"] == "documents":
            for item in g["items"]:
                item["label"], item["mime"] = titles[item["id"]]
    return {"waiting": {k: len(v) for k, v in waits.items()}, "signals": signals, "groups": answer}


def answered(decisions: Iterable[dict], rules: dict, numbers: dict[str, dict[str, int]]) -> list[dict]:
    """What was answered while sorting, the newest first: one entry for each group and answer, one for
    each signal that is not asked about any more, and one for each folder told to stay from there.
    `numbers` gives the number of a record by kind and `stable_id`."""
    found: dict[tuple, dict] = {}
    for d in decisions:
        number = numbers[d["kind"]].get(d["stable_id"])
        if not d["batch_label"] or number is None:
            continue
        entry = found.setdefault((d["batch"], d["kind"], d["answer"]), {
            "kind": d["kind"], "answer": d["answer"], "label": d["batch_label"], "at": d["decided_at"], "ids": []})
        entry["ids"].append(number)
        entry["at"] = max(entry["at"] or "", d["decided_at"] or "")
    out = sorted(found.values(), key=lambda e: e["at"] or "", reverse=True)
    ask = rules.get("ask")
    standing = [{"signal": s} for s in SIGNALS if isinstance(ask, dict) and ask.get(s) == "stay"]
    standing += [{"stay": n, "entry": e} for n, e in enumerate(rules.get("stay") or []) if isinstance(e, dict) and e.get("batch")]
    return standing + out
