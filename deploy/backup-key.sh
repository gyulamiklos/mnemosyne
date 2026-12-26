#!/usr/bin/env bash
# On your own computer: makes the pair of keys for the backups. The server gets only
# public.asc, which can encrypt and not decrypt. Whoever loses secret.asc loses every backup.
# Usage: deploy/backup-key.sh <new folder>
set -euo pipefail
[ $# -eq 1 ] || { echo "usage: deploy/backup-key.sh <new folder>" >&2; exit 1; }
[ ! -e "$1" ] || { echo "ERROR: $1 is there already; a second key would not open the old backups" >&2; exit 1; }
umask 077
home=$(mktemp -d)
trap 'gpgconf --homedir "$home" --kill all 2>/dev/null || true; rm -rf "$home"' EXIT
gpg=(gpg --homedir "$home" --batch --quiet --pinentry-mode loopback --passphrase '')
"${gpg[@]}" --quick-generate-key "Mnemosyne hub backup" default default never 2>/dev/null
mkdir -p "$1"
"${gpg[@]}" --armor --export > "$1/public.asc"
"${gpg[@]}" --armor --export-secret-keys > "$1/secret.asc"
[ -s "$1/public.asc" ] && [ -s "$1/secret.asc" ] || { echo "ERROR: gpg made no key" >&2; exit 1; }
echo "$1/public.asc   for the server"
echo "$1/secret.asc   stays with you: put a copy into your password manager"
