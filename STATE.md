# State

Updated: 2026-12-12. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first. Start every session with `git fetch` and compare `main` with `origin/main`.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS), shipped by one developer from `main`. A push is a release for Windows, macOS and Linux.

## Now
- The 2026-11-06 work from another session (setup, `.claude/rules/`, Linux build and self-update, CI on `ubuntu-22.04`) is merged with this session's work. See `docs/decisions.md`.
- Library roots (`docs/specs/2026-12-12-library-roots.md`) are done, schema v21:
  - missing images are marked, not deleted;
  - images are a root plus a relative path, and root locations are per machine;
  - Locate finds a folder's new place;
  - import and merge reference photos already on this machine.
- Phantom duplicate fixed: deleting an original releases its copies, and maintenance releases orphans.
- Verified on scratchpad copies through the HTTP API.

## Open branches and PRs
- `feat/ai-assistant` (local and on origin): fully merged into `main`, 0 commits ahead. Safe to delete when the user says so.

## Blocked / waiting on
- (none)

## Next step
1. After the push, check that the release has all three assets and that a Linux install updates itself from the update icon.
2. The user downloads the Linux release, imports the newest ZIP, then uses Locate for the photo folders under the media folder.
3. Click through the new UI, which has never been tested in a browser:
   - the "folder not available" banner and Locate;
   - the Missing filter, Recheck and Remove;
   - the Photo folders panel on the Scan tab.
4. `mnemosyne.spec` hidden imports list `httpx`/`httpcore`/`distro`, which the build no longer finds (the SDKs moved to `httpx2`). It is harmless, but worth tidying.

## Dev setup on this machine
- Linux venv at `~/.venvs/mnemosyne` (uv, Python 3.12). `scripts/dev.sh` and `build_linux.sh` look for `.venv/` in the repo, and `dev.sh` falls back to the system `python3`, so point `.venv` at it or follow the README.
- `cd frontend && npm ci` once per machine.

## Friction
- Most repo files are CRLF. Python `str.replace` edits need line-ending care; Edit-tool matches can fail on them.
- Two sessions built the same feature in parallel because `origin/main` was not checked first (2026-12-12).
