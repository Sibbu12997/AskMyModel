#!/usr/bin/env bash
# Ask My Model - first install on a Linux server (Ubuntu 24.04).
# Run from the extracted kit folder:   sudo ./install.sh
# Optional, to fill the sign-in settings in the same run:
#   sudo ASKMYMODEL_SERVICE_CLIENT_ID=<guid> ASKMYMODEL_SERVICE_TENANT_ID=<guid> ./install.sh
#
# What it does (safe to run again; it never overwrites .env, models or saved state that already exist):
#   Node.js (the line named in node-version, 26 LTS now), Ollama (+ qwen3:4b-instruct, models on /data), cloudflared (installed, not configured),
#   a "askmymodel" system account, /data/ask-my-model/{releases,current,config,models,logs,state,backups,kit},
#   the bridge release, the systemd service (127.0.0.1:3220 only). Apache, MySQL, PHP and the other Ask My Model
#   apps are not touched; no firewall port is opened.
set -euo pipefail
KIT=$(cd "$(dirname "$0")" && pwd)
BASE=/data/ask-my-model
PORT=3220
# a new server: the model of the example settings; run again on a server that has settings: the model it uses
MODEL=$(sed -n 's/^ASKMYMODEL_OLLAMA_MODEL=\([A-Za-z0-9._:-]*\).*/\1/p' "$BASE/config/.env" 2>/dev/null | tail -1)
# (settings without that line: the AI service itself then uses qwen2.5:3b-instruct)
[ -n "$MODEL" ] || { [ -f "$BASE/config/.env" ] && MODEL=qwen2.5:3b-instruct || MODEL=qwen3:4b-instruct; }
say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run it with sudo"
. /etc/os-release; [ "${ID:-}" = ubuntu ] || die "this kit is for Ubuntu (found ${ID:-unknown})"
mountpoint -q /data || die "/data is not mounted (the 2 TB data disk); mount it first"
[ -f "$KIT/bridge/server.js" ] || die "run it from the extracted kit folder (bridge/server.js not found)"
VERSION=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$KIT/VERSION.json" 2>/dev/null | head -1); VERSION=${VERSION:-unknown}
free_gb=$(df -BG --output=avail /data | tail -1 | tr -dc 0-9); [ "${free_gb:-0}" -ge 10 ] || die "less than 10 GB free on /data"

say "ports: $PORT (bridge) and 11434 (Ollama) must be free or already ours"
if ss -ltnp 2>/dev/null | grep -q ":$PORT "; then
  ss -ltnp | grep ":$PORT " | grep -q node || die "port $PORT is used by another program: $(ss -ltnp | grep ":$PORT ")"
fi

say "packages"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates openssl zstd xz-utils libatomic1 >/dev/null   # libatomic1: Node.js 26 needs it

# the approved Node.js line (node-version: 26 = Active LTS on 21 Dec 2026) from nodejs.org, checked against its
# SHASUMS256.txt, in /opt/ask-my-model/node/<version> with "current" in use (node-runtime.sh); never "curl ... | bash".
# The AI service and the admin tool run /opt/ask-my-model/node/current/bin/node.
say "Node.js $(tr -cd '0-9' < "$KIT/node-version") LTS"
bash "$KIT/node-runtime.sh" ensure
NODE=/opt/ask-my-model/node/current/bin/node
echo "node $("$NODE" -v) at $NODE"
bash "$KIT/node-runtime.sh" link

say "Ollama (models on /data/ollama/models, 127.0.0.1 only)"
# the AI engine at the version the model library was tested with (the newest when it names none)
OLLAMA_PIN=$(grep -o '"ollama": *"[0-9][0-9.]*"' "$KIT/bridge/data/model-library.json" 2>/dev/null | grep -o '[0-9][0-9.]*' | head -1 || true)
command -v ollama >/dev/null || curl -fsSL https://ollama.com/install.sh | OLLAMA_VERSION="$OLLAMA_PIN" sh
mkdir -p /data/ollama/models
chown -R ollama:ollama /data/ollama
mkdir -p /etc/systemd/system/ollama.service.d
install -m 644 "$KIT/systemd/ollama-override.conf" /etc/systemd/system/ollama.service.d/override.conf
systemctl daemon-reload
systemctl enable --now ollama >/dev/null
systemctl restart ollama
for i in $(seq 1 30); do curl -fsS --max-time 5 http://127.0.0.1:11434/api/tags >/dev/null 2>&1 && break; sleep 1; done
curl -fsS --max-time 5 http://127.0.0.1:11434/api/tags >/dev/null || die "Ollama did not start: journalctl -u ollama -n 50"
if ! curl -fsS --max-time 5 http://127.0.0.1:11434/api/tags | grep -q "\"$MODEL\""; then echo "downloading $MODEL (about 2.5 GB)"; ollama pull "$MODEL"; fi
# the embedding model the AI's search uses beside words (~274 MB); without it the search uses words only
if ! curl -fsS --max-time 5 http://127.0.0.1:11434/api/tags | grep -q '"nomic-embed-text'; then echo "downloading nomic-embed-text (about 274 MB)"; ollama pull nomic-embed-text || echo "WARNING: the embedding model could not be downloaded (search by words only)"; fi

say "cloudflared (installed only; it starts when an address through Cloudflare is chosen in the Server Panel)"
if ! command -v cloudflared >/dev/null; then
  arch=$(dpkg --print-architecture)
  tmp=$(mktemp -d); curl -fsSL -o "$tmp/cloudflared.deb" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$arch.deb"
  dpkg -i "$tmp/cloudflared.deb" >/dev/null; rm -rf "$tmp"
fi
cloudflared --version | head -1

say "account and folders"
id askmymodel >/dev/null 2>&1 || useradd --system --home-dir "$BASE" --no-create-home --shell /usr/sbin/nologin askmymodel
bash "$KIT/folders.sh" "$BASE"
cp "$KIT"/{install.sh,update.sh,backup.sh,restore.sh,check.sh,panel-access.sh,askmymodel-admin,folders.sh,env.server.example,node-runtime.sh,node-version} "$BASE/kit/"; install -m 644 -o root -g root "$KIT/bridge/data/model-library.json" "$BASE/kit/model-library.json"; cp -r "$KIT"/{systemd,cloudflared,apache,nginx} "$BASE/kit/"
chmod 755 "$BASE"/kit/*.sh; chown -R root:root "$BASE/kit"
# the fixed server actions the Server Panel may run (askmymodel-admin; panel-access.sh gives it a key)
install -o root -g root -m 755 "$KIT/askmymodel-admin" /usr/local/sbin/askmymodel-admin

say "settings (.env)"
ENVF=$BASE/config/.env
if [ ! -f "$ENVF" ]; then
  install -o askmymodel -g askmymodel -m 600 "$KIT/env.server.example" "$ENVF"
  [ -n "${ASKMYMODEL_SERVICE_CLIENT_ID:-}" ] && sed -i "s|^ASKMYMODEL_SERVICE_CLIENT_ID=.*|ASKMYMODEL_SERVICE_CLIENT_ID=$ASKMYMODEL_SERVICE_CLIENT_ID|" "$ENVF"
  [ -n "${ASKMYMODEL_SERVICE_TENANT_ID:-}" ] && sed -i "s|^ASKMYMODEL_SERVICE_TENANT_ID=.*|ASKMYMODEL_SERVICE_TENANT_ID=$ASKMYMODEL_SERVICE_TENANT_ID|" "$ENVF"
  [ -n "${ASKMYMODEL_PUBLIC_URL:-}" ] && sed -i "s|^ASKMYMODEL_PUBLIC_URL=.*|ASKMYMODEL_PUBLIC_URL=$ASKMYMODEL_PUBLIC_URL|" "$ENVF"
  printf 'ASKMYMODEL_SERVICE_ACCESS_KEY=%s\n' "$(openssl rand -hex 24)" >> "$ENVF"
  # the look-only key viewers' panels use (the bridge's status, logs and users pages; nothing else)
  printf 'ASKMYMODEL_SERVICE_VIEW_KEY=%s\n' "$(openssl rand -hex 24)" >> "$ENVF"
  echo "made $ENVF (admin and view keys generated; they are never printed)"
else
  echo "kept the existing $ENVF"
fi
chown askmymodel:askmymodel "$ENVF"; chmod 600 "$ENVF"

say "model definitions (metadata only)"
if [ -d "$KIT/models" ]; then
  for d in "$KIT"/models/*/; do [ -f "$d/definition.json" ] || continue; n=$(basename "$d"); [ -e "$BASE/models/$n/definition.json" ] || { runuser -u askmymodel -- sh -c 'mkdir -p "$1" && cat > "$1/definition.json"' sh "$BASE/models/$n" < "$d/definition.json"; echo "added $n"; }; done
fi

say "bridge release $VERSION"
REL=$BASE/releases/$VERSION-$(date +%Y%m%d-%H%M%S)
FINAL=$REL; REL=$BASE/releases/.new; rm -rf "$REL"   # (a copy cut off half-way is never taken for a release)
cp -r "$KIT/bridge" "$REL"
rm -rf "$REL/models" "$REL/logs"
ln -sfn "$ENVF" "$REL/.env"
chown -R askmymodel:askmymodel "$REL"; chmod -R go-rwx "$REL"
mv -T "$REL" "$FINAL"; REL=$FINAL; touch "$REL"
ln -sfn "$REL" "$BASE/current.new" && mv -Tf "$BASE/current.new" "$BASE/current"
echo "current -> $REL"

say "service"
install -m 644 "$KIT/systemd/ask-my-model.service" /etc/systemd/system/ask-my-model.service
install -m 644 "$KIT/systemd/ask-my-model-quicktunnel.service" /etc/systemd/system/ask-my-model-quicktunnel.service
# the fixed address's named tunnel: installed, switched on only from the panel (use-fixed-address)
install -m 644 "$KIT/systemd/ask-my-model-namedtunnel.service" /etc/systemd/system/ask-my-model-namedtunnel.service
systemctl daemon-reload
systemctl enable ask-my-model >/dev/null
if grep -qE '^ASKMYMODEL_SERVICE_CLIENT_ID=.+' "$ENVF" && grep -qE '^ASKMYMODEL_SERVICE_TENANT_ID=.+' "$ENVF"; then
  systemctl restart ask-my-model
  PORT=$(sed -n 's/^ASKMYMODEL_PORT=\([0-9]*\).*/\1/p' "$ENVF" | tail -1); PORT=${PORT:-3220}
  for i in $(seq 1 20); do curl -fsS --max-time 5 "http://127.0.0.1:$PORT/ping" >/dev/null 2>&1 && break; sleep 1; done
  # (it said "installed" also when the service never answered)
  curl -fsS --max-time 5 "http://127.0.0.1:$PORT/ping" || { journalctl -u ask-my-model -n 40 --no-pager || true; die "the AI service was installed but does not answer: journalctl -u ask-my-model -n 80"; }
  echo; "$BASE/kit/check.sh" || true
else
  echo "NEXT: put ASKMYMODEL_SERVICE_CLIENT_ID and ASKMYMODEL_SERVICE_TENANT_ID in $ENVF"
  echo "      (sudo -u askmymodel nano $ENVF), then: sudo systemctl start ask-my-model && sudo $BASE/kit/check.sh"
fi
say "installed. Next: connect the Server Panel (README.txt, step 3), then give the server its web address there (step 4)."
