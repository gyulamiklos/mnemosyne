#!/usr/bin/env bash
# The family hub on this computer. The guide is docs/hub-local.md (Hungarian).
#
#   scripts/hub-local.sh                  starts it, for this computer only; Ctrl+C stops it
#   scripts/hub-local.sh --wifi           for the phones on the home network too (--wifi=<address> chooses which)
#   scripts/hub-local.sh --demo [--wifi]  a hub with an invented family, thrown away at the end
#   scripts/hub-local.sh copy [folder]    a checked copy of everything, also while the hub runs
#   scripts/hub-local.sh restore <copy>   puts a copy back; what was there is kept beside it
#   scripts/hub-local.sh admin <...>      accounts, forgotten passwords, a new key: see hub/admin.py
#
# The data is in ${XDG_DATA_HOME:-~/.local/share}/mnemosyne-hub (or $MNEMOSYNE_HUB_DIR), never in the
# repository. HUB_PORT changes the port (8100).
set -euo pipefail
umask 077
CALLED_FROM=$PWD
cd "$(dirname "$(readlink -f "$0")")/.."
ROOT=$PWD
BASE=${MNEMOSYNE_HUB_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mnemosyne-hub}
BASE=$(realpath -m "$BASE")
DATA=$BASE/data
PORT=${HUB_PORT:-8100}

PY=python3
for p in "$HOME/.venvs/mnemosyne/bin/python" "$ROOT/.venv/bin/python"; do [ -x "$p" ] && PY=$p; done

die() { echo "hub-local: $*" >&2; exit 1; }
usage() { sed -n '4,9p' "$0" | sed 's/^# \{0,3\}//'; }

case "$BASE/" in "$ROOT"/*) die "the hub's data must not be in the repository: $BASE" ;; esac

# Nothing here may open the desktop app's own projects; the hub sets the same folder itself.
hub_python() { HUB_DATA_DIR="$DATA" MNEMOSYNE_APP_DIR="$DATA/desktop" HUB_DEV_INSECURE=1 HUB_HOST=127.0.0.1 HUB_WIFI= "$PY" "$@"; }

# Two hubs on the same data would each delete what the other is just receiving.
take_lock() {
  mkdir -p "$BASE"
  exec 9> "$BASE/lock"
  flock -n 9 || die "a hub is running on this data already; stop it first (Ctrl+C in its window)"
}

# Not simply the default route's address: a VPN would answer with its own.
home_network() {
  command -v ip > /dev/null || die "say which address: --wifi=192.168.x.y"
  local found
  found=$(ip -4 -o route show table main default 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' | while read -r device; do
    case $device in wg*|tun*|tap*|ppp*|tailscale*|zt*|docker*|br-*|veth*|virbr*|vmnet*|vboxnet*) continue ;; esac
    ip -4 -o addr show dev "$device" scope global | sed -n 's/.* inet \([0-9.]*\).*/\1/p'
  done | head -n 1)
  [ -n "$found" ] || die "this computer is on no home network; or say which address: --wifi=192.168.x.y"
  echo "$found"
}

say_wifi_warning() {
  cat <<'TEXT'

  !! --wifi has no HTTPS: whoever is on the same network can read along, passwords and links
  !! included, and can open this address. Use it only on a home network you trust, never on a
  !! guest, café or office Wi-Fi. Choose a password that you use nowhere else.
TEXT
}

show_qr() { "$PY" -c 'import sys, segno; segno.make(sys.argv[1], error="m").terminal(compact=True)' "$1"; }

build_page() {
  [ -z "${HUB_PAGE_DIR:-}" ] || return 0
  if [ -f hub/dist/hub.html ] && [ -z "$(find frontend/src frontend/hub-public frontend/hub.html frontend/event.html -newer hub/dist/hub.html -print -quit)" ]; then return; fi
  [ -d frontend/node_modules ] || die "run 'npm ci' in frontend first"
  echo "Building the hub's page"
  # Readable as usual, because deploy/pack.sh sends the same files to a server.
  (umask 022; cd frontend && npm run build:hub --silent) > /dev/null
}

pid=""
stop() {
  trap - EXIT INT TERM HUP
  [ -z "$pid" ] || kill "$pid" 2>/dev/null || true
  wait 2>/dev/null || true
  [ -z "${scratch:-}" ] || rm -rf "$scratch"
  echo "Stopped."
}

# ── The commands ──────────────────────────────────────────────────────────────

demo() {
  scratch=$(mktemp -d)
  trap stop EXIT; trap 'exit 0' INT TERM HUP
  echo "Making a hub with the invented family; the first time takes a minute"
  HUB_WIFI=$wifi HUB_HOST=127.0.0.1 HUB_DEV_INSECURE=1 MNEMOSYNE_APP_DIR="$scratch/app" "$PY" scripts/hub_sample.py "$scratch/hub" > "$scratch/said" 2> "$scratch/log" &
  pid=$!
  until [ -s "$scratch/said" ]; do
    kill -0 "$pid" 2>/dev/null || { tail -20 "$scratch/log" >&2; die "the demo did not start"; }
    sleep 0.3
  done
  "$PY" - "$scratch/said" "$wifi" <<'PYTHON'
import json, sys, urllib.parse
said = json.load(open(sys.argv[1], encoding="utf-8"))
port = urllib.parse.urlsplit(said["address"]).port
address = f"http://{sys.argv[2] or '127.0.0.1'}:{port}"
print(f"""
  Open            {address}
  Administrator   {said['admin']}      (a photo of Dorka's waits for them)
  Editor          {said['editor']}
  Password        {said['password']}   (of both)
  Viewer          {address}{said['viewerLink']}
  Guest           {address}{said['eventLink']}
""")
with open(sys.argv[1] + ".address", "w") as out:
    out.write(address)
PYTHON
  if [ -n "$wifi" ]; then show_qr "$(cat "$scratch/said.address")"; say_wifi_warning; fi
  echo "Everything in it is invented and is deleted at the end. Ctrl+C stops it."
  wait "$pid" || true
  die "the hub stopped"
}

start() {
  take_lock
  if [ ! -d "$DATA" ]; then
    # Without this a data folder that a failed restore left aside would look like a first start.
    [ -z "$(find "$BASE" -maxdepth 1 -name 'data.*' -print -quit)" ] || die "there is no $DATA, but an earlier one beside it; rename the right one to 'data'"
    mkdir "$DATA"
  fi
  build_page
  local title="" key="" accounts branches
  accounts=$(hub_python -m hub.admin accounts)
  branches=$(hub_python -m hub.admin list)
  # Each is asked for until it is there, so a first start that was broken off goes on here.
  if [ -z "$branches" ]; then
    echo "A new hub, in $BASE"
    while [ -z "$title" ]; do read -rp "Name of the family tree: " title || die "nothing was entered"; done
  fi
  if ! grep -q '^administrator ' <<< "$accounts"; then
    echo "The first administrator. The password needs at least 8 characters."
    local name=""
    while [ -z "$name" ]; do read -rp "Your name, as you will sign in: " name || die "nothing was entered"; done
    until hub_python -m hub.admin administrator "$name"; do [ -t 0 ] || die "no administrator was made"; done
  fi
  if [ -n "$title" ]; then key=$(hub_python -m hub.admin create "$title" | sed -n 's/^Publisher key: *//p'); fi

  trap stop EXIT; trap 'exit 0' INT TERM HUP
  [ ! -f "$BASE/hub.log" ] || mv "$BASE/hub.log" "$BASE/hub.log.before"
  HUB_DATA_DIR="$DATA" HUB_PORT="$PORT" HUB_HOST=127.0.0.1 HUB_DEV_INSECURE=1 HUB_WIFI="$wifi" "$PY" -m hub > "$BASE/hub.log" 2>&1 &
  pid=$!
  local here="http://127.0.0.1:$PORT" address ready=""
  address=$here
  [ -z "$wifi" ] || address="http://$wifi:$PORT"
  for _ in $(seq 240); do
    if ! kill -0 "$pid" 2>/dev/null; then
      tail -5 "$BASE/hub.log" >&2
      [ -z "$key" ] || echo "Publisher key, shown only now: $key" >&2
      die "the hub did not start. If the port is taken: HUB_PORT=8101 scripts/hub-local.sh"
    fi
    if curl -fsS --noproxy '*' -o /dev/null --max-time 2 "$address/healthz" 2>/dev/null; then ready=1; break; fi
    sleep 0.25
  done
  if [ -z "$ready" ]; then
    [ -z "$key" ] || echo "Publisher key, shown only now: $key" >&2
    die "no answer after a minute, see $BASE/hub.log"
  fi

  echo
  echo "  Open               $address"
  echo "  Mnemosyne app      sign in at that address, ask for a connection code under Settings,"
  echo "                     and paste it into the app under Family hub"
  if [ -n "$key" ]; then
    echo "  Publisher key      $key"
    echo "                     Seldom needed: for links to a published branch. Keep it in your"
    echo "                     password manager: it is shown only now."
  fi
  echo "  Data               $BASE"
  if [ -n "$wifi" ]; then echo; show_qr "$address"; say_wifi_warning; else echo "  Phones             not reachable; start it with --wifi for them"; fi
  echo
  echo "Leave this window open. Ctrl+C stops the hub; everything stays."
  wait "$pid" || true
  tail -5 "$BASE/hub.log" >&2
  die "the hub stopped by itself, see $BASE/hub.log"
}

copy() {
  [ -f "$DATA/hub.db" ] || die "there is no hub in $BASE"
  local into=${1:-$BASE/copies} dest
  into=$(cd "$CALLED_FROM" && realpath -m "$into")
  case "$into/" in "$ROOT"/*) die "a copy holds the whole family; not into the repository" ;; "$DATA"/*) die "not into the hub's own data" ;; esac
  mkdir -p "$into"
  dest=$into/mnemosyne-hub-$(date +%Y-%m-%d_%H%M%S)
  [ ! -e "$dest" ] || die "$dest is there already"
  # Under its real name only once it is whole and every file of it has been read again.
  hub_python -m hub.backup snapshot "$dest.unfinished"
  hub_python -m hub.backup check "$dest.unfinished" || die "the copy is damaged; it is in $dest.unfinished"
  mv "$dest.unfinished" "$dest"
  echo "Copied to $dest"
  [ $# -gt 0 ] || echo "It is on the same disk. Against a broken disk, copy to another one: scripts/hub-local.sh copy /media/<disk>"
  echo "It is not encrypted: whoever has it can read everything on the hub."
}

restore() {
  local from fetched=$BASE/restoring kept
  from=$(cd "$CALLED_FROM" && realpath -m "$1")
  [ -d "$from" ] || die "there is no copy at $from"
  [ "$from" != "$DATA" ] || die "this is the hub's own data"
  take_lock
  rm -rf "$fetched"
  cp -r "$from" "$fetched"      # never links: the hub goes on working with these files
  hub_python -m hub.backup check "$fetched" || { rm -rf "$fetched"; die "this copy is damaged; nothing was changed"; }
  kept=$DATA.before-$(date +%Y-%m-%d_%H%M%S)
  if [ -d "$DATA" ]; then mv "$DATA" "$kept"; fi
  if ! mv "$fetched" "$DATA"; then
    [ ! -d "$kept" ] || mv "$kept" "$DATA"
    die "the copy could not be put in place; nothing was changed"
  fi
  echo "Restored $from"
  [ ! -d "$kept" ] || echo "What was there before is in $kept. Delete it when all is well."
  echo "Links and accounts are as they were in the copy: removed ones work again. Look through the members."
}

command=start wifi=""
case "${1:-}" in
  copy) shift; [ $# -le 1 ] || { usage; exit 2; }; copy "$@"; exit ;;
  restore) shift; [ $# -eq 1 ] || { usage; exit 2; }; restore "$1"; exit ;;
  admin) shift; [ -d "$DATA" ] || die "there is no hub in $BASE"; hub_python -m hub.admin "$@"; exit ;;
esac
for option in "$@"; do
  case $option in
    --demo) command=demo ;;
    --wifi) wifi=$(home_network) ;;
    --wifi=?*) wifi=${option#--wifi=} ;;
    *) usage; exit 2 ;;
  esac
done
$command
