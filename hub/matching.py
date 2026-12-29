"""Who and what of an upload is in the tree already, and what only its sender can say.

`settle` takes the tree the upload is for, the upload (another database, so its numbers mean
nothing here) and the answers given so far, and says what is still open and how the tree looks
with the upload on it. Nothing is stored: when the tree changes, the questions are made again, and
an answer counts only as long as its question is still the same one (`Question.id`).

Known for certain is only what has the same `stable_id`, or a person the same account has said is
the same before. A photo is also known by its file, and a relation by the two people in it. A
similar name is a question, and until it is answered they are two people.

Nothing is ever taken out of the tree. What is empty in it is filled, what differs is asked.
"""

import json
import re
import unicodedata
import uuid
from dataclasses import dataclass, field as made
from datetime import date
from difflib import SequenceMatcher
from functools import cached_property
from typing import Any, Callable, Iterable

from backend import positions, pull_compare, tree_compare as c
from backend.tree_compare import KINDS, NOBODY, OPTIONAL, REQUIRED, SOFT, TABLES, Record, Tree

NO_FILE = "-"               # a document whose file its sender did not have, see live.py
ALIKE = 0.86                # how much of two names has to be the same letters
YEARS_APART = 5             # more than this between two births, or deaths, and they are not asked about
YOUNGEST_PARENT = 10
SAME_FACE = 0.5
_OWN_ID = tuple(k for k in KINDS if TABLES[k].known_by == "stable_id")
# Not worth a question: an order, or what a program or a screen sets.
_UNASKED = {"sort_order", "hidden_auto_events", "featured", "dismissed", "is_text", "duplicate_of", "type",
            "person_a", "person_b", "image", "bbox_json", "event", "document", "source", "relation"}
_LIFE = ("birth_date", "christening_date", "death_date", "burial_date")
_RELATION_IDS = uuid.UUID("0c7be1f2-93a5-4b0e-8a4e-6b1f3f0f9d11")

SAME, DIFFERS, LOOP, PARENTS, ALONE, IMPOSSIBLE = "same", "differs", "loop", "parents", "alone", "impossible"


@dataclass
class Question:
    """`person` is one of the upload, `here` one of the tree, `field` with its two values of `differs`.
    `options` are relations of the upload: the answer names the one that is not true. `says` are the answers it takes;
    a person to connect with or a date come as {"child": id} and {"date": day}."""
    kind: str
    person: str | None = None
    here: str | None = None
    record: tuple[str, str] | None = None
    field: str | None = None
    ours: Any = None
    theirs: Any = None
    options: list[dict] = made(default_factory=list)
    why: str | None = None
    others: list[str] = made(default_factory=list)
    says: tuple[str, ...] = ()
    answer: Any = None

    @cached_property
    def id(self) -> str:
        return c._digest(self.kind, self.person, self.here, self.record, self.field, self.ours, self.theirs,
                         [o["relation"] for o in self.options], self.why, self.others)


@dataclass
class Plan:
    tree: Tree                          # with the upload on it
    questions: list[Question]
    people: dict[str, str]              # {id in the upload: id here}, answers included
    certain: int                        # of them, without the answers
    seen: dict[str, dict[str, dict[str, str]]]
    kept: int                           # differences nobody is asked about; the tree's own stays

    @property
    def open(self) -> list[Question]:
        return [q for q in self.questions if q.answer is None]

    @property
    def links(self) -> dict[str, str]:
        return {q.person: q.here for q in self.questions if q.kind == SAME and q.answer == "same"}


def settle(here: Tree, upload: Tree, links: dict[str, str], seen: dict, answers: dict[str, Any], today: date,
           larger: Callable[[str, str], tuple[float, float]] = lambda here, there: (1, 1)) -> Plan:
    """`links` are the people this account has recognised before. `seen` is what `Plan.seen` said of
    the uploads before: a value that has not changed over there since is not brought again.
    `larger` says how many times as wide and high a photo of the tree is as the same one of the upload."""
    return _Settling(here, upload, links, seen, answers, today, larger).run()


def fits(question: Question, answer: Any, here: Tree) -> bool:
    """Whether an answer is one that this question takes."""
    if isinstance(answer, str):
        return answer in question.says
    if not (isinstance(answer, dict) and len(answer) == 1):
        return False
    (how, value), = answer.items()
    if how not in question.says or not isinstance(value, str):
        return False
    if how == "date":
        return is_day(value)
    known = here.records["persons"].get(value)
    if known is None or known["is_placeholder"]:
        return False
    return how != "parent" or len(_parents(here.records["relations"].values(), value)) < 2


def is_day(text: str) -> bool:
    """A year, a month or a day that exists."""
    if not re.fullmatch(r"\d{4}(-\d{2}(-\d{2})?)?", text):
        return False
    try:
        date.fromisoformat((text + "-01-01")[:10])
    except ValueError:
        return False
    return True


# --- names -----------------------------------------------------------------------------

def _plain(text: str | None) -> list[str]:
    bare = unicodedata.normalize("NFKD", text or "")
    return re.findall(r"\w+", "".join(ch for ch in bare if not unicodedata.combining(ch)).casefold())


def _name(person: Record) -> list[str]:
    parts = _plain(person["last_name"]) + _plain(person["first_name"])
    return parts or _plain(person["name"])


def _year(value: Any) -> int | None:
    return c.date_columns(value)[1]


def _alike(a: Record, b: Record, names: tuple[list[str], list[str]]) -> float:
    """0 for two who cannot be the same, else how much their names have in common."""
    if a["sex"] and b["sex"] and a["sex"] != b["sex"]:
        return 0
    for when in ("birth_date", "death_date"):
        one, other = _year(a[when]), _year(b[when])
        if one is not None and other is not None and abs(one - other) > YEARS_APART:
            return 0
    one, other = (" ".join(sorted(n)) for n in names)
    if one == other:
        return 1
    match = SequenceMatcher(None, one, other)
    if match.real_quick_ratio() < ALIKE or match.quick_ratio() < ALIKE:
        return 0
    return ratio if (ratio := match.ratio()) >= ALIKE else 0


def _parents(relations: Iterable[Record], child: str) -> list[str]:
    return [r["person_a"] for r in relations if r["type"] == "parent" and r["person_b"] == child]


def _near(relations: Iterable[Record]) -> dict[str, set[tuple[str, str]]]:
    near: dict[str, set[tuple[str, str]]] = {}
    for r in relations:
        a, b = ("parent", "child") if r["type"] == "parent" else (r["type"], r["type"])
        near.setdefault(r["person_b"], set()).add((a, r["person_a"]))
        near.setdefault(r["person_a"], set()).add((b, r["person_b"]))
    return near


def _overlap(one: str, other: str) -> float:
    a, b = (json.loads(box) for box in (one, other))
    width, height = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    if width <= 0 or height <= 0:
        return 0
    both = width * height
    return both / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - both)


# --- the work --------------------------------------------------------------------------

class _Settling:
    def __init__(self, here: Tree, upload: Tree, links: dict[str, str], seen: dict, answers: dict, today: date,
                 larger: Callable[[str, str], tuple[float, float]]):
        self.larger = larger
        self.here, self.upload, self.links, self.before = here, upload, links, seen
        self.answers, self.today = answers, today
        self.wrong = {said for said in answers.values() if isinstance(said, str)}
        self.questions: list[Question] = []
        self.asked: dict[str, Question] = {}
        self.seen: dict[str, dict[str, dict[str, str]]] = {}
        self.kept = 0
        self.records = {k: dict(some) for k, some in here.records.items()}
        self.rows = {k: dict(some) for k, some in here.rows.items()}
        self.came: dict[str, set[str]] = {k: set() for k in KINDS}
        self.same: dict[str, dict[str, str]] = {k: {} for k in KINDS}
        self.boxes: dict[str, str] = {}     # of faces of the upload, where the tree's photo has another size

    def run(self) -> Plan:
        people = self.upload.records["persons"]
        known = pull_compare.match_persons(people, self.here.records["persons"], self.links)
        self.same["persons"] = dict(known)
        self._ask_who(known)
        self._match_others()
        self._put_together()
        self._ask_parents()
        self._tidy()
        self._ask_alone()
        self._ask_parents()     # two who were alone can have been given the same child
        self._tidy()        # whoever was left out has no parents or children any more
        self._ask_dates()
        self._tidy()
        certain = sum(not people[p]["is_placeholder"] and not self.here.records["persons"][h]["is_placeholder"]
                      for p, h in known.items())
        return Plan(self._tree(), self.questions, self.same["persons"], certain, self.seen, self.kept)

    def _ask(self, question: Question) -> Any:
        """The answer, or None. One that does not fit is as good as none."""
        if again := self.asked.get(question.id):
            again.answer = None         # what was said did not settle it
            return None
        said = self.answers.get(question.id)
        if said is None:        # a relation that was called wrong before still is, whoever is here by now
            said = next((o["relation"] for o in question.options if o["relation"] in self.wrong), None)
        question.answer = said if said is not None and fits(question, said, self.here) else None
        self.questions.append(question)
        self.asked[question.id] = question
        return question.answer

    # --- people ---

    def _ask_who(self, known: dict[str, str]) -> None:
        there, here = self.upload.records, self.here.records
        taken = set(known.values())
        names = {p: _name(r) for p, r in here["persons"].items() if p not in taken and not r["is_placeholder"]}
        by_word: dict[str, set[str]] = {}
        for person, words in names.items():
            for word in words:
                by_word.setdefault(word, set()).add(person)
        near_there, near_here = _near(there["relations"].values()), _near(here["relations"].values())
        for person, record in there["persons"].items():
            if person in known or record["is_placeholder"]:
                continue
            words = _name(record)
            relatives = {(how, known[other]) for how, other in near_there.get(person, ()) if other in known}
            found = []
            for other in set().union(*(by_word.get(w, ()) for w in words)):
                if alike := _alike(record, here["persons"][other], (words, names[other])):
                    found.append((-alike, -len(relatives & near_here.get(other, set())), other))
            for _, _, other in sorted(found):
                if other in taken:
                    continue
                said = self._ask(Question(SAME, person, other, says=("same", "two")))
                if said == "same":
                    self.same["persons"][person] = other
                    taken.add(other)
                if said != "two":
                    break

    # --- the rest ---

    def _match_others(self) -> None:
        there, here = self.upload.records, self.here.records
        for kind in _OWN_ID:
            if kind != "persons":
                self.same[kind] = {name: name for name in there[kind] if name in here[kind]}
        self._alike("images", lambda tree, name, _: [tree.rows["images"][name]["content_hash"]])
        guests = [self._guests(self.upload, self.same["persons"]), self._guests(self.here, {})]
        self._alike("events", lambda tree, name, r: [
            (r["event_type"], r["title"], c._text(r["date"]), p) for p in guests[tree is self.here].get(name, ())
            if r["title"] or r["date"]])
        self._alike("sources", lambda tree, name, r: [r["title"] and (r["title"], r["author"], r["year"])])
        self._alike("relations", lambda tree, name, r: [_pair(self._translated("relations", r) if tree is self.upload else r)])
        self._alike("person_notes", lambda tree, name, r: [r["content"] and (
            self._to("persons", r["person"]) if tree is self.upload else r["person"], r["content"])])

    @staticmethod
    def _guests(tree: Tree, same: dict[str, str]) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        for r in tree.records["event_persons"].values():
            out.setdefault(r["event"], []).append(same.get(r["person"], r["person"]))
        return out

    def _alike(self, kind: str, keys: Callable[[Tree, str, Record], list]) -> None:
        index = {key: name for name, r in self.here.records[kind].items() for key in keys(self.here, name, r) if key}
        for name, record in self.upload.records[kind].items():
            if name not in self.same[kind]:
                found = next((index[k] for k in keys(self.upload, name, record) if k in index), None)
                if found:
                    self.same[kind][name] = found

    def _to(self, kind: str, name: str) -> str:
        return self.same[kind].get(name, name)

    def _translated(self, kind: str, record: Record) -> Record:
        """The record, speaking of others by the ids they have here."""
        def said(f: c.Field, value: Any) -> Any:
            if value is None:
                return None
            if f.to:
                return self._to(f.to, value) if f.to in self.same else value
            if f.how == "marks":
                return sorted(({**m, "source": m["source"] and self._to("sources", m["source"]),
                                "detail": text(m["detail"]), "label": text(m["label"])} for m in value), key=c._text)
            return positions.each_text(value, text) if f.how == "entries" else text(value)

        def text(value: Any) -> Any:
            if isinstance(value, str) and "](#" in value:
                return c.relink(value, lambda i: self._to("persons", i), lambda i: self._to("documents", i))
            return value
        return {f.name: said(f, record[f.name]) for f in TABLES[kind].fields}

    def _put_together(self) -> None:
        for kind in sorted(KINDS, key=lambda k: k == "persons"):     # a portrait is a face
            table = TABLES[kind]
            there: dict[str, list[str]] = {}
            if kind == "faces":
                for name, face in self.here.records["faces"].items():
                    there.setdefault(face["image"], []).append(name)
            exact: set[str] = set()         # those that need no guessing are nobody else's
            if kind == "faces":
                self._place_faces()
                exact = self.here.records[kind].keys() & {
                    f"{self._to('images', r['image'])}/{self.boxes.get(n, r['bbox_json'])}" for n, r in self.upload.records[kind].items()}
            content = {(tuple(r[k] for k in table.known_by), c._digest(r)) for r in self.here.records[kind].values()
                       } if table.several else set()
            pairs = {_pair(r) for r in self.here.records["relations"].values()} if kind == "relations" else set()
            for name, record in self.upload.records[kind].items():
                row, record = self.upload.rows[kind][name], self._translated(kind, record)
                if kind == "faces" and name in self.boxes:
                    row, record = ({**r, "bbox_json": self.boxes[name]} for r in (row, record))
                if isinstance(table.known_by, str):
                    target = self.same[kind].get(name, name)
                else:
                    own = [record[k] for k in table.known_by]
                    if table.several and (tuple(own), c._digest(record)) in content:
                        continue
                    target = "/".join(own + ([c._digest(record)] if table.several else []))
                    if kind == "faces":
                        target = self._face(target, record, there.get(record["image"], ()), exact)
                    self.same[kind][name] = target
                if target in self.here.records[kind]:
                    self._compare(kind, target, record, row)
                elif target not in self.records[kind] and not (kind == "relations" and _pair(record) in pairs):
                    if kind == "relations":     # two people over there can be one here
                        pairs.add(_pair(record))
                    self.records[kind][target], self.rows[kind][target] = record, row
                    self.came[kind].add(target)
                    self._saw(kind, target, record)

    def _place_faces(self) -> None:
        """A box is in pixels of its photo, and the tree keeps its own file: a photo added on the hub
        has its full size there, while a package has it no larger than `WEB_EDGE`."""
        times: dict[str, tuple[float, float]] = {}
        for name, face in self.upload.records["faces"].items():
            photo = face["image"]
            if photo in self.same["images"]:
                if photo not in times:
                    times[photo] = self.larger(self.same["images"][photo], photo)
                if times[photo] != (1, 1):
                    across, down = times[photo]
                    x1, y1, x2, y2 = json.loads(face["bbox_json"])
                    self.boxes[name] = json.dumps([round(x1 * across), round(y1 * down), round(x2 * across), round(y2 * down)])

    def _face(self, name: str, record: Record, there: Iterable[str], taken: set[str]) -> str:
        """Two programs draw the box of one face a little differently: the one that covers it best,
        rather one of the same person where faces stand close. `taken` grows."""
        if name not in taken:
            faces = self.here.records["faces"]
            near = [(faces[f]["person"] == record["person"], cover, f) for f in there
                    if f not in taken and (cover := _overlap(record["bbox_json"], faces[f]["bbox_json"])) > SAME_FACE]
            if near:
                name = max(near)[2]
                taken.add(name)
        return name

    def _saw(self, kind: str, name: str, record: Record) -> None:
        said = {f: _short(v) for f, v in record.items() if v not in (None, False, []) and f not in _UNASKED}
        if said:
            self.seen.setdefault(kind, {})[name] = said

    def _compare(self, kind: str, name: str, theirs: Record, row: dict) -> None:
        """A record that is on both sides: what is empty here is filled, what differs is asked."""
        mine = self.records[kind][name]
        if kind == "persons" and theirs["is_placeholder"]:
            return      # a "?" for somebody who is known here says nothing about them
        if kind == "persons" and mine["is_placeholder"]:
            self._set(kind, name, "is_placeholder", False)
        self._saw(kind, name, theirs)
        before = self.before.get(kind, {}).get(name, {})
        maybe = {q.person for q in self.questions if q.kind == SAME and q.answer is None} if kind != "persons" else ()
        marks: list[c.Field] = []
        for f in TABLES[kind].fields:
            new, old = theirs[f.name], mine[f.name]
            if f.name in _UNASKED or f.how == "flag" or new is None or new == old:
                continue
            if f.how == "marks":
                marks.append(f)
                continue
            if f.to == "persons" and new in maybe:
                continue        # first it has to be said whether that is somebody else at all
            if before.get(f.name) == _short(new):
                continue        # they have not touched it since they sent it last
            empty = old["file"] == NO_FILE if f.how == "file" and old else old is None
            if empty and f.name not in before or before.get(f.name) == _short(old):
                self._set(kind, name, f.name, new, row)
            elif f.how == "file" or f.hold in (OPTIONAL, SOFT) and f.how == "ref" or TABLES[kind].known_by != "stable_id" and kind != "faces":
                self.kept += 1
            elif self._ask(Question(DIFFERS, name if kind == "persons" else None, record=(kind, name), field=f.name,
                                    ours=old, theirs=new, says=("here", "upload"))) == "upload":
                self._set(kind, name, f.name, new, row)
        for f in marks:         # the [n] belong to their text
            now = self.records[kind][name]
            if now[f.beside] == theirs[f.beside]:
                if not mine[f.name] or mine[f.beside] != theirs[f.beside]:
                    self._set(kind, name, f.name, theirs[f.name])
                elif before.get(f.name) != _short(theirs[f.name]):
                    self.kept += 1

    def _set(self, kind: str, name: str, f: str, value: Any, row: dict | None = None) -> None:
        self.records[kind][name] = {**self.records[kind][name], f: value}
        now = dict(self.rows[kind][name])
        how = TABLES[kind][f]
        if how.how == "date":       # a new row is written as it came, so it has to say the same
            now |= dict(zip(how.columns, c.date_columns(value)))
        if row and kind == "documents" and f in ("title", "body"):
            now |= {k: row[k] for k in ("filename", *(["stored_name"] if f == "body" else []))}
        self.rows[kind][name] = now

    # --- who is whose parent ---

    def _ask_parents(self) -> None:
        relations = self.records["relations"]

        def one_of(kind: str, person: str | None, names: list[str]) -> None:
            options = [{"relation": n, "parent": relations[n]["person_a"], "child": relations[n]["person_b"]}
                       for n in sorted(names)]
            said = self._ask(Question(kind, person, options=options, says=tuple(o["relation"] for o in options)))
            for n in [said] if said else names:     # while it is open none of them is there
                self._drop("relations", n)

        for name in list(self.came["relations"]):
            if relations[name]["person_a"] == relations[name]["person_b"]:
                self._drop("relations", name)       # two of the upload who are one here
        while loop := self._loop():
            one_of(LOOP, None, loop)
        while True:
            of: dict[str, list[str]] = {}
            for name, r in relations.items():
                if r["type"] == "parent":
                    of.setdefault(r["person_b"], []).append(name)
            crowd = next(((child, new) for child, names in sorted(of.items()) if len(names) > 2
                          and (new := [n for n in names if n in self.came["relations"]])), None)
            if crowd is None:
                return
            one_of(PARENTS, *crowd)

    def _loop(self) -> list[str] | None:
        """The relations of the upload in a circle of parents. One that was here before is not theirs."""
        down: dict[str, list[tuple[str, str]]] = {}
        for name, r in self.records["relations"].items():
            if r["type"] == "parent":
                down.setdefault(r["person_a"], []).append((r["person_b"], name))
        for name in sorted(self.came["relations"]):
            r = self.records["relations"][name]
            if r["type"] != "parent":
                continue
            came_by: dict[str, tuple[str, str]] = {}
            todo = [r["person_b"]]
            while todo:
                person = todo.pop()
                if person == r["person_a"]:
                    around = [name]
                    while person != r["person_b"]:
                        person, by = came_by[person]
                        around.append(by)
                    return [n for n in around if n in self.came["relations"]]
                for child, by in down.get(person, ()):
                    if child not in came_by and child != r["person_b"]:
                        came_by[child] = (person, by)
                        todo.append(child)
        return None

    # --- people without a connection ---

    def _ask_alone(self) -> None:
        new = self.came["persons"]
        near = _near(self.records["relations"].values())
        undecided = {p for q in self.questions if q.answer is None and q.kind != DIFFERS
                     for p in (q.person, *(o[end] for o in q.options for end in ("parent", "child")))}
        left = set(new)
        while left:
            together, todo = set(), [min(left)]
            while todo:
                person = todo.pop()
                if person not in together:
                    together.add(person)
                    todo += [other for _, other in near.get(person, ())]
            left -= together
            if together - new:
                continue
            real = [p for p in together if not self.records["persons"][p]["is_placeholder"]]
            if not real:
                for person in together:
                    self._drop("persons", person)
            elif not together & undecided:
                self._ask_whose(sorted(together), real)

    def _ask_whose(self, together: list[str], real: list[str]) -> None:
        relations = [r for n, r in self.records["relations"].items() if n in self.came["relations"]]

        def age(person: str) -> tuple:
            year = _year(self.records["persons"][person]["birth_date"])
            return len(_parents(relations, person)), year is None, year or 0, person
        head = min(real, key=age)       # somebody without parents, so that they can be given one
        says = ("skip", "keep", "parent", "spouse") + (("child",) if len(_parents(relations, head)) < 2 else ())
        question = Question(ALONE, head, others=[p for p in together if p != head and p in real], says=says)
        said = self._ask(question)
        if said == "skip":
            self._leave_out(set(together))
        elif isinstance(said, dict):
            (how, other), = said.items()
            a, b = (other, head) if how == "child" else (head, other)
            name = str(uuid.uuid5(_RELATION_IDS, f"{how}/{head}/{other}"))
            kind = "spouse" if how == "spouse" else "parent"
            record = {f.name: None for f in TABLES["relations"].fields} | {"type": kind, "person_a": a, "person_b": b}
            row = {column: None for f in TABLES["relations"].fields for column in f.columns}
            self.records["relations"][name] = record
            self.rows["relations"][name] = row | {"id": 0, "stable_id": name, "type": kind}
            self.came["relations"].add(name)

    def _leave_out(self, people: set[str]) -> None:
        """With them goes what is only about them: a photo or an event of nobody else says who it was."""
        about: dict[tuple[str, str], set[str]] = {}
        for through, owner in (("faces", "image"), ("event_persons", "event"), ("document_persons", "document"),
                               ("citations", "source")):
            for r in self.records[through].values():
                if r["person"]:
                    about.setdefault((TABLES[through][owner].to, r[owner]), set()).add(r["person"])
        for (kind, name), whom in about.items():
            if name in self.came[kind] and whom <= people:
                self._drop(kind, name)
        for person in people:
            self._drop("persons", person)

    def _drop(self, kind: str, name: str) -> None:
        if name in self.came[kind]:
            self.came[kind].discard(name)
            del self.records[kind][name], self.rows[kind][name]
            self.seen.get(kind, {}).pop(name, None)

    def _tidy(self) -> None:
        """What cannot be without something that was left out goes too, the rest points at nobody."""
        def gone(key: c.Key) -> bool:
            return key[1] not in self.records[key[0]]
        again = True
        while again:
            again = False
            for kind in KINDS:
                for name in list(self.came[kind]):
                    if any(hold == REQUIRED and gone(to) for _, hold, to in c.references(kind, self.records[kind][name])):
                        self._drop(kind, name)
                        again = True
        for kind in KINDS:
            for name, record in self.records[kind].items():
                if record is not self.here.records[kind].get(name):
                    self.records[kind][name] = c.emptied(kind, record, gone)

    # --- dates that cannot be ---

    def _ask_dates(self) -> None:
        for person in sorted(self.records["persons"]):
            while found := self._out_of_order(person):
                self._ask_date(person, *found)
        for name in sorted(self.records["relations"]):
            while name in self.records["relations"] and (found := self._not_a_parent(name)):
                self._ask_date(*found, relation=name)

    def _theirs(self, person: str, f: str) -> bool:
        """Whether this value comes with the upload."""
        value = self.records["persons"][person][f]
        return value is not None and (person in self.came["persons"] or value != self.here.records["persons"][person][f])

    def _out_of_order(self, person: str) -> tuple[str, str] | None:
        record = self.records["persons"][person]
        days = [(f, d) for f in _LIFE if (d := c.date_columns(record[f])[0]) and is_day(d)]
        for f, d in days:
            if d[:4] > str(self.today.year) and self._theirs(person, f):
                return f, "future"
        for i, (f, first) in enumerate(days):
            for later, then in days[i + 1:]:
                n = min(len(first), len(then))
                if first[:n] > then[:n]:
                    wrong = later if self._theirs(person, later) else f if self._theirs(person, f) else None
                    if wrong:
                        return wrong, f"{later}<{f}"
        return None

    def _not_a_parent(self, name: str) -> tuple[str, str | None, str] | None:
        r = self.records["relations"][name]
        parent, child = r["person_a"], r["person_b"]
        if r["type"] != "parent":
            return None
        people = self.records["persons"]
        born, died, of = (_year(people[p][f]) for p, f in ((parent, "birth_date"), (parent, "death_date"), (child, "birth_date")))
        if of is None:
            return None
        if born is not None and of < born + YOUNGEST_PARENT:
            why, dates = "too_young", ((child, "birth_date"), (parent, "birth_date"))
        elif died is not None and of > died + 1:
            why, dates = "after_death", ((child, "birth_date"), (parent, "death_date"))
        else:
            return None
        for person, f in dates:
            if self._theirs(person, f):
                return person, f, why
        return (child, None, why) if name in self.came["relations"] else None

    def _ask_date(self, person: str, f: str | None, why: str, relation: str | None = None) -> None:
        r = self.records["relations"][relation] if relation else None
        new = relation in self.came["relations"]
        options = [{"relation": relation, "parent": r["person_a"], "child": r["person_b"]}] if r else []
        said = self._ask(Question(IMPOSSIBLE, person, field=f, theirs=f and self.records["persons"][person][f],
                                  why=why, options=options, says=(("empty", "date") if f else ()) + ((relation,) if new else ())))
        if said == relation and new or f is None:
            self._drop("relations", relation)
            return
        old = self.here.records["persons"].get(person)
        self._set("persons", person, f, said["date"] if isinstance(said, dict) else old and old[f])

    # --- the result ---

    def _tree(self) -> Tree:
        numbers = {}
        for kind in KINDS:
            known = self.here.numbers[kind]
            numbers[kind] = {n: known[n] for n in self.records[kind] if n in known}
            highest = max((n for n in known.values() if n), default=0)
            for i, name in enumerate(sorted(self.came[kind]), 1):
                numbers[kind][name] = highest + i
        there = {number: self._to("persons", name) for name, number in self.upload.numbers["persons"].items()}
        for name in self.came["documents"]:
            row = self.rows["documents"][name]
            self.rows["documents"][name] = {**row, "person_id": numbers["persons"].get(there.get(row["person_id"]))}
        return Tree(self.records, numbers, self.rows)


def _pair(r: Record) -> tuple:
    a, b = r["person_a"], r["person_b"]
    return r["type"], *((a, b) if r["type"] == "parent" else sorted((a, b)))


def _short(value: Any) -> str:
    return c._digest(value)[:12]
