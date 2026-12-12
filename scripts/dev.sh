#!/usr/bin/env bash
# Runs backend code against a scratch app directory, never against the repo's projects/.
#
# Importing anything from `backend` instantiates ProjectManager at module scope, which
# activates a project and migrates it. MNEMOSYNE_APP_DIR is read at import time, so this
# script sets it *before* Python starts.
#
# Usage:
#   scripts/dev.sh backend [uvicorn args]   # uvicorn --reload on :8000 (Vite proxies /api there)
#   scripts/dev.sh launcher                 # the packaged code path from source (built frontend needed)
#   scripts/dev.sh py <python args>         # any one-off script or import check
#   scripts/dev.sh copy <project-dir>       # copy a real project in, WAL files included
#   scripts/dev.sh where                    # print the app dir in use
#
# App dir: $MNEMOSYNE_APP_DIR if set, else ~/.cache/mnemosyne-dev. It must not be the repo root.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

APP_DIR="${MNEMOSYNE_APP_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/mnemosyne-dev}"
mkdir -p "$APP_DIR/projects"
APP_DIR="$(cd "$APP_DIR" && pwd)"
if [ "$APP_DIR" = "$ROOT" ]; then
  echo "dev.sh: refusing to run with MNEMOSYNE_APP_DIR = the repo root (real projects/)" >&2
  exit 1
fi
export MNEMOSYNE_APP_DIR="$APP_DIR"

PY=python3
[ -x "$ROOT/.venv/bin/python" ] && PY="$ROOT/.venv/bin/python"

cmd="${1:-}"; [ $# -gt 0 ] && shift
case "$cmd" in
  backend)  exec "$PY" -m uvicorn backend.main:app --reload --port 8000 "$@" ;;
  launcher) exec "$PY" launcher.py "$@" ;;
  py)       exec "$PY" "$@" ;;
  where)    echo "$APP_DIR" ;;
  copy)
    src="${1:?usage: scripts/dev.sh copy <project-dir>}"
    [ -d "$src" ] || { echo "dev.sh: not a directory: $src" >&2; exit 1; }
    # The DBs run in WAL mode: photo_organizer.db alone is a stale schema. Copy the whole
    # directory so the -wal and -shm files come along.
    dest="$APP_DIR/projects/$(basename "$src")"
    [ -e "$dest" ] && { echo "dev.sh: already exists, remove it first: $dest" >&2; exit 1; }
    cp -a "$src" "$dest"
    echo "copied to $dest"
    ls "$dest" | grep -E '\.db' || echo "dev.sh: warning: no .db file in $dest" >&2
    ;;
  *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
