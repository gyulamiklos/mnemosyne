# State

Updated: 2026-12-28. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first. Start every session with `git fetch` and compare `main` with `origin/main`.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS). Every change goes through a PR that the user tests and merges; a merge to `main` is a release for Windows, macOS and Linux.

## Now
- **Everything is on `main`**: PR #7 to #10, merged 2026-12-27. The last two: a bar on the hub while a change waits in the draft, and pages an administrator takes out of the hub's menu. Schema v28, hub schema 15. A release appears only after all three builds; if the macOS runner is missing: `gh run rerun <id> --failed`.
- **The hub's server** runs the same code since 2026-12-27; no restart is due. The user is its administrator, the family's tree is there, and relatives are being let in. The address and the way in are in the agent's memory, not here: the repository is public. Two checked copies from before the updates are on its encrypted disk (`/var/lib/mnemosyne-hub/before-2026-12-27*`); delete them when all is well.
- **No backup, by the user's decision** (2026-12-26). What relatives add is on the server alone until it is brought home. Encrypted backups were tried with a folder on the server only; the keys are in `~/mnemosyne-backup-key`.
- **The user's install** is `/opt/mnemosyne`, with their real project, `build-20261227-49` (without #9 and #10, which concern the hub), put there by the agent and not yet opened by the user. A copy of the project is made before each update (`~/mnemosyne-mentes-<date>`).
- The hub is for the user's own family for now, see `docs/decisions.md`. At home: `docs/hub-local.md`; a server: `docs/hub-server.md`; a trial: `docs/kiprobalas.md`.
- **Never tried:** Windows and macOS by hand, an iPhone.
- Known and open, both low: names of tree groups are kept in the browser by id for all projects together (`mnemosyne_group_names`); a running app that is busy for more than 2 seconds counts as stopped and a second one starts (`_running_instance_port` in `launcher.py`, read but not tried).

## Open branches and PRs
- **Three PRs, one on top of the other, to be merged in this order:** #11 `fix/hub-before-invitations`, #12 `docs/relatives-guide`, then `fix/scan-waiting-photos` (photos pulled from the hub were never scanned). All tests of the three together ran on 2026-12-28: 85 of 86 parts passed; the one left, `test_markers`, still expected what an administrator deletes to be gone at once, was adapted in #11 and passes.
- The hub's server needs the new build before the guide is handed out (hub schema 16). Editors from before stay reviewed until an administrator switches it on *Members*.
- **Not explained:** the user once saw a photo stay *Not scanned yet* after a scan. The same photo was scanned in every trial on a copy, by each of the buttons. Since then a scan takes what waits first and shows an error; if it happens again, the page says why.
- Kept locally, never to be pushed (they hold working notes): `feat/hub-second-trial`, `unattended/*`. **Keep `~/.cache/mnemosyne-review` and `~/.cache/mnemosyne-next`**: the reports are only there (`unattended/notes/report.md`). The worktrees of #7 to #10 are gone. The other clones under `~/.cache/mnemosyne-*`, `~/coauthor-cleanup` and the merged local branches can go when the user agrees.

## Blocked / waiting on
- **The user:** opens the new version on this computer, updates the app on the others, keeps the disk's header and the keys in VeraCrypt, sets the living in the share profile to *Everything*; a photo sent from an iPhone and from their own phone (before the gathering).
- **The user decides:**
  - how long the originals of refused and undecided photos stay on the hub; they hold the place the phone wrote into them;
  - whether plain downloads and the PNG of the tree should leave private records out, and whether "Everybody" may leave out photos nobody is linked to;
  - the points marked "awaiting the user's approval" in `docs/decisions.md`, above all that a new family code lets people in at once;
  - the four questions in `docs/specs/2026-12-25-several-hubs.md`; until then connect a project to one hub only;
  - whether a viewer with a password can be made an editor directly, and a button on the hub to change one's own password (missing);
  - the outdated lines in `CLAUDE.md` and `.claude/rules/` ("no test suite", schema v21, no `hub/`).

## Next step
0. **First, look whether these are done:**
   - After the three merges: ask the user, then update the hub's server (hub schema 16; an older version cannot open it any more), switch the editors from before on *Members*, and only then send the invitations and `dist/utmutato/` (made by `node scripts/relatives_guide_page.mjs`).
   - One draft waits on the live hub, probably two photos of a relative who is an administrator now. They see it in the bar at the top, submit it and accept it.
   - The user opened the new version here with their project; only then do the copies in the home folder go (`mnemosyne-mentes-*`, `mnemosyne-elozo-build-*`), and the user deletes them.
   - To update the server again: a copy with `hub.backup snapshot` on the encrypted disk, `deploy/pack.sh`, then `deploy/setup.sh <domain>` from the unpacked folder. The disk stays open.
   - After opening a project ZIP, *Locate* is needed once for each photo folder.
   - The other repositories (assistant as co-author) are left alone by the user's decision of 2026-12-27.
   - Waiting for the user's approval: the entries of 2026-12-26 and 2026-12-27 in `docs/decisions.md`. The defaults of the share profiles are approved.
   - Known gaps: *300 new: 120 go* is not shown; a phone edits only the first occupation on the hub; `PhotoPicker.tsx` has no caller; `scripts/hub.mjs` (empty hub) and `scripts/hub_take_home.mjs` stop at an old text; `hub_kept.mjs` and `hub_desk_rest.mjs` need more than their own time limit on a busy computer and `scripts/hub_desk.mjs` fails now and then; `.claude/rules/` still name the old sharing and event files.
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
- Picking a branch full of notes commits into two PRs took an hour, most of it two full checks and conflicts in `docs/decisions.md`. Decisions of a run go into the code commits.
- Browser scripts with a time limit of their own (`hub_kept.mjs`, `hub_desk_rest.mjs`) fail when three run at once beside other work: about half an hour went into telling that from a fault. Two at a time, or a longer limit.
- An endless reload of the hub's first page got past every test, because none opens a wide page on a hub without a tree. It was seen only in the server's log.
