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
1. Once per clone: `git config core.hooksPath .githooks`; once per machine: `cd frontend && npm ci`.

## Friction
- (none yet; one line each: what was slow or failed repeatedly, how often)
