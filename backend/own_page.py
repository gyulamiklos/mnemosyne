"""The app answers its own page and nobody else's.

It listens on this computer alone and asks nobody who they are, but any page the browser has open
can send requests to this computer too. Two things tell them apart, before anything else runs:

- The `Host` is a name of this computer. Whoever owns another name can point it here, and their
  page would then count as the app's own.
- The browser says which page asks, in `Origin` or `Sec-Fetch-Site`. Every page of this computer
  counts as the app's: in development it comes from another port. A request that says neither is
  no page of a browser, like the launcher.
"""

import re

from starlette.datastructures import Headers
from starlette.responses import JSONResponse

HERE = r"(localhost|127\.0\.0\.1|\[::1\])(:\d+)?"


class OwnPage:
    """Plain ASGI, so that streamed answers (chat, exports) pass through untouched."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and not self._ours(scope):
            return await JSONResponse({"detail": "Request from another site"}, 403)(scope, receive, send)
        await self.app(scope, receive, send)

    @staticmethod
    def _ours(scope) -> bool:
        headers = Headers(scope=scope)
        if not re.fullmatch(HERE, headers.get("host", ""), re.I):
            return False
        origin = headers.get("origin")
        if origin is not None:
            return bool(re.fullmatch(f"http://{HERE}", origin, re.I))
        # A link on another site may open the app, but nothing of `/api`.
        return headers.get("sec-fetch-site") != "cross-site" or not scope["path"].startswith("/api/")
