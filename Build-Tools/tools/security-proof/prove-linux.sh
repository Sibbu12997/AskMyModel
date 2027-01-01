#!/bin/bash
# The Linux kit's own server tool under attack: real keys (ssh-keygen), real signatures, throw-away folders. One line per attempt:
#   group <TAB> attempt <TAB> refused|accepted (what must happen) <TAB> refused|accepted (what happened) <TAB> the tool's answer
# Nothing on this PC or on a server is changed. Run by prove.js.
KIT=$(cd "$(dirname "$0")/../../../Server-Kit/Source" && pwd); TESTS=$(cd "$(dirname "$0")/.." && pwd)/test-server-kit.sh; SKG=$(command -v ssh-keygen); UP=$(mktemp -d); U0=$PATH; trap 'rm -rf "$UP"' EXIT
say() { local got=accepted; grep -qE "$4" <<< "$5" || got=refused; printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$got" "$(tr '\n\t' '  ' <<< "$5" | sed 's/  */ /g' | cut -c1-150)"; }
# ---- updates: the real update action, its paths and the system's commands replaced as in test-server-kit.sh
eval "$(sed -n '/^up_server() {/,/^}/p' "$TESTS")"; up_server m; for k in k1 k2; do "$SKG" -q -t ed25519 -N '' -f "$R/$k"; done
printf 'askmymodel-kit namespaces="askmymodel-kit" %s\n' "$(cut -d' ' -f1,2 "$R/k1.pub")" > "$R/etc/ask-my-model/kit-signers"
put() { s=$(sha256sum "$1" | cut -d' ' -f1); cp "$1" "$R/data/incoming/kit-$s.tar.gz"; rm -f "$R/data/incoming/kit-$s.tar.gz.sig"; [ -z "$2" ] || cp "$2" "$R/data/incoming/kit-$s.tar.gz.sig"; }
pack() { W=$R/w-$1; mkdir -p "$W/ask-my-model-server/bridge"; printf 'echo RAN-%s\n' "$1" > "$W/ask-my-model-server/update.sh"; echo x > "$W/ask-my-model-server/bridge/server.js"; cp "$R/kit/askmymodel-admin" "$W/ask-my-model-server/"; echo "{ \"version\": \"$1\" }" > "$W/ask-my-model-server/VERSION.json"; tar -C "$W" -czf "$W/x.tgz" ask-my-model-server; }
sgn() { "$SKG" -Y sign -q -f "$R/$1" -n "${3:-askmymodel-kit}" "$2" 2>/dev/null; }
upd() { PATH=$R/bin:$U0 SUDO_USER=$1 bash "$R/kit/askmymodel-admin" update "${2:-$s}" 2>&1; }
U="Updates"; RUN='^RAN-'
pack 9.0.5; G=$W/x.tgz; sgn k1 "$G"; put "$G" "$G.sig"; say "$U" "A kit signed with the trusted key" accepted "$RUN" "$(upd "")"
pack 9.0.6; sgn k2 "$W/x.tgz"; put "$W/x.tgz" "$W/x.tgz.sig"; say "$U" "A kit signed with another key" refused "$RUN" "$(upd "")"
pack 9.0.7; put "$W/x.tgz" ""; say "$U" "A kit without a signature" refused "$RUN" "$(upd "")"
pack 9.0.8; sgn k1 "$W/x.tgz" other-purpose; put "$W/x.tgz" "$W/x.tgz.sig"; say "$U" "A signature by the right key, made for another purpose" refused "$RUN" "$(upd "")"
pack 9.0.9; put "$W/x.tgz" "$G.sig"; say "$U" "Another kit with the signature of a good one" refused "$RUN" "$(upd "")"
cp "$G" "$R/one.tgz"; printf 'x' >> "$R/one.tgz"; put "$R/one.tgz" "$G.sig"; say "$U" "A good kit with one byte added after signing" refused "$RUN" "$(upd "")"
put "$G" "$G.sig"; printf 'x' >> "$R/data/incoming/kit-$s.tar.gz"; say "$U" "A good kit changed on the server after it was received" refused "$RUN" "$(upd "")"
pack 8.0.0; sgn k1 "$W/x.tgz"; put "$W/x.tgz" "$W/x.tgz.sig"; say "$U" "An old, rightly signed kit sent from the panel" refused "$RUN" "$(upd askadmin)"
mv "$R/etc/ask-my-model/kit-signers" "$R/off"; put "$G" "$G.sig"; say "$U" "A kit from the panel while the server trusts no key" refused "$RUN" "$(upd askadmin)"; mv "$R/off" "$R/etc/ask-my-model/kit-signers"
# ---- people, address and the other actions: the tool's own checks; "dry run" stops only the last step (the change itself)
P=$UP/p; mkdir -p "$P/config" "$P/home/askadmin/.ssh"; printf 'ASKMYMODEL_PORT=3220\nASKMYMODEL_OLLAMA_MODEL=qwen2.5:3b-instruct\n' > "$P/config/.env"; for k in boss new thief ok1 ok2; do "$SKG" -q -t ed25519 -N '' -f "$P/$k"; done
pub() { cut -d' ' -f1,2 "$P/$1.pub"; }; b64() { cut -d' ' -f2 "$P/$1.pub"; }; h() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }; iso() { date -u -d "$1" +%Y-%m-%dT%H:%M:%SZ; }
printf 'restrict,command="/usr/local/sbin/askmymodel-admin --ssh" %s boss\n' "$(pub boss)" > "$P/home/askadmin/.ssh/authorized_keys"; printf 'askmymodel-kit namespaces="askmymodel-kit" %s\n' "$(pub ok1)" > "$P/config/kit-signers"
T() { ASKMYMODEL_ADMIN_DRYRUN=1 ASKMYMODEL_BASE="$P" ASKMYMODEL_SIGNERS="$P/config/kit-signers" timeout 30 bash "$KIT/askmymodel-admin" "$@" 2>&1; }; T access-rebuild > /dev/null
B() { SUDO_USER=askadmin T --key "$(b64 "${KEY:-boss}")" "$@"; }; V() { SUDO_USER=askview T --key "$(b64 "$1")" "${@:2}"; }
msg() { printf 'askmymodel-access-add\n%s\n%s\n%s\n%s\n%s\n%s\n' "$1" "$2" "$(h "$3")" "$(h -)" "${5:-SHA256:test-host}" "$4"; }
add() { printf '%s\n-\n%s\n%s\n' "$3" "$4" "$5" | B access-add "$1" "$2"; }; sg() { "$SKG" -Y sign -f "$P/$1" -n askmymodel-kit 2>/dev/null; }
N=$(iso now); NEWK=$(pub new); E="People"; ADDED='^added '
say "$E" "Adding a person without an approval" refused "$ADDED" "$(add viewer nora "$NEWK" "$N" "")"
say "$E" "Approved with a key the server doesn't trust" refused "$ADDED" "$(add viewer nora "$NEWK" "$N" "$(msg viewer nora "$NEWK" "$N" | sg thief)")"
O=$(iso '-1 hour'); say "$E" "A right approval used again an hour later" refused "$ADDED" "$(add viewer nora "$NEWK" "$O" "$(msg viewer nora "$NEWK" "$O" | sg ok1)")"
F=$(iso '+1 hour'); say "$E" "An approval dated an hour ahead" refused "$ADDED" "$(add viewer nora "$NEWK" "$F" "$(msg viewer nora "$NEWK" "$F" | sg ok1)")"
say "$E" "A right approval made for another server" refused "$ADDED" "$(add viewer nora "$NEWK" "$N" "$(msg viewer nora "$NEWK" "$N" SHA256:other | sg ok1)")"
say "$E" "Approved for one person, sent with another key" refused "$ADDED" "$(add viewer nora "$(pub thief)" "$N" "$(msg viewer nora "$NEWK" "$N" | sg ok1)")"
say "$E" "Approved as a viewer, sent as an admin" refused "$ADDED" "$(printf '%s\n%s\n%s\n%s\n' "$NEWK" "$(pub ok2)" "$N" "$(msg viewer nora "$NEWK" "$N" | sg ok1)" | B access-add admin nora)"
say "$E" "The same request, rightly approved" accepted "$ADDED" "$(add viewer nora "$NEWK" "$N" "$(msg viewer nora "$NEWK" "$N" | sg ok1)")"
say "$E" "Removing a person without an approval" refused '^removed ' "$(printf '%s\n' "$N" | B access-remove nora)"
A="Address"; TOK=$(printf 'A%.0s' {1..60}); KEEP='^would keep the fixed address'; am() { printf 'askmymodel-fixed-address\n%s\n%s\n' "$1" "$(h "$2")"; }; fa() { printf '%s\n%s\n' "$2" "$3" | B set-fixed-address "$1"; }
say "$A" "A fixed address without an approval" refused "$KEEP" "$(fa https://ai.company.com "$TOK" "")"
say "$A" "Approved for one address, sent for another" refused "$KEEP" "$(fa https://thief.example.com "$TOK" "$(am https://ai.company.com "$TOK" | sg ok1)")"
say "$A" "Approved for one tunnel token, sent with another" refused "$KEEP" "$(fa https://ai.company.com "${TOK}B" "$(am https://ai.company.com "$TOK" | sg ok1)")"
say "$A" "The address and token that were approved" accepted "$KEEP" "$(fa https://ai.company.com "$TOK" "$(am https://ai.company.com "$TOK" | sg ok1)")"
K="Keys and accounts"; WOULD='^would '
say "$K" "A second approval key given from the panel" refused "$WOULD" "$(printf '%s\n' "$(pub ok2)" | B trust-kit-key)"
say "$K" "An unknown panel key" refused "$WOULD" "$(KEY=thief B restart bridge)"
say "$K" "A viewer's key used on the admins' account" refused "$WOULD" "$(KEY=new B restart bridge)"
for a in "restart bridge" "backup" "set-model qwen3:4b-instruct" "access-list" "rollback"; do say "$K" "A viewer asks: $a" refused "$WOULD|^person" "$(V new $a)"; done
say "$K" "A command hidden behind an action" refused "would run: systemctl" "$(B restart 'bridge;' id)"
say "$K" "Something that is no action" refused "$WOULD" "$(B bash)"
# ---- what an admin's panel key alone may do: the approval password is asked by the panel, not checked by the server
L="Admin key only, no approval"
for a in "restart bridge" "backup" "rollback" "ai-settings wait 45" "use-temporary-address"; do say "$L" "$a" accepted "$WOULD" "$(B $a < /dev/null)"; done
