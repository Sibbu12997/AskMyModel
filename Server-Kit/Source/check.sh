#!/usr/bin/env bash
# Ask My Model - one look at everything on the server:  sudo /data/ask-my-model/kit/check.sh
# Services, the release running, what listens where (nothing of ours may listen on a public address), disk,
# the quick tunnel's current address (interim), then the bridge's own Service check (sign-in, public address, AI).
BASE=/data/ask-my-model
PORT=$(sed -n 's/^ASKMYMODEL_PORT=\([0-9]*\).*/\1/p' "$BASE/config/.env" 2>/dev/null | tail -1); PORT=${PORT:-3220}
echo "Ask My Model server check  $(date '+%d %b %Y %H:%M')"
for s in ask-my-model ollama cloudflared ask-my-model-quicktunnel ask-my-model-namedtunnel; do
  st=$(systemctl is-active "$s" 2>/dev/null); en=$(systemctl is-enabled "$s" 2>/dev/null)
  [ "$en" = "" ] || [ "$en" = "not-found" ] && continue
  printf '  %-26s %-9s (%s)\n' "$s" "$st" "$en"
done
echo "  release: $(basename "$(readlink -f "$BASE/current")")"
echo "  bridge:  $(curl -fsS --max-time 5 "http://127.0.0.1:$PORT/ping" 2>/dev/null || echo 'not answering')"
pub=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -E ":($PORT|11434)$" | grep -vE '^(127\.0\.0\.1|\[::1\]):' || true)
if [ -n "$pub" ]; then echo "  FIX   listening on a public address: $pub (must be 127.0.0.1 only)"; else echo "  OK    bridge and Ollama listen on 127.0.0.1 only"; fi
echo "  disk:    $(df -h --output=avail,pcent /data | tail -1 | awk '{print $1" free ("$2" used)"}') on /data"
if systemctl is-active -q ask-my-model-quicktunnel 2>/dev/null; then
  # this run's log only, and never api.trycloudflare.com (Cloudflare's own service, in its error lines)
  id=$(systemctl show -p InvocationID --value ask-my-model-quicktunnel 2>/dev/null)
  url=$([ -n "$id" ] && journalctl "_SYSTEMD_INVOCATION_ID=$id" --no-pager -o cat 2>/dev/null | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | grep -v '^https://api\.trycloudflare\.com$' | tail -1)
  cur=$(grep -E '^ASKMYMODEL_PUBLIC_URL=' "$BASE/config/.env" | cut -d= -f2-)
  echo "  quick tunnel address now: ${url:-not found yet (Cloudflare may be refusing: journalctl -u ask-my-model-quicktunnel -n 20)}"
  [ -n "$url" ] && [ "$url" != "$cur" ] && echo "  FIX   .env has ASKMYMODEL_PUBLIC_URL=${cur:-<empty>}: run  sudo askmymodel-admin use-tunnel-address  then stamp the visual again"
fi
echo
cd "$BASE/current" && sudo -u askmymodel env ASKMYMODEL_STORE_DIR="$BASE/state" "$([ -x /opt/ask-my-model/node/current/bin/node ] && echo /opt/ask-my-model/node/current/bin/node || echo node)" scripts/check-service.js
