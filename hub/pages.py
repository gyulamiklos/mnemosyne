"""Plain server-rendered pages. The real page for relatives is a separate frontend
(frontend/src/hub); these only open a link and say when one does not work. Both languages are in
them, and static/lang.js leaves the reader's; without a script both are seen."""

from html import escape

from fastapi.responses import HTMLResponse


def page(title: str, body: str, status: int = 200, headers: dict[str, str] | None = None) -> HTMLResponse:
    return HTMLResponse(f"""<!doctype html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)}</title>
<link rel="icon" href="/app/icon-192.png" type="image/png">
<link rel="stylesheet" href="/static/hub.css">
<script src="/static/lang.js"></script>
</head>
<body><main>
<p class="brand" aria-hidden="true"><span></span>Mnemosyne Hub</p>
{body}
</main></body>
</html>
""", status, headers)


def both(tag: str, hungarian: str, english: str) -> str:
    return f'<{tag} lang="hu">{escape(hungarian)}</{tag}>\n<{tag} lang="en" class="en">{escape(english)}</{tag}>'


def open_link_page() -> HTMLResponse:
    # Says nothing about the branch or the member: chat apps store what a link preview shows.
    return page("Családi album", both("h1", "Családi album", "Family album") + """
<form method="post" id="open"><button type="submit"><span lang="hu">Belépés</span> <span lang="en">Open</span></button></form>
<script src="/static/open.js"></script>""")


def bad_link_page() -> HTMLResponse:
    return page("Családi album", both(
        "p", "Ez a link nem érvényes, vagy már lejárt. Kérj újat attól, aki küldte.",
        "This link is not valid or has expired. Ask the person who sent it for a new one."), 404)


def wait_page(seconds: int) -> HTMLResponse:
    return page("Családi album", both(
        "p", "Túl sok hibás próbálkozás. Próbáld újra néhány perc múlva.",
        "Too many failed attempts. Try again in a few minutes."), 429, {"Retry-After": str(seconds)})


def need_link_page() -> HTMLResponse:
    return page("Családi album", both(
        "p", "Nyisd meg a linket, amelyet a meghívódban kaptál.",
        "Open the link from your invitation."), 401)


def not_built_page() -> HTMLResponse:
    return page("Családi album", both(
        "p", "Az album most nem elérhető. Próbáld újra később.",
        "The album is not available right now. Try again later."), 503)
