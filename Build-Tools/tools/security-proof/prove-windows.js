"use strict";
// The Windows kit's own server tool under the same attacks as prove-linux.sh (same output, see there). Real keys and signatures.
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto"), { spawnSync } = require("child_process");
const KIT = path.join(__dirname, "..", "..", "..", "Server-Kit", "Source-Windows"), KG = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh-keygen.exe"), TAR = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
const T = fs.mkdtempSync(path.join(os.tmpdir(), "am-proof-")), sha = x => crypto.createHash("sha256").update(x).digest("hex"), iso = ms => new Date(Date.now() + ms).toISOString().replace(/\.\d+Z$/, "Z");
const say = (g, what, want, re, r) => console.log([g, what, want, re.test(r) ? "accepted" : "refused", r.replace(/\s+/g, " ").trim().slice(0, 150)].join("\t"));
const key = n => { const f = path.join(T, n); spawnSync(KG, ["-q", "-t", "ed25519", "-N", "", "-C", n, "-f", f]); return { f, pub: fs.readFileSync(`${f}.pub`, "utf8").trim().split(" ").slice(0, 2).join(" ") }; };
const sign = (k, m, ns = "askmymodel-kit") => spawnSync(KG, ["-Y", "sign", "-f", k.f, "-n", ns], { input: m }).stdout.toString();
try {
  const [k1, k2, boss, nu, thief, ok1, ok2] = ["k1", "k2", "boss", "new", "thief", "ok1", "ok2"].map(key);
  // ---- updates, for real on a scratch server (only the tool's "am I the system account" is answered)
  const B = path.join(T, "srv"); for (const d of ["kit", "config", "secure", "incoming", "releases", "w"]) fs.mkdirSync(path.join(B, d), { recursive: true });
  const src = fs.readFileSync(path.join(KIT, "askmymodel-admin.js"), "utf8"), tool = path.join(B, "kit", "askmymodel-admin.js"); const patched = src.replace("const system = /S-1-5-18\\b/.test(who)", "const system = true"); if (patched === src) throw new Error("the tool changed: prove-windows.js must be looked at");
  fs.writeFileSync(tool, patched); fs.writeFileSync(path.join(B, "config", ".env"), "ASKMYMODEL_PORT=39999\n"); const signers = path.join(B, "secure", "kit-signers"); fs.writeFileSync(signers, `askmymodel-kit namespaces="askmymodel-kit" ${k1.pub}\n`);
  const mk = v => { const d = path.join(B, "w", v), k = path.join(d, "ask-my-model-server-windows"); fs.mkdirSync(path.join(k, "bridge"), { recursive: true }); fs.writeFileSync(path.join(k, "install.ps1"), `Write-Output "RAN-${v}"\nexit 0\n`); fs.writeFileSync(path.join(k, "bridge", "server.js"), "x"); fs.writeFileSync(path.join(k, "VERSION.json"), JSON.stringify({ version: v })); const f = path.join(B, "w", `${v}.tgz`); spawnSync(TAR, ["-czf", f, "-C", d, "ask-my-model-server-windows"]); return fs.readFileSync(f); };
  const upd = (buf, sig, { after = null, pre = [] } = {}) => { const h = sha(buf), f = path.join(B, "incoming", `kit-${h}.tar.gz`); fs.writeFileSync(f, buf); fs.rmSync(`${f}.sig`, { force: true }); if (sig) fs.writeFileSync(`${f}.sig`, sig); if (after) fs.writeFileSync(f, after); const r = spawnSync(process.execPath, [tool, ...pre, "update", h], { encoding: "utf8", env: { ...process.env, ASKMYMODEL_BASE: B }, timeout: 60000 }); return `${r.stdout}${r.stderr}`; };
  const U = "Updates", RUN = /RAN-/, good = mk("9.0.5"), gs = sign(k1, good), x = Buffer.from("x");
  say(U, "A kit signed with the trusted key", "accepted", RUN, upd(good, gs));
  { const b = mk("9.0.6"); say(U, "A kit signed with another key", "refused", RUN, upd(b, sign(k2, b))); }
  say(U, "A kit without a signature", "refused", RUN, upd(mk("9.0.7"), null));
  { const b = mk("9.0.8"); say(U, "A signature by the right key, made for another purpose", "refused", RUN, upd(b, sign(k1, b, "other-purpose"))); }
  say(U, "Another kit with the signature of a good one", "refused", RUN, upd(mk("9.0.9"), gs));
  say(U, "A good kit with one byte added after signing", "refused", RUN, upd(Buffer.concat([good, x]), gs));
  say(U, "A good kit changed on the server after it was received", "refused", RUN, upd(good, gs, { after: Buffer.concat([good, x]) }));
  // ---- people, address, other actions: "dry run" stops only the last step
  const D = path.join(T, "dry"); for (const d of ["kit", "config/services", "secure/panel-keys", "models", "state", "logs", "incoming"]) fs.mkdirSync(path.join(D, d), { recursive: true });
  fs.writeFileSync(path.join(D, "config", ".env"), "ASKMYMODEL_PORT=3220\nASKMYMODEL_OLLAMA_MODEL=qwen2.5:3b-instruct\n"); const lib = path.join(KIT, "..", "..", "Service", "Source", "data", "model-library.json"); fs.copyFileSync(lib, path.join(D, "kit", "model-library.json"));
  fs.writeFileSync(path.join(D, "config", "services", "AskMyModel-Ollama.json"), JSON.stringify({ exe: "x", args: ["serve"], env: { OLLAMA_NUM_PARALLEL: "2" } })); const dk = path.join(D, "secure", "kit-signers"); fs.writeFileSync(dk, `askmymodel-kit namespaces="askmymodel-kit" ${ok1.pub}\n`);
  const run = (args, { as = boss, role = "admin", input = "" } = {}) => { const pre = role ? ["--role", role, "--key", as.pub.split(" ")[1], "--account", role === "viewer" ? "askview" : "askadmin"] : []; const r = spawnSync(process.execPath, [path.join(KIT, "askmymodel-admin.js"), ...pre, "--", ...args], { encoding: "utf8", input, env: { ...process.env, ASKMYMODEL_ADMIN_DRYRUN: "1", ASKMYMODEL_BASE: D, ASKMYMODEL_HOSTKEY_FP: "SHA256:test-host" } }); return `${r.stdout}${r.stderr}`; };
  run(["access-add", "admin", "boss"], { role: null, input: `${boss.pub}\n${ok1.pub}\n${iso(0)}\n` });
  say(U, "A kit from the panel while the server trusts no key", "refused", /would verify|would (?:run|unpack)|installing an unsigned/, (() => { fs.renameSync(dk, `${dk}.off`); const r = run(["update", "a".repeat(64)]); fs.renameSync(`${dk}.off`, dk); return r; })());
  const msg = (role, n, pk, t, fp = "SHA256:test-host") => `askmymodel-access-add\n${role}\n${n}\n${sha(pk)}\n${sha("-")}\n${fp}\n${t}\n`, add = (role, n, pk, t, s, ak = "-") => run(["access-add", role, n], { input: `${pk}\n${ak}\n${t}\n${s}` });
  const E = "People", ADDED = /^added /m, N = iso(0), O = iso(-3600000), F = iso(3600000);
  say(E, "Adding a person without an approval", "refused", ADDED, add("viewer", "nora", nu.pub, N, ""));
  say(E, "Approved with a key the server doesn't trust", "refused", ADDED, add("viewer", "nora", nu.pub, N, sign(thief, msg("viewer", "nora", nu.pub, N))));
  say(E, "A right approval used again an hour later", "refused", ADDED, add("viewer", "nora", nu.pub, O, sign(ok1, msg("viewer", "nora", nu.pub, O))));
  say(E, "An approval dated an hour ahead", "refused", ADDED, add("viewer", "nora", nu.pub, F, sign(ok1, msg("viewer", "nora", nu.pub, F))));
  say(E, "A right approval made for another server", "refused", ADDED, add("viewer", "nora", nu.pub, N, sign(ok1, msg("viewer", "nora", nu.pub, N, "SHA256:other"))));
  say(E, "Approved for one person, sent with another key", "refused", ADDED, add("viewer", "nora", thief.pub, N, sign(ok1, msg("viewer", "nora", nu.pub, N))));
  say(E, "Approved as a viewer, sent as an admin", "refused", ADDED, add("admin", "nora", nu.pub, N, sign(ok1, msg("viewer", "nora", nu.pub, N)), ok2.pub));
  say(E, "The same request, rightly approved", "accepted", ADDED, add("viewer", "nora", nu.pub, N, sign(ok1, msg("viewer", "nora", nu.pub, N))));
  say(E, "Removing a person without an approval", "refused", /^removed /m, run(["access-remove", "nora"], { input: `${N}\n` }));
  const A = "Address", TOK = "A".repeat(60), KEEP = /would (?:keep|set|save)|is kept|pending/i, am = (u, t) => `askmymodel-fixed-address\n${u}\n${sha(t)}\n`, fa = (u, t, s) => run(["set-fixed-address", u], { input: `${t}\n${s}` });
  say(A, "A fixed address without an approval", "refused", KEEP, fa("https://ai.company.com", TOK, ""));
  say(A, "Approved for one address, sent for another", "refused", KEEP, fa("https://thief.example.com", TOK, sign(ok1, am("https://ai.company.com", TOK))));
  say(A, "Approved for one tunnel token, sent with another", "refused", KEEP, fa("https://ai.company.com", `${TOK}B`, sign(ok1, am("https://ai.company.com", TOK))));
  say(A, "The address and token that were approved", "accepted", KEEP, fa("https://ai.company.com", TOK, sign(ok1, am("https://ai.company.com", TOK))));
  const K = "Keys and accounts", WOULD = /^(?:would |the bridge now|backup made)/m;
  say(K, "A second approval key given from the panel", "refused", WOULD, run(["trust-kit-key"], { input: `${ok2.pub}\n` }));
  say(K, "An unknown panel key", "refused", WOULD, run(["restart", "bridge"], { as: thief })); say(K, "A viewer's key used on the admins' account", "refused", WOULD, run(["restart", "bridge"], { as: nu }));
  for (const a of ["restart bridge", "backup", "set-model qwen3:4b-instruct", "access-list", "rollback"]) say(K, `A viewer asks: ${a}`, "refused", /^(?:would |person)/m, run(a.split(" "), { as: nu, role: "viewer" }));
  say(K, "A command hidden behind an action", "refused", WOULD, run(["restart", "bridge;", "id"])); say(K, "Something that is no action", "refused", WOULD, run(["cmd"]));
  const L = "Admin key only, no approval"; for (const a of ["restart bridge", "backup", "rollback", "ai-settings wait 45", "use-temporary-address"]) say(L, a, "accepted", /would |set|restart/i, run(a.split(" ")));
} finally { fs.rmSync(T, { recursive: true, force: true }); }
