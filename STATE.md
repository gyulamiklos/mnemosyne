# State

Updated: 2026-12-12. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS), shipped by one developer from `main`; a push is a release.

## Now
- Library roots (`docs/specs/2026-12-12-library-roots.md`) implemented, all 7 tasks committed locally, **not pushed**:
  - missing images are marked, not deleted;
  - images are a root plus a relative path, and each machine stores its own root locations in `config.json`;
  - Locate;
  - import and merge reference photos already on this machine, and rollback deletes only files the import created;
  - Linux build (`build_linux.sh`).
- Schema v21.
- Verified on scratchpad copies through the HTTP API, and with a packaged Linux build run in the scratchpad.

## Open branches and PRs
- `feat/ai-assistant` (local and on origin): fully merged into `main`, 0 commits ahead. Safe to delete when the user says so.

## Blocked / waiting on
- (none)

## Next step
1. Click through the new UI at 5173 (never tested in a browser):
   - the "folder not available" banner and Locate;
   - the Missing filter in the gallery, Recheck and Remove;
   - the Photo folders panel on the Scan tab;
   - the update modal on Linux, once a release with `Mnemosyne-linux.tar.gz` exists.
2. Install the Linux build for real: `./build_linux.sh` (default `~/.local/share/mnemosyne`). Then import the newest ZIP, and Locate the photo folders under the media folder.
3. Push only when the user decides; it publishes a Windows/macOS/Linux release. The CI Linux job (`ubuntu-24.04`, `Mnemosyne-linux.tar.gz`) has never run: watch the first run after the push. Linux self-update (`_LINUX_SCRIPT`) is verified locally against a fake release; a build made before it (an install from `build_linux.sh` at commit 8243f8f) reports `unsupported` and has to be rebuilt once.
4. `mnemosyne.spec` hidden imports list `httpx`/`httpcore`/`distro`, which the build no longer finds (the SDKs moved to `httpx2`). It is harmless, but tidy it with a Windows build at hand.

## Linux dev setup
- venv at `~/.venvs/mnemosyne` (uv-managed Python 3.12, outside the repo so it does not clash with the Windows `.venv`).
- `cd frontend && npm ci` once per machine.

## Friction
- Most repo files are CRLF. Python `str.replace` edits need line-ending care; Edit-tool matches can fail on them.
