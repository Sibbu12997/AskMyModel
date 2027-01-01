#!/usr/bin/env bash
# Ask My Model - who owns which folder on the server . Run by
# install.sh and update.sh (as root); safe to run again.
#
# Root's own work (updates, backups, the Server Panel's actions, the trusted approval key) happens only in folders
# that belong to root. The bridge's account (askmymodel: it runs the internet-facing bridge) owns only what the bridge
# itself writes: its logs, its saved state and the model definitions. Before 2.2.29 the whole folder belonged to
# askmymodel, so a bridge taken over could have removed the trusted approval key or planted files that root then ran.
#
#   /data/ask-my-model              root:askmymodel 750   (askmymodel may enter, not change)
#     releases/                    root:askmymodel 750   (each release's files: askmymodel, private)
#     config/                      root:askmymodel 750   (.env: askmymodel 600, written by root's actions only)
#     kit/  incoming/  backups/    root 755 / 700 / 700
#     logs/  state/  models/       askmymodel 750
#   /etc/ask-my-model/kit-signers   root 644            the approval key updates must be signed with
#   /var/log/ask-my-model/          root 750            admin-actions.log (every Server Panel action)
set -euo pipefail
BASE=${1:-/data/ask-my-model}
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
id askmymodel >/dev/null 2>&1 || { echo "the askmymodel account does not exist (run install.sh)"; exit 1; }
mkdir -p "$BASE"/{releases,config,models,logs,state,backups,kit,incoming}
chown root:askmymodel "$BASE" "$BASE/releases" "$BASE/config"; chmod 750 "$BASE" "$BASE/releases" "$BASE/config"
chown root:root "$BASE/kit" "$BASE/incoming" "$BASE/backups"; chmod 755 "$BASE/kit"; chmod 700 "$BASE/incoming" "$BASE/backups"
chown askmymodel:askmymodel "$BASE/logs" "$BASE/state" "$BASE/models"; chmod 750 "$BASE/logs" "$BASE/state" "$BASE/models"
# (files root wrote into config before 2.2.29: only .env belongs to askmymodel)
[ -f "$BASE/config/.env" ] && { chown askmymodel:askmymodel "$BASE/config/.env"; chmod 600 "$BASE/config/.env"; }
install -d -o root -g root -m 755 /etc/ask-my-model
install -d -o root -g root -m 750 /var/log/ask-my-model
# the trusted approval key moves out of the bridge's reach (kept as it was: the same key stays trusted)
if [ -f "$BASE/config/kit-signers" ]; then
  [ -e /etc/ask-my-model/kit-signers ] || install -o root -g root -m 644 "$BASE/config/kit-signers" /etc/ask-my-model/kit-signers
  rm -f "$BASE/config/kit-signers"
fi
# the Server Panel's action log moves the same way (the old lines are kept)
if [ -f "$BASE/logs/admin-actions.log" ] && [ ! -L "$BASE/logs/admin-actions.log" ]; then
  cat "$BASE/logs/admin-actions.log" >> /var/log/ask-my-model/admin-actions.log && rm -f "$BASE/logs/admin-actions.log"
fi
touch /var/log/ask-my-model/admin-actions.log; chown root:root /var/log/ask-my-model/admin-actions.log; chmod 640 /var/log/ask-my-model/admin-actions.log
echo "folders: root's work in root's folders; the trusted approval key in /etc/ask-my-model"
