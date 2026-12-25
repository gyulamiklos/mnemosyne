#!/usr/bin/env bash
# Sends a consistent copy of the hub's data to the target in backup.conf and keeps 14 days.
# Every backup is a whole folder; files that did not change are hard links to the one before.
# The timer mnemosyne-hub-backup runs it every night. By hand: sudo bash backup.sh
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"
KEEP_DAYS=14

need_root
load_env
load_target
take_lock

name=$(date -u +%Y-%m-%d_%H%M%S)
snapshot=$STAGING/snapshot
empty=$(mktemp -d)
trap 'rm -rf "$snapshot" "$empty"' EXIT
rm -rf "$snapshot"      # left behind if the power failed

say "Copying the database and the files it names"
hub_python "$HUB_APP/current" -m hub.backup snapshot "$snapshot"

rsync --timeout=600 -r "$empty/" "$BACKUP_TARGET/"      # makes the folder the first time
listing=$(target_listing)
last=$(complete_backups "$listing" | tail -n 1)
say "Sending $name${last:+ (what changed since $last)}"
rsync --timeout=600 -rt ${last:+"--link-dest=../$last"} "$snapshot/" "$BACKUP_TARGET/$name/"
# The mark comes last: without it a backup is unfinished, and restore.sh ignores it.
touch "$empty/COMPLETE"
rsync --timeout=600 -t "$empty/COMPLETE" "$BACKUP_TARGET/$name/COMPLETE"
rm "$empty/COMPLETE"

# Only now that a new one is complete may old ones go.
oldest=$(date -u -d "-$((KEEP_DAYS - 1)) days" +%Y-%m-%d)
old=()
while read -r found; do
  [[ -n "$found" && "${found%_*}" < "$oldest" ]] && old+=("--include=/$found/***")
done <<< "$(all_backups "$listing")"
if [ ${#old[@]} -gt 0 ]; then
  say "Deleting ${#old[@]} older than $KEEP_DAYS days"
  rsync --timeout=600 -r --delete "${old[@]}" --exclude='*' "$empty/" "$BACKUP_TARGET/"
fi
say "Backup $name is complete"
