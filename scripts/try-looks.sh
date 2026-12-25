#!/usr/bin/env bash
# Try the looks: starts the backend and Vite on free ports and stops both on Ctrl+C.
#
# Usage:
#   scripts/try-looks.sh                      the invented family (made on the first start)
#   scripts/try-looks.sh --project <folder>   a copy of a project folder; the original is only read
#
# Everything lives in ${XDG_CACHE_HOME:-~/.cache}/mnemosyne-try, never in the repository.
# The copy is made again at every start, so changes made in it are lost.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
BASE="${MNEMOSYNE_TRY_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/mnemosyne-try}"

PY=python3
for p in "$HOME/.venvs/mnemosyne/bin/python" "$ROOT/.venv/bin/python"; do [ -x "$p" ] && PY=$p; done
[ -d frontend/node_modules ] || { echo "try-looks: run 'npm ci' in frontend first" >&2; exit 1; }

project=""
case "${1:-}" in
  "") ;;
  --project) project="${2:?usage: scripts/try-looks.sh --project <folder>}" ;;
  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac

if [ -n "$project" ]; then
  [ -f "$project/photo_organizer.db" ] || { echo "try-looks: no photo_organizer.db in $project" >&2; exit 1; }
  project="$(cd "$project" && pwd)"
  APP="$BASE/copy"
  dest="$APP/projects/$(basename "$project")"
  case "$dest/" in "$project"/*) echo "try-looks: the copy would land inside the original" >&2; exit 1 ;; esac
  case "$project/" in "$APP"/*) echo "try-looks: this is already the copy" >&2; exit 1 ;; esac
  rm -rf "$APP"
  mkdir -p "$APP/projects"
  echo "Copying $project"
  # With its -wal and -shm files: the database alone is an old state (see CLAUDE.md).
  cp -a "$project" "$dest"
else
  APP="$BASE/sample"
  if [ ! -f "$APP/projects/minta_csalad/photo_organizer.db" ]; then
    echo "Making the invented family, about a minute"
    "$PY" scripts/sample_archive.py "$APP"
  fi
fi

# The mock-up of the hub reads the same family from files that are not in git.
if [ ! -f frontend/mockup/data/family.json ]; then
  echo "Making the pictures of the hub mock-up, about a minute"
  "$PY" scripts/sample_archive.py --web frontend/mockup/data
fi

free_port() { "$PY" -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
api=$(free_port)
web=$(free_port)

pids=()
stop() {
  trap - EXIT INT TERM
  [ ${#pids[@]} -eq 0 ] || kill "${pids[@]}" 2>/dev/null || true
  wait 2>/dev/null || true
  echo "Stopped."
}
trap stop EXIT
trap 'exit 0' INT TERM

MNEMOSYNE_APP_DIR="$APP" "$PY" -m uvicorn backend.main:app --host 127.0.0.1 --port "$api" > "$BASE/backend.log" 2>&1 &
pids+=($!)
# node itself and not npx, so that the id is the one of the server
(cd frontend && MNEMOSYNE_BACKEND="http://127.0.0.1:$api" exec node node_modules/vite/bin/vite.js \
  --host 127.0.0.1 --port "$web" --strictPort) > "$BASE/frontend.log" 2>&1 &
pids+=($!)

answers() { curl -fsS -o /dev/null --max-time 2 "$1" 2>/dev/null; }
for _ in $(seq 240); do
  for pid in "${pids[@]}"; do
    kill -0 "$pid" 2>/dev/null || { echo "try-looks: a server did not start:" >&2; tail -20 "$BASE/backend.log" "$BASE/frontend.log" >&2; exit 1; }
  done
  if answers "http://127.0.0.1:$web/api/projects"; then ready=1; break; fi
  sleep 0.5
done
[ "${ready:-}" ] || { echo "try-looks: no answer after two minutes, see $BASE/*.log" >&2; exit 1; }

echo
echo "  Open      http://127.0.0.1:$web"
echo "  Hub       http://127.0.0.1:$web/mockup.html   (mock-up)"
echo "  Backend   http://127.0.0.1:$api"
echo "  Data      $APP"
echo
echo "Style, dark and light are in the settings menu. Ctrl+C stops everything."
wait -n || true
echo "try-looks: a server stopped, see $BASE/*.log" >&2
exit 1
