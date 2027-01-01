#!/usr/bin/env bash
# Ask My Model server kit (Linux): the plain runtime bridge (tested by build-bridge.sh), the model definitions and
# the server scripts, as one tar.gz. Refuses private files, like build-setup.sh.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
export PATH="$ROOT/runtime/node26:$PATH"   # (31 Dec 2026) the Node.js line the servers run, not this PC's own
# (18 Dec 2026, the owner's folder plan) every product in its own folder under the master folder C:\AskMyModel:
# Service\Source, Server-Kit\Source, Server-Panel\Source\{panel,installer}; this folder is Build-Tools
MASTER=$(cd "$ROOT/.." && pwd)
PANEL=${PANEL_SRC:-$MASTER/Server-Panel/Source/panel}
INSTALLER=${INSTALLER_SRC:-$MASTER/Server-Panel/Source/installer}
KITSRC=${KIT_SRC:-$MASTER/Server-Kit/Source}
SRC=${BRIDGE_SRC:-$MASTER/Service/Source}
VER=$(grep -o 'BRIDGE_VERSION = `[0-9.]*' "$SRC/src/config/config.js" | grep -o '[0-9.]*$')
[ -n "$VER" ] || { echo "no bridge version in config.js"; exit 1; }
[ "${SKIP_BRIDGE_BUILD:-}" = 1 ] || bash "$ROOT/tools/build-bridge.sh"
# (2.2.27) the kit's scripts parse, have Linux line endings, and askmymodel-admin runs only its fixed actions
bash "$ROOT/tools/test-server-kit.sh" "$KITSRC" || { echo "REFUSED: the server kit's scripts did not pass their checks"; exit 1; }
K=$ROOT/build/server-kit/ask-my-model-server
rm -rf "$ROOT/build/server-kit"; mkdir -p "$K"
cp -r "$KITSRC/." "$K/"
cp -r "$ROOT/build/payload/app/bridge" "$K/bridge"   # (the tested, minified copy)
# (a client kit holds no report: each client teaches it their own; a definition under models\ goes in)
mkdir -p "$K/models"
n=0
for f in "$SRC"/models/*/definition.json; do
  [ -f "$f" ] || continue
  d=$(basename "$(dirname "$f")"); mkdir -p "$K/models/$d"; cp "$f" "$K/models/$d/definition.json"; n=$((n + 1))
done
echo "model definitions in the kit: $n ($(ls "$K/models" | tr '\n' ';'))"
printf '{ "version": "%s", "built": "%s", "for": "Ubuntu 24.04, Node.js 26 LTS" }\n' "$VER" "$(date -u +%Y-%m-%dT%H:%MZ)" > "$K/VERSION.json"
# (2.2.59: the licence texts some packages keep in a .md file stay: their licences ask for it)
find "$K/bridge/node_modules" \( \( -name '*.md' ! -iname 'licen[cs]e*' \) -o -name '*.map' -o -name '.github' \) -prune -exec rm -rf {} +
# (2.2.59, full review 24 Dec 2026: ".env.backup", keys and the server's own secret files were not on the list)
BAD=$(find "$K" \( -name '.env' -o -name '.env.*' -o -name '*.pem' -o -name '*.key' -o -name '*.pfx' -o -name 'id_rsa*' -o -name 'id_ed25519*' -o -path '*/people' -o -name 'tunnel-token*' -o -name 'panel-keys' -o -name '*.bak' -o -name 'semantic-model-metadata.json' -o -name 'saved-questions.json' -o -name 'learned-examples.json' \
  -o -name 'model-value-profile.json' -o -name 'pbi-token.txt' -o -path '*/tests/*' -o -name 'metadata.json' -o -path '*/logs/*' -o -name '*.pbix' \) -print)
[ -z "$BAD" ] || { echo "REFUSED (private files in the kit):"; echo "$BAD"; exit 1; }
grep -rlE "Sql\.Database|MySQL\.Database|File\.Contents|Excel\.Workbook" "$K/models" && { echo "REFUSED: Power Query code in a model definition"; exit 1; } || true
chmod 755 "$K"/*.sh "$K/askmymodel-admin"
mkdir -p "$ROOT/out"
OUT=$ROOT/out/Ask-My-Model-ServerKit-$VER.tar.gz
# (the scripts keep their run permission on Linux whatever Windows' file system says)
tar -C "$ROOT/build/server-kit" --owner=0 --group=0 --mode='u+rwX,go+rX,go-w' -czf "$OUT" ask-my-model-server
sha256sum "$OUT"; du -h "$OUT"
# (2.2.27) signed with the build PC's kit-signing key, when there is one (Build\keys\askmymodel-kit-signing: private, never
# packed, never copied anywhere). The server installs a kit from the Control Panel only with a valid signature.
SIGNKEY=$ROOT/keys/askmymodel-kit-signing
rm -f "$OUT.sig"
if [ -f "$SIGNKEY" ]; then
  ssh-keygen -Y sign -q -f "$SIGNKEY" -n askmymodel-kit "$OUT" && echo "signed: $(basename "$OUT").sig" || { echo "REFUSED: the kit could not be signed"; exit 1; }
else
  echo "not signed at build time (no $SIGNKEY): the Server Panel signs it with its approval key when it installs it"
fi
