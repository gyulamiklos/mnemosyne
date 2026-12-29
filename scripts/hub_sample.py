#!/usr/bin/env python3
"""A real hub with the invented family, one person for each role, a history and something waiting.

    MNEMOSYNE_APP_DIR=<scratch> scripts/hub_sample.py <empty folder> [--people 400] [--photos 2000]

Prints one line of JSON (address, names, links) when it is ready and runs until it is stopped.
It is only for trying things out: no HTTPS, on a free port of this computer, and the passwords are
written below. `scripts/browser/hub.mjs`, `scripts/browser/hub_phone.mjs` and `scripts/browser/hub_photos.mjs` start it.
"""

import argparse
import http.cookiejar
import io
import json
import os
import random
import re
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request
import uuid
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]

ADMIN, EDITOR, VIEWER = "Példaházy Eszter", "Mintavölgyi Péter", "Dorka"
PASSWORD = "mesefalvi-ház"


class Browser:
    """Somebody with a session of their own."""

    def __init__(self, address: str):
        self.address = address
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def __call__(self, path, body=None, method=None, about=None, tree=False):
        if tree:        # a change names the tree its numbers come from
            path += f"?project={self('/api/member/tree')['id']}"
        headers = {"Origin": self.address}
        if about is not None:
            headers["X-Contribution"] = quote(json.dumps(about))
        if body is not None and not isinstance(body, bytes):
            body, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
        request = urllib.request.Request(self.address + path, body, headers, method=method or ("POST" if body is not None else "GET"))
        with self.opener.open(request, timeout=60) as answer:
            kind, said = answer.headers["Content-Type"] or "", answer.read()
        return json.loads(said) if said and kind.startswith("application/json") else said


def picture(text: str) -> bytes:
    from PIL import Image, ImageDraw
    image = Image.new("RGB", (1200, 800), (164, 148, 120))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 520, 1200, 800), fill=(96, 110, 78))
    draw.polygon([(330, 420), (600, 230), (870, 420)], fill=(120, 70, 52))
    draw.rectangle((390, 420, 810, 640), fill=(222, 212, 190))
    draw.text((40, 740), text, fill=(240, 236, 224))
    out = io.BytesIO()
    image.save(out, "JPEG", quality=88)
    return out.getvalue()


def run(data: Path, *args, said="") -> str:
    done = subprocess.run([sys.executable, "-m", "hub.admin", *args], cwd=ROOT, input=said, text=True, capture_output=True,
                          env={**os.environ, "HUB_DATA_DIR": str(data)})
    if done.returncode:
        raise SystemExit(done.stderr)
    return done.stdout


def wait_for(url: str, server: subprocess.Popen, seconds: float = 120) -> bool:
    """Until the server answers. The first start after an installation is slow, and one that is still
    busy takes the connection and says nothing for a while: that timeout is an OSError as a refused
    connection is, but neither a URLError nor a ConnectionError."""
    until = time.monotonic() + seconds
    while server.poll() is None and time.monotonic() < until:
        try:
            urllib.request.urlopen(url, timeout=2).close()
            return True
        except OSError:
            time.sleep(0.1)
    return False


def start(data: Path) -> tuple[subprocess.Popen, str]:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "HUB_DATA_DIR": str(data), "HUB_PORT": str(port), "HUB_DEV_INSECURE": "1"}
    with open(data.with_name(data.name + ".log"), "ab") as log:
        hub = subprocess.Popen([sys.executable, "-m", "hub"], cwd=ROOT, env=env, stdout=log, stderr=log)
    address = f"http://127.0.0.1:{port}"
    if wait_for(address + "/healthz", hub):
        return hub, address
    hub.kill()
    raise SystemExit("the hub does not start")


# Nobody in the sample is called so: hub_sample finds its own people by their first names.
MORE_NAMES = {"M": "Ágoston Barnabás Csongor Dezső Elemér Flórián Gellért Hunor Ignác Jenő Kelemen Lázár Mihály Nándor Olivér Pongrác Rudolf Soma Tivadar Uzor Viktor Zsombor".split(),
              "F": "Amália Berta Csilla Dalma Emese Franciska Gizella Hedvig Izabella Johanna Kinga Lívia Matild Nóra Olga Paula Regina Sarolta Tímea Ursula Viola Zita".split()}


def enlarge(project: Path, folder: Path, total: int) -> Path:
    """A copy of the project with `total` people: more marriages and children, wherever there is room
    for them. Their faces are those of the others, so nothing has to be drawn."""
    # The photos are named by their full path and stay where they are. The database is copied by SQLite
    # itself, because another hub that starts now may just be folding its -wal file in.
    made = Path(shutil.copytree(project, folder / "larger", ignore=shutil.ignore_patterns("images", "photo_organizer.db*")))
    with closing(sqlite3.connect(project / "photo_organizer.db")) as kept, closing(sqlite3.connect(made / "photo_organizer.db")) as db:
        kept.backup(db)
    dice = random.Random(1)
    with closing(sqlite3.connect(made / "photo_organizer.db")) as db, db:
        faces = {sex: db.execute("SELECT f.image_id, f.bbox_json, f.embedding, f.det_score FROM faces f JOIN clusters c ON c.id = f.cluster_id"
                                 " JOIN persons p ON p.id = c.person_id WHERE p.sex = ? ORDER BY f.id", (sex,)).fetchall() for sex in MORE_NAMES}
        count = db.execute("SELECT count(*) FROM persons").fetchone()[0]
        used = {row[0] for row in db.execute("SELECT first_name FROM persons")}
        names = {sex: [n for n in some if n not in used] for sex, some in MORE_NAMES.items()}

        def add(table: str, **values) -> int:
            return db.execute(f"INSERT INTO {table} ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})", tuple(values.values())).lastrowid

        def stable() -> str:
            return str(uuid.UUID(int=dice.getrandbits(128), version=4))

        def person(sex: str, last_name: str, year: int) -> int:
            nonlocal count
            count += 1
            first = dice.choice(names[sex])
            number = add("persons", stable_id=stable(), name=f"{last_name} {first}", last_name=last_name, first_name=first, sex=sex, birth_year=year, birth_date=str(year),
                         birth_place="Mesefalva", death_year=year + 71 if year < 1945 else None, death_date=str(year + 71) if year < 1945 else None, is_private=0, is_placeholder=0)
            cluster = add("clusters", label=number, person_id=number, is_private=0)
            image, box, embedding, score = dice.choice(faces[sex])
            add("faces", image_id=image, bbox_json=box, embedding=embedding, det_score=score, cluster_id=cluster, manually_assigned=1, dismissed=0)
            return number

        def relation(kind: str, a: int, b: int, **more) -> None:
            add("relations", stable_id=stable(), type=kind, person_a_id=a, person_b_id=b, is_private=0, **more)

        while count < total:
            single = db.execute("SELECT id, sex, last_name, birth_year FROM persons p WHERE birth_year < 1998 AND sex IN ('M', 'F') AND NOT EXISTS"
                                " (SELECT 1 FROM relations r WHERE r.type = 'spouse' AND p.id IN (r.person_a_id, r.person_b_id)) AND EXISTS"
                                " (SELECT 1 FROM relations r WHERE r.type = 'parent' AND r.person_b_id = p.id) ORDER BY id").fetchall()
            if single:
                one, sex, name, year = dice.choice(single)
                other = person("F" if sex == "M" else "M", dice.choice(("Tündérvári", "Meseváry", "Regőczi", "Hókuszi")), year + dice.randint(-4, 4))
                relation("spouse", one, other, marriage_year=year + 25)
                father = one if sex == "M" else other
            else:       # everybody is married: some couple gets more children
                father, other, year = dice.choice(db.execute(
                    "SELECT a.id, b.id, a.birth_year FROM relations r JOIN persons a ON a.id = r.person_a_id JOIN persons b ON b.id = r.person_b_id"
                    " WHERE r.type = 'spouse' AND a.sex = 'M' AND b.sex = 'F' AND a.birth_year < 1995 ORDER BY r.id").fetchall())
                one = other
            family = db.execute("SELECT last_name FROM persons WHERE id = ?", (father,)).fetchone()[0]
            for i in range(min(dice.randint(2, 4), total - count)):
                child = person(dice.choice("MF"), family, year + 26 + 3 * i)
                for parent in {one, other, father}:
                    relation("parent", parent, child)
    return made


def more_photos(data: Path, address: str, total: int) -> None:
    """The tree of everybody with `total` photos: the same files again, as photos of their own from
    many years and a few without a date. The browser takes each for another one."""
    from hub import live
    admin, dice = Browser(address), random.Random(2)
    admin("/api/session", {"name": ADMIN, "password": PASSWORD})
    tree = live.tree_folder(data, admin("/api/member/tree")["id"]) / live.DB_NAME
    with closing(sqlite3.connect(tree, timeout=30)) as db, db:
        db.row_factory = sqlite3.Row
        rows = [dict(row) for row in db.execute("SELECT * FROM images ORDER BY id")]
        for n in range(total - len(rows)):
            row, stable = {**rows[n % len(rows)]}, str(uuid.UUID(int=dice.getrandbits(128), version=4))
            del row["id"]
            row.update(stable_id=stable, path=f"{stable}/{row['path'].partition('/')[2]}",
                       exif_date=None if n % 40 == 0 else f"{int(2024 - 110 * dice.random() ** 2)}-{dice.randint(1, 12):02}-{dice.randint(1, 28):02} 12:00:00.000000")
            db.execute(f"INSERT INTO images ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})", tuple(row.values()))


def odd_files(folder: Path, data: Path, address: str) -> None:
    """Two documents that a browser would run as a page: such a thing only comes with a whole tree, the hub takes none."""
    from hub import live
    admin = Browser(address)
    admin("/api/session", {"name": ADMIN, "password": PASSWORD})
    tree = live.tree_folder(data, admin("/api/member/tree")["id"]) / live.DB_NAME
    with closing(sqlite3.connect(tree, timeout=30)) as db, db:
        for name, mime, text in (("honlap.html", "text/html", "<h1>Régi honlap</h1><script>top.ranHere = 1</script>"),
                                 ("címer.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" onload="top.ranHere = 1"><rect width="9" height="9"/></svg>')):
            file = folder / f"odd{Path(name).suffix}"
            file.write_text(text, encoding="utf-8")
            db.execute("INSERT INTO documents (stable_id, stored_name, filename, mime_type, title, doc_type, is_private, is_text) VALUES (?, ?, ?, ?, ?, 'other', 0, 0)",
                       (str(uuid.uuid4()), live.store(file, live.files_folder(data)), name, mime, Path(name).stem))


HOSTILE = """<img src=x onerror="top.ranHere=1"><svg onload="top.ranHere=1"></svg><script>top.ranHere=1</script>""" \
    """ [link](javascript:top.ranHere=1) <a href="javascript:top.ranHere=1">a</a> \"'>{{7*7}}""" \
    """ ![p](https://elsewhere.example/p.png) <button style="top:0" class="foreign">b</button>"""
# What the program itself writes and reads: a name of a file or a kind of thing, and not a text somebody has typed.
NOT_TYPED = {"stable_id", "stored_name", "path", "mime_type", "key", "type", "sex", "doc_type", "event_type", "source_type", "fact",
             "bbox_json", "content_hash", "hidden_auto_events", "scan_status", "url", "role"}


def hostile(data: Path, address: str, viewer: str, guest: str) -> None:
    """A script in every text somebody can type: added to those in the tree, and alone where there is none
    yet; in what viewers and guests send; in the names of members and gatherings, and in a proposal."""
    from sqlalchemy import String
    from backend.database import Base
    from hub import live, package_format
    admin, editor, relative, stranger = (Browser(address) for _ in range(4))
    for browser, name in ((admin, ADMIN), (editor, EDITOR)):
        browser("/api/session", {"name": name, "password": PASSWORD})
    editor("/api/draft", method="DELETE")
    tree = live.tree_folder(data, admin("/api/member/tree")["id"]) / live.DB_NAME
    with closing(sqlite3.connect(tree, timeout=30)) as db, db:
        for table in package_format.TABLES:
            for column in Base.metadata.tables[table].columns:
                if isinstance(column.type, String) and column.name not in NOT_TYPED and not column.name.endswith("_date") and column.name != "date":
                    # Of somebody who is held back nothing may be said, and the hub takes no change while something is.
                    hidden = "(SELECT id FROM persons WHERE is_placeholder)"
                    guard = {"persons": " WHERE NOT is_placeholder",
                             "relations": f" WHERE person_a_id NOT IN {hidden} AND person_b_id NOT IN {hidden}"}.get(table, "")
                    db.execute(f"UPDATE {table} SET {column.name} = COALESCE({column.name}, '') || ' ' || ?{guard}", (HOSTILE,))
    person = next(p["id"] for p in admin("/api/persons") if (p["first_name"] or "").startswith("Eszter"))
    relative(viewer, b"")
    shown = relative("/api/member/tree")["id"]
    for n, said in enumerate(({"kind": "story", "text": HOSTILE}, {"kind": "correction", "field": "occupation", "value": HOSTILE, "seen": HOSTILE, "reason": HOSTILE},
                              {"kind": "relative", "relation": "child", "first_name": HOSTILE[:290], "note": HOSTILE})):
        relative(f"/api/contributions?project={shown}", {"client_id": f"hostile-{n:010}", "person": person, **said})
    relative("/api/contributions/photo", picture("v"), about={"filename": HOSTILE[:290], "note": HOSTILE})
    stranger(guest, b"")
    stranger("/api/event/photos", picture("g"), about={"filename": "g.jpg", "author": HOSTILE[:100], "note": HOSTILE})
    until = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()
    admin("/api/admin/gatherings", {"name": HOSTILE[:190], "expires_at": until}, tree=True)
    admin("/api/admin/invitations", {"name": HOSTILE[:190], "role": "viewer"})
    editor(f"/api/persons/{person}", {"occupation": HOSTILE, "nickname": HOSTILE}, "PATCH", tree=True)
    editor(f"/api/persons/{person}/notes", {"title": HOSTILE, "content": HOSTILE}, tree=True)
    editor("/api/draft/submit", {"message": HOSTILE})


def is_current(database: Path) -> bool:
    """Whether a kept project has every column of today. One the app has not opened since has not."""
    from backend.database import Base
    if not database.is_file():
        return False
    with closing(sqlite3.connect(database)) as conn:
        return all({c.name for c in t.columns} <= {r[1] for r in conn.execute(f"PRAGMA table_info({t.name})")}
                   for t in Base.metadata.sorted_tables)


def fill(folder: Path, data: Path, address: str, total: int | None = None) -> dict:
    import sample_archive
    from backend import hub_package
    made = run(data, "create", sample_archive.TITLE)
    branch, key = (re.search(rf"^{what}: +(\S+)$", made, re.M)[1] for what in ("Branch", "Publisher key"))
    run(data, "administrator", ADMIN, said=PASSWORD + "\n")
    # Drawing the pictures takes a minute, so the ones scripts/try-looks.sh keeps are used if there are any of today's.
    kept = Path(os.environ.get("MNEMOSYNE_TRY_DIR") or Path.home() / ".cache" / "mnemosyne-try") / "sample" / "projects" / sample_archive.PROJECT_ID
    project = kept if is_current(kept / "photo_organizer.db") else sample_archive.build(folder / "app")
    if total:
        project = enlarge(project, folder, total)
    package = folder / "package.zip"
    hub_package.build(project / "photo_organizer.db", package, branch, sample_archive.TITLE, folder / "cache")
    # As the desktop app does it: the tree opens on whoever is pinned in the project.
    pinned = json.loads((project / "project.json").read_text(encoding="utf-8"))["default_proband_id"]
    with closing(sqlite3.connect(project / "photo_organizer.db")) as db:
        start = db.execute("SELECT stable_id FROM persons WHERE id = ?", (pinned,)).fetchone()[0]
    hub_package.send(package, address, key, to=f"live?start={start}")

    admin, editor, viewer = Browser(address), Browser(address), Browser(address)
    admin("/api/session", {"name": ADMIN, "password": PASSWORD})
    people = {f"{p['last_name']} {p['first_name']}": p["id"] for p in admin("/api/persons") if p["first_name"]}

    def called(first: str) -> int:
        return next(n for name, n in people.items() if name.endswith(" " + first))
    members = {a["name"]: a["id"] for a in admin("/api/admin/members")["accounts"]}
    admin(f"/api/admin/members/{members[ADMIN]}/person", {"person_id": called("Eszter")}, "PUT")

    def invite(name: str, role: str, person: int | None = None) -> str:
        return admin("/api/admin/invitations", {"name": name, "role": role, "person_id": person})["path"]
    token = invite(EDITOR, "editor", called("Péter")).partition("#")[2]
    editor("/api/invitations/accept", {"token": token, "name": EDITOR, "password": PASSWORD})
    # This one is reviewed, so that there is something to decide; whoever is new publishes by themselves.
    admin(f"/api/admin/members/{next(a['id'] for a in admin('/api/admin/members')['accounts'] if a['name'] == EDITOR)}/publishes", {"publishes": False}, "PUT")
    link = invite(VIEWER, "viewer", called("Dorka"))
    viewer(link, b"")

    # What has been proposed and accepted, so that there is news.
    piroska, gabor, vendel = called("Piroska"), called("Gábor"), called("Vendel")
    photos = [editor("/api/uploads/photo", picture(f"{n}."), about={"filename": f"{n}.jpg"}, tree=True)["id"] for n in range(1, 4)]
    event = editor("/api/events", {"title": "A régi ház felújítása", "date": "2024-08-17", "place": "Mesefalva", "person_id": gabor}, tree=True)["id"]
    for photo in photos:
        editor(f"/api/events/{event}/images", {"image_id": photo}, tree=True)
    decide(admin, editor)
    editor(f"/api/persons/{piroska}/notes", {"title": "A postás bicikli", "content": "Harminc évig azzal hordta a leveleket."}, tree=True)
    editor(f"/api/persons/{vendel}", {"occupation": "főerdész"}, "PATCH", tree=True)
    decide(admin, editor)

    # What waits: a correction and a photo for the administrator, a returned draft for the editor.
    viewer("/api/contributions/photo", picture("Dorka"), about={"filename": "dorka.jpg", "note": "A nagyszülők háza"})
    editor(f"/api/persons/{gabor}", {"nickname": "Gabi"}, "PATCH", tree=True)
    editor(f"/api/persons/{gabor}", {"nationality": "magyar"}, "PATCH", tree=True)
    return {"address": address, "password": PASSWORD, "admin": ADMIN, "editor": EDITOR, "viewer": VIEWER, "viewerLink": link,
            "eventLink": event_link(address, key)}


def decide(admin: Browser, editor: Browser) -> None:
    editor("/api/draft/submit", {})
    waiting = next(i for i in admin("/api/review")["items"] if i["what"] == "proposal")
    seen = admin(f"/api/review/{waiting['id']}")
    admin(f"/api/review/{waiting['id']}/decide", {"version": seen["version"], "rest": "accept"})


def event_link(address: str, key: str) -> str:
    until = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()
    request = urllib.request.Request(f"{address}/api/publisher/events", json.dumps({"name": "Családi találkozó", "expires_at": until}).encode(),
                                     {"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as answer:
        return json.loads(answer.read())["path"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--empty", action="store_true", help="only the administrator, and no tree yet")
    parser.add_argument("--people", type=int, metavar="N", help="the family enlarged to so many")
    parser.add_argument("--photos", type=int, metavar="N", help="so many photos in the tree")
    parser.add_argument("--hostile", action="store_true", help="a script in every text")
    parser.add_argument("--odd-files", action="store_true", help="also an HTML and an SVG document")
    args = parser.parse_args()
    if "MNEMOSYNE_APP_DIR" not in os.environ:
        parser.error("MNEMOSYNE_APP_DIR has to name a scratch folder, see CLAUDE.md")
    folder = args.folder.resolve()
    data = folder / "data"
    data.mkdir(parents=True)      # fails if there is one: a second hub must not run on it
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    hub, address = start(data)
    try:
        if args.empty:
            run(data, "administrator", ADMIN, said=PASSWORD + "\n")
            said = {"address": address, "password": PASSWORD, "admin": ADMIN}
        else:
            said = fill(folder, data, address, args.people)
            if args.photos:
                more_photos(data, address, args.photos)
            if args.odd_files:
                odd_files(folder, data, address)
            if args.hostile:
                hostile(data, address, said["viewerLink"], said["eventLink"])
        print(json.dumps(said, ensure_ascii=False), flush=True)
        hub.wait()
    finally:
        hub.terminate()
        hub.wait(10)


if __name__ == "__main__":
    main()
