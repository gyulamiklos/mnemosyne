"""Branches and administrators are made on the server itself, never over HTTP.

    HUB_DATA_DIR=<folder> python3 -m hub.admin create "Title"
    HUB_DATA_DIR=<folder> python3 -m hub.admin list
    HUB_DATA_DIR=<folder> python3 -m hub.admin revoke <branch id>
    HUB_DATA_DIR=<folder> python3 -m hub.admin administrator "Name"    a new one, asks for the password
    HUB_DATA_DIR=<folder> python3 -m hub.admin password "Name"         sets a forgotten password
    HUB_DATA_DIR=<folder> python3 -m hub.admin accounts
"""

import argparse
import getpass
import sqlite3
import sys
from datetime import datetime, timezone

from . import access, accounts, database
from .settings import SettingsError, load_settings


def create(conn: sqlite3.Connection, title: str) -> int:
    title = title.strip()
    if not title:
        print("The title is empty.", file=sys.stderr)
        return 1
    branch_id, (key, key_hash) = access.new_id(), access.new_token()
    conn.execute("BEGIN IMMEDIATE")
    conn.execute("INSERT INTO branches (id, title, created_at) VALUES (?, ?, ?)",
                 (branch_id, title, access.now()))
    conn.execute("INSERT INTO publisher_keys (id, branch_id, token_hash, created_at) VALUES (?, ?, ?, ?)",
                 (access.new_id(), branch_id, key_hash, access.now()))
    conn.execute("COMMIT")
    print(f"Branch:        {branch_id}")
    print(f"Publisher key: {key}")
    print("Keep the key now: it is not stored and cannot be shown again.")
    return 0


def list_branches(conn: sqlite3.Connection) -> int:
    for row in conn.execute(
            """SELECT id, title, created_at, revoked_at,
                      (SELECT COUNT(*) FROM members m WHERE m.branch_id = b.id AND m.revoked_at IS NULL) AS members
               FROM branches b ORDER BY created_at, rowid"""):
        created = datetime.fromtimestamp(row["created_at"], timezone.utc).date()
        state = "revoked" if row["revoked_at"] is not None else f"{row['members']} member links"
        print(f"{row['id']}  {created}  {state}  {row['title']}")
    return 0


def revoke(conn: sqlite3.Connection, branch_id: str) -> int:
    """Closes the whole branch. With only the key gone, nobody could revoke its links."""
    changed = conn.execute("UPDATE branches SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?",
                           (access.now(), branch_id)).rowcount
    if not changed:
        print(f"No branch with the id {branch_id}.", file=sys.stderr)
        return 1
    print(f"Revoked {branch_id}: its key, its links and all open sessions stop working.")
    return 0


def ask_password() -> str:
    """Never as an argument: everybody on the server can read those. Without a terminal it is the
    first line of the input."""
    if not sys.stdin.isatty():
        return sys.stdin.readline().rstrip("\r\n")
    password = getpass.getpass("Password: ")
    if getpass.getpass("Once more: ") != password:
        raise accounts.BadPassword("The two are not the same")
    return password


def create_administrator(conn: sqlite3.Connection, name: str) -> int:
    name = " ".join(name.split())
    if not name or len(name) > accounts.MAX_NAME:
        print("The name is empty or too long.", file=sys.stderr)
        return 1
    try:
        accounts.create_administrator(conn, name, ask_password())
    except accounts.BadPassword as reason:
        print(f"{reason}.", file=sys.stderr)
        return 1
    except accounts.NameTaken:
        print(f"There is an account with the name {name} already.", file=sys.stderr)
        return 1
    print(f"{name} can sign in as administrator.")
    return 0


def reset_password(conn: sqlite3.Connection, name: str) -> int:
    account = accounts.by_name(conn, name)
    if account is None:
        print(f"No account with the name {name}.", file=sys.stderr)
        return 1
    try:
        changed = accounts.set_password(conn, account, ask_password())
    except accounts.BadPassword as reason:
        print(f"{reason}.", file=sys.stderr)
        return 1
    if not changed:
        print("The account was changed at the same moment. Try again.", file=sys.stderr)
        return 1
    print(f"{account.name} has a new password, and is signed out everywhere.")
    return 0


def list_accounts(conn: sqlite3.Connection) -> int:
    for row in conn.execute("SELECT name, role FROM accounts WHERE removed_at IS NULL ORDER BY created_at, rowid"):
        print(f"{row['role']:<13}  {row['name']}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="python3 -m hub.admin", description="Manage the hub's branches and accounts.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("create", help="new branch, prints its publisher key once").add_argument("title")
    commands.add_parser("list", help="all branches")
    commands.add_parser("revoke", help="close a branch: key, links and sessions").add_argument("branch_id")
    commands.add_parser("administrator", help="new administrator, asks for the password").add_argument("name")
    commands.add_parser("password", help="set a forgotten password; ends the sessions").add_argument("name")
    commands.add_parser("accounts", help="who has a password")
    args = parser.parse_args()
    try:
        settings = load_settings()
    except SettingsError as error:
        print(f"hub: {error}", file=sys.stderr)
        return 1
    database.migrate(settings.data_dir)
    conn = database.connect(settings.data_dir)
    try:
        if args.command == "create":
            return create(conn, args.title)
        if args.command == "revoke":
            return revoke(conn, args.branch_id)
        if args.command == "administrator":
            return create_administrator(conn, args.name)
        if args.command == "password":
            return reset_password(conn, args.name)
        if args.command == "accounts":
            return list_accounts(conn)
        return list_branches(conn)
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
