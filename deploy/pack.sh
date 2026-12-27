#!/usr/bin/env bash
# On your own computer: builds the page for relatives and packs what the server needs.
# Usage: deploy/pack.sh [file]      default: mnemosyne-hub.tar.gz in the repository's folder
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
out=${1:-mnemosyne-hub.tar.gz}
(cd frontend && npm run build:hub --silent)
tar -czf "$out" --exclude=__pycache__ --transform='s,^,mnemosyne-hub/,' hub backend deploy requirements-hub.lock
echo "$out"
