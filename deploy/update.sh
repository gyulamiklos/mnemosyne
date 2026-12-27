#!/usr/bin/env bash
# Installs the version this script came with and starts it. If it does not answer, the
# version before runs again. Usage, in the unpacked folder: sudo bash deploy/update.sh
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
. "$here/common.sh"
source_folder=$(dirname "$here")

need_root
need_open
load_env
umask 022
[ -f "$source_folder/hub/dist/hub.html" ] || die "hub/dist is missing; make the archive with deploy/pack.sh"
take_lock

previous=$(readlink -f "$HUB_APP/current" 2>/dev/null || true)
[ -d "$previous" ] || previous=""
# Run from the installed copy, there is nothing new to install.
[ "$source_folder" != "$previous" ] || die "this is the running version; run the script from the newly unpacked folder"
release=$HUB_APP/releases/$(date -u +%Y-%m-%d_%H%M%S)
before=$STAGING/before-update.db
switching=0 installed=0

schema() {
  (cd / && as_hub "$previous/venv/bin/python" -c \
    'import sqlite3, sys; print(sqlite3.connect(sys.argv[1]).execute("PRAGMA user_version").fetchone()[0])' "$1")
}

finish() {
  local code=$?
  set +e
  [ $installed = 1 ] && exit $code
  # Interrupted (Ctrl+C, a lost connection) the code can be 0 all the same. Nothing may stop the way back.
  trap '' HUP INT TERM PIPE
  [ $code = 0 ] && code=1
  if [ $switching = 1 ]; then
    systemctl stop "$SERVICE"
    if [ -n "$previous" ]; then
      say "Going back to the version before"
      ln -sfn "$previous" "$HUB_APP/current"
      # The old version cannot read a newer schema. Otherwise the database stays as it is.
      if [ -f "$before" ] && [ "$(schema "$before")" != "$(schema "$HUB_DATA_DIR/hub.db")" ]; then
        rm -f "$HUB_DATA_DIR/hub.db-wal" "$HUB_DATA_DIR/hub.db-shm"
        as_hub mv -f "$before" "$HUB_DATA_DIR/hub.db"      # not cp: on a full disk that leaves half a file
      fi
      systemctl start "$SERVICE"
      healthy && say "The version before answers again" \
        || echo "ERROR: the version before does not answer either. See: $LOOK" >&2
    else
      rm -f "$HUB_APP/current"
    fi
  fi
  rm -rf "$release" "$before" "$before".part*
  exit $code
}
trap finish EXIT

say "Installing into $release"
mkdir -p "$release"
cp -r "$source_folder/hub" "$source_folder/backend" "$source_folder/deploy" "$source_folder/requirements-hub.lock" "$release/"
python3 -m venv "$release/venv"
"$release/venv/bin/python" -m pip install --quiet --disable-pip-version-check --only-binary=:all: \
  --require-hashes -r "$release/requirements-hub.lock"
cp "$release/requirements-hub.lock" "$release/venv/"      # says what is installed here, and from when
# Loading the handlers opens an empty project, so they get a folder that goes away again.
hub_python "$release" -c 'import pathlib, tempfile, hub.app, hub.backup
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
    hub.app.desktop.load(pathlib.Path(folder))' || die "the new version does not load; the running one was not touched"

rm -f "$before" "$before".part*      # left behind if the power failed
switching=1
if [ -n "$previous" ]; then
  systemctl stop "$SERVICE"
  # The name says that the copy is whole: `finish` puts it in place of the data.
  if [ -f "$HUB_DATA_DIR/hub.db" ]; then
    hub_python "$previous" -m hub.backup database "$before.part"
    as_hub mv "$before.part" "$before"
  fi
fi
ln -sfn "$release" "$HUB_APP/current"
systemctl start "$SERVICE"
healthy || die "the new version does not answer. See: $LOOK"
installed=1
rm -f "$before"

for folder in "$HUB_APP"/releases/*; do
  [ "$folder" = "$release" ] || [ "$folder" = "$previous" ] || rm -rf "$folder"
done
say "The new version answers"
