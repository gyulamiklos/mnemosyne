"""The app answers its own page and nobody else's.

It listens on this computer alone and asks nobody who they are, but any page the browser has open
can send requests to this computer too. Two things tell them apart, before anything else runs:

- The `Host` is a name of this computer. Whoever owns another name can point it here, and their
  page would then count as the app's own.
- The browser says which page asks, in `Origin` or `Sec-Fetch-Site`. Every page of this computer
  counts as the app's: in development it comes from another port. A request that says neither is
  no page of a browser, like the launcher.

A document can come from anybody as well. What a browser would run as a page is shown under
`INERT`: no script, no form, nothing loaded, and not under the app's address.

No other site shows any of it in a frame; the app frames its own documents.
"""

import re

from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse

HERE = r"(localhost|127\.0\.0\.1|\[::1\])(:\d+)?"
INERT = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'"
FRAMES = "frame-ancestors 'self'"
# Everything else is INERT, also a type nobody knows: a browser may take it for a page.
NO_PAGE = re.compile(r"(audio|video)/[\w.+-]+|image/(jpeg|png|gif|webp|bmp|tiff|heic|heif|avif)|text/(plain|event-stream)"
                     r"|application/(json|pdf|zip|octet-stream)")
# All that may follow it. A browser also reads what stands behind a comma, and takes the last type.
MORE = re.compile(r"( *; *(charset|codecs)=[\w.-]+)*")


def may_act(content_type: str) -> bool:
    kind = NO_PAGE.match(content_type.lower())
    return not (kind and MORE.fullmatch(content_type.lower(), kind.end()))


class OwnPage:
    """Plain ASGI, so that streamed answers (chat, exports) pass through untouched."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def answer(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                policy = headers.get("content-security-policy")
                headers["Content-Security-Policy"] = f"{policy}; {FRAMES}" if policy else FRAMES
            await send(message)

        if not self._ours(scope):
            return await JSONResponse({"detail": "Request from another site"}, 403)(scope, receive, answer)
        await self.app(scope, receive, answer)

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
