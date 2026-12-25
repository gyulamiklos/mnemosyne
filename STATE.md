# State

Updated: 2026-12-25. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first. Start every session with `git fetch` and compare `main` with `origin/main`.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS). Every change goes through a PR that the user tests and merges; a merge to `main` is a release for Windows, macOS and Linux.

## Now
- **PR `feat/family-hub` is open and waits for the user's trial.** It carries the hub, the three styles, the exports that keep private records at home and the app window, as one commit: the working branches held 18 MB of working notes, which stay out of `main`. They are kept locally only, as `feat/hub-second-trial` and `unattended/*`.
- The hub is a family tree that several people keep (`docs/specs/2026-12-24-shared-hub.md`). At home: `docs/hub-local.md`. On a server: `docs/hub-server.md`. A trial of fifteen minutes: `docs/kiprobalas.md`.
- Schema v24 (`main` had v21). There is no way back but a copy of the project made before the update.
- **Never tried:** a real server, Windows, macOS, an iPhone. The user tried photos from their own phone; whether every attempt worked is not confirmed yet.
- Known and open, both low: names of tree groups are kept in the browser by id for all projects together (`mnemosyne_group_names`); a running app that is busy for more than 2 seconds counts as stopped and a second one starts (`_running_instance_port` in `launcher.py`, read but not tried).
- The user's install is `/opt/mnemosyne`, owned by the user so self-update works.

## Blocked / waiting on
- **The user decides:**
  - how long the originals of refused and undecided photos stay on the hub; they hold the place the phone wrote into them;
  - whether plain downloads and the PNG of the tree should leave private records out, and whether "Everybody" may leave out photos nobody is linked to;
  - the points marked "awaiting the user's approval" in `docs/decisions.md`, above all that a new family code lets people in at once;
  - the four questions in `docs/specs/2026-12-25-several-hubs.md`; until then connect a project to one hub only;
  - whether a viewer with a password can be made an editor directly, and a button on the hub to change one's own password (missing);
  - the outdated lines in `CLAUDE.md` and `.claude/rules/` ("no test suite", schema v21, no `hub/`).
- **The user orders** the server, the domain and the storage box once the hub has proved itself at home.

## Next step
1. The user copies the project folder, tries the build of the PR and merges. Then their own hub: `scripts/hub-local.sh --wifi`. Faults found on the way go into small PRs.
2. Click through the library-roots UI, not yet tested in a browser: the "folder not available" banner and Locate; the Missing filter, Recheck and Remove; the Photo folders panel on the Scan tab.
3. The user imports the newest project ZIP into `/opt/mnemosyne`, then uses Locate for the photo folders.
4. `mnemosyne.spec` still lists `httpx`/`httpcore`/`distro` as hidden imports, which the build no longer finds. Harmless.
5. The other tabs of the app follow in the new styles.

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
