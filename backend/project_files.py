"""Keeps the files of one project apart from another's in the browser.

Ids start from 1 in every project, so `/api/documents/1/file` is another file after a switch, and
a browser that is told nothing about caching goes on showing the one it has. Two rules, for every
endpoint at once:

- An address may name its project (`?project=<id>`, which the frontend always adds). It is
  answered only while that project is open, so it never stands for a file of another one.
- What `/api` sends may be kept but has to be asked about again (`no-cache`): within a project an
  id can come back after a delete. A file that did not change is answered with 304.

A file that could act as a page is sent as one that cannot, see `own_page.py`.
"""

from urllib.parse import parse_qs

from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse

from .own_page import INERT, may_act


class ProjectFiles:
    """Plain ASGI, so that streamed answers (chat, exports) pass through untouched."""

    def __init__(self, app, active_id):
        self.app = app
        self.active_id = active_id

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith("/api/"):
            return await self.app(scope, receive, send)

        named = parse_qs(scope["query_string"].decode("latin-1")).get("project", [None])[-1]

        def other_project():
            return named is not None and named != self.active_id()

        if other_project():
            refusal = JSONResponse({"detail": "This project is not open"}, 404, {"Cache-Control": "no-store"})
            return await refusal(scope, receive, send)

        known = Headers(scope=scope).get("if-none-match")
        unchanged = False

        async def answer(message):
            nonlocal unchanged
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if may_act(headers.get("content-type", "application/json")):
                    headers["Content-Security-Policy"] = INERT
                if other_project():   # switched while this was being made
                    headers["Cache-Control"] = "no-store"
                else:
                    headers.setdefault("Cache-Control", "no-cache")
                    if known and message["status"] == 200 and headers.get("etag") == known:
                        unchanged = True
                        for name in ("content-length", "content-type", "content-disposition"):
                            del headers[name]
                        await send({**message, "status": 304})
                        await send({"type": "http.response.body"})
                        return
            if not unchanged:
                await send(message)

        await self.app(scope, receive, answer)
