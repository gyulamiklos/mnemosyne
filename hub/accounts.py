"""People with a password: accounts, their sessions, and the invitations that make them.

Viewers and guests have no account; their links are in access.py. A viewer who came with a family code
has a password all the same, in their row of `members`: see "members with a password" below. Every check reads the account
again, so a new role or a removal counts from the next request.
"""

import hashlib
import hmac
import secrets
import sqlite3
import threading
import unicodedata
from dataclasses import dataclass
from typing import Callable

from .access import DeadToken, UnknownToken, hash_token, new_id, new_token, now
from .allowlist import ADMIN, EDITOR
from .database import transaction

SESSION_SECONDS = 30 * 24 * 3600
INVITATION_SECONDS = 14 * 24 * 3600
KNOWN_BROWSER_SECONDS = 365 * 24 * 3600
MIN_PASSWORD, MAX_PASSWORD, MAX_NAME = 8, 200, 200

# 64 MB and about a third of a second for each guess.
COST, BLOCK, PARALLEL = 2**16, 8, 2
_hashing = threading.BoundedSemaphore(2)    # or many sign-ins at once would fill the memory
HASHING_WAIT = 5

# Compared without case, accents, spaces and signs. Shorter ones fail on their length.
COMMON = frozenset("""
    12345678 123456789 1234567890 12345678910 01234567 0123456789 87654321 987654321 0987654321 98765432 23456789
    11223344 1122334455 12344321 123454321 13579246 24681012 147258369 159357456 741852963 789456123 987456321
    abcdefgh abcdefghi abcdefghij abcd1234 abcd12345 abcde123 abcde12345 abc12345 abc123456 abc1234567 1234abcd 12345abc
    123456abc a1b2c3d4 a1b2c3d4e5 a1234567 a12345678 a123456789 1q2w3e4r 1q2w3e4r5t 1qaz2wsx qazwsxedc zaq12wsx q1w2e3r4 q1w2e3r4t5
    qwertyui qwertyuio qwertyuiop qwertzui qwertzuio qwertzuiop qwerty12 qwerty123 qwerty1234 qwerty12345 qwertz12 qwertz123
    qwertz1234 qwertz12345 asdfghjk asdfghjkl asdfasdf asdf1234 yxcvbnm1 zxcvbnm1 zxcvbnm123 poiuytrewq
    password password1 password12 password123 passw0rd passw0rd1 p4ssword p4ssw0rd mypassword passwort passwort1 passwort123
    iloveyou iloveyou1 iloveyou2 iloveyou12 iloveyou123 letmein1 letmein123 trustno1 welcome1 welcome12 welcome123
    football football1 baseball basketball superman superman1 batman123 spiderman starwars pokemon1 pokemon123 minecraft
    princess princess1 sunshine sunshine1 butterfly chocolate computer computer1 internet whatever michelle jennifer jessica1 charlie1
    michael1 jordan23 monkey12 monkey123 dragon12 dragon123 master123 shadow12 shadow123 hello123 hello1234 changeme changeme1
    changeme123 default1 test1234 test12345 testtest test123456 admin123 admin1234 admin12345 adminadmin administrator guest123 secret12
    secret123 samsung1 samsung123 google123 facebook facebook1 facebook123 instagram whatsapp
    jelszo12 jelszo123 jelszo1234 jelszo12345 jelszavam jelszavam1 jelszojelszo1 titkos12 titkos123 titkos1234 titkosjelszo1
    szeretlek szeretlek1 szeretlek12 szeretlek123 szeretlekk szerelem szerelem1 szerelem12 szerelem123 boldogsag boldogsag1 csillagom
    csillagom1 kiscica1 kiscica12 kiscica123 kiskutya kiskutya1 kiskutya12 kiskutya123 cicamica nyuszika macska12 macska123 kutya123 kutya1234
    csaladfa csaladfa1 csaladfa12 csaladfa123 csaladom csaladom1 csaladi1 csalad12 csalad123 csalad1234 nagymama nagymama1 nagymama12
    nagymama123 nagypapa nagypapa1 nagypapa12 nagypapa123 karacsony karacsony1 budapest budapest1 budapest12 budapest123 magyarorszag12
    debrecen debrecen1 fradi1899 ferencvaros ferencvaros1 liverpool liverpool1 barcelona barcelona1 realmadrid
    mnemosyne mnemosyne1 mnemosyne12
    123456789012 1234567890123 12345678901234 123456789123 1234567891011 123123123123 123412341234
    121212121212 112233445566 098765432109 987654321098 012345678901 0123456789ab abcdefghijkl
    abcdefghijklm abcdefghijklmnop abcd12345678 abcdef123456 abc123abc123 1q2w3e4r5t6y 1qaz2wsx3edc
    qwertyuiop12 qwertyuiop123 qwertyuiopas qwertyuiopasdfghjkl qwertzuiop12 qwertzuiop123
    qwertzuiopasdfghjkl qwerty123456 qwertz123456 qwertyqwerty qwertzqwertz qweasdzxc123 asdfghjkl123
    asdfghjklzxcvbnm asdfasdfasdf zxcvbnmasdfghjkl password1234 password12345 password123456
    password2024 password2025 password2026 passwordpassword mypassword123 passw0rd1234 p4ssw0rd1234
    letmeinletmein letmein12345 iloveyou1234 iloveyouiloveyou welcome12345 welcomewelcome
    administrator administrator1 administrator123 adminadminadmin admin1234567 admin12345678
    correcthorsebatterystaple changemechangeme changeme1234 trustno1trustno1 superman1234 football1234
    monkeymonkey sunshine1234 princess1234 mnemosyne123 mnemosynehub mnemosyne1234
    jelszojelszo jelszo123456 jelszo1234567 jelszavam123 jelszavamjelszavam titkosjelszo titkos123456
    szeretlek123 szeretlek1234 szeretlekszeretlek csaladfa1234 csaladifa123 magyarorszag magyarorszag1 budapest1234 budapest12345 nagymama1234
    nagypapa1234 kiscica12345
""".split())


class BadPassword(Exception):
    """Not one to be stored. The text says why and never repeats it."""


class Busy(Exception):
    """Too many passwords are being checked at this moment."""


class NameTaken(Exception):
    pass


class PersonTaken(Exception):
    """Another member who is still in is this person."""


class PersonSet(Exception):
    """They are somebody in the tree already."""


class LastAdministrator(Exception):
    pass


# --- passwords -------------------------------------------------------------------------

def _same_form(text: str) -> str:
    """An é is one character on one keyboard and two on another."""
    return unicodedata.normalize("NFKC", text)


def _plain(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if c.isalnum())


def check_new_password(password: str, name: str = "") -> None:
    password = _same_form(password)
    if len(password) < MIN_PASSWORD:
        raise BadPassword(f"The password needs at least {MIN_PASSWORD} characters")
    if len(password) > MAX_PASSWORD:
        raise BadPassword(f"The password may have at most {MAX_PASSWORD} characters")
    if len(set(password)) < 5 or _plain(password) in COMMON | {_plain(name)}:
        raise BadPassword("This password is too easy to guess")


def _scrypt(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    if not _hashing.acquire(timeout=HASHING_WAIT):
        raise Busy
    try:
        return hashlib.scrypt(_same_form(password).encode("utf-8", "replace"), salt=salt, n=n, r=r, p=p,
                              maxmem=256 * n * r, dklen=32)
    finally:
        _hashing.release()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    key = _scrypt(password, salt, COST, BLOCK, PARALLEL)
    return f"scrypt${COST}${BLOCK}${PARALLEL}${salt.hex()}${key.hex()}"


def password_fits(password: str, stored: str) -> bool:
    _, n, r, p, salt, key = stored.split("$")
    return hmac.compare_digest(_scrypt(password, bytes.fromhex(salt), int(n), int(r), int(p)), bytes.fromhex(key))


# For a name nobody has: the answer must take as long as for one that exists.
_NOBODY = f"scrypt${COST}${BLOCK}${PARALLEL}${'00' * 16}${'00' * 32}"


# --- accounts --------------------------------------------------------------------------

@dataclass(frozen=True)
class Account:
    id: str
    name: str
    role: str
    person: str | None      # stable_id in the live tree
    password_hash: str
    publishes: bool = False     # an editor whose work goes live without a review


def name_key(name: str) -> str:
    """Case, spaces and the way an accent is typed make no other name."""
    return " ".join(_same_form(name).casefold().split())


def _account(row: sqlite3.Row | None) -> Account | None:
    return row and Account(row["id"], row["name"], row["role"], row["person"], row["password_hash"], bool(row["publishes"]))


def by_name(conn: sqlite3.Connection, name: str) -> Account | None:
    return _account(conn.execute("SELECT * FROM accounts WHERE name_key = ? AND removed_at IS NULL",
                                 (name_key(name),)).fetchone())


def by_id(conn: sqlite3.Connection, account_id: str) -> Account | None:
    return _account(conn.execute("SELECT * FROM accounts WHERE id = ? AND removed_at IS NULL",
                                 (account_id,)).fetchone())


def right_password(conn: sqlite3.Connection, name: str, password: str) -> "Account | Member | None":
    found = by_name(conn, name) or member_by_name(conn, name)
    fits = password_fits(password, found.password_hash if found else _NOBODY)
    return found if fits else None


def _insert(conn: sqlite3.Connection, name: str, role: str, password_hash: str, person: str | None,
            code_id: str | None = None) -> str:
    account_id = new_id()
    if _was_called(conn, name, account_id) or member_by_name(conn, name, choosing=True):
        raise NameTaken
    try:
        conn.execute(
            """INSERT INTO accounts (id, name, name_key, role, password_hash, person, created_at, publishes, code_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (account_id, name, name_key(name), role, password_hash, person, now(), role != ADMIN, code_id))
    except sqlite3.IntegrityError:
        raise NameTaken
    return account_id


def create_administrator(conn: sqlite3.Connection, name: str, password: str) -> str:
    """Only for the command line on the server."""
    check_new_password(password, name)
    return _insert(conn, name, ADMIN, hash_password(password), None)


def set_password(conn: sqlite3.Connection, account: Account, password: str, keep_session: str | None = None) -> bool:
    """Ends every session except the one that asked, and the key of a desktop app. Browsers that knew the old password count
    as strange ones again. False if the password was changed or the account removed since
    `account` was read: a reset on the server must not be undone by a session it ended."""
    check_new_password(password, account.name)
    new_hash = hash_password(password)
    with transaction(conn):
        changed = conn.execute(
            "UPDATE accounts SET password_hash = ? WHERE id = ? AND password_hash = ? AND removed_at IS NULL",
            (new_hash, account.id, account.password_hash)).rowcount
        if changed:
            conn.execute("DELETE FROM account_sessions WHERE account_id = ? AND token_hash <> ?",
                         (account.id, hash_token(keep_session or "")))
            conn.execute("DELETE FROM known_browsers WHERE account_id = ?", (account.id,))
            conn.execute("UPDATE app_keys SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL", (now(), account.id))
    return bool(changed)


# --- another name ----------------------------------------------------------------------
# What went into the history stands there under the name of that day. So the names somebody has had
# stay theirs for as long as they are a member.

def _was_called(conn: sqlite3.Connection, name: str, but: str) -> bool:
    """Whether another member had this name before."""
    return conn.execute(
        """SELECT 1 FROM former_names f LEFT JOIN accounts a ON a.id = f.account_id LEFT JOIN members m ON m.id = f.member_id
           WHERE f.name_key = ? AND COALESCE(f.account_id, f.member_id) <> ?
             AND a.removed_at IS NULL AND m.revoked_at IS NULL""", (name_key(name), but)).fetchone() is not None


def _check_free(conn: sqlite3.Connection, name: str, but: str) -> None:
    """Inside the transaction that takes the name."""
    others = conn.execute("""SELECT id, name FROM accounts WHERE removed_at IS NULL
                             UNION ALL SELECT id, name FROM members WHERE revoked_at IS NULL""").fetchall()
    if any(o["id"] != but and name_key(o["name"]) == name_key(name) for o in others) or _was_called(conn, name, but):
        raise NameTaken


def rename(conn: sqlite3.Connection, account: Account, name: str, keep_session: str | None) -> bool:
    """Ends every session except the one that asked: whoever is signed in elsewhere comes back with the
    new name. The key of a desktop app does not hold the name and stays. False as in `set_password`."""
    with transaction(conn):
        _check_free(conn, name, account.id)
        changed = conn.execute(
            "UPDATE accounts SET name = ?, name_key = ? WHERE id = ? AND password_hash = ? AND removed_at IS NULL",
            (name, name_key(name), account.id, account.password_hash)).rowcount
        if changed:
            conn.execute("INSERT INTO former_names (account_id, name, name_key) VALUES (?, ?, ?)",
                         (account.id, account.name, name_key(account.name)))
            conn.execute("DELETE FROM account_sessions WHERE account_id = ? AND token_hash <> ?",
                         (account.id, hash_token(keep_session or "")))
    return bool(changed)


def rename_member(conn: sqlite3.Connection, member_id: str, name: str, keep_session: str | None = None) -> None:
    """Somebody with a personal link, which goes on working wherever it was opened; whoever signs in with
    a password has to do it anew elsewhere, as in `rename`. A newcomer keeps no earlier name: nothing
    stands under it, and whoever has the code could reserve one after the other."""
    with transaction(conn):
        _check_free(conn, name, member_id)
        before, approved = conn.execute("SELECT name, approved_at FROM members WHERE id = ?", (member_id,)).fetchone()
        if approved is not None:
            conn.execute("INSERT INTO former_names (member_id, name, name_key) VALUES (?, ?, ?)", (member_id, before, name_key(before)))
        conn.execute("UPDATE members SET name = ? WHERE id = ?", (name, member_id))
        if keep_session is not None:
            _end_member_sessions(conn, member_id, keep_session)


# --- who one is in the tree --------------------------------------------------------------

def _is_somebody(conn: sqlite3.Connection, person: str | None) -> bool:
    """Whether a member who is in is this person already. Inside the transaction that links somebody."""
    return conn.execute("""SELECT 1 FROM accounts WHERE person = :person AND removed_at IS NULL
                           UNION ALL SELECT 1 FROM members m JOIN branches b ON b.id = m.branch_id
                           WHERE m.person = :person AND m.approved_at IS NOT NULL AND m.revoked_at IS NULL
                             AND b.revoked_at IS NULL""", {"person": person}).fetchone() is not None


def choose_person(conn: sqlite3.Connection, account_id: str, person: str | None) -> bool:
    """Their own choice, which counts at once. It is made only once: after that an administrator changes it, so
    neither a slip nor a stolen session makes somebody another person. False if the account was removed."""
    with transaction(conn):
        account = by_id(conn, account_id)
        if account is None:
            return False
        if account.person is not None and account.person != person:
            raise PersonSet
        if person is None or account.person == person:
            return True
        if _is_somebody(conn, person):
            raise PersonTaken
        conn.execute("UPDATE accounts SET person = ? WHERE id = ?", (person, account_id))
    return True


# --- members with a password -------------------------------------------------------------
# They came with a family code and chose it themselves (family.py). Everything else about them is as of a
# viewer with a personal link: the session (access.py), the approval and what they see. No two people sign
# in with the same name, whether they are here or in `accounts`.

@dataclass(frozen=True)
class Member:
    id: str
    name: str
    password_hash: str      # '' while they have to choose a new one


def _member(row: sqlite3.Row | None) -> Member | None:
    return Member(row["id"], row["name"], row["password_hash"]) if row and row["password_hash"] is not None else None


def member_by_id(conn: sqlite3.Connection, member_id: str) -> Member | None:
    """None also for somebody who has a link and no password."""
    return _member(conn.execute("SELECT * FROM members WHERE id = ? AND revoked_at IS NULL", (member_id,)).fetchone())


def member_by_name(conn: sqlite3.Connection, name: str, choosing: bool = False) -> Member | None:
    """`choosing`: also who has no password at the moment, but keeps the name."""
    rows = conn.execute("""SELECT m.* FROM members m JOIN branches b ON b.id = m.branch_id
                           WHERE m.password_hash IS NOT NULL AND m.revoked_at IS NULL AND b.revoked_at IS NULL""")
    return next((_member(r) for r in rows if name_key(r["name"]) == name_key(name) and (r["password_hash"] or choosing)), None)


def take_name(conn: sqlite3.Connection, name: str) -> None:
    """Inside the transaction that adds the member."""
    _check_free(conn, name, "")


def _end_member_sessions(conn: sqlite3.Connection, member_id: str, keep_session: str | None) -> None:
    conn.execute("DELETE FROM sessions WHERE member_id = ? AND token_hash <> ?", (member_id, hash_token(keep_session or "")))


def set_member_password(conn: sqlite3.Connection, member: Member, password: str, keep_session: str | None) -> bool:
    """Ends the other sessions, and the link a new one was chosen with. False as in `set_password`."""
    check_new_password(password, member.name)
    new_hash = hash_password(password)
    with transaction(conn):
        changed = conn.execute(
            "UPDATE members SET password_hash = ?, token_hash = ? WHERE id = ? AND password_hash = ? AND revoked_at IS NULL",
            (new_hash, new_token()[1], member.id, member.password_hash)).rowcount
        if changed:
            _end_member_sessions(conn, member.id, keep_session)
    return bool(changed)


def forget_member_password(conn: sqlite3.Connection, member: Member) -> str:
    """The token of a link with which they choose a new one. The old one ends now, and so does every session."""
    token, token_hash = new_token()
    with transaction(conn):
        conn.execute("UPDATE members SET password_hash = '', token_hash = ? WHERE id = ? AND revoked_at IS NULL", (token_hash, member.id))
        _end_member_sessions(conn, member.id, None)
    return token


def _keep_an_administrator(conn: sqlite3.Connection, account_id: str) -> None:
    """Inside the transaction that takes the role away, or two at once would leave nobody."""
    if not conn.execute("SELECT 1 FROM accounts WHERE role = ? AND removed_at IS NULL AND id <> ?",
                        (ADMIN, account_id)).fetchone():
        raise LastAdministrator


# What an administrator has made to let others in, while it still lets somebody in: the table, the column
# that ends a row, and which rows. A personal link that was opened belongs to whoever is in with it.
_HANDED_OUT = {
    "invitations": ("invitations", "withdrawn_at",
                    "invited_by = :maker AND used_at IS NULL AND withdrawn_at IS NULL AND expires_at > :now"),
    "codes": ("family_codes", "withdrawn_at", "made_by = :maker AND withdrawn_at IS NULL AND expires_at > :now"),
    "links": ("members", "revoked_at", "made_by = :maker AND opened_at IS NULL AND revoked_at IS NULL"),
}


def handed_out(conn: sqlite3.Connection, account_id: str) -> dict[str, int]:
    """How many of each `remove` and a lower role would withdraw."""
    values = {"maker": account_id, "now": now()}
    return {what: conn.execute(f"SELECT COUNT(*) FROM {table} WHERE {which}", values).fetchone()[0]
            for what, (table, _, which) in _HANDED_OUT.items()}


def let_in(conn: sqlite3.Connection, account_id: str) -> list[str]:
    """The names of those who are in with a link or a code this account made. They stay."""
    return [row["name"] for row in conn.execute(
        """SELECT m.name FROM members m LEFT JOIN family_codes c ON c.id = m.code_id
           WHERE m.revoked_at IS NULL AND (c.made_by = :maker OR m.made_by = :maker AND m.opened_at IS NOT NULL)
           UNION ALL SELECT a.name FROM accounts a JOIN family_codes c ON c.id = a.code_id
           WHERE a.removed_at IS NULL AND c.made_by = :maker AND a.id <> :maker""", {"maker": account_id})]


def _withdraw_handed_out(conn: sqlite3.Connection, account_id: str) -> None:
    """Inside the transaction that takes the role away, so nobody comes in between."""
    for table, ended, which in _HANDED_OUT.values():
        conn.execute(f"UPDATE {table} SET {ended} = :now WHERE {which}", {"maker": account_id, "now": now()})


def set_role(conn: sqlite3.Connection, account_id: str, role: str) -> bool:
    with transaction(conn):
        account = by_id(conn, account_id)
        if account and account.role == ADMIN and role != ADMIN:
            _keep_an_administrator(conn, account_id)
            _withdraw_handed_out(conn, account_id)
        conn.execute("UPDATE accounts SET role = ? WHERE id = ? AND removed_at IS NULL", (role, account_id))
    return account is not None


def set_publishes(conn: sqlite3.Connection, account_id: str, publishes: bool) -> bool:
    """What waits for a review already goes on waiting. False if this is no editor."""
    return bool(conn.execute("UPDATE accounts SET publishes = ? WHERE id = ? AND role <> ? AND removed_at IS NULL",
                             (publishes, account_id, ADMIN)).rowcount)


def remove(conn: sqlite3.Connection, account_id: str) -> bool:
    """The row stays, because what they contributed stays under their name."""
    with transaction(conn):
        account = by_id(conn, account_id)
        if account:
            if account.role == ADMIN:
                _keep_an_administrator(conn, account_id)
            _withdraw_handed_out(conn, account_id)
            conn.execute("UPDATE accounts SET removed_at = ?, password_hash = '' WHERE id = ?", (now(), account_id))
            conn.execute("DELETE FROM account_sessions WHERE account_id = ?", (account_id,))
            conn.execute("DELETE FROM known_browsers WHERE account_id = ?", (account_id,))
    return account is not None


# --- sessions --------------------------------------------------------------------------

def open_session(conn: sqlite3.Connection, account: Account, old_token: str | None) -> str | None:
    """None if the password was changed or the account removed since `account` was read."""
    token, token_hash = new_token()
    with transaction(conn):
        conn.execute("DELETE FROM account_sessions WHERE expires_at <= ? OR token_hash = ?",
                     (now(), hash_token(old_token or "")))
        opened = conn.execute(
            """INSERT INTO account_sessions (token_hash, account_id, created_at, expires_at)
               SELECT ?, id, ?, ? FROM accounts WHERE id = ? AND password_hash = ? AND removed_at IS NULL""",
            (token_hash, now(), now() + SESSION_SECONDS, account.id, account.password_hash)).rowcount
    return token if opened else None


def session_account(conn: sqlite3.Connection, token: str | None) -> Account | None:
    if not token:
        return None
    return _account(conn.execute(
        """SELECT a.* FROM account_sessions s JOIN accounts a ON a.id = s.account_id
           WHERE s.token_hash = ? AND s.expires_at > ? AND a.removed_at IS NULL""",
        (hash_token(token), now())).fetchone())


def close_session(conn: sqlite3.Connection, token: str | None) -> None:
    conn.execute("DELETE FROM account_sessions WHERE token_hash = ?", (hash_token(token or ""),))


def end_sessions(conn: sqlite3.Connection, account_id: str) -> None:
    conn.execute("DELETE FROM account_sessions WHERE account_id = ?", (account_id,))


# A browser that has signed in before has its own count of wrong passwords. Whoever tries
# passwords for somebody's name can make strangers wait, but not the owner at home.

def remember_browser(conn: sqlite3.Connection, account_id: str, old_token: str | None) -> str:
    token, token_hash = new_token()
    with transaction(conn):
        conn.execute("DELETE FROM known_browsers WHERE created_at <= ? OR token_hash = ?",
                     (now() - KNOWN_BROWSER_SECONDS, hash_token(old_token or "")))
        conn.execute("INSERT INTO known_browsers (token_hash, account_id, created_at) VALUES (?, ?, ?)",
                     (token_hash, account_id, now()))
    return token


def attempts_key(conn: sqlite3.Connection, name: str, browser: str | None) -> str:
    """Under what a wrong password for this name is counted, whether or not there is such an account."""
    known = browser and conn.execute(
        """SELECT 1 FROM known_browsers k JOIN accounts a ON a.id = k.account_id
           WHERE k.token_hash = ? AND k.created_at > ? AND a.name_key = ? AND a.removed_at IS NULL""",
        (hash_token(browser), now() - KNOWN_BROWSER_SECONDS, name_key(name))).fetchone()
    return f"browser {hash_token(browser)}" if known else f"name {hash_token(name_key(name))}"


# --- invitations -----------------------------------------------------------------------

def invite(conn: sqlite3.Connection, name: str, person: str | None, invited_by: str) -> tuple[str, str]:
    """(id, token). `name` is for the list; the invited person chooses their own."""
    invitation_id, (token, token_hash) = new_id(), new_token()
    conn.execute(
        """INSERT INTO invitations (id, token_hash, name, role, person, invited_by, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (invitation_id, token_hash, name, EDITOR, person, invited_by, now(), now() + INVITATION_SECONDS))
    return invitation_id, token


def open_invitations(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute(
        """SELECT * FROM invitations WHERE used_at IS NULL AND withdrawn_at IS NULL AND expires_at > ?
           ORDER BY created_at, rowid""", (now(),)).fetchall()


def invitation(conn: sqlite3.Connection, token: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM invitations WHERE token_hash = ?", (hash_token(token),)).fetchone()
    if row is None:
        raise UnknownToken
    if row["used_at"] is not None or row["withdrawn_at"] is not None or row["expires_at"] <= now():
        raise DeadToken
    return row


def accept(conn: sqlite3.Connection, token: str, name: str, password: str) -> Account:
    invitation(conn, token)     # before the slow part
    check_new_password(password, name)
    password_hash = hash_password(password)
    with transaction(conn):
        row = invitation(conn, token)       # again, now that nobody else can use it
        # Somebody may have said meanwhile that they are this person; then the page asks who has come.
        person = None if _is_somebody(conn, row["person"]) else row["person"]
        account_id = _insert(conn, name, row["role"], password_hash, person)
        conn.execute("UPDATE invitations SET used_at = ? WHERE id = ?", (now(), row["id"]))
    return by_id(conn, account_id)


def join_as_editor(conn: sqlite3.Connection, code: Callable[[], sqlite3.Row], name: str, password: str) -> Account:
    """With a family code for editors. `code` reads it, and raises if it lets nobody in any more."""
    password_hash = hash_password(password)
    with transaction(conn):
        account_id = _insert(conn, name, EDITOR, password_hash, None, code()["id"])
    return by_id(conn, account_id)


def withdraw(conn: sqlite3.Connection, invitation_id: str) -> bool:
    return bool(conn.execute(
        "UPDATE invitations SET withdrawn_at = ? WHERE id = ? AND used_at IS NULL AND withdrawn_at IS NULL",
        (now(), invitation_id)).rowcount)
