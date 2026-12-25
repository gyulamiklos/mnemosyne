#!/usr/bin/env bash
# Puts a backup in place of the hub's data. The data it replaces is kept next to it.
#   sudo bash restore.sh            lists the backups
#   sudo bash restore.sh latest     or a name from the list
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

need_root
load_env
load_target

listing=$(target_listing) || die "the backup's target does not answer"
if [ $# -ne 1 ]; then
  complete_backups "$listing"
  echo "Restore one with: restore.sh <name>, or restore.sh latest"
  exit 0
fi
if [ "$1" = latest ]; then name=$(complete_backups "$listing" | tail -n 1); else name=$1; fi
[ -n "$name" ] || die "there is no complete backup"
complete_backups "$listing" | grep -Fxq -- "$name" || die "no complete backup is called $name"

take_lock
fetched=$STAGING/restored
kept=$HUB_STATE/data.before-$(date -u +%Y-%m-%d_%H%M%S)
swapping=0

finish() {
  local code=$?
  set +e
  if [ $swapping = 1 ]; then
    say "Going back to the data from before"
    systemctl stop "$SERVICE"
    [ -d "$kept" ] && rm -rf "$HUB_DATA_DIR" && mv "$kept" "$HUB_DATA_DIR"
    systemctl start "$SERVICE"
    healthy && say "The hub answers again, with the data from before" \
      || echo "ERROR: the hub does not answer. See: journalctl -u $SERVICE -n 50" >&2
  fi
  rm -rf "$fetched"
  exit $code
}
trap finish EXIT

say "Fetching $name"
rm -rf "$fetched"
as_hub mkdir -m 700 "$fetched"
rsync --timeout=600 -rt --chmod=D700,F600 --exclude=/COMPLETE "$BACKUP_TARGET/$name/" "$fetched/"
if [ "$(id -u)" = 0 ]; then chown -R "$HUB_USER:$HUB_USER" "$fetched"; fi

say "Checking every file"
hub_python "$HUB_APP/current" -m hub.backup check "$fetched" || die "this backup is damaged; nothing was changed. Try an older one"

swapping=1
systemctl stop "$SERVICE"
if [ -d "$HUB_DATA_DIR" ]; then mv "$HUB_DATA_DIR" "$kept"; fi
mv "$fetched" "$HUB_DATA_DIR"
systemctl start "$SERVICE"
healthy || die "the hub does not answer with the restored data"
swapping=0

say "Restored $name; the hub answers"
echo "The data from before is in $kept. Delete that folder when all is well."
echo "Links revoked and packages withdrawn after $name are BACK. Check the links in the app, and publish again."
