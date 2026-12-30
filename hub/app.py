"""The hub's HTTP side.

Who may call a route is in `roles.TABLE`, and `authorize` checks it before anything else of every
request; the hub does not start with a route that is not in the table. The routers `member`,
`event`, `publisher` and `download` ask for their credential once more, because their endpoints
work with what it opens. The handlers of the desktop app come from `allowlist.py`, under their
own paths.
"""

import io
import json
import mimetypes
import shutil
import sqlite3
import sys
import time
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Callable, ContextManager, Iterator, Literal, TypeVar
from urllib.parse import unquote

import segno
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import (AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field, FiniteFloat, StringConstraints,
                      TypeAdapter, ValidationError)
from starlette.background import BackgroundTask
from starlette.datastructures import Headers, MutableHeaders

from backend import photo_date

from . import (access, accounts, alike, allowlist, contributed, database, desktop, drafts, editing, family, gallery, history, home, live,
               media, outgoing, packages, pages, people, review, roles, sight, submissions, uploads)
from .package_format import ONLY_AN_ADMINISTRATOR, SEVERAL_BRANCHES, connection_code
from .settings import LOOPBACK, Settings, load_settings
from .tree import Tree

MAX_EVENT_DAYS = 90
MAX_JSON_BYTES = 256 * 2**10
MAX_ACCOUNT_FAILURES = 10    # wrong passwords for one name, in the window of access.AttemptLimit
RAW_BODIES = ("/package", "/live", "/photo", "/photos", "/recording", "/document", "/page")    # these count for themselves

SECURITY_HEADERS = {
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; "
        "media-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; "
        "form-action 'none'; frame-ancestors 'none'; base-uri 'none'"),
}


# --- around every request --------------------------------------------------------------

class Gate:
    """The outermost layer: the headers are on every response, error pages included, and a
    state-changing request from another site is refused before anything runs."""

    def __init__(self, app, secure: bool):
        self.app = app
        self.scheme = "https" if secure else "http"

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in SECURITY_HEADERS.items():
                    headers.setdefault(name, value)
                headers.setdefault("Cache-Control", "no-store")
            await send(message)

        if scope["method"] not in ("GET", "HEAD", "OPTIONS") and not self._same_origin(scope):
            refusal = JSONResponse({"detail": "Request from another site"}, 403)
            return await refusal(scope, receive, send_with_headers)
        if not scope["path"].endswith(RAW_BODIES) and not self._small(scope):
            refusal = JSONResponse({"detail": "The request is too large"}, 413)
            return await refusal(scope, receive, send_with_headers)
        await self.app(scope, receive, send_with_headers)

    @staticmethod
    def _small(scope) -> bool:
        """FastAPI reads a JSON body before it looks at the credential."""
        headers = Headers(scope=scope)
        size = headers.get("content-length", "0")
        return "transfer-encoding" not in headers and size.isdigit() and int(size) <= MAX_JSON_BYTES

    def _same_origin(self, scope) -> bool:
        # These read only the Authorization header, which no other site can add.
        if scope["path"].startswith(("/api/publisher/", "/api/app/")):
            return True
        headers = Headers(scope=scope)
        origin = headers.get("origin", "null")
        if origin == "null":  # what a form sends under "no-referrer", see static/open.js
            return headers.get("sec-fetch-site") == "same-origin"
        return origin.lower() == f"{self.scheme}://{headers.get('host', '')}".lower()


# --- credentials -----------------------------------------------------------------------

def get_db(request: Request) -> Iterator[sqlite3.Connection]:
    conn = database.connect(request.app.state.settings.data_dir)
    try:
        yield conn
    finally:
        conn.close()


Db = Annotated[sqlite3.Connection, Depends(get_db)]


def cookie_name(request: Request, kind: str) -> str:
    # One cookie for each kind: a relative who scans the event's QR code stays signed in as a member.
    return f"__Host-hub_{kind}" if request.app.state.settings.secure else f"hub_{kind}"


def client_address(request: Request) -> str:
    return request.client.host if request.client else ""


def require_member(request: Request, conn: Db) -> list[access.Grant]:
    """For the published branches, which hold everything: only who sees everything has them."""
    grants = [g for g in access.member_grants(conn, request.cookies.get(cookie_name(request, "member"))) if g.whole]
    if not grants:
        raise HTTPException(401, "Member session required")
    return grants


def require_event(request: Request, conn: Db) -> access.Event:
    event = access.event_session(conn, request.cookies.get(cookie_name(request, "event")))
    if event is None:
        raise HTTPException(401, "Event session required")
    return event


def bearer(request: Request, conn: sqlite3.Connection, holder, what: str):
    """Whom the token in the Authorization header belongs to. `holder` is a lookup in `access`."""
    limit: access.AttemptLimit = request.app.state.attempts
    address = client_address(request)
    if wait := limit.wait_seconds(address):
        raise HTTPException(429, "Too many failed attempts", {"Retry-After": str(wait)})
    scheme, _, key = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not key.strip():
        raise HTTPException(401, f"{what} required", {"WWW-Authenticate": "Bearer"})
    try:
        return holder(conn, key.strip())
    except access.UnknownToken:
        limit.failed(address)
    except access.DeadToken:
        pass
    raise HTTPException(401, f"{what} not valid", {"WWW-Authenticate": "Bearer"})


def require_publisher(request: Request, conn: Db) -> access.Publisher:
    return bearer(request, conn, access.publisher_for, "Publisher key")


def require_download(request: Request, conn: Db) -> access.Grant:
    return bearer(request, conn, access.download_for, "Connection code")


def require_app(request: Request, conn: Db) -> accounts.Account:
    return bearer(request, conn, uploads.account_for, "App key")


@dataclass(frozen=True)
class Caller:
    """Somebody who sees the tree: signed in with a password, or with a personal link. `grants` are
    those that count for the route that was called."""
    account: accounts.Account | None
    grants: list[access.Grant]

    @property
    def roles(self) -> set[str]:
        return ({self.account.role} if self.account else set()) | {
            roles.VIEWER if g.approved else roles.NEWCOMER for g in self.grants}

    @property
    def sight(self) -> str:
        """An account sees everything, whatever link was opened in the same browser."""
        if self.account:
            return sight.EVERYTHING
        return min((g.sight for g in self.grants), key=sight.IN_ORDER.index, default=sight.NOTHING)


def grants_for(route: str, conn: sqlite3.Connection, grants: list[access.Grant]) -> list[access.Grant]:
    """The link of one branch says nothing about what may be seen of another."""
    if route.startswith("/api/member/branches"):
        return [g for g in grants if g.whole]
    row = live.current(conn) if grants else None
    return [g for g in grants if row and g.branch_id == row["branch_id"]] or grants


class PageRefused(Exception):
    """A person opened a page they have no session for. They get a page and not JSON."""


CREDENTIALS = {roles.PUBLISHER: require_publisher, roles.APP: require_app, roles.CODE: require_download, roles.GUEST: require_event}


def authorize(request: Request, conn: Db) -> Caller | None:
    """Runs before every endpoint. 401 is for the wrong credential or none, 403 for somebody who
    is signed in and may not do this, or sees too little of the tree for it. What the table does
    not say is refused."""
    if request.method == "HEAD":        # a newer FastAPI adds it to every GET; 403 would tell which paths there are
        raise HTTPException(404, "Not Found")
    route = request.method, request.scope["route"].path
    may = roles.TABLE.get(route, frozenset())
    if roles.ANYBODY in may:
        return None
    try:
        for role, check in CREDENTIALS.items():
            if may == {role}:
                check(request, conn)
                return None
        account = accounts.session_account(conn, request.cookies.get(cookie_name(request, "account")))
        grants = access.member_grants(conn, request.cookies.get(cookie_name(request, "member")))
        if not account and not grants:
            raise HTTPException(401, "Session required")
        caller = Caller(account, grants_for(route[1], conn, grants))
        if not caller.roles & may or not sight.enough(caller.sight, roles.needed_sight(route)):
            raise HTTPException(403, "Not allowed")
        return caller
    except HTTPException:
        if request.url.path.startswith("/api/"):
            raise
        raise PageRefused


def signed_in(caller: Annotated[Caller | None, Depends(authorize)]) -> accounts.Account:
    if caller is None or caller.account is None:
        raise HTTPException(401, "Session required")
    return caller.account


Reader = Annotated[Caller, Depends(authorize)]
SignedIn = Annotated[accounts.Account, Depends(signed_in)]
Member = Annotated[list[access.Grant], Depends(require_member)]
Event = Annotated[access.Event, Depends(require_event)]
Publisher = Annotated[access.Publisher, Depends(require_publisher)]
Download = Annotated[access.Grant, Depends(require_download)]

root = APIRouter()
member = APIRouter(prefix="/api/member", dependencies=[Depends(require_member)])
event = APIRouter(prefix="/api/event", dependencies=[Depends(require_event)])
publisher = APIRouter(prefix="/api/publisher", dependencies=[Depends(require_publisher)])
download = APIRouter(prefix="/api/download", dependencies=[Depends(require_download)])
desktop_app = APIRouter(prefix="/api/app", dependencies=[Depends(require_app)])


# --- opening a link --------------------------------------------------------------------

def check_link(request: Request, conn: sqlite3.Connection, kind: str, token: str) -> str | Response:
    """The link's id, or the page that says why not."""
    limit: access.AttemptLimit = request.app.state.attempts
    address = client_address(request)
    if wait := limit.wait_seconds(address):
        return pages.wait_page(wait)
    try:
        return access.member_link(conn, token) if kind == "member" else access.event_link(conn, token)
    except access.UnknownToken:
        limit.failed(address)
    except access.DeadToken:
        pass
    return pages.bad_link_page()


def show_link(request: Request, conn: sqlite3.Connection, kind: str, token: str) -> Response:
    found = check_link(request, conn, kind, token)
    if isinstance(found, Response):
        return found
    page = pages.open_link_page()   # the one form that is sent without a script
    page.headers["Content-Security-Policy"] = SECURITY_HEADERS["Content-Security-Policy"].replace("form-action 'none'", "form-action 'self'")
    return page


def enter(request: Request, conn: sqlite3.Connection, kind: str, token: str) -> Response:
    found = check_link(request, conn, kind, token)
    if isinstance(found, Response):
        return found
    name = cookie_name(request, kind)
    open_session = access.open_member_session if kind == "member" else access.open_event_session
    session, expires = open_session(conn, found, request.cookies.get(name))
    response = RedirectResponse("/" if kind == "member" else "/upload", 303)
    set_cookie(request, response, kind, session, expires - access.now())
    return response


def set_cookie(request: Request, response: Response, kind: str, value: str, seconds: int) -> None:
    response.set_cookie(cookie_name(request, kind), value, max_age=max(0, seconds), path="/",
                        httponly=True, samesite="lax", secure=request.app.state.settings.secure)


def drop_cookie(request: Request, response: Response, kind: str) -> None:
    response.delete_cookie(cookie_name(request, kind), path="/", httponly=True, samesite="lax",
                           secure=request.app.state.settings.secure)


# A chat app's link preview only sends GET, so GET changes nothing.
@root.get("/i/{token}")
def show_member_link(token: str, request: Request, conn: Db):
    return show_link(request, conn, "member", token)


@root.post("/i/{token}")
def open_member_link(token: str, request: Request, conn: Db):
    return enter(request, conn, "member", token)


@root.get("/e/{token}")
def show_event_link(token: str, request: Request, conn: Db):
    return show_link(request, conn, "event", token)


@root.post("/e/{token}")
def open_event_link(token: str, request: Request, conn: Db):
    return enter(request, conn, "event", token)


@root.get("/healthz", response_class=PlainTextResponse)
def health(conn: Db):
    """For deploy/update.sh. Anybody can ask, so it says nothing else, not even a version."""
    conn.execute("SELECT 1 FROM branches LIMIT 1")
    return "ok"


# The page itself holds nothing of the family, and it is where one signs in. The token of an
# invitation stays behind the # of /join and that of a family code behind the # of /family, so it
# is not in this request.
@root.get("/")
def main_page(request: Request):
    return built_page(request, "hub.html")


@root.get("/join")
def join_page(request: Request):
    return built_page(request, "hub.html")


@root.get("/family")
def family_page(request: Request):
    return built_page(request, "hub.html")


def built_page(request: Request, name: str) -> Response:
    built = request.app.state.settings.page_dir / name
    return FileResponse(built) if built.is_file() else pages.not_built_page()


@root.get("/upload")
def upload_page(request: Request):
    return built_page(request, "event.html")


# --- members and guests ----------------------------------------------------------------

@member.get("/branches")
def member_branches(grants: Member):
    merged: dict[str, dict] = {}
    for g in grants:
        entry = merged.setdefault(g.branch_id, {"id": g.branch_id, "title": g.branch_title,
                                                "can_download": False})
        entry["can_download"] |= g.can_download
    return list(merged.values())


def not_found() -> HTTPException:
    """The same answer for what does not exist and for what is not theirs."""
    return HTTPException(404, "Not found")


def open_branch(branch_id: str, grants: Member, request: Request, conn: Db) -> Iterator[Tree]:
    """The published tree of a branch the member was invited to. The branch of the hub's own tree
    has none: what was deleted from the tree could still be read in a package."""
    current = None
    if any(g.branch_id == branch_id for g in grants) and not is_live_branch(conn, branch_id):
        current = packages.versions(conn, branch_id)["current"]
    if current is None:
        raise not_found()
    tree = Tree(packages.package_folder(request.app.state.settings.data_dir, branch_id, current["id"]), current)
    try:
        yield tree
    finally:
        tree.close()


Branch = Annotated[Tree, Depends(open_branch)]
Offset = Annotated[int, Query(ge=0, le=10**9)]
Limit = Annotated[int, Query(ge=1, le=200)]


def found(answer):
    if answer is None:
        raise not_found()
    return answer


def send_file(path: Path | None, media_type: str = "image/jpeg", download_name: str | None = None) -> FileResponse:
    if path is None or not path.is_file():
        raise not_found()
    # Kept by the phone for an hour, so that going back to a page does not load it again.
    return FileResponse(path, media_type=media_type, filename=download_name,
                        headers={"Cache-Control": "private, max-age=3600"})


@member.get("/branches/{branch_id}")
def branch_info(tree: Branch):
    return tree.info()


@member.get("/branches/{branch_id}/people")
def branch_people(tree: Branch, q: Annotated[str, Query(max_length=200)] = ""):
    return tree.people(q)


@member.get("/branches/{branch_id}/people/{person_id}")
def branch_person(person_id: str, tree: Branch):
    return found(tree.person(person_id))


@member.get("/branches/{branch_id}/photos")
def branch_photos(tree: Branch, person: str | None = None, offset: Offset = 0, limit: Limit = 60):
    return found(tree.photos(person, offset, limit))


@member.get("/branches/{branch_id}/photos/{photo_id}")
def branch_photo(photo_id: str, tree: Branch):
    return found(tree.photo(photo_id))


@member.get("/branches/{branch_id}/photos/{photo_id}/image")
def branch_photo_image(photo_id: str, tree: Branch):
    return send_file(tree.photo_file(photo_id, "images"))


@member.get("/branches/{branch_id}/photos/{photo_id}/thumbnail")
def branch_photo_thumbnail(photo_id: str, tree: Branch):
    return send_file(tree.photo_file(photo_id, "thumbs"))


@member.get("/branches/{branch_id}/documents/{document_id}/files/{number}")
def branch_document_file(document_id: str, number: int, tree: Branch):
    path, media_type, name = found(tree.document_file(document_id, number))
    return send_file(path, media_type, name)


@member.get("/branches/{branch_id}/unnamed-faces")
def branch_unnamed_faces(tree: Branch, offset: Offset = 0, limit: Limit = 60):
    return tree.unnamed_faces(offset, limit)


# --- the live tree ---------------------------------------------------------------------

def tree_access(request: Request, caller: Reader, conn: Db) -> drafts.Access:
    row = found(live.current(conn))
    account = caller.account
    if account is None and all(g.branch_id != row["branch_id"] for g in caller.grants):
        raise not_found()
    # Ids start from 1 in every tree, so an address may name the one it means.
    return drafts.Access(request.app.state.settings.data_dir, request.app.state.trees, conn, row["tree_id"],
                         account and account.id, bool(account and account.role == roles.EDITOR),
                         request.query_params.get("project"), bool(account and account.role == roles.ADMIN), sight=caller.sight,
                         publishes=bool(account and account.role == roles.EDITOR and account.publishes))


TreeAccess = Annotated[drafts.Access, Depends(tree_access)]


def handler_access(request: Request, tree: TreeAccess) -> tuple[drafts.Access, Request]:
    """Stands in for `get_db` of the desktop app, see allowlist.py."""
    return tree, request


@root.get("/api/member/tree")
def shown_tree(tree: TreeAccess, conn: Db):
    """`id` is what the addresses of its files carry as `project`, and every change has to. It is
    an editor's draft while they have one; `live` is there to look at the other."""
    own = tree.own()
    return {"id": tree.shown(), "title": live.current(conn)["title"], "live": tree.live_id,
            "draft": own and own["tree_id"]}


RESTART_DUE = Path("/run/reboot-required")    # Ubuntu's own mark that an update waits for a restart

PACKAGES = Path(sys.prefix) / "requirements-hub.lock"       # put there by deploy/update.sh; not there at home
PACKAGES_DAYS = 60


def packages_old() -> bool:
    try:
        with open(PACKAGES, encoding="utf-8") as file:
            renewed = date.fromisoformat(file.readline().removeprefix("# Renewed ").strip())
    except (OSError, ValueError):
        return False
    return (date.today() - renewed).days > PACKAGES_DAYS


@root.get("/api/home")
def show_home(tree: TreeAccess, caller: Reader, conn: Db, today: date | None = None):
    """`today` is the reader's, whose birthday it may already be when it is not yet on the server."""
    _, role, person = identity(caller, conn)
    page = home.page(tree, person, today or date.today())
    if role == allowlist.ADMIN and RESTART_DUE.exists():
        page["restart_due"] = True
    if role == allowlist.ADMIN and packages_old():
        page["packages_old"] = True
    return page


@root.get("/api/search")
def search_tree(tree: TreeAccess, q: Annotated[str, Query(max_length=200)] = ""):
    return home.search(tree, q)


@root.get("/api/tree")
def show_tree(tree: TreeAccess, caller: Reader, conn: Db):
    """Everybody with their relations, and where to begin: with oneself, else with whom the sender pinned."""
    return people.whole(tree, identity(caller, conn)[2])


@root.get("/api/people/{person_id:int}")
def show_person(person_id: int, tree: TreeAccess):
    return found(people.one(tree, person_id))


@root.get("/api/photos")
def show_photos(tree: TreeAccess):
    """Every photo with its size and day; the files are fetched one by one."""
    return gallery.photos(tree)


@root.get("/api/photos/{photo_id:int}")
def show_photo(photo_id: int, tree: TreeAccess):
    return found(gallery.photo(tree, photo_id))


@root.get("/api/timeline")
def show_timeline(tree: TreeAccess):
    """`/api/events` is the desktop app's list."""
    return gallery.events(tree)


@root.get("/api/timeline/{event_id:int}")
def show_event(event_id: int, tree: TreeAccess):
    return found(gallery.event(tree, event_id))


# --- what only the hub can change -------------------------------------------------------

class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


PhotoDate = Annotated[str | None, AfterValidator(photo_date.read)]      # 1950s, 1950, 1950-03 or 1950-03-04


class PhotoDetails(Strict):
    date: PhotoDate


class NewFace(Strict):
    """`box` in pixels of the photo: left, top, right, bottom."""
    box: tuple[FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat]
    person_id: int


class FacePerson(Strict):
    person_id: int | None


class SentPhoto(Strict):
    filename: Annotated[str, StringConstraints(max_length=300)] = ""


class SentDocument(SentPhoto):
    title: Annotated[str, StringConstraints(max_length=500)] | None = None
    doc_type: Annotated[str, StringConstraints(max_length=100)] | None = None
    date: Annotated[str, StringConstraints(max_length=30)] | None = None
    person_ids: Annotated[list[int], Field(max_length=200)] = []


def edited(tree: drafts.Access, request: Request, change, *args) -> Response:
    return allowlist.written(tree, request, lambda db: change(request.app.state.desktop, db, *args))


@root.patch("/api/images/{image_id:int}")
def change_photo(image_id: int, body: PhotoDetails, tree: TreeAccess, request: Request):
    return edited(tree, request, editing.date_photo, image_id, body.date)


@root.post("/api/images/{image_id:int}/faces")
def add_face(image_id: int, body: NewFace, tree: TreeAccess, request: Request):
    return edited(tree, request, editing.add_face, image_id, body.box, body.person_id)


@root.put("/api/faces/{face_id:int}/person")
def name_face(face_id: int, body: FacePerson, tree: TreeAccess, request: Request):
    return edited(tree, request, editing.name_face, face_id, body.person_id)


@root.delete("/api/faces/{face_id:int}")
def delete_face(face_id: int, tree: TreeAccess, request: Request):
    return edited(tree, request, editing.delete_face, face_id)


async def take_file(request: Request, tree: drafts.Access, look: Callable[[Path], media.Media],
                    change: Callable, *args) -> Response:
    """The body is the file. It is examined before the tree is locked and stored while it is."""
    settings: Settings = request.app.state.settings
    async with submissions.received(request, settings.data_dir, submissions.MAX_PHOTO_BYTES,
                                    settings.min_free_bytes) as file:
        found_out: media.Media | None = None
        try:
            found_out = await media.one_at_a_time(look, file.path)

            def keep(db) -> dict:
                tree.file_room(found_out.path.stat().st_size, settings.member_quota_bytes)
                name = live.store(found_out.path, live.files_folder(settings.data_dir))
                return change(request.app.state.desktop, db, file.sha256, found_out, name, *args)
            return await run_in_threadpool(allowlist.written, tree, request, keep)
        finally:
            if found_out:
                found_out.path.unlink(missing_ok=True)


@root.post("/api/uploads/photo")
async def upload_photo(request: Request, tree: TreeAccess):
    described(request, SentPhoto)
    return await take_file(request, tree, media.photo, editing.add_photo)


@root.post("/api/uploads/document")
async def upload_document(request: Request, tree: TreeAccess):
    """One file makes one document; further pages follow one by one."""
    return await take_file(request, tree, media.document, editing.add_document, described(request, SentDocument))


@root.post("/api/uploads/documents/{doc_id:int}/page")
async def upload_page_of_document(doc_id: int, request: Request, tree: TreeAccess):
    return await take_file(request, tree, media.document, editing.add_page, doc_id, described(request, SentPhoto).filename)


# --- one's own draft ---------------------------------------------------------------------

class OtherValue(Strict):
    value: str | int | None


class Settled(Strict):
    choices: dict[str, Literal["draft", "live"] | OtherValue] = {}


class Submitted(Strict):
    message: Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)] | None = None


class SubmittedDraft(Submitted, Settled):
    """`choices` only from an editor whose work is not reviewed: what stays where live has changed too."""


@contextmanager
def own_draft(tree: drafts.Access) -> Iterator[sqlite3.Row]:
    """Nobody writes to any tree meanwhile. The connections to trees it no longer has are closed."""
    with tree.alone():
        draft = found(tree.own())
        yield draft
        left = live.known_trees(tree.conn)
        for tree_id in {draft["tree_id"], draft["base_id"]} - left:
            tree.trees.forget(tree_id)


def draft_state(tree: drafts.Access) -> dict:
    """While `Access.alone` is held."""
    row = tree.own()
    if row is None:
        return {"state": None, "id": None, "live": tree.live_id}
    versions = drafts.versions(tree.data_dir, row, tree.live_id)
    return {"state": row["state"], "id": row["tree_id"], "live": tree.live_id, "count": len(versions.own()),
            "live_moved": versions.live_moved(), "conflicts": sum(i.conflict for i in versions.against_live()),
            "message": row["message"], "answer": row["answer"], "created_at": iso(row["created_at"]),
            "submitted_at": iso(row["submitted_at"])}


@root.get("/api/draft")
def show_draft(tree: TreeAccess):
    """`id` is the tree the draft is now; it is another one after undoing and bringing up to date."""
    with tree.alone():
        return draft_state(tree)


@root.get("/api/draft/decided")
def list_decided_drafts(tree: TreeAccess):
    """What became of one's earlier proposals, change by change."""
    return [{"id": row["id"], "state": row["state"], "message": row["message"], "answer": row["answer"],
             "submitted_at": iso(row["submitted_at"]), "decided_at": iso(row["decided_at"]),
             **json.loads(row["decision"])} for row in review.decided_by(tree.conn, tree.account_id)]


@root.get("/api/draft/changes")
def list_changes(tree: TreeAccess):
    with own_draft(tree) as draft:
        versions = drafts.versions(tree.data_dir, draft, tree.live_id)
        return drafts.described(versions.own(), versions)


@root.get("/api/draft/told")
def tell_changes(tree: TreeAccess):
    """The same with who and what it is about, as the review tells it."""
    with own_draft(tree) as draft:
        return review.own(tree, draft)


@root.get("/api/draft/undecided")
def tell_conflicts(tree: TreeAccess):
    """What an editor whose work is not reviewed says before it goes live, with both values and whose the other is.
    Nothing without a draft: the page asks once more when the last one has just gone live."""
    with tree.alone():
        draft = tree.own()
        return review.conflicts(tree, draft) if draft else {"items": [], "people": {}, "groups": []}


@root.delete("/api/draft/changes/{change_id}")
def undo_change(change_id: str, tree: TreeAccess):
    """Undoes with it what cannot be without it: the list says so before (`undone_with`)."""
    with own_draft(tree) as draft:
        undone = drafts.undo(tree.conn, tree.data_dir, draft, change_id)
        return {"undone": sorted(undone), **draft_state(tree)}


@root.get("/api/draft/conflicts")
def list_conflicts(tree: TreeAccess):
    with own_draft(tree) as draft:
        versions = drafts.versions(tree.data_dir, draft, tree.live_id)
        return drafts.described([i for i in versions.against_live() if i.conflict], versions, in_live=True)


def own_choices(choices: dict[str, str | OtherValue]) -> dict:
    return {i: how if isinstance(how, str) else {"value": how.value} for i, how in choices.items()}


@root.post("/api/draft/update")
def update_draft(body: Settled, tree: TreeAccess):
    """Brings the draft up to date with live. 409 with the list while something is undecided."""
    decided = own_choices(body.choices)
    with own_draft(tree) as draft:
        try:
            drafts.bring_up_to_date(tree.conn, tree.data_dir, draft, tree.live_id, decided)
        except ValueError:
            raise HTTPException(422, "This change cannot have that value")
        return draft_state(tree)


@root.post("/api/draft/submit")
def submit_draft(body: SubmittedDraft, tree: TreeAccess):
    """On to the review, or straight into live if the editor's work is not reviewed (`review.publish`):
    then there is no draft any more. 409 with the list while something has to be decided first."""
    decided = own_choices(body.choices)
    with own_draft(tree) as draft:
        if uploads.waiting(tree.conn, tree.account_id):
            raise HTTPException(409, uploads.SETTLE_FIRST)
        if not drafts.versions(tree.data_dir, draft, tree.live_id).own():
            raise HTTPException(409, "Nothing has changed yet")
        if tree.publishes:
            if draft["state"] not in drafts.EDITABLE:
                raise HTTPException(409, drafts.FROZEN)
            try:
                review.publish(tree, body.message or None, decided)
            except ValueError:
                raise HTTPException(422, "This change cannot have that value")
            tree.live_id = live.current(tree.conn)["tree_id"]
        else:
            drafts.submit(tree.conn, draft, body.message or None)
        return draft_state(tree)


@root.delete("/api/draft", status_code=204)
def throw_draft_away(tree: TreeAccess):
    with own_draft(tree) as draft:
        drafts.discard(tree.conn, tree.data_dir, draft)


# --- one's own desktop app, and what it has sent ----------------------------------------

@root.get("/api/key")
def show_key(account: SignedIn, conn: Db):
    key = uploads.key_of(conn, account.id)
    return {"created_at": iso(key and key["created_at"]), "used_at": iso(key and key["used_at"])}


class NewKey(Strict):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] = "Mnemosyne"


@root.post("/api/key", status_code=201)
def make_key(account: SignedIn, request: Request, conn: Db, body: NewKey | None = None):
    """`key` is never shown again, and the one before stops working. `code` is the same key together
    with the address this page was opened at, which `Gate` has compared with the page's origin.
    `title` is what the tree is called if this is the code that fills a new hub."""
    settings: Settings = request.app.state.settings
    if account.role == roles.ADMIN and live.current(conn) is None:
        first_branch(conn, (body or NewKey()).title)
    key = uploads.make_key(conn, account.id)
    return {"key": key, "code": connection_code(f"{'https' if settings.secure else 'http'}://{request.headers['host']}", key)}


@root.delete("/api/key", status_code=204)
def withdraw_key(account: SignedIn, conn: Db):
    uploads.withdraw_key(conn, account.id)


class SaidOfUpload(Strict):
    """One of the words in `says` of the question, {"date": day}, or {"child": person} and the like,
    a person of the tree by id or number. None takes the answer back."""
    question: Annotated[str, StringConstraints(max_length=100)]
    answer: Annotated[str, StringConstraints(max_length=100)] | dict[
        Literal["date", "child", "parent", "spouse"], Annotated[str, StringConstraints(max_length=100)]] | None


class TakeUpload(Submitted):
    submit: bool = False


@root.get("/api/upload")
def show_upload(request: Request, caller: Reader, account: SignedIn, conn: Db):
    """What waits to be settled: how much is known, and each question with who it is about.
    Nothing, and not 404, on a hub that has no tree yet: every page asks this."""
    if uploads.waiting(conn, account.id) is None:
        return None
    tree = tree_access(request, caller, conn)
    with tree.alone():
        told = uploads.told(tree) if uploads.waiting(tree.conn, tree.account_id) else None
        return told and told | {"received_at": iso(told["received_at"])}


@root.post("/api/upload/answer")
def answer_upload(body: SaidOfUpload, tree: TreeAccess):
    with tree.alone():
        uploads.answer(tree, body.question, body.answer)
        told = uploads.told(tree)
        return told | {"received_at": iso(told["received_at"])}


@root.post("/api/upload/take")
def take_upload(body: TakeUpload, tree: TreeAccess):
    """Into the own draft, and with `submit` on to the review. 409 with the list while something is open."""
    with tree.alone():
        return uploads.take(tree, body.submit, body.message or None)


@root.delete("/api/upload", status_code=204)
def throw_upload_away(tree: TreeAccess):
    with tree.alone():
        uploads.throw_away(tree)


# --- the review ------------------------------------------------------------------------

Message = Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)]
Written = Annotated[str, StringConstraints(max_length=20_000)]
REVIEWS = {"waiting": ("'submitted'", "'new'", "ASC"),
           "decided": ("'accepted', 'partly accepted', 'rejected', 'returned'", "'accepted', 'rejected'", "DESC")}


class Seen(Strict):
    """`version` is what the page was given with what it shows."""
    version: Annotated[str, StringConstraints(max_length=100)]


class Verdict(Seen):
    choices: dict[str, Literal["accept", "refuse", "draft", "live"] | OtherValue] = {}
    rest: Literal["accept", "refuse"] | None = None      # for every change that is not named
    message: Message | None = None


class Rejection(Seen):
    message: Message | None = None


class Returned(Seen):
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]


class ContributionVerdict(Seen):
    """The rest is for `accept`, and says what differs from what was sent, as in the desktop
    app's inbox (HubAccept). Numbers are those of live."""
    id: str
    decision: Literal["accept", "refuse", "reopen"]
    person_id: int | None = None
    existing_person_id: int | None = None
    new_person: dict[Annotated[str, StringConstraints(max_length=50)],
                     Annotated[str, StringConstraints(max_length=300)]] | None = None
    person_ids: Annotated[list[int], Field(max_length=200)] | None = None
    title: Annotated[str, StringConstraints(max_length=500)] | None = None
    text: Written | None = None
    value: Written | None = None
    replaces: Written | None = None
    date: PhotoDate = None
    event_id: int | None = None


class ContributionVerdicts(Strict):
    decisions: Annotated[list[ContributionVerdict], Field(min_length=1, max_length=200)]


def proposal_dict(tree: drafts.Access, row: sqlite3.Row, words: review.Words) -> dict:
    author = review.author(tree.conn, row)
    out = {"what": "proposal", "id": row["id"], "state": row["state"],
           "author": {"name": author["name"], "person": words.card(author["person"]) if author["person"] else None},
           "message": row["message"], "answer": row["answer"], "submitted_at": iso(row["submitted_at"]),
           "decided_at": iso(row["decided_at"])}
    if row["state"] == drafts.SUBMITTED:
        items = drafts.versions(tree.data_dir, row, tree.live_id).against_live()
        out |= {"count": len(items), "conflicts": sum(i.conflict for i in items)}
    elif row["decision"]:
        out["count"] = len(json.loads(row["decision"])["items"])
    return out      # what a returned one holds is the editor's own affair again


def live_words(tree: drafts.Access) -> review.Words:
    return review.Words((tree.live_id, drafts.read(tree.data_dir, tree.live_id)))


@root.get("/api/review")
def list_review(tree: TreeAccess, request: Request, state: Literal["waiting", "decided"] = "waiting",
                offset: Offset = 0, limit: Limit = 60):
    """Proposals of editors and what viewers and guests have sent, in one list: what waits with
    the oldest first, what is decided with the latest first."""
    drafts_in, sent_in, order = REVIEWS[state]
    at = "submitted_at" if state == "waiting" else "decided_at"
    both = f"""SELECT 'proposal' AS what, id, {at} AS at, rowid AS row FROM drafts WHERE state IN ({drafts_in})
               UNION ALL SELECT 'contribution', id, COALESCE(decided_at, created_at), rowid FROM submissions
               WHERE status IN ({sent_in}) AND branch_id = (SELECT branch_id FROM live_tree)"""
    with tree.alone():
        total = tree.conn.execute(f"SELECT COUNT(*) FROM ({both})").fetchone()[0]
        page = tree.conn.execute(f"SELECT * FROM ({both}) ORDER BY at {order}, what, row {order} LIMIT ? OFFSET ?",
                                 (limit, offset)).fetchall()
        words = live_words(tree)
        sent = [contributed.find(tree.conn, r["id"]) for r in page if r["what"] == "contribution"]
        told = {c["id"]: c for c in contributions_told(tree, request, sent, words)}
        items = [told[r["id"]] if r["what"] == "contribution" else
                 proposal_dict(tree, tree.conn.execute("SELECT * FROM drafts WHERE id = ?", (r["id"],)).fetchone(), words)
                 for r in page]
        return {"live": tree.live_id, "total": total, "items": items}


def contributions_told(tree: drafts.Access, request: Request, rows: list[sqlite3.Row], words: review.Words) -> list[dict]:
    with tree.trees.session(live.HubProject(tree.data_dir, tree.live_id)) as db:
        return [{"what": "contribution", **c, "sent_at": iso(c["sent_at"]), "decided_at": iso(c["decided_at"])}
                for c in contributed.told(request.app.state.desktop, db, rows, words)]


COMPARING_SECONDS = 2       # of one request, so that the pictures of the same page are not kept waiting


@root.get("/api/review/alike")
async def similar_photos(tree: TreeAccess, request: Request):
    """Photos that wait and look like another one that waits or that is in the tree. `left` is how many
    have not been looked at yet: the page asks again until it is 0."""
    def every() -> tuple[list[alike.Photo], list[alike.Photo]]:
        waiting = []
        for row in tree.conn.execute("""SELECT * FROM submissions WHERE status = 'new' AND kind = 'photo' AND waiting_bytes > 0
                                        AND branch_id = (SELECT branch_id FROM live_tree) ORDER BY created_at, rowid"""):
            path, file = submissions.original(tree.data_dir, row)
            waiting.append(alike.Photo(row["id"], file["sha256"], file["sha256"], path))
        if not waiting:
            return [], []
        with tree.reading() as db:
            project = db.info["project"]
            files = [(n, content, project.image_file(stored)) for n, content, stored in gallery.files(db)]
        return waiting, [alike.Photo(str(n), content or path.name, path.name, path) for n, content, path in files]

    waiting, in_tree = await run_in_threadpool(every)
    left = await run_in_threadpool(alike.without_look, tree.conn, waiting + in_tree)
    looks, until = {}, time.monotonic() + COMPARING_SECONDS
    for photo in left:
        if looks and time.monotonic() > until:
            break
        looks[photo.file] = await media.one_at_a_time(alike.look_of, photo.path)

    def told() -> dict:
        alike.keep(tree.conn, looks)
        alike.forget_others(tree.conn, waiting + in_tree)
        found_ = alike.groups(tree.conn, waiting, in_tree)
        with tree.reading() as db:
            photos = {p["id"]: p for p in gallery.by_number(db, {n for g in found_ for n in g["tree"]})}
        return {"tree": tree.tree_id, "left": len(left) - len(looks),
                "groups": [g | {"tree": [photos[n] for n in g["tree"] if n in photos]} for g in found_]}
    return await run_in_threadpool(told)


@root.get("/api/review/{proposal_id}")
def show_proposal(proposal_id: str, tree: TreeAccess):
    """Every change with whom it concerns. Pictures come from the ordinary addresses, with the
    `project` that stands beside their number. A decided one is told from what was kept of it."""
    with tree.alone():
        row = found(tree.conn.execute("SELECT * FROM drafts WHERE id = ? AND state <> 'draft'", (proposal_id,)).fetchone())
        about = proposal_dict(tree, row, live_words(tree))
        if row["state"] == drafts.SUBMITTED:
            return about | review.shown(tree, row)
        return about | (json.loads(row["decision"]) if row["decision"] else {"items": [], "people": {}, "groups": []})


@root.post("/api/review/{proposal_id}/decide")
def decide_proposal(proposal_id: str, body: Verdict, tree: TreeAccess):
    """All changes in one step; what is accepted is live after it. 409 with the list while
    something is undecided or cannot be taken, and then nothing has happened."""
    choices = {i: how if isinstance(how, str) else {"value": how.value} for i, how in body.choices.items()}
    with tree.alone():
        try:
            state = review.decide(tree, proposal_id, body.version, choices, body.rest, body.message or None)
        except ValueError:
            raise HTTPException(422, "This change cannot have that value")
        return {"state": state}


@root.post("/api/review/{proposal_id}/return")
def return_proposal(proposal_id: str, body: Returned, tree: TreeAccess):
    with tree.alone():
        review.give_back(tree, proposal_id, body.version, body.message)
        return {"state": drafts.RETURNED}


@root.post("/api/review/{proposal_id}/reject")
def reject_proposal(proposal_id: str, body: Rejection, tree: TreeAccess):
    with tree.alone():
        return {"state": review.reject(tree, proposal_id, body.version, body.message or None)}


@root.post("/api/review/contributions")
async def decide_contributions(body: ContributionVerdicts, tree: TreeAccess, request: Request):
    """One or a whole selection: all of them or none. A refused one keeps its file and can be
    reopened."""
    if len({d.id for d in body.decisions}) != len(body.decisions):
        raise HTTPException(422, "Each contribution once")
    main, chosen = request.app.state.desktop, []
    try:
        for d in body.decisions:
            fields = d.model_dump(exclude={"id", "version", "decision", "date", "event_id"})
            decision = contributed.Decision(d.id, d.version, d.decision, main.HubAccept(**fields), d.date, d.event_id)
            chosen.append(decision)
            row = contributed.find(tree.conn, d.id)
            kept = submissions.original(tree.data_dir, row)
            if d.decision == "accept" and row["kind"] == "photo" and kept and kept[0].is_file():
                # Before the tree is locked: a large photo takes a while.
                try:
                    decision.media = await media.one_at_a_time(media.photo, kept[0])
                except submissions.Refused as error:
                    raise contributed.NotPossible(d.id, error.status, error.detail)

        def decide() -> None:
            with tree.alone():
                contributed.decide(tree, main, chosen)
        await run_in_threadpool(decide)
    finally:
        for decision in chosen:
            if decision.media:
                decision.media.path.unlink(missing_ok=True)
    return {"decided": len(chosen)}


@root.get("/api/review/contributions/{contribution_id}/file")
async def show_contribution_file(contribution_id: str, tree: TreeAccess, max_size: int = 1280):
    """A photo as a JPEG in one of the sizes of the tree's photos; a recording as it came."""
    path, file = found(submissions.original(tree.data_dir, contributed.find(tree.conn, contribution_id)))
    if not path.is_file():
        raise not_found()
    if file["type"].startswith("audio/"):
        return FileResponse(path, media_type=file["type"], filename=path.name, content_disposition_type="inline")
    sizes = allowlist.PHOTO["max_size"]
    size = next((s for s in sizes if s >= max_size), sizes[-1])
    return Response(await media.one_at_a_time(media.preview, path, size), media_type="image/jpeg",
                    headers={"Cache-Control": "private, max-age=3600"})


def history_dict(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "at": iso(row["at"]), "what": row["what"], "done_by": row["done_by"],
            "proposed_by": json.loads(row["proposed_by"]), "count": row["count"], "can_go_back": bool(row["kept"]), "direct": bool(row["direct"]),
            "back_to": row["back_to"] and {"id": row["back_to"], "at": iso(row["back_to_at"])}}


@root.get("/api/history")
def list_history(tree: TreeAccess, offset: Offset = 0, limit: Limit = 60):
    """`live` has to be sent back with a wish to go back, so that nobody undoes what they have not seen."""
    with tree.alone():
        review.tell_direct(tree)
        return {"live": tree.live_id, "items": [history_dict(r) for r in history.entries(tree.conn, offset, limit)]}


@root.get("/api/history/{entry_id}")
def show_history_entry(entry_id: str, conn: Db):
    """What went live with it, as it was told then."""
    row = found(conn.execute("SELECT items FROM history WHERE id = ?", (entry_id,)).fetchone())
    return {"id": entry_id, "items": json.loads(row["items"])}


class SeenLive(Strict):
    live: Annotated[str, StringConstraints(max_length=100)]


@root.post("/api/history/{entry_id}/back")
def go_back(entry_id: str, body: SeenLive, tree: TreeAccess):
    """Live becomes what it was before this entry. That is an entry too, and can be undone."""
    with tree.alone():
        if body.live != tree.live_id:
            raise HTTPException(409, history.CHANGED_SINCE)
        history.back(tree.conn, tree.data_dir, tree.live_id, entry_id, tree.account_id)
        tree.live_id = live.current(tree.conn)["tree_id"]
        review.tidy(tree)
        return {"live": live.current(tree.conn)["tree_id"]}


@event.get("")
def event_info(current: Event):
    return {"name": current.name, "expires_at": iso(current.expires_at)}


# --- signing in ------------------------------------------------------------------------

Text = Annotated[str, StringConstraints(max_length=1000)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=accounts.MAX_NAME)]


class Credentials(BaseModel):
    name: Text
    password: Text


class NewPassword(BaseModel):
    current: Text
    new: Text


class Accepted(BaseModel):
    token: Text
    name: Name
    password: Text


def count_attempt(limit: access.AttemptLimit, key: str) -> None:
    if wait := limit.begin(key):
        raise HTTPException(429, "Too many failed attempts", {"Retry-After": str(wait)})


def person_number(request: Request, conn: sqlite3.Connection, stable_id: str | None) -> int | None:
    """The person's id in the live tree, or None once they are not in it."""
    row = live.current(conn) if stable_id else None
    if row is None:
        return None
    project = live.HubProject(request.app.state.settings.data_dir, row["tree_id"])
    with request.app.state.trees.session(project) as db:
        return live.person_number(db, stable_id)


def person_chosen(request: Request, conn: sqlite3.Connection, number: int | None) -> str | None:
    if number is None:
        return None
    row = live.current(conn)
    stable_id = None
    if row:
        project = live.HubProject(request.app.state.settings.data_dir, row["tree_id"])
        with request.app.state.trees.session(project) as db:
            stable_id = live.person_stable_id(db, number)
    if stable_id is None:
        raise HTTPException(422, "There is no such person in the tree")
    return stable_id


def who(request: Request, conn: sqlite3.Connection, name: str, role: str, person: str | None) -> dict:
    """`tree`: false while the hub has none, and nowhere else: then the page asks for nothing that needs one.
    `hidden`: the pages that are in nobody's menu, if there are any."""
    said = {"name": name, "role": role, "person_id": person_number(request, conn, person)}
    if hidden := [row["page"] for row in conn.execute("SELECT page FROM hidden_pages ORDER BY page")]:
        said["hidden"] = hidden
    return said if live.current(conn) else said | {"tree": False}


def publishes(account: accounts.Account | None) -> dict:
    """Of an editor whose work goes live without a review, so that their page says so."""
    return {"publishes": True} if account and account.role == roles.EDITOR and account.publishes else {}


def start_member_session(request: Request, conn: sqlite3.Connection, member_id: str, status: int = 200) -> Response | None:
    """Of somebody who came with a family code. None if they were sent away meanwhile. An account that was
    open in this browser is closed, or it would go on speaking for them."""
    session, expires = access.open_member_session(conn, member_id, request.cookies.get(cookie_name(request, "member")))
    grant = next((g for g in access.member_grants(conn, session) if g.member_id == member_id), None)
    if grant is None:
        return None
    response = JSONResponse(who(request, conn, *identity_of(conn, grant)) | limits(request, conn, grant), status)
    set_cookie(request, response, "member", session, expires - access.now())
    if old := request.cookies.get(cookie_name(request, "account")):
        accounts.close_session(conn, old)
        drop_cookie(request, response, "account")
    return response


def start_session(request: Request, conn: sqlite3.Connection, account: accounts.Account) -> Response | None:
    session = accounts.open_session(conn, account, request.cookies.get(cookie_name(request, "account")))
    if session is None:
        return None
    response = JSONResponse(who(request, conn, account.name, account.role, account.person) | publishes(account))
    set_cookie(request, response, "account", session, accounts.SESSION_SECONDS)
    remember_browser(request, response, conn, account)
    return response


def remember_browser(request: Request, response: Response, conn: sqlite3.Connection, account: accounts.Account) -> None:
    known = accounts.remember_browser(conn, account.id, request.cookies.get(cookie_name(request, "browser")))
    set_cookie(request, response, "browser", known, accounts.KNOWN_BROWSER_SECONDS)


@root.post("/api/session")
def sign_in(body: Credentials, request: Request, conn: Db):
    """The answer to a wrong password and to an unknown name is the same, and takes as long."""
    by_address, by_name = request.app.state.attempts, request.app.state.password_attempts
    address = client_address(request)
    key = accounts.attempts_key(conn, body.name, request.cookies.get(cookie_name(request, "browser")))
    count_attempt(by_address, address)
    try:
        count_attempt(by_name, key)
        try:
            found = accounts.right_password(conn, body.name, body.password)
        except accounts.Busy:
            by_name.succeeded(key)
            raise
    except (HTTPException, accounts.Busy):
        by_address.succeeded(address)       # nothing was tried
        raise
    if isinstance(found, accounts.Member):
        response = start_member_session(request, conn, found.id)
        if accounts.member_by_id(conn, found.id) != found:      # changed while it was being checked
            conn.execute("DELETE FROM sessions WHERE member_id = ?", (found.id,))
            response = None
    else:
        response = found and start_session(request, conn, found)
    if not response:
        raise HTTPException(401, "The name or the password is wrong")
    by_address.succeeded(address)
    by_name.succeeded(key)
    return response


@root.get("/api/session")
def session_info(caller: Reader, request: Request, conn: Db):
    """With `sight` and `claims_id` for somebody who came with a family code or sees less than everything,
    and `password` for whoever of them has one: "set", or "choose" when they need a new one first."""
    said = who(request, conn, *identity(caller, conn)) | publishes(caller.account)
    return said if caller.account else said | limits(request, conn, own_grant(caller, conn))


def limits(request: Request, conn: sqlite3.Connection, grant: access.Grant) -> dict:
    row = conn.execute("SELECT code_id, claims, password_hash FROM members WHERE id = ?", (grant.member_id,)).fetchone()
    if row["code_id"] is None and grant.whole:
        return {}
    return {"sight": grant.sight, "claims_id": person_number(request, conn, row["claims"]), **password_state(row)}


def password_state(row: sqlite3.Row) -> dict:
    return {} if row["password_hash"] is None else {"password": "set" if row["password_hash"] else "choose"}


def own_grant(caller: Caller, conn: sqlite3.Connection) -> access.Grant:
    """Whoever has links of several branches is the person of the one the tree came from."""
    row = live.current(conn)
    return next((g for g in caller.grants if row and g.branch_id == row["branch_id"]), caller.grants[0])


def identity(caller: Caller, conn: sqlite3.Connection) -> tuple[str, str, str | None]:
    """(name, role, person)"""
    if caller.account:
        return caller.account.name, caller.account.role, caller.account.person
    return identity_of(conn, own_grant(caller, conn))


def identity_of(conn: sqlite3.Connection, grant: access.Grant) -> tuple[str, str, str | None]:
    link = conn.execute("SELECT name, person FROM members WHERE id = ?", (grant.member_id,)).fetchone()
    return link["name"], roles.VIEWER if grant.approved else roles.NEWCOMER, link["person"]


@root.delete("/api/session", status_code=204)
def sign_out(_: Reader, request: Request, conn: Db):
    """Everything this browser can see the tree with. If only the account were signed out, a link
    opened here once would leave the family on the screen."""
    response = Response(status_code=204)
    for kind, close in (("account", accounts.close_session), ("member", access.close_member_session)):
        close(conn, request.cookies.get(cookie_name(request, kind)))
        drop_cookie(request, response, kind)
    return response


@root.put("/api/session/password", status_code=204)
def change_password(body: NewPassword, caller: Reader, request: Request, conn: Db):
    """Asks for the present one, so that an open browser is not enough to take the account over. Only
    whoever came in with the link for a new one has none (`forget_password`)."""
    account = caller.account
    whose = account or accounts.member_by_id(conn, own_grant(caller, conn).member_id)
    if whose is None:
        raise HTTPException(409, "Whoever has a personal link has no password")
    limit, key = request.app.state.password_attempts, f"change {whose.id}"
    count_attempt(limit, key)
    try:
        right = not whose.password_hash or accounts.password_fits(body.current, whose.password_hash)
        if right:
            kind, change = ("account", accounts.set_password) if account else ("member", accounts.set_member_password)
            changed = change(conn, whose, body.new, request.cookies.get(cookie_name(request, kind)))
    except (accounts.Busy, accounts.BadPassword):
        limit.succeeded(key)
        raise
    if not right:
        raise HTTPException(422, "The present password is wrong")
    limit.succeeded(key)
    if not changed:
        raise HTTPException(401, "Session required")
    response = Response(status_code=204)
    if account:
        remember_browser(request, response, conn, account)
    return response


class NewName(BaseModel):
    name: Name
    password: Text = ""     # of whoever has one


@root.put("/api/session/name", status_code=204)
def change_name(body: NewName, caller: Reader, request: Request, conn: Db):
    """What the others see. The person in the tree keeps theirs. Whoever has a password signs in with it, so
    it takes the password, as a new password does. An attempt counts also when the name is taken, or
    the answers could be used to ask for names."""
    account = caller.account
    member_id = None if account else own_grant(caller, conn).member_id
    whose = account or accounts.member_by_id(conn, member_id)
    limit, key = request.app.state.password_attempts, f"change {account.id if account else member_id}"
    count_attempt(limit, key)
    try:
        if whose:
            if not whose.password_hash or not accounts.password_fits(body.password, whose.password_hash):
                raise HTTPException(422, "The present password is wrong")
            accounts.check_new_password(body.password, body.name)
        if account is None:
            accounts.rename_member(conn, member_id, body.name, whose and request.cookies.get(cookie_name(request, "member")))
            changed = True
        else:
            changed = accounts.rename(conn, account, body.name, request.cookies.get(cookie_name(request, "account")))
    except accounts.NameTaken:
        raise HTTPException(409, "This name cannot be used, choose another one")
    except (accounts.Busy, accounts.BadPassword):
        limit.succeeded(key)
        raise
    limit.succeeded(key)
    if not changed:
        raise HTTPException(401, "Session required")


class Shown(BaseModel):
    token: Text


@root.post("/api/invitations/look")
def look_at_invitation(body: Shown, request: Request, conn: Db):
    """Who is invited by whom, for the page behind the link. Says it to nobody without the token,
    and an attempt counts like one to accept. It changes nothing."""
    limit, address = request.app.state.attempts, client_address(request)
    count_attempt(limit, address)
    try:
        row = accounts.invitation(conn, body.token)
    except access.UnknownToken:
        raise HTTPException(404, "This invitation is not valid")
    except access.DeadToken:
        limit.succeeded(address)
        raise HTTPException(404, "This invitation is not valid")
    limit.succeeded(address)
    by = conn.execute("SELECT name FROM accounts WHERE id = ?", (row["invited_by"],)).fetchone()
    return {"name": row["name"], "invited_by": by["name"]}


@root.post("/api/invitations/accept", status_code=201)
def accept_invitation(body: Accepted, request: Request, conn: Db):
    """The token comes in the body and not in the address, so no log can hold it."""
    limit, address = request.app.state.attempts, client_address(request)
    count_attempt(limit, address)
    try:
        account = accounts.accept(conn, body.token, body.name, body.password)
    except access.UnknownToken:
        raise HTTPException(404, "This invitation is not valid")
    except accounts.NameTaken:      # counted as well, or an invitation could be used to ask for names
        raise HTTPException(409, "This name cannot be used, choose another one")
    except (access.DeadToken, accounts.BadPassword, accounts.Busy) as error:
        limit.succeeded(address)
        if isinstance(error, access.DeadToken):
            raise HTTPException(404, "This invitation is not valid")
        raise
    limit.succeeded(address)
    response = start_session(request, conn, account)
    if response is None:
        raise HTTPException(401, "Session required")
    response.status_code = 201
    return response


# --- one code for the family -------------------------------------------------------------
# The token comes in the body, like that of an invitation, and guessing it is counted the same way.

class Scanned(Strict):
    token: Text


class Joining(Scanned):
    name: Name
    password: Text


NOT_VALID = "This code is not valid"


def scanned(token: str, request: Request, conn: sqlite3.Connection) -> tuple[sqlite3.Row, dict | None]:
    """The code, and who this browser is already."""
    limit, address = request.app.state.attempts, client_address(request)
    count_attempt(limit, address)
    try:
        row = family.code(conn, token)
    except access.UnknownToken:
        raise HTTPException(404, NOT_VALID)
    limit.succeeded(address)
    account = accounts.session_account(conn, request.cookies.get(cookie_name(request, "account")))
    if account:
        return row, who(request, conn, account.name, account.role, account.person) | publishes(account)
    try:
        grant = family.known(conn, row["branch_id"], request.cookies.get(cookie_name(request, "member")))
        if grant and row["role"] != roles.EDITOR:       # a viewer may become an editor with it
            return row, who(request, conn, *identity_of(conn, grant)) | limits(request, conn, grant)
        family.check_open(row)
    except family.SentAway:
        raise HTTPException(403, "An administrator has ended this access. Ask them for a link of your own")
    except access.DeadToken:
        raise HTTPException(404, NOT_VALID)
    return row, None


@root.post("/api/family/look")
def look_at_code(body: Scanned, request: Request, conn: Db):
    """For the page behind the code. It changes nothing. `title` only to whom the tree opens at once:
    before an approval nothing of the family is told. Who made the code and what they call it is
    for the administrator."""
    row, me = scanned(body.token, request, conn)
    tree = live.current(conn) if me is None and row["entry"] == family.AT_ONCE else None
    return {"me": me, "entry": row["entry"], "sight": row["sight"], "title": tree and tree["title"]}


@root.post("/api/family/join", status_code=201)
def join_family(body: Joining, request: Request, conn: Db):
    """They come back with this name and password. Whoever is in already stays who they are: 200."""
    row, me = scanned(body.token, request, conn)
    if me:
        return JSONResponse(me)
    accounts.check_new_password(body.password, body.name)
    counted = ((request.app.state.joins, client_address(request)), (request.app.state.code_joins, f"code {row['id']}"))
    for limit, key in counted:
        count_attempt(limit, key)
    try:
        if row["role"] == roles.EDITOR:
            editor = family.join_as_editor(conn, body.token, body.name, body.password)
        else:
            member_id = family.join(conn, body.token, body.name, body.password)
    except accounts.Busy:       # nobody has come in, and a whole party may try at once
        for limit, key in counted:
            limit.succeeded(key)
        raise
    except accounts.NameTaken:  # stays counted, or a code could be used to ask for names
        raise HTTPException(409, "This name cannot be used, choose another one")
    except (access.UnknownToken, access.DeadToken):
        raise HTTPException(404, NOT_VALID)
    except family.Full:
        raise HTTPException(503, "Too many people wait for an approval")
    response = (start_session(request, conn, editor) if row["role"] == roles.EDITOR
                else start_member_session(request, conn, member_id, 201))
    if response is None:
        raise HTTPException(404, NOT_VALID)
    response.status_code = 201
    return response


class Myself(Strict):
    person_id: int | None


@root.put("/api/session/person", status_code=204)
def say_who_i_am(body: Myself, caller: Reader, request: Request, conn: Db):
    """Of a viewer or a newcomer it is only said: `person_id` of the session changes when an administrator
    agrees. The choice of an account counts at once. An editor picks from their draft, so the number is
    looked up in the tree they see, or in the one named with `project`."""
    if caller.account is None:
        family.claim(conn, own_grant(caller, conn).member_id, person_chosen(request, conn, body.person_id))
        return
    try:
        if not accounts.choose_person(conn, caller.account.id, own_person_chosen(caller, request, conn, body.person_id)):
            raise HTTPException(401, "Session required")
    except accounts.PersonTaken:
        raise HTTPException(409, "This person belongs to another member. Ask an administrator")
    except accounts.PersonSet:
        raise HTTPException(409, "You are somebody in the tree already. Only an administrator can change it")


def own_person_chosen(caller: Caller, request: Request, conn: sqlite3.Connection, number: int | None) -> str | None:
    """The same number can be somebody else in live, and whoever is only in a draft cannot be chosen."""
    if number is None:
        return None
    with tree_access(request, caller, conn).reading() as db:
        stable_id = live.person_stable_id(db, number)
    if person_number(request, conn, stable_id) is None:
        raise HTTPException(422, "There is no such person in the tree")
    return stable_id


# --- the administrator -----------------------------------------------------------------

class Invitation(BaseModel):
    name: Name
    role: Literal["editor", "viewer"]
    person_id: int | None = None


class NewRole(BaseModel):
    role: Literal["administrator", "editor"]


class Publishes(Strict):
    publishes: bool


class NewPerson(BaseModel):
    person_id: int | None


def viewer_links(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """The personal links of the live tree, also of those who are not approved yet."""
    row = live.current(conn)
    return conn.execute("SELECT * FROM members WHERE branch_id = ? AND revoked_at IS NULL ORDER BY created_at, rowid",
                        (row["branch_id"],)).fetchall() if row else []


def is_viewer(conn: sqlite3.Connection, member_id: str) -> bool:
    return any(row["id"] == member_id for row in viewer_links(conn))


@root.get("/api/admin/members")
def list_everybody(request: Request, conn: Db):
    """`handed_out` is what would be withdrawn with the account or its role, `let_in` who would stay."""
    def entry(row: sqlite3.Row, role: str) -> dict:
        return {"id": row["id"], **who(request, conn, row["name"], role, row["person"]),
                "created_at": iso(row["created_at"])}

    def link_entry(row: sqlite3.Row, role: str) -> dict:
        return {**entry(row, role), "sight": row["sight"], "code_id": row["code_id"],
                "claims_id": person_number(request, conn, row["claims"]), **password_state(row)}

    signed_up = conn.execute("SELECT * FROM accounts WHERE removed_at IS NULL ORDER BY created_at, rowid").fetchall()
    links, tree = viewer_links(conn), live.current(conn)
    people = []
    if tree:
        project = live.HubProject(request.app.state.settings.data_dir, tree["tree_id"])
        with request.app.state.trees.session(project) as db:
            people = home.people_of(db, {r["person"] for r in (*signed_up, *links)} | {r["claims"] for r in links})
    return {"tree": tree and tree["tree_id"], "people": people, "links_without_maker": sum(r["code_id"] is None and r["made_by"] is None for r in links),
            "accounts": [{**entry(r, r["role"]), "code_id": r["code_id"], **({"publishes": bool(r["publishes"])} if r["role"] == roles.EDITOR else {}), "handed_out": accounts.handed_out(conn, r["id"]), "let_in": accounts.let_in(conn, r["id"])}
                         for r in signed_up],
            "viewers": [link_entry(r, roles.VIEWER) for r in links if r["approved_at"] is not None],
            "newcomers": [link_entry(r, roles.NEWCOMER) for r in links if r["approved_at"] is None],
            "invitations": [{**entry(r, r["role"]), "expires_at": iso(r["expires_at"])}
                            for r in accounts.open_invitations(conn)]}


def branch_for_links(conn: sqlite3.Connection) -> str:
    """The branch of the tree. While it is revoked none of its links opens, so none is handed out."""
    row = live.current(conn)
    if row is None:
        raise HTTPException(409, "The hub has no tree yet")
    if conn.execute("SELECT revoked_at FROM branches WHERE id = ?", (row["branch_id"],)).fetchone()[0] is not None:
        raise HTTPException(409, "The branch this tree came from was revoked on the server, so its links do not open")
    return row["branch_id"]


@root.post("/api/admin/invitations", status_code=201)
def invite(body: Invitation, account: SignedIn, request: Request, conn: Db):
    """`path` holds the token and is never shown again, nor are `link` and its `qr`, an SVG. An
    editor's works once, a viewer's is their personal link."""
    person = person_chosen(request, conn, body.person_id)
    if body.role == roles.EDITOR:
        invitation_id, token = accounts.invite(conn, body.name, person, account.id)
        # Behind the #, a browser keeps it to itself.
        return {"id": invitation_id, **as_link(request, f"/join#{token}"),
                "expires_at": iso(access.now() + accounts.INVITATION_SECONDS)}
    link_id, token = new_member_link(conn, branch_for_links(conn), body.name, person=person, made_by=account.id)
    return {"id": link_id, **as_link(request, f"/i/{token}"), "expires_at": None}


def home_link(request: Request, path: str) -> str | None:
    """Asked for on the hub's own computer, a link would say 127.0.0.1, which on a phone is the phone."""
    settings: Settings = request.app.state.settings
    if settings.wifi and request.url.hostname in LOOPBACK:
        return f"http://{settings.wifi}:{settings.port}{path}"
    return None


def as_link(request: Request, path: str) -> dict:
    """`Gate` has compared the host with the origin of the page that asks."""
    settings: Settings = request.app.state.settings
    link = home_link(request, path) or f"{'https' if settings.secure else 'http'}://{request.headers['host']}{path}"
    svg = io.BytesIO()
    segno.make(link, error="m").save(svg, kind="svg", xmldecl=False, scale=8, border=4, light="#fff")
    return {"path": path, "link": link, "qr": svg.getvalue().decode()}


@root.put("/api/admin/members/{member_id}/role", status_code=204)
def change_role(member_id: str, body: NewRole, conn: Db):
    """Who is an administrator no more has nothing open left that lets others in."""
    if is_viewer(conn, member_id):
        raise HTTPException(409, "A viewer stays one. Remove them and invite them as an editor")
    if not accounts.set_role(conn, member_id, body.role):
        raise not_found()


@root.put("/api/admin/members/{member_id}/publishes", status_code=204)
def change_publishes(member_id: str, body: Publishes, conn: Db):
    """Whether an editor's work goes live without a review. What waits already goes on waiting."""
    if not accounts.set_publishes(conn, member_id, body.publishes):
        raise not_found()


@root.put("/api/admin/members/{member_id}/person", status_code=204)
def change_person(member_id: str, body: NewPerson, request: Request, conn: Db):
    person = person_chosen(request, conn, body.person_id)
    table = "members" if is_viewer(conn, member_id) else "accounts"
    if table == "accounts" and accounts.by_id(conn, member_id) is None:
        raise not_found()
    conn.execute(f"UPDATE {table} SET person = ? WHERE id = ?", (person, member_id))
    if table == "members":
        family.claim(conn, member_id, None)         # what they said is answered with it


@root.delete("/api/admin/members/{member_id}", status_code=204)
def remove_member(member_id: str, request: Request, conn: Db):
    """An account, a viewer's link, somebody who waits for an approval, or an invitation nobody has used."""
    if is_viewer(conn, member_id):
        family.send_away(conn, member_id)
    elif accounts.remove(conn, member_id):
        with live.changing:
            uploads.clear(conn, request.app.state.settings.data_dir, request.app.state.trees, member_id)
    elif not accounts.withdraw(conn, member_id):
        raise not_found()


@root.delete("/api/admin/members/{member_id}/sessions", status_code=204)
def end_member_sessions(member_id: str, conn: Db):
    """They can come back with their password or their link."""
    if is_viewer(conn, member_id):
        conn.execute("DELETE FROM sessions WHERE member_id = ?", (member_id,))
    elif accounts.by_id(conn, member_id):
        accounts.end_sessions(conn, member_id)
    else:
        raise not_found()


@root.delete("/api/admin/members/{member_id}/password")
def forget_password(member_id: str, request: Request, conn: Db):
    """For a viewer who has forgotten theirs. `link` lets them choose a new one, is never shown again and
    ends with it. Their old password and every session end now."""
    whose = accounts.member_by_id(conn, member_id) if is_viewer(conn, member_id) else None
    if whose is None:
        raise not_found()
    return {"id": member_id, **as_link(request, f"/i/{accounts.forget_member_password(conn, whose)}"), "expires_at": None}


class Approval(Strict):
    """Always said, also when it is nobody (null) or whom they have named themselves."""
    person_id: int | None


class NewSight(Strict):
    sight: Literal["tree", "photos", "everything"]


@root.post("/api/admin/members/{member_id}/approve", status_code=204)
def approve_member(member_id: str, body: Approval, request: Request, conn: Db):
    if not is_viewer(conn, member_id):
        raise not_found()
    if not family.approve(conn, member_id, person_chosen(request, conn, body.person_id)):
        raise HTTPException(409, "They are approved already")


@root.put("/api/admin/members/{member_id}/sight", status_code=204)
def change_sight(member_id: str, body: NewSight, conn: Db):
    """Counts from the next request. Whoever waits for an approval still sees nothing until then."""
    if not is_viewer(conn, member_id):
        raise not_found()
    conn.execute("UPDATE members SET sight = ? WHERE id = ?", (body.sight, member_id))


class NewCode(Strict):
    name: Name
    entry: Literal["at once", "after approval"] = family.AT_ONCE
    sight: Literal["tree", "photos", "everything"] = sight.PHOTOS
    expires_at: AwareDatetime | None = None
    # An editor is in at once and sees everything, whatever the two above say.
    role: Literal["viewer", "editor"] = "viewer"


def branch_of_codes(conn: sqlite3.Connection) -> str:
    return found(live.current(conn))["branch_id"]


class Pages(Strict):
    hidden: set[Literal["photos", "events", "documents", "connections"]]


@root.put("/api/admin/pages", status_code=204)
def choose_pages(body: Pages, conn: Db):
    """All that are hidden from now on. It tidies the menu and protects nothing: what somebody may
    see is decided by `sight` alone, and a hidden page's records still show where they belong."""
    with database.transaction(conn):
        conn.execute("DELETE FROM hidden_pages")
        conn.executemany("INSERT INTO hidden_pages (page) VALUES (?)", [(page,) for page in sorted(body.hidden)])


@root.get("/api/admin/codes")
def list_codes(conn: Db):
    """Never a token. `members` are in with it, `waiting` of them are not approved. The menu counts these,
    also on a hub without a tree."""
    tree = live.current(conn)
    return [{"id": r["id"], "name": r["name"], "entry": r["entry"], "sight": r["sight"], "created_at": iso(r["created_at"]),
             "expires_at": iso(r["expires_at"]), "withdrawn_at": iso(r["withdrawn_at"]), "members": r["members"], "role": r["role"],
             "waiting": r["waiting"]} for r in (family.codes(conn, tree["branch_id"]) if tree else [])]


@root.post("/api/admin/codes", status_code=201)
def create_code(body: NewCode, account: SignedIn, request: Request, conn: Db):
    """The link and its `qr` are never shown again."""
    seconds = int(body.expires_at.timestamp()) - access.now() if body.expires_at else family.CODE_SECONDS
    if not 0 < seconds <= family.MAX_CODE_SECONDS:
        raise HTTPException(422, "expires_at must be within the next year")
    expires_at = access.now() + seconds
    entry, sees = (family.AT_ONCE, sight.EVERYTHING) if body.role == roles.EDITOR else (body.entry, body.sight)
    code_id, token = family.make_code(conn, branch_for_links(conn), body.name, entry, sees, expires_at, account.id, body.role)
    return {"id": code_id, **as_link(request, f"/family#{token}"), "expires_at": iso(expires_at)}


@root.delete("/api/admin/codes/{code_id}", status_code=204)
def withdraw_code(code_id: str, conn: Db):
    """Nobody new comes in with it. Those who are in stay."""
    if not family.withdraw(conn, branch_of_codes(conn), code_id):
        raise not_found()


@root.delete("/api/admin/codes/{code_id}/members", status_code=204)
def send_away_members_of_code(code_id: str, conn: Db):
    """Everybody who came with it, approved or not. The code goes on until it is withdrawn too."""
    if not family.send_all_away(conn, branch_of_codes(conn), code_id):
        raise not_found()


# The links for the guests of a gathering, which only send photos.

class NewEventLink(BaseModel):
    name: Name
    expires_at: AwareDatetime


class NewGathering(NewEventLink):
    event_id: int | None = None     # the event in the tree that the photos belong to


@root.get("/api/admin/gatherings")
def list_gatherings(tree: TreeAccess):
    """Those of the live tree that nobody has withdrawn, the newest first; never a link."""
    rows = tree.conn.execute(
        """SELECT e.*, COUNT(s.id) AS photos, COUNT(s.id) FILTER (WHERE s.status = 'new') AS waiting
           FROM event_links e LEFT JOIN submissions s ON s.event_link_id = e.id
           WHERE e.branch_id = (SELECT branch_id FROM live_tree) AND e.revoked_at IS NULL
           GROUP BY e.id ORDER BY e.created_at DESC, e.rowid DESC""").fetchall()
    with tree.reading() as db:
        events = gallery.events_by_stable_id(db, {r["event"] for r in rows if r["event"]})
    return {"tree": tree.tree_id, "gatherings": [
        {"id": r["id"], "name": r["name"], "event": events.get(r["event"]), "created_at": iso(r["created_at"]),
         "expires_at": iso(r["expires_at"]), "photos": r["photos"], "waiting": r["waiting"]} for r in rows]}


@root.post("/api/admin/gatherings", status_code=201)
def create_gathering(body: NewGathering, tree: TreeAccess, request: Request):
    """The link and its `qr` are never shown again."""
    event_id = None
    if body.event_id is not None:
        with tree.reading() as db:
            event_id = live.event_stable_id(db, body.event_id)
        if event_id is None:
            raise HTTPException(422, "There is no such event in the tree")
    link_id, token = new_event_link(tree.conn, branch_for_links(tree.conn), body, event_id)
    return {"id": link_id, **as_link(request, f"/e/{token}"), "expires_at": iso(int(body.expires_at.timestamp()))}


@root.delete("/api/admin/gatherings/{link_id}", status_code=204)
def withdraw_gathering(link_id: str, tree: TreeAccess):
    """Whoever is inside with it is out at once. What has arrived stays."""
    revoke(tree.conn, "event_links", link_id, live.current(tree.conn)["branch_id"])


# --- contributions ---------------------------------------------------------------------
# A file is the whole body of its request, so that it can be counted while it arrives. What
# belongs to it is URL-encoded JSON in the X-Contribution header: a query string would put
# names into the logs of whatever stands in front.

RECEIVED = {"received": True}    # also for a repetition, see submissions.store
Described = TypeVar("Described", bound=BaseModel)


def described(request: Request, model: type[Described]) -> Described:
    try:
        return model.model_validate_json(unquote(request.headers.get("x-contribution", "")))
    except ValidationError:
        raise HTTPException(422, "X-Contribution is not as expected")


def member_sender(branch_id: str, grants: Member, request: Request) -> submissions.Sender:
    grant = next((g for g in grants if g.branch_id == branch_id and g.approved), None)
    if grant is None:
        raise not_found()
    return submissions.Sender(branch_id, grant.member_id, None, grant.member_name,
                              request.app.state.settings.member_quota_bytes)


Sender = Annotated[submissions.Sender, Depends(member_sender)]


def check_subject(tree: Tree, person: str | None, photo: str | None) -> None:
    if person is not None and not tree.names_person(person):
        raise not_found()
    if photo is not None and tree.photo(photo) is None:
        raise not_found()


async def take_photo(request: Request, conn: sqlite3.Connection, sender: submissions.Sender,
                     about: submissions.PhotoNote) -> dict:
    settings: Settings = request.app.state.settings

    def keep(file: submissions.Received) -> None:
        kind = submissions.photo_type(file.path)
        submissions.store(conn, settings.data_dir, sender, "photo", {"note": about.note} if about.note else {},
                          f"photo:{file.sha256}", file, kind, about.filename, media.taken(file.path))

    async with submissions.received(request, settings.data_dir, submissions.MAX_PHOTO_BYTES,
                                    settings.min_free_bytes) as file:
        await submissions.on_disk(keep, file)
    return RECEIVED


@event.post("/photos", status_code=201)
async def send_event_photo(request: Request, current: Event, conn: Db):
    about = described(request, submissions.GuestPhotoNote)
    sender = submissions.Sender(current.branch_id, None, current.link_id, about.author,
                                request.app.state.settings.event_quota_bytes)
    return await take_photo(request, conn, sender, about)


@member.post("/branches/{branch_id}/contributions/photo", status_code=201)
async def send_member_photo(request: Request, sender: Sender, conn: Db):
    return await take_photo(request, conn, sender, described(request, submissions.PhotoNote))


@member.post("/branches/{branch_id}/contributions/recording", status_code=201)
async def send_recording(request: Request, sender: Sender, tree: Branch, conn: Db):
    about = described(request, submissions.About)
    check_subject(tree, about.person, about.photo)
    return await take_recording(request, conn, sender, about)


async def take_recording(request: Request, conn: sqlite3.Connection, sender: submissions.Sender,
                         about: submissions.About) -> dict:
    """A story that is told: the sound, and whom or what it is about."""
    settings: Settings = request.app.state.settings

    def keep(file: submissions.Received) -> None:
        media = submissions.recording_type(file.path)
        submissions.store(conn, settings.data_dir, sender, "story", about.payload(), about.client_id, file, media)

    async with submissions.received(request, settings.data_dir, submissions.MAX_RECORDING_BYTES,
                                    settings.min_free_bytes) as file:
        await submissions.on_disk(keep, file)
    return RECEIVED


@member.post("/branches/{branch_id}/contributions", status_code=201)
def send_contribution(body: submissions.Contribution, sender: Sender, tree: Branch, request: Request, conn: Db):
    check_subject(tree, body.person, getattr(body, "photo", None))
    if isinstance(body, submissions.Identify) and not tree.has_unnamed_face(body.photo, list(body.box)):
        raise not_found()
    submissions.store(conn, request.app.state.settings.data_dir, sender, body.kind, body.payload(), body.client_id)
    return RECEIVED


# The same from a viewer of the live tree, whose page knows numbers and not ids. They are looked
# up at once, so what waits means the same person whatever happens to the numbers.

def live_sender(request: Request, caller: Reader, tree: TreeAccess, conn: Db) -> submissions.Sender:
    branch_id = live.current(conn)["branch_id"]
    return member_sender(branch_id, caller.grants, request)


LiveSender = Annotated[submissions.Sender, Depends(live_sender)]
SENT = TypeAdapter(submissions.Contribution)


def meant(tree: drafts.Access, said: dict, model: Callable[[dict], Described]) -> Described:
    """The contribution with ids for the numbers of whom and what it is about."""
    if tree.asked is None:
        raise HTTPException(422, "A contribution has to say which tree it is about (project)")
    if not tree.asks_for_live():
        raise HTTPException(409, drafts.OTHER_TREE)
    with tree.reading() as db:
        for key, find in (("person", live.person_stable_id), ("photo", live.photo_stable_id)):
            if said.get(key) is not None:
                if type(said[key]) is not int:
                    raise HTTPException(422, "Persons and photos are named by their number")
                said = said | {key: found(find(db, said[key]))}
        try:
            about = model(said)
        except ValidationError:
            raise HTTPException(422, "The contribution is not as expected")
        if isinstance(about, submissions.Identify) and not live.has_unnamed_face(db, about.photo, list(about.box)):
            raise not_found()
    return about


@root.post("/api/contributions", status_code=201)
def contribute(body: dict, sender: LiveSender, tree: TreeAccess, request: Request, conn: Db):
    about = meant(tree, body, SENT.validate_python)
    submissions.store(conn, request.app.state.settings.data_dir, sender, about.kind, about.payload(), about.client_id)
    return RECEIVED


@root.post("/api/contributions/photo", status_code=201)
async def contribute_photo(request: Request, sender: LiveSender, conn: Db):
    return await take_photo(request, conn, sender, described(request, submissions.PhotoNote))


@root.post("/api/contributions/recording", status_code=201)
async def contribute_recording(request: Request, sender: LiveSender, tree: TreeAccess, conn: Db):
    try:
        said = json.loads(unquote(request.headers.get("x-contribution", "")))
    except (ValueError, RecursionError):
        said = None
    if not isinstance(said, dict):
        raise HTTPException(422, "X-Contribution is not as expected")
    return await take_recording(request, conn, sender, meant(tree, said, submissions.About.model_validate))


# --- another app takes the branch over --------------------------------------------------

def published(conn: sqlite3.Connection, branch_id: str) -> sqlite3.Row:
    return found(packages.versions(conn, branch_id)["current"])


@download.get("/branch")
def download_info(current: Download, request: Request, conn: Db):
    """For the hub's own tree `bytes` is a little more than the package will have: it is made when
    it is asked for, and the app takes nothing larger than what was said here."""
    data_dir = request.app.state.settings.data_dir
    if is_live_branch(conn, current.branch_id):
        row = live.current(conn)
        return {"id": current.branch_id, "title": row["title"], "bytes": live.size_of(data_dir, row["tree_id"]) * 5 // 4}
    version = published(conn, current.branch_id)
    folder = packages.package_folder(data_dir, current.branch_id, version["id"])
    return {"id": current.branch_id, "title": version["title"], "digest": version["digest"],
            "published_at": version["published_at"], "bytes": packages.size_of(folder)}


@download.get("/package")
def download_package(current: Download, request: Request, conn: Db):
    """The hub's own tree as it is now, or the ZIP the publisher sent, put together again from the
    checked files."""
    settings: Settings = request.app.state.settings
    if is_live_branch(conn, current.branch_id):
        return package_of_live(settings, conn, live.changing)
    version = published(conn, current.branch_id)
    folder = packages.package_folder(settings.data_dir, current.branch_id, version["id"])
    return StreamingResponse(packages.archive(folder, version), media_type="application/zip")


# --- the desktop app of a member --------------------------------------------------------

def app_access(request: Request, account: Annotated[accounts.Account, Depends(require_app)], conn: Db) -> drafts.Access:
    return drafts.Access(request.app.state.settings.data_dir, request.app.state.trees, conn, found(live.current(conn))["tree_id"],
                         account.id, account.role == roles.EDITOR, None)


AppAccount = Annotated[accounts.Account, Depends(require_app)]
AppAccess = Annotated[drafts.Access, Depends(app_access)]
Start = Annotated[str | None, Query(max_length=64)]        # a person's stable id


def first_branch(conn: sqlite3.Connection, title: str) -> list[sqlite3.Row]:
    """The branches in use. If there is none, one is made first. It has no publisher key: who wants
    one makes the branch with `hub.admin create`."""
    with database.transaction(conn):
        open_ones = "SELECT id, title FROM branches WHERE revoked_at IS NULL"
        if not conn.execute(open_ones).fetchone():
            conn.execute("INSERT INTO branches (id, title, created_at) VALUES (?, ?, ?)", (access.new_id(), title, access.now()))
        return conn.execute(open_ones).fetchall()


def branch_to_fill(conn: sqlite3.Connection, account: accounts.Account) -> sqlite3.Row:
    """The branch whose tree becomes that of the empty hub. Only an administrator sends that one: it
    is live at once. With several branches nobody can tell which is meant, but a publisher key can."""
    if account.role != roles.ADMIN:
        raise HTTPException(409, ONLY_AN_ADMINISTRATOR)
    rows = first_branch(conn, NewKey().title)
    if len(rows) != 1:
        raise HTTPException(409, SEVERAL_BRANCHES)
    return rows[0]


@desktop_app.get("/branch")
def app_branch(account: AppAccount, conn: Db):
    """As `/api/publisher/branch`. `personal`: what is sent goes to its sender, who settles it on the hub."""
    row = live.current(conn)
    if row is None:
        branch = branch_to_fill(conn, account)
        return {"id": branch["id"], "title": branch["title"], "has_tree": False, "personal": True, "waiting": False}
    return {"id": row["branch_id"], "title": row["title"], "has_tree": True, "personal": True,
            "waiting": uploads.waiting(conn, account.id) is not None}


@desktop_app.put("/package", status_code=201)
async def receive_upload(request: Request, account: AppAccount, conn: Db, first: bool = False, start: Start = None):
    """The body is a package. Unless all of it is good, nothing has happened. `first` makes it the
    tree of an empty hub, as with a publisher key, and is refused when there is one."""
    settings: Settings = request.app.state.settings
    if first:
        if live.current(conn):
            raise live.NotEmpty
        branch_id = branch_to_fill(conn, account)["id"]
        await take_package(request, settings, branch_id, filling(conn, settings, branch_id, start))
        return {"open": 0}
    tree = app_access(request, account, conn)
    uploads.check_room(tree)
    return await take_package(request, settings, live.current(tree.conn)["branch_id"],
                              lambda unpacked, manifest: uploads.receive(tree, unpacked, manifest),
                              most=settings.member_quota_bytes)


def package_of_live(settings: Settings, conn: sqlite3.Connection, alone: ContextManager) -> FileResponse:
    """The whole of live, made now. Nobody may change it meanwhile, which is what `alone` is for."""
    folder = packages.incoming_folder(settings.data_dir)
    try:
        with alone:
            row = live.current(conn)
            packages.need_space(settings.data_dir, sum(p.stat().st_size for p in live.files_folder(settings.data_dir).iterdir()))
            archive = outgoing.write(live.HubProject(settings.data_dir, row["tree_id"]), row["branch_id"], row["title"], folder)
    except packages.NoSpace:
        shutil.rmtree(folder, ignore_errors=True)
        raise HTTPException(507, "Not enough space on the hub")
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    return FileResponse(archive, media_type="application/zip", background=BackgroundTask(shutil.rmtree, folder, True))


@desktop_app.get("/package")
def send_live(request: Request, tree: AppAccess):
    """The whole of live, as everybody who signs in sees it."""
    return package_of_live(request.app.state.settings, tree.conn, tree.alone())


# --- publisher -------------------------------------------------------------------------

class NewMember(BaseModel):
    name: Name
    can_download: bool = False


def iso(seconds: int | None) -> str | None:
    return None if seconds is None else datetime.fromtimestamp(seconds, timezone.utc).isoformat()


def member_dict(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "name": row["name"], "can_download": bool(row["can_download"]),
            "created_at": iso(row["created_at"]), "revoked_at": iso(row["revoked_at"])}


def event_link_dict(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "name": row["name"], "expires_at": iso(row["expires_at"]),
            "created_at": iso(row["created_at"]), "revoked_at": iso(row["revoked_at"])}


def revoke(conn: sqlite3.Connection, table: str, link_id: str, branch_id: str) -> None:
    changed = conn.execute(
        f"UPDATE {table} SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ? AND branch_id = ?",
        (access.now(), link_id, branch_id)).rowcount
    if not changed:
        raise not_found()


def new_member_link(conn: sqlite3.Connection, branch_id: str, name: str, can_download: bool = False,
                    person: str | None = None, made_by: str | None = None) -> tuple[str, str]:
    """(id, token)"""
    link_id, (token, token_hash) = access.new_id(), access.new_token()
    conn.execute(
        """INSERT INTO members (id, branch_id, name, can_download, token_hash, person, created_at, approved_at, sight, made_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (link_id, branch_id, name, can_download, token_hash, person, access.now(), access.now(), sight.EVERYTHING, made_by))
    return link_id, token


def new_event_link(conn: sqlite3.Connection, branch_id: str, about: NewEventLink, event_id: str | None = None) -> tuple[str, str]:
    """(id, token). `event_id` is the stable id of the event in the tree."""
    ahead = about.expires_at - datetime.now(timezone.utc)
    if not timedelta(0) < ahead <= timedelta(days=MAX_EVENT_DAYS):
        raise HTTPException(422, f"expires_at must be within the next {MAX_EVENT_DAYS} days")
    link_id, (token, token_hash) = access.new_id(), access.new_token()
    conn.execute(
        """INSERT INTO event_links (id, branch_id, name, token_hash, created_at, expires_at, event)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (link_id, branch_id, about.name, token_hash, access.now(), int(about.expires_at.timestamp()), event_id))
    return link_id, token


@publisher.get("/branch")
def publisher_branch(current: Publisher, conn: Db):
    """`has_tree`: a first upload can become the hub's own tree only while there is none."""
    return {"id": current.branch_id, "title": current.branch_title, "has_tree": live.current(conn) is not None}


@publisher.get("/members")
def list_members(current: Publisher, conn: Db):
    """Whoever waits for an approval is the hub's administrator's affair."""
    return [member_dict(r) for r in conn.execute(
        "SELECT * FROM members WHERE branch_id = ? AND approved_at IS NOT NULL ORDER BY created_at, rowid", (current.branch_id,))]


@publisher.post("/members", status_code=201)
def create_member(body: NewMember, current: Publisher, request: Request, conn: Db):
    """`path` holds the token and is never shown again. `link` is there when the app cannot know it."""
    link_id, token = new_member_link(conn, current.branch_id, body.name, body.can_download)
    row = conn.execute("SELECT * FROM members WHERE id = ?", (link_id,)).fetchone()
    return {**member_dict(row), "path": f"/i/{token}", "link": home_link(request, f"/i/{token}")}


@publisher.delete("/members/{member_id}", status_code=204)
def revoke_member(member_id: str, current: Publisher, conn: Db):
    revoke(conn, "members", member_id, current.branch_id)


@publisher.get("/events")
def list_event_links(current: Publisher, conn: Db):
    return [event_link_dict(r) for r in conn.execute(
        "SELECT * FROM event_links WHERE branch_id = ? ORDER BY created_at, rowid", (current.branch_id,))]


@publisher.post("/events", status_code=201)
def create_event_link(body: NewEventLink, current: Publisher, request: Request, conn: Db):
    """`path` holds the token and is never shown again. `link` is there when the app cannot know it."""
    link_id, token = new_event_link(conn, current.branch_id, body)
    row = conn.execute("SELECT * FROM event_links WHERE id = ?", (link_id,)).fetchone()
    return {**event_link_dict(row), "path": f"/e/{token}", "link": home_link(request, f"/e/{token}")}


@publisher.delete("/events/{link_id}", status_code=204)
def revoke_event_link(link_id: str, current: Publisher, conn: Db):
    revoke(conn, "event_links", link_id, current.branch_id)


def package_state(conn: sqlite3.Connection, branch_id: str) -> dict:
    return {name: row and {
        "title": row["title"], "digest": row["digest"], "published_at": row["published_at"],
        "received_at": iso(row["received_at"]), "counts": json.loads(row["counts"])}
        for name, row in packages.versions(conn, branch_id).items()}


@publisher.get("/package")
def show_package(current: Publisher, conn: Db):
    return package_state(conn, current.branch_id)


def filling(conn: sqlite3.Connection, settings: Settings, branch_id: str, start: str | None) -> Callable[[Path, dict], dict]:
    """For `take_package`: the tree of an empty hub. The package is not kept, nor what was published
    in the branch before: whoever deletes something from the tree would leave it there."""
    def fill(unpacked: Path, manifest: dict) -> dict:
        live.fill(conn, settings.data_dir, branch_id, unpacked, manifest, start)
        packages.forget(conn, settings.data_dir, branch_id)
        return package_state(conn, branch_id)
    return fill


@publisher.put("/package")
async def receive_package(request: Request, current: Publisher, conn: Db, first: bool = False, start: Start = None):
    """The body is the ZIP itself. Nothing changes for members unless all of it is good. `first`
    makes it the hub's own tree instead, opening on `start`, and is refused when there is one. So is
    anything more for the branch of that tree: changes go there as an upload."""
    settings: Settings = request.app.state.settings
    if is_live_branch(conn, current.branch_id):
        raise HTTPException(409, "The hub keeps this tree itself now. Changes go up with a connection code of your own, from the hub's page: Settings, Connect the desktop app")
    if first and live.current(conn):
        raise live.NotEmpty

    def check_and_switch(unpacked: Path, manifest: dict) -> dict:
        packages.install(conn, settings.data_dir, current.branch_id, unpacked, manifest)
        return package_state(conn, current.branch_id)

    return await take_package(request, settings, current.branch_id,
                              filling(conn, settings, current.branch_id, start) if first else check_and_switch)


@publisher.put("/live", status_code=201)
async def fill_live_tree(request: Request, current: Publisher, conn: Db, start: Start = None):
    """The first tree of an empty hub. The body is a package, and it is live at once."""
    settings: Settings = request.app.state.settings

    def fill(unpacked: Path, manifest: dict) -> dict:
        live.fill(conn, settings.data_dir, current.branch_id, unpacked, manifest, start)
        packages.forget(conn, settings.data_dir, current.branch_id)
        return {"title": manifest["title"], "counts": manifest["counts"]}

    if live.current(conn):
        raise live.NotEmpty
    return await take_package(request, settings, current.branch_id, fill)


SPACE_STEP = 4 * 2**20      # how much of a package without a stated size comes between two looks at the disk


async def take_package(request: Request, settings: Settings, branch_id: str,
                       use: Callable[[Path, dict], dict], most: int | None = None) -> dict:
    """Receive and check the package in the body, and answer what `use` made of its content."""
    limit = min(settings.max_package_bytes, most or settings.max_package_bytes)
    announced = request.headers.get("content-length", "0")
    if not announced.isdigit() or int(announced) > limit:
        raise HTTPException(413, "The package is too large")
    folder = packages.incoming_folder(settings.data_dir)
    try:
        packages.need_space(settings.data_dir, int(announced))
        size, checked = 0, int(announced)
        with open(folder / "package.zip", "wb") as out:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, "The package is too large")
                if size > checked:      # more than was said, or nothing was said
                    checked = size + SPACE_STEP
                    packages.need_space(settings.data_dir, SPACE_STEP)
                out.write(chunk)

        def check_and_use() -> dict:
            unpacked = folder / "content"
            return use(unpacked, packages.unpack(folder / "package.zip", unpacked, branch_id, limit))

        return await run_in_threadpool(check_and_use)
    except packages.PackageError as error:
        raise HTTPException(422, f"Not a usable package: {error}")
    except packages.NoSpace:
        raise HTTPException(507, "Not enough space on the hub")
    finally:
        await run_in_threadpool(shutil.rmtree, folder, True)


@publisher.post("/package/rollback")
def roll_back_package(request: Request, current: Publisher, conn: Db):
    if not packages.roll_back(conn, request.app.state.settings.data_dir, current.branch_id):
        raise HTTPException(409, "There is no earlier version")
    return package_state(conn, current.branch_id)


def submission_dict(row: sqlite3.Row) -> dict:
    files = json.loads(row["files"])
    return {"id": row["id"], "kind": row["kind"], "status": row["status"], "author": row["author_name"],
            "member_id": row["member_id"], "event_id": row["event_link_id"], "created_at": iso(row["created_at"]),
            "payload": json.loads(row["payload"]),
            "file": {**files[0], "on_hub": row["waiting_bytes"] > 0} if files else None}


def is_live_branch(conn: sqlite3.Connection, branch_id: str) -> bool:
    """Whether the hub's own tree came from it. What is sent to that tree is decided in its review and
    nowhere else: the app would take the file away with it, and what it accepts would not come into
    the tree. And no package of it is read or kept, because what was deleted would still be in it."""
    row = live.current(conn)
    return row is not None and row["branch_id"] == branch_id


def own_submission(submission_id: str, current: Publisher, conn: Db) -> sqlite3.Row:
    if is_live_branch(conn, current.branch_id):
        raise not_found()
    return found(submissions.find(conn, current.branch_id, submission_id))


Submission = Annotated[sqlite3.Row, Depends(own_submission)]
Status = Literal["new", "accepted", "rejected"]


class Saved(BaseModel):
    sha256: str


class Decision(BaseModel):
    status: Status


@publisher.get("/submissions")
def list_submissions(current: Publisher, conn: Db, status: Status = "new", offset: Offset = 0,
                     limit: Limit = 200):
    """Oldest first."""
    if is_live_branch(conn, current.branch_id):
        return {"total": 0, "items": [], "reviewed_here": True}
    chosen = "FROM submissions WHERE branch_id = ? AND status = ?"
    args = (current.branch_id, status)
    return {"total": conn.execute(f"SELECT COUNT(*) {chosen}", args).fetchone()[0],
            "items": [submission_dict(r) for r in conn.execute(
                f"SELECT * {chosen} ORDER BY created_at, rowid LIMIT ? OFFSET ?", (*args, limit, offset))]}


@publisher.get("/submissions/{submission_id}/file")
def fetch_submission_file(submission: Submission, request: Request):
    path, file = found(submissions.original(request.app.state.settings.data_dir, submission))
    if not path.is_file():
        raise not_found()
    return FileResponse(path, media_type=file["type"], filename=path.name)


@publisher.post("/submissions/{submission_id}/saved")
def confirm_submission_file(body: Saved, submission: Submission, current: Publisher, request: Request, conn: Db):
    """Deletes the original, once the app says it has exactly these bytes."""
    submissions.confirm_saved(conn, request.app.state.settings.data_dir, submission, body.sha256)
    return submission_dict(submissions.find(conn, current.branch_id, submission["id"]))


@publisher.put("/submissions/{submission_id}/status")
def decide_submission(body: Decision, submission: Submission, current: Publisher, conn: Db):
    conn.execute("UPDATE submissions SET status = ? WHERE id = ?", (body.status, submission["id"]))
    return submission_dict(submissions.find(conn, current.branch_id, submission["id"]))


# --- putting it together ---------------------------------------------------------------

class PageFiles(StaticFiles):
    """The built page. It holds no data, so it needs no session."""

    async def get_response(self, path: str, scope) -> Response:
        response = await super().get_response(path, scope)
        if Path(path).parts[0] in ("assets", "fonts"):    # a changed file gets a new name
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response


def own_routes(app: FastAPI) -> Iterator[tuple[str, str]]:
    """(method, path) of every endpoint, whether or not FastAPI keeps routers nested."""
    for route in app.routes:
        contexts = route.effective_route_contexts() if hasattr(route, "effective_route_contexts") else [route]
        for context in contexts:
            for method in getattr(context, "methods", None) or ():
                yield method, context.path


def create_app(settings: Settings) -> FastAPI:
    main = desktop.load(settings.data_dir)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        desktop.check_sealed()
        database.migrate(settings.data_dir)
        conn = database.connect(settings.data_dir)
        try:
            packages.tidy(conn, settings.data_dir)
            submissions.tidy(conn, settings.data_dir)
            live.start(conn, settings.data_dir)
        finally:
            conn.close()
        yield
        app.state.trees.close()

    app = FastAPI(title="Mnemosyne hub", docs_url=None, redoc_url=None, openapi_url=None,
                  lifespan=lifespan, dependencies=[Depends(authorize)])
    app.state.settings = settings
    app.state.attempts = access.AttemptLimit()
    app.state.password_attempts = access.AttemptLimit(MAX_ACCOUNT_FAILURES)
    app.state.joins = access.AttemptLimit(family.MAX_JOINS_ADDRESS)
    app.state.code_joins = access.AttemptLimit(family.MAX_JOINS_CODE)
    app.state.trees = live.Trees()
    app.state.desktop = main

    @app.exception_handler(submissions.Refused)
    def refuse(_: Request, refusal: submissions.Refused) -> JSONResponse:
        return JSONResponse({"detail": refusal.detail}, refusal.status)

    @app.exception_handler(drafts.NotSettled)
    def ask_first(_: Request, asked: drafts.NotSettled) -> JSONResponse:
        return JSONResponse({"detail": "This has to be decided first", "open": [
            {"id": r.id, "reason": r.reason, "because": list(r.because)} for r in asked.refused]}, 409)

    @app.exception_handler(contributed.NotPossible)
    def say_which(_: Request, reason: contributed.NotPossible) -> JSONResponse:
        return JSONResponse({"detail": reason.detail, "id": reason.contribution_id}, reason.status)

    @app.exception_handler(live.NotEmpty)
    def refuse_second_tree(_: Request, __: live.NotEmpty) -> JSONResponse:
        return JSONResponse({"detail": "The hub has a tree already"}, 409)

    @app.exception_handler(PageRefused)
    def refuse_page(_: Request, __: PageRefused) -> Response:
        return pages.need_link_page()

    @app.exception_handler(accounts.BadPassword)
    def refuse_password(_: Request, reason: accounts.BadPassword) -> JSONResponse:
        return JSONResponse({"detail": str(reason)}, 422)

    @app.exception_handler(accounts.LastAdministrator)
    def keep_administrator(_: Request, __: accounts.LastAdministrator) -> JSONResponse:
        return JSONResponse({"detail": "The hub needs at least one administrator"}, 409)

    @app.exception_handler(accounts.Busy)
    def refuse_for_now(_: Request, __: accounts.Busy) -> JSONResponse:
        return JSONResponse({"detail": "The hub is busy, try again"}, 503, {"Retry-After": "5"})

    @app.exception_handler(RequestValidationError)
    def refuse_input(_: Request, error: RequestValidationError) -> JSONResponse:
        """What is wrong, without repeating what was sent: it can be a password."""
        return JSONResponse({"detail": [{k: e[k] for k in ("type", "loc", "msg")} for e in error.errors()]}, 422)

    @app.exception_handler(UnicodeEncodeError)
    def refuse_half_a_character(_: Request, __: UnicodeEncodeError) -> JSONResponse:
        """JSON can spell one half of a character ("\\ud800"). No database and no answer can hold it."""
        return JSONResponse({"detail": "A text is not as expected"}, 422)

    @app.exception_handler(405)
    def no_such_method(_: Request, __: Exception) -> JSONResponse:
        """Word for word what an unknown path gets. A 405 would tell which paths there are."""
        return JSONResponse({"detail": "Not Found"}, 404)

    allowlist.add_routes(app, main, handler_access)
    for router in (root, member, event, publisher, download, desktop_app):
        app.include_router(router)
    roles.check_complete(set(own_routes(app)))
    mimetypes.add_type("application/manifest+json", ".webmanifest")
    app.mount("/app", PageFiles(directory=settings.page_dir, check_dir=False))
    app.mount("/static", StaticFiles(directory=Path(__file__).parent / "static"))
    return app


def asgi() -> Gate:
    """What the server runs."""
    access.install_log_redaction()
    settings = load_settings()
    return Gate(create_app(settings), settings.secure)
