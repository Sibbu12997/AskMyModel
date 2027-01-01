#!/usr/bin/env bash
# Ask My Model server kit for WINDOWS servers (Windows Server 2019+, Windows 10/11): the same plain runtime bridge and
# model definitions as the Linux kit, with the Windows scripts (Server-Kit\Source-Windows) and AskMyModel-Host.exe,
# as one tar.gz (Windows 10 1809+ / Server 2019+ unpack it with their own tar.exe). Refuses private files, like the
# Linux kit. Run in Git Bash:   bash tools/build-server-kit-windows.sh      (SKIP_BRIDGE_BUILD=1 reuses the last bridge)
#   1. the kit's checks (tests/test-windows-kit.js: every action in test mode, signatures, refusals)
#   2. AskMyModel-Host.exe: compiled, its self-test, and the end-to-end test of the panel's path (SSH side -> pipe ->
#      admin service -> admin tool) with a separate test build that is never packed
#   3. the kit: bridge, model definitions (Power Query refused), scripts
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
export PATH="$ROOT/runtime/node26:$PATH"   # (31 Dec 2026) the Node.js line the servers run, not this PC's own
MASTER=$(cd "$ROOT/.." && pwd)
WINSRC=${WIN_KIT_SRC:-$MASTER/Server-Kit/Source-Windows}
SRC=${BRIDGE_SRC:-$MASTER/Service/Source}
VER=$(grep -o 'BRIDGE_VERSION = `[0-9.]*' "$SRC/src/config/config.js" | grep -o '[0-9.]*$')
[ -n "$VER" ] || { echo "no bridge version in config.js"; exit 1; }
echo "== Ask My Model Windows server kit $VER"
[ "${SKIP_BRIDGE_BUILD:-}" = 1 ] || bash "$ROOT/tools/build-bridge.sh"

# 1. the kit's checks
node "$WINSRC/tests/test-windows-kit.js" || { echo "REFUSED: the Windows kit did not pass its checks"; exit 1; }
# (2.2.63) the server check finds each fault, and a lost server comes back from one backup (the recovery drill)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$WINSRC/tests/test-check.ps1")" || { echo "REFUSED: check.ps1 did not pass its tests"; exit 1; }
if ls "$MASTER/Server-Kit/Releases/Windows/"*.tar.gz >/dev/null 2>&1; then node "$ROOT/tools/recovery-drill/drill.js" | tail -1; [ "${PIPESTATUS[0]}" = 0 ] || { echo "REFUSED: the recovery drill failed (node tools/recovery-drill/drill.js)"; exit 1; }
else echo "no published kit yet: run the recovery drill with this one before it is published (node tools/recovery-drill/drill.js <kit>)"; fi

# 2. AskMyModel-Host.exe (.NET Framework 4: present on every supported Windows)
FW=/c/Windows/Microsoft.NET/Framework64/v4.0.30319
CSC_DLL=$(ls -d "/c/Program Files/dotnet/sdk/"*/Roslyn/bincore/csc.dll | sort -V | tail -1)
csc() { dotnet "$CSC_DLL" -nologo -noconfig -nostdlib+ -lib:"$(cygpath -w "$FW")" -r:mscorlib.dll -r:System.dll -r:System.Core.dll -r:System.ServiceProcess.dll -langversion:7 "$@"; }
mkdir -p "$ROOT/build/windows-host"
HOSTEXE=$ROOT/build/windows-host/AskMyModel-Host.exe
csc -optimize+ -platform:anycpu -out:"$(cygpath -w "$HOSTEXE")" "$(cygpath -w "$WINSRC/host/AskMyModel-Host.cs")"
"$HOSTEXE" --self-test || { echo "REFUSED: AskMyModel-Host.exe's self-test failed"; exit 1; }
# the shipped program has no test path in it
# (.NET keeps its strings as UTF-16)
node -e 'const b=require("fs").readFileSync(process.argv[1]);process.exit(b.includes(Buffer.from("agent-console","utf16le"))||b.includes(Buffer.from("agent-console"))?1:0)' "$(cygpath -w "$HOSTEXE")" \
  || { echo "REFUSED: the test build's mode is in the shipped program"; exit 1; }
# the end-to-end test: a test build (never packed) in a throw-away folder, the admin tool in test mode
E=$(mktemp -d); mkdir -p "$E/bin/node" "$E/kit" "$E/secure" "$E/config" "$E/models"
AGENT=""
trap '[ -n "$AGENT" ] && taskkill //F //PID "$AGENT" >/dev/null 2>&1; rm -rf "$E"' EXIT
csc -define:HOSTTEST -out:"$(cygpath -w "$E/bin/AskMyModel-Host.exe")" "$(cygpath -w "$WINSRC/host/AskMyModel-Host.cs")"
cp "$(command -v node)" "$E/bin/node/node.exe"; cp "$WINSRC/askmymodel-admin.js" "$E/kit/"; cp "$SRC/data/model-library.json" "$E/kit/"; printf 'ASKMYMODEL_PORT=3220\n' > "$E/config/.env"
# (started with its process id kept: only this test program is stopped at the end)
AGENT=$(ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_TEST_ROLE=console powershell.exe -NoProfile -Command "(Start-Process -FilePath '$(cygpath -w "$E/bin/AskMyModel-Host.exe")' -ArgumentList 'agent-console' -WindowStyle Hidden -PassThru).Id" | tr -d '\r')
sleep 2
H=$E/bin/AskMyModel-Host.exe; e2e=0
SSH_ORIGINAL_COMMAND=status timeout 60 "$H" ssh --account askadmin --key - </dev/null | grep -qx 'platform: windows' && e2e=$((e2e + 1)) || echo "FAIL: status through the pipe"
[ "$(printf 'hello world' | SSH_ORIGINAL_COMMAND=receive-definition timeout 60 "$H" ssh --account askadmin --key - | grep -o '([0-9]* bytes)')" = "(11 bytes)" ] && e2e=$((e2e + 1)) || echo "FAIL: input through the pipe"
[ "$(head -c 3000000 /dev/urandom | SSH_ORIGINAL_COMMAND=receive-definition timeout 60 "$H" ssh --account askadmin --key - | grep -o '([0-9]* bytes)')" = "(3000000 bytes)" ] && e2e=$((e2e + 1)) || echo "FAIL: 3 MB through the pipe"
rc=0; SSH_ORIGINAL_COMMAND="status extra" timeout 60 "$H" ssh --account askadmin --key - </dev/null >/dev/null 2>&1 || rc=$?; [ "$rc" = 2 ] && e2e=$((e2e + 1)) || echo "FAIL: the admin tool's refusal code ($rc)"
rc=0; SSH_ORIGINAL_COMMAND="status & calc" timeout 60 "$H" ssh --account askadmin --key - </dev/null >/dev/null 2>&1 || rc=$?; [ "$rc" = 2 ] && e2e=$((e2e + 1)) || echo "FAIL: a shell trick ($rc)"
sleep 20 | SSH_ORIGINAL_COMMAND=status timeout 60 "$H" ssh --account askadmin --key - >/dev/null 2>&1 && e2e=$((e2e + 1)) || echo "FAIL: input left open"
[ "$e2e" = 6 ] || { echo "REFUSED: the end-to-end test of the panel's path failed ($e2e of 6)"; exit 1; }
echo "end-to-end (SSH side -> pipe -> admin service -> admin tool): 6 passed"

# 3. the kit
K=$ROOT/build/server-kit-windows/ask-my-model-server-windows
rm -rf "$ROOT/build/server-kit-windows"; mkdir -p "$K/bin"
for f in install.ps1 uninstall.ps1 check.ps1 panel-access.ps1 panel-accounts.ps1 askmymodel-admin.js askmymodel-admin.cmd env.windows.example README.txt; do cp "$WINSRC/$f" "$K/"; done
cp -r "$WINSRC/iis" "$WINSRC/cloudflared" "$K/"
# (2.2.46) the approved Node.js line: one file shared with the Linux kit (Server-Kit\Source\node-version)
cp "$MASTER/Server-Kit/Source/node-version" "$K/node-version"
cp "$HOSTEXE" "$K/bin/"
cp -r "$ROOT/build/payload/app/bridge" "$K/bridge"   # (the tested, minified copy)
mkdir -p "$K/models"
n=0
for f in "$SRC"/models/*/definition.json; do
  [ -f "$f" ] || continue
  d=$(basename "$(dirname "$f")"); mkdir -p "$K/models/$d"; cp "$f" "$K/models/$d/definition.json"; n=$((n + 1))
done
echo "model definitions in the kit: $n"
printf '{ "version": "%s", "platform": "windows", "built": "%s", "for": "Windows Server 2019+ or Windows 10/11 (64-bit), Node.js 26 LTS" }\n' "$VER" "$(date -u +%Y-%m-%dT%H:%MZ)" > "$K/VERSION.json"
# (2.2.59: the licence texts some packages keep in a .md file stay: their licences ask for it)
find "$K/bridge/node_modules" \( \( -name '*.md' ! -iname 'licen[cs]e*' \) -o -name '*.map' -o -name '.github' \) -prune -exec rm -rf {} +
# (2.2.59, full review 24 Dec 2026: ".env.backup", keys and the server's own secret files were not on the list)
BAD=$(find "$K" \( -name '.env' -o -name '.env.*' -o -name '*.pem' -o -name '*.key' -o -name '*.pfx' -o -name 'id_rsa*' -o -name 'id_ed25519*' -o -path '*/people' -o -name 'tunnel-token*' -o -name 'panel-keys' -o -name '*.bak' -o -name 'semantic-model-metadata.json' -o -name 'saved-questions.json' -o -name 'learned-examples.json' \
  -o -name 'model-value-profile.json' -o -name 'pbi-token.txt' -o -path '*/tests/*' -o -name 'metadata.json' -o -path '*/logs/*' -o -name '*.pbix' \) -print)
[ -z "$BAD" ] || { echo "REFUSED (private files in the kit):"; echo "$BAD"; exit 1; }
grep -rlE "Sql\.Database|MySQL\.Database|File\.Contents|Excel\.Workbook" "$K/models" && { echo "REFUSED: Power Query code in a model definition"; exit 1; } || true
# (Windows line ends for the scripts Windows runs)
for f in "$K"/*.ps1 "$K"/*.cmd; do sed -i 's/\r$//; s/$/\r/' "$f"; done
mkdir -p "$ROOT/out"
OUT=$ROOT/out/Ask-My-Model-ServerKit-Windows-$VER.tar.gz
tar -C "$ROOT/build/server-kit-windows" --owner=0 --group=0 -czf "$OUT" ask-my-model-server-windows
sha256sum "$OUT"; du -h "$OUT"
echo "(signed by the Server Panel with its approval key when it installs the kit, as for the Linux kit)"
