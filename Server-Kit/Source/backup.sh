#!/usr/bin/env bash
# Ask My Model - back up what can't be rebuilt from a kit: .env (settings + admin key), model definitions and the
# viewers' pinned questions; and the panel's side: the people list, the trusted approval keys, the fixed address with its
# tunnel token and the saved cloud AIs (folder "access"), so a lost server can be made again from one file (restore.sh).
# Logs and the AI model are not backed up (logs rotate; the model is downloaded again).
# Keeps the newest 14. Daily, by root's crontab (install: guide step 11):
#   15 2 * * * /data/ask-my-model/kit/backup.sh >/dev/null 2>&1
# The archives hold the admin key: they are root-only (600) and must not leave the server unencrypted.
set -euo pipefail
BASE=/data/ask-my-model
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
out=$BASE/backups/ask-my-model-$(date +%Y%m%d-%H%M%S).tar.gz
umask 077
# tar's 1 = a file changed while it was read (the service writes there all the time): the archive is whole
# written under a name nothing looks for and named when it is whole: half an archive of a killed backup was taken for the last one
find "${BASE:?}/backups" -maxdepth 1 -name '.side.*' -mmin +120 -exec rm -r {} + || true
side=$(mktemp -d "$BASE/backups/.side.XXXXXX"); trap 'rm -rf "$side"' EXIT; mkdir "$side/access"
for f in people panel-from kit-signers fixed-address tunnel-token web-address ai-profiles; do [ -f "/etc/ask-my-model/$f" ] && [ ! -L "/etc/ask-my-model/$f" ] && cp "/etc/ask-my-model/$f" "$side/access/$f"; done
printf 'made %s\nrelease %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(basename "$(readlink -f "$BASE/current" 2>/dev/null)")" > "$side/access/backup-info"
# links are left out: a backup that holds one can't be restored, and the service's folders never need one
( cd "$BASE" && find config models state ! -type f ! -type d ) > "$side/links"
[ ! -s "$side/links" ] || { echo "WARNING: left out of the backup, not plain files (look at them, the service makes none):" >&2; cat "$side/links" >&2; }
rc=0; tar --anchored --no-wildcards -X "$side/links" -czf "$side/new.tar.gz" -C "$BASE" config models state -C "$side" access || rc=$?
[ "$rc" -le 1 ] || { echo "the backup failed (tar: $rc)" >&2; exit "$rc"; }
chown root:root "$side/new.tar.gz"; chmod 600 "$side/new.tar.gz"; mv -f "$side/new.tar.gz" "$out"
# a restore keeps them all: the 15th could be the very one that is being put back
[ -n "${ASKMYMODEL_KEEP_ALL:-}" ] || ls -1t "$BASE"/backups/ask-my-model-*.tar.gz | tail -n +15 | xargs -r rm -f
echo "$out"
