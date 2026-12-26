# Shared hub: a family tree that several people keep together

Status: being built · 2026-12-24 · replaces sections C to E of [2026-12-23-family-hub.md](2026-12-23-family-hub.md). Its sections A (choosing and filtering) and F (app window) stay as built.

## Decided on 2026-12-24, after the design run (wins over the rest)

- The user wants the hub to go on. **It runs on the user's own computer first**; a server and a domain are ordered once it has proved itself. So encryption of the disk and of backups, `hub-unlock` and the restart rules wait until then. Nothing may be built in a way that makes them harder.
- **Look:** Alap, with Album and Ágak to choose, each dark and light; one arrangement in all styles. The hub starts in **light** (proposed to the user, not contradicted; one constant).
- One large review at the end instead of one after each part.

## Goal

The hub stops being a read-only copy of one person's package. It holds a tree of its own that members look at and change in the browser. Every change by a member is a proposal; the administrator reviews it **on the hub**, and only then does it go live. Whoever keeps a tree in the desktop app can upload a chosen part to the hub and take changes home from it.

It has to look good enough that the user is proud to show it. The first version was not.

## Settled with the user

1. Review and approval happen on the hub, not in the desktop app.
2. The administrator signs in with a **password**. No passkeys anywhere.
3. Where the hub and a computer differ, **the user decides**, item by item. An upload never deletes anything from the hub.
4. Every member sees the whole hub. What must not be seen is not uploaded.
5. Only the administrator's own changes go live at once.
6. The encrypted disk is unlocked by hand after a restart. The hub runs around the clock, so nothing restarts the server by itself.
7. The assistant, document reading, face recognition and folder scanning stay in the desktop app.
8. The phone shows the tree, people, events and photos, in a cleaner layout with little editing.

## People

| Role | Signs in with | Can |
|---|---|---|
| Administrator | Name and password | Everything below, live at once. Reviews proposals, invites and removes people, uploads, restores an earlier state |
| Editor | An invitation link once, then name and password | Sees everything. Edits in a draft of their own and submits it. May upload from their own desktop app |
| Viewer | A personal link, as today | Sees everything. Sends photos, stories, names and corrections, which wait for review |
| Guest | An event link, as today | Sends photos only |

An editor needs no desktop app. A removed person's sessions end at once, and what they contributed stays.

## The central idea: a draft is a copy

The hub's tree is a project database with the desktop app's schema. A project without its photos is small, so copying it is cheap:

- **live**: what everybody sees.
- **draft**: one per editor, a copy of live made at their first change, with a second, untouched copy beside it (**base**). They work in it with the ordinary screens and see their own changes at once.
- **submitted**: a frozen draft. The review compares three versions, base, submitted and live, so a change that somebody else made in the meantime is seen and not overwritten.

An upload from a desktop app, a viewer's correction and a guest's photo reach the same review. There is one way to become live.

`pull_compare.py` (three-way comparison), `merge_import.py` (matching and applying) and `hub_package.py` (filter and packing) already do most of this and are reused.

## Architecture

- **The hub reuses the desktop app's handlers through an allowlist.** It adds chosen endpoint functions of `backend.main` to **its own** FastAPI application with `add_api_route`, and replaces `get_db` there with the database that belongs to the request: live, or the caller's draft. Tried on 2026-12-24 with an invented family: a change in one copy was not visible in the other, and an endpoint that is not listed answers 404.
- **Never append the desktop app's route objects.** They keep the desktop's own database session, so a write meant for a draft went into the wrong database in the same trial.
- **Default deny.** The desktop application itself is never mounted. `/api/projects`, `/api/fs`, scan, maintenance, updater, import, assistant, transcripts, library roots and `/api/hub` are not on the list. On the hub the desktop session raises an error if anything still calls it.
- `_docs_dir()` and every other use of the active project in an allowed handler reads the request's project instead. In the desktop app nothing changes.
- **No path leaves the hub.** Responses with `path`, `source_path` or a folder are cleaned in one place, and a request cannot set one.
- Files (photos, documents) are stored once, by content hash, and shared by live and all drafts. An unused file is deleted only when no version refers to it.
- This gives up principle 5 of the first spec ("the hub never imports `backend`"). In exchange both programs run the same code. The price is a larger surface, which the allowlist, the role check on every route and the access test have to hold.
- The existing packages, links and contributions are not migrated: nobody uses the hub yet.

## Proposals

States: `draft` → `submitted` → `accepted`, `partly accepted`, `returned` (with a message) or `rejected`.

- The review shows people, not tables: "Clara Sample: occupation, empty → beekeeper", with the photo, the years and the close relatives. New, changed and deleted items are separate, and each can be accepted or refused.
- An item that depends on a refused one says so (a child relation of a refused person).
- A field changed on both sides is a conflict and is never decided silently.
- The comparison covers everything an editor can change: people, relations, photos with names and date, events, documents with their files, notes, sources and citations, and **deletions**. What it cannot compare cannot be edited on the hub.
- Before each application the hub keeps a copy of live. The administrator can go back to one of the last 20. The history says who proposed, who accepted, what and when.

## Uploading from a desktop app

1. The user picks a profile and sees the review that exists today. The privacy filter runs on their computer, as today.
2. The package becomes a draft on the hub. The first upload to an empty hub, by the administrator, may go live directly.
3. The hub matches. **Certain** means the same `stable_id`, or a link that was confirmed before. **Name and dates alone are only a suggestion.** Nobody is merged on a similar name.
4. The uploader gets a list on the hub: possible duplicates, different dates, people without a connection to the tree, impossible dates and parent loops. They settle it there; what is unsettled cannot be submitted.
5. They submit, and the administrator reviews.

The desktop app connects with a key made on the hub for one person. It can upload into that person's draft and download live, and nothing else.

## Taking changes home

The existing *Branches* screen compares the computer with live. The user takes or refuses each difference, in both directions: "take the hub's", "keep mine", "send mine". Nothing is deleted locally without a tick. Private records are never compared or sent.

## Look and feel

- **The look is chosen by the user before the run**, from finished mock-ups of three screens: the home page on a computer, the tree on a phone, and the review. The choice goes into `DESIGN.md`. No screen is built before that.
- **Computer:** the desktop app's screens in the hub's look: tree, people, photos, events, documents, connections. A bar says "You have a draft with 7 changes" with *Submit*.
- **Phone:** a layout of its own, not the desktop squeezed. Bottom navigation: Tree, People, Photos, Events. The tree pans and zooms with the fingers, starts at the signed-in person or the proband and opens a sheet with the person. Photos: a dense grid by year, full screen with swiping and names. Events: a timeline.
- Hungarian first, English as well. Text from 16 px and targets from 44 px on the phone. Loading, empty, error and offline states for each screen.
- Names always with years and close relatives.

## Security

- **Passwords:** at least 12 characters, checked against a short list of common ones, stored with `hashlib.scrypt` and a salt of their own. Attempts are slowed per account and per address, without locking the owner out for good. Changing a password ends the other sessions. The administrator's first password is set on the server; a forgotten one is reset there.
- Sessions as today: random, stored as a hash, `HttpOnly`, `Secure`, `SameSite=Lax`, `Origin` checked on every change.
- The role is checked on the server for every route. `docs/hub-access.md` lists every route with every role, and a test compares it with the program and calls each one as each role.
- Uploads: type decided from content, limits on size, pixels and total room. Photos lose their metadata. HTML and SVG are never served inline.
- **Encryption:**
  - in transit: HTTPS only;
  - at rest: everything the hub stores is on a LUKS volume. After a restart the hub answers "closed for maintenance" until the administrator logs in over SSH and runs `sudo hub-unlock`. The key is not on the server. Swap is off;
  - backups: encrypted on the server before they leave it, with `gpg` and a public key whose private half is only at home. Built on 2026-12-26, as is the disk: `deploy/disk.sh`, `hub/sealed.py`.
- **What this does not do:** the running hub can read what it shows. End-to-end encryption would rule out matching, search and editing on the hub. So private records still never leave the computer.
- **Around the clock:** the service restarts itself after a crash. Security updates install themselves, but the 04:30 restart goes; a page for the administrator says when a restart is due. If the provider restarts the machine at night, the hub stays closed until somebody unlocks it.

## Out of scope

The assistant, document reading, face recognition and scanning on the hub; video; visibility per person or branch; several trees with separate members on one hub; e-mail and push notifications; native mobile apps; working offline.

## Only the user can

Choose the look, order the server and the domain, set the password, keep the disk passphrase and the backup key, test on real phones, and merge.

## End-to-end check

With the invented family, a real hub and two real desktop apps:

1. A uploads a part; the hub shows it, and nothing held back is in any file or answer.
2. B uploads an overlapping tree. Known people are connected, a similar name is only suggested, B settles the list and submits.
3. C, in the browser only, edits a person, adds a photo and an event, and submits.
4. A accepts B's in part and returns C's with a message; C corrects it and A accepts.
5. Between C's draft and the review, A changed the same field: the review shows a conflict.
6. A takes the changes home, refuses one, and the private records of the computer are untouched.
7. A goes back to the state before C, and it is there.
8. A viewer and a guest can do what their row in the table says and nothing else.
9. The phone screens at 390 px: tree, person, photos, events, without sideways scrolling or console errors.
