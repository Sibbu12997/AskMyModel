#!/usr/bin/env bash
# Ask My Model - the Windows Server Panel's access to this server, set at the server's console .
#
#   sudo /data/ask-my-model/kit/panel-access.sh --key /tmp/askmymodel-panel.pub --any-address          (first admin)
#   sudo /data/ask-my-model/kit/panel-access.sh --key /tmp/askmymodel-panel.pub --from 203.0.113.10    (only from there)
#   sudo /data/ask-my-model/kit/panel-access.sh --key /tmp/new-panel.pub --name asha                  (admin "asha")
#   sudo /data/ask-my-model/kit/panel-access.sh --kit-key /tmp/askmymodel-approval.pub [--name admin]   (approval key)
#   sudo /data/ask-my-model/kit/panel-access.sh --remove                                              (all access away)
#
# Day to day, an admin adds and removes people in the panel (People): admins (full control, their own
# approval password) and viewers (they only watch: health, performance, logs, users). This tool is for the first
# admin, for the addresses the panel may connect from (--from / --any-address), and when no admin can sign in any
# more (a lost PC, key or password). Everything is kept in the people list (/etc/ask-my-model/people, root-only)
# and written from it by askmymodel-admin access-rebuild:
#   - accounts askadmin (admins) and askview (viewers): no password (locked), SSH public key only, no shell, no
#     terminal, no file copy; only the fixed actions of /usr/local/sbin/askmymodel-admin (a viewer's only look) and
#     the bridge's port on this server's own 127.0.0.1, through the SSH connection;
#   - the same limits in the SSH server's own settings (sshd_config.d, checked with "sshd -t" first; a mistake
#     leaves the SSH server as it was); which key signed in is told by sshd itself and looked up in the list;
#   - sudo for both accounts: askmymodel-admin only; it decides what each role may do.
set -euo pipefail
BASE=/data/ask-my-model
PEOPLE=/etc/ask-my-model/people
FROMF=/etc/ask-my-model/panel-from
SSHD_DROP=/etc/ssh/sshd_config.d/60-askmymodel-panel.conf
ADMIN=/usr/local/sbin/askmymodel-admin
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
reload_sshd() { systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true; }

KEYFILE="" FROM="" ANY="" KITKEY="" REMOVE="" NAME=""
while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEYFILE=${2:-}; shift 2 ;;
    --name) NAME=${2:-}; shift 2 ;;
    --from) FROM=${2:-}; shift 2 ;;
    --any-address) ANY=1; shift ;;
    --kit-key) KITKEY=${2:-}; shift 2 ;;
    --remove) REMOVE=1; shift ;;
    *) echo "unknown option: $1 (see the top of this file)"; exit 1 ;;
  esac
done

if [ -n "$REMOVE" ]; then
  rm -f /home/askadmin/.ssh/authorized_keys /home/askview/.ssh/authorized_keys /etc/sudoers.d/askmymodel-admin "$SSHD_DROP" "$PEOPLE" "$PEOPLE.prev" "$PEOPLE.new" "$FROMF"
  for u in askadmin askview; do id "$u" >/dev/null 2>&1 && { usermod -L -e 1 "$u"; pkill -KILL -u "$u" 2>/dev/null || true; }; done
  reload_sshd
  echo "all Server Panel access is removed (open connections are closed)"; exit 0
fi

[ -x "$ADMIN" ] || { echo "askmymodel-admin is not installed: run install.sh or update.sh first"; exit 1; }
[ -n "$KEYFILE" ] || [ -n "$KITKEY" ] || [ -n "$FROM" ] || [ -n "$ANY" ] || { echo "nothing to do (see the top of this file)"; exit 1; }
[ -z "$NAME" ] || [[ "$NAME" =~ ^[a-z][a-z0-9._-]{1,31}$ ]] || { echo "a name is 2 to 32 small letters, digits, dot, dash or underscore, starting with a letter"; exit 1; }
install -d -o root -g root -m 755 /etc/ask-my-model
# (a panel set up before 2.2.31 becomes the admin "admin" first, so nothing is lost)
"$ADMIN" access-rebuild >/dev/null 2>&1 || true

# the addresses the panel may connect from (all people)
if [ -n "$FROM" ]; then
  IFS=, read -r -a parts <<< "$FROM"
  for p in "${parts[@]}"; do [[ "$p" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}(/([0-9]|[12][0-9]|3[0-2]))?$ ]] || { echo "not an IPv4 address or range: $p"; exit 1; }; done
  printf '%s\n' "$FROM" > "$FROMF"
elif [ -n "$ANY" ]; then printf 'any\n' > "$FROMF"; fi
if [ -n "$KEYFILE" ] && [ ! -s "$FROMF" ]; then
  echo "give the address(es) the panel connects from: --from 203.0.113.10 (or a.b.c.d/nn, comma-separated)"
  echo "(--any-address allows every address)"; exit 1
fi

# an admin's panel key (a new admin, or a new key for one)
if [ -n "$KEYFILE" ]; then
  [ -f "$KEYFILE" ] || { echo "no such file: $KEYFILE"; exit 1; }
  KEY=$(head -1 "$KEYFILE" | tr -d '\r\n' | awk '{print $1 " " $2}')
  [[ "$KEY" =~ ^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384)\ [A-Za-z0-9+/=]{60,}$ ]] || { echo "that is not an ed25519 or ECDSA SSH public key (it starts with ssh-ed25519 ...)"; exit 1; }
  n=${NAME:-admin}
  touch "$PEOPLE"; chmod 600 "$PEOPLE"
  if awk -F'\t' -v k="$KEY" -v n="$n" '$3 == k && $1 != n {f = 1} END {exit !f}' "$PEOPLE"; then echo "that panel key already belongs to someone else in the people list"; exit 1; fi
  if awk -F'\t' -v n="$n" '$1 == n {f = 1} END {exit !f}' "$PEOPLE"; then
    awk -F'\t' -v OFS='\t' -v n="$n" -v k="$KEY" '$1 == n {$2 = "admin"; $3 = k} {print}' "$PEOPLE" > "$PEOPLE.new"
  else
    { cat "$PEOPLE"; printf '%s\tadmin\t%s\t-\t%s\tpanel-access.sh\n' "$n" "$KEY" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"; } > "$PEOPLE.new"
  fi
  chmod 600 "$PEOPLE.new"; mv -f "$PEOPLE.new" "$PEOPLE"
  echo "admin \"$n\": panel key set"
fi

# an admin's approval key (asked before updates and other risky actions in the panel)
if [ -n "$KITKEY" ]; then
  [ -f "$KITKEY" ] || { echo "no such file: $KITKEY"; exit 1; }
  K=$(head -1 "$KITKEY" | tr -d '\r\n' | awk '{print $1 " " $2}')
  [[ "$K" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]{60,}$ ]] || { echo "the approval key must be an ssh-ed25519 public key"; exit 1; }
  [ -s "$PEOPLE" ] || { echo "nobody in the people list yet: give the admin's panel key first (--key)"; exit 1; }
  n=$NAME
  if [ -z "$n" ]; then
    [ "$(awk -F'\t' '$2 == "admin"' "$PEOPLE" | wc -l)" -eq 1 ] || { echo "there are several admins: say whose approval key this is (--name)"; exit 1; }
    n=$(awk -F'\t' '$2 == "admin" {print $1}' "$PEOPLE")
  fi
  awk -F'\t' -v n="$n" '$1 == n && $2 == "admin" {f = 1} END {exit !f}' "$PEOPLE" || { echo "no admin called $n in the people list"; exit 1; }
  awk -F'\t' -v OFS='\t' -v n="$n" -v k="$K" '$1 == n {$4 = k} {print}' "$PEOPLE" > "$PEOPLE.new"; chmod 600 "$PEOPLE.new"; mv -f "$PEOPLE.new" "$PEOPLE"
  echo "admin \"$n\": approval key set (it replaces the one they had; updates are approved with it)"
fi

# everything written again from the people list (accounts' keys, approval keys, SSH limits, sudo)
"$ADMIN" access-rebuild
echo "  allowed addresses: $(cat "$FROMF" 2>/dev/null || echo '-')"
echo "  put this server's SSH fingerprint in the panel (it proves the panel talks to this server):"
for f in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_ecdsa_key.pub; do [ -f "$f" ] && echo "    $(ssh-keygen -lf "$f" | awk '{print $2, $NF}')"; done
