#!/usr/bin/env bash
# Ask My Model, PC edition: one setup program for a Windows PC without a server (the service, its control window, both visuals).
#   bash tools/build-pc-kit.sh      needs the service already built and tested by build-bridge.sh (build/payload/app/bridge)
# Ollama and the AI models are not inside: the user installs Ollama, the control window downloads the models and checks them.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); MASTER=$(cd "$ROOT/.." && pwd); PANEL=$MASTER/Server-Panel/Source/panel; INSTALLER=$MASTER/Server-Panel/Source/installer
P=$ROOT/build/payload-pc; B=$ROOT/build/payload/app/bridge
VER=$(grep -o 'PackageVersion = "[^"]*"' "$PANEL/Core.cs" | cut -d'"' -f2); SV=$(grep -o 'PcServiceVersion = "[^"]*"' "$PANEL/Core.cs" | cut -d'"' -f2)
grep -q "BRIDGE_VERSION = \`${SV%-service}" "$MASTER/Service/Source/src/config/config.js" || { echo "REFUSED: Core.cs names service $SV, config.js another"; exit 1; }
[ -f "$B/server.js" ] || { echo "REFUSED: build the service first (tools/build-bridge.sh)"; exit 1; }
echo "== Ask My Model PC edition $VER, service $SV"
rm -rf "$P"; mkdir -p "$P"/{app,runtime/node,runtime/cloudflared,visual/original,visual/address,tools,docs,licenses,config}
cp -r "$B" "$P/app/bridge"; mkdir -p "$P/app/bridge/models"
cp "$ROOT/runtime/node26/node.exe" "$P/runtime/node/"; cp "$ROOT/runtime/cloudflared/cloudflared.exe" "$P/runtime/cloudflared/"
cp "$ROOT/stamp/stamp-visual.js" "$P/tools/"
cp "$MASTER/Visual/Releases"/askMyModelService*.1.24.0.0.pbiviz "$P/visual/original/"; cp "$(ls -1 "$MASTER/Visual/Releases"/askMyModelQnA*.pbiviz | sort -V | tail -1)" "$P/visual/address/"
cp -r "$ROOT/licences/." "$P/licenses/"; sed "s/{{PACKAGE}}/$VER/g; s/\$/\r/" "$INSTALLER/pc-notice.txt" > "$P/licenses/READ-ME-FIRST.txt"
# (inside the setup the guide stands alone: a link to another guide becomes plain text)
sed -E 's#<a [^>]*href="\.\./[^"]*"[^>]*>([^<]*(<[^a/][^>]*>[^<]*</[^a][^>]*>)?[^<]*)</a>#\1#g' "$MASTER/PC-Kit/PC-Guide.html" > "$P/docs/PC-Guide.html"
grep -q 'href="\.\./' "$P/docs/PC-Guide.html" && { echo "REFUSED: the guide in the setup links to a file that is not there"; exit 1; } || true
cd "$PANEL"; FW=/c/Windows/Microsoft.NET/Framework64/v4.0.30319; CSC_DLL=$(ls -d "/c/Program Files/dotnet/sdk/"*/Roslyn/bincore/csc.dll | sort -V | tail -1)
REFS=(-r:System.dll -r:System.Core.dll -r:System.Drawing.dll -r:System.Windows.Forms.dll -r:System.IO.Compression.dll -r:System.IO.Compression.FileSystem.dll -r:System.Security.dll)
csc() { dotnet "$CSC_DLL" -nologo -noconfig -nostdlib+ -lib:"$(cygpath -w "$FW")" -r:mscorlib.dll "${REFS[@]}" -langversion:7 "$@"; }
[ -f "$ROOT/build/manifest.json" ] || cp "$HOME/.ollama/models/manifests/registry.ollama.ai/library/qwen3/4b-instruct" "$ROOT/build/manifest.json"
csc -nowarn:219 -out:"$(cygpath -w "$ROOT/build/CoreTests.exe")" Core.cs CoreTests.cs ServerCore.cs ServerView.cs ServerHistory.cs ServerKnowledge.cs ServerViewTests.cs
CORE=$("$ROOT/build/CoreTests.exe" "$(cygpath -w "$ROOT/build/manifest.json")"); echo "$CORE" | tail -1; echo "$CORE" | tail -1 | grep -q ", 0 failed" || { echo "$CORE" | grep "^FAIL"; echo "REFUSED: a core test failed"; exit 1; }
EXE=Ask-My-Model-ControlPanel.exe
csc -target:winexe -platform:anycpu -optimize+ -win32icon:app.ico -main:AskMyModel.Program -out:"$(cygpath -w "$P/$EXE")" Core.cs Native.cs Engine.cs MainForm.cs Forms.cs Program.cs AssemblyInfo.cs ServerCore.cs
cp "$PANEL/Ask-My-Model-ControlPanel.exe.config" "$P/$EXE.config"
find "$P/app/bridge/node_modules" \( \( -name '*.md' ! -iname 'licen[cs]e*' \) -o -name '*.map' -o -name '.github' -o -name '.eslintrc*' -o -name '.nycrc' -o -name '.editorconfig' \) -prune -exec rm -rf {} +
BAD=$(find "$P" \( -name '.env' -o -name '.env.*' -o -name '*.bak' -o -name '*.pem' -o -name 'semantic-model-metadata.json' -o -name 'saved-questions.json' -o -name 'model-value-profile.json' -o -name 'pbi-token.txt' -o -name '*.map' -o -name '*.test.js' -o -path '*/tests/*' -o -name 'definition.json' -o -name 'metadata.json' -o -path '*/logs/*' -o -name '*.pbix' \) -print)
[ -z "$BAD" ] || { echo "REFUSED (private files in the setup):"; echo "$BAD"; exit 1; }
( cd "$P" && find . -type f ! -path './config/*' -print0 | sort -z | xargs -0 sha256sum | sed 's/ \*\{0,1\}\.\// /; s/^\([0-9a-f]\{64\}\) *\*\{0,1\}/\1  /' ) > "$P/config/install-manifest.txt"
MAKENSIS=${MAKENSIS:-"/c/Program Files (x86)/NSIS/makensis.exe"}; mkdir -p "$ROOT/out"; cd "$INSTALLER" && "$MAKENSIS" -V2 -DBUILDROOT="$(cygpath -w "$ROOT")" -DVERSION="$VER" Ask-My-Model.nsi
sha256sum "$ROOT/out/Ask-My-Model-PC-Setup.exe"; ls -la "$ROOT/out/Ask-My-Model-PC-Setup.exe"
