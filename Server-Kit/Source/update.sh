#!/usr/bin/env bash
# Ask My Model - update the bridge from a newer kit, or go back to the previous release.
#   sudo ./update.sh              (from the NEW kit's extracted folder)
#   sudo /data/ask-my-model/kit/update.sh --rollback
# Keeps .env, model definitions, logs and saved state (they are outside the release folders). Backs them up first.
# If the new release doesn't answer within 30 seconds, it switches back to the one before by itself.
# Note: viewers' sign-ins are kept in memory, so every restart signs them out (they sign in again in the visual).
set -euo pipefail
KIT=$(cd "$(dirname "$0")" && pwd)
BASE=/data/ask-my-model
PORT=$(sed -n 's/^ASKMYMODEL_PORT=\([0-9]*\).*/\1/p' "$BASE/config/.env" 2>/dev/null | tail -1); PORT=${PORT:-3220}
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
alive() { for i in $(seq 1 30); do curl -fsS --max-time 3 "http://127.0.0.1:$PORT/ping" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
switch() { ln -sfn "$1" "$BASE/current.new" && mv -Tf "$BASE/current.new" "$BASE/current"; systemctl restart ask-my-model; }
prev=$(readlink -f "$BASE/current")
# one update, go back or upgrade at a time: two together left half of each. askmymodel-admin holds the same lock
# for the ones it starts; this is for update.sh run by hand
if [ -z "${ASKMYMODEL_LOCKED:-}" ] && command -v flock >/dev/null 2>&1; then
  exec 8>/run/ask-my-model-update.lock; flock -n 8 || { echo "another update or go back is running on this server: nothing was changed"; exit 1; }
fi

if [ "${1:-}" = --rollback ]; then
  # the release BEFORE the one in use; only when there is none, the newest other one (as before)
  all=$(ls -1dt "$BASE"/releases/*/ 2>/dev/null | sed 's|/$||' || true)
  older=$(printf '%s\n' "$all" | awk -v p="$prev" 'f { print; exit } $0 == p { f = 1 }')
  [ -n "$older" ] || older=$(printf '%s\n' "$all" | grep -vxF "$prev" | head -1 || true)
  [ -n "$older" ] || { echo "no earlier release to go back to"; exit 1; }
  echo "going back: $(basename "$prev") -> $(basename "$older")"
  trap '' PIPE; set +e   # (from here on it finishes, also when the panel's connection drops)
  switch "$older"; alive && { echo "running $(basename "$older")"; exit 0; }
  # (live-like test: the service stayed down on a release that doesn't answer) back to the one that was in use
  echo "$(basename "$older") did not answer: staying on $(basename "$prev")"
  switch "$prev"; alive && echo "running $(basename "$prev")" || echo "it does not answer either: journalctl -u ask-my-model -n 80"
  exit 1
fi

[ -f "$KIT/bridge/server.js" ] || { echo "run it from the new kit's folder (bridge/server.js not found)"; exit 1; }
VERSION=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$KIT/VERSION.json" 2>/dev/null | head -1); VERSION=${VERSION:-unknown}
# no update without a backup: a full disk stopped the backup without a word, and the update went on
if "$BASE/kit/backup.sh" >/dev/null; then echo "backup made"; else echo "the backup could not be made (is the disk full? df -h $BASE): nothing was changed"; exit 1; fi
# a line added to .env always starts on a line of its own (a hand-edited .env may not end with one)
env_line() { [ -z "$(tail -c 1 "$BASE/config/.env")" ] || echo >> "$BASE/config/.env"; printf '%s\n' "$1" >> "$BASE/config/.env"; }
# root's work in root's folders, the trusted approval key out of the bridge's reach (folders.sh)
bash "$KIT/folders.sh" "$BASE"

REL=$BASE/releases/$VERSION-$(date +%Y%m%d-%H%M%S)
# (an update cut off here left a half copy that "Go back" then took for a release) made beside the
# releases under a name nothing looks for, and given its own name only when everything before the switch is done
FINAL=$REL; REL=$BASE/releases/.new; rm -rf "$REL"
cp -r "$KIT/bridge" "$REL"; rm -rf "$REL/models" "$REL/logs"
ln -sfn "$BASE/config/.env" "$REL/.env"
chown -R askmymodel:askmymodel "$REL"; chmod -R go-rwx "$REL"
# model definitions: a new one is added, and an existing one is replaced when the kit's was made later (its
# "extractedAt"), so a stale definition no longer stays for good. One made on the server after the kit's is kept. The models folder was backed up above.
# (copied AS askmymodel: models/ is the bridge's folder, so root never writes into it)
# the server's copy lives in the bridge account's folder: read it AS that account, at most 64 KB and
# 5 s (a link to a device or a pipe there can't stall or flood this root update); a link or non-file is left alone
made() { head -c 65536 | grep -o '"extractedAt": *"[^"]*"' | head -1 | sed 's/.*"\([^"]*\)"$/\1/'; }
if [ -d "$KIT/models" ]; then for d in "$KIT"/models/*/; do
  [ -f "$d/definition.json" ] || continue
  n=$(basename "$d"); have="$BASE/models/$n/definition.json"
  if [ -L "$have" ] || { [ -e "$have" ] && [ ! -f "$have" ]; }; then echo "WARNING: $have is not a plain file: left as it is"; continue; fi
  if [ ! -e "$have" ] || [[ "$(made < "$d/definition.json")" > "$(runuser -u askmymodel -- timeout 5 cat -- "$have" 2>/dev/null | made)" ]]; then
    runuser -u askmymodel -- sh -c 'mkdir -p "$1" && cat > "$1/definition.json"' sh "$BASE/models/$n" < "$d/definition.json"; echo "model definition: $n"
  fi
done; fi
# the kit's own scripts and units
cp "$KIT"/{install.sh,update.sh,backup.sh,restore.sh,check.sh,panel-access.sh,askmymodel-admin,folders.sh,env.server.example,node-runtime.sh,node-version} "$BASE/kit/"; install -m 644 -o root -g root "$KIT/bridge/data/model-library.json" "$BASE/kit/model-library.json"; cp -r "$KIT"/{systemd,cloudflared,apache,nginx} "$BASE/kit/"; chmod 755 "$BASE"/kit/*.sh; chown -R root:root "$BASE/kit"
# the Server Panel's fixed server actions
install -o root -g root -m 755 "$KIT/askmymodel-admin" /usr/local/sbin/askmymodel-admin
# the look-only key viewers' panels use (the bridge's status, logs and users pages; nothing else)
if [ -f "$BASE/config/.env" ] && ! grep -q '^ASKMYMODEL_SERVICE_VIEW_KEY=' "$BASE/config/.env"; then
  env_line "ASKMYMODEL_SERVICE_VIEW_KEY=$(openssl rand -hex 24)"
  chown askmymodel:askmymodel "$BASE/config/.env"; chmod 600 "$BASE/config/.env"; echo "view key made (never printed)"
fi
# the embedding model the AI's search uses beside words (on this server's own Ollama, 127.0.0.1 only; it sees
# report metadata and the question, never data). Downloaded once (~274 MB); a failed download never stops the update:
# the bridge then searches by words only and the panel says the model is missing.
if [ -f "$BASE/config/.env" ] && ! grep -q '^ASKMYMODEL_EMBED_MODEL=' "$BASE/config/.env"; then
  env_line "ASKMYMODEL_EMBED_MODEL=nomic-embed-text"
  chown askmymodel:askmymodel "$BASE/config/.env"; chmod 600 "$BASE/config/.env"
fi
EMBED=$(sed -n 's/^ASKMYMODEL_EMBED_MODEL=//p' "$BASE/config/.env" 2>/dev/null | tail -1); EMBED=${EMBED:-nomic-embed-text}
if [[ "$EMBED" =~ ^[a-z0-9][a-z0-9._-]{0,63}(:[a-z0-9._-]{1,32})?$ ]] && ! curl -fsS --max-time 10 http://127.0.0.1:11434/api/tags 2>/dev/null | grep -q "\"$EMBED"; then
  echo "downloading the embedding model $EMBED (about 274 MB)"
  timeout 900 ollama pull "$EMBED" >/dev/null 2>&1 && echo "embedding model ready" || echo "WARNING: the embedding model could not be downloaded (the AI searches by words only; AI model... in the panel downloads it later)"
fi
# the AI engine's settings from the kit: 2 questions at a time (measured best without a GPU), the answer and
# the search model both loaded. Written and the engine restarted only when they changed; the bridge takes 6 AI
# questions at once (the old 4 is raised; a number set by hand is kept).
if ! cmp -s "$KIT/systemd/ollama-override.conf" /etc/systemd/system/ollama.service.d/override.conf 2>/dev/null; then
  install -d -m 755 /etc/systemd/system/ollama.service.d
  install -m 644 -o root -g root "$KIT/systemd/ollama-override.conf" /etc/systemd/system/ollama.service.d/override.conf
  systemctl daemon-reload; systemctl restart ollama
  for i in $(seq 1 60); do curl -fsS --max-time 3 http://127.0.0.1:11434/api/tags >/dev/null 2>&1 && break; sleep 1; done
  echo "AI engine settings updated (2 questions at a time, both models kept loaded)"
fi
if [ -f "$BASE/config/.env" ] && grep -qx 'ASKMYMODEL_AI_QUEUE=4' "$BASE/config/.env"; then
  tmp=$(mktemp "$BASE/config/.env.XXXXXX"); sed 's/^ASKMYMODEL_AI_QUEUE=4$/ASKMYMODEL_AI_QUEUE=6/' "$BASE/config/.env" > "$tmp"
  chown askmymodel:askmymodel "$tmp"; chmod 600 "$tmp"; mv -f "$tmp" "$BASE/config/.env"
fi
# the panel's people (admins, viewers) written again from the people list; a panel set up before 2.2.31
# becomes the admin "admin" with its approval key, so the person updating keeps every right. Run as the console
# (this update may come from the panel's own account: its SUDO_USER is not passed on).
if id askadmin >/dev/null 2>&1; then
  env -u SUDO_USER /usr/local/sbin/askmymodel-admin access-rebuild || echo "warning: the panel's access was not written again; at the server: sudo /data/ask-my-model/kit/panel-access.sh --key <admin panel key> --any-address"
fi
# the approved Node.js line (node-version) in /opt/ask-my-model/node, BEFORE the service file that runs it is
# installed: downloaded from nodejs.org and checked against its SHASUMS256.txt; with no internet the server's own
# Node.js (20 or newer) is used, so the AI service is never left without one (node-runtime.sh). It never stops the update.
command -v xz >/dev/null 2>&1 || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq xz-utils >/dev/null 2>&1 || true
# ("libatomic.so.1: cannot open shared object file") Node.js 26's official build needs libatomic
ldconfig -p 2>/dev/null | grep -q 'libatomic\.so\.1 ' || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq libatomic1 >/dev/null 2>&1 || echo "WARNING: libatomic1 could not be installed (Node.js 26 needs it)"
node_before=$(bash "$KIT/node-runtime.sh" version 2>/dev/null | head -1 || true)
bash "$KIT/node-runtime.sh" ensure || echo "WARNING: Node.js could not be set up: the AI service keeps the one it had"
bash "$KIT/node-runtime.sh" link || true
if [ -x /opt/ask-my-model/node/current/bin/node ]; then install -m 644 "$KIT/systemd/ask-my-model.service" /etc/systemd/system/ask-my-model.service
else sed 's#^ExecStart=/opt/ask-my-model/node/current/bin/node #ExecStart=/usr/bin/node #' "$KIT/systemd/ask-my-model.service" > /etc/systemd/system/ask-my-model.service; chmod 644 /etc/systemd/system/ask-my-model.service; fi
# the quick tunnel's unit too, where it is set up (slower retries); it is not started or restarted here
if [ -f /etc/systemd/system/ask-my-model-quicktunnel.service ]; then install -m 644 "$KIT/systemd/ask-my-model-quicktunnel.service" /etc/systemd/system/ask-my-model-quicktunnel.service; fi
# the fixed address's named tunnel: always installed, switched on only by use-fixed-address (not started here)
install -m 644 "$KIT/systemd/ask-my-model-namedtunnel.service" /etc/systemd/system/ask-my-model-namedtunnel.service
systemctl daemon-reload

echo "switching: $(basename "$prev") -> $(basename "$FINAL")" || true  # a disconnected panel must not abort an otherwise safe update
# from here on the update finishes by itself, new release or old: the panel's connection dropping, or a restart
# that reports an error, no longer ends it on a release that doesn't answer
trap '' PIPE; set +e
mv -T "$REL" "$FINAL" || { echo "the new release could not be put in place (is the disk full? df -h $BASE): still on $(basename "$prev")"; exit 1; }
REL=$FINAL; touch "$REL"
switch "$REL"
# and it is the new one that answers: a switch that failed was reported as "updated"
if alive && [ "$(basename "$(readlink -f "$BASE/current")")" = "$(basename "$REL")" ]; then
  curl -fsS --max-time 5 "http://127.0.0.1:$PORT/ping"; echo
  # (after a "Go back" and a new update, "Go back" went to the release that had been left) the one that ran until now is the
  # one before this one, whatever its date
  touch -d "@$(( $(date +%s) - 2 ))" "$prev"; touch "$REL"
  # keep the newest 3 releases (the running one and two to go back to)
  ls -1dt "$BASE"/releases/*/ | sed 's|/$||' | tail -n +4 | while read -r old; do [ "$old" = "$REL" ] || rm -rf "$old"; done
  echo "updated to $(basename "$REL")"
else
  echo "the new release did not answer: going back to $(basename "$prev")"
  journalctl -u ask-my-model -n 40 --no-pager || true
  # the Node.js that ran the release before comes back with it, and the release that didn't answer is removed:
  # it is never one to go back to, and never takes a good release's place among the three kept
  node_now=$(bash "$KIT/node-runtime.sh" version 2>/dev/null | head -1)
  if [ -n "$node_before" ] && [ "$node_now" != "$node_before" ]; then bash "$KIT/node-runtime.sh" rollback; fi
  switch "$prev"; if alive; then echo "back on $(basename "$prev")"; rm -rf "$REL"; else echo "$(basename "$prev") does not answer either: journalctl -u ask-my-model -n 80"; fi
  exit 1
fi
