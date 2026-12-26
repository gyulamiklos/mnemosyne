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
- `feat/hub-encryption` (PR #5): the encrypted disk of the server, encrypted backups, no restart by itself. The user tests and merges.
- Kept locally, never to be pushed (they hold working notes): `feat/hub-second-trial`, `unattended/*`. The clones under `~/.cache/mnemosyne-*` and the local `feat/ai-assistant` and `feat/family-hub` can go when the user agrees; `git stash` holds the notes from before the merge, all of them contained in `main`.

## Blocked / waiting on
- **The user:** tests and merges the PR of `feat/hub-encryption`; sends the first tree to the hub; a photo sent from an iPhone and from their own phone (before the gathering). SSH with a password stays allowed on the server until the user says otherwise.
- **The user decides:**
  - how long the originals of refused and undecided photos stay on the hub; they hold the place the phone wrote into them;
  - whether plain downloads and the PNG of the tree should leave private records out, and whether "Everybody" may leave out photos nobody is linked to;
  - the points marked "awaiting the user's approval" in `docs/decisions.md`, above all that a new family code lets people in at once;
  - the four questions in `docs/specs/2026-12-25-several-hubs.md`; until then connect a project to one hub only;
  - whether a viewer with a password can be made an editor directly, and a button on the hub to change one's own password (missing);
  - the outdated lines in `CLAUDE.md` and `.claude/rules/` ("no test suite", schema v21, no `hub/`).

## Next step
0. **The unattended run** of 2026-12-26 builds `docs/specs/2026-12-26-app-wishes.md` without the quiz, on the local branch `unattended/2026-12-26` in its own worktree, `~/.cache/mnemosyne-run`. There: `python3 unattended/run.py status`, `pause`, `resume` then `start`. Afterwards: review, then one pull request per wish. It starts from PR #5.
   - 01-empty-hub: done. One code of an administrator fills an empty hub, without the terminal; Sync is one short centred column.
   - 02-share-concept: done. `docs/specs/2026-12-26-share-profiles.md` with a drawing in `unattended/notes/02-share-concept/`; nothing built. Nine questions for the user stand in it, each with a default.
   - 03-share-rules: done. An event left out takes its photos, documents and sources with it, in every way of sending; decisions are kept in `share_decisions` (schema v25); the Sync page sets apart what stays at home. The new screens are task 04.
   - 04-share-editor: done. The chooser and the editor of a share profile are new, the same for the ZIP and the hub: five parts on the left, what goes, waits and stays with its reasons on the right. Pictures: `unattended/notes/04-share-editor-*.png`.
   - 05-share-sorting: done. Doubtful photos wait and are answered in groups with the keyboard; *Who gets it?* on photos, documents, events and people. New profiles ask, so they send less until answered. Not built: the numbers of what is new since the last sending.
   - 06-pending-and-browser: done. *Not scanned yet* explains itself and scans with one button; the settings choose the browser of the window (Chrome and Brave really opened, the others as stand-ins). Until something is chosen, the usual browser of the system opens it.
   - 07-photo-date: done. A day, a month, a year or a decade by hand on one photo or many (`images.given_date`, schema v26) wins over the date of the file everywhere, also through the ZIP and the hub. Update the hub before sending a tree that has such a date.
   - 08-event-editor: done. One window with two columns edits an event from all three places; photos and people can be chosen before the first save, and unsaved changes ask first. `scripts/event_editor.mjs` clicks through it. The shared pieces for task 09 are in `frontend/src/ui/Editing.tsx`.
   - 09-person-editor: done. One *Edit* button opens every detail of a person in one wide side panel with one *Save*, sources included; only what changed is sent. `scripts/person_editor.mjs` clicks through it.
   - 10-occupations: done. Any number of occupations and schools, each with where, from and to (`person_positions`, schema v27), in the editor and through ZIP, merge, GEDCOM and hub. Update the hub before sending a tree where somebody has several.
   - 11-final-check: done. `tests/test_round_trips.py` proves ZIP, merge, GEDCOM, shared archive, hub-and-home and real `e083da7` worktree archives together; fixed 5 privacy/data-loss review findings and 2 missing hub translation keys; guide in `unattended/notes/what-to-try.md`.
1. The user updates the app from its own banner. Faults go into small PRs.
2. Proposed: a looser threshold for matching faces to known people (`eps * 0.7` in `clusterer.py`). It looked much too strict in a trial; test it with strangers' faces first, or it names unknown people as relatives.
3. Click through the library-roots UI, not yet tested in a browser: the "folder not available" banner and Locate; the Missing filter, Recheck and Remove; the Photo folders panel on the Scan tab.
4. The user imports the newest project ZIP into `/opt/mnemosyne`, then uses Locate for the photo folders.
5. `mnemosyne.spec` still lists `httpx`/`httpcore`/`distro` as hidden imports, which the build no longer finds. Harmless.
6. The other tabs of the app follow in the new styles.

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
