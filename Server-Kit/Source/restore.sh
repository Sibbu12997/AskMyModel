#!/usr/bin/env bash
# Ask My Model - put a backup back (after the recovery drill of 29 Dec 2026).
#   sudo /data/ask-my-model/kit/restore.sh <backup file>              settings, report knowledge and pinned questions
#   sudo /data/ask-my-model/kit/restore.sh <backup file> --access     also the panel's people, the approval keys, the fixed address's
#                                                                    token and the saved cloud AIs: for a NEW server after the old one is lost
# The backup is read whole and checked before anything is touched; what is there now is backed up first; when the service doesn't answer
# with the restored settings, everything is put back as it was. Only at the server's console, never from the panel.
set -euo pipefail
BASE=/data/ask-my-model
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
[ -z "${SUDO_USER:-}" ] || case "$SUDO_USER" in askadmin|askview) echo "restore.sh is run at the server, not from the panel"; exit 1 ;; esac
f=${1:-}; access=""; [ "${2:-}" = --access ] && access=1
[ -n "$f" ] && [ -f "$f" ] || { echo "give the backup file: restore.sh $BASE/backups/ask-my-model-<date>.tar.gz [--access]"; exit 1; }
[ -d "$BASE/kit" ] && [ -e "$BASE/current" ] || { echo "install the kit on this server first (install.sh)"; exit 1; }
# never beside an update, a "go back" or a change of the settings: the same two locks they take
if command -v flock >/dev/null 2>&1; then
  exec 8>/run/ask-my-model-update.lock; flock -n 8 || { echo "an update or go back is running on this server: nothing was changed"; exit 1; }
  exec 9>"$BASE/config/.env.lock"; flock -w 60 9 || { echo "a change to this server's settings is running: nothing was changed"; exit 1; }
fi
PORT=$(sed -n 's/^ASKMYMODEL_PORT=\([0-9]*\).*/\1/p' "$BASE/config/.env" 2>/dev/null | tail -1); PORT=${PORT:-3220}
alive() { for i in $(seq 1 60); do curl -fsS --max-time 3 "http://127.0.0.1:$PORT/ping" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
umask 077; w=$(mktemp -d "$BASE/incoming/restore.XXXXXX"); trap 'rm -rf "$w"' EXIT
# ---- 1. the whole file is read, and holds only what a backup holds (no other folder, no way out of it, no links)
tar -tvzf "$f" > "$w/list" 2>/dev/null || { echo "this backup is damaged or no backup: it can't be read to its end. Nothing was changed"; exit 1; }
[ -z "$(cut -c1 "$w/list" | grep -v '^[-d]$' || true)" ] || { echo "this file holds links or devices: not an Ask My Model backup. Nothing was changed"; exit 1; }
tar -tzf "$f" > "$w/names"; bad=$(grep -vE '^(config|models|state|access)(/|$)' "$w/names" || true; grep -E '(^|/)\.\.(/|$)|^/' "$w/names" || true)
[ -z "$bad" ] && grep -qx 'config/.env' "$w/names" || { echo "not an Ask My Model backup (config, models, state). Nothing was changed"; exit 1; }
mkdir "$w/new"; tar -C "$w/new" -xzf "$f" --no-same-owner || { echo "the backup could not be unpacked (is the disk full? df -h $BASE). Nothing was changed"; exit 1; }
grep -q '^ASKMYMODEL_SERVICE_ACCESS_KEY=.' "$w/new/config/.env" || { echo "the settings in this backup are not whole. Nothing was changed"; exit 1; }
if [ -n "$access" ] && [ ! -s "$w/new/access/people" ]; then echo "this backup has no people list (made before kit 2.2.63): restored without it; connect the first admin with panel-access.sh"; access=""; fi
# ---- 2. what is there now, kept
before=$(ASKMYMODEL_KEEP_ALL=1 "$BASE/kit/backup.sh") || { echo "what is there now could not be backed up: nothing was changed"; exit 1; }; echo "kept as it is now: $before"
# and unpacked before the service stops: on a full disk the way back must not fail half way
mkdir "$w/old"; tar -C "$w/old" -xzf "$before" --no-same-owner && [ -s "$w/old/config/.env" ] || { echo "there is no room to undo a restore (df -h $BASE): nothing was changed"; exit 1; }
put() {   # put FOLDER: its settings, knowledge and state over what is there (files made later stay)
  cp "$1/config/.env" "$BASE/config/.env.new" && mv -f "$BASE/config/.env.new" "$BASE/config/.env" || return 1
  local x d; for x in "$1"/config/*; do [ -f "$x" ] && { cp "$x" "$BASE/config/" || return 1; }; done
  bash "$BASE/kit/folders.sh" "$BASE" >/dev/null; chown -R askmymodel:askmymodel "$BASE/models" "$BASE/state"
  # written AS the service's account: these two folders are its own, and a link it had put there made root write wherever it pointed
  for d in models state; do [ ! -d "$1/$d" ] || tar -C "$1" -cf - "$d" | runuser -u askmymodel -- tar -C "$BASE" -xf - --no-same-owner --no-overwrite-dir || return 1; done
}
undo() { set +e; echo "$1: putting everything back as it was"
  systemctl stop ask-my-model || true   # (what only the refused backup brought goes again)
  ( cd "$w/new" && find config models state -type f 2>/dev/null ) | while read -r x; do
    [ -e "$w/old/$x" ] || case "$x" in config/*) rm -f "${BASE:?}/${x:?}" ;; *) runuser -u askmymodel -- rm -f "${BASE:?}/${x:?}" ;; esac; done
  put "$w/old" || true; systemctl start ask-my-model || true; alive && echo "running as before" || echo "it does not answer either: journalctl -u ask-my-model -n 80"; exit 1; }
# ---- 3. put back, and look whether it works
systemctl stop ask-my-model
put "$w/new" || undo "the backup could not be put in place"
systemctl start ask-my-model || true
PORT=$(sed -n 's/^ASKMYMODEL_PORT=\([0-9]*\).*/\1/p' "$BASE/config/.env" | tail -1); PORT=${PORT:-3220}
alive || undo "the AI service does not answer with these settings"
echo "restored: settings, report knowledge and pinned questions ($(sed -n 's/^made //p' "$w/new/access/backup-info" 2>/dev/null || echo 'an older backup'))"
exec 8>&- 9>&-   # (what follows takes these locks itself)
if [ -n "$access" ]; then
  install -d -o root -g root -m 755 /etc/ask-my-model
  for x in people panel-from fixed-address tunnel-token web-address ai-profiles; do [ -f "$w/new/access/$x" ] && install -o root -g root -m 600 "$w/new/access/$x" "/etc/ask-my-model/$x"; done
  [ -f "$w/new/access/kit-signers" ] && install -o root -g root -m 644 "$w/new/access/kit-signers" /etc/ask-my-model/kit-signers
  env -u SUDO_USER /usr/local/sbin/askmymodel-admin access-rebuild || echo "WARNING: the panel's access could not be written: connect the first admin with panel-access.sh"
  echo "restored: $(grep -c . /etc/ask-my-model/people) people of the panel, their approval keys, the saved cloud AIs"
  echo "every panel must be given this server's NEW fingerprint (Settings... of the server):"
  for x in /etc/ssh/ssh_host_ed25519_key.pub; do [ -f "$x" ] && ssh-keygen -lf "$x" | awk '{print "  " $2}'; done
  [ -s /etc/ask-my-model/tunnel-token ] && echo "the fixed address comes back with:  sudo askmymodel-admin use-fixed-address"
fi
echo "next: sudo $BASE/kit/check.sh"
