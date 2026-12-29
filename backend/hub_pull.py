"""Taking over what somebody else published: download, compare, apply.

What is new or different is worked out by `pull_compare.py` and shown to the user; what they
choose is applied by `merge_import.execute_merge`, the same code a ZIP goes through, and is
undone by the same undo. This module only connects the two: it reads both sides, translates
between the ids over there and the ids here, and remembers what came from where.

The hub's live tree is taken home the same way, with a key of one's own (`Live`). What is more
there, since it goes in both directions and may delete, is in `hub_home.py`.
"""

import json
import os
import re
import shutil
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from hub import package_format as fmt
from . import export_utils, gedcom_import, hub_home, merge_import, photo_date, positions, pull_compare
from .hub_client import Branch, HubError, Live
from .hub_sync import Job, building
from .pull_compare import KINDS, PHOTO_DATES, Version

PULL_DIR = "hub-pulls"
RESERVE_BYTES = 512 * 2**20

pulling = Job("hub-pull", building)


class Pull:
    """One downloaded package that waits for the user's choices."""

    def __init__(self, project_id: str, folder: Path, manifest: dict):
        self.token = uuid.uuid4().hex
        self.project_id, self.folder, self.manifest = project_id, folder, manifest
        self.data: dict = {}
        self.received: Version = {}
        self.known: dict[str, dict[str, str]] = {}
        self.alike: dict[str, dict[str, str]] = {}
        self.rows: dict[str, dict[str, dict]] = {}
        # What `hub_links` and `hub_pulls` know it by. The live tree is not the published branch.
        self.key: str = manifest["branch_id"]
        self.side: hub_home.Side | None = None      # only of the live tree

    def ids(self, kind: str) -> dict[str, int]:
        return {r["stable_id"]: r["id"] for r in self.data[kind]}


waiting: Pull | None = None     # one at a time, like the screen


def _open(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


# ── download ──────────────────────────────────────────────────────────────────

def _download(project_dir: Path, branch: Branch | Live, branch_id: str, progress) -> tuple[Path, dict]:
    """The package, checked and unpacked. Raises `HubError`, and then keeps nothing."""
    progress("connecting", 0, 0)
    info = branch.info()
    if info["id"] != branch_id:
        raise HubError("The hub answered with another branch")
    base = project_dir / PULL_DIR
    shutil.rmtree(base, ignore_errors=True)      # what an earlier, unfinished pull left
    folder = base / branch_id
    folder.mkdir(parents=True)

    def need_space(size: int) -> None:
        if shutil.disk_usage(folder).free < size + RESERVE_BYTES:
            raise HubError("There is not enough free space on this disk")

    archive, size = folder / "package.zip", 0
    try:
        with branch.open("package", timeout=120) as answer, open(archive, "wb") as out:
            announced = info["bytes"] if "bytes" in info else int(answer.headers["Content-Length"] or 0)
            need_space(2 * announced)
            # What the hub announced, and the ZIP's own bookkeeping.
            limit = announced * 11 // 10 + 64 * 2**20
            while chunk := answer.read(2**18):
                size += len(chunk)
                if size > limit:
                    raise HubError("The package is larger than the hub said")
                out.write(chunk)
                progress("receiving", size, announced)
        manifest = fmt.unpack(archive, folder / "content", branch_id, limit, need_space)
    except BaseException as error:
        shutil.rmtree(base, ignore_errors=True)
        if isinstance(error, fmt.PackageError):
            raise HubError(f"The package arrived damaged: {error}") from error
        if isinstance(error, (OSError, EOFError, ValueError)) or type(error).__module__ == "http.client":
            raise HubError(f"The download broke off: {error}") from error
        raise
    archive.unlink()
    # `read_zip_db` tells a package from a project export by it.
    (folder / "content" / fmt.MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
    return folder / "content", manifest


# ── reading both sides ────────────────────────────────────────────────────────

def local_rows(conn: sqlite3.Connection) -> dict[str, list[dict]]:
    rows = {t: [dict(r) for r in conn.execute(f"SELECT * FROM {t}")] for t in (
        "persons", "relations", "documents", "document_persons", "events", "event_persons",
        "event_images", "document_images", "person_notes", "sources", "images")}
    positions.told_by(conn, rows["persons"])
    rows["clusters"] = [dict(r) for r in conn.execute(
        "SELECT id, person_id FROM clusters WHERE label != -1 AND person_id IS NOT NULL")]
    rows["faces"] = [dict(r) for r in conn.execute(
        "SELECT f.image_id, f.cluster_id FROM faces f JOIN clusters c ON c.id = f.cluster_id "
        "WHERE c.label != -1 AND c.person_id IS NOT NULL")]
    return rows


def body_reader(folder: Path):
    def read(document: dict) -> str | None:
        path = folder / (document.get("stored_name") or "-")
        return path.read_text(encoding="utf-8", errors="replace") if path.is_file() else None
    return read


def _fill_hashes(conn: sqlite3.Connection, progress) -> None:
    """A photo that was never hashed could not be recognised, and would be saved twice."""
    missing = [r for r in conn.execute("SELECT id, path FROM images WHERE content_hash IS NULL")
               if os.path.isfile(r["path"])]
    for number, row in enumerate(missing):
        progress("hashing", number, len(missing))
        conn.execute("UPDATE images SET content_hash = ? WHERE id = ?",
                     (export_utils._sha256_file(Path(row["path"])), row["id"]))
        conn.commit()


def _links(conn: sqlite3.Connection, branch_id: str) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    for r in conn.execute("SELECT kind, remote_id, local_id FROM hub_links WHERE branch_id = ?", (branch_id,)):
        out.setdefault(r["kind"], {})[r["remote_id"]] = r["local_id"]
    return out


# ── pull ──────────────────────────────────────────────────────────────────────

def pull(project_id: str, project_dir: Path, branch: Branch | Live, branch_id: str, progress,
         kept: "hub_home.KeptHome | Callable[[], hub_home.KeptHome] | None" = None) -> dict:
    """Download and compare. Changes nothing but missing content hashes; returns what the
    screen shows. The live tree is compared in both directions, and with nothing private;
    `kept` is what the user keeps at home besides."""
    global waiting
    waiting = None
    folder, manifest = _download(project_dir, branch, branch_id, progress)
    here = Pull(project_id, folder, manifest)
    if isinstance(branch, Live):
        here.key = hub_home.key_of(branch_id)
    db_path = project_dir / "photo_organizer.db"
    export_utils.ensure_stable_ids(db_path)
    conn = _open(db_path)
    try:
        _fill_hashes(conn, progress)
        progress("comparing", 0, 0)
        rows = local_rows(conn)
        links = _links(conn, here.key)
        last = conn.execute("SELECT * FROM hub_pulls WHERE branch_id = ?", (here.key,)).fetchone()
    finally:
        conn.close()

    if isinstance(branch, Live):
        here.side = hub_home.read_side(project_dir)
        resolved = kept() if callable(kept) else kept
        here.side.kept = resolved or here.side.kept
        rows, local = here.side.rows, here.side.local
    else:
        local = pull_compare.describe(rows, body_reader(project_dir / "documents"))
    here.data = merge_import.read_zip_db(folder)
    read_body = body_reader(folder / "documents")
    here.received = pull_compare.describe(here.data, read_body)
    raw_base = json.loads(last["received_json"]) if last else None
    private, still_there = 0, None
    if here.side:
        private, still_there = hub_home.set_aside(here.side, here.data, here.received, raw_base, links)
        here.received = pull_compare.describe(here.data, read_body)
    seen = raw_base["persons"] if raw_base else {}

    persons = pull_compare.match_persons({**seen, **here.received["persons"]}, local["persons"], links.get("persons", {}))
    previews = _previews(here.data, rows, persons)
    # Guesses, only for people who are neither known nor seen before.
    suggested = {s: g for s, g in previews.items()
                 if g["row"]["suggested_match"] and s not in persons and s not in seen}
    guessed = {s: g["stable_id"] for s, g in suggested.items() if g["row"]["action"] == "merge"}
    everybody = {**persons, **guessed}
    documents = {**{s: s for s in here.received["documents"]}, **links.get("documents", {})}

    base = pull_compare.translate(raw_base, everybody, documents) if raw_base else None
    incoming = pull_compare.translate(here.received, everybody, documents)
    here.known, here.alike = pull_compare.match_records(base, incoming, local, links, everybody)
    same = {k: {**here.known[k], **here.alike.get(k, {})} for k in KINDS}
    here.known["persons"] = persons
    here.alike["persons"] = guessed
    found = pull_compare.compare(base, local, incoming, same)

    # A guess is shown even if nothing differs: the user confirms who it is.
    listed = {r["id"]: r for r in found["persons"]}
    for sid, g in suggested.items():
        row = listed.setdefault(sid, {"id": sid, "status": "new", "changes": []})
        row |= {"status": "new", "local_id": None, "match": g["stable_id"], "person": g["row"], "changes": pull_compare.changes(
            "persons", None, local["persons"][g["stable_id"]], incoming["persons"][sid], set())}
    for sid, row in listed.items():
        if row["status"] != "gone":
            row.setdefault("person", {**previews[sid]["row"], "suggested_match": None, "merge_with_id": None,
                                      "action": "skip" if row["status"] == "left_out" else "create"})
    found["persons"] = list(listed.values())
    if here.side:
        hub_home.both_ways(here.side, found, base, incoming, same)

    here.rows = {k: {r["id"]: r for r in found[k]} for k in KINDS}
    waiting = here
    shown = _shown(here, incoming, local, found, last)
    if not here.side:
        return shown
    return shown | {"home": True, "private": private, "still_there": still_there, "kept_by": here.side.kept.profile, "kept_lost": here.side.kept.lost,
                    "kept_names": len(here.side.kept.names & local["persons"].keys())}


def _previews(data: dict, rows: dict, persons: dict[str, str]) -> dict[str, dict]:
    """What the merge preview says of everybody: `{id over there: {row, stable_id}}`, the
    latter being whom it takes them for here."""
    there = {here: sid for sid, here in persons.items()}
    existing = [{**p, "stable_id": there.get(p["stable_id"], p["stable_id"])} for p in rows["persons"]]
    own = {p["id"]: p["stable_id"] for p in rows["persons"]}
    sid_of = {p["id"]: p["stable_id"] for p in data["persons"]}
    out = {}
    for row in merge_import.build_merge_preview(data, existing, rows["relations"]):
        sid, match = sid_of[row["incoming_id"]], row["suggested_match"]
        out[sid] = {"row": row, "stable_id": match and own[match["id"]]}
    return out


def _plain(value: Any) -> Any:
    return re.sub(r"@?\[([^\]]*)\]\(#(?:pid|people|doc)-[\w,-]+\)", r"\1", value) if isinstance(value, str) else value


def introduced(people: set[str], versions: list[Version], person: Callable[[str], dict | None]) -> tuple[dict, list]:
    """What tells these people apart on the screen: names and years, and their close relations."""
    family = {(r["type"], r["person_a"], r["person_b"]) for version in versions
              for r in version["relations"].values() if people & {r["person_a"], r["person_b"]}}
    names = {}
    for sid in people.union(*((a, b) for _, a, b in family)):
        if p := person(sid):
            names[sid] = {k: p.get(k) for k in ("name", "title", "last_name", "first_name", "middle_name",
                                                "birth_date", "birth_place", "death_date", "occupation",
                                                "is_placeholder")}
            names[sid]["occupation"] = positions.main(names[sid]["occupation"])
    return names, sorted(f for f in family if f[1] and f[2])


def _shown(here: Pull, incoming: Version, local: Version, found: dict, last) -> dict:
    """What the screen gets. People stand as ids, with `names` to put in their place and
    `family`, their close relations on either side, to tell them apart by."""
    out: dict[str, list[dict]] = {}
    mentioned: set[str] = set()
    for kind in KINDS:
        out[kind] = []
        for row in found[kind]:
            record = (local[kind][row["local_id"]] if row["status"] in ("gone", "only_here", "mine")
                      else incoming[kind][row["id"]])
            people = record.get("people") or [p for p in (
                record.get("person"), record.get("person_a"), record.get("person_b")) if p]
            shown = {"id": row["id"], "status": row["status"], "people": people,
                     "label": _plain(record.get("title")) or record.get("filename") or "", "type": record.get("type"),
                     "date": record.get("date") or record.get("marriage_year") or photo_date.text({f: record.get(f) for f in PHOTO_DATES}),
                     "changes": [{**c, **{k: _plain(c[k]) for k in ("base", "mine", "theirs")}}
                                 for c in row["changes"]]} | {k: row[k] for k in hub_home.SHOWN if k in row}
            for a in shown.get("along", ()):
                a["label"] = _plain(a["label"]) or ""
                mentioned.update(a["people"])
            if kind == "persons":
                shown |= {"person": row.get("person"), "people": [row.get("match") or row.get("local_id") or row["id"]]}
            mentioned.update(shown["people"])
            for c in row["changes"]:
                if c["field"] == pull_compare.SET_FIELD:
                    mentioned.update(c["theirs"])
                elif c["field"] == hub_home.PEOPLE_HERE:
                    mentioned.update(c["mine"])
            out[kind].append(shown)
    arrived = {here.alike["persons"].get(s) or here.known["persons"].get(s, s): r
               for s, r in incoming["persons"].items()}
    names, family = introduced(mentioned, [local, incoming], lambda sid: local["persons"].get(sid) or arrived.get(sid))
    return {"token": here.token, "branch_id": here.manifest["branch_id"], "title": here.manifest["title"],
            "published_at": here.manifest["published_at"], "first": last is None,
            "last_pulled_at": last and last["pulled_at"], "names": names, "family": family,
            "records": out}


def thumbnail(token: str, photo_id: str) -> Path | None:
    if waiting is None or waiting.token != token or photo_id not in waiting.received["images"]:
        return None
    return waiting.folder / "thumbs" / f"{photo_id}.jpg"


# ── apply ─────────────────────────────────────────────────────────────────────

def _decisions(here: Pull, chosen: dict, local_ids: dict[str, dict[str, int]]) -> tuple[list[dict], dict]:
    """The user's choices in the words of `execute_merge`. Anything that was not offered is
    ignored, so a stale or made-up choice cannot change a record."""
    def fields(kind: str, sid: str) -> list[str]:
        offered = {c["field"] for c in here.rows[kind].get(sid, {}).get("changes", ())}
        return [f for f in (chosen.get("fields") or {}).get(kind, {}).get(sid, ())
                if f in offered and f in pull_compare.FIELDS[kind]]

    people = chosen.get("persons") or {}
    decisions, overruled, brought_back = [], False, set()
    for p in here.data["persons"]:
        sid = p["stable_id"]
        row = here.rows["persons"].get(sid)
        known = here.known["persons"].get(sid)
        offered = row and row["status"] in ("new", "left_out")
        wish = people.get(sid) if offered else None
        out = {"incoming_id": p["id"], "action": "skip"}
        if offered and known:                           # the person behind a "?" that is here
            if wish == "create":
                out |= {"action": "merge", "merge_with_id": local_ids["persons"][known]}
        elif known:
            out |= {"action": "merge", "merge_with_id": local_ids["persons"][known], "fields": fields("persons", sid)}
        elif wish == "merge" and row["person"]["suggested_match"]:
            out |= {"action": "merge", "merge_with_id": row["person"]["suggested_match"]["id"],
                    "fields": fields("persons", sid)}
        elif wish == "create":
            out["action"] = "create"
        default = "merge" if sid in here.alike["persons"] else None
        overruled |= default == "merge" and wish != "merge"
        overruled |= default is None and wish == "merge"
        if row and row["status"] == "left_out" and wish == "create":
            brought_back.add(p["id"])
        decisions.append(out)

    plan: dict[str, dict] = {"known": {}, "create": {}, "fields": {}, "were_on": {}}
    for kind in KINDS:
        if kind == "persons":
            continue
        ids = here.ids(kind)
        # Alike in content was judged with the suggested people. With others the merge looks again.
        known = here.known[kind] if overruled else {**here.known[kind], **here.alike[kind]}
        plan["known"][kind] = {ids[s]: local_ids[kind][h] for s, h in known.items() if s in ids}
        offered = {s for s, r in here.rows[kind].items() if r["status"] in ("new", "left_out")}
        plan["create"][kind] = {ids[s] for s in (chosen.get("take") or {}).get(kind, ()) if s in offered}
        if overruled:
            plan["create"][kind] |= {ids[s] for s in here.alike[kind]}
        plan["fields"][kind] = {ids[s]: f for s in here.rows[kind] if s in ids and (f := fields(kind, s))}
    # Who was on a photo last time, and who is on it by now: see `_Choices.corrects`.
    numbers = local_ids["persons"]
    for sid, number in here.ids("images").items():
        for c in here.rows["images"].get(sid, {}).get("changes", ()):
            if c["field"] == pull_compare.SET_FIELD and c["base"]:
                before = {numbers.get(p) for p in c["base"]}
                plan["were_on"][number] = (before, before | {numbers.get(p) for p in c["mine"] or ()})
    plan["photos_are_asked"] = here.side is not None
    # Somebody taken after all comes with their place in the family.
    plan["create"]["relations"] |= {
        r["id"] for r in here.data["relations"] if {r["person_a_id"], r["person_b_id"]} & brought_back}
    return decisions, plan


def apply(project_id: str, project_dir: Path, token: str, chosen: dict, progress,
          home: "hub_home.Tools | None" = None) -> dict:
    """Take over what was chosen, and remember this package as what the next one is compared
    with. Undone as a whole if anything fails. `home` is needed for the live tree."""
    global waiting
    here = waiting
    if here is None or here.token != token or here.project_id != project_id:
        raise HubError("This comparison is out of date. Look at the branch again")
    db_path, docs_dir, branch_id = project_dir / "photo_organizer.db", project_dir / "documents", here.key
    more: dict = {}
    if here.side:
        # First, because the network is what fails: then nothing has changed on either side.
        more = hub_home.send(here, project_dir, chosen, home, progress)
        more["copy"] = str(copy := hub_home.keep_copy(project_dir))
    progress("applying", 0, 0)
    conn = _open(db_path)
    try:
        before = {t: [dict(r) for r in conn.execute(f"SELECT * FROM {t} WHERE branch_id = ?", (branch_id,))]
                  for t in ("hub_links", "hub_pulls")}
        local_ids = {k: dict(conn.execute(f"SELECT stable_id, id FROM {k} WHERE stable_id IS NOT NULL").fetchall())
                     for k in KINDS}
    finally:
        conn.close()
    try:
        decisions, plan = _decisions(here, chosen, local_ids)
    except KeyError as error:       # a record of the comparison was deleted meanwhile
        raise HubError("The project changed meanwhile. Look at the branch again") from error

    rollback: dict = {}
    earlier = gedcom_import.get_rollback(db_path)
    try:
        stats, _ = merge_import.execute_merge(
            here.data, decisions, db_path, docs_dir, here.folder, {}, pull=plan, rollback=rollback)
        rollback |= {"hub_branch": branch_id, "hub_state": before}
        _remember(db_path, here, rollback)
        if here.side:
            hub_home.finish(here, project_dir, chosen, rollback, copy, home, more)
    except BaseException as error:
        gedcom_import.store_rollback(db_path, rollback)
        gedcom_import.execute_rollback(db_path, docs_dir)
        if earlier:         # what was taken before is still here, and can still be undone
            gedcom_import.store_rollback(db_path, earlier)
        if more.get("sent"):
            raise HubError(f"Yours was sent to the hub, but nothing was changed here: {error}") from error
        raise
    gedcom_import.store_rollback(db_path, rollback)
    waiting = None
    shutil.rmtree(project_dir / PULL_DIR, ignore_errors=True)
    changed = {(u["table"], u["id"]) for u in rollback["updated_rows"] if u["table"] in KINDS}
    changed |= {("persons", s["id"]) for s in rollback["merged_snapshots"]}
    return {"created": _count(rollback["created"]), "changed": _count(changed), "photos_saved": stats["images_imported"],
            "not_taken": stats["not_taken"]} | more


def _count(records) -> dict[str, int]:
    out: dict[str, int] = {}
    for table, _ in records:
        out[table] = out.get(table, 0) + 1
    return out


def _remember(db_path: Path, here: Pull, rollback: dict) -> None:
    branch_id = here.key
    conn = _open(db_path)
    try:
        pulled = {(r["kind"], r["local_id"]) for r in conn.execute(
            "SELECT kind, local_id FROM hub_links WHERE is_pulled = 1")}
        for kind in KINDS:
            now = dict(conn.execute(f"SELECT id, stable_id FROM {kind}").fetchall())
            remote = {i: s for s, i in here.ids(kind).items()}
            for incoming_id, local_id in rollback["remaps"][kind].items():
                if local_id is None or not now.get(local_id):
                    continue
                there, local = remote[incoming_id], now[local_id]
                is_pulled = (kind, local_id) in rollback["created"] or (kind, local) in pulled
                if there != local or is_pulled:
                    conn.execute("INSERT OR REPLACE INTO hub_links (branch_id, kind, remote_id, local_id, is_pulled) "
                                 "VALUES (?,?,?,?,?)", (branch_id, kind, there, local, is_pulled))
        remember_received(conn, branch_id, here.manifest, here.received)
        conn.commit()
    finally:
        conn.close()


def remember_received(conn: sqlite3.Connection, key: str, manifest: dict, received: Version) -> None:
    """What the next comparison starts from."""
    conn.execute("DELETE FROM hub_pulls WHERE branch_id = ?", (key,))
    conn.execute(
        "INSERT INTO hub_pulls (branch_id, title, digest, published_at, pulled_at, received_json) "
        "VALUES (?,?,?,?,?,?)",
        (key, manifest["title"], manifest["digest"], manifest["published_at"],
         datetime.now(timezone.utc).isoformat(timespec="seconds"), json.dumps(received, ensure_ascii=False)))


# ── what came from elsewhere ──────────────────────────────────────────────────

def pulled_records(rows) -> dict[str, dict[int, str]]:
    """`{table: {id: branch}}` of everything that came from somebody else's branch.
    `rows` runs a SELECT and returns tuples, as in `privacy.held_back`."""
    out: dict[str, dict[int, str]] = {}
    for kind in KINDS:
        found = {r[0]: r[1] for r in rows(
            f"SELECT t.id, l.branch_id FROM {kind} t JOIN hub_links l ON l.local_id = t.stable_id "
            f"AND l.kind = '{kind}' AND l.is_pulled = 1")}
        if found:
            out[kind] = found
    return out
