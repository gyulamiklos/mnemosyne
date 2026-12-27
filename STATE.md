# State

Updated: 2026-12-27. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first. Start every session with `git fetch` and compare `main` with `origin/main`.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS). Every change goes through a PR that the user tests and merges; a merge to `main` is a release for Windows, macOS and Linux.

## Now
- **All of it is on `main`** (PR #5 and #6, merged 2026-12-26): the family hub, encrypted disk, share profiles, the new editors, photo dates, several occupations, and the fixes of the hub's review. Schema v27. A release appears only after all three builds; if the macOS runner is missing: `gh run rerun <id> --failed`.
- **The hub's server** has an encrypted disk, unlocked by the user with `hub-unlock` after a restart. The user is its administrator. **No tree has been sent yet.** The address and the way in are in the agent's memory, not here: the repository is public.
- **No backup, by the user's decision** (2026-12-26). What relatives add is on the server alone until it is brought home. Encrypted backups were tried with a folder on the server only; the keys are in `~/mnemosyne-backup-key`.
- **The user's install** is `/opt/mnemosyne`, with their real project, still `build-20261225-41`. A copy of the project is made before each update (`~/mnemosyne-mentes-<date>`).
- The hub is for the user's own family for now, see `docs/decisions.md`. At home: `docs/hub-local.md`; a server: `docs/hub-server.md`; a trial: `docs/kiprobalas.md`.
- **Never tried:** Windows and macOS by hand, an iPhone.
- Known and open, both low: names of tree groups are kept in the browser by id for all projects together (`mnemosyne_group_names`); a running app that is busy for more than 2 seconds counts as stopped and a second one starts (`_running_instance_port` in `launcher.py`, read but not tried).

## Open branches and PRs
- **Two PRs from the run of 2026-12-27, to be merged in this order:** `feat/selection-and-previews` (share profiles, previews of documents, the hub's pages in the middle, Back), then `feat/stricter-hub` on top of it (texts, packages, archives, roles, the server; schema v28, hub schema 14).
- Kept locally, never to be pushed (they hold working notes): `feat/hub-second-trial`, `unattended/*`. **Keep `~/.cache/mnemosyne-review` and `~/.cache/mnemosyne-next`**: the reports are only there (`unattended/notes/report.md`). The other clones under `~/.cache/mnemosyne-*` and the merged local branches can go when the user agrees.

## Blocked / waiting on
- **The user:** updates the app on every computer once the release is there, sets the living in the share profile to *Everything*, sends the first tree; a photo sent from an iPhone and from their own phone (before the gathering).
- **The user decides:**
  - how long the originals of refused and undecided photos stay on the hub; they hold the place the phone wrote into them;
  - whether plain downloads and the PNG of the tree should leave private records out, and whether "Everybody" may leave out photos nobody is linked to;
  - the points marked "awaiting the user's approval" in `docs/decisions.md`, above all that a new family code lets people in at once;
  - the four questions in `docs/specs/2026-12-25-several-hubs.md`; until then connect a project to one hub only;
  - whether a viewer with a password can be made an editor directly, and a button on the hub to change one's own password (missing);
  - the outdated lines in `CLAUDE.md` and `.claude/rules/` ("no test suite", schema v21, no `hub/`).

## Next step
0. **The user** tries and merges the two PRs. **Right after the second one the hub's server is updated**, with `setup.sh` and not `update.sh`; the commands are in `~/.cache/mnemosyne-next/unattended/notes/11-server-packages-and-limits.md`. After opening a project ZIP, *Locate* is needed once for each photo folder.
   - The other repositories (assistant as co-author) are left alone by the user's decision of 2026-12-27.
   - Waiting for the user's approval: the entries of 2026-12-26 and 2026-12-27 in `docs/decisions.md`. The defaults of the share profiles are approved.
   - Known gaps: *300 new: 120 go* is not shown; a phone edits only the first occupation on the hub; `PhotoPicker.tsx` has no caller; `scripts/hub_take_home.mjs` stops at an old text and `scripts/hub_desk.mjs` fails now and then; `.claude/rules/` still name the old sharing and event files.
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
- The full check takes about 12 minutes with five test modules at once (`tests.sh` beside the notes of the last run), longer in one go; `test_hub_take_home.py` alone over five, unless its tests run side by side.
- The guard against starting the app on real data also stops commands that only mention it, in a search pattern or a note (twice).
- Headless Chrome counts as a touch screen; to measure hover, start it with `--blink-settings=primaryHoverType=2,availableHoverTypes=2`.
- Tests started from a background job fail in `test_hub_local.py`, because Ctrl+C is ignored there; `~/.cache/mnemosyne-dev/with_ctrl_c.py <command>` gives it back. All tests side by side in ten minutes: `TEST="bash ~/.cache/mnemosyne-dev/tests-side-by-side.sh" git commit …`. As a script of the repository it would spare everybody the wait (proposed).
- An endless reload of the hub's first page got past every test, because none opens a wide page on a hub without a tree. It was seen only in the server's log.
