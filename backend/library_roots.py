"""
Library roots: where a project's photos live, on this machine.

An image is a **root** plus a path relative to it. A root is either the
project's own folder (kind "project": `images/`, `imported/`) or a folder the
user's photos are read from without being copied (kind "external", e.g. a
gallery on another drive). The database holds a root's identity — stable id,
name, the path it had when it was created (`last_known_path`). Where it is on
*this* machine comes from `config.json` → `library_roots[<project>][<root
stable id>]`, falling back to `last_known_path`. That split is what lets one
project be opened on Windows and Linux, or with a drive letter that changed.

`images.path` stays as a derived cache of `location(root) / rel_path`, so the
code that reads it keeps working. Only this module writes it for existing rows
(`refresh_paths`). A root that is not reachable keeps its images' cached paths
and is skipped by the missing-files check (see maintenance.py).

A folder that came with an archive (`from_archive`) is only a name until the user
chooses it with Locate: `last_known_path` was written by whoever made the archive.
After that it gives pictures from inside it and nothing else (`file_of_archive`).

Everything above the "Database" line is pure: no backend imports, so it can be
run from a script against a copy without booting the app.
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path

PROJECT_KIND = "project"
EXTERNAL_KIND = "external"

# What an archive may name as a photo and as a page of a scan, on every system.
PICTURES = {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".tif", ".webp", ".heic", ".heif"}
SCANS = PICTURES | {".pdf"}

_SEP = re.compile(r"[\\/]+")
_DRIVE = re.compile(r"^[A-Za-z]:")

# POSIX mount points whose next component(s) name a volume rather than a folder
# the user chose: `/mnt/<drive>`, `/media/<user>/<drive>`, `/Volumes/<drive>`,
# `/run/media/<user>/<drive>`, `/home/<user>`. Grouping skips past them, so a
# gallery on `/mnt/data/photos/...` groups like `D:\photos\...` does.
_MOUNTS = ((("run", "media"), 2), (("media",), 2), (("mnt",), 1), (("Volumes",), 1), (("home",), 1))


# ── Paths, in either separator style ──────────────────────────────────────────

def split_path(p: str) -> tuple[str, list[str]]:
    """`("D:", ["a", "b"])` for `D:\\a\\b`, `("/", [...])` for POSIX,
    `("\\\\srv\\share", [...])` for UNC, `("", [...])` for relative.
    Works the same whatever OS runs it."""
    s = (p or "").strip()
    if _DRIVE.match(s):
        head, rest = s[:2].upper(), s[2:]
    elif s.startswith("\\\\") or s.startswith("//"):
        bits = [b for b in _SEP.split(s) if b]
        return "\\\\" + "\\".join(bits[:2]), bits[2:]
    elif s[:1] in ("/", "\\"):
        head, rest = "/", s
    else:
        head, rest = "", s
    return head, [b for b in _SEP.split(rest) if b and b != "."]


def _is_windows(head: str) -> bool:
    return head.endswith(":") or head.startswith("\\\\")


def join_path(head: str, parts: list[str]) -> str:
    """Inverse of `split_path`, in the style the head implies."""
    if _is_windows(head):
        return head + "\\" + "\\".join(parts)
    if head.startswith("/"):
        base = head.rstrip("/")
        return (base + "/" + "/".join(parts)) if parts else (base or "/")
    return "/".join(parts)


def _same(a: str, b: str, windows: bool) -> bool:
    return a.casefold() == b.casefold() if windows else a == b


def _starts_with(parts: list[str], prefix: list[str], windows: bool) -> bool:
    return len(parts) >= len(prefix) and all(_same(x, y, windows) for x, y in zip(parts, prefix))


def _volume(head: str, parts: list[str]) -> tuple[str, list[str]]:
    if head != "/":
        return head, parts
    for prefix, extra in _MOUNTS:
        n = len(prefix)
        if tuple(parts[:n]) == prefix and len(parts) > n + extra:
            k = n + extra
            return "/" + "/".join(parts[:k]), parts[k:]
    return "/", parts


def _project_split(parts: list[str]) -> int | None:
    """Index of the project-id component in `.../projects/<id>/<more>`, or None."""
    for i in range(len(parts) - 3, -1, -1):
        if parts[i] == "projects":
            return i + 1
    return None


# ── Deciding roots for images that have none (pure) ──────────────────────────

def plan_roots(images: list[tuple[int, str]], project_id: str,
               known: list[tuple[int, str, list[str]]]):
    """Decide a root and a relative path for each `(image id, path)`.

    `known` are the roots already in the database: `(id, kind, paths)`, where
    `paths` are the folders the root is known by — its `last_known_path` and,
    when the caller knows it, its location on this machine.
    Returns `(new_roots, assign)`: `new_roots` is a list of dicts
    `{key, kind, name, last_known_path}`, `assign` maps image id to
    `(root key, rel_path)`, where a root key is an existing root's id or a new
    root's `key`. `rel_path` always uses "/".

    Rules, in order: a path inside this project's own folder belongs to the
    project root; one inside another project's folder to a root at that folder;
    one under a known external root to the deepest such root; the rest are
    grouped by volume plus their first two folders, and each group becomes a
    root at the deepest folder its images share.
    """
    new_roots: list[dict] = []
    assign: dict[int, tuple] = {}

    project_root = next((rid for rid, kind, _ in known if kind == PROJECT_KIND), None)
    if project_root is None:
        project_root = "new:project"
        new_roots.append({"key": project_root, "kind": PROJECT_KIND, "name": "Project", "last_known_path": None})

    externals = []
    for rid, kind, paths in known:
        if kind == EXTERNAL_KIND:
            for known_path in paths:
                if known_path:
                    h, p = split_path(known_path)
                    externals.append((rid, h, p))
    other_projects: dict[str, str] = {}
    groups: dict[tuple, list] = {}

    for img_id, path in images:
        head, parts = split_path(path)
        win = _is_windows(head)
        i = _project_split(parts)
        if i is not None and parts[i] == project_id:
            assign[img_id] = (project_root, "/".join(parts[i + 1:]))
            continue
        if i is not None:
            lkp = join_path(head, parts[:i + 1])
            key = other_projects.get(lkp)
            if key is None:
                key = f"new:{len(new_roots)}"
                other_projects[lkp] = key
                new_roots.append({"key": key, "kind": EXTERNAL_KIND, "name": parts[i], "last_known_path": lkp})
            assign[img_id] = (key, "/".join(parts[i + 1:]))
            continue
        best = None
        for rid, h, p in externals:
            if _same(h, head, win) and _starts_with(parts, p, win) and len(parts) > len(p):
                if best is None or len(p) > len(best[1]):
                    best = (rid, p)
        if best:
            assign[img_id] = (best[0], "/".join(parts[len(best[1]):]))
            continue
        vol, rest = _volume(head, parts)
        dirs = rest[:-1]
        gkey = (vol.casefold() if win else vol, *[(d.casefold() if win else d) for d in dirs[:2]])
        groups.setdefault(gkey, []).append((img_id, vol, rest))

    # One root per group, at the deepest folder its images share.
    planned = []
    for members in groups.values():
        vol = members[0][1]
        win = _is_windows(vol)
        common = members[0][2][:-1]
        for _, _, rest in members[1:]:
            n = 0
            while n < len(common) and n < len(rest) - 1 and _same(common[n], rest[n], win):
                n += 1
            common = common[:n]
        planned.append([vol, common, members])

    # A group root inside another group root folds into it, so roots never nest.
    planned.sort(key=lambda r: len(r[1]))
    kept: list = []
    for vol, common, members in planned:
        win = _is_windows(vol)
        parent = next((k for k in kept if _same(k[0], vol, win) and _starts_with(common, k[1], win)), None)
        if parent:
            parent[2].extend(members)
        else:
            kept.append([vol, common, members])

    for vol, common, members in kept:
        key = f"new:{len(new_roots)}"
        name = common[-1] if common else vol.strip("/\\") or "/"
        new_roots.append({"key": key, "kind": EXTERNAL_KIND, "name": name, "last_known_path": join_path(vol, common)})
        for img_id, _, rest in members:
            assign[img_id] = (key, "/".join(rest[len(common):]))
    return new_roots, assign


# ── Locations on this machine (pure) ──────────────────────────────────────────

def location(kind: str, stable_id: str, last_known_path: str | None,
             project_dir: Path, roots_cfg: dict, from_archive: bool = False) -> str | None:
    if kind == PROJECT_KIND:
        return str(project_dir)
    return roots_cfg.get(stable_id) or (None if from_archive else last_known_path)


def original_path(last_known_path: str, rel_path: str) -> str:
    """A root's old folder plus a relative path, in that folder's own style."""
    head, parts = split_path(last_known_path)
    return join_path(head, parts + [p for p in rel_path.split("/") if p])


def is_reachable(loc: str | None) -> bool:
    return bool(loc) and Path(loc).is_dir()


def is_there(kind: str, loc: str | None) -> bool:
    """Whether the photos of a root can be looked for. An external folder with nothing in it is away
    as well: it is what a drive that is not mounted leaves behind."""
    if not is_reachable(loc):
        return False
    if kind == PROJECT_KIND:
        return True
    try:
        return next(Path(loc).iterdir(), None) is not None
    except OSError:
        return False


def resolve(loc: str, rel_path: str) -> str:
    return str(Path(loc).joinpath(*[p for p in rel_path.split("/") if p]))


def relative_to(path: str, loc: str) -> str | None:
    """`path` relative to folder `loc` with "/" separators, or None if outside."""
    try:
        return Path(path).resolve().relative_to(Path(loc).resolve()).as_posix()
    except (ValueError, OSError):
        return None


def file_of_archive(loc: str, rel_path: str, kinds: set[str] = PICTURES) -> str | None:
    """The file an archive calls `rel_path` in folder `loc`, or None if that leads
    out of the folder (a link too) or is not of these kinds. It need not exist."""
    path = resolve(loc, rel_path)
    inside = relative_to(path, loc)
    if inside is None or ".." in split_path(rel_path)[1]:
        return None
    return path if {Path(path).suffix.lower(), Path(inside).suffix.lower()} <= kinds else None


def waiting_path(project_dir: Path, image_id: int, rel_path: str) -> str:
    """Where `images.path` points while a photo's folder is not chosen: into the
    project, where there is nothing, under the name and folders it is known by."""
    parts = [p for p in split_path(rel_path.replace("\0", ""))[1] if p != ".."]
    return str(project_dir.joinpath("waiting", str(image_id), *parts))


# ── Database ──────────────────────────────────────────────────────────────────
# `conn` is anything with `.execute(text(...))`: a SQLAlchemy Connection or Session.
# Callers commit.

def _exec(conn, sql: str, params: dict | None = None):
    """Run `sql` (named `:params`) on a SQLAlchemy Connection/Session or on a
    plain sqlite3 connection — the merge importer uses the latter."""
    import sqlite3
    if isinstance(conn, sqlite3.Connection):
        return conn.execute(sql, params or {})
    from sqlalchemy import text
    return conn.execute(text(sql), params or {})


def read_config(projects_dir: Path) -> dict:
    """config.json next to the projects folder, or {} — for code that runs
    outside the active ProjectManager (the importers)."""
    import json
    path = projects_dir.parent / "config.json"
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    except Exception:
        return {}


def roots_config(cfg: dict, project_id: str) -> dict:
    return (cfg.get("library_roots") or {}).get(project_id) or {}


def assign_unrooted(conn, project_id: str, project_dir: Path | None = None,
                    roots_cfg: dict | None = None) -> int:
    """Give every image without a root one (see `plan_roots`). Idempotent:
    it only looks at `root_id IS NULL`, so it runs on every activation and also
    catches rows an import or an older code path inserted without a root.
    With `project_dir` and `roots_cfg`, a path under a root's location *here*
    joins that root, not only one under its `last_known_path`. The latter says
    nothing about a folder that came with an archive."""
    rows = _exec(conn, "SELECT id, path FROM images WHERE root_id IS NULL").fetchall()
    if not rows:
        return 0
    known = []
    for rid, sid, kind, lkp, foreign in _exec(
            conn, "SELECT id, stable_id, kind, last_known_path, from_archive FROM library_roots").fetchall():
        paths = [None if foreign else lkp]
        if project_dir is not None and kind == EXTERNAL_KIND:
            paths.append(location(kind, sid, lkp, project_dir, roots_cfg or {}, foreign))
        known.append((rid, kind, paths))
    new_roots, assign = plan_roots([(r[0], r[1]) for r in rows], project_id, known)
    ids = {}
    for r in new_roots:
        res = _exec(conn,
            "INSERT INTO library_roots (stable_id, name, kind, last_known_path) VALUES (:s, :n, :k, :p)",
            {"s": str(uuid.uuid4()), "n": r["name"], "k": r["kind"], "p": r["last_known_path"]})
        ids[r["key"]] = res.lastrowid
    for img_id, (key, rel) in assign.items():
        _exec(conn, "UPDATE images SET root_id = :r, rel_path = :p WHERE id = :i",
              {"r": ids.get(key, key), "p": rel, "i": img_id})
    return len(assign)


def roots_with_locations(conn, project_dir: Path, roots_cfg: dict) -> list[dict]:
    rows = _exec(conn,
        "SELECT id, stable_id, name, kind, last_known_path, from_archive "
        "FROM library_roots ORDER BY kind DESC, name").fetchall()
    out = []
    for rid, sid, name, kind, lkp, foreign in rows:
        loc = location(kind, sid, lkp, project_dir, roots_cfg, foreign)
        out.append({"id": rid, "stable_id": sid, "name": name, "kind": kind,
                    "last_known_path": lkp, "location": loc, "reachable": is_there(kind, loc),
                    "from_archive": bool(foreign)})
    return out


def refresh_paths(conn, project_dir: Path, roots_cfg: dict) -> int:
    """Rewrite `images.path` from root location + `rel_path` for every image of a
    reachable root. Returns how many rows changed. A path another image already
    holds is left alone (the column is unique), which only happens when two roots
    point at the same folder. So is one `file_of_archive` refuses."""
    taken = {p: i for i, p in _exec(conn, "SELECT id, path FROM images").fetchall()}
    changed = 0
    for root in roots_with_locations(conn, project_dir, roots_cfg):
        if not root["reachable"]:
            continue
        rows = _exec(conn,
            "SELECT id, path, rel_path FROM images WHERE root_id = :r AND rel_path IS NOT NULL",
            {"r": root["id"]}).fetchall()
        for img_id, old, rel in rows:
            new = resolve(root["location"], rel)
            if new == old or taken.get(new, img_id) != img_id:
                continue
            if root["from_archive"] and not file_of_archive(root["location"], rel):
                continue
            _exec(conn, "UPDATE images SET path = :p WHERE id = :i", {"p": new, "i": img_id})
            taken.pop(old, None)
            taken[new] = img_id
            changed += 1
    return changed


def reachable_root_ids(conn, project_dir: Path, roots_cfg: dict) -> set[int]:
    return {r["id"] for r in roots_with_locations(conn, project_dir, roots_cfg) if r["reachable"]}


def root_for_folder(conn, folder: str, project_dir: Path, roots_cfg: dict) -> tuple[int, str]:
    """The root a scan of `folder` attaches new images to, and its location: the
    deepest reachable root containing the folder, or a new external root at it."""
    best = None
    for root in roots_with_locations(conn, project_dir, roots_cfg):
        if not root["reachable"]:
            continue
        rel = relative_to(folder, root["location"])
        if rel is not None and (best is None or len(Path(root["location"]).parts) > len(Path(best[1]).parts)):
            best = (root["id"], root["location"])
    if best:
        return best
    res = _exec(conn,
        "INSERT INTO library_roots (stable_id, name, kind, last_known_path) VALUES (:s, :n, :k, :p)",
        {"s": str(uuid.uuid4()), "n": Path(folder).name or folder, "k": EXTERNAL_KIND, "p": str(folder)})
    return res.lastrowid, str(folder)


# ── Finding a local copy of an incoming photo (imports) ───────────────────────

def local_roots_index(projects_dir: Path, exclude_id: str, cfg: dict) -> list[dict]:
    """External roots of the *other* projects on this machine, with where each
    is here: `{stable_id, last_known_path, location}`. Read-only; a project
    from before library roots simply contributes nothing."""
    import sqlite3
    out: list[dict] = []
    try:
        dirs = [d for d in projects_dir.iterdir() if d.is_dir() and d.name != exclude_id]
    except OSError:
        return out
    for proj_dir in dirs:
        db_path = proj_dir / "photo_organizer.db"
        if not db_path.exists():
            continue
        try:
            conn = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
            try:
                # Not opened since the column came, so nothing in it is marked.
                marked = any(c[1] == "from_archive" for c in conn.execute("PRAGMA table_info(library_roots)"))
                rows = conn.execute(
                    f"SELECT stable_id, kind, last_known_path, {'from_archive' if marked else '0'} "
                    "FROM library_roots WHERE kind = ?",
                    (EXTERNAL_KIND,)).fetchall()
            finally:
                conn.close()
        except Exception:
            continue
        rcfg = roots_config(cfg, proj_dir.name)
        for sid, kind, lkp, foreign in rows:
            out.append({"stable_id": sid, "last_known_path": lkp,
                        "location": location(kind, sid, lkp, proj_dir, rcfg, foreign)})
    return out


def _translate(original: str, local_roots: list[dict]) -> str | None:
    """`original` as it would be on this machine, through a local root whose
    `last_known_path` contains it (the deepest such root that is reachable)."""
    head, parts = split_path(original)
    win = _is_windows(head)
    best = None
    for r in local_roots:
        lkp, loc = r["last_known_path"], r["location"]
        if not lkp or not is_reachable(loc):
            continue
        h2, p2 = split_path(lkp)
        if _same(h2, head, win) and _starts_with(parts, p2, win):
            if best is None or len(p2) > best[0]:
                best = (len(p2), loc, parts[len(p2):])
    return resolve(best[1], "/".join(best[2])) if best else None


def guess_root_location(stable_id: str | None, last_known_path: str | None,
                        local_roots: list[dict], cfg: dict) -> str | None:
    """Where an incoming root probably is on this machine: a location configured
    for the same root under any project; the location of a local root with the
    same stable id; its own old path, if that exists here; or its old path
    translated through a local root that contains it. A guess — callers accept
    a photo through it only when the content hash agrees."""
    if stable_id:
        for per_project in (cfg.get("library_roots") or {}).values():
            loc = (per_project or {}).get(stable_id)
            if is_reachable(loc):
                return loc
        for r in local_roots:
            if r["stable_id"] == stable_id and is_reachable(r["location"]):
                return r["location"]
    if last_known_path:
        if is_reachable(last_known_path):
            return last_known_path
        loc = _translate(last_known_path, local_roots)
        if is_reachable(loc):
            return loc
    return None


def find_local_copy(content_hash: str | None, root_location: str | None, rel_path: str | None,
                    source_path: str | None, local_roots: list[dict], sha256) -> str | None:
    """A picture on this machine with exactly this content, or None.
    Without a content hash nothing is ever accepted."""
    if not content_hash:
        return None
    candidates: list[str] = []
    if root_location and rel_path:
        candidates.append(resolve(root_location, rel_path))
    if source_path:
        moved = _translate(source_path, local_roots)
        if moved:
            candidates.append(moved)
        candidates.append(source_path)
    for path in dict.fromkeys(candidates):
        p = Path(path)
        if p.suffix.lower() in PICTURES and p.is_file() and sha256(p) == content_hash:
            return path
    return None


def active_context() -> tuple[str, Path, dict]:
    """(project id, project folder, this project's root locations) for the
    active project, or for the one the hub is answering from. Imports project_manager lazily — see the module docstring."""
    from . import open_project
    if project := open_project.current():
        return project.id, project.folder, {}
    from .project_manager import project_manager, PROJECTS_DIR
    pid = project_manager.active_id
    return pid, PROJECTS_DIR / pid, roots_config(project_manager._read_config(), pid)
