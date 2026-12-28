"""Whether one object goes with a share profile, and why.

The one place that answers it. The counts of the editor, the review, the archive and the
package for the hub all read this answer, so they cannot disagree. The tables of rows, and
the reasons behind their order, are in `docs/specs/2026-12-26-share-profiles.md`; the row
numbers in the comments are theirs.

`share_filter.py` still says who is selected and `privacy.held_back` what is private. Like
those two, this module takes plain rows and imports no FastAPI and no ORM.

Two principles settle the hard cases. Staying at home is decided for things to come as well,
sending only for things seen. And doubt stays at home: whatever waits for an answer does not go.
"""

import json
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable, Iterable, NamedTuple, Optional

from . import photo_date, privacy, share_filter
from .places import fold, place_parts, split_levels

GO, STAY, WAIT = "go", "stay", "wait"
KINDS = ("persons", "images", "documents", "events", "notes")

# In the rules a client gets, this says that the record rules in them are all the decisions made
# by hand. Rules that come back with it replace those decisions; rules without it only add to them.
COMPLETE = "records"

# What can speak against a photo or a document. Of several the first one is the reason shown.
SIGNALS = ("outsider", "private_event", "household", "unknown", "burst", "screenshot", "undated")
BURST_SECONDS, BURST_ALIKE = 60, 12     # of the 64 bits of a dHash
PERIOD_KINDS = ("images", "documents", "events")

_SCREENSHOT = re.compile(r"screen[ _-]?shot|screen[ _-]?capture|kepernyo(kep|foto|felvetel)")

_DOC_LINK = re.compile(r"\]\(#doc-([\d,]+)\)")


class Verdict(NamedTuple):
    answer: str
    reason: str
    ref: Any = None         # {"kind", "id"} of the event, document or person, or the standing answer


class LostStay(ValueError):
    """An entry of "stays at home" that cannot be followed. Ignoring it would send what somebody
    wanted to keep, so nothing is sent until it is removed or put right."""

    def __init__(self, index: int, entry: Any, why: str):
        super().__init__(f"Entry {index + 1} of what stays at home cannot be followed: {why}")
        self.index, self.entry = index, entry


# ── the rows ──────────────────────────────────────────────────────────────────

@dataclass
class Data:
    persons: list[dict]
    relations: list[dict]
    images: dict[int, dict]
    documents: dict[int, dict]
    events: dict[int, dict]
    notes: dict[int, dict]
    roots: dict[int, str]                       # id → stable id
    faces: list[tuple[int, int, bool]]          # image, cluster, dismissed
    clusters: dict[int, int]                    # named ones: id → person
    held: privacy.HeldBack
    document_persons: list[tuple[int, int]]
    event_persons: list[tuple[int, int]]
    event_images: list[tuple[int, int]]
    document_images: list[tuple[int, int]]
    source_documents: dict[int, int]            # source → the document it was made from
    citations: list[tuple[int, int, Optional[int]]]     # source, person, relation
    note_citations: list[tuple[int, int]]       # source, note
    event_citations: list[tuple[int, int]]      # source, event
    # Faces that were not dismissed: image, cluster, height in the photo, certainty of the detector.
    portraits: list[tuple[int, Optional[int], float, float]] = field(default_factory=list)


def load(rows: Callable[[str], Iterable[Any]]) -> Data:
    """Read what `decide` needs. `rows` runs a SELECT. No face embeddings: they are most of a database."""
    def table(columns: str, name: str) -> list[dict]:
        names = [c.strip() for c in columns.split(",")]
        return [dict(zip(names, r)) for r in rows(f"SELECT {columns} FROM {name}")]

    def by_id(columns: str, name: str) -> dict[int, dict]:
        return {r["id"]: r for r in table(columns, name)}

    def pairs(sql: str) -> list[tuple]:
        return [tuple(r) for r in rows(sql)]

    def height(bbox: str) -> float:
        try:
            _, top, _, bottom = json.loads(bbox)
            return abs(float(bottom) - float(top))
        except (TypeError, ValueError):
            return 0.0

    return Data(
        persons=table("id, stable_id, last_name, birth_year, birth_date, christening_year, christening_date, "
                      "death_year, death_date, burial_year, burial_date", "persons"),
        relations=table("id, person_a_id, person_b_id, type", "relations"),
        images=by_id("id, stable_id, content_hash, duplicate_of, exif_date, given_date, root_id, rel_path, meta_json, phash", "images"),
        documents=by_id("id, stable_id, person_id, date, year", "documents"),
        events=by_id("id, stable_id, date, year, place, description", "events"),
        notes=by_id("id, stable_id, person_id", "person_notes"),
        roots=dict(pairs("SELECT id, stable_id FROM library_roots")),
        faces=pairs("SELECT image_id, cluster_id, dismissed FROM faces WHERE cluster_id IS NOT NULL"),
        clusters=dict(pairs("SELECT id, person_id FROM clusters WHERE person_id IS NOT NULL AND label != -1")),
        held=privacy.held_back(rows),
        document_persons=pairs("SELECT document_id, person_id FROM document_persons"),
        event_persons=pairs("SELECT event_id, person_id FROM event_persons"),
        event_images=pairs("SELECT event_id, image_id FROM event_images"),
        document_images=pairs("SELECT document_id, image_id FROM document_images"),
        source_documents=dict(pairs("SELECT id, document_id FROM sources WHERE document_id IS NOT NULL")),
        citations=pairs("SELECT source_id, person_id, relation_id FROM citations"),
        note_citations=pairs("SELECT source_id, note_id FROM note_citations WHERE source_id IS NOT NULL"),
        event_citations=pairs("SELECT source_id, event_id FROM event_description_citations WHERE source_id IS NOT NULL"),
        portraits=[(image, cluster, height(bbox), score or 0.0) for image, cluster, bbox, score in rows(
            "SELECT image_id, cluster_id, bbox_json, det_score FROM faces WHERE dismissed IS NULL OR dismissed = 0")],
    )


# ── decisions about single records ────────────────────────────────────────────

def split_records(rules: dict | None) -> tuple[dict, dict[str, list[int]], dict[str, list[int]]]:
    """(the other rules, always, never): the rules that name single records by number, taken out.

    That is how a profile kept its decisions before `share_decisions`, and how rules that are not
    saved yet still say them.
    """
    rest = {k: v for k, v in (rules or {}).items() if k != COMPLETE}
    found: dict[str, dict[str, list[int]]] = {"include": {}, "exclude": {}}
    for side, into in found.items():
        others = []
        for rule in rest.get(side) or []:
            kind = rule.get("rule")
            whole_person = side == "exclude" and kind == share_filter.PERSONS_KIND \
                and share_filter._rule_kinds(rule) == [share_filter.PERSONS_KIND]
            if kind not in share_filter.RECORD_RULES and not whole_person:
                others.append(rule)
            elif not (side == "include" and kind == "notes"):     # a note follows its person
                ids = into.setdefault(kind, [])
                ids += [i for i in map(int, rule.get("ids") or []) if i not in ids]
        if side in rest:
            rest[side] = others
    return rest, found["include"], found["exclude"]


def join_records(rules: dict, always: dict[str, list[int]], never: dict[str, list[int]]) -> dict:
    """The other way round, for a client that shows the decisions among the rules."""
    out = {**rules, COMPLETE: "all"}
    for side, decided in (("include", always), ("exclude", never)):
        rows = [{"rule": kind, "ids": decided[kind]} for kind in ("persons", "documents", "events", "images", "notes")
                if decided.get(kind)]
        if rows:
            out[side] = [*(rules.get(side) or []), *rows]
    return out


@dataclass
class _Marks:
    never: dict[str, set[int]] = field(default_factory=lambda: {k: set() for k in KINDS})
    hand: dict[str, set[int]] = field(default_factory=lambda: {k: set() for k in KINDS})
    group: dict[str, set[int]] = field(default_factory=lambda: {k: set() for k in KINDS})


def _marks(data: Data, rules: dict, decisions: Iterable[dict]) -> _Marks:
    rows = {"persons": {p["id"]: p for p in data.persons}, "images": data.images, "documents": data.documents,
            "events": data.events, "notes": data.notes}
    number = {k: {r["stable_id"]: i for i, r in rows[k].items() if r["stable_id"]} for k in KINDS}
    of_hash: dict[str, set[int]] = {}
    for i, r in data.images.items():
        if r["content_hash"]:
            of_hash.setdefault(r["content_hash"], set()).add(i)

    marks = _Marks()
    for d in decisions:
        kind = d["kind"]
        if kind not in KINDS:
            continue
        here = number[kind].get(d["stable_id"])
        ids = {here} - {None}
        if d["answer"] == "never":
            # The same file under another row, or scanned in again after it was deleted.
            if kind == "images" and d.get("content_hash"):
                ids |= of_hash.get(d["content_hash"], set())
            marks.never[kind] |= ids
        elif kind != "notes":
            (marks.group if d.get("source") == "group" else marks.hand)[kind].update(ids)
    _, always, never = split_records(rules)
    for kind, ids in never.items():
        marks.never[kind] |= set(ids) & rows[kind].keys()
    for kind, ids in always.items():
        marks.hand[kind] |= set(ids) & rows[kind].keys()
    return marks


# ── what stays at home ────────────────────────────────────────────────────────

@dataclass
class _Standing:
    entry: dict
    kinds: tuple[str, ...]
    keeps: Callable[[str, dict], bool]      # (kind, row)


def _years(row: dict) -> set[int]:
    """The years a record says it is from; empty when it does not say."""
    out = {int(row["year"])} if row.get("year") not in (None, "") else set()
    return out | set(photo_date.years(photo_date.text(row) if "exif_date" in row else str(row.get("date") or "")))


def _path_parts(path: str) -> list[str]:
    # Without accents and case, as everywhere a name is compared. Two folders that differ only in
    # that both stay, which is the safe way round.
    return [fold(p) for p in re.split(r"[\\/]", path) if p]


def _place_levels(raw: Any) -> tuple[list[str], list[str]]:
    """(house number or street, the levels from the settlement up)."""
    parts = place_parts(raw if isinstance(raw, str) else None)
    return [fold(parts["detail"])] if parts["detail"] else [], [fold(p) for p in split_levels(parts["canonical"])]


def _covers(place: tuple[list[str], list[str]], other: tuple[list[str], list[str]]) -> bool:
    """`other` lies in `place`, or is the same one written with fewer levels above it."""
    whole, there = place[0] + place[1], other[0] + other[1]
    n = len(whole)
    return any(there[i:i + n] == whole for i in range(len(there) - n + 1)) \
        or bool(other[1]) and place[1][:len(other[1])] == other[1] and place[0] in ([], other[0])


def standing(data: Data, rules: dict) -> list[_Standing]:
    """The entries of `rules.stay`, ready to ask. Raises `LostStay` for one that means nothing here."""
    entries = (rules or {}).get("stay")
    if entries is None:
        return []
    if not isinstance(entries, list):
        raise LostStay(0, entries, "it is not a list")
    return [_standing(data, i, e) for i, e in enumerate(entries)]


def _standing(data: Data, index: int, entry: Any) -> _Standing:
    def lost(why: str) -> LostStay:
        return LostStay(index, entry, why)

    if not isinstance(entry, dict):
        raise lost("it is unknown")
    by = entry.get("by")
    if by == "folder":
        root = next((i for i, sid in data.roots.items() if sid and sid == entry.get("root")), None)
        if root is None or not isinstance(entry.get("path", ""), str):
            raise lost("its photo folder is not in the project any more")
        path = _path_parts(entry.get("path") or "")

        def inside(row: dict) -> bool:
            return row["root_id"] == root and _path_parts(row["rel_path"] or "")[:-1][:len(path)] == path
        if path and not any(inside(r) for r in data.images.values()):
            raise lost("there is no photo in the folder any more")
        # A photo whose folder is not known yet could be in it.
        return _Standing(entry, ("images",), lambda _k, row: row["root_id"] is None or inside(row))
    if by == "period":
        kinds = entry.get("kinds", list(PERIOD_KINDS))
        try:
            first, last = (None if entry.get(k) in (None, "") else int(entry[k]) for k in ("from", "to"))
        except (TypeError, ValueError):
            raise lost("its years are not numbers") from None
        if not isinstance(kinds, list) or not kinds or set(kinds) - set(PERIOD_KINDS):
            raise lost("it names an unknown kind of record")
        if first is None and last is None or None not in (first, last) and first > last:
            raise lost("it has no years")
        return _Standing(entry, tuple(kinds), lambda _k, row: any(
            (first is None or y >= first) and (last is None or y <= last) for y in _years(row)))
    if by == "place":
        place = _place_levels(entry.get("value"))
        if not any(place) or not any(_covers(place, _place_levels(e["place"])) for e in data.events.values()):
            raise lost("no event is at that place any more")
        return _Standing(entry, ("events",), lambda _k, row: _covers(place, _place_levels(row["place"])))
    if by == "photos_with":
        person = next((p["id"] for p in data.persons if p["stable_id"] and p["stable_id"] == entry.get("person")), None)
        if person is None:
            raise lost("the person is not in the project any more")
        shown = {image for image, cluster, _ in data.faces if data.clusters.get(cluster) == person}
        return _Standing(entry, ("images",), lambda _k, row: row["id"] in shown)
    raise lost("it is unknown")


def replace_person(rules: Any, old: str, new: str) -> Any:
    """The rules with one person's `stable_id` in `stay` turned into another's, for a merge."""
    if not isinstance(rules, dict) or not isinstance(rules.get("stay"), list):
        return rules
    return {**rules, "stay": [{**e, "person": new} if isinstance(e, dict) and e.get("person") == old else e
                              for e in rules["stay"]]}


# ── who ───────────────────────────────────────────────────────────────────────

@dataclass
class People:
    selected: set[int]              # chosen by the rules or by hand, private ones included
    redacted: set[int]              # go as a name only
    effective: set[int]             # whose own material goes
    strips: dict[str, set[int]]     # who goes without one kind of material
    photo_people: set[int] | None   # whose photos go, when the profile narrows it
    placeholders: set[int]
    open: set[int]                  # go under their own name
    policy: str
    living: int                     # how many the rules choose who may be alive
    verdicts: dict[int, Verdict]

    def bearers(self, kind: str) -> set[int]:
        """Whose material of this kind goes."""
        out = self.effective - self.strips.get(kind, set())
        return out & self.photo_people if kind == "images" and self.photo_people is not None else out


def _people(data: Data, rules: dict, options: dict, marks: _Marks, pulled: dict[str, set[int]],
            proband: int | None) -> People:
    never, always = marks.never["persons"], marks.hand["persons"] | marks.group["persons"]
    rest, _, _ = split_records(rules)
    excluded = share_filter._excluded_ids(share_filter.Tree(data.persons, data.relations), rest, proband)
    # As a rule, so that nobody kept at home comes back as somebody's spouse or parent.
    rest["exclude"] = [*(rest.get("exclude") or []), {"rule": "persons", "ids": sorted(never)}]
    selected = share_filter.resolve_person_set(data.persons, data.relations, rest, proband) | (always - never)

    policy = options.get("living_policy", "redact")
    if policy not in share_filter.LIVING_POLICIES:
        policy = "redact"
    lifespan = int(options.get("lifespan_years") or share_filter.DEFAULT_LIFESPAN_YEARS)
    alive = share_filter.living_ids(data.persons, lifespan)
    chosen_alive = len(selected & alive)
    living = alive if policy != "include" else set()
    if policy == "exclude":
        selected -= living
    redacted = selected & living if policy == "redact" else set()
    strips = {kind: ids & (selected - redacted) for kind, ids in share_filter.resolve_content_strips(
        data.persons, data.relations, rest, proband).items()}
    photo_people = share_filter.resolve_photo_people(
        data.persons, data.relations, options, selected - redacted - strips["images"])

    held, foreign = data.held.persons, pulled.get("persons", set())
    here = selected - foreign
    open_people = here - held
    placeholders = privacy.placeholder_ids(here & held, open_people, _pairs(data, pulled))

    def judge(p: int) -> Verdict:
        if p in held:                                                           # 1
            return Verdict(GO, "placeholder") if p in placeholders else Verdict(STAY, "private")
        if p in foreign:                                                        # 2
            return Verdict(STAY, "pulled")
        if p in never:                                                          # 3
            return Verdict(STAY, "never")
        if policy == "exclude" and p in living:                                 # 4
            return Verdict(STAY, "living")
        if p in always:                                                         # 5
            return Verdict(GO, "always")
        if p in excluded:                                                       # 6
            return Verdict(STAY, "rule")
        return Verdict(GO, "rule") if p in selected else Verdict(STAY, "nobody")    # 7, 8

    return People(selected, redacted, here - redacted - held, strips, photo_people, placeholders, open_people,
                  policy, chosen_alive, {p["id"]: judge(p["id"]) for p in data.persons})


def _pairs(data: Data, pulled: dict[str, set[int]]) -> list[tuple[int, int]]:
    """The relations that may go, as pairs of people."""
    gone = data.held.relations | pulled.get("relations", set())
    return [(r["person_a_id"], r["person_b_id"]) for r in data.relations if r["id"] not in gone]


# ── everything ────────────────────────────────────────────────────────────────

@dataclass
class Decided:
    people: People
    verdicts: dict[str, dict[int, Verdict]]
    always: dict[str, set[int]]     # brought along by a word on the record, whoever's it is
    never: dict[str, set[int]]
    counts: dict[str, int]
    spoken: dict[str, dict[int, dict[str, Any]]]    # of what waits: every signal that speaks against it
    same: dict[int, int]            # photo → one number for all copies of the picture
    cited: dict[int, set]           # document → what that goes cites it: an event, or None for the rest

    def ids(self, kind: str, answer: str = GO) -> set[int]:
        return {i for i, v in self.verdicts[kind].items() if v.answer == answer}

    def reasons(self, kind: str, answer: str = STAY) -> dict[str, int]:
        return dict(Counter(v.reason for v in self.verdicts[kind].values() if v.answer == answer))


def _copies(images: dict[int, dict]) -> dict[int, int]:
    """Which photos are the same picture: {id: one id for all of them}."""
    group = {i: i for i in images}

    def root(i: int) -> int:
        while group[i] != i:
            group[i] = group[group[i]]
            i = group[i]
        return i

    first: dict[str, int] = {}
    for i, row in images.items():
        if row["duplicate_of"] in group:
            group[root(i)] = root(row["duplicate_of"])
        if row["content_hash"]:
            group[root(i)] = root(first.setdefault(row["content_hash"], i))
    return {i: root(i) for i in images}


def papers_of_events(data: Data) -> dict[int, set[int]]:
    """The documents of each event: those its description cites or links to."""
    out: dict[int, set[int]] = {}
    for source, event in data.event_citations:
        if document := data.source_documents.get(source):
            out.setdefault(event, set()).add(document)
    for event, row in data.events.items():
        for m in _DOC_LINK.finditer(row["description"] or ""):
            out.setdefault(event, set()).update(int(i) for i in m[1].split(",") if i)
    return out


# ── signals ───────────────────────────────────────────────────────────────────

def _unknown(data: Data) -> set[int]:
    """Photos with at least two more unnamed faces than named ones. Faces less than half as high as
    the largest are people in the background."""
    faces: dict[int, list[tuple[float, bool]]] = {}
    for image, cluster, height, _ in data.portraits:
        faces.setdefault(image, []).append((height, cluster in data.clusters))
    out = set()
    for image, there in faces.items():
        least = max(h for h, _ in there) / 2
        near = [named for h, named in there if h >= least]
        if near.count(False) >= near.count(True) + 2:
            out.add(image)
    return out


def _household(data: Data, proband: int | None) -> set[int]:
    if proband is None or not any(p["id"] == proband for p in data.persons):
        return set()
    tree = share_filter.Tree(data.persons, data.relations)
    couple = {proband} | tree.spouses.get(proband, set())
    return couple.union(*(tree.children.get(p, ()) for p in couple))


def _bursts(data: Data, same: dict[int, int], named: dict[int, set[int]]) -> set[int]:
    """Photos taken within a minute of a better one that looks alike."""
    score: Counter = Counter()
    for image, _, _, certain in data.portraits:
        score[image] += certain
    taken = []
    for image, row in data.images.items():
        try:
            when = datetime.fromisoformat(said) if row.get("phash") is not None and (said := photo_date.text(row)) else None
        except ValueError:
            continue
        # Midnight is a day without a time: a scan, or a clock that was never set.
        if when and (when.hour, when.minute, when.second) != (0, 0, 0):
            taken.append((when.replace(tzinfo=None), image, row["phash"] & 0xFFFFFFFFFFFFFFFF))
    taken.sort()
    rank = {image: (len(named.get(image, ())), score[image], -image) for _, image, _ in taken}
    out, first = set(), 0
    for n, (when, image, look) in enumerate(taken):
        while (when - taken[first][0]).total_seconds() > BURST_SECONDS:
            first += 1
        for _, other, its in taken[first:n]:
            if same[image] != same[other] and (look ^ its).bit_count() <= BURST_ALIKE:
                out.add(min(image, other, key=rank.__getitem__))
    return out


def _is_screenshot(row: dict) -> bool:
    try:
        meta = json.loads(row.get("meta_json") or "{}")
    except ValueError:
        meta = {}
    if isinstance(meta, dict) and (meta.get("make") or meta.get("model")):
        return False
    name = fold((_path_parts(row["rel_path"] or "") or [""])[-1])
    return name.endswith(".png") or bool(_SCREENSHOT.search(name))


def _ref(kind: str, number: int) -> dict:
    return {"kind": kind, "id": number}


def decide(data: Data, rules: dict | None, options: dict | None, decisions: Iterable[dict] = (),
           pulled: dict[str, Iterable[int]] | None = None, proband: int | None = None, *,
           as_before: bool = False, bare: frozenset[int] = frozenset()) -> Decided:
    """The answer for every person, photo, document, event and note.

    `decisions` are rows of `share_decisions` that count here: the profile's, and those of any
    profile. `pulled` is what came from somebody else's branch and was not ticked, by table.
    Raises `LostStay`. `as_before` leaves out what was new when events began to take their photos
    along, to say what changed for a profile from before that; nothing is ever sent by it.
    `bare` is for its own second round: events already found to have no photo left.
    """
    rules, options = rules or {}, options or {}
    pulled = {k: set(v) for k, v in (pulled or {}).items()}
    marks = _marks(data, rules, decisions)
    keeps = standing(data, rules)
    people = _people(data, rules, options, marks, pulled, proband)
    held = data.held

    def kept_by(kind: str, row: dict) -> dict | None:
        return next((s.entry for s in keeps if kind in s.kinds and s.keeps(kind, row)), None)

    def standing_verdict(entry: dict) -> Verdict:
        return Verdict(STAY, entry["by"], entry)

    has_period = {k: next((s.entry for s in keeps if s.entry["by"] == "period" and k in s.kinds), None)
                  for k in PERIOD_KINDS}

    def ask(signal: str) -> str:
        if signal == "undated":
            return "ask"
        if rules.get("ask") is None:    # from before there were signals, or told not to ask
            return "send"
        said = rules["ask"].get(signal) if isinstance(rules["ask"], dict) else None
        return said if said in ("send", "stay") else "ask"

    def signalled(spoken: dict[str, Any]) -> Verdict | None:
        """Row 10: `spoken` are the signals that speak against it, each with what it is about."""
        answers = {s: ask(s) for s in spoken}
        for wanted, answer in (("stay", STAY), ("ask", WAIT)):
            for signal in SIGNALS:
                if answers.get(signal) == wanted:
                    return Verdict(answer, signal, spoken[signal])
        return None

    def first_rows(kind: str, number: int, held_ids: set[int], table: str | None = None) -> Verdict | None:
        """Rows 1 to 4, the same for everything that is not a person."""
        if number in held_ids:
            return Verdict(STAY, "private")
        if number in pulled.get(table or kind, ()):
            return Verdict(STAY, "pulled")
        if not options.get(f"include_{kind}", True):
            return Verdict(STAY, "off")
        if number in marks.never[kind]:
            return Verdict(STAY, "never")
        return None

    def with_people(links: Iterable[tuple[int, int]]) -> dict[int, set[int]]:
        out: dict[int, set[int]] = {}
        for one, person in links:
            out.setdefault(one, set()).add(person)
        return out

    verdicts: dict[str, dict[int, Verdict]] = {"persons": people.verdicts}
    against: dict[str, dict[int, dict[str, Any]]] = {"images": {}, "documents": {}}

    def row_10(kind: str, number: int, spoken: dict[str, Any]) -> Verdict | None:
        verdict = signalled(spoken)
        if verdict and verdict.answer == WAIT:
            against[kind][number] = {s: spoken[s] for s in SIGNALS if s in spoken and ask(s) == "ask"}
        return verdict

    outsiders = {p for p, v in people.verdicts.items() if v.answer != GO or v.reason == "placeholder"}

    # ── events ──
    present, bearers = with_people(data.event_persons), people.bearers("events")
    left_out_events: set[int] = set()

    def judge_event(number: int, row: dict) -> Verdict:
        always = number in marks.hand["events"] or number in marks.group["events"]
        entry = kept_by("events", row) or (has_period["events"] if not _years(row) else None)
        # Left out is a matter of its own: an event that is private too, or of a kind that is
        # switched off, still keeps its photos at home.
        if number in marks.never["events"] or entry and not always:
            left_out_events.add(number)
        if first := first_rows("events", number, held.events):
            return first
        if always:                                                              # 5
            return Verdict(GO, "always")
        if entry:                                                               # 6
            return standing_verdict(entry)
        here = present.get(number, set()) & bearers
        if not here:                                                            # 7
            return Verdict(STAY, "nobody")
        return Verdict(STAY, "no_photo") if number in bare else Verdict(GO, "person", _ref("persons", min(here)))   # 8, 9

    verdicts["events"] = {i: judge_event(i, r) for i, r in data.events.items()}

    # ── notes ──
    writers = people.bearers("notes")
    verdicts["notes"] = {
        i: first_rows("notes", i, held.notes, "person_notes")
        or (Verdict(GO, "person", _ref("persons", r["person_id"])) if r["person_id"] in writers else Verdict(STAY, "nobody"))
        for i, r in data.notes.items()}

    # ── documents ──
    of_events: dict[int, int] = {}      # document → a left-out event it belongs to
    cited: dict[int, set] = {}          # documents that something that goes cites
    for event, papers in papers_of_events(data).items():
        if event in left_out_events:
            for document in papers:
                of_events.setdefault(document, event)
    if options.get("include_sources", True):
        for source, event in data.event_citations:
            document = data.source_documents.get(source)
            if document and source not in held.sources and event not in left_out_events and verdicts["events"][event].answer == GO:
                cited.setdefault(document, set()).add(event)
        ends = {r["id"]: (r["person_a_id"], r["person_b_id"]) for r in data.relations}
        pulled_relations = pulled.get("relations", ())
        for source, person, relation in data.citations:
            if source in held.sources:
                continue
            if relation is not None and (relation in held.relations or relation in pulled_relations):
                continue
            if person in people.effective and all(p in people.effective for p in ends.get(relation, ())):
                cited.setdefault(data.source_documents.get(source), set()).add(None)
        for source, note in data.note_citations:
            if source not in held.sources and verdicts["notes"][note].answer == GO:
                cited.setdefault(data.source_documents.get(source), set()).add(None)

    linked = with_people([*data.document_persons, *((i, r["person_id"]) for i, r in data.documents.items() if r["person_id"])])
    owners = people.bearers("documents")
    left_out_documents: set[int] = set()

    def judge_document(number: int, row: dict) -> Verdict:
        hand = number in marks.hand["documents"]
        event = None if number in cited or as_before else of_events.get(number)
        entry = kept_by("documents", row)
        if number in marks.never["documents"] or (event or entry) and not hand:
            left_out_documents.add(number)
        if first := first_rows("documents", number, held.documents):
            return first
        if hand:                                                                # 5
            return Verdict(GO, "always")
        if event:                                                               # 6
            return Verdict(STAY, "event", _ref("events", event))
        if entry:                                                               # 7
            return standing_verdict(entry)
        if number in marks.group["documents"]:                                  # 8
            return Verdict(GO, "group")
        here = linked.get(number, set()) & owners
        if not here:                                                            # 9
            return Verdict(STAY, "nobody")
        spoken: dict[str, Any] = {}
        if strangers := linked[number] & outsiders:
            spoken["outsider"] = sorted(strangers)
        if has_period["documents"] and not _years(row):
            spoken["undated"] = None
        return row_10("documents", number, spoken) or Verdict(GO, "person", _ref("persons", min(here)))    # 10, 11

    verdicts["documents"] = {i: judge_document(i, r) for i, r in data.documents.items()}

    # ── photos ──
    sitters = people.bearers("images")
    brings: dict[int, set[int]] = {}        # who brings the photo along
    named: dict[int, set[int]] = {}         # who is named on it
    for image, cluster, dismissed in data.faces:
        person = data.clusters.get(cluster)
        if person is None:
            continue
        if person in sitters and cluster not in held.clusters:
            brings.setdefault(image, set()).add(person)
        if not dismissed:
            named.setdefault(image, set()).add(person)

    same = _copies(data.images)
    never: set[int] = set()                 # these five are about all copies together
    kept: dict[int, Verdict] = {}
    standing_kept: dict[int, Verdict] = {}
    shown: dict[int, set[int]] = {}
    undated: set[int] = set()
    for event, image in data.event_images:
        if event in left_out_events and image in same:
            kept.setdefault(same[image], Verdict(STAY, "event", _ref("events", event)))
    for document, image in data.document_images:
        if document in left_out_documents and image in same:
            kept.setdefault(same[image], Verdict(STAY, "document", _ref("documents", document)))
    for image, row in data.images.items():
        picture = same[image]
        if image in marks.never["images"]:
            never.add(picture)
        if entry := kept_by("images", row):
            standing_kept.setdefault(picture, standing_verdict(entry))
        shown.setdefault(picture, set()).update(named.get(image, ()))
        if not _years(row):
            undated.add(picture)

    unknown, bursts, private_events, screenshots = set(), set(), {}, set()
    household: set[int] = set()
    elsewhere: set[int] = set()             # pictures from an event that goes with somebody not of the household
    if rules.get("ask") is not None:
        unknown = {same[i] for i in _unknown(data) if i in same}
        bursts = _bursts(data, same, named)
        screenshots = {same[i] for i, row in data.images.items() if _is_screenshot(row)}
        household = _household(data, proband)
        if people.open <= household:
            household = set()
        for event, image in data.event_images:
            if image not in same:
                continue
            if event in held.events:
                private_events.setdefault(same[image], event)
            if verdicts["events"][event].answer == GO and present.get(event, set()) - household:
                elsewhere.add(same[image])

    def judge_image(number: int) -> Verdict:
        picture = same[number]
        if first := first_rows("images", number, held.images):                  # 1 to 4
            return first
        if picture in never and not as_before:
            return Verdict(STAY, "never")
        if number in marks.hand["images"]:                                      # 5
            return Verdict(GO, "always")
        if picture in kept and not as_before:                                   # 6
            return kept[picture]
        if picture in standing_kept:                                            # 7
            return standing_kept[picture]
        if number in marks.group["images"]:                                     # 8
            return Verdict(GO, "group")
        here = brings.get(number)
        if not here:                                                            # 9
            return Verdict(STAY, "nobody")
        spoken: dict[str, Any] = {}
        if strangers := shown[picture] & outsiders:
            spoken["outsider"] = sorted(strangers)
        if picture in private_events:
            spoken["private_event"] = _ref("events", private_events[picture])
        if shown[picture] and shown[picture] <= household and picture not in elsewhere:
            spoken["household"] = None
        for signal, found in (("unknown", picture in unknown), ("burst", number in bursts), ("screenshot", picture in screenshots)):
            if found:
                spoken[signal] = None
        if has_period["images"] and picture in undated:
            spoken["undated"] = None
        return row_10("images", number, spoken) or Verdict(GO, "person", _ref("persons", min(here)))   # 10, 11

    verdicts["images"] = {i: judge_image(i) for i in data.images}

    # ── events whose photos all stay ──
    # Only the rules' own choice is taken back, and not in a profile that sends no photos at all.
    if options.get("include_images", True) and not as_before:
        answers: dict[int, set[str]] = {}
        for event, image in data.event_images:
            if image in verdicts["images"]:
                answers.setdefault(event, set()).add(verdicts["images"][image].answer)
        emptied = {e for e, said in answers.items() if GO not in said and verdicts["events"][e].reason == "person"}
        for event in emptied:
            verdicts["events"][event] = Verdict(STAY, "no_photo")
        for document in [d for d, by in cited.items() if by & emptied]:
            cited[document] -= emptied
            if not cited[document]:
                del cited[document]
                if document in of_events:       # nothing holds it against its left-out event any more
                    return decide(data, rules, options, decisions, pulled, proband, bare=bare | emptied)

    going = {kind: {i for i, v in verdicts[kind].items() if v.answer == GO} for kind in KINDS}
    travelling = people.open | people.placeholders
    return Decided(
        people, verdicts,
        always={k: (marks.hand[k] | marks.group[k]) & going[k] for k in KINDS}, never=marks.never,
        counts={
            "persons": len(travelling), "placeholders": len(people.placeholders),
            "redacted": len(people.open - people.effective),
            "relations": sum(1 for a, b in _pairs(data, pulled) if a in travelling and b in travelling),
            "documents": len(going["documents"]), "events": len(going["events"]),
            "notes": len(going["notes"]), "images": len(going["images"]),
        }, spoken=against, same=same, cited=cited)
