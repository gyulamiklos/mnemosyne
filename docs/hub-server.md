# Setting up the family hub

From an empty server to the first invitation. Reckon with an hour, most of it waiting. Everything the hub stores lies on an **encrypted disk**, and the backups are encrypted before they leave the server. Lines starting with `sudo` or `ssh-keygen` run on the server, the others on your own computer. Replace `hub.example.com`, `203.0.113.10` and `u000000` with your own values.

> Steps 4 to 7, a backup, a restore and a restart were tried on a real server with Ubuntu 26.04 on 2026-12-26, with invented data. A real storage box was not. Try it before the day you need it.

## What to order

1. **A server** with Ubuntu 24.04 LTS or a newer LTS: 2 GB of memory and 40 GB of disk are enough to start. Photos of a gathering wait on it until you accept or refuse them, so 400 photos of 5 MB need 2 GB more. Give it your SSH key when you order it.
2. **A domain name**, or a subdomain of one you have. Buying one can take a day.
3. **A storage box** (storage that can be reached over SSH) for the backups, best in another building than the server.

Prices change, so look at the provider's page, for example [Hetzner Cloud](https://www.hetzner.com/cloud) and [Hetzner Storage Box](https://www.hetzner.com/storage/storage-box).

## The server

4. At the domain's provider, make an **A record** from `hub.example.com` to the server's IPv4 address. Make an AAAA record only if the server has a working IPv6 address. Check it; the answer must be the server's address:
   ```bash
   getent ahostsv4 hub.example.com
   ```
5. In the project's folder on Linux, pack the hub and send it to the server:
   ```bash
   deploy/pack.sh
   scp mnemosyne-hub.tar.gz root@203.0.113.10:
   ```
6. Log in and run the setup. It takes a few minutes and may be repeated:
   ```bash
   ssh -t root@203.0.113.10
   tar xzf mnemosyne-hub.tar.gz
   sudo bash mnemosyne-hub/deploy/setup.sh hub.example.com
   ```
   It asks for a **passphrase for the encrypted disk**, twice, at least 14 characters. Put it into your password manager first: it is nowhere on the server, and without it nobody can open the disk. The disk takes all the free room but 8 GB.

   It also makes a copy of the disk's **header**. If those few megabytes are ever damaged, the passphrase alone opens nothing. On your own computer, fetch the copy and delete it on the server:
   ```bash
   scp root@203.0.113.10:/root/mnemosyne-hub-disk-header.img .
   ssh root@203.0.113.10 rm /root/mnemosyne-hub-disk-header.img
   ```
   Keep it where you keep the passphrase, never on the server.

   At the end it must say `https://hub.example.com answers`. It does not change how you log in. If you still log in with a password, change that to a key yourself.
7. Open `https://hub.example.com/healthz` in a browser. It says `ok`.

## The backup

8. On your own computer, in the project's folder, make the pair of keys for the backups, and give the server the **public** one:
   ```bash
   deploy/backup-key.sh ~/mnemosyne-backup-key
   scp ~/mnemosyne-backup-key/public.asc root@203.0.113.10:/etc/mnemosyne-hub/backup-public.asc
   ```
   `secret.asc` stays with you. **Put a copy of it into your password manager:** whoever loses it loses every backup. Never copy it to the server or to the storage box.

   Then switch on SSH access for the storage box on its provider's page. Show the server's key, and add it to the storage box there or as its instructions say:
   ```bash
   sudo cat /etc/mnemosyne-hub/backup_key.pub
   ```
9. Say where the backups go, with `sudo nano /etc/mnemosyne-hub/backup.conf`. Many storage boxes use port 23 for SSH; check yours:
   ```bash
   BACKUP_TARGET="u000000@u000000.your-storagebox.de:hub"
   BACKUP_SSH_PORT=23
   ```
10. Make the first backup, and look at it. The first command must end with `is complete`:
    ```bash
    sudo bash /opt/mnemosyne-hub/current/deploy/backup.sh
    sudo bash /opt/mnemosyne-hub/current/deploy/restore.sh
    ```
    From now on it runs every night around 02:30 (server time), and 14 days are kept.

## The first invitation

11. On the server, make yourself administrator. It asks for a password of at least 8 characters; with this name and password you sign in at `https://hub.example.com`:
    ```bash
    sudo hub-admin administrator "Your name"
    ```
12. Sign in there. The first page shows three steps: **Get a code** (Kódot kérek) → **Copy the code**. In Mnemosyne open **Family hub** (Családi hub), paste it and press **Connect**. The page of the hub notices it by itself.
13. In the app, **Send your tree** (A családfám küldése) → **Everybody** or **Only a part**. Look through everything: this is what relatives will see. Then **Send**. This becomes the family tree of the hub, and its page opens. What you send later waits in the menu under **Settle the upload** (A feltöltés rendezése) until you have settled it.

    The tree is called *Family tree* (Családfa). For another name, run `sudo hub-admin create "Oak family"` before step 12. It also shows a publisher key, once, which is needed only for links of a published branch. Make **one** branch: with several the hub cannot tell which one the first tree belongs to.
14. On the hub open **Members** (Tagok) → **Invite somebody** (Meghívok valakit). Make a link with your own name first, and open it on your phone. If all is well, make one link for each relative. A link is a password: send it only to its owner.

## Later

- **New version of the hub:** repeat step 5, then on the server:
  ```bash
  rm -rf mnemosyne-hub && tar xzf mnemosyne-hub.tar.gz
  sudo bash mnemosyne-hub/deploy/update.sh
  ```
  If the new version does not answer, the one before runs again by itself. Running `setup.sh` as in step 6 instead does the same and also renews the system settings.
- **Newer packages for the hub:** the first page tells an administrator when they are more than 60 days old. On your own computer, in the project's folder ([uv](https://docs.astral.sh/uv/) has to be installed):
  ```bash
  deploy/renew-packages.sh
  ```
  It takes the newest ones, runs the hub's tests with them, which takes some minutes, and writes them into `requirements-hub.lock`. Then install as a new version of the hub. The server installs exactly what is in that file.
- **Is the backup running?** Nothing sends you a message if it fails, so look now and then:
  ```bash
  systemctl list-timers mnemosyne-hub-backup.timer
  journalctl -u mnemosyne-hub-backup -n 20
  ```
- **After every restart the hub is closed**, and visitors read that it is closed for maintenance. Open it with the passphrase of the disk:
  ```bash
  ssh -t root@203.0.113.10 hub-unlock
  ```
  The provider may restart the server too, so look at the page now and then. `sudo hub-lock` closes the hub by hand.
- **Restarts:** security updates install themselves, but the server never restarts by itself. When one is due, the first page of the hub says so to an administrator. Then: `sudo reboot`, wait a minute, `hub-unlock`.
- **Another passphrase for the disk:** `sudo bash /opt/mnemosyne-hub/current/deploy/disk.sh passphrase`. It makes a new copy of the header too: fetch it as in step 6, and delete the old one, which still opens the disk with the old passphrase.
- **A new copy of the header of the disk:** `sudo bash /opt/mnemosyne-hub/current/deploy/disk.sh header`, then as in step 6.
- **Who visited, and when,** is kept for 28 days, apart from the system's log: `sudo journalctl --namespace=mnemosyne-hub`. The addresses of visitors are in it.
- **What is in the backup:** everything on the hub, encrypted. Only `secret.asc` opens it, neither the server nor the storage box. What you withdraw from the hub stays in the backups for 14 days. The server can also delete its backups, so switch on the storage box's own snapshots if it has them.

## If something goes wrong

| What you see | What to do |
|---|---|
| `https://… does not answer yet` | Usually the domain. Repeat the check in step 4. When it is right: `sudo systemctl restart caddy`, wait a minute. Otherwise `sudo journalctl -u caddy -n 50` says why there is no certificate. A firewall on the provider's page must let ports 80 and 443 through |
| The page says it is closed for maintenance | Usually the server was restarted: `sudo hub-unlock`. If that says the hub is open already: `sudo systemctl restart mnemosyne-hub`, then `sudo journalctl -u mnemosyne-hub --namespace=+mnemosyne-hub -n 50` |
| The app says the key is wrong | Copy it again without spaces. A lost key cannot be shown again. The hub goes on without it: sign in as administrator, take a key of your own under **Settings → Connect the desktop app** (Beállítások → Asztali app összekötése) and use that in the app. **Never `revoke` the branch the tree came from**: every link of a viewer and a guest would stop working, new ones too |
| An administrator forgot the password | `sudo hub-admin password "Name"` sets a new one and signs them out everywhere; `sudo hub-admin accounts` shows the names |
| Photos are refused, or "no room" | `df -h /var/lib/mnemosyne-hub` shows the encrypted disk. Accept or refuse what waits under **Review** (Átnézés) on the hub; a decided photo no longer waits in full size |
| The backup fails | `sudo bash /opt/mnemosyne-hub/current/deploy/backup.sh` shows the reason. `Permission denied`: the key of step 8 is not on the storage box. `Host key verification failed`: the storage box has a new identity; ask its provider whether that is right before you delete `/etc/mnemosyne-hub/known_hosts` |
| You cannot log in over SSH | Use the console on the provider's page. `sudo ufw status` must list your SSH port |
| Data is lost or damaged | From your own computer: `ssh root@203.0.113.10 'bash /opt/mnemosyne-hub/current/deploy/restore.sh latest' < ~/mnemosyne-backup-key/secret.asc`. Without `latest` it lists the backups, and takes a name from the list instead. The secret key is only in the server's memory while this runs |
| `hub-unlock` refuses the right passphrase | The header of the disk may be damaged. Copy yours back to the server, then `sudo cryptsetup luksHeaderRestore /var/lib/mnemosyne-hub.luks --header-backup-file mnemosyne-hub-disk-header.img` and `sudo hub-unlock`. Only with the copy made last: another one makes it worse |
| The passphrase of the disk is lost | While the hub is open, make a backup at once. Then set the server up anew and restore. If it is closed as well, the last backup is what is left |
| The whole server is gone | Order a new one, then steps 4 to 6 and 8 to 9 with the `public.asc` you have (do **not** make a new pair of keys), then restore as in the row above. The old links and the key work again if the domain is the same |

**After every restore:** the hub is as it was at that backup. Links you revoked since then **work again**, removed people and old passwords too, and a version you withdrew is **visible again**. Go through **Members** (Tagok) on the hub: accounts, viewers and links for gatherings. Publishing again does not bring back what the tree lost since the backup; it only renews the branch that others take over. Delete the `/var/lib/mnemosyne-hub/data.before-…` folder when all is well.
