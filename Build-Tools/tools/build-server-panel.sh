#!/usr/bin/env bash
# Ask My Model Server Panel: one command to Ask-My-Model-ServerPanel-Setup.exe (1.2.0, 27 Nov 2026).
# The owner's decision: Ask My Model runs on the server, so colleagues install only the panel that watches and manages
# it, plus what Prepare visual needs (the stamping tool, the original visual, the Node runtime that tool runs on).
# No bridge, no AI, no Ollama, no tunnel program. The full package (build-setup.sh) is archived, not continued.
#   1. the panel's core tests (CoreTests.exe), then its link, file and window tests (test-server-panel.sh)
#   2. the Server Panel (ServerPanelProgram.cs as its entry point)
#   3. the payload: checked for anything private or anything of the full package
#   4. the installer (NSIS)
# Windows: run in Git Bash; needs NSIS 3 and the .NET SDK (C# compiler).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
# (18 Dec 2026, the owner's folder plan) every product in its own folder under the master folder C:\AskMyModel:
# Service\Source, Server-Kit\Source, Server-Panel\Source\{panel,installer}; this folder is Build-Tools
MASTER=$(cd "$ROOT/.." && pwd)
PANEL=${PANEL_SRC:-$MASTER/Server-Panel/Source/panel}
INSTALLER=${INSTALLER_SRC:-$MASTER/Server-Panel/Source/installer}
KITSRC=${KIT_SRC:-$MASTER/Server-Kit/Source}
P=$ROOT/build/payload-serverpanel
VER=$(grep -o 'ServerPanelVersion = "[^"]*"' "$PANEL/Core.cs" | cut -d'"' -f2)
BRV=$(grep -o 'BridgeVersion = "[^"]*"' "$PANEL/Core.cs" | cut -d'"' -f2)
grep -q "AssemblyInformationalVersion(\"$VER\")" "$PANEL/ServerPanelAssemblyInfo.cs" || { echo "ServerPanelAssemblyInfo.cs is not $VER"; exit 1; }
echo "== Ask My Model Server Panel $VER (server $BRV or newer)"
cd "$PANEL"
FW=/c/Windows/Microsoft.NET/Framework64/v4.0.30319
CSC_DLL=$(ls -d "/c/Program Files/dotnet/sdk/"*/Roslyn/bincore/csc.dll | sort -V | tail -1)
REFS=(-r:System.dll -r:System.Core.dll -r:System.Drawing.dll -r:System.Windows.Forms.dll -r:System.IO.Compression.dll -r:System.IO.Compression.FileSystem.dll -r:System.Security.dll)
csc() { dotnet "$CSC_DLL" -nologo -noconfig -nostdlib+ -lib:"$(cygpath -w "$FW")" -r:mscorlib.dll "${REFS[@]}" -langversion:7 "$@"; }
[ -f "$ROOT/build/manifest.json" ] || cp "$HOME/.ollama/models/manifests/registry.ollama.ai/library/qwen3/4b-instruct" "$ROOT/build/manifest.json"
csc -nowarn:219 -out:"$(cygpath -w "$ROOT/build/CoreTests.exe")" Core.cs CoreTests.cs ServerCore.cs ServerView.cs ServerHistory.cs ServerKnowledge.cs ServerViewTests.cs
# (23 Dec 2026: on its own line; after "&&" a compile error let the build go on)
# (29 Dec 2026: the program ends with 0 even when a test failed, and the build went on; now the words count)
CORE=$("$ROOT/build/CoreTests.exe" "$(cygpath -w "$ROOT/build/manifest.json")"); echo "$CORE" | tail -1
echo "$CORE" | tail -1 | grep -q ", 0 failed" || { echo "$CORE" | grep "^FAIL"; echo "REFUSED: a core test failed"; exit 1; }
# (1.4.7) the link to the server, the files on this PC and the window, against a pretend ssh.exe
bash "$ROOT/tools/test-server-panel.sh" "$PANEL"
csc -target:winexe -platform:anycpu -optimize+ -win32icon:app.ico -main:AskMyModel.ServerPanelProgram -out:"$(cygpath -w "$ROOT/build/Ask-My-Model-ServerPanel.exe")" \
  ServerPanelProgram.cs ServerPanelAssemblyInfo.cs Core.cs Native.cs Engine.cs MainForm.cs Forms.cs ServerCore.cs ServerLink.cs ServerForms.cs ServerView.cs ServerHistory.cs ServerControls.cs ServerLook.cs ServerMotion.cs ServerSheet.cs ServerFrame.cs ServerUi.cs ServerKnowledge.cs ServerWindow.cs
# the payload
rm -rf "$P"; mkdir -p "$P/runtime" "$P/tools" "$P/visual" "$P/licenses" "$P/docs"
cp "$ROOT/build/Ask-My-Model-ServerPanel.exe" "$P/"
cp "$PANEL/Ask-My-Model-ControlPanel.exe.config" "$P/Ask-My-Model-ServerPanel.exe.config"
mkdir -p "$P/runtime/node"; cp "$ROOT/runtime/node26/node.exe" "$P/runtime/node/"
cp "$ROOT/stamp/stamp-visual.js" "$P/tools/stamp-visual.js"
# (1.4.9) the visual with the address built in comes from its own releases (until 1.4.8: the copy in build/old); exactly the unstamped 1.24.0.0
mkdir -p "$P/visual/original"
OV=$(ls -1 "$MASTER/Visual/Releases"/askMyModelService*.1.24.0.0.pbiviz 2>/dev/null | tail -1)
[ -n "$OV" ] || { echo "REFUSED: the Ask My Model (Service) visual is missing in Visual\Releases"; exit 1; }
cp "$OV" "$P/visual/original/"
# (1.4.0) the Ask My Model visual (its address typed in its Format pane): shipped as built, never stamped
mkdir -p "$P/visual/address"
AV=$(ls -1 "$MASTER/Visual/Releases"/askMyModelQnA*.pbiviz 2>/dev/null | sort -V | tail -1)
[ -n "$AV" ] || { echo "REFUSED: the Ask My Model visual is missing in Visual\Releases"; exit 1; }
cp "$AV" "$P/visual/address/"
cp "$ROOT/licences/Node.js-LICENSE.txt" "$P/licenses/"
sed "s/{{PACKAGE}}/$VER/g; s/{{BRIDGE}}/${BRV%-service}/g" "$ROOT/docs/Server-Panel-Guide.html" > "$P/docs/Server-Panel-Guide.html"
# nothing private, and nothing of the full package (no bridge, AI, Ollama, tunnel program)
BAD=$(find "$P" \( -name '.env' -o -name '.env.*' -o -name '*.bak' -o -name '*.pem' -o -name '*.ppk' -o -name 'servers.txt' -o -name 'panel.txt' -o -name 'history.log' \
  -o -name 'cloudflared*' -o -name 'ollama*' -o -path '*/app/*' -o -name 'server.js' -o -name '*.map' -o -name '*.test.js' -o -path '*/logs/*' \) -print)
[ -z "$BAD" ] || { echo "REFUSED (not for the Server Panel's payload):"; echo "$BAD"; exit 1; }
grep -rq "{{PACKAGE}}\|{{BRIDGE}}" "$P/docs" && { echo "REFUSED: an unstamped version in the guide"; exit 1; } || true
[ "$(ls "$P/visual/original" | grep -c '\.pbiviz$')" = 1 ] || { echo "REFUSED: the original visual is missing"; exit 1; }
[ "$(ls "$P/visual/address" | grep -c '\.pbiviz$')" = 1 ] || { echo "REFUSED: the address visual is missing"; exit 1; }
MAKENSIS=${MAKENSIS:-"/c/Program Files (x86)/NSIS/makensis.exe"}
mkdir -p "$ROOT/out"; cd "$INSTALLER" && "$MAKENSIS" -V2 -DBUILDROOT="$(cygpath -w "$ROOT")" -DVERSION="$VER" Ask-My-Model-ServerPanel.nsi
sha256sum "$ROOT/out/Ask-My-Model-ServerPanel-Setup.exe"
