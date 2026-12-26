"""Which of the desktop app's handlers the hub answers with, and for whom.

What is not in `ENTRIES` does not exist on the hub. The handlers are added to the hub's own
application one by one, so that its dependencies decide about the database: never mount the
desktop application and never append its route objects, they keep their own database session.

Every call goes through `_wrapped`, the one place that sets the request's project and cleans
the answer.
"""

import functools
import hashlib
import inspect
import re
from dataclasses import dataclass, field
from pathlib import Path
from types import ModuleType
from typing import Callable
from urllib.parse import unquote

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from starlette.responses import FileResponse, JSONResponse, Response

from backend import open_project

from .live import HubProject
from .sight import EVERYTHING, PHOTOS, TREE
from .submissions import Refused
from .tree import SHOWN_TYPES

ADMIN, EDITOR, VIEWER = "administrator", "editor", "viewer"
NEWCOMER = "newcomer"       # came with a family code and is not approved yet: looks, and sends nothing
READERS = frozenset({ADMIN, EDITOR, VIEWER, NEWCOMER})
EDITORS = frozenset({ADMIN, EDITOR})

FACE = {"size": (64, 160, 320, 512)}
PHOTO = {"max_size": (320, 640, 1280, 2560)}


@dataclass(frozen=True)
class Entry:
    method: str
    path: str           # with `:int`, so that `/api/images/missing` is not taken for a photo
    handler: str        # its name in backend.main
    roles: frozenset[str] = READERS
    # Parameter → what it may be. The next larger one is used, so that nobody can ask for a
    # picture that fills the memory, or fill the disk with a copy in every size.
    sizes: dict[str, tuple[int, ...]] = field(default_factory=dict)
    sight: str = EVERYTHING         # how much one has to see to call it, see sight.py
    cuts_portraits: bool = False

    @property
    def writes(self) -> bool:
        return self.method != "GET"


ENTRIES = (
    Entry("GET", "/api/persons", "list_persons", sight=TREE),
    Entry("GET", "/api/persons/{person_id:int}/documents", "list_documents"),
    Entry("GET", "/api/persons/{person_id:int}/citations", "list_citations"),
    Entry("GET", "/api/persons/{person_id:int}/notes", "list_notes"),
    Entry("GET", "/api/persons/{person_id:int}/events", "list_person_events", sight=PHOTOS),
    Entry("GET", "/api/relations", "list_relations", sight=TREE),
    Entry("GET", "/api/images", "list_images", sight=PHOTOS),
    Entry("GET", "/api/images/with-events", "get_images_with_events", sight=PHOTOS),
    Entry("GET", "/api/images/{image_id:int}", "get_image", sight=PHOTOS),
    Entry("GET", "/api/images/{image_id:int}/persons", "image_persons", sight=PHOTOS),
    Entry("GET", "/api/images/{image_id:int}/events", "list_image_events", sight=PHOTOS),
    Entry("GET", "/api/images/{image_id:int}/view", "view_image", sizes=PHOTO, sight=PHOTOS),
    Entry("GET", "/api/images/{image_id:int}/file", "get_image_file", sight=PHOTOS),
    Entry("GET", "/api/clusters", "list_clusters", sight=PHOTOS),
    Entry("GET", "/api/clusters/{cluster_id:int}/faces", "get_cluster_faces", sight=PHOTOS),
    Entry("GET", "/api/clusters/{cluster_id:int}/connections", "cluster_connections", sight=PHOTOS),
    Entry("GET", "/api/connections", "get_connections", sight=PHOTOS),
    Entry("GET", "/api/faces/{face_id:int}/thumbnail", "face_thumbnail", sizes=FACE, sight=TREE, cuts_portraits=True),
    Entry("GET", "/api/events", "list_events", sight=PHOTOS),
    Entry("GET", "/api/documents", "list_all_documents"),
    Entry("GET", "/api/documents/{doc_id:int}/text", "get_text_document_body"),
    Entry("GET", "/api/documents/{doc_id:int}/file", "serve_document"),
    Entry("GET", "/api/documents/{doc_id:int}/files/{file_id:int}", "serve_document_file"),
    Entry("GET", "/api/documents/{doc_id:int}/notes", "list_doc_notes"),
    Entry("GET", "/api/document-types", "list_document_types"),
    Entry("GET", "/api/notes", "list_all_notes"),
    Entry("GET", "/api/sources", "list_sources"),

    # What an editor writes goes into their draft, what an administrator writes is live at once.
    # Only what `backend/tree_compare.py` can compare is here: nothing else could be reviewed.
    Entry("POST", "/api/images/given-date", "date_images", EDITORS),
    # Faces, the date of one photo and new files have routes of the hub's own, in app.py.
    Entry("GET", "/api/places", "list_places", EDITORS),
    Entry("GET", "/api/field-values", "list_field_values", EDITORS),
    Entry("POST", "/api/persons", "create_person", EDITORS),
    Entry("PATCH", "/api/persons/{person_id:int}", "update_person", EDITORS),
    Entry("DELETE", "/api/persons/{person_id:int}", "delete_person", EDITORS),
    Entry("POST", "/api/persons/{source_id:int}/merge-into/{target_id:int}", "merge_persons", EDITORS),
    Entry("POST", "/api/relations", "create_relation", EDITORS),
    Entry("PATCH", "/api/relations/{relation_id:int}", "update_relation", EDITORS),
    Entry("DELETE", "/api/relations/{relation_id:int}", "delete_relation", EDITORS),
    Entry("POST", "/api/events", "create_event", EDITORS),
    Entry("PATCH", "/api/events/{event_id:int}", "update_event", EDITORS),
    Entry("DELETE", "/api/events/{event_id:int}", "delete_event", EDITORS),
    Entry("POST", "/api/events/{event_id:int}/images", "add_event_image", EDITORS),
    Entry("DELETE", "/api/event-images/{ei_id:int}", "remove_event_image", EDITORS),
    Entry("POST", "/api/events/{event_id:int}/persons", "add_event_person", EDITORS),
    Entry("PATCH", "/api/event-persons/{ep_id:int}", "patch_event_person", EDITORS),
    Entry("DELETE", "/api/event-persons/{ep_id:int}", "remove_event_person", EDITORS),
    Entry("POST", "/api/events/{event_id:int}/description-citations", "add_event_description_citation", EDITORS),
    Entry("DELETE", "/api/event-description-citations/{citation_id:int}", "delete_event_description_citation", EDITORS),
    Entry("POST", "/api/events/{event_id:int}/promote-to-source", "promote_event_to_source", EDITORS),
    Entry("POST", "/api/documents/text", "create_text_document", EDITORS),
    Entry("PUT", "/api/documents/{doc_id:int}/text", "update_text_document_body", EDITORS),
    Entry("PATCH", "/api/documents/{doc_id:int}", "update_document", EDITORS),
    Entry("DELETE", "/api/documents/{doc_id:int}", "delete_document", EDITORS),
    Entry("POST", "/api/documents/bulk-delete", "bulk_delete_documents", EDITORS),
    Entry("DELETE", "/api/documents/{doc_id:int}/file", "delete_document_primary_file", EDITORS),
    Entry("DELETE", "/api/documents/{doc_id:int}/files/{file_id:int}", "delete_document_file", EDITORS),
    Entry("POST", "/api/documents/{doc_id:int}/persons/{person_id:int}", "link_person_to_document", EDITORS),
    Entry("DELETE", "/api/documents/{doc_id:int}/persons/{person_id:int}", "unlink_person_from_document", EDITORS),
    Entry("POST", "/api/documents/{doc_id:int}/images", "attach_document_image", EDITORS),
    Entry("DELETE", "/api/documents/{doc_id:int}/images/{image_id:int}", "detach_document_image", EDITORS),
    Entry("POST", "/api/documents/{doc_id:int}/citations", "add_document_citation", EDITORS),
    Entry("DELETE", "/api/document-citations/{citation_id:int}", "delete_document_citation", EDITORS),
    Entry("POST", "/api/documents/{doc_id:int}/description-citations", "add_document_description_citation", EDITORS),
    Entry("DELETE", "/api/document-description-citations/{citation_id:int}", "delete_document_description_citation", EDITORS),
    Entry("POST", "/api/documents/{doc_id:int}/promote-to-source", "promote_document_to_source", EDITORS),
    Entry("POST", "/api/documents/{doc_id:int}/notes", "create_doc_note", EDITORS),
    Entry("PATCH", "/api/document-notes/{note_id:int}", "update_doc_note", EDITORS),
    Entry("DELETE", "/api/document-notes/{note_id:int}", "delete_doc_note", EDITORS),
    Entry("POST", "/api/document-notes/{note_id:int}/citations", "add_doc_note_citation", EDITORS),
    Entry("DELETE", "/api/document-note-citations/{nc_id:int}", "delete_doc_note_citation", EDITORS),
    Entry("POST", "/api/document-types", "create_document_type", EDITORS),
    Entry("PATCH", "/api/document-types/{type_id:int}", "update_document_type", EDITORS),
    Entry("DELETE", "/api/document-types/{type_id:int}", "delete_document_type", EDITORS),
    Entry("POST", "/api/persons/{person_id:int}/notes", "create_note", EDITORS),
    Entry("PATCH", "/api/notes/{note_id:int}", "update_note", EDITORS),
    Entry("DELETE", "/api/notes/{note_id:int}", "delete_note", EDITORS),
    Entry("POST", "/api/notes/{note_id:int}/citations", "add_note_citation", EDITORS),
    Entry("PATCH", "/api/note-citations/{nc_id:int}", "update_note_citation", EDITORS),
    Entry("DELETE", "/api/note-citations/{nc_id:int}", "delete_note_citation", EDITORS),
    Entry("POST", "/api/sources", "create_source", EDITORS),
    Entry("PATCH", "/api/sources/{source_id:int}", "update_source", EDITORS),
    Entry("DELETE", "/api/sources/{source_id:int}", "delete_source", EDITORS),
    Entry("POST", "/api/persons/{person_id:int}/citations", "add_citation", EDITORS),
    Entry("PATCH", "/api/citations/{citation_id:int}", "update_citation", EDITORS),
    Entry("DELETE", "/api/citations/{citation_id:int}", "delete_citation", EDITORS),
    Entry("DELETE", "/api/images/{image_id:int}", "delete_image", EDITORS),
    Entry("POST", "/api/images/bulk-delete", "bulk_delete_images", EDITORS),
)

# Where something lies on a disk. Not in any answer, and not accepted in any request.
PATHS = frozenset({"path", "image_path", "source_path", "rel_path", "last_known_path", "folder",
                   "stored_name", "meta_json", "error_msg"})


def add_routes(app: FastAPI, main: ModuleType, access) -> None:
    """`access` is the dependency that gives the `drafts.Access` of the request. Who may call is
    checked by the application, see roles.py."""
    app.dependency_overrides[main.get_db] = access
    for entry in ENTRIES:
        handler = getattr(main, entry.handler)
        parameters = inspect.signature(handler).parameters
        if inspect.iscoroutinefunction(handler) or "db" not in parameters or PATHS & set(parameters):
            raise RuntimeError(f"{entry.handler} cannot be answered by the hub")
        app.add_api_route(entry.path, _wrapped(handler, entry), methods=[entry.method], response_model=None,
                          dependencies=[Depends(refuse_unwanted)])


def _wrapped(handler: Callable, entry: Entry) -> Callable:
    takes_a_dict = any(p.annotation is dict for p in inspect.signature(handler).parameters.values())

    @functools.wraps(handler)
    def answer(**arguments) -> Response:
        access, request = arguments["db"]
        for name, sizes in entry.sizes.items():
            arguments[name] = next((s for s in sizes if s >= arguments[name]), sizes[-1])

        def call(db) -> Response:
            return handler(**arguments | {"db": db})
        if entry.writes:
            return written(access, request, call, not_checked=takes_a_dict)
        with access.reading(portraits=entry.cuts_portraits) as db:
            return _answered(db, access, request, call)
    return answer


def _answered(db, access, request: Request, call: Callable) -> Response:
    project = db.info["project"]
    try:
        with open_project.use(project):
            result = call(db)
    except OverflowError:       # an id larger than SQLite knows
        raise HTTPException(404, "Not found")
    answer = cleaned(result, project, request)
    answer.headers["X-Tree"] = access.tree_id
    return answer


def written(access, request: Request, call: Callable, not_checked: bool = False) -> Response:
    """Let `call(db)` change the tree the request may write to. `X-Tree` names the tree it was, so
    a page learns that its first change has made a draft. `not_checked`: a handler that takes a
    plain dict stumbles over a value of the wrong type, and that is the sender's mistake."""
    try:
        with access.writing() as db:
            answer = _answered(db, access, request, call)
    except OperationalError:
        raise
    except SQLAlchemyError:
        raise Refused(422, "This points at something that is not there, or is not complete")
    except (TypeError, AttributeError, ValueError):
        if not not_checked:
            raise
        raise Refused(422, "A value is not as expected")
    answer.headers["X-Tree"] = access.tree_id       # known now: a change that did nothing makes no draft
    return answer


# --- cleaning --------------------------------------------------------------------------

def without_paths(value):
    if isinstance(value, dict):
        return {k: without_paths(v) for k, v in value.items() if k not in PATHS}
    if isinstance(value, list):
        return [without_paths(v) for v in value]
    return value


async def refuse_unwanted(request: Request) -> None:
    """Whatever the request says about the type of its body: what is JSON to FastAPI is read here too."""
    try:
        said = await request.json() if await request.body() else None
        named, private = set(request.query_params) | _keys(said), _wants_private(said)
    except (ValueError, RecursionError):
        raise HTTPException(422, "The body is not JSON")
    if named & PATHS:
        raise HTTPException(422, "A request cannot say where something is stored")
    if private:
        raise HTTPException(422, "Nothing on the hub is private")


def _keys(value) -> set[str]:
    if isinstance(value, dict):
        return set(value).union(*map(_keys, value.values()))
    return set().union(*map(_keys, value)) if isinstance(value, list) else set()


def _wants_private(value) -> bool:
    if isinstance(value, dict):
        return value.get("is_private", False) is not False or any(map(_wants_private, value.values()))
    return isinstance(value, list) and any(map(_wants_private, value))


def cleaned(result, project: HubProject, request: Request) -> Response:
    if isinstance(result, FileResponse):
        return _file(result, project, request)
    if type(result) is Response:
        tag = hashlib.sha256(result.body).hexdigest()
        return _unchanged(tag, request) or Response(result.body, media_type=result.media_type, headers=_kept(tag))
    if isinstance(result, Response):
        raise RuntimeError(f"no rule for a {type(result).__name__}")
    answer = JSONResponse(without_paths(jsonable_encoder(result)))
    if str(project.data_dir).encode() in answer.body:
        raise RuntimeError("a path of the hub was in an answer")
    return answer


def _file(result: FileResponse, project: HubProject, request: Request) -> Response:
    path = Path(result.path)
    if path.parent != project.documents or not path.is_file():
        raise HTTPException(404, "Not found")
    if unchanged := _unchanged(path.name, request):
        return unchanged
    asked = result.headers.get("content-disposition", "")
    name = re.search(r'filename="([^"]*)"', asked)
    # Decided by the ending, never by the type the document claims: a page with a script in it
    # must not open under the hub's own address.
    shown = SHOWN_TYPES.get(path.suffix)
    return FileResponse(path, media_type=shown or "application/octet-stream",
                        filename=re.split(r"[\\/]", unquote(name[1]))[-1] if name else path.name,
                        content_disposition_type="inline" if shown and not asked.startswith("attachment") else "attachment",
                        headers=_kept(path.name))


def _kept(tag: str) -> dict[str, str]:
    """The browser may keep it and asks again each time: an id can be another file tomorrow."""
    return {"Cache-Control": "private, no-cache", "ETag": f'"{tag}"'}


def _unchanged(tag: str, request: Request) -> Response | None:
    if request.headers.get("if-none-match") == f'"{tag}"':
        return Response(status_code=304, headers=_kept(tag))
