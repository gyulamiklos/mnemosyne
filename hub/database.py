"""SQLite without an ORM. Times are whole seconds since 1970, UTC."""

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

DB_NAME = "hub.db"

# One entry per schema version; `PRAGMA user_version` says how many have run.
# Never edit an entry that has been released: append one.
MIGRATIONS = [
    """
    CREATE TABLE branches (
        id          TEXT PRIMARY KEY,
        title       TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        revoked_at  INTEGER
    );
    CREATE TABLE publisher_keys (
        id          TEXT PRIMARY KEY,
        branch_id   TEXT NOT NULL REFERENCES branches(id),
        token_hash  TEXT NOT NULL UNIQUE,
        created_at  INTEGER NOT NULL,
        revoked_at  INTEGER
    );
    CREATE TABLE members (
        id            TEXT PRIMARY KEY,
        branch_id     TEXT NOT NULL REFERENCES branches(id),
        name          TEXT NOT NULL,
        can_download  INTEGER NOT NULL DEFAULT 0,
        token_hash    TEXT NOT NULL UNIQUE,
        created_at    INTEGER NOT NULL,
        revoked_at    INTEGER
    );
    CREATE TABLE event_links (
        id          TEXT PRIMARY KEY,
        branch_id   TEXT NOT NULL REFERENCES branches(id),
        name        TEXT NOT NULL,
        token_hash  TEXT NOT NULL UNIQUE,
        created_at  INTEGER NOT NULL,
        expires_at  INTEGER NOT NULL,
        revoked_at  INTEGER
    );
    CREATE TABLE sessions (
        token_hash     TEXT NOT NULL,
        member_id      TEXT REFERENCES members(id),
        event_link_id  TEXT REFERENCES event_links(id),
        created_at     INTEGER NOT NULL,
        expires_at     INTEGER NOT NULL,
        CHECK ((member_id IS NULL) <> (event_link_id IS NULL)),
        UNIQUE (token_hash, member_id),
        UNIQUE (token_hash, event_link_id)
    );
    CREATE TABLE submissions (
        id             TEXT PRIMARY KEY,
        branch_id      TEXT NOT NULL REFERENCES branches(id),
        member_id      TEXT REFERENCES members(id),
        event_link_id  TEXT REFERENCES event_links(id),
        author_name    TEXT NOT NULL,
        kind           TEXT NOT NULL
                       CHECK (kind IN ('photo', 'identify', 'story', 'correction', 'relative')),
        payload        TEXT NOT NULL DEFAULT '{}',
        files          TEXT NOT NULL DEFAULT '[]',
        status         TEXT NOT NULL DEFAULT 'new'
                       CHECK (status IN ('new', 'accepted', 'rejected')),
        created_at     INTEGER NOT NULL
    );
    CREATE INDEX submissions_by_branch ON submissions (branch_id, status);
    """,
    """
    CREATE TABLE packages (
        id            TEXT PRIMARY KEY,
        branch_id     TEXT NOT NULL REFERENCES branches(id),
        title         TEXT NOT NULL,
        digest        TEXT NOT NULL,
        published_at  TEXT NOT NULL,
        counts        TEXT NOT NULL,
        received_at   INTEGER NOT NULL
    );
    ALTER TABLE branches ADD COLUMN package_id TEXT REFERENCES packages(id);
    ALTER TABLE branches ADD COLUMN previous_package_id TEXT REFERENCES packages(id);
    """,
    # waiting_bytes: the size of the original while the hub still has it, then 0
    """
    ALTER TABLE submissions ADD COLUMN repeat_key TEXT;
    ALTER TABLE submissions ADD COLUMN waiting_bytes INTEGER NOT NULL DEFAULT 0;
    CREATE UNIQUE INDEX submissions_once ON submissions (COALESCE(member_id, event_link_id), repeat_key);
    """,
    # The hub's own tree, see live.py. It belongs to everybody invited to the branch it came from.
    """
    CREATE TABLE live_tree (
        one        INTEGER PRIMARY KEY DEFAULT 1 CHECK (one = 1),
        tree_id    TEXT NOT NULL,
        branch_id  TEXT NOT NULL REFERENCES branches(id),
        title      TEXT NOT NULL,
        since      INTEGER NOT NULL
    );
    """,
    # People with a password, see accounts.py. `person` is a stable_id of the live tree.
    """
    CREATE TABLE accounts (
        id             TEXT PRIMARY KEY,
        name           TEXT NOT NULL,
        name_key       TEXT NOT NULL,
        role           TEXT NOT NULL CHECK (role IN ('administrator', 'editor')),
        password_hash  TEXT NOT NULL,
        person         TEXT,
        created_at     INTEGER NOT NULL,
        removed_at     INTEGER
    );
    CREATE UNIQUE INDEX accounts_by_name ON accounts (name_key) WHERE removed_at IS NULL;
    CREATE TABLE account_sessions (
        token_hash  TEXT PRIMARY KEY,
        account_id  TEXT NOT NULL REFERENCES accounts(id),
        created_at  INTEGER NOT NULL,
        expires_at  INTEGER NOT NULL
    );
    CREATE TABLE known_browsers (
        token_hash  TEXT PRIMARY KEY,
        account_id  TEXT NOT NULL REFERENCES accounts(id),
        created_at  INTEGER NOT NULL
    );
    CREATE TABLE invitations (
        id            TEXT PRIMARY KEY,
        token_hash    TEXT NOT NULL UNIQUE,
        name          TEXT NOT NULL,
        role          TEXT NOT NULL CHECK (role = 'editor'),
        person        TEXT,
        invited_by    TEXT NOT NULL REFERENCES accounts(id),
        created_at    INTEGER NOT NULL,
        expires_at    INTEGER NOT NULL,
        used_at       INTEGER,
        withdrawn_at  INTEGER
    );
    ALTER TABLE members ADD COLUMN person TEXT;
    """,
    # What somebody changes, see drafts.py. The trees are two copies of live: what became of it,
    # and what it was. `message` is the editor's, `answer` the administrator's.
    """
    CREATE TABLE drafts (
        id            TEXT PRIMARY KEY,
        account_id    TEXT NOT NULL REFERENCES accounts(id),
        tree_id       TEXT UNIQUE,
        base_id       TEXT UNIQUE,
        state         TEXT NOT NULL DEFAULT 'draft'
                      CHECK (state IN ('draft', 'submitted', 'accepted', 'partly accepted', 'returned', 'rejected')),
        message       TEXT,
        answer        TEXT,
        created_at    INTEGER NOT NULL,
        submitted_at  INTEGER,
        CHECK ((tree_id IS NULL) = (base_id IS NULL)),
        CHECK (tree_id IS NOT NULL OR state NOT IN ('draft', 'submitted', 'returned'))
    );
    CREATE UNIQUE INDEX one_draft_each ON drafts (account_id) WHERE state IN ('draft', 'submitted', 'returned');
    """,
    # The review. `decision` says what became of each change, `result` what a contribution became.
    # An entry of `history` is one replacement of live, see history.py: `was` is the tree that was
    # live before, `kept` whether it is still there, `items` what was taken over.
    """
    ALTER TABLE drafts ADD COLUMN decided_at INTEGER;
    ALTER TABLE drafts ADD COLUMN decided_by TEXT REFERENCES accounts(id);
    ALTER TABLE drafts ADD COLUMN decision TEXT;
    ALTER TABLE submissions ADD COLUMN decided_at INTEGER;
    ALTER TABLE submissions ADD COLUMN decided_by TEXT REFERENCES accounts(id);
    ALTER TABLE submissions ADD COLUMN result TEXT;
    CREATE TABLE history (
        number       INTEGER PRIMARY KEY AUTOINCREMENT,
        id           TEXT NOT NULL UNIQUE,
        at           INTEGER NOT NULL,
        what         TEXT NOT NULL CHECK (what IN ('proposal', 'contributions', 'back')),
        done_by      TEXT NOT NULL REFERENCES accounts(id),
        proposed_by  TEXT NOT NULL DEFAULT '[]',
        items        TEXT NOT NULL DEFAULT '[]',
        back_to      TEXT REFERENCES history(id),
        was          TEXT NOT NULL,
        kept         INTEGER NOT NULL DEFAULT 1
    );
    """,
    # Whom the sender had pinned, a stable_id: the tree opens there for whoever is not in it.
    "ALTER TABLE live_tree ADD COLUMN start TEXT",
    # `event` is the stable_id of the event in the tree whose guests a link is for. `taken` is when
    # the camera says a photo was made. `looks` are the fingerprints of alike.py, by the file.
    """
    ALTER TABLE event_links ADD COLUMN event TEXT;
    ALTER TABLE submissions ADD COLUMN taken TEXT;
    CREATE TABLE looks (
        file  TEXT PRIMARY KEY,
        look  BLOB
    );
    """,
    # The key of somebody's desktop app, and what it has sent, see uploads.py. An upload has a tree
    # of its own until it is settled, then it belongs to the draft it went into. `answers` and
    # `seen` spare its sender the same questions the next time. `links` are the people they have
    # said are the same: `theirs` in their project, `ours` in the hub's tree.
    """
    CREATE TABLE app_keys (
        id          TEXT PRIMARY KEY,
        account_id  TEXT NOT NULL REFERENCES accounts(id),
        token_hash  TEXT NOT NULL UNIQUE,
        created_at  INTEGER NOT NULL,
        used_at     INTEGER,
        revoked_at  INTEGER
    );
    CREATE UNIQUE INDEX one_key_each ON app_keys (account_id) WHERE revoked_at IS NULL;
    CREATE TABLE uploads (
        id           TEXT PRIMARY KEY,
        account_id   TEXT NOT NULL REFERENCES accounts(id),
        tree_id      TEXT UNIQUE,
        draft_id     TEXT REFERENCES drafts(id) ON DELETE CASCADE,
        title        TEXT NOT NULL,
        received_at  INTEGER NOT NULL,
        answers      TEXT NOT NULL DEFAULT '{}',
        seen         TEXT NOT NULL DEFAULT '{}',
        CHECK ((tree_id IS NULL) <> (draft_id IS NULL))
    );
    CREATE UNIQUE INDEX one_upload_each ON uploads (account_id) WHERE tree_id IS NOT NULL;
    CREATE TABLE links (
        account_id  TEXT NOT NULL REFERENCES accounts(id),
        theirs      TEXT NOT NULL,
        ours        TEXT NOT NULL,
        PRIMARY KEY (account_id, theirs)
    );
    """,
    # One code for the whole family, see family.py. Who was a member before stays one and sees
    # everything. For a new row the defaults say the least, so whoever makes one has to say more.
    """
    CREATE TABLE family_codes (
        id            TEXT PRIMARY KEY,
        branch_id     TEXT NOT NULL REFERENCES branches(id),
        name          TEXT NOT NULL,
        token_hash    TEXT NOT NULL UNIQUE,
        entry         TEXT NOT NULL CHECK (entry IN ('at once', 'after approval')),
        sight         TEXT NOT NULL CHECK (sight IN ('tree', 'photos', 'everything')),
        made_by       TEXT NOT NULL REFERENCES accounts(id),
        created_at    INTEGER NOT NULL,
        expires_at    INTEGER NOT NULL,
        withdrawn_at  INTEGER
    );
    ALTER TABLE members ADD COLUMN code_id TEXT REFERENCES family_codes(id);
    ALTER TABLE members ADD COLUMN sight TEXT NOT NULL DEFAULT 'nothing'
        CHECK (sight IN ('nothing', 'tree', 'photos', 'everything'));
    ALTER TABLE members ADD COLUMN approved_at INTEGER;
    ALTER TABLE members ADD COLUMN claims TEXT;
    UPDATE members SET sight = 'everything', approved_at = created_at;
    CREATE INDEX members_by_code ON members (code_id);
    """,
    # What somebody was called before they changed their name: the history and what was sent in hold
    # names, and nobody else is to be found under one of them.
    """
    CREATE TABLE former_names (
        account_id  TEXT REFERENCES accounts(id),
        member_id   TEXT REFERENCES members(id),
        name        TEXT NOT NULL,
        name_key    TEXT NOT NULL,
        CHECK ((account_id IS NULL) <> (member_id IS NULL))
    );
    CREATE INDEX former_names_by_key ON former_names (name_key);
    """,
    # Of a member who came with a family code: they come back with their name and this. NULL is somebody
    # with a personal link only, and '' somebody who has to choose a new one first.
    "ALTER TABLE members ADD COLUMN password_hash TEXT",
    # Which administrator made a personal link, and when it was first opened. NULL is not known: a link
    # from before, or one that the desktop app made with the key of the branch.
    """
    ALTER TABLE members ADD COLUMN made_by TEXT REFERENCES accounts(id);
    ALTER TABLE members ADD COLUMN opened_at INTEGER;
    """,
    # Pages an administrator has taken out of everybody's menu. A row is a hidden one, so a new page is shown.
    "CREATE TABLE hidden_pages (page TEXT PRIMARY KEY CHECK (page IN ('photos', 'events', 'documents', 'connections')))",
    # `publishes`: what this editor submits goes live without a review. Who was an editor before is still
    # reviewed, until an administrator says otherwise. `direct` is an entry of what an administrator has
    # written straight into live, see history.py: 1 while more can come or nobody has asked what it was, 2 after.
    """
    ALTER TABLE accounts ADD COLUMN publishes INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE history ADD COLUMN direct INTEGER NOT NULL DEFAULT 0 CHECK (direct IN (0, 1, 2));
    """,
    # A code can let in editors, who have an account instead of a row in `members`. `code_id` says with
    # which code an account came.
    """
    ALTER TABLE family_codes ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('viewer', 'editor'));
    ALTER TABLE accounts ADD COLUMN code_id TEXT REFERENCES family_codes(id);
    """,
]


def connect(data_dir: Path) -> sqlite3.Connection:
    # FastAPI may run the parts of one request on different threads, never at the same time.
    # A slow disk with a whole gathering writing: better a long wait than an error.
    conn = sqlite3.connect(data_dir / DB_NAME, timeout=60, isolation_level=None,
                           check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[None]:
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def migrate(data_dir: Path) -> None:
    conn = connect(data_dir)
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        # The lock comes before the look, so a server and a command line starting together
        # cannot both run the same step.
        conn.execute("BEGIN IMMEDIATE")
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > len(MIGRATIONS):
            raise RuntimeError(f"hub.db has schema {version}, this program knows {len(MIGRATIONS)}")
        for script in MIGRATIONS[version:]:
            for statement in script.split(";"):
                if statement.strip():
                    conn.execute(statement)
        conn.execute(f"PRAGMA user_version = {len(MIGRATIONS)}")
        conn.execute("COMMIT")
    finally:
        conn.close()
