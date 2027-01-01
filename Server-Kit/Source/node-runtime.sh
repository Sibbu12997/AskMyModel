#!/usr/bin/env bash
# Ask My Model - the Node.js the AI service runs on . The kit names the approved major line in node-version
# (one number, e.g. 26: Node's Active LTS line on 21 Dec 2026); this script installs that line's newest release from
# nodejs.org, checked against nodejs.org's SHASUMS256.txt, unpacked side by side in /opt/ask-my-model/node/<version>,
# with "current" pointing at the one in use and the one before kept (to go back in seconds). Nothing is piped into a
# shell (the NodeSource setup script was: "curl ... | bash").
#   node-runtime.sh ensure     install the approved line when the one in use is older or missing; with no internet,
#                              the server's own Node (20 or newer) is used, so the AI service always has one
#   node-runtime.sh upgrade    the newest release of the approved line (askmymodel-admin upgrade-node)
#   node-runtime.sh rollback   back to the one used before
#   node-runtime.sh version    the one in use (vX.Y.Z), or nothing
#   node-runtime.sh link       "node" by name is this one too, but never in the place of another application's Node.js
# Tests: NODE_DIST (default https://nodejs.org/dist), NODE_HOME (default /opt/ask-my-model/node), NODE_MAJOR_FILE.
set -euo pipefail
export LC_ALL=C
HERE=$(cd "$(dirname "$0")" && pwd)
DIST=${NODE_DIST:-https://nodejs.org/dist}
HOME_DIR=${NODE_HOME:-/opt/ask-my-model/node}
MAJOR_FILE=${NODE_MAJOR_FILE:-$HERE/node-version}
MAJOR=$(tr -cd '0-9' < "$MAJOR_FILE" 2>/dev/null | head -c 3 || true)
[[ "$MAJOR" =~ ^[0-9]{2,3}$ ]] || { echo "ERROR: no approved Node.js line in $MAJOR_FILE" >&2; exit 1; }
case "$(uname -m)" in x86_64|amd64) ARCH=linux-x64 ;; aarch64|arm64) ARCH=linux-arm64 ;; *) echo "ERROR: unsupported processor: $(uname -m)" >&2; exit 1 ;; esac
VER_RE='^v[0-9]{1,3}\.[0-9]{1,4}\.[0-9]{1,4}$'

# a downloaded program is first run as a user with no rights (its version check), never as root.
# ("the unpacked Node.js does not run") /opt/ask-my-model is open only to root and the askmymodel
# group (750), so "nobody" can't even reach the program: the check runs as askmymodel, the account that runs the AI service
# with this Node.js anyway (no root rights); "nobody" only before that account exists (a new install: still open then).
check_user() { if id askmymodel >/dev/null 2>&1; then echo askmymodel; elif id nobody >/dev/null 2>&1; then echo nobody; fi; }
as_nobody() { local u; u=$(check_user); if [ "$(id -u)" = 0 ] && command -v runuser >/dev/null 2>&1 && [ -n "$u" ]; then runuser -u "$u" -- "$@"; else "$@"; fi; }
in_use() { local v; v=$("$HOME_DIR/current/bin/node" --version 2>/dev/null || true); [[ "$v" =~ $VER_RE ]] && printf '%s' "$v"; }
# a switch cut off half-way (no "current" folder) is finished first, so the AI service always has its Node.js
recover() {
  [ -d "$HOME_DIR/current" ] && return 0
  if [ -d "$HOME_DIR/previous" ]; then mv "$HOME_DIR/previous" "$HOME_DIR/current"
  elif [ -d "$HOME_DIR/.swap" ]; then mv "$HOME_DIR/.swap" "$HOME_DIR/current"; fi
  rm -rf "$HOME_DIR/previous.old" 2>/dev/null || true
}
major_of() { printf '%s' "$1" | sed -E 's/^v([0-9]+)\..*/\1/'; }
# (no symbolic links, so the same steps run on every system and are tested on the build PC) "current" is the
# folder in use, "previous" the one before; a new one is unpacked beside them and takes "current" by two renames
# (the running AI service keeps its open program until it restarts)
take() {   # take <unpacked folder>: it becomes "current"; the one in use becomes "previous" (an older "previous" goes)
  rm -rf "$HOME_DIR/previous.old"
  [ -d "$HOME_DIR/previous" ] && mv "$HOME_DIR/previous" "$HOME_DIR/previous.old"
  [ -d "$HOME_DIR/current" ] && mv "$HOME_DIR/current" "$HOME_DIR/previous"
  mv "$1" "$HOME_DIR/current"
  rm -rf "$HOME_DIR/previous.old"
}
# the server's own Node, as the fallback: used only when nothing could be downloaded
use_system() {
  local sys; sys=$(command -v node 2>/dev/null || true)
  [ -n "$sys" ] && [ "$(readlink -f "$sys")" != "$(readlink -f "$HOME_DIR/current/bin/node" 2>/dev/null)" ] || sys=/usr/bin/node
  [ -x "$sys" ] || return 1
  local m; m=$("$sys" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0); [ "$m" -ge 20 ] || return 1
  mkdir -p "$HOME_DIR"; rm -rf "$HOME_DIR/.system"; mkdir -p "$HOME_DIR/.system/bin"; ln -sf "$(readlink -f "$sys")" "$HOME_DIR/.system/bin/node"
  take "$HOME_DIR/.system"
  echo "using the server's own Node.js $("$sys" --version) (the approved v$MAJOR line could not be downloaded)"
}
# the newest release of the approved line: its tarball name as SHASUMS256.txt lists it
newest() {
  local sums; sums=$(curl -fsSL --max-time 60 --proto '=https,file' --proto-redir '=https' "$DIST/latest-v$MAJOR.x/SHASUMS256.txt") || return 1
  local line; line=$(printf '%s\n' "$sums" | grep -E "^[0-9a-f]{64}  node-v$MAJOR\.[0-9]+\.[0-9]+-$ARCH\.tar\.xz$" | head -1)
  [ -n "$line" ] || return 1
  printf '%s\n' "$line"
}
install_newest() {
  local line sha file ver tmp why
  line=$(newest) || { echo "ERROR: could not read the newest Node.js $MAJOR release from $DIST" >&2; return 1; }
  sha=${line%%  *}; file=${line##*  }; ver=${file#node-}; ver=${ver%-$ARCH.tar.xz}
  [[ "$ver" =~ $VER_RE ]] || { echo "ERROR: unexpected release name: $file" >&2; return 1; }
  if [ "$(in_use || true)" = "$ver" ]; then echo "Node.js $ver (already in use)"; return 0; fi
  mkdir -p "$HOME_DIR"; tmp=$(mktemp -d "$HOME_DIR/.dl.XXXXXX")
  trap 'rm -rf "$tmp"' RETURN
  curl -fsSL --max-time 600 --proto '=https,file' --proto-redir '=https' -o "$tmp/$file" "$DIST/$ver/$file" || { echo "ERROR: the download of $file failed" >&2; return 1; }
  [ "$(sha256sum "$tmp/$file" | cut -d' ' -f1)" = "$sha" ] || { echo "ERROR: $file does not match nodejs.org's checksum: not used" >&2; return 1; }
  mkdir -p "$tmp/x"; tar -xJf "$tmp/$file" -C "$tmp/x" --no-same-owner || { echo "ERROR: $file could not be unpacked" >&2; return 1; }
  chmod -R go-w,o+rX "$tmp/x"; chmod o+x "$tmp" "$HOME_DIR" 2>/dev/null || true
  # a program that doesn't start here says why (missing system library, too old a system), never just "no"
  why=$(as_nobody "$tmp/x/node-$ver-$ARCH/bin/node" --version 2>&1 | head -c 300 | tr -cd '[:print:]' || true)
  [ "$why" = "$ver" ] || { echo "ERROR: the unpacked Node.js does not run as $(check_user || echo this account): ${why:-no answer}" >&2; return 1; }
  chown -R root:root "$tmp/x/node-$ver-$ARCH" 2>/dev/null || true; chmod -R go-w "$tmp/x/node-$ver-$ARCH"
  take "$tmp/x/node-$ver-$ARCH"; echo "Node.js $ver installed"
}

mkdir -p "$HOME_DIR" 2>/dev/null || true; recover
case "${1:-}" in
  version) in_use; echo ;;
  link)
    at=/usr/local/bin/node
    if [ ! -x "$HOME_DIR/current/bin/node" ]; then :
    elif { [ ! -e "$at" ] && [ ! -L "$at" ]; } || [[ "$(readlink "$at" 2>/dev/null)" == "$HOME_DIR"/* ]]; then ln -sfn "$HOME_DIR/current/bin/node" "$at"
    else echo "$at belongs to something else on this server: left as it is"; fi ;;
  ensure)
    cur=$(in_use || true)
    if [ -n "$cur" ] && [ "$(major_of "$cur")" -ge "$MAJOR" ]; then echo "Node.js $cur in use"; exit 0; fi
    install_newest && exit 0
    # no download: the server's own Node.js only when there is none in use, or it is newer than the one in use
    if [ -n "$cur" ]; then
      sysv=$(node --version 2>/dev/null || /usr/bin/node --version 2>/dev/null || true)
      if [[ "$sysv" =~ $VER_RE ]] && [ "$(major_of "$sysv")" -gt "$(major_of "$cur")" ]; then use_system && exit 0; fi
      echo "Node.js $cur stays in use (the approved v$MAJOR line could not be downloaded)"; exit 0
    fi
    use_system || { echo "ERROR: no Node.js for the AI service (download failed and none on the server)" >&2; exit 1; } ;;
  upgrade) install_newest ;;
  rollback)
    [ -x "$HOME_DIR/previous/bin/node" ] || { echo "ERROR: no earlier Node.js to go back to" >&2; exit 1; }
    rm -rf "$HOME_DIR/.swap"; mv "$HOME_DIR/current" "$HOME_DIR/.swap"; mv "$HOME_DIR/previous" "$HOME_DIR/current"; mv "$HOME_DIR/.swap" "$HOME_DIR/previous"
    echo "back to Node.js $("$HOME_DIR/current/bin/node" --version)" ;;
  *) echo "usage: node-runtime.sh ensure|upgrade|rollback|version|link" >&2; exit 2 ;;
esac
