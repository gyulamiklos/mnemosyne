# State

Updated: 2026-12-26. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first. Start every session with `git fetch` and compare `main` with `origin/main`.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS). Every change goes through a PR that the user tests and merges; a merge to `main` is a release for Windows, macOS and Linux.

## Now
- **The family hub is on `main`** (PR #4, merged 2026-12-25), with the three styles, the exports that keep private records at home and the app window. Schema v24. Released as `build-20261225-41` for all three systems. If a macOS runner is missing, no release is made: `gh run rerun <id> --failed`.
- **The hub runs on a real server** (Hetzner, Ubuntu 26.04) since 2026-12-26, with the branch `feat/hub-encryption`: encrypted disk, unlocked by the user with `hub-unlock` after a restart. The user has an administrator there; their app is connected, **no tree has been sent yet**. The address and the way in are in the agent's memory, not here: the repository is public.
- **No backup, by the user's decision** (2026-12-26). What relatives add is on the server alone until it is brought home. The code for encrypted backups is there and was tried with a folder on the server, never with a storage box; the keys are in `~/mnemosyne-backup-key`.
- **The user's install** is `/opt/mnemosyne`. It holds their real project. Before its update a copy was made in the home folder, `mnemosyne-mentes-2026-12-25`.
- The hub is for the user's own family for now, see `docs/decisions.md`. At home: `docs/hub-local.md`; a server: `docs/hub-server.md`; a trial: `docs/kiprobalas.md`.
- **Never tried:** Windows and macOS by hand, an iPhone. Whether every photo the user sent from their own phone arrived is not confirmed.
- Known and open, both low: names of tree groups are kept in the browser by id for all projects together (`mnemosyne_group_names`); a running app that is busy for more than 2 seconds counts as stopped and a second one starts (`_running_instance_port` in `launcher.py`, read but not tried).

## Open branches and PRs
- `feat/app-wishes`: the wishes of `docs/specs/2026-12-26-app-wishes.md` without the quiz: first tree with one code, share profiles, browser choice, photo dates, event and person editors, several occupations and schools. Schema v27. On top of PR #5.
- `feat/hub-encryption` (PR #5): the encrypted disk of the server, encrypted backups, no restart by itself. The user tests and merges.
- Kept locally, never to be pushed (they hold working notes): `feat/hub-second-trial`, `unattended/*`. The clones under `~/.cache/mnemosyne-*` and the local `feat/ai-assistant` and `feat/family-hub` can go when the user agrees; `git stash` holds the notes from before the merge, all of them contained in `main`.

## Blocked / waiting on
- **The user:** tests and merges the PR of `feat/hub-encryption`; sends the first tree to the hub; a photo sent from an iPhone and from their own phone (before the gathering). What waits for a decision about the server is in `unattended/notes/report.md`.
- **The user decides:**
  - how long the originals of refused and undecided photos stay on the hub; they hold the place the phone wrote into them;
  - whether plain downloads and the PNG of the tree should leave private records out, and whether "Everybody" may leave out photos nobody is linked to;
  - the points marked "awaiting the user's approval" in `docs/decisions.md`, above all that a new family code lets people in at once;
  - the four questions in `docs/specs/2026-12-25-several-hubs.md`; until then connect a project to one hub only;
  - whether a viewer with a password can be made an editor directly, and a button on the hub to change one's own password (missing);
  - the outdated lines in `CLAUDE.md` and `.claude/rules/` ("no test suite", schema v21, no `hub/`).

## Next step
0. **The user** tries PR `feat/app-wishes` (it contains PR #5, so one merge brings both and makes one release), merges it, makes a copy of the real project, and updates the app on every computer. The hub is updated before a tree goes up: an older one refuses hand-given photo dates and lists of occupations.
   - **Before real data goes to the hub:** a review of the whole hub, not only of the last changes: who can see what (sign-in, invitations, roles), uploads and what relatives send, the way of private data from the app to the hub and back, the server's scripts. It reports; the user decides what to fix.
   - Waiting for the user's approval: the entries of 2026-12-26 in `docs/decisions.md`. The defaults of the share profiles are approved (questions in `docs/specs/2026-12-26-share-profiles.md`).
   - Known gaps: *300 new: 120 go* is not shown; a phone edits only the first occupation on the hub; the browser's Back button on the hub loses an open draft; `PhotoPicker.tsx` has no caller; `scripts/hub_take_home.mjs` stops at an old text and `scripts/hub_desk.mjs` fails now and then; `.claude/rules/` still name the old sharing and event files.
1. The user updates the app from its own banner. Faults go into small PRs.
2. Proposed: a looser threshold for matching faces to known people (`eps * 0.7` in `clusterer.py`). It looked much too strict in a trial; test it with strangers' faces first, or it names unknown people as relatives.
3. Click through the library-roots UI, not yet tested in a browser: the "folder not available" banner and Locate; the Missing filter, Recheck and Remove; the Photo folders panel on the Scan tab.
4. The user imports the newest project ZIP into `/opt/mnemosyne`, then uses Locate for the photo folders.
5. `mnemosyne.spec` still lists `httpx`/`httpcore`/`distro` as hidden imports, which the build no longer finds. Harmless.
6. The other tabs of the app follow in the new styles.

## The unattended run
- `01-access` (2026-12-26): every route of the hub checked against its role, `tests/test_hub_every_route.py`; the findings are in `unattended/notes/01-access.md`.
- `02-what-comes-in` (2026-12-26): bad files, texts, archives and answers tried against the hub and the app; three findings fixed on this branch, the rest in `unattended/notes/02-what-comes-in.md`. **Update the installed app before more is brought in from others.**
- `03-private-data` (2026-12-26): a word in every text of every table, searched for in all that leaves, `tests/test_markers.py`; two findings fixed, the rest in `unattended/notes/03-private-data.md`.
- `04-server` (2026-12-26): the scripts and services of the server read and, where it goes without root, run; one finding fixed, the rest and twelve commands that only read, for the real server, in `unattended/notes/04-server.md`. **Pack the next update of the hub from a branch with `abda933`.**
- `05-summary` (2026-12-26): the fixes looked at again, two of them completed. **Read `unattended/notes/report.md` before real data goes to the hub.**

## Testing a branch locally
- Build into the scratchpad with `~/.venvs/mnemosyne/bin/python -m PyInstaller mnemosyne.spec --clean --noconfirm --distpath <scratch>/dist --workpath <scratch>/work`, about 2 minutes.
- Stop the installed app, then replace only `_internal/` and `Mnemosyne` in `/opt/mnemosyne`. Never copy `projects/` or `config.json` from the build folder.
- A local build is stamped `dev` and cannot self-update; install the release afterwards.

## Dev setup on this machine
- Linux venv at `~/.venvs/mnemosyne` (uv, Python 3.12). `scripts/dev.sh` and `build_linux.sh` look for `.venv/` in the repo, which does not exist here, so `dev.sh` falls back to the system `python3` and fails. Run the backend as `MNEMOSYNE_APP_DIR=<scratch> ~/.venvs/mnemosyne/bin/python -m uvicorn backend.main:app`.
- `cd frontend && npm ci` once per machine.

## Friction
- Most repo files are CRLF. Python `str.replace` edits need line-ending care, and Edit-tool matches can fail on them.
- Two sessions built the same feature in parallel because `origin/main` was not checked first (2026-12-12). Now step 0 in `CLAUDE.md`.
- The scratchpad is cleared between days, and helper scripts kept there (the CRLF-safe edit helper) had to be rewritten.
- `dev.sh` assumes a repo `.venv`, so local runs needed the full venv path each time.
- The tests take about ten minutes on this computer; `test_hub_take_home.py` alone over five, unless its tests run side by side.
- The guard against starting the app on real data also stops commands that only mention it, in a search pattern or a note (twice).
- Headless Chrome counts as a touch screen; to measure hover, start it with `--blink-settings=primaryHoverType=2,availableHoverTypes=2`.
- Tests started from a background job fail in `test_hub_local.py`, because Ctrl+C is ignored there; `~/.cache/mnemosyne-dev/with_ctrl_c.py <command>` gives it back. All tests side by side in ten minutes: `TEST="bash ~/.cache/mnemosyne-dev/tests-side-by-side.sh" git commit …`. As a script of the repository it would spare everybody the wait (proposed).
- An endless reload of the hub's first page got past every test, because none opens a wide page on a hub without a tree. It was seen only in the server's log.
