# Family hub: publish a chosen part, collect contributions, pull branches back

Status: draft, waiting for the user's approval · 2026-12-23.

## Goal

The local app stays the workshop and holds the most complete tree. A small separate server, the **hub**, shows relatives the part the user chose to share, on a phone or a computer, with nothing to install. Relatives send photos, names, stories and corrections; the user accepts them in the local app. Someone who runs their own local app can publish a branch of their own and pull other branches into their tree.

First use: a family gathering. Nobody else runs a local project yet, so pulling back is built and tested with invented data.

## Principles

1. **The full tree never leaves the machine.** Only a filtered package is uploaded.
2. **The user sees exactly what goes up before it goes up.** The review is read from the package that will be sent, never from a second calculation.
3. **Filters fail closed.** If a privacy step fails, nothing is produced.
4. **Nothing is applied silently.** Contributions and pulled branches wait for a decision, and nothing is deleted because it is absent elsewhere.
5. **The hub is a separate program** (`hub/`). It never imports `backend`, and no `backend` endpoint is reachable from the internet.

## A. Choosing what is shared

Problems in the current export and share feature:

- **Confirmed leak:** a private photo with a non-private duplicate survives the export, file included. `images.duplicate_of` blocks the delete, and `except Exception: pass` in the privacy block of `build_export_db` hides the failure. Every block there has the same shape.
- `_delete_images` has the same foreign-key problem, so a narrowed export can fail for the same reason.
- A person cannot be private.
- The `persons` rule exists in `share_filter.py`, but the editor does not offer it, so people cannot be ticked one by one. There is no rule for a single photo.
- `_share_counts` ignores `is_private` and the content switches, so the preview can promise more than travels. It shows numbers, never the items.

Required:

- [ ] Privacy filtering handles every foreign key, and any error aborts the export. After filtering, a verification step queries the result for private rows of every kind and raises if one is left. Only a missing table or column in an older schema is tolerated, checked explicitly.
- [ ] `persons.is_private` (schema v22). Nothing about a private person appears in ZIP, GEDCOM, share archives, hub packages or, unless `allow_private` is on, the assistant and its primer. Their notes, citations, event links and own documents go. A document or event shared with other people stays, without them.
- [ ] **A private person who holds the tree together becomes a placeholder**, so the people connected through them stay connected. Everyone else private is removed with their relations.
  - *Who:* start from all private people in the selection and repeatedly drop those with fewer than two neighbours among the people who travel and the remaining placeholders. Relations that are private themselves do not count. So a chain of two private people between relatives survives, and a private leaf disappears.
  - *What travels:* the relation types and a placeholder mark (`persons.is_placeholder`, v22). No name, sex, date, place, photo, note, or marriage date, place or source. The id is `uuid5` of the original `stable_id`: the same at every export, and useless to anyone who does not already have the original.
  - *Shown as* "?" ("Private person" / "Privát személy") in the tree, lists and relationship paths, and in GEDCOM as an individual without a name. A placeholder cannot be opened, corrected or named by others.
  - *On import, merge or pull* it is recognised through the `uuid5` of local ids. It never overwrites or duplicates a person the receiver already has.
  - The review lists the placeholders. The user can leave one out completely with an exclusion, and is told when that splits the tree.
- [ ] A mention of an absent person (`@[Name](#pid-N)`) in any exported text loses the name: the label becomes `?` and the link is removed.
- [ ] Photos where a held-back person was the only reason to travel stay home. A group photo travels without their name. The review marks such photos so the user can hold them back.
- [ ] The editor can tick individual people (`persons` rule) and individual photos (new `images` record rule), in both the include and exclude lists.
- [ ] **Review:** the list of people, photos (thumbnails), documents, events and notes in the built package, each with "Keep at home", which adds it to the profile's exclusions. It warns where a held-back person's name still appears in free text, because free text cannot be filtered safely. On later publications it shows what was added and removed since the last one.

Settled with the user: invited relatives see living people in full, except what is private. So a hub publication defaults to `living_policy: include`. ZIP profiles keep `redact`.

## B. The package

A ZIP, format 1:

| Entry | Content |
|---|---|
| `package.json` | `format`, `branch_id`, `title`, `published_at`, `digest`, counts. No profile name, rules or sender project id |
| `project.db` | A **projection** of the filtered export: only tables and columns on an explicit allowlist, under their existing names, so `merge_import` can read it |
| `images/<stable_id>.jpg` | Longest edge 2560 px, orientation applied, no metadata |
| `thumbs/<stable_id>.jpg` | Longest edge 480 px |
| `documents/<stable_id>.<ext>` | Files of the documents that travel |

- The allowlist leaves out face embeddings, sub-cluster centroids, all paths (`path`, `source_path`, `last_known_path`, `rel_path`), camera metadata and all working-state tables. A column added later stays home until somebody adds it.
- Face boxes are scaled to the web image. **Faces of anyone held back, and faces in private clusters, are removed from the package**, not turned into unknown faces. Otherwise "Who is this?" would ask the family to name them. Only genuinely unnamed faces travel as unknown.
- A web image is not the original file. The original's hash travels as `original_hash`; `content_hash` is the hash of the packed file.
- `digest` covers the content without timestamps. Publishing requires the digest the user reviewed; if the project changed since, the review is shown again.

## C. The hub

`hub/`: FastAPI and SQLite, no ORM. Dependencies in `requirements-hub.txt`: `fastapi`, `uvicorn`, `python-multipart`, `Pillow`, `pillow-heif`. Data directory from `HUB_DATA_DIR`; it refuses to start without it.

**Who may do what**

| Credential | Can |
|---|---|
| Member link `/i/<token>` | See the branches they were invited to, contribute, and download a branch if the publisher allowed it |
| Event link `/e/<token>` | Upload photos only. Sees no tree, no names and no other uploads |
| Publisher key (Bearer) | Publish one branch, manage its links, collect its contributions |

- Tokens have 256 random bits; the database stores only their SHA-256. All can be revoked, with immediate effect on open sessions. Event links expire.
- `GET /i/<token>` shows a page with a button and the `POST` creates the session, so a chat app's link preview does nothing. Links work repeatedly, because people change phones.
- Session cookie: `HttpOnly`, `Secure` (off only through an explicit development setting), `SameSite=Lax`. State-changing requests check `Origin`.
- Every response: `noindex`, `Referrer-Policy: no-referrer`, a strict CSP, `nosniff`. Failed tokens are limited per address. Access logs never contain tokens.
- Images and documents are served only through an access check against the member's branches. An unknown and a forbidden id give the same 404.
- Read endpoints build responses from named fields, never from whole rows.
- A new package is validated completely, then swapped in atomically. The previous version is kept for rollback.

**Contributions** share one mechanism, `submissions`: branch, author name, `kind`, JSON payload, files, status (`new`, `accepted`, `rejected`).

| Kind | Payload |
|---|---|
| `photo` | Files, and an optional note |
| `identify` | Image `stable_id`, face box, and an existing person or a typed name |
| `story` | Text or an audio recording, about a person or a photo |
| `correction` | Person, field, the value the sender saw, the new value, an optional reason |
| `relative` | A new person and their relation to an existing one |

- Limits: 30 MB per photo, 25 MB per recording, a quota per link, and refusal below a free-space threshold. The type is decided from content, not the name. Pixel count is limited before decoding. No video.
- Contributions are visible only to the publisher. Accepted ones appear with the next publication.
- The original upload stays on the hub until the local app confirms it has saved it, and is then deleted.

**The page for relatives** is a separate Vite entry, designed for a 390 px phone first: home, people with search, person (family, life, stories, photos), photos, "Who is this?", "Send photos". Hungarian and English, with keys in the existing dictionaries. Names always come with years and close relatives. Text at least 16 px, targets at least 44 px, no hover-only action. Older relatives are the main audience: few choices, plain words.

## D. The local app

- **Hub settings:** address and publisher key in `config.json` under `hub`, write-only over HTTP like the AI keys.
- **Publish:** choose a profile, review, publish. Shows the last publication.
- **Invitations:** create, list and revoke member and event links, with a printable QR code (`segno`).
- **Inbox:** contributions with context (the photo, the person, the current value). Accept, edit then accept, or reject. A correction whose field has changed since the sender saw it is shown as a conflict. Accepting uses the same code as the manual action.
- Working-state tables (`hub_*`) are deleted in `build_export_db`, unconditionally.

## E. Pulling a branch back

- A connection code from the publisher lets a local app download a branch.
- People are matched by `stable_id` first, then by the existing merge suggestions.
- Each pull stores what it received. The next pull compares three versions: last received, current local, new. Only what the other side changed is offered. Placeholders follow section A: they never replace a known person. A field changed on both sides is a conflict and the user chooses.
- What disappeared from the branch is listed and never deleted.
- Everything pulled remembers its branch. It is **not** published onward unless the user ticks it, because someone else chose who may see it.
- Pulled photos keep the names of the people on them.

## F. The local app window

The launcher opens the app in its own window through an installed Chrome, Chromium or Edge (`--app=`, with its own profile folder), and closing the window quits the app. If a scan or another long job is running, it finishes first. With no such browser, a normal tab opens as today.

## Out of scope

Live two-way sync, direct editing on the hub, video, push notifications, the assistant on the hub, face recognition on the hub, native mobile apps, and pywebview.

## What only the user can do

Order the server and the domain, put in the publisher key, test on real phones, judge the look, and merge. A merge to `main` is a release.

## End-to-end check

With an invented family, a real hub process and a real local process: publish a profile with a private person, a private photo with a public duplicate, and a held-back document; search every byte the hub stores and serves for their marker strings and find none; open the link at phone size; send one contribution of each kind; accept them locally; publish again and see them; pull the branch into a second project; change both sides and get a conflict.
