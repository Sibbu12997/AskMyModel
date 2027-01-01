#!/bin/bash
# The Server Panel's real windows on a made-up server (fakessh.js), on a hidden desktop: pictures, and a list of cut texts.
#   bash run.sh <folder for the pictures> [pages dlg act live more ...]
# Use a neutral folder such as C:\Users\Public\Ask-My-Model-ServerPanel: one picture shows its path.
# Nothing is installed and no real server is used. "more" also needs the panel's runtime, tools and visual folders (from the last build).
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../.." && pwd); OUT=${1:?the folder for the pictures}; shift; mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
FW=/c/Windows/Microsoft.NET/Framework64/v4.0.30319; CSC=$(ls -d "/c/Program Files/dotnet/sdk/"*/Roslyn/bincore/csc.dll | sort -V | tail -1)
# the versions on the pictures: the kit of today, and the newest one in Old
export RPKIT=${RPKIT:-$(grep -oE 'BRIDGE_VERSION = `[0-9.]+' "$ROOT/../Service/Source/src/config/config.js" | grep -oE "[0-9.]+$")}
export RPWAS=${RPWAS:-$(ls "$ROOT/../Server-Kit/Releases/Linux/Old/" | grep -oE "ServerKit-[0-9.]+[0-9]" | cut -c11- | sort -V | tail -1)}
cd "$ROOT/../Server-Panel/Source/panel" || exit 1
dotnet "$CSC" -nologo -noconfig -nostdlib+ -nowarn:219,414,168 -lib:"$(cygpath -w "$FW")" -r:mscorlib.dll -r:System.dll -r:System.Core.dll -r:System.Drawing.dll -r:System.Windows.Forms.dll -r:System.IO.Compression.dll -r:System.IO.Compression.FileSystem.dll -r:System.Security.dll -langversion:7 -main:AskMyModel.Ux -out:"$(cygpath -w "$OUT/ux.exe")" Core.cs Native.cs Engine.cs MainForm.cs Forms.cs ServerCore.cs ServerLink.cs ServerForms.cs ServerView.cs ServerHistory.cs ServerControls.cs ServerLook.cs ServerMotion.cs ServerSheet.cs ServerFrame.cs ServerUi.cs ServerKnowledge.cs ServerWindow.cs "$(cygpath -w "$HERE/Ux.cs")" || exit 1
port=${PORT0:-22400}
for part in ${@:-pages dlg act live more}; do
  d="$OUT/$part"; mkdir -p "$d/out"; cp "$OUT/ux.exe" "$HERE/fakessh.js" "$d/"; echo '{}' > "$d/beh.json"; : > "$d/out/titles.txt"
  if [ "$part" = more ]; then for r in r-good r-goodw; do mkdir -p "$d/$r"; cp -r "$ROOT/build/payload-serverpanel/"{runtime,tools,visual} "$d/$r/"; done; fi
  ( cd "$d" || exit 1; node fakessh.js $port & n=$!; timeout 90 ./ux.exe $port "$part" > out.txt 2>&1; kill $n; echo "== $part"; grep -v "^shot\|^dpi" out.txt | head -20 ) &
  port=$((port + 20))
done
wait
