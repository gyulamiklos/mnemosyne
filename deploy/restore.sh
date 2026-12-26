#!/usr/bin/env bash
# Puts a backup in place of the hub's data. The data it replaces is kept next to it.
#   sudo bash restore.sh            lists the backups
#   sudo bash restore.sh latest     or a name from the list; then paste secret.asc of the
#                                   backup key, or give it on standard input
# The secret key is kept in memory only, and is gone when the script ends.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

need_root
need_open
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
fetched=$STAGING/restored sealed=$STAGING/sealed
keys=$(mktemp -d -p /dev/shm)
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
  gpgconf --homedir "$keys" --kill all 2>/dev/null
  rm -rf "$fetched" "$sealed" "$keys"
  exit $code
}
trap finish EXIT

if [ -t 0 ]; then echo "Paste the whole of secret.asc, to its last line:"; fi
if [ "$(id -u)" = 0 ]; then chown "$HUB_USER:$HUB_USER" "$keys"; fi
sed '/^-----END PGP PRIVATE KEY BLOCK-----/q' | as_hub gpg --homedir "$keys" --batch --quiet --import \
  || die "this is not the secret key of the backups; nothing was changed"

say "Fetching $name"
rm -rf "$fetched" "$sealed"
as_hub mkdir -m 700 "$fetched" "$sealed" "$sealed/objects"
rsync --timeout=600 -rt "$BACKUP_TARGET/$name/" "$sealed/"
[ -s "$sealed/COMPLETE" ] && ! grep -qvxE '[0-9a-f]{64}' "$sealed/COMPLETE" \
  || die "this backup is damaged: its list is not one; nothing was changed. Try an older one"
sed 's/$/.gpg/' "$sealed/COMPLETE" > "$sealed/names"
rsync --timeout=600 -t --files-from="$sealed/names" "$BACKUP_TARGET/objects/" "$sealed/objects/" \
  || die "this backup is damaged: files are missing; nothing was changed. Try an older one"
if [ "$(id -u)" = 0 ]; then chown -R "$HUB_USER:$HUB_USER" "$sealed"; fi
say "Decrypting"
hub_python "$HUB_APP/current" -m hub.sealed open "$sealed" "$keys" "$fetched" \
  || die "this backup is damaged or was made with another key; nothing was changed"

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
