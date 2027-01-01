#!/usr/bin/env bash
# The Server Panel's encrypted link, its files and its window, tested against a small SSH server on this PC (1.4.7). Nothing
# leaves 127.0.0.1 and nothing of the installed panel is used. Usage: bash tools/test-server-panel.sh [panel source folder]
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); PANEL=${1:-$HERE/../../Server-Panel/Source/panel}
NODE=${NODE:-$(command -v node)}; W=$(mktemp -d); trap 'kill ${PIDS:-} 2>/dev/null' EXIT
# (a new folder in the temp folder for each run, about 30 MB, left there: this script deletes nothing)
echo "test folder: $(cygpath -w "$W")"
FW=/c/Windows/Microsoft.NET/Framework64/v4.0.30319; CSC_DLL=$(ls -d "/c/Program Files/dotnet/sdk/"*/Roslyn/bincore/csc.dll | sort -V | tail -1)
cd "$PANEL" || exit 1
dotnet "$CSC_DLL" -nologo -noconfig -nostdlib+ -nowarn:219,414 -lib:"$(cygpath -w "$FW")" -r:mscorlib.dll -r:System.dll -r:System.Core.dll -r:System.Drawing.dll -r:System.Windows.Forms.dll -r:System.IO.Compression.dll -r:System.IO.Compression.FileSystem.dll -r:System.Security.dll -langversion:7 \
  -main:AskMyModel.LinkTests -out:"$(cygpath -w "$W/t.exe")" Core.cs Native.cs Engine.cs MainForm.cs Forms.cs ServerCore.cs ServerLink.cs ServerForms.cs ServerView.cs ServerHistory.cs ServerControls.cs ServerLook.cs ServerMotion.cs ServerSheet.cs ServerFrame.cs ServerUi.cs ServerKnowledge.cs ServerWindow.cs "$(cygpath -w "$HERE/panel-link-test/LinkTests.cs")" || exit 1
export ASKMYMODEL_NODE=$(cygpath -w "$NODE"); PIDS=""; RUN=(); p=${PORT0:-22140}
for part in link files window live people notes servers buttons wild; do
  # (the wild use also measures how long the window is held: alone, not beside eight others)
  [ "$part" != wild ] || [ ${#RUN[@]} = 0 ] || wait "${RUN[@]}"
  d=$W/$part; mkdir -p "$d"; cp "$W/t.exe" "$HERE/panel-link-test/fakessh.js" "$d/"; echo '{}' > "$d/beh.json"
  (cd "$d" && exec "$NODE" fakessh.js $p) & PIDS="$PIDS $!"
  (cd "$d" && ./t.exe $p $part > out.txt 2>&1; echo $? > code.txt) & RUN+=($!)
  p=$((p + 10))
done
wait "${RUN[@]}"; bad=0
for part in link files window live people notes servers buttons wild; do cat "$W/$part/out.txt"; [ "$(cat "$W/$part/code.txt")" = 0 ] || bad=1; done
exit $bad
