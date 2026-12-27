#!/usr/bin/env bash
# Sends a consistent copy of the hub's data to the target in backup.conf and keeps 14 days.
# Every file is encrypted before it leaves, and sent once; hub/sealed.py says what lies there.
# The timer mnemosyne-hub-backup runs it every night, with `nightly`. By hand: sudo bash backup.sh
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"
KEEP_DAYS=14

need_root
need_open
load_env
if [ "${1:-}" = nightly ]; then
  read_target
  # Not a failure every night, which would hide a real one.
  if [ -z "$BACKUP_TARGET" ]; then say "No backup is set up: BACKUP_TARGET is empty in $HUB_ETC/backup.conf"; exit 0; fi
fi
load_target
[ -s "$BACKUP_PUBLIC_KEY" ] || die "$BACKUP_PUBLIC_KEY is missing: make the keys with deploy/backup-key.sh on your own computer"
if grep -q "PRIVATE KEY" "$BACKUP_PUBLIC_KEY"; then
  die "$BACKUP_PUBLIC_KEY holds the secret key, which must never be on the server: delete it and copy public.asc"
fi
chmod 644 "$BACKUP_PUBLIC_KEY"      # the hub's user encrypts with it; a copied file is often root's alone
take_lock

name=$(date -u +%Y-%m-%d_%H%M%S)
snapshot=$STAGING/snapshot sealed=$STAGING/sealed
empty=$(mktemp -d)
trap 'rm -rf "$snapshot" "$sealed" "$empty"' EXIT
rm -rf "$snapshot" "$sealed"      # left behind if the power failed
seal() { hub_python "$HUB_APP/current" -m hub.sealed "$@"; }

say "Copying the database and the files it names"
hub_python "$HUB_APP/current" -m hub.backup snapshot "$snapshot"

own=$HUB_STATE/backup            # what the hub's user keeps for the backups
if [ ! -d "$own" ]; then
  mkdir -m 700 "$own"
  if [ "$(id -u)" = 0 ]; then chown "$HUB_USER:$HUB_USER" "$own"; fi
fi
seal plan "$snapshot" "$sealed" "$BACKUP_PUBLIC_KEY" "$own/names.key"

mkdir "$empty/objects"
rsync --timeout=600 -r "$empty/" "$BACKUP_TARGET/"      # makes the folders the first time
listing=$(target_listing)
objects=$(rsync --timeout=600 --list-only -r --include=/objects/ --include='/objects/*.gpg' --exclude='*' "$BACKUP_TARGET/")
objects=$(awk '{print $NF}' <<< "$objects" | sed -nE 's,^objects/([0-9a-f]{64})\.gpg$,\1,p')
say "Sending $name"
printf '%s\n' "$objects" > "$sealed/have"
chmod 644 "$sealed/have"
while :; do
  code=0
  seal next "$sealed" "$BACKUP_PUBLIC_KEY" "$sealed/have" || code=$?
  [ $code = 3 ] && break            # nothing is left
  [ $code = 0 ] || die "the files could not be encrypted"
  rsync --timeout=600 -rt --remove-source-files "$sealed/objects/" "$BACKUP_TARGET/objects/"
done
rsync --timeout=600 -rt --exclude=/COMPLETE "$sealed/last/" "$BACKUP_TARGET/$name/"
# The mark comes last: without it a backup is unfinished, and restore.sh ignores it.
rsync --timeout=600 -t "$sealed/last/COMPLETE" "$BACKUP_TARGET/$name/COMPLETE"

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

# Then the files no backup names any more. If one list cannot be read, this stops here.
mkdir "$sealed/marks"
rsync --timeout=600 -r --include='/*/' --include='/*/COMPLETE' --exclude='*' "$BACKUP_TARGET/" "$sealed/marks/"
[ -s "$sealed/marks/$name/COMPLETE" ] || die "the new backup's list did not come back; no file was deleted"
listing=$(target_listing)
while read -r found; do
  [ -z "$found" ] || [ -s "$sealed/marks/$found/COMPLETE" ] || die "the list of $found did not come back; no file was deleted"
done <<< "$(complete_backups "$listing")"
cat "$sealed"/marks/*/COMPLETE | sort -u > "$sealed/needed"
unneeded=$(comm -23 <(sort -u <<< "$objects" | sed '/^$/d') "$sealed/needed")
if [ -n "$unneeded" ]; then
  say "Deleting $(wc -l <<< "$unneeded") files no backup needs"
  sed 's,.*,/objects/&.gpg,' <<< "$unneeded" > "$sealed/unneeded"
  rsync --timeout=600 -r --delete --include=/objects/ --include-from="$sealed/unneeded" --exclude='*' "$empty/" "$BACKUP_TARGET/"
fi
say "Backup $name is complete"
