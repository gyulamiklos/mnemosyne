#!/usr/bin/env bash
# The encrypted disk: one file on the server's disk that holds everything the hub stores.
# The passphrase is nowhere on the server, so after a restart the hub waits for hub-unlock.
#   sudo bash disk.sh create     asks for a new passphrase; what the hub has already moves in
#   sudo hub-unlock              after a restart
#   sudo hub-lock                closes it again
#   sudo bash disk.sh passphrase another passphrase
#   sudo bash disk.sh header     a copy of the header, without which no passphrase opens the disk
# Without a terminal the passphrase is read from standard input.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"
LEAVE_GB=8            # for the system, its updates and two versions of the hub
SMALLEST_GB=5
SHORTEST=14

need_root

ask() {   # ask <question> -> $answer
  if [ -t 0 ]; then read -rsp "$1: " answer; echo >&2; else IFS= read -r answer || true; fi
}

ask_new() {
  ask "New passphrase for the encrypted disk, at least $SHORTEST characters"
  [ ${#answer} -ge $SHORTEST ] || die "the passphrase needs at least $SHORTEST characters"
  if [ -t 0 ]; then
    local first=$answer
    ask "The same once more"
    [ "$answer" = "$first" ] || die "the two are not the same"
  fi
}

open_disk() {   # open_disk <image>, with the passphrase in $answer
  printf %s "$answer" | cryptsetup open --type luks2 --key-file - "$1" "$HUB_MAPPER"
}

# A folder nobody can write to, root included, so nothing lands beside the encrypted disk.
bar_folder() { chmod 000 "$HUB_STATE"; chattr +i "$HUB_STATE"; }

mount_disk() { mount -o nodev,nosuid,noexec "/dev/mapper/$HUB_MAPPER" "$1"; }

create() {
  [ ! -e "$HUB_IMAGE" ] || die "there is an encrypted disk already: $HUB_IMAGE"
  local free size new=$HUB_IMAGE.new inside
  free=$(( $(df --output=avail -B1 "$(dirname "$HUB_IMAGE")" | tail -n 1) / 2**30 ))
  size=${HUB_DISK_GB:-$((free - LEAVE_GB))}
  [[ "$size" =~ ^[0-9]+$ ]] && [ "$size" -ge $SMALLEST_GB ] && [ "$size" -lt "$free" ] \
    || die "an encrypted disk of $size GB is not possible: $free GB are free, and it needs at least $SMALLEST_GB"
  ask_new

  inside=$(mktemp -d)
  undo() {
    local code=$?
    set +e
    mountpoint -q "$inside" && umount "$inside"
    [ -e "/dev/mapper/$HUB_MAPPER" ] && cryptsetup close "$HUB_MAPPER"
    rm -f "$new"
    rmdir "$inside"
    exit $code
  }
  trap undo EXIT
  say "Making an encrypted disk of $size GB"
  rm -f "$new"
  # All of its room is taken now. Otherwise the server's disk could fill up under it.
  (umask 077; fallocate -l "${size}G" "$new")
  printf %s "$answer" | cryptsetup luksFormat --type luks2 --batch-mode --key-file - "$new"
  open_disk "$new"
  mkfs.ext4 -q -m 0 "/dev/mapper/$HUB_MAPPER"
  mount_disk "$inside"
  if [ -d "$HUB_STATE" ] && [ -n "$(ls -A "$HUB_STATE")" ]; then
    say "Moving in what the hub has"
    systemctl stop "$SERVICE"
    cp -a "$HUB_STATE/." "$inside/"
    diff -r "$HUB_STATE" "$inside" --exclude=lost+found >/dev/null || die "the copy is not the same; nothing was changed"
  fi
  umount "$inside"
  rmdir "$inside"
  mv "$new" "$HUB_IMAGE"
  trap - EXIT

  mkdir -p "$HUB_STATE"
  chattr -i "$HUB_STATE"        # barred already, if there was an encrypted disk before
  find "$HUB_STATE" -mindepth 1 -delete
  bar_folder
  mount_disk "$HUB_STATE"
  chmod 755 "$HUB_STATE"
  say "The encrypted disk is open"
  header || echo "WARNING: no copy of the disk's header was made; try: sudo bash disk.sh header" >&2
}

# A few damaged megabytes at the start of the file would lock everybody out for good.
header() {
  [ -e "$HUB_IMAGE" ] || die "there is no encrypted disk yet; run setup.sh"
  rm -f "$HUB_HEADER.new"
  (umask 077; cryptsetup luksHeaderBackup "$HUB_IMAGE" --header-backup-file "$HUB_HEADER.new") || return 1
  mv -f "$HUB_HEADER.new" "$HUB_HEADER"
  say "A copy of the disk's header: $HUB_HEADER"
  echo "Copy it to your own computer, keep it with the passphrase, then delete it here."
}

unlock() {
  [ -e "$HUB_IMAGE" ] || die "there is no encrypted disk yet; run setup.sh"
  if ! mountpoint -q "$HUB_STATE"; then
    if [ ! -e "/dev/mapper/$HUB_MAPPER" ]; then
      ask "Passphrase of the encrypted disk"
      open_disk "$HUB_IMAGE" || die "the disk stays closed"
    fi
    fsck.ext4 -p "/dev/mapper/$HUB_MAPPER" >/dev/null || [ $? -le 1 ] || die "the disk's file system is damaged; see: fsck.ext4 /dev/mapper/$HUB_MAPPER"
    mount_disk "$HUB_STATE"
  fi
  load_env
  systemctl start "$SERVICE"
  healthy || die "the disk is open, but the hub does not answer. See: $LOOK"
  say "The hub is open"
}

lock() {
  if mountpoint -q "$HUB_STATE"; then
    take_lock 60                  # not under a running backup
    exec 9>&-
    systemctl stop "$SERVICE"
    umount "$HUB_STATE"
  fi
  if [ -e "/dev/mapper/$HUB_MAPPER" ]; then cryptsetup close "$HUB_MAPPER"; fi
  say "The hub is closed. Open it with: sudo hub-unlock"
}

passphrase() {
  local old
  ask "Passphrase of the encrypted disk"
  old=$answer
  printf %s "$old" | cryptsetup open --test-passphrase --type luks2 --key-file - "$HUB_IMAGE" || die "nothing was changed"
  ask_new
  # In memory only; cryptsetup takes the second one from a file.
  printf %s "$old" | cryptsetup luksChangeKey --key-file - "$HUB_IMAGE" <(printf %s "$answer")
  say "The passphrase is changed"
  header || die "the passphrase is changed, but no new copy of the disk's header was made"
  echo "Delete the copies you had before: with one of them the old passphrase opens the disk."
}

case "${1:-}" in
  create|unlock|lock|passphrase|header) "$1" ;;
  *) die "usage: disk.sh create | unlock | lock | passphrase | header" ;;
esac
