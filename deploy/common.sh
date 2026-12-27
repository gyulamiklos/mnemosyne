# Shared by the other scripts here; not run on its own.
#
#   /opt/mnemosyne-hub/releases/<time>/   one installed version with its own Python packages
#   /opt/mnemosyne-hub/current            link to the version that runs
#   /var/lib/mnemosyne-hub.luks           the encrypted disk, see disk.sh
#   /var/lib/mnemosyne-hub/               where it is mounted; an empty, barred folder while it is locked
#   /var/lib/mnemosyne-hub/data/          the hub's data, readable by the hub only
#   /etc/mnemosyne-hub/                   hub.env, backup.conf, the keys for the backup

# The tests put these somewhere else. sudo does not pass them on.
HUB_APP=${HUB_APP:-/opt/mnemosyne-hub}
HUB_STATE=${HUB_STATE:-/var/lib/mnemosyne-hub}
HUB_ETC=${HUB_ETC:-/etc/mnemosyne-hub}
HUB_USER=mnemosyne-hub
SERVICE=mnemosyne-hub
HEALTH_SECONDS=${HEALTH_SECONDS:-30}
HUB_IMAGE=${HUB_IMAGE:-/var/lib/mnemosyne-hub.luks}
HUB_MAPPER=mnemosyne-hub
HUB_HEADER=${HUB_HEADER:-/root/mnemosyne-hub-disk-header.img}      # to be taken off the server, see disk.sh
LOOK="journalctl -u $SERVICE --namespace=+$SERVICE -n 50"           # the hub's own journal and what systemd says of it
BACKUP_PUBLIC_KEY=$HUB_ETC/backup-public.asc
STAGING=$HUB_STATE/staging      # belongs to the hub's user, on the same disk as the data

say() { printf '== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

need_root() {
  [ "$(id -u)" = 0 ] || [ "$HUB_APP" != /opt/mnemosyne-hub ] || die "run this with sudo"
}

# The tests use a plain folder.
need_open() {
  [ "$HUB_STATE" != /var/lib/mnemosyne-hub ] || mountpoint -q "$HUB_STATE" \
    || die "the encrypted disk is locked; run: sudo hub-unlock"
}

# As the hub's user: a file root makes next to hub.db could lock the hub out of it.
as_hub() {
  if [ "$(id -u)" = 0 ]; then runuser -u "$HUB_USER" -- "$@"; else "$@"; fi
}

# hub_python <release folder> <arguments>
hub_python() {
  # Not called `release`: interrupted in here, a script's way back would see this folder as its own.
  local version_folder=$1; shift
  (cd "$version_folder" && as_hub venv/bin/python "$@")
}

load_env() {
  [ -f "$HUB_ETC/hub.env" ] || die "$HUB_ETC/hub.env is missing; run setup.sh first"
  set -a; . "$HUB_ETC/hub.env"; set +a
}

# Backup, update and restore never overlap.
take_lock() {
  exec 9> "$HUB_STATE/lock"
  flock -w "${1:-600}" 9 || die "another backup, update or restore is still running"
}

healthy() {
  local end=$((SECONDS + HEALTH_SECONDS))
  while [ $SECONDS -lt $end ]; do
    [ "$(curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:${HUB_PORT:-8100}/healthz" 2>/dev/null)" = ok ] && return 0
    sleep 0.5
  done
  return 1
}

# --- the backup's target -------------------------------------------------------------
# Everything goes through rsync, so the storage box needs no shell and a folder works too.

read_target() {
  [ -f "$HUB_ETC/backup.conf" ] || die "$HUB_ETC/backup.conf is missing; run setup.sh first"
  BACKUP_TARGET="" BACKUP_SSH_PORT=22
  . "$HUB_ETC/backup.conf"
}

load_target() {
  read_target
  [ -n "$BACKUP_TARGET" ] || die "no backup is set up: BACKUP_TARGET is empty in $HUB_ETC/backup.conf"
  BACKUP_TARGET=${BACKUP_TARGET%/}
  export RSYNC_RSH="ssh -p $BACKUP_SSH_PORT -i $HUB_ETC/backup_key -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=30 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$HUB_ETC/known_hosts"
}

NAME='[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}'

# All backups, also unfinished ones / only those with the COMPLETE mark. Oldest first.
target_listing() {
  rsync --timeout=600 --list-only -r --include='/*/' --include='/*/COMPLETE' --exclude='*' "$BACKUP_TARGET/"
}
all_backups() { awk '{print $NF}' <<< "$1" | { grep -Ex "$NAME" || true; } | sort; }
complete_backups() { awk '{print $NF}' <<< "$1" | { grep -Ex "$NAME/COMPLETE" || true; } | cut -d/ -f1 | sort; }
