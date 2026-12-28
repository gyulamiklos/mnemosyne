"""What the administrator decides about a submitted draft, and how it is told to a person.

A decision is one step: it says for every change whether it is taken, and then the draft is over.
It carries the `version` of what was shown. If live or the draft has become something else since,
in another window or by another administrator, nothing happens and the page has to load again.
"""

import hashlib
import json
import sqlite3
from contextlib import closing
from typing import Any, Iterable, Iterator

from backend import photo_date, positions, tree_apply, tree_compare as compare
from backend.tree_compare import KINDS, NAMED, REQUIRED, TABLES, Item, Record, Tree

from . import access, accounts, drafts, history, live
from .database import transaction
from .submissions import Refused

ACCEPTED, PARTLY, REJECTED = "accepted", "partly accepted", "rejected"
DECIDED = (ACCEPTED, PARTLY, REJECTED)
MOST_PEOPLE = 12        # shown with one change

# What tells a record from others of its kind. Persons are in `Words._person`.
SHOWN = {
    "relations": ("type", "person_a", "person_b"), "images": ("exif_date", "given_date"), "faces": ("person", "image"),
    "events": ("event_type", "title", "date", "place"), "event_persons": ("event", "person"),
    "event_images": ("event", "image"), "document_types": ("label",), "documents": ("title", "doc_type", "date"),
    "document_files": ("document", "filename"), "document_persons": ("document", "person"),
    "document_images": ("document", "image"), "document_notes": ("document", "title"),
    "person_notes": ("person", "title"), "sources": ("title", "source_type"), "citations": ("source", "person", "fact"),
}
NAMES = ("title", "last_name", "first_name", "middle_name", "nickname")


class Words:
    """Says who and what the ids in some trees are, looking in the first tree first.

    A tree comes with the id by which the page can ask for its pictures (`project`).
    """

    def __init__(self, *trees: tuple[str, Tree]):
        self.trees = trees
        self._near: dict[str, dict[str, dict[str, list[str]]]] = {}
        self._portraits: dict[str, dict[str, str]] = {}
        self._people: dict[tuple[str, str], list[str]] | None = None

    def _where(self, kind: str, name: str) -> tuple[str, Tree] | None:
        return next(((project, t) for project, t in self.trees if name in t.records[kind]), None)

    def brief(self, kind: str, name: str) -> dict | None:
        found = self._where(kind, name)
        if found is None:
            return None
        project, tree = found
        record = tree.records[kind][name]
        out = {"kind": kind, "key": name, "project": project, "number": tree.numbers[kind].get(name)}
        if kind == "persons":
            return out | self._person(record)
        return out | {f: self.value(kind, f, record[f]) for f in SHOWN[kind]}

    def values(self, kind: str, name: str, fields: Iterable[str]) -> dict[str, Any]:
        record = self._where(kind, name)[1].records[kind][name]
        return {f: self.value(kind, f, record[f]) for f in fields}

    def value(self, kind: str, field: str, value: Any) -> Any:
        f = TABLES[kind][field]
        if value is not None and f.to:
            return self.brief(f.to, value)
        return drafts.with_numbers(value, [t for _, t in self.trees])

    @staticmethod
    def _person(record: Record) -> dict:
        """The name in its parts, and what tells them from a namesake."""
        if record["is_placeholder"]:
            return {"is_placeholder": True}
        years = {f"{when}_year": compare.date_columns(record[f"{when}_date"])[1] for when in ("birth", "death")}
        return {"is_placeholder": False, "name": record["name"] or next(iter(compare.display_names(record)), None),
                **{f: record[f] for f in NAMES}, "sex": record["sex"], **years, "birth_place": record["birth_place"],
                "occupation": positions.main(record["occupation"])}

    def card(self, person: str) -> dict | None:
        """A person with a portrait and close relatives."""
        found = self._where("persons", person)
        if found is None:
            return None
        project, tree = found
        face = self._faces(project, tree).get(person)
        near = self._family(project, tree).get(person, {})
        return self.brief("persons", person) | {
            "portrait": {"project": project, "number": tree.numbers["faces"][face]} if face else None,
            "family": {kind: [self.brief("persons", p) for p in near.get(kind, ())]
                       for kind in ("parents", "spouses", "children", "siblings")}}

    def _faces(self, project: str, tree: Tree) -> dict[str, str]:
        if project not in self._portraits:
            best = self._portraits[project] = {}
            # The latest photo, as `home.faces_of` has it.
            taken = {name: photo_date.text(row) or "" for name, row in tree.rows["images"].items()}
            faces = tree.records["faces"]
            for name in sorted(faces, key=lambda n: (taken.get(faces[n]["image"], ""), -tree.numbers["faces"][n])):
                face = faces[name]
                if face["person"] and not face["dismissed"]:
                    best[face["person"]] = name
        return self._portraits[project]

    def _family(self, project: str, tree: Tree) -> dict[str, dict[str, list[str]]]:
        if project in self._near:
            return self._near[project]
        near = self._near[project] = {p: {k: [] for k in ("parents", "spouses", "children", "siblings")}
                                      for p in tree.records["persons"]}

        def add(person: str, kind: str, other: str) -> None:
            if other != person and other not in near[person][kind]:
                near[person][kind].append(other)
        for r in tree.records["relations"].values():
            a, b = r["person_a"], r["person_b"]
            for person, kind, other in (((a, "children", b), (b, "parents", a)) if r["type"] == "parent" else
                                        ((a, f"{r['type']}s", b), (b, f"{r['type']}s", a))):
                add(person, kind, other)
        for person, mine in near.items():
            for parent in mine["parents"]:
                for child in near[parent]["children"]:
                    add(person, "siblings", child)

        def age(person: str) -> tuple:
            year = compare.date_columns(tree.records["persons"][person]["birth_date"])[1]
            return year is None, year or 0, person
        for mine in near.values():
            for some in mine.values():
                some.sort(key=age)
        return near

    def people(self, kind: str, name: str) -> list[str]:
        """Whom a record concerns, in any of the trees."""
        if kind == "persons":
            return [name]
        if self._people is None:
            self._people = {}
            for _, tree in self.trees:
                for through, owner in (("event_persons", "event"), ("document_persons", "document"),
                                       ("faces", "image"), ("citations", "source")):
                    for record in tree.records[through].values():
                        if record["person"]:
                            self._people.setdefault((TABLES[through][owner].to, record[owner]), []).append(record["person"])
        out = list(self._people.get((kind, name), ()))
        for _, tree in self.trees:
            record = tree.records[kind].get(name)
            for _, hold, (to, target) in compare.references(kind, record) if record else ():
                if to == "persons" and hold != NAMED:
                    out.append(target)
                elif to in ("events", "documents", "images") and hold == REQUIRED:
                    out += self.people(to, target)
        return list(dict.fromkeys(out))[:MOST_PEOPLE]

    def belongs_to(self, kind: str, name: str) -> tuple[str, str]:
        """The record under which a change is shown: a person where there is one."""
        found = self._where(kind, name)
        record = found[1].records[kind][name] if found else {}
        for owner, to in (("event", "events"), ("document", "documents"), ("person", "persons"), ("image", "images")):
            if kind not in ("persons", "sources") and record.get(owner):
                return to, record[owner]
        if kind == "relations" and record:
            # Whoever comes is shown with whom they belong to; otherwise the child, or the first.
            ends = (record["person_b"], record["person_a"])
            settled = self.trees[-1][1].records["persons"]
            return "persons", next((p for p in ends if p not in settled), ends[0 if record["type"] == "parent" else 1])
        return kind, name


# --- what there is to decide -----------------------------------------------------------

def submitted(conn: sqlite3.Connection, proposal_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM drafts WHERE id = ? AND state <> 'draft'", (proposal_id,)).fetchone()
    if row is None:
        raise Refused(404, "Not found")
    if row["state"] != drafts.SUBMITTED:
        raise Refused(409, f"This is {row['state']} already")
    return row


def version(draft: sqlite3.Row, items: Iterable[Item]) -> str:
    """Of what is shown. An item's id is made of all its values, also the one in live."""
    said = [draft["id"], draft["tree_id"], draft["submitted_at"], sorted((i.id, i.conflict, i.needs) for i in items)]
    return hashlib.sha256(json.dumps(said).encode()).hexdigest()[:32]


def shown(tree: drafts.Access, draft: sqlite3.Row) -> dict:
    v = drafts.versions(tree.data_dir, draft, tree.live_id)
    items = v.against_live()
    words = Words((draft["tree_id"], v.draft), (tree.live_id, v.live), (draft["base_id"], v.base))
    told = _told(items, v, words)
    if any(i.conflict for i in items):
        tell_direct(tree)
    since = _entries_since(tree.conn, draft["created_at"])
    for said in told["items"]:
        if said["conflict"]:
            said["live_by"] = _who_changed(since, said)
    return {"version": version(draft, items), **told}


def own(tree: drafts.Access, draft: sqlite3.Row) -> dict:
    """What an editor has changed, told to themselves as the administrator will read it."""
    v = drafts.versions(tree.data_dir, draft, tree.live_id)
    # They may ask for pictures of their draft and of live, not of the copy it was made from.
    words = Words((draft["tree_id"], v.draft), (tree.live_id, v.live), (draft["base_id"], v.base))
    return _told(v.own(), v, words, in_live=False)


def _entries_since(conn: sqlite3.Connection, at: int) -> list[dict]:
    """What a review has made live, the latest first."""
    return [{"what": row["what"], "proposed_by": json.loads(row["proposed_by"]), "items": json.loads(row["items"])}
            for row in conn.execute("SELECT * FROM history WHERE at >= ? ORDER BY number DESC", (at,))]


def _who_changed(entries: list[dict], said: dict) -> dict | None:
    """Whose value stands in live in a conflict: `names` of whoever proposed it or wrote it straight into
    the tree, or `direct` if no entry says so, which was an administrator before those had any. None if it cannot be
    told: after going back, and for a deletion, where the change may be in any field."""
    if said["field"] is None and said["action"] != compare.RESTORED:
        return None
    key, now = said["record"]["key"], without_addresses(said["live"])
    for entry in entries:
        if entry["what"] == history.BACK:
            return None
        for one in entry["items"]:
            if entry["what"] == history.CONTRIBUTIONS:
                sent = one["payload"]
                if one["kind"] == "correction" and (sent.get("person"), sent.get("field")) == (key, said["field"]):
                    return {"names": [one["author"]]} if one["suggested_value"] == now else {"direct": True}
            elif said["action"] == compare.RESTORED:
                if any(gone["key"] == key for gone in (one["record"], *one["along"])) and one["action"] == compare.DELETED:
                    return {"names": entry["proposed_by"]}
            elif (one["record"]["key"], one["field"]) == (key, said["field"]):
                chosen = one["decision"]
                value = chosen["value"] if isinstance(chosen, dict) else one["after"]
                return {"names": entry["proposed_by"]} if value == now else {"direct": True}
    return {"direct": True}


def _told(items: list[Item], v: drafts.Versions, words: Words, in_live: bool = True) -> dict:
    told, groups, people = [], {}, {}
    for item, said in zip(items, drafts.described(items, v, in_live, refer=words.brief)):
        about = words.people(item.kind, item.record)
        for person in about:
            people.setdefault(person, None)
        told.append(said | {"record": words.brief(item.kind, item.record), "conflict": item.conflict,
                            "needs": list(item.needs), "people": about})
        groups.setdefault(words.belongs_to(item.kind, item.record), []).append(item.id)
    in_order = sorted(groups, key=lambda key: KINDS.index(key[0]))
    return {"items": told, "people": {p: words.card(p) for p in people},
            "groups": [{"about": words.brief(*key), "items": groups[key]} for key in in_order]}


def without_addresses(value: Any) -> Any:
    """For what is kept after the decision: the trees will be gone and the numbers mean nothing."""
    if isinstance(value, dict):
        return {k: without_addresses(v) for k, v in value.items() if k not in ("project", "number", "portrait")}
    return [without_addresses(v) for v in value] if isinstance(value, list) else value


# --- deciding --------------------------------------------------------------------------
# `live.changing` must be held by the caller (`Access.alone`).

HOW = {"accept": compare.TAKE, "refuse": compare.MINE, "draft": compare.THEIRS, "live": compare.MINE}


def decide(tree: drafts.Access, proposal_id: str, seen: str, choices: dict[str, Any], rest: str | None,
           answer: str | None) -> str:
    """`choices` says for a change "accept" or "refuse", and for a conflict "draft", "live" or
    {"value": …}; `rest` is for all it does not name. The answer is the new state."""
    draft = submitted(tree.conn, proposal_id)
    v = drafts.versions(tree.data_dir, draft, tree.live_id)
    items = v.against_live()
    if seen != version(draft, items):
        raise Refused(409, history.CHANGED_SINCE)
    if unknown := set(choices) - {i.id for i in items}:
        raise drafts.NotSettled([compare.Refused(i, compare.OUTDATED) for i in sorted(unknown)])
    choices = drafts.check_own_values(items, choices)
    says = {i.id: choices.get(i.id, rest) for i in items}
    if open_ := [i.id for i in items if says[i.id] is None or i.conflict and says[i.id] == "accept"]:
        raise drafts.NotSettled([compare.Refused(i, compare.UNDECIDED) for i in open_])
    how = {i: HOW[said] if isinstance(said, str) else said for i, said in says.items()}
    taken = {i for i, said in how.items() if said != compare.MINE}
    words = Words((draft["tree_id"], v.draft), (tree.live_id, v.live), (draft["base_id"], v.base))
    told = without_addresses(_told(items, v, words))
    for said in told["items"]:
        said["decision"] = says[said["id"]]
    # A third value is not what was proposed, so it makes the whole "partly accepted".
    state = (ACCEPTED if all(said in (compare.TAKE, compare.THEIRS) for said in how.values()) and rest != "refuse"
             else PARTLY if taken else REJECTED)

    def close() -> None:
        _close(tree, draft, state, answer, told)
    if not taken:
        with transaction(tree.conn):
            close()
    else:
        with history.copied(tree.data_dir, tree.live_id) as new_id:
            with closing(live.opened(live.tree_folder(tree.data_dir, new_id) / live.DB_NAME)) as db:
                outcome = tree_apply.apply(db, v.base, v.draft, how, tree_apply.Files(live.files_folder(tree.data_dir)))
            if outcome.refused:
                raise drafts.NotSettled(outcome.refused)
            history.go_live(tree.conn, tree.live_id, new_id, history.PROPOSAL, tree.account_id,
                            proposed_by=[author(tree.conn, draft)["name"]],
                            items=[said for said in told["items"] if said["id"] in taken], also=close)
    tidy(tree)
    return state


def publish(tree: drafts.Access, message: str | None, choices: dict[str, Any]) -> bool:
    """The draft of an editor who `publishes` goes live, with an entry in the history like any other.
    Where live has another value by now they say themselves which one stays (`choices`, as in
    `drafts.bring_up_to_date`; NotSettled until all are named). False if it does not go together with
    the tree in another way: then it waits for an administrator."""
    draft = tree.own()
    if any(i.conflict for i in drafts.versions(tree.data_dir, draft, tree.live_id).against_live()):
        drafts.bring_up_to_date(tree.conn, tree.data_dir, draft, tree.live_id, choices)
        draft = tree.own()
        if not drafts.versions(tree.data_dir, draft, tree.live_id).own():       # live stays in everything
            drafts.discard(tree.conn, tree.data_dir, draft)
            return True
    drafts.submit(tree.conn, draft, message)
    try:
        draft = tree.own()
        items = drafts.versions(tree.data_dir, draft, tree.live_id).against_live()
        decide(tree, draft["id"], version(draft, items), {}, "accept", None)
    except drafts.NotSettled:
        return False
    return True


def conflicts(tree: drafts.Access, draft: sqlite3.Row) -> dict:
    """What `publish` asks first, told as the review tells it."""
    told = shown(tree, draft)
    return told | {"items": [i for i in told["items"] if i["conflict"]]}


def tell_direct(tree: drafts.Access) -> None:
    """Writes down what the administrators' own work has changed: the state before it beside the one
    before the next entry, or beside live. `live.changing` must be held."""
    rows = tree.conn.execute("SELECT id, was, kept, direct, LEAD(was) OVER (ORDER BY number) AS next FROM history ORDER BY number").fetchall()
    for row in rows:
        if row["direct"] != 1:
            continue
        after_id, items = row["next"] or tree.live_id, []
        if row["kept"]:
            before = drafts.read(tree.data_dir, row["was"])
            v = drafts.Versions(before, drafts.read(tree.data_dir, after_id, before), before)
            told = _told(v.against_live(), v, Words((after_id, v.draft), (row["was"], v.live)))
            items = [said | {"decision": "accept"} for said in without_addresses(told)["items"]]
        tree.conn.execute("UPDATE history SET items = ?, direct = ? WHERE id = ?",
                          (json.dumps(items, ensure_ascii=False), 2 if row["next"] else 1, row["id"]))


def tidy(tree: drafts.Access) -> None:
    """After a new entry. What is let go of has been told before."""
    tell_direct(tree)
    history.tidy(tree.conn, tree.data_dir, tree.trees)


def reject(tree: drafts.Access, proposal_id: str, seen: str, answer: str | None) -> str:
    return decide(tree, proposal_id, seen, {}, "refuse", answer)


def give_back(tree: drafts.Access, proposal_id: str, seen: str, answer: str) -> None:
    """The editor goes on in the same draft."""
    draft = submitted(tree.conn, proposal_id)
    if seen != version(draft, drafts.versions(tree.data_dir, draft, tree.live_id).against_live()):
        raise Refused(409, history.CHANGED_SINCE)
    with transaction(tree.conn):
        if accounts.by_id(tree.conn, draft["account_id"]) is None:
            raise Refused(409, "Whoever sent this is no longer a member and could not work on it. Accept or reject it")
        _mark(tree, draft, "state = 'returned', answer = ?", answer)


def _close(tree: drafts.Access, draft: sqlite3.Row, state: str, answer: str | None, told: dict) -> None:
    _mark(tree, draft, "state = ?, answer = ?, decision = ?, tree_id = NULL, base_id = NULL",
          state, answer, json.dumps(told, ensure_ascii=False))


def _mark(tree: drafts.Access, draft: sqlite3.Row, what: str, *values: Any) -> None:
    if not tree.conn.execute(f"UPDATE drafts SET {what}, decided_at = ?, decided_by = ? WHERE id = ? AND state = 'submitted'",
                             (*values, access.now(), tree.account_id, draft["id"])).rowcount:
        raise Refused(409, history.CHANGED_SINCE)


# --- lists -----------------------------------------------------------------------------

def author(conn: sqlite3.Connection, draft: sqlite3.Row) -> sqlite3.Row:
    """Also somebody who has been removed since."""
    return conn.execute("SELECT name, person FROM accounts WHERE id = ?", (draft["account_id"],)).fetchone()


def decided_by(conn: sqlite3.Connection, account_id: str) -> Iterator[sqlite3.Row]:
    """An editor's own proposals that are over, the latest first."""
    yield from conn.execute("""SELECT * FROM drafts WHERE account_id = ? AND decision IS NOT NULL
                               ORDER BY decided_at DESC, rowid DESC""", (account_id,))
