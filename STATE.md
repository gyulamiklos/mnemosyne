# State

Updated: 2026-12-12. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS), shipped by one developer from `main`; a push is a release.

## Now
- Working setup for agentic coding added: `scripts/check.sh`, `.githooks/`, `.claude/guard.json`, `docs/traps.md` (moved out of `CLAUDE.md`), `DESIGN.md`, this file.
- Last feature commit on `main`: share profiles (2026-08-25).

## Open branches and PRs
- `feat/ai-assistant` (local and on origin): fully merged into `main`, 0 commits ahead. Safe to delete when the user says so.

## Blocked / waiting on
- (none)

## Next step
1. Implement `docs/specs/2026-12-12-library-roots.md` task by task, in a fresh session. Task 1 (stop deleting missing images) first: until it lands, opening a project whose photo folders are not reachable (another OS, an unplugged drive) deletes those images, their faces and emptied named clusters at startup.
2. Until task 1 lands: on Linux run the app only against a scratchpad copy (`MNEMOSYNE_APP_DIR=…`); import only the app's own ZIP exports with photos.
3. Linux dev setup: venv at `~/.venvs/mnemosyne` (uv-managed Python 3.12, outside the repo so it does not clash with the Windows `.venv`); `cd frontend && npm ci` once per machine.

## Friction
- (none yet; one line each: what was slow or failed repeatedly, how often)
