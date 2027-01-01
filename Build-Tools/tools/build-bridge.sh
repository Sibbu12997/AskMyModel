#!/usr/bin/env bash
# 1.1.0: builds the runtime-only Service bridge from the updated bridge (Service\Source; first made
# on 23 Nov 2026), minifies it and runs the full offline suite on both the plain and the minified copy.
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
OUT=$ROOT/build/payload/app/bridge
PLAIN=$ROOT/build/bridge-plain
ESB=$ROOT/tools/node_modules/.bin/esbuild
rm -rf "$PLAIN" "$OUT" "$ROOT/build/test-min" "$ROOT/build/test-plain"
mkdir -p "$PLAIN" "$OUT"
RUNTIME=(server.js package.json package-lock.json service.env.example
  scripts/check-config.js scripts/check-service.js scripts/feedback-report.js scripts/stop-old-bridge.ps1 scripts/index-model.js scripts/index-report.js scripts/receive-definition.js scripts/ai-test.js)
mapfile -t SRCFILES < <(cd "$SRC" && find src -type f | sort)
for f in "${RUNTIME[@]}" "${SRCFILES[@]}"; do mkdir -p "$PLAIN/$(dirname "$f")"; cp "$SRC/$f" "$PLAIN/$f"; done
mkdir -p "$PLAIN/data/glossaries"
for f in business-glossary.json askmymodel-domain.json model-library.json english-words.txt english-words.LICENSE.txt glossaries/README.txt; do cp "$SRC/data/$f" "$PLAIN/data/$f"; done
# (2.2.32) every report glossary, not a fixed list: a new report's glossary (Sales Dashboard) was left out
cp "$SRC"/data/glossaries/*.json "$PLAIN/data/glossaries/"
# (2.2.14) the report pages' layouts (metadata only: page names, titles, field names, labels; scripts/index-report.js)
mkdir -p "$PLAIN/data/dashboards"   # (empty: a client adds its own reports)
( cd "$PLAIN" && npm ci --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null )
cp -r "$PLAIN/." "$OUT/"
find "$OUT" -path "$OUT/node_modules" -prune -o -name '*.js' -print | while read -r f; do
  "$ESB" "$f" --minify --keep-names --legal-comments=none --charset=utf8 --platform=node --format=cjs --target=node20 --log-level=error --outfile="$f.min" && mv "$f.min" "$f"
done
# (16 Dec 2026) BRIDGE_TEST_KINDS=min: the suite once, on the minified copy that ships (the default runs both)
for kind in ${BRIDGE_TEST_KINDS:-plain min}; do
  T=$ROOT/build/test-$kind; mkdir -p "$T"
  if [ $kind = plain ]; then cp -r "$PLAIN/." "$T/"; else cp -r "$OUT/." "$T/"; fi
  cp -r "$SRC/tests" "$T/tests"
  cp "$SRC/scripts/rls-check.js" "$T/scripts/"   # (2.2.63: run from a PC, never shipped to a server; only its test needs it here)
  cp "$SRC/.env.example" "$T/" 2>/dev/null || true
  echo "== test suite: $kind copy =="
  ( cd "$T" && ASKMYMODEL_TEST_STRICT=1 node tests/run-tests.js > "$ROOT/build/test-$kind.log" 2>&1 ) && echo "PASS ($kind)" || { echo "FAIL ($kind)"; grep -n "FAILED\|AssertionError" -A5 "$ROOT/build/test-$kind.log" | head -40; exit 1; }
done
du -sh "$OUT"
