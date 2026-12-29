"""Who may call what: the one table of the hub.

`authorize` in app.py looks up every request here before anything of the endpoint runs. A route
without an entry stops the hub from starting, and `docs/hub-access.md` shows the same table.
The rows of the desktop app's handlers stand beside their handler, in `allowlist.ENTRIES`.
"""

from . import allowlist
from .allowlist import ADMIN, EDITOR, EDITORS, NEWCOMER, READERS, VIEWER
from .sight import EVERYTHING, NOTHING, PHOTOS, TREE

ANYBODY = "anybody"          # also without any credential
GUEST = "guest"              # an event link
PUBLISHER = "publisher"      # the key of a branch, in the Authorization header
APP = "app key"              # of one person's desktop app, in the Authorization header
CODE = "connection code"     # a member link that may download, in the Authorization header

ACCOUNTS = EDITORS           # these have a password


def _only(role: str) -> frozenset[str]:
    return frozenset({role})


OWN: dict[tuple[str, str], frozenset[str]] = {
    ("GET", "/healthz"): _only(ANYBODY),
    ("GET", "/i/{token}"): _only(ANYBODY),
    ("POST", "/i/{token}"): _only(ANYBODY),
    ("GET", "/e/{token}"): _only(ANYBODY),
    ("POST", "/e/{token}"): _only(ANYBODY),
    ("GET", "/"): _only(ANYBODY),
    ("GET", "/join"): _only(ANYBODY),
    ("GET", "/family"): _only(ANYBODY),
    ("GET", "/upload"): _only(GUEST),

    ("POST", "/api/session"): _only(ANYBODY),
    ("GET", "/api/session"): READERS,
    ("DELETE", "/api/session"): READERS,
    ("PUT", "/api/session/password"): READERS,
    ("PUT", "/api/session/person"): frozenset({VIEWER, NEWCOMER}),
    ("PUT", "/api/session/name"): READERS,
    ("POST", "/api/invitations/look"): _only(ANYBODY),
    ("POST", "/api/invitations/accept"): _only(ANYBODY),
    ("POST", "/api/family/look"): _only(ANYBODY),
    ("POST", "/api/family/join"): _only(ANYBODY),

    ("GET", "/api/admin/members"): _only(ADMIN),
    ("POST", "/api/admin/invitations"): _only(ADMIN),
    ("PUT", "/api/admin/members/{member_id}/role"): _only(ADMIN),
    ("PUT", "/api/admin/members/{member_id}/publishes"): _only(ADMIN),
    ("PUT", "/api/admin/members/{member_id}/person"): _only(ADMIN),
    ("DELETE", "/api/admin/members/{member_id}"): _only(ADMIN),
    ("DELETE", "/api/admin/members/{member_id}/sessions"): _only(ADMIN),
    ("DELETE", "/api/admin/members/{member_id}/password"): _only(ADMIN),
    ("POST", "/api/admin/members/{member_id}/approve"): _only(ADMIN),
    ("PUT", "/api/admin/members/{member_id}/sight"): _only(ADMIN),
    ("PUT", "/api/admin/pages"): _only(ADMIN),
    ("GET", "/api/admin/codes"): _only(ADMIN),
    ("POST", "/api/admin/codes"): _only(ADMIN),
    ("DELETE", "/api/admin/codes/{code_id}"): _only(ADMIN),
    ("DELETE", "/api/admin/codes/{code_id}/members"): _only(ADMIN),

    # The published branches belong to the links that were made for them, see docs/development.md.
    ("GET", "/api/member/branches"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}/people"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}/people/{person_id}"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}/photos"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}/photos/{photo_id}"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}/photos/{photo_id}/image"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}/photos/{photo_id}/thumbnail"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}/documents/{document_id}/files/{number}"): _only(VIEWER),
    ("GET", "/api/member/branches/{branch_id}/unnamed-faces"): _only(VIEWER),
    ("POST", "/api/member/branches/{branch_id}/contributions"): _only(VIEWER),
    ("POST", "/api/member/branches/{branch_id}/contributions/photo"): _only(VIEWER),
    ("POST", "/api/member/branches/{branch_id}/contributions/recording"): _only(VIEWER),
    ("GET", "/api/member/tree"): READERS,
    ("GET", "/api/home"): READERS,
    ("GET", "/api/search"): READERS,
    ("GET", "/api/tree"): READERS,
    ("GET", "/api/people/{person_id:int}"): READERS,
    ("GET", "/api/photos"): READERS,
    ("GET", "/api/photos/{photo_id:int}"): READERS,
    ("GET", "/api/timeline"): READERS,
    ("GET", "/api/timeline/{event_id:int}"): READERS,

    # What the desktop app has no handler for, or one that needs its own disk.
    ("PATCH", "/api/images/{image_id:int}"): EDITORS,
    ("POST", "/api/images/{image_id:int}/faces"): EDITORS,
    ("PUT", "/api/faces/{face_id:int}/person"): EDITORS,
    ("DELETE", "/api/faces/{face_id:int}"): EDITORS,
    ("POST", "/api/uploads/photo"): EDITORS,
    ("POST", "/api/uploads/document"): EDITORS,
    ("POST", "/api/uploads/documents/{doc_id:int}/page"): EDITORS,

    # One's own draft and nobody else's.
    ("GET", "/api/draft"): EDITORS,
    ("DELETE", "/api/draft"): EDITORS,
    ("GET", "/api/draft/changes"): EDITORS,
    ("GET", "/api/draft/told"): EDITORS,
    ("DELETE", "/api/draft/changes/{change_id}"): EDITORS,
    ("GET", "/api/draft/conflicts"): EDITORS,
    ("GET", "/api/draft/undecided"): EDITORS,
    ("POST", "/api/draft/update"): EDITORS,
    ("POST", "/api/draft/submit"): EDITORS,
    ("GET", "/api/draft/decided"): EDITORS,

    # A viewer of the live tree.
    ("POST", "/api/contributions"): _only(VIEWER),
    ("POST", "/api/contributions/photo"): _only(VIEWER),
    ("POST", "/api/contributions/recording"): _only(VIEWER),

    ("GET", "/api/admin/gatherings"): _only(ADMIN),
    ("POST", "/api/admin/gatherings"): _only(ADMIN),
    ("DELETE", "/api/admin/gatherings/{link_id}"): _only(ADMIN),

    ("GET", "/api/review"): _only(ADMIN),
    ("GET", "/api/review/alike"): _only(ADMIN),
    ("GET", "/api/review/{proposal_id}"): _only(ADMIN),
    ("POST", "/api/review/{proposal_id}/decide"): _only(ADMIN),
    ("POST", "/api/review/{proposal_id}/return"): _only(ADMIN),
    ("POST", "/api/review/{proposal_id}/reject"): _only(ADMIN),
    ("POST", "/api/review/contributions"): _only(ADMIN),
    ("GET", "/api/review/contributions/{contribution_id}/file"): _only(ADMIN),
    ("GET", "/api/history"): _only(ADMIN),
    ("GET", "/api/history/{entry_id}"): _only(ADMIN),
    ("POST", "/api/history/{entry_id}/back"): _only(ADMIN),

    ("GET", "/api/event"): _only(GUEST),
    ("POST", "/api/event/photos"): _only(GUEST),

    # One's own key for a desktop app, and what that app has sent.
    ("GET", "/api/key"): ACCOUNTS,
    ("POST", "/api/key"): ACCOUNTS,
    ("DELETE", "/api/key"): ACCOUNTS,
    ("GET", "/api/upload"): ACCOUNTS,
    ("DELETE", "/api/upload"): ACCOUNTS,
    ("POST", "/api/upload/answer"): ACCOUNTS,
    ("POST", "/api/upload/take"): ACCOUNTS,

    # All that such a key can do: send into the draft of its owner, and fetch live.
    ("GET", "/api/app/branch"): _only(APP),
    ("PUT", "/api/app/package"): _only(APP),
    ("GET", "/api/app/package"): _only(APP),

    ("GET", "/api/publisher/branch"): _only(PUBLISHER),
    ("GET", "/api/publisher/members"): _only(PUBLISHER),
    ("POST", "/api/publisher/members"): _only(PUBLISHER),
    ("DELETE", "/api/publisher/members/{member_id}"): _only(PUBLISHER),
    ("GET", "/api/publisher/events"): _only(PUBLISHER),
    ("POST", "/api/publisher/events"): _only(PUBLISHER),
    ("DELETE", "/api/publisher/events/{link_id}"): _only(PUBLISHER),
    ("GET", "/api/publisher/package"): _only(PUBLISHER),
    ("PUT", "/api/publisher/package"): _only(PUBLISHER),
    ("POST", "/api/publisher/package/rollback"): _only(PUBLISHER),
    ("PUT", "/api/publisher/live"): _only(PUBLISHER),
    ("GET", "/api/publisher/submissions"): _only(PUBLISHER),
    ("GET", "/api/publisher/submissions/{submission_id}/file"): _only(PUBLISHER),
    ("POST", "/api/publisher/submissions/{submission_id}/saved"): _only(PUBLISHER),
    ("PUT", "/api/publisher/submissions/{submission_id}/status"): _only(PUBLISHER),

    ("GET", "/api/download/branch"): _only(CODE),
    ("GET", "/api/download/package"): _only(CODE),
}

# How much of the tree one has to see for a route (sight.py). Whoever has an account sees everything.
SIGHT: dict[tuple[str, str], str] = {
    ("GET", "/api/session"): NOTHING,
    ("DELETE", "/api/session"): NOTHING,
    ("PUT", "/api/session/password"): NOTHING,
    ("PUT", "/api/session/person"): TREE,
    ("PUT", "/api/session/name"): TREE,
    ("GET", "/api/member/tree"): TREE,
    ("GET", "/api/home"): TREE,
    ("GET", "/api/search"): TREE,
    ("GET", "/api/tree"): TREE,
    ("GET", "/api/people/{person_id:int}"): TREE,
    ("GET", "/api/photos"): PHOTOS,
    ("GET", "/api/photos/{photo_id:int}"): PHOTOS,
    ("GET", "/api/timeline"): PHOTOS,
    ("GET", "/api/timeline/{event_id:int}"): PHOTOS,
    ("POST", "/api/contributions"): TREE,
    ("POST", "/api/contributions/photo"): TREE,
    ("POST", "/api/contributions/recording"): TREE,
} | {(e.method, e.path): e.sight for e in allowlist.ENTRIES}

TABLE = OWN | {(e.method, e.path): e.roles for e in allowlist.ENTRIES}


def needed_sight(route: tuple[str, str]) -> str:
    """Of a route nobody has thought about, everything."""
    return SIGHT.get(route, EVERYTHING)


def check_complete(routes: set[tuple[str, str]]) -> None:
    if routes != set(TABLE) or not set(SIGHT) <= set(TABLE):
        raise RuntimeError(f"hub/roles.py and the routes differ: {sorted(routes ^ set(TABLE))}")
