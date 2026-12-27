"""Where the family hub is, and how the app talks to it.

The address and the publisher key are kept per project in `config.json` → `hub`. A key
opens one branch, and a branch belongs to one tree: a single key for the whole app would
send the next project that is opened to the relatives of this one.
"""

import http.client
import ipaddress
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import IO, Any

from hub.package_format import APP_KEY, CODE, ONLY_AN_ADMINISTRATOR, SEVERAL_BRANCHES, read_connection_code

from .ai.config import _read_config, _write_config, mask_key

MAX_ANSWER = 32 * 2**20     # of JSON; files are read in pieces
LOOPBACK = ("127.0.0.1", "localhost", "::1")
# What a router hands out at home, and what computers give themselves without one. Nobody on the
# internet can be reached under these.
HOME_NETWORKS = [ipaddress.ip_network(n) for n in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "fe80::/10")]


class HubError(Exception):
    """The hub could not be reached or refused. `status` is None when it did not answer. `code` is
    for the page, which says it in the user's language (`hubTab.wrong.*`)."""

    def __init__(self, message: str, status: int | None = None, code: str | None = None):
        super().__init__(message)
        self.status, self.code = status, code


class OpenNetwork(HubError):
    """Plain http to a computer of the home network, which nobody has said yes to yet."""

    def __init__(self, address: str):
        super().__init__(f"{address} is not encrypted: whoever is on the same network can read along", code="open_network")
        self.address = address


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # Following one would hand the publisher key to wherever it points.
    def redirect_request(self, *args):
        return None


_opener = urllib.request.build_opener(_NoRedirect)
# Without encryption a proxy would read the key, and it may be anywhere.
_direct = urllib.request.build_opener(_NoRedirect, urllib.request.ProxyHandler({}))


def _at_home(host: str) -> bool:
    """Only an address in numbers, written the one usual way. A name can lead anywhere, and tomorrow
    somewhere else; `ipaddress` refuses 0300.168.1.5, 192.168.261 and the like."""
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return any(address in network for network in HOME_NETWORKS)


def check_address(url: str) -> str:
    """The address in one spelling. Raises for anything the key must not travel to: https goes to
    anywhere, plain http only to this computer or one of the home network (`on_open_network`)."""
    url = url.strip().rstrip("/")
    try:
        parts = urllib.parse.urlsplit(url)
        host, _ = parts.hostname, parts.port
    except ValueError:
        host = None
    # `urlopen` decodes a % in the host, and programs disagree about a backslash.
    if (not host or parts.scheme not in ("http", "https") or "@" in parts.netloc or "%" in parts.netloc
            or not url.isascii() or re.search(r"[\s\\?#\x00-\x1f\x7f]", url)):
        raise HubError("This is not the address of a hub", code="address")
    if parts.scheme == "http" and host not in LOOPBACK and not _at_home(host):
        raise HubError("The hub's address must start with https://", code="https")
    return f"{parts.scheme}://{parts.netloc.lower()}{parts.path}"


def on_open_network(url: str) -> bool:
    """Whether everybody on the home network can read what goes to this checked address."""
    parts = urllib.parse.urlsplit(url)
    return parts.scheme == "http" and parts.hostname not in LOOPBACK


def allow_open_network(url: str) -> None:
    """The user has read what it means and said yes. Asked once for each address."""
    url = check_address(url)
    cfg = _read_config()
    if on_open_network(url) and url not in (allowed := cfg.setdefault("hub_open_networks", [])):
        allowed.append(url)
        _write_config(cfg)


def open_request(url: str, key: str, path: str, *, method: str = "GET", body: bytes | IO[bytes] | None = None,
                 headers: dict | None = None, timeout: float = 30):
    """The open answer. The caller closes it."""
    if not key.isascii():
        raise HubError("This is not a key: a key has no such letters", code="key")
    url = check_address(url)
    if on_open_network(url) and url not in (_read_config().get("hub_open_networks") or []):
        raise OpenNetwork(url)
    request = urllib.request.Request(url + path, data=body, method=method, headers={
        "Authorization": f"Bearer {key}", **(headers or {})})
    try:
        return (_opener if url.startswith("https:") else _direct).open(request, timeout=timeout)
    except urllib.error.HTTPError as error:
        with error:
            try:
                detail = str(_json(error.read(MAX_ANSWER))["detail"])[:500]
            except (ValueError, KeyError, TypeError, OSError, RecursionError, http.client.HTTPException):
                detail = error.reason
        code = {401: "refused", 429: "wait"}.get(error.code) or {
            ONLY_AN_ADMINISTRATOR: "no_tree", SEVERAL_BRANCHES: "several_branches"}.get(detail)
        raise HubError(f"The hub refused: {detail}", error.code, code) from error
    except (OSError, ValueError, http.client.HTTPException) as error:
        raise HubError(f"The hub could not be reached: {error}", code="unreachable") from error


def _json(raw: bytes) -> Any:
    """ValueError or RecursionError for what could not be passed on as JSON again: half a character,
    a number that is none, a list without an end."""
    said = json.loads(raw)
    json.dumps(said, ensure_ascii=False, allow_nan=False).encode()
    return said


def read_answer(answer) -> Any:
    """What the hub says, None for nothing."""
    try:
        raw = answer.read(MAX_ANSWER + 1)
        if len(raw) > MAX_ANSWER:
            raise _unexpected()
        return _json(raw) if raw else None
    except (OSError, ValueError, RecursionError, http.client.HTTPException) as error:
        raise HubError(f"The hub's answer could not be read: {error}") from error


def _unexpected() -> HubError:
    return HubError("The hub's answer is not as expected")


def _checked(info) -> dict:
    """What a hub says of a branch. The id names a folder here, so nothing is taken unchecked."""
    if not (isinstance(info, dict) and isinstance(info.get("id"), str) and re.fullmatch(r"[A-Za-z0-9-]{1,64}", info["id"])
            and isinstance(info.get("title"), str) and type(info.get("bytes", 0)) is int and info.get("bytes", 0) >= 0):
        raise _unexpected()
    return info


def an_object(said: Any) -> dict:
    if not isinstance(said, dict):
        raise _unexpected()
    return said


def is_personal(key: str) -> bool:
    """A key somebody made for themselves on the hub: what is sent goes into their draft there."""
    return key.startswith(APP_KEY)


def api_of(key: str) -> str:
    return "/api/app" if is_personal(key) else "/api/publisher"


class Hub:
    """The publisher's side of one branch, or with the key of one person the way into their draft."""

    def __init__(self, url: str, key: str):
        self.url, self.key = url, key
        self.api = api_of(key)

    def call(self, path: str, body=None, method: str | None = None):
        data = None if body is None else json.dumps(body).encode()
        with open_request(self.url, self.key, f"{self.api}{path}", body=data,
                          method=method or ("GET" if body is None else "POST"),
                          headers={"Content-Type": "application/json"} if data else None) as answer:
            return read_answer(answer)

    def branch(self) -> dict:
        return _checked(self.call("/branch"))

    def submissions(self, query: str) -> dict:
        page = an_object(self.call(f"/submissions?{query}"))
        if not (isinstance(page.get("items"), list) and type(page.get("total")) is int):
            raise _unexpected()
        return page

    def links(self, kind: str) -> list[dict]:
        """`kind`: members or events."""
        listed = self.call(f"/{kind}")
        if not (isinstance(listed, list) and all(isinstance(link, dict) for link in listed)):
            raise _unexpected()
        return listed

    def make_link(self, kind: str, about: dict) -> dict:
        """`link` is the whole address, which an older hub leaves to the app."""
        made = an_object(self.call(f"/{kind}", about))
        link = made.get("link") or made.get("path")
        if not isinstance(link, str):
            raise _unexpected()
        return {**made, "link": link if made.get("link") else self.url + link}

    def file(self, submission_id: str):
        return open_request(self.url, self.key, f"/api/publisher/submissions/{submission_id}/file", timeout=120)


# ── settings ──────────────────────────────────────────────────────────────────

# Nothing but these two knows that a project has one hub, and where that is written down.

def connection_of(project_id: str) -> dict:
    """{url, key, title} of the hub this project is connected to, as far as they are there."""
    return (_read_config().get("hub") or {}).get(project_id) or {}


def _keep_connection(project_id: str, connection: dict) -> None:
    cfg = _read_config()
    cfg.setdefault("hub", {})[project_id] = {k: v for k, v in connection.items() if v}
    _write_config(cfg)


def public_settings(project_id: str) -> dict:
    """What may be shown: never the key itself."""
    stored = connection_of(project_id)
    url, key = stored.get("url") or "", stored.get("key") or ""
    return {"url": url, "title": stored.get("title") or "", "has_key": bool(key), "key_masked": mask_key(key) if key else "",
            "configured": bool(key and url), "personal": is_personal(key), "open_network": on_open_network(url)}


def read_connection(code: str) -> tuple[str, str]:
    """(address, key) of the code the hub's page shows. What people copy instead is told apart."""
    code = code.strip()
    try:
        url, key = read_connection_code(code)
    except ValueError as error:
        what = ("code_broken" if code.startswith(CODE) else "code_link" if _LINK.fullmatch(code)
                else "code_address" if re.match(r"https?://", code, re.I)
                else "code_key" if code.startswith(APP_KEY) else "code")
        raise HubError("This is not a whole connection code", code=what) from error
    return check_address(url), key


def set_up(project_id: str, url: str, key: str) -> dict:
    """Connect the project once the hub has answered. If it does not, what was set before stays."""
    url, key = check_address(url), key.strip()
    if not key:
        raise HubError("The key is missing", code="key")
    try:
        title = Hub(url, key).branch()["title"][:200]
    except HubError as error:
        if error.code is None:
            # A hub of before has other words for its refusal. Without one, something else answers here.
            error.code = "no_tree" if error.status == 409 else "other"
        raise
    _keep_connection(project_id, {"url": url, "key": key, "title": title})
    return public_settings(project_id)


def save_settings(project_id: str, *, url: str | None = None, key: str | None = None) -> dict:
    """Omitted fields keep their value and "" clears them. A key belongs to its address:
    after a change of address it has to be entered again, not sent to the new one."""
    stored = dict(connection_of(project_id))
    if url is not None:
        url = check_address(url) if url.strip() else ""
        if url != stored.get("url"):
            stored = {}
        stored["url"] = url
    if key is not None:
        stored["key"] = key.strip()
    _keep_connection(project_id, stored)
    return public_settings(project_id)


def forget(project_id: str) -> None:
    cfg = _read_config()
    held = [(cfg.get(part) or {}).pop(project_id, None) for part in ("hub", "hub_branches")]
    if any(h is not None for h in held):
        _write_config(cfg)


# ── branches of others ────────────────────────────────────────────────────────

_LINK = re.compile(r"(https?://.+)/i/([A-Za-z0-9_-]{20,100})/?")


class Branch:
    """Somebody else's branch, opened with the link they gave."""

    def __init__(self, url: str, token: str):
        self.url, self.token = url, token

    def open(self, what: str, timeout: float = 30):
        # Of its own tree the hub makes the package first and answers then.
        return open_request(self.url, self.token, f"/api/download/{what}",
                            timeout=max(timeout, 900) if what == "package" else timeout)

    def info(self) -> dict:
        try:
            with self.open("branch") as answer:
                info = read_answer(answer)
        except HubError as error:
            if error.status == 401:
                raise HubError("The link of the branch is not valid, or it was revoked", 401, "branch_refused") from error
            if error.status == 404:
                raise HubError("Nothing is published in this branch yet", 404, "branch_empty") from error
            raise
        if "bytes" not in _checked(info):
            raise _unexpected()
        return info


class Live:
    """The tree everybody on the hub sees, opened with the key somebody made for their own app."""

    def __init__(self, hub: Hub):
        if not is_personal(hub.key):
            raise HubError("This needs a key of your own, made on the hub's page")
        self.hub = hub

    def open(self, what: str, timeout: float = 30):
        # The hub makes the package first and answers then.
        return open_request(self.hub.url, self.hub.key, f"{self.hub.api}/{what}", timeout=max(timeout, 900))

    def info(self) -> dict:
        return self.hub.branch()


def read_link(link: str) -> Branch:
    """What opens somebody's branch is a member link that may download."""
    parts = _LINK.fullmatch(link.strip())
    if not parts:
        raise HubError("This is not the link of a branch. It looks like https://…/i/…", code="branch_link")
    return Branch(check_address(parts[1]), parts[2])


def branches(project_id: str) -> dict[str, dict]:
    """{branch id: {url, token, title}}. The token stays in the backend."""
    return (_read_config().get("hub_branches") or {}).get(project_id) or {}


def save_branch(project_id: str, branch_id: str, entry: dict | None) -> None:
    cfg = _read_config()
    kept = cfg.setdefault("hub_branches", {}).setdefault(project_id, {})
    if entry is None:
        kept.pop(branch_id, None)
    else:
        kept[branch_id] = entry
    _write_config(cfg)


def branch(project_id: str, branch_id: str) -> Branch:
    stored = branches(project_id).get(branch_id)
    if not stored:
        raise HubError("This branch is not connected")
    return Branch(stored["url"], stored["token"])


def connect(project_id: str) -> Hub:
    stored = connection_of(project_id)
    if not stored.get("url") or not stored.get("key"):
        raise HubError("No hub is set up for this project")
    return Hub(stored["url"], stored["key"])
