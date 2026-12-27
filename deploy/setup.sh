#!/usr/bin/env bash
# Turns a fresh Ubuntu LTS server into a family hub. It can be run again at any time: it
# puts the system settings right and installs the version it came with.
# It does not change how you log in over SSH.
# Usage, in the unpacked folder: sudo bash deploy/setup.sh hub.example.com
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
. "$here/common.sh"
umask 022

need_root
if [ -e "$HUB_IMAGE" ]; then need_open; fi
[ $# -eq 1 ] || die "usage: sudo bash deploy/setup.sh hub.example.com"
domain=${1,,}
[[ "$domain" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] \
  || die "not a domain name: $1 (without https:// and without a slash)"
. /etc/os-release
[ "${ID:-}" = ubuntu ] && dpkg --compare-versions "${VERSION_ID:-0}" ge 24.04 \
  || die "this needs Ubuntu 24.04 LTS or newer"
[ -f "$here/../hub/dist/hub.html" ] || die "hub/dist is missing; make the archive with deploy/pack.sh"

say "Programs"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl gnupg python3-venv rsync openssh-client ufw unattended-upgrades cryptsetup-bin e2fsprogs gpg
# Caddy's own packages: Ubuntu's are older and get no regular security updates.
if [ ! -f /etc/apt/sources.list.d/caddy-stable.list ]; then
  work=$(mktemp -d)
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --batch --yes --dearmor -o "$work/key"
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o "$work/list"
  install -m 644 "$work/key" /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  install -m 644 "$work/list" /etc/apt/sources.list.d/caddy-stable.list
  rm -rf "$work"
  apt-get update -q
fi
apt-get install -y -q caddy

say "User, folders and settings"
id "$HUB_USER" >/dev/null 2>&1 \
  || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$HUB_USER"
install -d -m 755 "$HUB_APP" "$HUB_APP/releases" "$HUB_ETC"
if [ ! -f "$HUB_ETC/hub.env" ]; then
  cat > "$HUB_ETC/hub.env" <<'ENV'
# Settings of the hub. After a change: sudo systemctl restart mnemosyne-hub
# (after a change of HUB_PORT run setup.sh again, because Caddy has to know it).
HUB_DATA_DIR=/var/lib/mnemosyne-hub/data
HUB_PORT=8100
# Below this much free disk no photo is taken, so that the server itself keeps working.
HUB_MIN_FREE_MB=2048
ENV
fi
if [ ! -f "$HUB_ETC/backup.conf" ]; then
  cat > "$HUB_ETC/backup.conf" <<'CONF'
# Where the nightly backup goes: user@host:folder. Empty means there is no backup.
BACKUP_TARGET=""
BACKUP_SSH_PORT=23
CONF
fi
chmod 600 "$HUB_ETC/backup.conf"
[ -f "$HUB_ETC/backup_key" ] || ssh-keygen -q -t ed25519 -N '' -C mnemosyne-hub-backup -f "$HUB_ETC/backup_key"
load_env

say "Services"
install -m 644 "$here"/mnemosyne-hub.service "$here"/mnemosyne-hub-backup.service \
  "$here"/mnemosyne-hub-backup.timer "$here"/mnemosyne-hub-visits.service "$here"/mnemosyne-hub-visits.timer \
  /etc/systemd/system/
install -m 644 "$here"/journald@mnemosyne-hub.conf /etc/systemd/
cat > /usr/local/bin/hub-admin <<'ADMIN'
#!/usr/bin/env bash
# python3 -m hub.admin with the hub's settings, as the hub's user. See docs/hub-server.md
set -euo pipefail
. /opt/mnemosyne-hub/current/deploy/common.sh
need_root
load_env
hub_python "$HUB_APP/current" -m hub.admin "$@"
ADMIN
cat > /usr/local/bin/hub-unlock <<'UNLOCK'
#!/usr/bin/env bash
# Opens the encrypted disk after a restart and starts the hub. See docs/hub-server.md
exec bash /opt/mnemosyne-hub/current/deploy/disk.sh unlock
UNLOCK
cat > /usr/local/bin/hub-lock <<'LOCK'
#!/usr/bin/env bash
# Stops the hub and closes the encrypted disk
exec bash /opt/mnemosyne-hub/current/deploy/disk.sh lock
LOCK
chmod 755 /usr/local/bin/hub-admin /usr/local/bin/hub-unlock /usr/local/bin/hub-lock
systemctl daemon-reload
systemctl enable --quiet "$SERVICE"

say "Automatic security updates"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT
cat > /etc/apt/apt.conf.d/52mnemosyne-hub <<'APT'
// Caddy's packages too. No restart by itself: the hub would stay closed until somebody
// unlocks its disk. The administrator's page says when one is due.
Unattended-Upgrade::Origins-Pattern { "site=dl.cloudsmith.io"; };
Unattended-Upgrade::Automatic-Reboot "false";
APT
systemctl enable --quiet --now unattended-upgrades

say "Firewall: SSH, 80 and 443"
# SSH stays open on the port it really uses. If that is not known, the firewall is not
# switched on, because it could lock you out.
mkdir -p /run/sshd      # sshd -T wants it, and it is missing until the first login
ssh_ports=$(sshd -T | awk '$1 == "port" {print $2}' | sort -u)
[ -n "$ssh_ports" ] || die "cannot tell which port SSH uses; the firewall was not changed"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
for port in $ssh_ports; do ufw allow "$port/tcp" >/dev/null; done
ufw allow 80/tcp >/dev/null
ufw allow 443 >/dev/null
ufw --force enable >/dev/null
ufw status

say "Nothing of the hub outside the encrypted disk"
# Memory written to a swap file or a crash report would be readable there.
swapoff -a
sed -i -E '/^[^#].*[[:space:]]swap[[:space:]]/s/^/#/' /etc/fstab
if [ -e /etc/default/apport ]; then
  sed -i 's/^enabled=.*/enabled=0/' /etc/default/apport
  systemctl disable --quiet --now apport.service 2>/dev/null || true
fi
[ -e "$HUB_IMAGE" ] || bash "$here/disk.sh" create
install -d -m 700 -o "$HUB_USER" -g "$HUB_USER" "$HUB_STATE/data" "$STAGING" "$HUB_STATE/tmp"

bash "$here/update.sh"
systemctl enable --quiet --now mnemosyne-hub-backup.timer mnemosyne-hub-visits.timer

say "Caddy"
new=$(mktemp)
sed -e "s/@DOMAIN@/$domain/" -e "s/@PORT@/${HUB_PORT:-8100}/" "$here/Caddyfile" > "$new"
caddy validate --adapter caddyfile --config "$new" >/dev/null 2>&1 \
  || { caddy validate --adapter caddyfile --config "$new" || true; die "Caddy does not accept its settings; they were not changed"; }
if [ -f /etc/caddy/Caddyfile ] && ! grep -q 'Written by deploy/setup.sh' /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-mnemosyne
fi
install -m 644 "$new" /etc/caddy/Caddyfile
rm -f "$new"
systemctl enable --quiet --now caddy
systemctl reload caddy

echo
if curl -fsS --retry 6 --retry-delay 5 --retry-all-errors --max-time 20 "https://$domain/healthz" >/dev/null 2>&1; then
  say "https://$domain answers"
else
  say "https://$domain does not answer yet"
  echo "Usual cause: the domain does not point to this server yet. Caddy keeps trying by itself."
  echo "See 'If something goes wrong' in docs/hub-server.md"
fi
echo "The key for the storage box:"
cat "$HUB_ETC/backup_key.pub"
