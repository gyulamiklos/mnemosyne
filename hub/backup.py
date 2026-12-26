"""Consistent copies of the hub's data. deploy/backup.sh and deploy/restore.sh move them.

    HUB_DATA_DIR=<folder> python3 -m hub.backup snapshot <new folder>   everything
    HUB_DATA_DIR=<folder> python3 -m hub.backup database <new file>     hub.db alone
    python3 -m hub.backup check <folder>                                whole and undamaged?
"""

import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from typing import Iterator

from . import database, live, packages, package_format as fmt, submissions
from .settings import SettingsError, load_settings

ATTEMPTS = 5


class Changed(Exception):
    """A file went away while it was being copied: a newer package, or a collected photo."""


def copy_database(data_dir: Path, dest: Path) -> None:
    source = data_dir / database.DB_NAME
    if not source.is_file():
        raise FileNotFoundError(f"no {database.DB_NAME} in {data_dir}")
    live.copy_sqlite(source, dest)


def _read(path: Path) -> sqlite3.Connection:
    """Only reading, and leaving no -wal next to the copy."""
    conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro&immutable=1", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def _package_files(folder: Path) -> list[str]:
    with closing(_read(folder / fmt.DATABASE)) as conn:
        return sorted(fmt.check_rows(conn))


def _wanted(folder: Path, data_dir: Path) -> Iterator[Path]:
    """What the hub.db in `folder` says must be there, as paths below the data folder."""
    with closing(_read(folder / database.DB_NAME)) as conn:
        for row in conn.execute("SELECT id, branch_id FROM packages"):
            package = packages.package_folder(data_dir, row["branch_id"], row["id"])
            for name in (fmt.DATABASE, *_package_files(package)):
                yield (package / name).relative_to(data_dir)
        for row in conn.execute("SELECT * FROM submissions WHERE waiting_bytes > 0"):
            if kept := submissions.original(data_dir, row):
                yield kept[0].relative_to(data_dir)


def _copy_trees(folder: Path, data_dir: Path) -> None:
    """A tree changes while the hub runs, so its database is copied and never linked."""
    with closing(_read(folder / database.DB_NAME)) as conn:
        for tree_id in live.known_trees(conn):
            source, dest = (live.tree_folder(d, tree_id) / live.DB_NAME for d in (data_dir, folder))
            if not source.is_file():
                raise FileNotFoundError(f"the database of tree {tree_id} is missing")
            dest.parent.mkdir(parents=True)
            live.copy_sqlite(source, dest)
            with closing(_read(dest)) as tree:
                for name in live.file_names(tree):
                    path = live.files_folder(data_dir) / name
                    _link(path, live.files_folder(folder) / name)


def _link(source: Path, dest: Path) -> None:
    """The hub never changes a stored file, so a second name for it is a copy without the space."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(source, dest)
    except FileExistsError:     # two trees with the same photo
        return
    except FileNotFoundError:
        raise
    except OSError:    # another disk
        shutil.copy2(source, dest)


def snapshot(data_dir: Path, dest: Path) -> None:
    """The database first, then the files it names. The hub removes a file only after the row,
    so if one is missing, the database has moved on and a new copy of it is needed."""
    for _ in range(ATTEMPTS):
        dest.mkdir()
        try:
            copy_database(data_dir, dest / database.DB_NAME)
            try:
                for path in _wanted(dest, data_dir):
                    _link(data_dir / path, dest / path)
                _copy_trees(dest, data_dir)
                return
            except (FileNotFoundError, sqlite3.OperationalError) as error:
                gone = error
        except BaseException:
            shutil.rmtree(dest, ignore_errors=True)
            raise
        shutil.rmtree(dest)
    raise Changed(f"files the database names are missing: {gone}")


def _sha256(path: Path) -> str:
    with open(path, "rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def _package_problem(folder: Path, row: sqlite3.Row) -> str | None:
    package = packages.package_folder(folder, row["branch_id"], row["id"])
    try:
        with closing(_read(package / fmt.DATABASE)) as conn:
            rows, number = fmt.read_rows(conn), fmt.stored_format(conn)
        hashes = {name: _sha256(package / name) for name in _package_files(package)}
        manifest = {"format": number, "branch_id": row["branch_id"], "title": row["title"],
                    "counts": json.loads(row["counts"])}
        if fmt.digest(manifest, rows, hashes) != row["digest"]:
            return "the content is not what was published"
    except (OSError, sqlite3.Error, fmt.PackageError) as error:
        return f"{type(error).__name__}: {error}"
    return None


def _tree_problem(folder: Path, tree_id: str) -> str | None:
    try:
        with closing(_read(live.tree_folder(folder, tree_id) / live.DB_NAME)) as conn:
            if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                return "its database is damaged"
            names = live.file_names(conn)
        wrong = [n for n in names if _sha256(live.files_folder(folder) / n) != n.partition(".")[0]]
        return f"{len(wrong)} files are damaged" if wrong else None
    except (OSError, sqlite3.Error, ValueError) as error:
        return f"{type(error).__name__}: {error}"


def problems(folder: Path) -> list[str]:
    """Every file is read and compared with the hash the hub took when it arrived."""
    path = folder / database.DB_NAME
    if not path.is_file():
        return [f"no {database.DB_NAME}"]
    try:
        with closing(_read(path)) as conn:
            if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                return [f"{database.DB_NAME} is damaged"]
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            if version > len(database.MIGRATIONS):
                return [f"made by a newer hub (schema {version}, this one knows {len(database.MIGRATIONS)})"]
            found = [f"package {row['id']}: {problem}" for row in conn.execute("SELECT * FROM packages")
                     if (problem := _package_problem(folder, row))]
            # A copy made before there was a tree has no table for it.
            trees = live.known_trees(conn) if conn.execute(
                "SELECT 1 FROM sqlite_master WHERE name = 'live_tree'").fetchone() else ()
            found += [f"tree {t}: {problem}" for t in trees if (problem := _tree_problem(folder, t))]
            for row in conn.execute("SELECT * FROM submissions WHERE waiting_bytes > 0"):
                kept = submissions.original(folder, row)
                if kept and (not kept[0].is_file() or _sha256(kept[0]) != kept[1]["sha256"]):
                    found.append(f"contribution {row['id']}: its file is missing or damaged")
            return found
    except sqlite3.Error as error:
        return [f"{database.DB_NAME}: {error}"]


def main() -> int:
    parser = argparse.ArgumentParser(prog="python3 -m hub.backup", description="Copy or check the hub's data.")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, text in (("snapshot", "copy everything into a new folder"),
                       ("database", "copy hub.db into a new file"), ("check", "check a copy")):
        commands.add_parser(name, help=text).add_argument("path", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "check":
            found = problems(args.path)
            for line in found:
                print(line, file=sys.stderr)
            return 1 if found else 0
        data_dir = load_settings().data_dir
        (snapshot if args.command == "snapshot" else copy_database)(data_dir, args.path)
        return 0
    except (SettingsError, OSError, sqlite3.Error, Changed, fmt.PackageError) as error:
        print(f"hub: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
