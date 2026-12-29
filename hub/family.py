"""One code for the whole family: whoever scans it becomes a member of their own.

A code only lets people in. Each chooses a name and a password (accounts.py) and gets a row of `members`
with sessions like every other viewer, and `code_id` says which code they came with. Until an administrator has
approved them (`approved_at`) they are newcomers, who look and send nothing. `sight` is what they
see (sight.py): what the code said, until an administrator changes it for one of them.

A code with the role of an editor gives each an account instead, like an accepted invitation: they
are in at once, see everything and publish without a review.

A code belongs to a branch and a member to the branch of their code, so neither has to know how
many trees a hub has.
"""

import sqlite3

from . import access, accounts
from .access import DeadToken, Grant, UnknownToken, hash_token, new_id, new_token, now
from .allowlist import EDITOR, VIEWER
from .database import transaction

AT_ONCE, AFTER_APPROVAL = "at once", "after approval"
CODE_SECONDS, MAX_CODE_SECONDS = 30 * 24 * 3600, 365 * 24 * 3600
MAX_WAITING = 100       # newcomers of one branch, whatever code they came with
# In the window of access.AttemptLimit. A whole party can share the address of one Wi-Fi.
MAX_JOINS_ADDRESS, MAX_JOINS_CODE = 30, 60


class SentAway(Exception):
    """This browser belongs to somebody an administrator has refused or sent away."""


class Full(Exception):
    """Too many wait for an approval."""


# --- codes -----------------------------------------------------------------------------

def make_code(conn: sqlite3.Connection, branch_id: str, name: str, entry: str, sight: str,
              expires_at: int, made_by: str, role: str = VIEWER) -> tuple[str, str]:
    """(id, token)"""
    code_id, (token, token_hash) = new_id(), new_token()
    conn.execute(
        """INSERT INTO family_codes (id, branch_id, name, token_hash, entry, sight, made_by, created_at, expires_at, role)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (code_id, branch_id, name, token_hash, entry, sight, made_by, now(), expires_at, role))
    return code_id, token


def codes(conn: sqlite3.Connection, branch_id: str) -> list[sqlite3.Row]:
    """The newest first. A withdrawn one stays as long as somebody is in who came with it."""
    return conn.execute(
        """SELECT * FROM (
               SELECT c.*, c.rowid AS made, COUNT(m.id) FILTER (WHERE m.approved_at IS NULL) AS waiting, COUNT(m.id)
                   + (SELECT COUNT(*) FROM accounts a WHERE a.code_id = c.id AND a.role = 'editor' AND a.removed_at IS NULL) AS members
               FROM family_codes c LEFT JOIN members m ON m.code_id = c.id AND m.revoked_at IS NULL
               WHERE c.branch_id = ? GROUP BY c.id)
           WHERE withdrawn_at IS NULL OR members > 0
           ORDER BY created_at DESC, made DESC""", (branch_id,)).fetchall()


def withdraw(conn: sqlite3.Connection, branch_id: str, code_id: str) -> bool:
    """Nobody comes in with it any more. Those who are in stay."""
    return bool(conn.execute(
        "UPDATE family_codes SET withdrawn_at = COALESCE(withdrawn_at, ?) WHERE id = ? AND branch_id = ?",
        (now(), code_id, branch_id)).rowcount)


def code(conn: sqlite3.Connection, token: str) -> sqlite3.Row:
    """Also one that lets nobody in any more: see `check_open`."""
    row = conn.execute(
        """SELECT c.*, b.revoked_at AS branch_revoked FROM family_codes c JOIN branches b ON b.id = c.branch_id
           WHERE c.token_hash = ?""", (hash_token(token),)).fetchone()
    if row is None:
        raise UnknownToken
    return row


def check_open(row: sqlite3.Row) -> None:
    if row["withdrawn_at"] is not None or row["branch_revoked"] is not None or row["expires_at"] <= now():
        raise DeadToken


# --- coming in -------------------------------------------------------------------------

def known(conn: sqlite3.Connection, branch_id: str, session: str | None) -> Grant | None:
    """Who this browser is in the branch already, with whatever code or link they came."""
    for grant in access.member_grants(conn, session):
        if grant.branch_id == branch_id:
            return grant
    # Somebody else can use the same browser, but then with a link the administrator gave them.
    if conn.execute("""SELECT 1 FROM sessions s JOIN members m ON m.id = s.member_id
                       WHERE s.token_hash = ? AND s.expires_at > ? AND m.branch_id = ?
                         AND m.code_id IS NOT NULL AND m.revoked_at IS NOT NULL""",
                    (hash_token(session or ""), now(), branch_id)).fetchone():
        raise SentAway
    return None


def join(conn: sqlite3.Connection, token: str, name: str, password: str) -> str:
    """The id of a new member. Their row has a personal link as every row has, but nobody is told it."""
    member_id, password_hash = new_id(), accounts.hash_password(password)
    with transaction(conn):
        row = code(conn, token)
        check_open(row)         # here, where nobody can withdraw it meanwhile
        (waiting,) = conn.execute("""SELECT COUNT(*) FROM members WHERE branch_id = ? AND approved_at IS NULL
                                     AND revoked_at IS NULL""", (row["branch_id"],)).fetchone()
        if waiting >= MAX_WAITING:
            raise Full
        accounts.take_name(conn, name)
        conn.execute(
            """INSERT INTO members (id, branch_id, name, token_hash, created_at, code_id, sight, password_hash)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (member_id, row["branch_id"], name, new_token()[1], now(), row["id"], row["sight"], password_hash))
    return member_id


def join_as_editor(conn: sqlite3.Connection, token: str, name: str, password: str) -> accounts.Account:
    def still_open() -> sqlite3.Row:
        row = code(conn, token)
        check_open(row)
        return row
    return accounts.join_as_editor(conn, still_open, name, password)


def claim(conn: sqlite3.Connection, member_id: str, person: str | None) -> None:
    """Who they say they are. It counts for nothing until an administrator has said so too."""
    conn.execute("UPDATE members SET claims = ? WHERE id = ?", (person, member_id))


# --- the administrator -----------------------------------------------------------------

def approve(conn: sqlite3.Connection, member_id: str, person: str | None) -> bool:
    """`person` is who they are in the tree, whatever they said. False if somebody was faster."""
    return bool(conn.execute(
        """UPDATE members SET approved_at = ?, person = ?, claims = NULL
           WHERE id = ? AND approved_at IS NULL AND revoked_at IS NULL""", (now(), person, member_id)).rowcount)


# Of somebody who was never approved nothing is kept but that they were refused.
_SEND_AWAY = """UPDATE members SET revoked_at = ?, claims = NULL, password_hash = NULL,
                name = CASE WHEN approved_at IS NULL THEN '' ELSE name END WHERE revoked_at IS NULL AND """


def send_away(conn: sqlite3.Connection, member_id: str) -> None:
    conn.execute(_SEND_AWAY + "id = ?", (now(), member_id))


def send_all_away(conn: sqlite3.Connection, branch_id: str, code_id: str) -> bool:
    """Everybody who came with this code, but not who was made an administrator since. The code itself is
    another matter: see `withdraw`."""
    if not conn.execute("SELECT 1 FROM family_codes WHERE id = ? AND branch_id = ?", (code_id, branch_id)).fetchone():
        return False
    conn.execute(_SEND_AWAY + "code_id = ?", (now(), code_id))
    for row in conn.execute("SELECT id FROM accounts WHERE code_id = ? AND role = ? AND removed_at IS NULL", (code_id, EDITOR)).fetchall():
        accounts.remove(conn, row["id"])
    return True
