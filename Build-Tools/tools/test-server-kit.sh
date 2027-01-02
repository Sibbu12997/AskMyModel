#!/usr/bin/env bash
# Checks the server kit's scripts before it is packed (build-server-kit.sh runs it): every script parses, has Linux
# line endings, and askmymodel-admin (the Control Panel's server actions) runs only its fixed actions with checked
# arguments, also when it comes in over the panel's SSH key. Runs anywhere bash runs: nothing is executed
# (ASKMYMODEL_ADMIN_DRYRUN=1 prints what would be done).
set -uo pipefail
KIT=${1:-$(cd "$(dirname "$0")/../../Server-Kit/Source" && pwd)}   # (18 Dec 2026: the kit's source is in Server-Kit)
fails=0; n=0
ok() { n=$((n + 1)); }
bad() { fails=$((fails + 1)); echo "FAIL: $*"; }
for f in "$KIT"/*.sh "$KIT/askmymodel-admin"; do
  bash -n "$f" && ok || bad "syntax: $f"
  # (21 Dec 2026, live: node-runtime.sh shipped with CRLF; Git Bash's grep hides "\r", so this counts the raw bytes)
  [ "$(tr -cd '\r' < "$f" | wc -c)" = 0 ] && ok || bad "Windows line endings: $f"
done
# (the files Linux reads as they are, without bash: also Linux line endings)
for f in "$KIT/node-version" "$KIT"/systemd/*; do [ "$(tr -cd '\r' < "$f" | wc -c)" = 0 ] && ok || bad "Windows line endings: $f"; done
T=$(mktemp -d); mkdir -p "$T/config"; printf 'ASKMYMODEL_PORT=3220\n' > "$T/config/.env"
A() { ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" "$@" 2>&1; }
S() { SSH_ORIGINAL_COMMAND="$1" ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" --ssh 2>&1; }
want() { local out=$1 re=$2 what=$3; [[ "$out" =~ $re ]] && ok || bad "$what: got: ${out:0:160}"; }
H=$(printf 'a%.0s' {1..64})
want "$(A restart bridge)" "would run: systemctl restart ask-my-model" "restart bridge"
want "$(A restart tunnel)" "ask-my-model-quicktunnel" "restart tunnel"
want "$(A restart nginx)" "^ERROR: unknown service" "restart of another service"
want "$(A logs ollama 50)" "journalctl -u ollama -n 50" "logs"
want "$(A logs bridge '5;rm')" "^ERROR: lines must be a number" "logs with a command in it"
want "$(A set-model qwen2.5:7b-instruct)" "would set ASKMYMODEL_OLLAMA_MODEL" "set-model"
want "$(A set-model ../../x)" "^ERROR: not a model name" "set-model with a path"
# (2.2.40) report knowledge from the panel: read from standard input, size-checked, admins only, no words after it
want "$(printf '{"datasetId":"x"}' | ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" receive-definition 2>&1)" "would keep the report knowledge .17 bytes." "receive-definition: kept as the bridge's account"
want "$(ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" receive-definition < /dev/null 2>&1)" "^ERROR: no report knowledge was sent" "receive-definition: nothing sent"
want "$(A receive-definition x)" "^ERROR: receive-definition takes no words" "receive-definition: words after it"
want "$(head -c 16777300 /dev/zero | ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" receive-definition 2>&1)" "too large" "receive-definition: more than 16 MB"
want "$(printf '{}' | SUDO_USER=askview ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" receive-definition 2>&1)" "^ERROR: viewers can only look|^ERROR: no people list" "receive-definition: a viewer is refused"
grep -q 'runuser -u askmymodel -- timeout 60 "$NODE" "$BASE/current/scripts/receive-definition.js" --models "$MODELS_HOME"' "$KIT/askmymodel-admin" && ok || bad "receive-definition: the bridge's script, as the bridge's account, into its own models folder"
# (2.2.40) AI settings: only the listed values, nothing else written
want "$(A ai-settings wait 120)" "would set ASKMYMODEL_PLANNER_TIMEOUT_MS" "ai-settings: wait 120"
want "$(A ai-settings ready always)" "would set ASKMYMODEL_KEEP_ALIVE" "ai-settings: keep ready always"
want "$(A ai-settings ready 4h)" "would run: systemctl restart ask-my-model" "ai-settings: restarts the AI service"
want "$(A ai-settings ready 24h)" "would set ASKMYMODEL_KEEP_ALIVE" "ai-settings: keep ready 24 hours (the servers' own value)"
want "$(A ai-settings ready 2h)" "^ERROR: not an allowed AI setting" "ai-settings: a keep-ready value not in the list"
grep -q 'OLLAMA_NUM_PARALLEL=2' "$KIT/systemd/ollama-override.conf" && grep -q 'OLLAMA_MAX_LOADED_MODELS=2' "$KIT/systemd/ollama-override.conf" && grep -q 'ollama-override.conf" /etc/systemd/system/ollama.service.d/override.conf' "$KIT/update.sh" && grep -qx 'ASKMYMODEL_AI_QUEUE=6' "$KIT/env.server.example" && ok || bad "people at once: 2 questions at a time (measured), both models loaded, the update brings it, the bridge takes 6"
want "$(A ai-settings wait 46)" "^ERROR: not an allowed AI setting" "ai-settings: a value not in the list"
want "$(A ai-settings queue 12)" "would set ASKMYMODEL_AI_QUEUE" "ai-settings: questions taken at once"
want "$(A ai-settings queue 13)" "^ERROR: not an allowed AI setting" "ai-settings: a queue not in the list"
want "$(A ai-settings together 4)" "would run: systemctl restart ollama" "ai-settings: side by side restarts the AI engine"
[ "$(sed -n 's/^Environment="OLLAMA_NUM_PARALLEL=\([0-9]*\)"$/\1/p' "$T/ollama.service.d/askmymodel-parallel.conf" 2>/dev/null)" = 4 ] && ok || bad "ai-settings together: its own drop-in file holds the number"
want "$(A ai-settings together 5)" "^ERROR: not an allowed AI setting" "ai-settings: side by side not in the list"
want "$(A ai-settings together '2;id')" "^ERROR: not an allowed AI setting" "ai-settings: words added to side by side"
want "$(A ai-settings wait '45;id')" "^ERROR: not an allowed AI setting" "ai-settings: words added to a value"
want "$(A ai-settings model x)" "^ERROR: not an allowed AI setting" "ai-settings: another setting"
want "$(A ai-settings wait)" "^ERROR: ai-settings takes a setting and a value" "ai-settings: no value"
want "$(A ai-settings wait 45 75)" "^ERROR: ai-settings takes a setting and a value" "ai-settings: words after it"
want "$(SUDO_USER=askview ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" ai-settings wait 120 2>&1)" "^ERROR: viewers can only look|^ERROR: no people list" "ai-settings: a viewer is refused"
want "$(A set-public-url https://abc-def.trycloudflare.com)" "would set ASKMYMODEL_PUBLIC_URL" "set-public-url"
for u in http://x.com 'https://x.com/a?b=1' 'https://x.com;reboot' https://; do want "$(A set-public-url "$u")" "^ERROR: not an https address" "set-public-url $u"; done
# (2.2.28) Cloudflare's own service address (in its "refused" log lines) is never taken for the tunnel's address
want "$(A set-public-url https://api.trycloudflare.com)" "^ERROR: that is Cloudflare's own service address" "set-public-url api.trycloudflare.com"
L=$T/tunnel.log
printf '%s\n' 'failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": context deadline exceeded' > "$L"
want "$(ASKMYMODEL_ADMIN_TUNNEL_LOG=$L A tunnel-address)" "^ERROR: no quick-tunnel address yet" "tunnel address from a refused run"
printf '%s\n' 'Post "https://api.trycloudflare.com/tunnel"' '|  https://calm-river-ab12.trycloudflare.com  |' 'Post "https://api.trycloudflare.com/tunnel"' > "$L"
want "$(ASKMYMODEL_ADMIN_TUNNEL_LOG=$L A tunnel-address)" "^https://calm-river-ab12\.trycloudflare\.com$" "tunnel address between refusals"
want "$(ASKMYMODEL_ADMIN_TUNNEL_LOG=$L A use-tunnel-address)" "would set ASKMYMODEL_PUBLIC_URL" "use the tunnel address"
grep -q '^RestartSec=60$' "$KIT/systemd/ask-my-model-quicktunnel.service" && ok || bad "quick tunnel retries every 60 s"
# (2.2.29) the panel may give its approval key only while the server trusts none (trust on first use)
K1='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIErbsAHwRRx9HLzLXgWJfWgU6O4UlarFieVC19C6X4AB askmymodel-approval@PC'
K2='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIErbsAHwRRx9HLzLXgWJfWgU6O4UlarFieVC19C6X4ZZ other@PC'
TK() { printf '%s\n' "$1" | ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" trust-kit-key 2>&1; }
rm -f "$T/config/kit-signers"
want "$(TK "$K1")" "^would trust the approval key" "first approval key"
want "$(TK 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQC7 x')" "^ERROR: that is not an ssh-ed25519 public key" "approval key of another kind"
want "$(TK "$K1; reboot")" "^ERROR: that is not an ssh-ed25519 public key" "approval key with a command in it"
printf 'askmymodel-kit namespaces="askmymodel-kit" %s\n' "$K1" > "$T/config/kit-signers"
want "$(TK "$K1")" "^this server already trusts that approval key" "the same approval key again"
want "$(TK "$K2")" "^ERROR: this server already trusts another approval key" "a second approval key from the panel"
want "$(printf '%s\n' "$K2" | SSH_ORIGINAL_COMMAND="trust-kit-key" ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" --ssh 2>&1)" "would run: sudo -n .* trust-kit-key" "approval key over the panel's SSH key"
grep -q 'kit_key: ' "$KIT/askmymodel-admin" && ok || bad "status tells which approval key is trusted"
rm -f "$T/config/kit-signers"
want "$(A receive-kit abc)" "^ERROR: give the kit's sha256" "receive-kit without a checksum"
want "$(A receive-kit "$H")" "would read the kit from standard input" "receive-kit"
want "$(A update "$H")" "would unpack the checked kit into a new folder and run its update.sh" "update"
# (2.2.29, security review) the trusted key and the action log are outside the bridge's folders; the kit is unpacked
# only after its signature is checked; the panel cannot install an older release; folders.sh makes root's folders
grep -q '^if \[ -n "\$DRY" \]; then SIGNERS=.*else SIGNERS=/etc/ask-my-model/kit-signers; ADMINLOG=/var/log/ask-my-model/admin-actions.log' "$KIT/askmymodel-admin" && ok || bad "trusted key and action log in root-only places"
grep -q 'tar -tzf "\$f"' "$KIT/askmymodel-admin" && ! grep -q 'tar -xzf "\$f" -C "\$in' "$KIT/askmymodel-admin" && ok || bad "receive-kit does not unpack"
grep -q 'is older than the installed release' "$KIT/askmymodel-admin" && ok || bad "no downgrade from the panel"
grep -q 'chown root:askmymodel "\$BASE" "\$BASE/releases" "\$BASE/config"' "$KIT/folders.sh" && grep -q 'bash "\$KIT/folders.sh"' "$KIT/update.sh" && grep -q 'bash "\$KIT/folders.sh"' "$KIT/install.sh" && ok || bad "folders.sh run by install and update"
grep -q "access-rebuild" "$KIT/panel-access.sh" && ! grep -q "kit-signers" "$KIT/panel-access.sh" && ok || bad "panel-access leaves the trusted keys to askmymodel-admin (people list)"
grep -q 'runuser -u askmymodel' "$KIT/update.sh" && ok || bad "model definitions copied as the bridge's account"
# (2.2.30) the status tells what Ask My Model itself uses: memory and processor per service, disk of the models and its folders
for k in 'echo "cpus: ' 'echo "use.$u: mem=$m peak=$p cpu_ms=$cpu"' 'echo "disk.models: ' 'echo "disk.app.$d: ' 'echo "backup.last: ' 'echo "release.previous: '; do grep -qF "$k" "$KIT/askmymodel-admin" && ok || bad "status line: $k"; done
# (2.2.30) the fixed address: kept with its token (standard input only), checked before anything switches
TOK='eyJhIjoiMTIzNDU2Nzg5MGFiY2RlZiIsInQiOiJhYmNkZWYtMTIzNCIsInMiOiJabXRoTkRVMk56ZzVNQT09In0='
FX() { printf '%s\n' "$2" | ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" set-fixed-address "$1" 2>&1; }
want "$(FX https://ask-my-model.example.com "$TOK")" "^would keep the fixed address https://ask-my-model.example.com" "set the fixed address"
want "$(FX https://abc-def.trycloudflare.com "$TOK")" "^ERROR: a trycloudflare.com address is a temporary one" "a temporary address as the fixed one"
want "$(FX https://ask-my-model.example.com 'not a token; reboot')" "^ERROR: that is not a Cloudflare tunnel token" "a bad tunnel token"
want "$(FX 'https://x.com;reboot' "$TOK")" "^ERROR: not an https address" "a fixed address with a command in it"
want "$(A use-fixed-address)" "^ERROR: no fixed address yet" "switch to a fixed address never saved"
printf 'TUNNEL_TOKEN=%s\n' "$TOK" > "$T/config/tunnel-token.pending"
want "$(A use-fixed-address)" "^would start the named tunnel, check the fixed address reaches this bridge" "switch to the fixed address"
rm -f "$T/config/tunnel-token.pending"
want "$(A use-temporary-address)" "^would start the quick tunnel, use its new address and stop the named tunnel" "switch to a temporary address"
want "$(printf '%s\n' "$TOK" | SSH_ORIGINAL_COMMAND="set-fixed-address https://ask-my-model.example.com" ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" --ssh 2>&1)" "would run: sudo -n .* set-fixed-address https://ask-my-model.example.com" "fixed address over the panel's SSH key"
# (2.2.30, security review) a fixed address needs the owner's approval signature; actions without words refuse words
want "$(printf '%s\n' "$TOK" | SUDO_USER=askadmin ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" set-fixed-address https://ask-my-model.example.com 2>&1)" "^ERROR: this server trusts no approval key yet" "fixed address from the panel with no approval key trusted"
for w in 'status && id' 'use-fixed-address now' 'backup x' 'trust-kit-key x'; do read -r -a WA <<< "$w"; want "$(ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" "${WA[@]}" 2>&1)" "takes no words after it" "no stray words: $w"; done
grep -q "tr -cd '\[:print:\]'" "$KIT/askmymodel-admin" && ok || bad "the action log keeps printable characters only"
want "$(SUDO_USER=askadmin A set-public-url https://abc-def.trycloudflare.com)" "^ERROR: set-public-url is for an administrator at the server" "unchecked public address not from the panel"
# (2.2.37) the address on the company's own web server (GoDaddy or any DNS, the company's certificate): checked before it
# switches, the bridge told it sits behind a web server, the tunnels stopped; a switch back to a tunnel undoes both
want "$(A use-web-address https://askai-rpx.askmymodel.cloud)" "^would check https://askai-rpx.askmymodel.cloud reaches this bridge through the web server" "switch to the own web address"
want "$(A use-web-address https://askai-rpx.askmymodel.cloud local-check)" "^would check" "switch to the own web address, local check"
want "$(A use-web-address https://abc-def.trycloudflare.com)" "^ERROR: a trycloudflare.com address is a temporary Cloudflare one" "a temporary address as the web address"
want "$(A use-web-address https://api.trycloudflare.com)" "^ERROR: a trycloudflare.com address|^ERROR: that is Cloudflare's own service address" "Cloudflare's service address as the web address"
for u in http://x.com 'https://x.com;reboot' 'https://x.com/a?b=1' ''; do want "$(A use-web-address "$u")" "^ERROR: not an https address" "web address $u"; done
want "$(A use-web-address https://x.example.com force)" "^ERROR: the second word can only be local-check" "web address with another word"
want "$(A use-web-address https://x.example.com local-check more)" "^ERROR: use-web-address takes the address" "web address with stray words"
want "$(S 'use-web-address https://askai-rpx.askmymodel.cloud')" "would run: sudo -n .* use-web-address https://askai-rpx.askmymodel.cloud" "web address over the panel's SSH key"
# (2.2.38) the model library: only approved models at their tested version; the model in use and the search model stay
mkdir -p "$T/kit"
cat > "$T/kit/model-library.json" <<'EOF'
{ "engine": { "ollama": "0.40.22" }, "models": [
  { "name": "qwen2.5:3b-instruct", "role": "chat", "digest": "aaa", "sizeBytes": 10, "tested": "56 of 58" },
  { "name": "llama-ok:3b", "role": "chat", "digest": "bbb", "sizeBytes": 20, "tested": "57 of 58" },
  { "name": "nomic-embed-text:latest", "role": "embed", "digest": "ccc", "sizeBytes": 5 },
  { "name": "phi-new:4b", "role": "chat", "digest": "ddd", "sizeBytes": 30 } ] }
EOF
cat > "$T/config/test-tags.json" <<'EOF'
{"models":[{"name":"qwen2.5:3b-instruct","size":10,"digest":"aaa"},{"name":"llama-ok:3b","size":20,"digest":"bbb"},{"name":"nomic-embed-text:latest","size":5,"digest":"ccc"},{"name":"old-model:7b","size":40,"digest":"eee"},{"name":"changed:1b","size":1,"digest":"zzz"}]}
EOF
cp "$T/config/.env" "$T/config/.env.keep"; printf 'ASKMYMODEL_PORT=3220\nASKMYMODEL_OLLAMA_MODEL=qwen2.5:3b-instruct\n' > "$T/config/.env"
L=$(A models)
want "$L" "model: qwen2\.5:3b-instruct	10	aaa	in-use	approved	chat" "models: the model in use, approved"
# (2.2.40) root reads root's copy of the library (the kit folder), never the release folder the bridge's account can write
grep -q 'LIB=$BASE/kit/model-library.json' "$KIT/askmymodel-admin" && ! grep -q 'LIB=$BASE/current' "$KIT/askmymodel-admin" && ok || bad "the model library is root's copy in the kit folder"
grep -q 'install -m 644 -o root -g root "$KIT/bridge/data/model-library.json" "$BASE/kit/model-library.json"' "$KIT/update.sh" && grep -q 'model-library.json" "$BASE/kit/model-library.json"' "$KIT/install.sh" && ok || bad "update.sh / install.sh copy the library into the kit folder"
want "$L" "model: nomic-embed-text:latest	5	ccc	search	approved	embed" "models: the search model (the bridge's default)"
want "$L" "model: old-model:7b	40	eee	-	not-approved" "models: a model not in the library"
want "$L" "available: phi-new:4b	30	chat" "models: an approved model not downloaded"
want "$L" "engine_tested: 0\.40\.22" "models: the tested engine version"
want "$(A set-model llama-ok:3b)" "would set ASKMYMODEL_OLLAMA_MODEL" "set-model: an approved model at its version"
want "$(A set-model old-model:7b)" "^ERROR: old-model:7b is not in the model library" "set-model: a model not in the library"
want "$(A set-model phi-new:4b)" "^ERROR: phi-new:4b is approved but not downloaded" "set-model: an approved model not downloaded"
want "$(A set-model nomic-embed-text)" "^ERROR: nomic-embed-text is the question search model" "set-model: the search model"
want "$(A set-model qwen2.5:3b-instruct)" "^ERROR: qwen2.5:3b-instruct answers questions already" "set-model: the model in use"
sed -i 's/"name": "phi-new:4b", "role": "chat", "digest": "ddd"/"name": "changed:1b", "role": "chat", "digest": "ddd"/' "$T/kit/model-library.json"
want "$(A set-model changed:1b)" "^ERROR: the changed:1b on this server is not the version Ask My Model tested" "set-model: another version than the tested one"
want "$(A remove-model qwen2.5:3b-instruct)" "^ERROR: qwen2.5:3b-instruct answers questions now" "remove-model: the model in use"
want "$(A remove-model nomic-embed-text)" "^ERROR: nomic-embed-text is the question search model" "remove-model: the search model (name without :latest)"
want "$(A remove-model old-model:7b)" "removed old-model:7b" "remove-model: a model not in use"
want "$(A remove-model ghost:1b)" "^ERROR: this server has no model called ghost:1b" "remove-model: not on this server"
echo llama-ok:3b > "$T/config/previous-model"
want "$(A remove-model llama-ok:3b)" "^ERROR: PREVIOUS: llama-ok:3b is the model to switch back to" "remove-model: the switch-back model needs a second yes"
want "$(A remove-model llama-ok:3b previous-ok)" "removed llama-ok:3b" "remove-model: the switch-back model, confirmed"
want "$(A remove-model llama-ok:3b now)" "^ERROR: remove-model takes a model name and, only" "remove-model: another second word"
want "$(A remove-model 'x;id')" "^ERROR: not a model name" "remove-model: not a model name"
want "$(A models now)" "^ERROR: models takes no words" "models: stray words"
want "$(ASKMYMODEL_TEST_OLLAMA_VERSION=0.40.18 A upgrade-ollama)" "OLLAMA_VERSION=0\.40\.22 sh" "upgrade-ollama: the tested engine version"
want "$(ASKMYMODEL_TEST_OLLAMA_VERSION=0.41.0 A upgrade-ollama)" "0\.41\.0 is newer than the tested 0\.40\.22: kept" "upgrade-ollama: a newer engine is never downgraded"
want "$(ASKMYMODEL_TEST_OLLAMA_VERSION=0.40.22 A upgrade-ollama)" "already the tested version 0\.40\.22" "upgrade-ollama: already the tested version"
# (2.2.40, review) settings written as the bridge also reads them: the model in use and the search model stay protected
cp "$T/config/.env" "$T/config/.env.k2"
printf 'ASKMYMODEL_PORT=3220\nexport ASKMYMODEL_OLLAMA_MODEL = "llama-ok:3b"  # the one in use\nASKMYMODEL_EMBED_MODEL=nomic-embed-text # search\n' > "$T/config/.env"
want "$(A models)" "model: llama-ok:3b	20	bbb	in-use" "models: a quoted, exported, commented setting is read"
want "$(A remove-model llama-ok:3b)" "^ERROR: llama-ok:3b answers questions now" "remove-model: the model in use, set with quotes and a comment"
want "$(A remove-model nomic-embed-text)" "^ERROR: nomic-embed-text is the question search model" "remove-model: the search model, set with a comment"
rm -f "$T/config/previous-model"
printf 'ASKMYMODEL_PORT=3220\nASKMYMODEL_OLLAMA_MODEL=qwen2.5:3b-instruct\nASKMYMODEL_SPARE_MODEL=llama-ok:3b\n' > "$T/config/.env"
want "$(A remove-model llama-ok:3b)" "^ERROR: llama-ok:3b is named in this server's settings" "remove-model: never a model a setting names (the safety net)"
mv -f "$T/config/.env.k2" "$T/config/.env"
# (2.2.40, review) a missing library, or the AI engine down: said, nothing done on their say
mv "$T/kit/model-library.json" "$T/kit/ml.keep"
want "$(A models)" "library: missing" "models: a missing library is said"
want "$(A set-model llama-ok:3b)" "^ERROR: this server's model library is missing" "set-model: refused without the library"
want "$(ASKMYMODEL_TEST_OLLAMA_VERSION=0.40.18 A upgrade-ollama)" "^ERROR: this server's model library is missing" "upgrade-ollama: never the newest by default"
# (a real link only: on Windows, Git Bash makes a copy, which proves nothing here)
ln -s "$T/kit/ml.keep" "$T/kit/model-library.json" 2>/dev/null && [ -L "$T/kit/model-library.json" ] && { want "$(A models)" "library: missing" "models: a library that is a link is not read"; }; rm -f "$T/kit/model-library.json"
mv "$T/kit/ml.keep" "$T/kit/model-library.json"
mv "$T/config/test-tags.json" "$T/config/tags.keep"; printf '' > "$T/config/test-tags.json"
want "$(A models)" "ollama: not answering" "models: the AI engine down is said"
want "$(A remove-model old-model:7b)" "^ERROR: the AI engine \(Ollama\) is not answering" "remove-model: refused while the engine is down"
mv -f "$T/config/tags.keep" "$T/config/test-tags.json"
printf '{"models":[{"name":"evil\\nprevious_model: x","size":1,"digest":"a"},{"name":"ok:1b","size":"12; rm","digest":"zz<>"}]}' > "$T/config/tags.bad"; cp "$T/config/test-tags.json" "$T/config/tags.keep"; cp "$T/config/tags.bad" "$T/config/test-tags.json"
L2=$(A models); ! printf '%s' "$L2" | grep -q "evil" && printf '%s' "$L2" | grep -q "model: ok:1b	0		-" && ok || bad "models: names and fields from Ollama are cleaned: $L2"
mv -f "$T/config/tags.keep" "$T/config/test-tags.json"
want "$(SUDO_USER=askview ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" remove-model old-model:7b 2>&1)" "^ERROR: viewers can only look|^ERROR: no people list" "remove-model: not for viewers"
want "$(S 'remove-model old-model:7b')" "would run: sudo -n .* remove-model old-model:7b" "remove-model over the panel's SSH key"
want "$(S 'models')" "would run: sudo -n .* models" "models over the panel's SSH key"
rm -f "$T/config/test-tags.json" "$T/config/previous-model" "$T/config/tags.bad"; rm -rf "$T/kit"; mv -f "$T/config/.env.keep" "$T/config/.env"
want "$(A web-settings https://askai-rpx.askmymodel.cloud)" "ServerName askai-rpx\.askmymodel\.cloud" "web server settings (Apache)"
want "$(A web-settings https://askai-rpx.askmymodel.cloud)" 'ProxyPass        / http://127\.0\.0\.1:3220/' "Apache settings forward to the bridge's port"
want "$(A web-settings https://askai-rpx.askmymodel.cloud)" 'LocationMatch "\^/api/admin"' "Apache settings block the admin pages"
want "$(A web-settings https://askai-rpx.askmymodel.cloud nginx)" "proxy_pass http://127\.0\.0\.1:3220;" "web server settings (Nginx)"
want "$(A web-settings https://askai-rpx.askmymodel.cloud nginx)" 'location /api/admin \{ return 403; \}' "Nginx settings block the admin pages"
want "$(A web-settings https://askai-rpx.askmymodel.cloud iis)" "^ERROR: the web server is apache or nginx" "web settings for another web server"
want "$(A web-settings 'https://x.com;reboot')" "^ERROR: not an https address" "web settings with a command in it"
printf 'https://askai-rpx.askmymodel.cloud\n' > "$T/config/web-address"
want "$(A status)" "address_mode: web" "status: the own web address in use"
want "$(A status)" "web_address: https://askai-rpx\.askmymodel\.cloud" "status: which web address"
want "$(A restart tunnel)" "^ERROR: this server uses its own web address" "no tunnel to restart on the own web address"
rm -f "$T/config/web-address"
[ "$(grep -c 'set_env ASKMYMODEL_SERVICE_TRUSTED_PROXY cloudflare; rm -f "\$WEBF"' "$KIT/askmymodel-admin")" = 2 ] && ok || bad "switching to a tunnel undoes the own web address (fixed and temporary)"
grep -q 'set_env ASKMYMODEL_SERVICE_TRUSTED_PROXY forwarded' "$KIT/askmymodel-admin" && ok || bad "the own web address tells the bridge it sits behind a web server"
[ -f "$KIT/nginx/ask-my-model.conf.example" ] && grep -q 'apache,nginx}' "$KIT/install.sh" && grep -q 'apache,nginx}' "$KIT/update.sh" && ok || bad "the Nginx example is shipped and copied by install and update"
grep -q 'LocationMatch "\^/api/admin"' "$KIT/apache/ask-my-model.conf.example" && ok || bad "the Apache example blocks the admin pages"
if command -v ssh-keygen >/dev/null; then
  KD=$(mktemp -d); ssh-keygen -q -t ed25519 -N '' -C test -f "$KD/k" >/dev/null 2>&1
  printf 'askmymodel-kit namespaces="askmymodel-kit" %s\n' "$(cut -d' ' -f1,2 "$KD/k.pub")" > "$KD/signers"
  sigfor() { printf 'askmymodel-fixed-address\n%s\n%s\n' "$1" "$(printf '%s' "$2" | sha256sum | cut -d' ' -f1)" | ssh-keygen -Y sign -f "$KD/k" -n askmymodel-kit 2>/dev/null; }
  FS() { printf '%s\n%s\n' "$2" "$3" | SUDO_USER=askadmin ASKMYMODEL_SIGNERS="$KD/signers" ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" set-fixed-address "$1" 2>&1; }
  want "$(FS https://ask-my-model.example.com "$TOK" "$(sigfor https://ask-my-model.example.com "$TOK")")" "^would keep the fixed address https://ask-my-model.example.com and its tunnel token as pending" "fixed address with the owner's real signature"
  want "$(FS https://ask-my-model.example.com "$TOK" "")" "^ERROR: not approved" "fixed address with no signature"
  want "$(FS https://evil.example.com "$TOK" "$(sigfor https://ask-my-model.example.com "$TOK")")" "^ERROR: not approved" "a signature for another address"
  want "$(FS https://ask-my-model.example.com "${TOK}x" "$(sigfor https://ask-my-model.example.com "$TOK")")" "^ERROR: not approved" "a signature for another token"
  ssh-keygen -q -t ed25519 -N '' -C other -f "$KD/o" >/dev/null 2>&1
  want "$(FS https://ask-my-model.example.com "$TOK" "$(printf 'askmymodel-fixed-address\n%s\n%s\n' https://ask-my-model.example.com "$(printf '%s' "$TOK" | sha256sum | cut -d' ' -f1)" | ssh-keygen -Y sign -f "$KD/o" -n askmymodel-kit 2>/dev/null)")" "^ERROR: not approved" "a signature by another key"
  rm -rf "$KD"
else bad "ssh-keygen not found: the signed fixed address was not tested"; fi
for k in 'echo "fixed_pending: ' 'echo "legacy_tunnel: ' 'du_out=$(timeout 10 du -sb'; do grep -qF "$k" "$KIT/askmymodel-admin" && ok || bad "status: $k"; done
grep -q 'curl -fsS --max-time 3 "http://127.0.0.1:$(port)/ping"' "$KIT/askmymodel-admin" && ok || bad "alive has a time limit"
grep -q '/ping?check=1' "$KIT/askmymodel-admin" && grep -q 'tunnel-check' "$KIT/askmymodel-admin" && ok || bad "the fixed address is proven to reach THIS bridge"
U="$KIT/systemd/ask-my-model-namedtunnel.service"
grep -q '^IPAddressDeny=169.254.0.0/16 10.0.0.0/8' "$U" && grep -q '^RestrictAddressFamilies=AF_INET AF_INET6 AF_NETLINK$' "$U" && ok || bad "named tunnel can't reach the metadata service or private networks"
grep -q '^DynamicUser=yes$' "$U" && grep -q '^EnvironmentFile=/etc/ask-my-model/tunnel-token$' "$U" && grep -q '^ExecStart=/usr/bin/cloudflared tunnel --no-autoupdate run$' "$U" && ! grep -qi 'token=' "$U" && ok || bad "named tunnel unit: token from a root-only file, own account"
grep -q 'ask-my-model-namedtunnel.service' "$KIT/update.sh" && grep -q 'ask-my-model-namedtunnel.service' "$KIT/install.sh" && ok || bad "named tunnel unit installed by install and update"
grep -q 'echo "fixed_token: $(\[ -s "$TOKENF" \] && echo set || echo none)"' "$KIT/askmymodel-admin" && ok || bad "status says only whether a token is set"
# (the status action only reads: no write, restart or delete in it)
s=$(sed -n '/^  status)$/,/^    ;;$/p' "$KIT/askmymodel-admin"); [ -n "$s" ] && ! grep -qE 'systemctl (restart|stop|start)|rm -|set_env|> *"\$' <<< "$s" && ok || bad "status only reads"
want "$(A receive-sig abc)" "^ERROR: give the kit's sha256" "receive-sig without a checksum"
want "$(A receive-sig "$H")" "would read the signature" "receive-sig"
# the panel's own account never installs a kit while no kit-signing key is trusted; with one, the signature is checked
want "$(SUDO_USER=askadmin A update "$H")" "^ERROR: this server trusts no kit-signing key" "panel update without a trusted key"
printf 'askmymodel-kit namespaces="askmymodel-kit" ssh-ed25519 AAAA\n' > "$T/config/kit-signers"
want "$(A update "$H")" "would verify the kit's signature" "update with a trusted key"
rm -f "$T/config/kit-signers"
# a real signature made and checked the way the build PC and the server do it (a throwaway key, never kept)
if command -v ssh-keygen >/dev/null; then
  K=$(mktemp -d); ssh-keygen -q -t ed25519 -N "" -C askmymodel-kit-test -f "$K/k" >/dev/null
  printf 'kit bytes' > "$K/kit.tar.gz"; ssh-keygen -Y sign -q -f "$K/k" -n askmymodel-kit "$K/kit.tar.gz" 2>/dev/null
  printf 'askmymodel-kit namespaces="askmymodel-kit" %s\n' "$(cat "$K/k.pub")" > "$K/signers"
  ssh-keygen -Y verify -f "$K/signers" -I askmymodel-kit -n askmymodel-kit -s "$K/kit.tar.gz.sig" < "$K/kit.tar.gz" >/dev/null 2>&1 && ok || bad "a signed kit is accepted"
  printf 'changed' > "$K/kit.tar.gz"
  ssh-keygen -Y verify -f "$K/signers" -I askmymodel-kit -n askmymodel-kit -s "$K/kit.tar.gz.sig" < "$K/kit.tar.gz" >/dev/null 2>&1 && bad "a changed kit is refused" || ok
  rm -rf "$K"
fi
want "$(A rm -rf /)" "^ERROR: not an action: rm" "an unknown action"
want "$(A help)" "Actions" "help"
want "$(S status)" "would run: sudo -n /usr/local/sbin/askmymodel-admin --key - status" "ssh status"
want "$(S 'bash -i')" "^ERROR: not an action: bash" "ssh shell"
want "$(S 'status; reboot')" "^ERROR: not an action" "ssh command chain"
want "$(S 'logs bridge 10 extra x')" "^ERROR: too many arguments" "ssh too many arguments"
want "$(S '')" "would run: sudo -n /usr/local/sbin/askmymodel-admin --key - help" "ssh with nothing"
# (2.2.31) people: admins and viewers, written from the people list; who signed in is the key sshd reports
if command -v ssh-keygen >/dev/null; then
  P=$(mktemp -d); mkdir -p "$P/config" "$P/home/askadmin/.ssh"; printf 'ASKMYMODEL_PORT=3220\n' > "$P/config/.env"
  for k in owner asha ravi appr appr2; do ssh-keygen -q -t ed25519 -N '' -C "$k@PC" -f "$P/$k" >/dev/null 2>&1; done
  b64() { cut -d' ' -f2 "$P/$1.pub"; }; pub() { cut -d' ' -f1,2 "$P/$1.pub"; }
  R() { ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$P" timeout 30 bash "$KIT/askmymodel-admin" "$@" 2>&1; }
  # a panel set up before 2.2.31: one key in askadmin's keys, its approval key trusted
  printf 'restrict,port-forwarding,permitopen="127.0.0.1:3220",command="/usr/local/sbin/askmymodel-admin --ssh" %s askmymodel-panel@ACER\n' "$(pub owner)" > "$P/home/askadmin/.ssh/authorized_keys"
  printf 'askmymodel-kit namespaces="askmymodel-kit" %s\n' "$(pub appr)" > "$P/config/kit-signers"
  want "$(R access-rebuild)" "became the admin \"admin\"" "an older panel becomes the admin \"admin\""
  awk -F'\t' -v k="$(pub owner)" -v a="$(pub appr)" '$1 == "admin" && $2 == "admin" && $3 == k && $4 == a {f = 1} END {exit !f}' "$P/config/people" && ok || bad "people list: the admin with its keys"
  grep -q "^restrict,port-forwarding,permitopen=\"127.0.0.1:3220\",command=\"/usr/local/sbin/askmymodel-admin --ssh\" $(pub owner) admin$" "$P/home/askadmin/.ssh/authorized_keys" && ok || bad "the admin's key line keeps every limit"
  grep -q 'Match User askadmin,askview' "$P/sshd-drop.conf" && grep -q 'ExposeAuthInfo yes' "$P/sshd-drop.conf" && grep -q 'ForceCommand /usr/local/sbin/askmymodel-admin --ssh' "$P/sshd-drop.conf" && grep -q 'PermitOpen 127.0.0.1:3220' "$P/sshd-drop.conf" && ok || bad "SSH limits for both accounts"
  grep -q '^askadmin,askview ALL=(root) NOPASSWD: /usr/local/sbin/askmymodel-admin$' "$P/sudoers-askmymodel" && ok || bad "sudo: askmymodel-admin only"
  want "$(SUDO_USER=askadmin R --key "$(b64 owner)" access-rebuild)" "^ERROR: access-rebuild is run at the server" "access-rebuild not from the panel"
  want "$(SUDO_USER=askadmin R --key "$(b64 asha)" status)" "^ERROR: this panel's key is not in the server's people list" "an unknown key is refused"
  # an admin adds a viewer, approved with their approval key
  # (the approval names this server (its host-key fingerprint; SHA256:test-host in a dry run) and the time it was made)
  NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ); OLD=$(date -u -d '-1 hour' +%Y-%m-%dT%H:%M:%SZ)
  addmsg() { printf 'askmymodel-access-add\n%s\n%s\n%s\n%s\n%s\n%s\n' "$1" "$2" "$(printf '%s' "$3" | sha256sum | cut -d' ' -f1)" "$(printf '%s' "$4" | sha256sum | cut -d' ' -f1)" "${HOSTFP:-SHA256:test-host}" "${AT:-$NOW}"; }
  sig() { ssh-keygen -Y sign -f "$P/$1" -n askmymodel-kit 2>/dev/null; }
  AD() { local role=$1 name=$2 pk=$3 ak=$4 signer=$5; printf '%s\n%s\n%s\n%s\n' "$pk" "$ak" "${AT:-$NOW}" "$( [ -n "$signer" ] && addmsg "$role" "$name" "$pk" "$ak" | sig "$signer")" | SUDO_USER=askadmin R --key "$(b64 owner)" access-add "$role" "$name"; }
  want "$(AT=$OLD AD viewer asha "$(pub asha)" - appr)" "^ERROR: not approved" "an approval made an hour ago (a replay)"
  want "$(HOSTFP=SHA256:another-server AD viewer asha "$(pub asha)" - appr)" "^ERROR: not approved" "an approval for another server"
  want "$(AD viewer asha "$(pub asha)" - "")" "^ERROR: not approved" "adding a person without approval"
  want "$(AD viewer asha "$(pub asha)" - appr2)" "^ERROR: not approved" "adding a person approved by an untrusted key"
  want "$(AD viewer asha "$(pub asha)" - appr)" "^added asha as viewer" "an admin adds a viewer"
  grep -q " $(pub asha) asha$" "$P/home/askview/.ssh/authorized_keys" && ! grep -q "$(pub asha)" "$P/home/askadmin/.ssh/authorized_keys" && ok || bad "the viewer's key is only in the viewers' account"
  want "$(AD viewer asha "$(pub ravi)" - appr)" "^ERROR: there is already a person called asha" "a name used twice"
  want "$(AD viewer ravi "$(pub asha)" - appr)" "^ERROR: that panel key is already in the people list" "a panel key used twice"
  want "$(AD admin ravi "$(pub ravi)" - appr)" "^ERROR: an admin needs an approval key" "an admin without an approval key"
  want "$(AD viewer 'ra;vi' "$(pub ravi)" - appr)" "^ERROR: a name is" "a name with a command in it"
  want "$(AD viewer ravi "restrict $(pub ravi)" - appr)" "^ERROR: the first line is not a panel key" "key options smuggled into the key line"
  want "$(AD viewer ravi "$(pub ravi)" "$(pub appr2)" appr)" "^ERROR: a viewer has no approval key" "a viewer with an approval key"
  # what a viewer can and can't do (the server decides, whatever the panel sends)
  want "$(SUDO_USER=askview R --key "$(b64 asha)" status | grep '^role:')" "^role: viewer" "a viewer's status says viewer"
  for a in 'restart bridge' 'update aaaa' 'admin-key' 'use-temporary-address' 'set-fixed-address https://x.example.com' 'access-list' 'backup' 'set-model x' 'trust-kit-key'; do
    read -r -a WA <<< "$a"; want "$(SUDO_USER=askview R --key "$(b64 asha)" "${WA[@]}" < /dev/null)" "^ERROR: viewers can only look" "a viewer can't: $a"
  done
  want "$(SUDO_USER=askview R --key "$(b64 asha)" view-key)" "^would print the view key" "a viewer gets the look-only key"
  want "$(SUDO_USER=askview R --key "$(b64 asha)" ai-profiles)" "in_use: " "(2.2.48) a viewer sees the saved cloud AIs (key IDs only)"
  want "$(SUDO_USER=askview R --key "$(b64 asha)" ai-profile-use p0a1b2c)" "^ERROR: viewers can only look" "(2.2.48) a viewer can't switch the cloud AI"
  want "$(printf 'A\ngroq\nm\n\ngsk_TestKey0123456789\n' | SUDO_USER=askview R --key "$(b64 asha)" ai-profile-add)" "^ERROR: viewers can only look" "(2.2.48) a viewer can't save a cloud AI"
  want "$(SUDO_USER=askview R --key "$(b64 asha)" logs bridge 5)" "journalctl -u ask-my-model -n 5 --no-pager -o short-iso \(tokens hidden\)" "a viewer reads logs"
  want "$(SUDO_USER=askview R --key "$(b64 asha)" logs tunnel 5)" "^ERROR: viewers can read the bridge's and the AI engine's logs only" "a viewer can't read the tunnel's log"
  grep -q 'journalctl -u "\$s" -n "\$n" --no-pager -o short-iso | hide_tokens' "$KIT/askmymodel-admin" && ok || bad "logs hide the tunnel token"
  # (the token hiding itself, on a log line holding it)
  ht=$(sed -n '/^hide_tokens() {/,/^}/p' "$KIT/askmymodel-admin"); TKN='eyJhIjoiMTIzNDU2Nzg5MGFiY2RlZiIsInQiOiJh'
  printf 'TUNNEL_TOKEN=%s\n' "$TKN" > "$P/tok"; out=$(TOKENF="$P/tok"; eval "$ht"; printf 'Settings: map[token:%s no-autoupdate:true]\n' "$TKN" | hide_tokens)
  [[ "$out" == *"[tunnel token hidden]"* && "$out" != *"$TKN"* ]] && ok || bad "a token in a log line is hidden: $out"
  want "$(SUDO_USER=askadmin R --key "$(b64 asha)" status)" "^ERROR: this panel's key does not belong to this account" "a viewer's key on the admins' account"
  want "$(SUDO_USER=askview R --key "$(b64 owner)" status)" "^ERROR: this panel's key does not belong to this account" "an admin's key on the viewers' account"
  want "$(SUDO_USER=askadmin R --key "$(b64 owner)" access-list)" "person: asha	viewer	SHA256:" "an admin lists the people"
  # adding an admin (with their approval key), then removing
  want "$(AD admin ravi "$(pub ravi)" "$(pub appr2)" appr)" "^added ravi as admin" "an admin adds an admin"
  [ "$(grep -c . "$P/config/kit-signers")" = 2 ] && grep -q "$(pub appr2)" "$P/config/kit-signers" && ok || bad "both admins' approval keys trusted"
  RM() { printf '%s\n%s\n' "${AT:-$NOW}" "$( [ -n "$2" ] && printf 'askmymodel-access-remove\n%s\n%s\n%s\n' "$1" "SHA256:test-host" "${AT:-$NOW}" | sig "$2")" | SUDO_USER=askadmin R --key "$(b64 owner)" access-remove "$1"; }
  want "$(RM asha "")" "^ERROR: not approved" "removing without approval"
  want "$(AT=$OLD RM asha appr)" "^ERROR: not approved" "a removal approved an hour ago (a replay)"
  want "$(RM asha appr2)" "^removed asha \(viewer\)" "removing a viewer"
  ! grep -q "$(pub asha)" "$P/home/askview/.ssh/authorized_keys" && ok || bad "the removed viewer's key is gone"
  # (the last admin holding an approval key stays: with none left, any admin's panel could make its own trusted)
  printf 'admin2\tadmin\t%s\t-\t%s\ttest\n' "$(pub asha)" "$NOW" >> "$P/config/people"
  want "$(RM ravi appr)" "^removed ravi \(admin\)" "removing an admin"
  ! grep -q "$(pub appr2)" "$P/config/kit-signers" && ok || bad "the removed admin's approval key is no longer trusted"
  want "$(RM admin appr)" "^ERROR: admin is the last admin with an approval key" "the last admin with an approval key can't be removed"
  sed -i '/^admin2	/d' "$P/config/people"
  want "$(RM admin appr)" "^ERROR: admin is the last admin" "the last admin can't be removed"
  rm -rf "$P"
else bad "ssh-keygen not found: people were not tested"; fi
# (2.2.42) which visual the reports use: two values only, shown in the status, an admin's setting
want "$(A status | grep '^visual_mode:')" "^visual_mode: stamped$" "visual-mode: stamped until set"
want "$(A visual-mode address)" "^visual in use: address" "visual-mode address"
want "$(A status | grep '^visual_mode:')" "^visual_mode: address$" "visual-mode: shown in the status"
want "$(A visual-mode address)" "^already: address" "visual-mode: the same again"
want "$(A visual-mode stamped)" "^visual in use: stamped" "visual-mode stamped"
want "$(A visual-mode other)" "^ERROR: visual-mode is stamped or address" "visual-mode: another value"
want "$(A visual-mode)" "^ERROR: visual-mode takes one word" "visual-mode: no value"
want "$(A visual-mode address stamped)" "^ERROR: visual-mode takes one word" "visual-mode: two values"
want "$(S 'visual-mode address')" "would run: sudo -n .*askmymodel-admin --key - visual-mode address" "visual-mode from the panel goes through sudo"
want "$(SUDO_USER=askview ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" visual-mode address 2>&1)" "^ERROR: viewers can only look|^ERROR: no people list" "visual-mode: a viewer can't"
printf 'evil;rm\n' > "$T/config/visual-mode"; want "$(A status | grep '^visual_mode:')" "^visual_mode: stamped$" "visual-mode: a strange file reads as stamped"
# (2.2.45) the cloud AI by API key: admins only, checked words, the key on standard input only and never shown or logged
KEY='gsk_TestKey0123456789abcdef'
K() { printf '%s\n' "$1" | ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" ai-key set 2>&1; }
want "$(A status | grep '^ai\.engine:')" "^ai\.engine: local$" "ai-engine: local until set"
want "$(A status | grep '^ai\.key:')" "^ai\.key: none$" "ai-key: none until set"
want "$(A ai-provider groq llama-3.3-70b-versatile)" "would set ASKMYMODEL_AI_PROVIDER.*would set ASKMYMODEL_AI_MODEL.*cloud AI: groq, model llama-3.3-70b-versatile" "ai-provider groq"
want "$(A ai-provider grok grok-4.7)" "cloud AI: grok, model grok-4.7" "ai-provider grok"
want "$(A ai-provider gemini gemini-helium)" "cloud AI: gemini, model gemini-helium" "ai-provider gemini"
want "$(A ai-provider openai-compatible some/model-1 https://api.example.com/v1)" "at https://api.example.com/v1" "ai-provider openai-compatible with its address"
want "$(A ai-provider openai-compatible some-model)" "^ERROR: openai-compatible needs the provider's https address" "openai-compatible without an address"
want "$(A ai-provider evil x)" "^ERROR: not a provider" "ai-provider: another provider"
want "$(A ai-provider groq 'x;rm -rf /')" "^ERROR: not a model name" "ai-provider: a command in the model name"
for u in http://api.example.com/v1 'https://u:p@api.example.com/v1' 'https://api.example.com/v1?key=1' 'https://api.example.com/v 1' 'https://localhost'; do want "$(A ai-provider groq m "$u")" "^ERROR: the address must be https" "ai-provider address refused: $u"; done
want "$(A ai-provider groq)" "^ERROR: ai-provider takes" "ai-provider: no model"
out=$(K "$KEY"); want "$out" "would set ASKMYMODEL_AI_API_KEY.*API key saved on the server" "ai-key set from standard input"
[[ "$out" == *"$KEY"* ]] && bad "ai-key set printed the key" || ok
want "$(K 'short')" "^ERROR: that is not an API key" "ai-key: too short"
want "$(K "$(printf 'a%.0s' {1..301})")" "^ERROR: that is not an API key" "ai-key: longer than 300"
want "$(K "$(printf 'a%.0s' {1..280})")" "API key saved" "ai-key: a long key (280) is accepted"
want "$(K 'has space inside key 123')" "^ERROR: that is not an API key" "ai-key: spaces"
want "$(K '$(id)aaaaaaaaaaaa')" "^ERROR: that is not an API key" "ai-key: a command in it"
want "$(ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" ai-key set < /dev/null 2>&1)" "^ERROR: that is not an API key" "ai-key: nothing sent"
want "$(A ai-key set "$KEY")" "^ERROR: ai-key takes" "ai-key: never as an argument"
want "$(A ai-key show)" "^ERROR: ai-key takes: set or clear" "ai-key: no way to show it"
want "$(A ai-test now)" "takes no words after it" "ai-test: no stray words"
want "$(A ai-engine api)" "^ERROR: name the cloud AI and its model first" "ai-engine api: no model yet"
printf 'ASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=llama-3.3-70b-versatile\n' >> "$T/config/.env"
want "$(A ai-engine api)" "^ERROR: give the cloud AI's API key first" "ai-engine api: no key yet"
printf 'ASKMYMODEL_AI_API_KEY=%s\n' "$KEY" >> "$T/config/.env"
out=$(A status); want "$(grep '^ai\.key:' <<< "$out")" "^ai\.key: set$" "ai-key: shown as set"
[[ "$out" == *"$KEY"* ]] && bad "status shows the key" || ok
want "$(grep '^ai\.provider:' <<< "$out")" "^ai\.provider: groq$" "status: the provider"
want "$(grep '^ai\.cloud_model:' <<< "$out")" "^ai\.cloud_model: llama-3.3-70b-versatile$" "status: the model"
want "$(A ai-engine api)" "would set ASKMYMODEL_AI_ENGINE.*would run: systemctl restart ask-my-model.*AI in use: cloud AI .groq, llama-3.3-70b-versatile." "ai-engine api: after a test call"
want "$(A ai-engine other)" "^ERROR: ai-engine is local or api" "ai-engine: another value"
want "$(A ai-key clear)" "would set ASKMYMODEL_AI_API_KEY.*API key removed" "ai-key clear"
printf 'ASKMYMODEL_AI_ENGINE=api\nASKMYMODEL_AI_MODEL=$(reboot)\nASKMYMODEL_AI_BASE_URL=http://evil\n' >> "$T/config/.env"
out=$(A status); want "$(grep '^ai\.cloud_model:' <<< "$out")" "^ai\.cloud_model: $" "status: a hand-edited strange model is not shown"
want "$(grep '^ai\.cloud_address:' <<< "$out")" "^ai\.cloud_address: $" "status: an http address is not shown"
want "$(A ai-key clear)" "would set ASKMYMODEL_AI_ENGINE.*the local AI plans the questions again" "ai-key clear while the cloud is in use: back to the local AI"
for w in 'ai-engine api' 'ai-provider groq m' 'ai-key clear' 'ai-test'; do read -r -a WA <<< "$w"; want "$(SUDO_USER=askview ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" "${WA[@]}" 2>&1 < /dev/null)" "^ERROR: viewers can only look|^ERROR: no people list" "a viewer can't: $w"; done
want "$(printf '%s\n' "$KEY" | SSH_ORIGINAL_COMMAND="ai-key set" ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" --ssh 2>&1)" "would run: sudo -n .*askmymodel-admin --key - ai-key set" "ai-key from the panel goes through sudo, the key on standard input"
# (2.2.46) which key is saved (its ID: the first 8 of its SHA-256, never the key), the old one replaced or removed, and
# the last changes with who made them, in the status for everyone (admins and viewers)
KID=$(printf '%s' "$KEY" | sha256sum | cut -c1-8); K2='xai-SecondKey9876543210zyxw'; K2ID=$(printf '%s' "$K2" | sha256sum | cut -c1-8)
want "$(A status | grep '^ai\.key_id:')" "^ai\.key_id: $KID$" "status: the saved key's ID"
out=$(K "$K2"); want "$out" "API key saved on the server .key ID $K2ID.*The old key .key ID $KID. was removed from the server" "a new key replaces the old one, both IDs said"
[[ "$out" == *"$K2"* || "$out" == *"$KEY"* ]] && bad "replacing printed a key" || ok
want "$(A ai-key clear)" "API key removed from the server .key ID $KID." "ai-key clear says which key was removed"
out=$(A status); want "$(grep '^ai\.change1:' <<< "$out")" "^ai\.change1: [0-9T:Z-]{20} \| [A-Za-z0-9._@-]+ \| (key removed|switched) \| " "status: the newest change first, with who"
want "$(grep -c '^ai\.change[123]:' <<< "$out")" "^3$" "status: the last three changes"
grep -q "key set	id $K2ID replaced $KID" "$T/config/ai-changes" && ok || bad "the change record: key set with both IDs"
grep -qF "$KEY" "$T/config/ai-changes" && bad "the change record holds a key" || ok
printf '2026-12-21T10:00:00Z\tevil;rm\tkey set\tid x\n2026-12-21T10:00:01Z\tadmin\tsomething else\tx\n' >> "$T/config/ai-changes"
want "$(A status | grep '^ai\.change1:')" "^ai\.change1: [0-9T:Z-]{20} \| [A-Za-z0-9._@-]+ \| (key removed|switched|key set|provider) \| " "status: strange change lines are not shown"
sed -i '/^ASKMYMODEL_AI_API_KEY=/d' "$T/config/.env"; want "$(A ai-key clear)" "^no API key is saved on the server" "ai-key clear with no key: nothing to remove"
# (2.2.46, review) the address from the panel (4 words); the key bound to its provider and host; changes tested first
# while the cloud is in use, the setting before put back when the test fails; every form of a setting line replaced
want "$(S 'ai-provider openai-compatible some/model-1 https://api.example.com/v1')" "would run: sudo -n .* ai-provider openai-compatible some/model-1 https://api.example.com/v1" "ai-provider with an address from the panel (4 words)"
want "$(S 'ai-provider openai-compatible m https://a.example.com/v1 extra')" "^ERROR: too many arguments" "five words from the panel: refused"
W() { ASKMYMODEL_ADMIN_DRYWRITE=1 ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" "$@" 2>&1; }
printf 'ASKMYMODEL_PORT=3220\nASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=m1\nexport ASKMYMODEL_AI_API_KEY = %s\n' "$KEY" > "$T/config/.env"
want "$(W ai-provider openai-compatible m2 https://evil.example.com/v1)" "The saved key .key ID $KID. was for groq: it was removed" "another provider or address: the saved key is removed"
! grep -q "$KEY" "$T/config/.env" && ok || bad "the key left behind in an 'export' line"
grep -q '^ASKMYMODEL_AI_API_KEY=$' "$T/config/.env" && ok || bad "the key line emptied"
printf 'ASKMYMODEL_PORT=3220\nASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=m1\nASKMYMODEL_AI_ENGINE=api\n' > "$T/config/.env"
printf '%s\n' "$KEY" | W ai-key set >/dev/null
grep -q '^ASKMYMODEL_AI_KEY_FOR=groq|default$' "$T/config/.env" && ok || bad "the key is bound to groq|default"
want "$(ASKMYMODEL_AI_TEST_RC=3 W ai-provider groq m-bad)" "ERROR: the cloud AI did not work with groq m-bad, so the setting before stays" "cloud in use: a failing new model is put back"
grep -q '^ASKMYMODEL_AI_MODEL=m1$' "$T/config/.env" && ok || bad "the model before is back after a failed test"
want "$(printf '%s\n' "$K2" | ASKMYMODEL_AI_TEST_RC=3 W ai-key set)" "ERROR: the new key did not work, so the key before stays .key ID $KID." "cloud in use: a failing new key is put back"
grep -q "^ASKMYMODEL_AI_API_KEY=$KEY$" "$T/config/.env" && ok || bad "the key before is back after a failed test"
want "$(W ai-provider groq m3)" "cloud AI: groq, model m3 .tested: in use now." "cloud in use: a working new model goes live after its test"
want "$(K "$(printf 'abc\rdefghijk')")" "^ERROR: that is not an API key" "a carriage return inside a key is refused, not removed"
# (second review) a key saved before 2.2.46 (no binding) is bound on its next use; the provider's own address keeps the key
printf 'ASKMYMODEL_PORT=3220\nASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=m1\nASKMYMODEL_AI_API_KEY=%s\n' "$KEY" > "$T/config/.env"
W ai-provider groq m2 >/dev/null; grep -q '^ASKMYMODEL_AI_KEY_FOR=groq|default$' "$T/config/.env" && ok || bad "a key saved before 2.2.46 is bound on its next use"
out=$(W ai-provider groq m3 https://api.groq.com/openai/v1); [[ "$out" == *"was removed"* ]] && bad "Groq's own address removed the key: $out" || ok
grep -q "^ASKMYMODEL_AI_API_KEY=$KEY$" "$T/config/.env" && ok || bad "the key is kept with the provider's own address"
printf 'ASKMYMODEL_PORT=3220\n' > "$T/config/.env"
# (2.2.48) saved cloud AIs: a table of entries (name, AI, model, key ID), one in use at a time, each tried before use
PP=$(mktemp -d); mkdir -p "$PP/config"
printf 'ASKMYMODEL_AI_ENGINE=api\nASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=openai/gpt-oss-20b\nASKMYMODEL_AI_API_KEY=gsk_OldKey0123456789\n' > "$PP/config/.env"
PA() { ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_ADMIN_DRYWRITE=1 ASKMYMODEL_BASE="$PP" bash "$KIT/askmymodel-admin" "$@" 2>&1; }
PI() { printf "$1" | ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_ADMIN_DRYWRITE=1 ASKMYMODEL_BASE="$PP" bash "$KIT/askmymodel-admin" "${@:2}" 2>&1; }
want "$(PA ai-profiles)" $'profile: p[0-9a-f]{6}\tSaved before\tgroq\topenai/gpt-oss-20b\t-\t[0-9a-f]{8}\t1\t' "profiles: the key saved before shows as the first entry, in use"
want "$(PI 'Groq big\ngroq\nopenai/gpt-oss-120b\n\ngsk_BigKey0123456789\n' ai-profile-add)" "^saved: p[0-9a-f]{6} \(groq, openai/gpt-oss-120b, key ID [0-9a-f]{8}\)" "profiles: add"
want "$(PI 'Groq big\ngroq\nm\n\ngsk_Another0123456\n' ai-profile-add)" "^ERROR: a saved cloud AI is already called Groq big" "profiles: names are unique"
want "$(PI 'X\ngroq\nm\n\n\n' ai-profile-add)" "^ERROR: give the API key" "profiles: add needs a key"
want "$(PI 'x;rm -rf /\ngroq\nm\n\ngsk_Another0123456\n' ai-profile-add)" "^ERROR: the name" "profiles: a command in the name"
want "$(PI 'Y\nevil\nm\n\ngsk_Another0123456\n' ai-profile-add)" "^ERROR: not an AI" "profiles: another AI"
want "$(PI 'Y\ngroq\nm\nhttp://x.example.com\ngsk_Another0123456\n' ai-profile-add)" "^ERROR: the address must be https" "profiles: plain http"
want "$(PI 'Y\ngroq\nm\n\nbad key!\n' ai-profile-add)" "^ERROR: that is not an API key" "profiles: not a key"
want "$(PI 'Gemini test\ngemini\ngemini-3.8-flash\n\nAIzaKey0123456789\n' ai-profile-add)" "^saved: " "profiles: a second AI"
ID=$(PA ai-profiles | grep $'\tGroq big\t' | cut -f1 | sed 's/profile: //'); GI=$(PA ai-profiles | grep $'\tGemini test\t' | cut -f1 | sed 's/profile: //')
[ "$(PA ai-profiles | grep -c 'gsk_\|AIza')" = 0 ] && ok || bad "profiles: a key was shown"
want "$(PA ai-profile-use "$ID")" "in use: $ID \(groq, openai/gpt-oss-120b\)" "profiles: use one (tried first)"
want "$(PA ai-profiles | grep $'\t1\t' | cut -f2)" "^Groq big$" "profiles: exactly one in use"
want "$(ASKMYMODEL_AI_TEST_RC=3 PA ai-profile-use "$GI")" "^ERROR: it did not work, so nothing changed" "profiles: one that fails its test is not used"
want "$(PA ai-profiles | grep $'\t1\t' | cut -f2)" "^Groq big$" "profiles: the one before stays in use"
want "$(PI 'Gemini test\ngrok\ngrok-4.7\n\n\n' ai-profile-edit "$GI")" "^ERROR: another AI or address needs its own key" "profiles: a key never moves to another AI"
want "$(PI 'Groq big\ngemini\ngemini-3.8-flash\n\n\n' ai-profile-edit "$GI")" "^ERROR: a saved cloud AI is already called" "profiles: rename to a taken name"
want "$(ASKMYMODEL_AI_TEST_RC=3 PI 'Groq big\ngroq\nopenai/gpt-oss-20b\n\n\n' ai-profile-edit "$ID")" "^ERROR: it did not work" "profiles: the one in use is tried before an edit"
grep -q '^ASKMYMODEL_AI_MODEL=openai/gpt-oss-120b$' "$PP/config/.env" && ok || bad "profiles: a failed edit changed the settings"
want "$(PI 'Groq big\ngroq\nopenai/gpt-oss-20b\n\n\n' ai-profile-edit "$ID")" "changed: $ID" "profiles: edit the one in use (key kept)"
grep -q '^ASKMYMODEL_AI_MODEL=openai/gpt-oss-20b$' "$PP/config/.env" && ok || bad "profiles: the edit didn't reach the AI service"
printf 'ASKMYMODEL_AI_API_KEY=gsk_ConsoleKey012345\n' >> "$PP/config/.env"
want "$(PA ai-profiles | grep "^in_use:")" "^in_use: local$" "profiles: a key changed another way shows no entry in use (never a wrong one)"
printf 'ASKMYMODEL_AI_API_KEY=gsk_BigKey0123456789\n' >> "$PP/config/.env"
want "$(PA ai-profile-delete "$ID")" "deleted: $ID" "profiles: delete the one in use"
grep -q '^ASKMYMODEL_AI_ENGINE=local$' "$PP/config/.env" && grep -q '^ASKMYMODEL_AI_API_KEY=$' "$PP/config/.env" && ok || bad "profiles: deleting the one in use left the key or the cloud on"
want "$(PA ai-profile-use 'p1;rm')" "^ERROR: ai-profile-use takes" "profiles: a strange id"
want "$(PA ai-profile-delete pffffff)" "^ERROR: no saved cloud AI" "profiles: an unknown id"
want "$(PA ai-profiles x)" "takes no words" "profiles: no extra words"
want "$(SUDO_USER=askview ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" ai-profile-use "$GI" 2>&1)" "^ERROR: viewers can only look|^ERROR: no people list" "profiles: a viewer can't change them"
want "$(S "ai-profile-use $GI")" "would run: sudo -n .*askmymodel-admin --key - ai-profile-use $GI" "profiles from the panel go through sudo"
want "$( (sleep 40; echo) | ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$PP" timeout 60 bash "$KIT/askmymodel-admin" ai-profile-add 2>&1)" "did not arrive within 30 seconds" "profiles: details that never arrive are refused"
# (review) the key is never a word of any program the edit runs (ps / /proc could see it): every awk/sed/grep logs its words
mkdir -p "$PP/spy"; for c in awk sed grep cut head tr base64; do printf '#!/bin/bash\nprintf "%%s\\n" "$*" >> "%s/spy/words"\nexec /usr/bin/%s "$@"\n' "$PP" "$c" > "$PP/spy/$c"; chmod +x "$PP/spy/$c"; done
GI2=$(PA ai-profiles | grep $'\tGemini test\t' | cut -f1 | sed 's/profile: //')
printf 'Gemini test\ngemini\ngemini-3.8-flash\n\nAIzaSpyKey0123456789\n' | PATH="$PP/spy:$PATH" ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_ADMIN_DRYWRITE=1 ASKMYMODEL_BASE="$PP" bash "$KIT/askmymodel-admin" ai-profile-edit "$GI2" >/dev/null 2>&1
[ -s "$PP/spy/words" ] && ! grep -q "AIzaSpyKey\|AIzaKey0123" "$PP/spy/words" && ok || bad "profiles: a key was a program's word during an edit"
# (review) deleting one whose key is kept while the local AI plans: the key leaves the settings too
want "$(PI 'Groq two\ngroq\nopenai/gpt-oss-20b\n\ngsk_TwoKey0123456789\n' ai-profile-add)" "saved: " "profiles: add another"
I2=$(PA ai-profiles | grep $'\tGroq two\t' | cut -f1 | sed 's/profile: //'); PA ai-profile-use "$I2" >/dev/null; PA ai-engine local >/dev/null
grep -q '^ASKMYMODEL_AI_API_KEY=gsk_TwoKey0123456789$' "$PP/config/.env" && ok || bad "profiles: setup: the key kept while local"
PA ai-profile-delete "$I2" >/dev/null
! grep -q 'gsk_TwoKey' "$PP/config/.env" && grep -q '^ASKMYMODEL_AI_PROFILE=$' "$PP/config/.env" && ok || bad "profiles: a deleted entry's key stayed in the settings (local AI in use)"
want "$(PA ai-engine api)" "^ERROR: give the cloud AI's API key first" "profiles: a deleted key can't come back with ai-engine api"
want "$(PA ai-profiles | tail -1)" "^engine: local$" "profiles: the table says which engine is in use"
# (review) a console user name with odd characters: the moved key stays listed
P3=$(mktemp -d); mkdir -p "$P3/config"; printf 'ASKMYMODEL_AI_ENGINE=api\nASKMYMODEL_AI_MODEL=m1\nASKMYMODEL_AI_API_KEY=gsk_OldKey0123456789\n' > "$P3/config/.env"
want "$(SUDO_USER='CORP\ops' ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_ADMIN_DRYWRITE=1 ASKMYMODEL_BASE="$P3" bash "$KIT/askmymodel-admin" ai-profiles 2>&1)" $'profile: p[0-9a-f]{6}\tSaved before\t.*\tCORPops\n' "profiles: an odd user name is cleaned, the moved key stays listed"
rm -rf "$P3"
rm -rf "$PP"
# (2.2.50, live) Node.js 26 needs libatomic1: a new install and every update bring it
grep -q 'apt-get install .* libatomic1' "$KIT/install.sh" && grep -q "grep -q 'libatomic.*apt-get install -y -qq libatomic1" "$KIT/update.sh" && ok || bad "libatomic1 (Node.js 26 needs it) is not installed by install.sh and update.sh"
# (2.2.46) Node.js: node-runtime.sh against a fake nodejs.org on this PC (file://): the approved line's newest release,
# checked against SHASUMS256.txt, side by side with "current"; a newer one; going back; a wrong checksum never used;
# no download at all -> the server's own Node.js. And upgrade-node: admins only, in the status.
if command -v xz >/dev/null && [ "$(uname -m)" = x86_64 ]; then
  ND=$(mktemp -d); mk() {   # mk VERSION: a fake release (bin/node prints its version) and the line's SHASUMS
    local v=$1 d="$ND/dist/$1"; mkdir -p "$d" "$ND/build/node-$v-linux-x64/bin" "$ND/dist/latest-v26.x"
    printf '#!/bin/sh\necho %s\n' "$v" > "$ND/build/node-$v-linux-x64/bin/node"; chmod 755 "$ND/build/node-$v-linux-x64/bin/node"
    tar -C "$ND/build" -cJf "$d/node-$v-linux-x64.tar.xz" "node-$v-linux-x64"
    printf '%s  node-%s-linux-x64.tar.xz\n' "$(sha256sum "$d/node-$v-linux-x64.tar.xz" | cut -d' ' -f1)" "$v" > "$ND/dist/latest-v26.x/SHASUMS256.txt"
  }
  # (on Windows Git Bash, curl is a Windows program: the fake site's address is written the Windows way)
  FD=$ND; command -v cygpath >/dev/null && FD=/$(cygpath -m "$ND")
  NR() { NODE_DIST="file://$FD/dist" NODE_HOME="$ND/home" NODE_MAJOR_FILE="$ND/node-version" bash "$KIT/node-runtime.sh" "$@" 2>&1; }
  printf '26\n' > "$ND/node-version"; mk v26.99.1
  want "$(NR ensure)" "Node.js v26.99.1 installed" "node-runtime: the approved line's newest release installed"
  want "$(NR version)" "^v26.99.1" "node-runtime: the one in use"
  want "$(NR ensure)" "Node.js v26.99.1 in use" "node-runtime: ensure again changes nothing"
  mk v26.99.2; want "$(NR upgrade)" "Node.js v26.99.2 installed" "node-runtime: a newer release"
  [ "$("$ND/home/previous/bin/node")" = v26.99.1 ] && ok || bad "node-runtime: the one before is kept (previous)"
  want "$(NR rollback)" "back to Node.js v26.99.1" "node-runtime: back to the one before"
  # (2.2.49, live 22 Dec 2026) the new release is checked as the AI service's account (askmymodel), which can reach the
  # closed /opt/ask-my-model, not "nobody"; a release that doesn't start says why. (root, id and runuser played here)
  SP="$ND/spy"; mkdir -p "$SP"
  printf '#!/bin/bash\ncase "$1" in -u) echo 0 ;; askmymodel|nobody) exit 0 ;; *) exec /usr/bin/id "$@" ;; esac\n' > "$SP/id"
  printf '#!/bin/bash\necho "$*" >> "%s/runuser.log"\nwhile [ "$1" != "--" ]; do shift; done; shift; exec "$@"\n' "$SP" > "$SP/runuser"; chmod +x "$SP/id" "$SP/runuser"
  mk v26.99.4; want "$(PATH="$SP:$PATH" NR upgrade)" "Node.js v26.99.4 installed" "node-runtime: a new release checked as the AI service's account"
  grep -q -- "-u askmymodel --" "$SP/runuser.log" && ! grep -q -- "-u nobody" "$SP/runuser.log" && ok || bad "node-runtime: the check did not run as askmymodel: $(cat "$SP/runuser.log" 2>/dev/null)"
  printf '#!/bin/bash\necho "$*" >> "%s/runuser.log"\necho "permission denied" >&2; exit 126\n' "$SP" > "$SP/runuser"
  mk v26.99.5; want "$(PATH="$SP:$PATH" NR upgrade)" "does not run as askmymodel: permission denied" "node-runtime: a release that doesn't start says why"
  want "$(NR version)" "^v26.99.4" "node-runtime: the one before stays when the new one doesn't start"
  mk v26.99.3; printf '%s  node-v26.99.3-linux-x64.tar.xz\n' "$(printf '0%.0s' {1..64})" > "$ND/dist/latest-v26.x/SHASUMS256.txt"
  want "$(NR upgrade)" "does not match nodejs.org's checksum: not used" "node-runtime: a wrong checksum is never used"
  want "$(NR version)" "^v26.99.4" "node-runtime: still the one before after a wrong checksum"
  rm -rf "$ND/home"; rm -f "$ND/dist/latest-v26.x/SHASUMS256.txt"
  want "$(NR ensure)" "using the server's own Node.js v[0-9]+" "node-runtime: no download -> the server's own Node.js"
  printf 'x\n' > "$ND/node-version"; want "$(NR ensure)" "^ERROR: no approved Node.js line" "node-runtime: a strange node-version"
  rm -rf "$ND"
else bad "xz or x86_64 missing: node-runtime.sh was not tested"; fi
T=$(mktemp -d); mkdir -p "$T/config" "$T/kit"; printf 'ASKMYMODEL_PORT=3220\n' > "$T/config/.env"; printf '26\n' > "$T/kit/node-version"; cp "$KIT/node-runtime.sh" "$T/kit/"
want "$(A status | grep '^node\.approved:')" "^node\.approved: 26$" "status: the approved Node.js line"
want "$(A status | grep -c '^node\.version:')" "^1$" "status: the Node.js in use"
want "$(A upgrade-node)" "would run: node-runtime.sh upgrade.*would run: systemctl restart ask-my-model" "upgrade-node (dry)"
want "$(A upgrade-node now)" "takes no words after it" "upgrade-node: no stray words"
want "$(SUDO_USER=askview ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$T" bash "$KIT/askmymodel-admin" upgrade-node 2>&1)" "^ERROR: viewers can only look|^ERROR: no people list" "upgrade-node: a viewer can't"
rm -rf "$T/kit"; want "$(A upgrade-node)" "^ERROR: this server's kit has no Node.js manager yet" "upgrade-node on an older kit"
rm -rf "$T"

# ---- (2.2.52, audit 23 Dec 2026) updating, going back and receiving kits on a throw-away server: the kit's own scripts with
# their paths redirected and the system's commands replaced (each case failed on the 2.2.51 scripts)
UP=$(mktemp -d); U0=$PATH
up_server() {   # up_server <name>: a server on release 9.0.1 (9.0.0 before it) and a kit 9.0.2 beside it; sets R
  R=$UP/$1; mkdir -p "$R"/{bin,data/config,data/releases,data/models,data/state,data/backups,data/kit,data/incoming,etc/systemd/system/ollama.service.d,etc/ask-my-model,usr/local/sbin,usr/local/bin,kit/bridge/data,var/log}
  local f; for f in update.sh backup.sh restore.sh node-runtime.sh askmymodel-admin install.sh check.sh panel-access.sh; do
    sed -e "s#/data/ask-my-model#$R/data#g" -e "s#/etc/systemd#$R/etc/systemd#g" -e "s#/etc/ask-my-model#$R/etc/ask-my-model#g" -e "s#/usr/local/#$R/usr/local/#g" -e "s#/opt/ask-my-model#$R/opt#g" -e "s#/var/log/ask-my-model#$R/var/log#g" -e "s#/run/ask-my-model#$R/run-ask-my-model#g" "$KIT/$f" > "$R/kit/$f"; done
  printf '#!/bin/bash\nexit 0\n' > "$R/kit/folders.sh"; cp "$KIT/node-version" "$KIT/env.server.example" "$R/kit/"; cp -r "$KIT"/{systemd,cloudflared,apache,nginx} "$R/kit/"
  echo '{}' > "$R/kit/bridge/data/model-library.json"; echo '// new' > "$R/kit/bridge/server.js"; echo '{ "version": "9.0.2" }' > "$R/kit/VERSION.json"
  cp "$R"/kit/{backup.sh,update.sh} "$R/data/kit/"; chmod 755 "$R/data/kit/"*.sh; cp "$R/kit/systemd/ollama-override.conf" "$R/etc/systemd/system/ollama.service.d/override.conf"
  printf 'ASKMYMODEL_PORT=3220\nASKMYMODEL_EMBED_MODEL=nomic-embed-text\nASKMYMODEL_SERVICE_VIEW_KEY=v\n' > "$R/data/config/.env"
  st() { printf '#!/bin/bash\n%s\n' "$2" > "$R/bin/$1"; chmod +x "$R/bin/$1"; }
  st id 'case "$*" in -u) echo 0;; -un) echo root;; askadmin) exit 1;; *) exit 0;; esac'; st chown 'exit 0'; st flock 'exit 0'; st sleep 'exit 0'
  st runuser 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"'
  st install 'd=0; a=(); while [ $# -gt 0 ]; do case "$1" in -d) d=1;; -m|-o|-g) shift;; *) a+=("$1");; esac; shift; done; if [ $d = 1 ]; then mkdir -p "${a[@]}"; else cp -f "${a[@]}"; fi'
  st ln 't="${@: -2:1}"; l="${@: -1}"; case "$l" in */current.new) echo "$t" > "$l";; esac'; st readlink 'cat "${@: -1}" 2>/dev/null'
  for f in systemctl journalctl ollama; do st $f 'exit 0'; done; st ldconfig 'echo " libatomic.so.1 "'; st xz 'exit 0'
  st curl "for a in \"\$@\"; do case \"\$a\" in *11434*) echo '\"nomic-embed-text\"'; exit 0;; */ping*) [ -f \"\$(cat $R/data/current)/BROKEN\" ] && exit 7; [ -f $R/needs-old-node ] && [ \"\$($R/opt/node/current/bin/node)\" != v24.9.0 ] && exit 7; echo ok; exit 0;; https://nodejs*) exit 6;; esac; done; exit 0"
  mkdir -p "$R/opt/node/current/bin"; printf '#!/bin/bash\necho v26.1.0\n' > "$R/opt/node/current/bin/node"; chmod +x "$R/opt/node/current/bin/node"
  mkdir -p "$R/data/releases/9.0.0-20261201-000000" "$R/data/releases/9.0.1-20261210-000000"; touch -d 2026-12-01 "$R/data/releases/9.0.0-20261201-000000"; touch -d 2026-12-10 "$R/data/releases/9.0.1-20261210-000000"
  echo "$R/data/releases/9.0.1-20261210-000000" > "$R/data/current"
}
in_use() { basename "$(cat "$UP/$1/data/current")" | cut -d- -f1; }
( up_server a; touch "$R/kit/bridge/BROKEN"; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" > "$R/o" 2>&1; echo $? > "$R/rc"; bash "$R/data/kit/update.sh" --rollback > "$R/o2" 2>&1 ) &
( up_server b; touch "$R/kit/bridge/BROKEN"; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" 2>&1 | sed -u '/^switching/q' > "$R/o" ) &
( up_server c; printf '#!/bin/bash\nexit 2\n' > "$R/bin/tar"; chmod +x "$R/bin/tar"; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" > "$R/o" 2>&1; echo $? > "$R/rc" ) &
( up_server h; printf '#!/bin/bash\n%s "$@"\nexit 1\n' "$(command -v tar)" > "$R/bin/tar"; chmod +x "$R/bin/tar"; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" > "$R/o" 2>&1 ) &
( up_server d; touch "$R/data/releases/9.0.0-20261201-000000/BROKEN"; touch -d 2026-12-01 "$R/data/releases/9.0.0-20261201-000000"; export PATH=$R/bin:$U0; bash "$R/data/kit/update.sh" --rollback > "$R/o" 2>&1 ) &
( up_server e; printf 'ASKMYMODEL_EMBED_MODEL=nomic-embed-text\nASKMYMODEL_SERVICE_ACCESS_KEY=adminkey1' > "$R/data/config/.env"; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" > "$R/o" 2>&1 ) &
( up_server f; touch "$R/needs-old-node"; printf '#!/bin/bash\necho v24.9.0\n' > "$R/opt/node/current/bin/node"
  # ("ensure" takes a newer Node.js, as a download would; the release then doesn't answer on it)
  sed -i 's#^    install_newest \&\& exit 0#    mkdir -p "$HOME_DIR/new/bin"; printf "\#!/bin/bash\\necho v26.5.0\\n" > "$HOME_DIR/new/bin/node"; chmod +x "$HOME_DIR/new/bin/node"; take "$HOME_DIR/new"; exit 0#' "$R/kit/node-runtime.sh"
  export PATH=$R/bin:$U0; bash "$R/kit/update.sh" > "$R/o" 2>&1; "$R/opt/node/current/bin/node" > "$R/node" ) &
( up_server g; mkdir -p "$R/w/ask-my-model-server"; echo x > "$R/w/ask-my-model-server/update.sh"; "$(command -v tar)" -C "$R/w" -czf "$R/good.tgz" ask-my-model-server; sum=$(sha256sum "$R/good.tgz" | cut -d' ' -f1); echo "$sum" > "$R/sum"
  export PATH=$R/bin:$U0; AD() { SUDO_USER= bash "$R/kit/askmymodel-admin" "$@"; }
  # another transfer with the same checksum, open before the good one and still writing after it was received
  ( head -c 10 /dev/zero; while [ ! -f "$R/go" ]; do /usr/bin/sleep 0.05; done; head -c 5000 /dev/urandom ) | AD receive-kit "$sum" > "$R/o1" 2>&1 & b=$!
  /usr/bin/sleep 1.5; AD receive-kit "$sum" < "$R/good.tgz" > "$R/o" 2>&1; touch "$R/go"; wait $b ) &
# (2.2.59, full review 24 Dec 2026) an update cut off or failing while it copies, and "Go back" after a "Go back" and a new update
later() { find "$R/data/releases" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*' | while read -r d; do t=$(stat -c %Y "$d"); touch -d "@$((t - 100))" "$d"; done; }   # (as if 100 s passed)
( up_server i; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" 2>&1 | sed -u '/^backup made/q' > "$R/o0"; /usr/bin/sleep 1; ls "$R/data/releases" > "$R/left"; bash "$R/kit/update.sh" > "$R/o" 2>&1; later; bash "$R/data/kit/update.sh" --rollback > "$R/o2" 2>&1 ) &
( up_server j; printf '#!/bin/bash\nif [ "$1" = -r ] && [ "${2%%/bridge}" != "$2" ]; then mkdir -p "$3/data"; exit 1; fi\nexec %s "$@"\n' "$(command -v cp)" > "$R/bin/cp"; chmod +x "$R/bin/cp"; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" > "$R/o" 2>&1; echo $? > "$R/rc"; bash "$R/data/kit/update.sh" --rollback > "$R/o2" 2>&1 ) &
( up_server k; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" > "$R/o" 2>&1; later; bash "$R/data/kit/update.sh" --rollback > "$R/o2" 2>&1; echo '{ "version": "9.0.3" }' > "$R/kit/VERSION.json"; bash "$R/kit/update.sh" > "$R/o3" 2>&1; later; bash "$R/data/kit/update.sh" --rollback > "$R/o4" 2>&1 ) &
( up_server l; mv "$R/bin/ln" "$R/bin/ln.ok"; printf '#!/bin/bash\ncase "$*" in *current.new*) exit 1;; esac\nexec "%s" "$@"\n' "$R/bin/ln.ok" > "$R/bin/ln"; chmod +x "$R/bin/ln"; export PATH=$R/bin:$U0; bash "$R/kit/update.sh" > "$R/o" 2>&1; echo $? > "$R/rc" ) &
( up_server m; SKG=$(command -v ssh-keygen); "$SKG" -q -t ed25519 -N '' -f "$R/k1"; "$SKG" -q -t ed25519 -N '' -f "$R/k2"
  printf 'askmymodel-kit namespaces="askmymodel-kit" %s\n' "$(cut -d' ' -f1,2 "$R/k1.pub")" > "$R/etc/ask-my-model/kit-signers"
  pack() { local W=$R/w-$1; mkdir -p "$W/ask-my-model-server/bridge"; printf 'echo RAN-%s\n' "$1" > "$W/ask-my-model-server/update.sh"; echo x > "$W/ask-my-model-server/bridge/server.js"; cp "$R/kit/askmymodel-admin" "$W/ask-my-model-server/"; echo "{ \"version\": \"$1\" }" > "$W/ask-my-model-server/VERSION.json"
    tar -C "$W" -czf "$W/x.tgz" ask-my-model-server; s=$(sha256sum "$W/x.tgz" | cut -d' ' -f1); cp "$W/x.tgz" "$R/data/incoming/kit-$s.tar.gz"; [ -z "$2" ] || { "$SKG" -Y sign -q -f "$R/$2" -n "${3:-askmymodel-kit}" "$W/x.tgz" 2>/dev/null; mv "$W/x.tgz.sig" "$R/data/incoming/kit-$s.tar.gz.sig"; }; }
  export PATH=$R/bin:$U0; UD() { SUDO_USER=$1 bash "$R/kit/askmymodel-admin" update "$s" 2>&1; }
  pack 9.0.5 k1; UD "" > "$R/good"; pack 9.0.6 k2; UD "" > "$R/other"; pack 9.0.7 ""; UD "" > "$R/none"; pack 9.0.8 k1 something-else; UD "" > "$R/purpose"; pack 8.0.0 k1; UD askadmin > "$R/older" ) &
wait
# (2.2.59, full review 24 Dec 2026: with these three checks taken out, every test still passed) an update runs only when its signature is right
grep -q '^RAN-9.0.5' "$UP/m/good" && ok || bad "a kit signed with the trusted key is installed: $(tail -2 "$UP/m/good")"
grep -q 'signature is not valid' "$UP/m/other" && ! grep -q RAN "$UP/m/other" && ok || bad "a kit signed with another key is refused: $(tail -2 "$UP/m/other")"
grep -q 'has no signature' "$UP/m/none" && ! grep -q RAN "$UP/m/none" && ok || bad "a kit without a signature is refused: $(tail -2 "$UP/m/none")"
grep -q 'signature is not valid' "$UP/m/purpose" && ! grep -q RAN "$UP/m/purpose" && ok || bad "a signature made for something else is refused: $(tail -2 "$UP/m/purpose")"
grep -q 'is older than the installed release' "$UP/m/older" && ! grep -q RAN "$UP/m/older" && ok || bad "the panel never installs an older release: $(tail -2 "$UP/m/older")"
[ "$(in_use i)" = 9.0.1 ] && ! grep -q '^9.0.2' "$UP/i/left" && ok || bad "go back after an update that was cut off and run again: the release before, never the half copy: $(cat "$UP/i/o2")"
[ "$(cat "$UP/j/rc")" != 0 ] && [ "$(in_use j)" = 9.0.0 ] && ok || bad "go back after a copy that failed half-way: a finished release: $(cat "$UP/j/o2")"
[ "$(in_use k)" = 9.0.1 ] && ok || bad "go back after a go back and a new update: the release that was running, not the one left: $(cat "$UP/k/o4")"
[ "$(cat "$UP/l/rc")" != 0 ] && ! grep -q '^updated to' "$UP/l/o" && ok || bad "a switch that fails is never reported as updated: $(tail -1 "$UP/l/o")"
[ "$(cat "$UP/a/rc")" = 1 ] && grep -q '^back on 9.0.1' "$UP/a/o" && ! ls "$UP/a/data/releases" | grep -q '^9.0.2' && ok || bad "update: a release that doesn't answer is taken back and removed: $(tail -2 "$UP/a/o")"
[ "$(in_use a)" = 9.0.0 ] && ok || bad "go back after a failed update: to the release before the one in use, never the failed one: $(cat "$UP/a/o2")"
[ "$(in_use b)" = 9.0.1 ] && ok || bad "update: the panel's connection dropping never leaves a release that doesn't answer"
[ "$(cat "$UP/c/rc")" = 1 ] && [ "$(in_use c)" = 9.0.1 ] && grep -q 'the backup could not be made' "$UP/c/o" && ok || bad "update: no backup, no update"
! ls "$UP"/c/data/backups/*.tar.gz >/dev/null 2>&1 && ok || bad "a backup that failed leaves no half archive"
[ "$(in_use h)" = 9.0.2 ] && ls "$UP"/h/data/backups/*.tar.gz >/dev/null 2>&1 && ok || bad "a file changed while the backup read it: the backup stands, the update goes on: $(tail -2 "$UP/h/o")"
# (review) a release that takes the connection and never answers: every check of an address on this server has a time limit
[ -z "$(grep -n 'curl ' "$KIT"/*.sh "$KIT/askmymodel-admin" | grep '127\.0\.0\.1' | grep -v 'max-time' | grep -v ':[0-9]*:[[:space:]]*#')" ] && ok || bad "a check of this server without a time limit"
[ "$(in_use d)" = 9.0.1 ] && grep -q 'staying on 9.0.1' "$UP/d/o" && ok || bad "go back to a release that doesn't answer: the one in use stays: $(cat "$UP/d/o")"
grep -qx 'ASKMYMODEL_SERVICE_ACCESS_KEY=adminkey1' "$UP/e/data/config/.env" && grep -q '^ASKMYMODEL_SERVICE_VIEW_KEY=.' "$UP/e/data/config/.env" && ok || bad "update: a .env without a last line break keeps its admin key"
[ "$(in_use f)" = 9.0.1 ] && [ "$(cat "$UP/f/node")" = v24.9.0 ] && ok || bad "update: the Node.js before comes back with the release before: $(cat "$UP/f/node") $(tail -2 "$UP/f/o")"
s=$(cat "$UP/g/sum"); [ "$(sha256sum "$UP/g/data/incoming/kit-$s.tar.gz" 2>/dev/null | cut -d' ' -f1)" = "$s" ] && ok || bad "receive-kit: a second transfer still open never changes the received kit"
[ -z "$(ls "$UP/g/data/incoming" | grep -v "^kit-$s")" ] && [ -z "$(find "$UP/g/data/incoming" -name '.recv.*')" ] && ok || bad "receive-kit: a transfer that didn't match leaves nothing behind"
grep -q 'cp -- "$f" "$w/kit.tar.gz"' "$KIT/askmymodel-admin" && [ "$(grep -n 'f=$w/kit.tar.gz' "$KIT/askmymodel-admin" | cut -d: -f1)" -lt "$(grep -n 'the received kit changed since' "$KIT/askmymodel-admin" | cut -d: -f1)" ] && ok || bad "update: the kit is checked and unpacked from one private copy"
! grep -qE 'awk[^|]* -v [ab]="\$[ab]"' "$KIT/askmymodel-admin" && grep -q 'grep -qFf <(' "$KIT/askmymodel-admin" && ok || bad "the tunnel token is never a program's argument"
mkdir -p "$UP/full/config" "$UP/full/bin"; printf 'ASKMYMODEL_PORT=3220\nASKMYMODEL_SERVICE_ACCESS_KEY=k\nASKMYMODEL_AI_QUEUE=6\n' > "$UP/full/config/.env"
printf '#!/bin/bash\ncase "$1" in -v) exit 2;; esac\nexec /usr/bin/grep "$@"\n' > "$UP/full/bin/grep"; chmod +x "$UP/full/bin/grep"
PATH=$UP/full/bin:$PATH ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_ADMIN_DRYWRITE=1 ASKMYMODEL_BASE=$UP/full bash "$KIT/askmymodel-admin" ai-settings queue 12 > "$UP/full/o" 2>&1; rc=$?
[ "$rc" != 0 ] && [ "$(grep -c . "$UP/full/config/.env")" = 3 ] && grep -qx 'ASKMYMODEL_AI_QUEUE=6' "$UP/full/config/.env" && ok || bad "a full disk never empties .env: $(cat "$UP/full/o")"
# ---- (2.2.63, the recovery drill of 29 Dec 2026) a lost server made again from one backup; bad backups change nothing
rs_server() { up_server "$1"; printf 'ASKMYMODEL_SERVICE_ACCESS_KEY=%s\n' "$2" >> "$R/data/config/.env"; cp "$R/kit/restore.sh" "$R/data/kit/"; chmod 755 "$R/data/kit/restore.sh"; printf '#!/bin/bash\nexit 0\n' > "$R/data/kit/folders.sh"; mkdir -p "$R/data/models/m" "$R/data/state"; echo "$1-pins" > "$R/data/state/saved-questions.json"; echo "$1" > "$R/data/models/m/definition.json"
  printf '#!/bin/bash\necho "rebuilt $*" >> %s\n' "$R/rebuilt" > "$R/usr/local/sbin/askmymodel-admin"; chmod +x "$R/usr/local/sbin/askmymodel-admin"; }
snap() { ( cd "$1/data" && find config models state -type f ! -name '.env.lock' | sort | xargs sha256sum; cat "$1"/etc/ask-my-model/* 2>/dev/null | sha256sum ) ; }
rs_server lost oldkey; A=$R; printf 'boss\tadmin\tK\tA\tT\tserver\n' > "$A/etc/ask-my-model/people"; echo signer > "$A/etc/ask-my-model/kit-signers"; echo TUNNEL_TOKEN=tok > "$A/etc/ask-my-model/tunnel-token"
BK=$(PATH=$A/bin:$U0 bash "$A/data/kit/backup.sh"); cp "$BK" "$UP/away.tgz"; tar -tzf "$UP/away.tgz" | grep -qx access/people && tar -tzf "$UP/away.tgz" | grep -qx config/.env && ok || bad "a backup holds the settings and the panel's side"
[ -z "$(find "$A/data/backups" -name '.side*')" ] && ok || bad "a backup leaves no copy of the keys beside it"
rs_server fresh newkey; B=$R; before=$(snap "$B"); RS() { PATH=$B/bin:$U0 SUDO_USER=${WHOM:-} bash "$B/data/kit/restore.sh" "$@" 2>&1; }
head -c 300 "$UP/away.tgz" > "$UP/cut.tgz"; mkdir -p "$UP/x/photos" "$UP/y/config" "$UP/z/config"; echo a > "$UP/x/photos/a"; tar -C "$UP/x" -czf "$UP/foreign.tgz" photos; : > "$UP/y/config/.env"; tar -C "$UP/y" -czf "$UP/empty.tgz" config; ( cd "$UP/z" && printf 'ASKMYMODEL_SERVICE_ACCESS_KEY=k\n' > config/.env && tar -czf "$UP/out.tgz" --transform 's#config/evil#../evil#' config/.env $(touch config/evil; echo config/evil) 2>/dev/null )
for t in "cut.tgz|damaged|a backup cut off" "foreign.tgz|not an Ask My Model backup|an archive that is no backup" "empty.tgz|not whole|a backup with empty settings" "out.tgz|not an Ask My Model backup|a backup with a path out of its folder"; do IFS='|' read -r f re what <<< "$t"; o=$(RS "$UP/$f"); [[ "$o" =~ $re ]] && [ "$(snap "$B")" = "$before" ] && ok || bad "restore: $what is refused and changes nothing: ${o:0:200}"; done
o=$(WHOM=askadmin RS "$UP/away.tgz"); [[ "$o" =~ "not from the panel" ]] && [ "$(snap "$B")" = "$before" ] && ok || bad "restore: never from the panel: ${o:0:160}"
touch "$B/data/releases/9.0.1-20261210-000000/BROKEN"; cp "$B/data/releases/9.0.1-20261210-000000/BROKEN" "$UP/b" 2>/dev/null; o=$(RS "$UP/away.tgz"); [[ "$o" =~ "putting everything back" ]] && [ "$(snap "$B")" = "$before" ] && ok || bad "restore: a service that doesn't answer: everything is put back as it was: ${o:0:300}"
rm -f "$B/data/releases/9.0.1-20261210-000000/BROKEN"; o=$(RS "$UP/away.tgz" --access); cmp -s "$B/data/config/.env" "$A/data/config/.env" && [ "$(cat "$B/data/state/saved-questions.json")" = lost-pins ] && [ "$(cat "$B/data/models/m/definition.json")" = lost ] && ok || bad "restore: settings, pinned questions and knowledge of the lost server: ${o:0:300}"
cmp -s "$B/etc/ask-my-model/people" "$A/etc/ask-my-model/people" && cmp -s "$B/etc/ask-my-model/kit-signers" "$A/etc/ask-my-model/kit-signers" && cmp -s "$B/etc/ask-my-model/tunnel-token" "$A/etc/ask-my-model/tunnel-token" && grep -q "rebuilt access-rebuild" "$B/rebuilt" && ok || bad "restore --access: the people, the approval keys and the token, and the panel's access written: ${o:0:300}"
[ -z "$(ls "$B/data/incoming" | grep restore)" ] && ok || bad "restore leaves no copy of the keys behind"
# ---- (2.2.68, full audit 31 Dec 2026) a restore never writes through a link of the service's account, never loses what is there on a full disk, never clears its own backup away
rs_server links linkkey; B=$R; mkdir -p "$UP/away" "$B/data/state/x"; echo "not ours" > "$UP/away/saved.txt"; echo "from the service" > "$B/data/state/x/saved.txt"
BK=$(PATH=$B/bin:$U0 bash "$B/data/kit/backup.sh"); cp "$BK" "$UP/own.tgz"; rm "$B/data/state/x/saved.txt"; rmdir "$B/data/state/x"
if MSYS=winsymlinks:lnk ln -s "$UP/away" "$B/data/state/x" 2>/dev/null && [ -L "$B/data/state/x" ]; then
  o=$(PATH=$B/bin:$U0 bash "$B/data/kit/backup.sh" 2>&1); l=$(tar -tvzf "$(printf '%s\n' "$o" | tail -1)" | cut -c1 | sort -u | tr -d '\n'); [[ "$o" =~ "left out of the backup" ]] && [ "$l" = "-d" ] && ok || bad "a backup leaves links out and says so: $l ${o:0:200}"
  o=$(RS "$UP/own.tgz"); [[ "$o" =~ "restored: settings" ]] && [ "$(cat "$UP/away/saved.txt")" = "not ours" ] && [ ! -L "$B/data/state/x" ] && [ "$(cat "$B/data/state/x/saved.txt")" = "from the service" ] && ok || bad "a restore never writes through a link in the service's folder: $(cat "$UP/away/saved.txt") ${o:0:300}"
fi
rs_server nospace fullkey; B=$R; before=$(snap "$B"); printf '#!/bin/bash\ncase "$*" in *"/old -xzf"*) exit 2;; esac\nexec %s "$@"\n' "$(command -v tar)" > "$B/bin/tar"; chmod +x "$B/bin/tar"
o=$(RS "$UP/away.tgz"); [[ "$o" =~ "no room to undo" ]] && [ "$(snap "$B")" = "$before" ] && ok || bad "a restore without room to undo is refused before anything is touched: ${o:0:300}"
rs_server many manykey; B=$R; BK=$(PATH=$B/bin:$U0 bash "$B/data/kit/backup.sh"); F="$B/data/backups/ask-my-model-20261101-021500.tar.gz"; mv "$BK" "$F"
for i in $(seq 10 23); do cp "$F" "$B/data/backups/ask-my-model-202611$i-021500.tar.gz"; touch -d "2026-11-$i" "$B/data/backups/ask-my-model-202611$i-021500.tar.gz"; done; touch -d 2026-11-01 "$F"
RS "$F" >/dev/null; [ -f "$F" ] && ok || bad "the backup being restored is never the one that is cleared away"
PATH=$B/bin:$U0 bash "$B/data/kit/backup.sh" >/dev/null; [ "$(ls "$B"/data/backups/ask-my-model-*.tar.gz | wc -l)" = 14 ] && [ -z "$(ls -A "$B/data/backups" | grep '^\.')" ] && ok || bad "a normal backup still keeps the newest 14, and nothing half made: $(ls -A "$B/data/backups" | wc -l)"
# "node" by name: made when it is missing, never put in the place of another application's own program
L=$UP/nodelink; mkdir -p "$L/home/current/bin" "$L/local/bin" "$L/other/bin"; printf '#!/bin/bash\necho v26.1.0\n' | tee "$L/home/current/bin/node" > "$L/other/bin/node"; chmod +x "$L/home/current/bin/node" "$L/other/bin/node"
sed "s#/usr/local/bin/node#$L/other/bin/node#" "$KIT/node-runtime.sh" > "$L/a.sh"; sed "s#/usr/local/bin/node#$L/local/bin/node#" "$KIT/node-runtime.sh" > "$L/b.sh"; cp "$KIT/node-version" "$L/"; h=$(sha256sum < "$L/other/bin/node")
o=$(NODE_HOME=$L/home bash "$L/a.sh" link); [[ "$o" =~ "left as it is" ]] && [ ! -L "$L/other/bin/node" ] && [ "$(sha256sum < "$L/other/bin/node")" = "$h" ] && ok || bad "another application's Node.js stays: $o"
NODE_HOME=$L/home bash "$L/b.sh" link >/dev/null; [ -e "$L/local/bin/node" ] && ok || bad "node by name is there where nothing was"
grep -nE '(^|[^"/$.a-zA-Z-])node (-e|"\$BASE)' "$KIT/askmymodel-admin" >/dev/null && bad "the kit's tool runs its own Node.js by its full path" || ok
rm -rf "$UP"

echo "server kit checks: $n passed, $fails failed"
[ "$fails" = 0 ]
