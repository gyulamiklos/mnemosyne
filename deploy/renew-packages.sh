#!/usr/bin/env bash
# On your own computer: takes the newest Python packages for the hub, tries the hub with them
# and writes their exact versions and hashes into requirements-hub.lock. If anything fails, the
# file stays as it was. The packages themselves are named in requirements-hub.txt.
# Needs uv. Takes some minutes. Usage: deploy/renew-packages.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
command -v uv >/dev/null || { echo "ERROR: uv is missing: https://docs.astral.sh/uv/" >&2; exit 1; }
SERVER=3.14 HERE=3.12       # Python of Ubuntu 26.04, and of this computer and Ubuntu 24.04
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

uv pip compile --quiet --universal --python-version "$HERE" --generate-hashes --only-binary :all: \
  --no-annotate --no-header --upgrade requirements-hub.txt -o "$work/packages"
# The hub reads the date from the first line (packages_old in hub/app.py).
{ echo "# Renewed $(date +%Y-%m-%d)"
  echo "# Written by deploy/renew-packages.sh; deploy/update.sh installs exactly this."
  cat "$work/packages"; } > "$work/lock"

for version in "$SERVER" "$HERE"; do
  echo "== Python $version"
  uv venv --quiet --python "$version" "$work/$version"
  uv pip install --quiet --python "$work/$version/bin/python" --only-binary :all: --require-hashes -r "$work/lock"
  mkdir "$work/app-$version"
  MNEMOSYNE_APP_DIR="$work/app-$version" "$work/$version/bin/python" -c 'import hub.app, hub.backup, hub.sealed'
done

echo "== The hub's tests with Python $SERVER"
# test_hub_local starts the hub with this computer's own packages, so it would say nothing here.
failed=0
cd tests
printf '%s\n' test_hub*.py | grep -v test_hub_local | xargs -P "$(( ($(nproc) + 1) / 2 ))" -I{} \
  env MNEMOSYNE_APP_DIR="$work/app-$SERVER" bash -c \
  'log=$1/$3.log; "$1/$2/bin/python" -m unittest "$3" > "$log" 2>&1 || { echo "FAILED: $3"; tail -n 15 "$log"; exit 1; }' \
  _ "$work" "$SERVER" {} || failed=1
[ $failed = 0 ] || { echo "ERROR: requirements-hub.lock was not changed" >&2; exit 1; }
cp "$work/lock" ../requirements-hub.lock
echo "requirements-hub.lock is renewed. Now install the hub again: docs/hub-server.md, Later"
