"""Who may come in: tokens, links, sessions, the attempt limit and what the log may say.

A token is shown once, when it is made. The database holds only its SHA-256, which is
enough for a random 256-bit value (nothing to guess, so no slow password hash).

Every check joins the link and its branch again, so a revocation works on the next
request of a session that is already open.
"""

import hashlib
import ipaddress
import logging
import re
import secrets
import sqlite3
import threading
import time
from dataclasses import dataclass

from .sight import EVERYTHING

MEMBER_SESSION_SECONDS = 180 * 24 * 3600
MAX_FAILURES = 20
FAILURE_WINDOW_SECONDS = 300


def now() -> int:
    return int(time.time())


def new_id() -> str:
    return secrets.token_hex(8)


def new_token() -> tuple[str, str]:
    token = secrets.token_urlsafe(32)
    return token, hash_token(token)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8", "replace")).hexdigest()


# --- links and keys ------------------------------------------------------------------

@dataclass(frozen=True)
class Publisher:
    branch_id: str
    branch_title: str


@dataclass(frozen=True)
class Grant:
    """One branch a member session opens, and how much of it (sight.py)."""
    member_id: str
    member_name: str
    branch_id: str
    branch_title: str
    can_download: bool
    approved: bool
    sight: str

    @property
    def whole(self) -> bool:
        return self.approved and self.sight == EVERYTHING


@dataclass(frozen=True)
class Event:
    link_id: str
    name: str
    branch_id: str
    expires_at: int


class UnknownToken(Exception):
    """No such token: possibly somebody guessing."""


class DeadToken(Exception):
    """A real token that is revoked or expired. Its holder is not guessing."""


def publisher_for(conn: sqlite3.Connection, token: str) -> Publisher:
    row = conn.execute(
        """SELECT b.id, b.title, k.revoked_at AS key_revoked, b.revoked_at AS branch_revoked
           FROM publisher_keys k JOIN branches b ON b.id = k.branch_id
           WHERE k.token_hash = ?""", (hash_token(token),)).fetchone()
    if row is None:
        raise UnknownToken
    if row["key_revoked"] is not None or row["branch_revoked"] is not None:
        raise DeadToken
    return Publisher(row["id"], row["title"])


def download_for(conn: sqlite3.Connection, token: str) -> Grant:
    """A member link used as a connection code by somebody else's app."""
    row = conn.execute(
        """SELECT m.id AS member_id, m.name, m.can_download, m.approved_at, m.sight, b.id AS branch_id, b.title,
                  m.revoked_at AS link_revoked, b.revoked_at AS branch_revoked
           FROM members m JOIN branches b ON b.id = m.branch_id
           WHERE m.token_hash = ?""", (hash_token(token),)).fetchone()
    if row is None:
        raise UnknownToken
    if row["link_revoked"] is not None or row["branch_revoked"] is not None or not row["can_download"]:
        raise DeadToken
    grant = Grant(row["member_id"], row["name"], row["branch_id"], row["title"], True,
                  row["approved_at"] is not None, row["sight"])
    if not grant.whole:         # the package holds everything
        raise DeadToken
    return grant


def member_link(conn: sqlite3.Connection, token: str) -> str:
    row = conn.execute(
        """SELECT m.id, m.revoked_at AS link_revoked, b.revoked_at AS branch_revoked
           FROM members m JOIN branches b ON b.id = m.branch_id
           WHERE m.token_hash = ?""", (hash_token(token),)).fetchone()
    if row is None:
        raise UnknownToken
    if row["link_revoked"] is not None or row["branch_revoked"] is not None:
        raise DeadToken
    return row["id"]


def event_link(conn: sqlite3.Connection, token: str) -> str:
    row = conn.execute(
        """SELECT e.id, e.expires_at, e.revoked_at AS link_revoked, b.revoked_at AS branch_revoked
           FROM event_links e JOIN branches b ON b.id = e.branch_id
           WHERE e.token_hash = ?""", (hash_token(token),)).fetchone()
    if row is None:
        raise UnknownToken
    if (row["link_revoked"] is not None or row["branch_revoked"] is not None
            or row["expires_at"] <= now()):
        raise DeadToken
    return row["id"]


# --- sessions ------------------------------------------------------------------------

def open_member_session(conn: sqlite3.Connection, member_id: str, old_token: str | None) -> tuple[str, int]:
    """A new session for the link. Other branches the browser could already see come along, so a
    relative invited to two branches sees both. Of the same branch only the new link counts: on a
    shared tablet, what one sends must not carry the name of the other. The token is always a fresh one."""
    token, token_hash = new_token()
    created, expires = now(), now() + MEMBER_SESSION_SECONDS
    (branch_id,) = conn.execute("SELECT branch_id FROM members WHERE id = ?", (member_id,)).fetchone()
    members = {member_id} | {g.member_id for g in member_grants(conn, old_token) if g.branch_id != branch_id}
    conn.execute("BEGIN IMMEDIATE")
    try:
        _drop_sessions(conn, old_token)
        conn.execute("UPDATE members SET opened_at = COALESCE(opened_at, ?) WHERE id = ?", (created, member_id))
        conn.executemany(
            "INSERT INTO sessions (token_hash, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            [(token_hash, m, created, expires) for m in members])
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    return token, expires


def open_event_session(conn: sqlite3.Connection, link_id: str, old_token: str | None) -> tuple[str, int]:
    token, token_hash = new_token()
    conn.execute("BEGIN IMMEDIATE")
    try:
        _drop_sessions(conn, old_token)
        expires = conn.execute("SELECT expires_at FROM event_links WHERE id = ?", (link_id,)).fetchone()[0]
        conn.execute(
            "INSERT INTO sessions (token_hash, event_link_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (token_hash, link_id, now(), expires))
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    return token, expires


def _drop_sessions(conn: sqlite3.Connection, old_token: str | None) -> None:
    conn.execute("DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?",
                 (now(), hash_token(old_token or "")))


def close_member_session(conn: sqlite3.Connection, token: str | None) -> None:
    conn.execute("DELETE FROM sessions WHERE token_hash = ? AND member_id IS NOT NULL", (hash_token(token or ""),))


def member_grants(conn: sqlite3.Connection, token: str | None) -> list[Grant]:
    if not token:
        return []
    rows = conn.execute(
        """SELECT m.id AS member_id, m.name, m.can_download, m.approved_at, b.id AS branch_id, b.title,
                  CASE WHEN m.approved_at IS NULL AND c.entry IS NOT 'at once' THEN 'nothing' ELSE m.sight END AS sight
           FROM sessions s
           JOIN members m ON m.id = s.member_id
           JOIN branches b ON b.id = m.branch_id
           LEFT JOIN family_codes c ON c.id = m.code_id
           WHERE s.token_hash = ? AND s.expires_at > ?
             AND m.revoked_at IS NULL AND b.revoked_at IS NULL
           ORDER BY b.title, m.created_at""", (hash_token(token), now())).fetchall()
    return [Grant(r["member_id"], r["name"], r["branch_id"], r["title"], bool(r["can_download"]),
                  r["approved_at"] is not None, r["sight"]) for r in rows]


def event_session(conn: sqlite3.Connection, token: str | None) -> Event | None:
    if not token:
        return None
    row = conn.execute(
        """SELECT e.id, e.name, e.branch_id, e.expires_at
           FROM sessions s
           JOIN event_links e ON e.id = s.event_link_id
           JOIN branches b ON b.id = e.branch_id
           WHERE s.token_hash = ? AND s.expires_at > ? AND e.expires_at > ?
             AND e.revoked_at IS NULL AND b.revoked_at IS NULL""",
        (hash_token(token), now(), now())).fetchone()
    return Event(row["id"], row["name"], row["branch_id"], row["expires_at"]) if row else None


# --- attempt limit -------------------------------------------------------------------

class AttemptLimit:
    """Unknown tokens and wrong passwords per address, and wrong passwords per account. Past the
    limit the caller waits, even with a good one; otherwise the answer would still tell a guesser
    when they hit one. Refused attempts are not counted, so nobody waits longer than the window.
    Sessions that are already open are not affected."""

    def __init__(self, most: int = MAX_FAILURES) -> None:
        self._most = most
        self._failures: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _key(address: str) -> str:
        # One household or server owns a whole IPv6 /64, so single addresses mean nothing.
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            return address
        if ip.version == 4:
            return address
        if ip.ipv4_mapped:
            return str(ip.ipv4_mapped)
        return str(ipaddress.ip_network((int(ip), 64), strict=False))

    def _recent(self, key: str, moment: float) -> list[float]:
        return [t for t in self._failures.get(key, []) if t > moment - FAILURE_WINDOW_SECONDS]

    def wait_seconds(self, address: str) -> int:
        moment = time.monotonic()
        with self._lock:
            return self._wait(self._recent(self._key(address), moment), moment)

    def _wait(self, recent: list[float], moment: float) -> int:
        if len(recent) < self._most:
            return 0
        return max(1, int(recent[0] + FAILURE_WINDOW_SECONDS - moment) + 1)

    def failed(self, address: str) -> None:
        with self._lock:
            self._add(self._key(address), time.monotonic())

    def _add(self, key: str, moment: float) -> None:
        self._failures[key] = self._recent(key, moment) + [moment]
        if len(self._failures) > 10_000:
            self._failures = {k: v for k in self._failures if (v := self._recent(k, moment))}

    def begin(self, address: str) -> int:
        """Counts the attempt before its outcome is known, because a password takes a while to
        check and many could be tried at the same moment. `succeeded` takes it back."""
        moment, key = time.monotonic(), self._key(address)
        with self._lock:
            if wait := self._wait(self._recent(key, moment), moment):
                return wait
            self._add(key, moment)
        return 0

    def succeeded(self, address: str) -> None:
        with self._lock:
            if counted := self._failures.get(self._key(address)):
                counted.pop()


# --- log -----------------------------------------------------------------------------

_LINK_PATH = re.compile(r"^(/+[ie]/+).*", re.IGNORECASE | re.DOTALL)
_TOKEN_LIKE = re.compile(r"[A-Za-z0-9_-]{40,}")


def redact_path(path: str) -> str:
    """No tokens, and no query string either: a search holds a relative's name."""
    path = path.split("?", 1)[0]
    return _TOKEN_LIKE.sub("***", _LINK_PATH.sub(r"\1***", path))


class RedactAccessLog(logging.Filter):
    """uvicorn logs (address, method, path, http version, status)."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(redact_path(a) if isinstance(a, str) and a.startswith("/") else a
                                for a in record.args)
        return True


def install_log_redaction() -> None:
    logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, RedactAccessLog) for f in logger.filters):
        logger.addFilter(RedactAccessLog())
