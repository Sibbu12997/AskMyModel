#!/usr/bin/env node
"use strict";
// Checks the Windows server kit before it is packed (build-server-kit-windows.sh runs it). Nothing on this PC is changed:
// askmymodel-admin.js runs with ASKMYMODEL_ADMIN_DRYRUN=1 against a throw-away folder; the PowerShell scripts are only parsed;
// signatures are made with a throw-away key (ssh-keygen of this PC) and checked by the kit's own code.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const KIT = path.resolve(__dirname, "..");
const ADMIN = path.join(KIT, "askmymodel-admin.js");
const lib = require(ADMIN);
let pass = 0, fail = 0;
const ok = (cond, what) => { if (cond) pass++; else { fail++; console.log(`FAIL: ${what}`); } };

// ------------------------------------------------------------------------------------------------ a test server folder
const T = fs.mkdtempSync(path.join(os.tmpdir(), "rpwin-"));
for (const d of ["kit", "config/services", "secure/panel-keys", "models", "state", "logs", "incoming"]) fs.mkdirSync(path.join(T, d), { recursive: true });
fs.writeFileSync(path.join(T, "config", ".env"), "ASKMYMODEL_PORT=3220\nASKMYMODEL_OLLAMA_MODEL=qwen2.5:3b-instruct\nASKMYMODEL_EMBED_MODEL=nomic-embed-text\nASKMYMODEL_SERVICE_ACCESS_KEY=secret-admin\n");
fs.copyFileSync(path.join(KIT, "..", "..", "Service", "Source", "data", "model-library.json"), path.join(T, "kit", "model-library.json"));
fs.writeFileSync(path.join(T, "config", "services", "AskMyModel-Ollama.json"), JSON.stringify({ exe: "x", args: ["serve"], env: { OLLAMA_NUM_PARALLEL: "2" } }));
const libJson = JSON.parse(fs.readFileSync(path.join(T, "kit", "model-library.json"), "utf8"));
const tag = (name, digest) => ({ name, size: 100, digest });
const qwen = libJson.models.find(m => m.name === "qwen2.5:3b-instruct"), q3 = libJson.models.find(m => m.name === "qwen3:4b-instruct"), emb = libJson.models.find(m => m.role === "embed");
function tags(list) { fs.writeFileSync(path.join(T, "config", "test-tags.json"), JSON.stringify({ models: list })); }
tags([tag("qwen2.5:3b-instruct", qwen.digest), tag("nomic-embed-text:latest", emb.digest), tag("qwen3:4b-instruct", q3.digest), tag("llama3:8b", "abc")]);

function admin(args, { role, key, input, env } = {}) {
  const pre = [];
  if (role) pre.push("--role", role, "--key", key || "-", "--account", role === "viewer" ? "askview" : "askadmin");
  const r = spawnSync(process.execPath, [ADMIN, ...pre, "--", ...args], { encoding: "utf8", input: input || "",
    env: { ...process.env, ASKMYMODEL_ADMIN_DRYRUN: "1", ASKMYMODEL_BASE: T, ASKMYMODEL_HOSTKEY_FP: "SHA256:test-host", ...(env || {}) } });
  return { code: r.status, out: r.stdout, err: r.stderr, all: `${r.stdout}${r.stderr}` };
}

// ------------------------------------------------------------------------------------------------ keys and signatures
const KEYS = path.join(T, "keys");
fs.mkdirSync(KEYS);
const keygen = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh-keygen.exe");
function makeKey(name) {
  const f = path.join(KEYS, name);
  const r = spawnSync(keygen, ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", f]);
  if (r.status !== 0) throw new Error("ssh-keygen could not make a test key");
  return { file: f, pub: fs.readFileSync(`${f}.pub`, "utf8").trim().split(" ").slice(0, 2).join(" ") };
}
function sign(key, message, ns = "askmymodel-kit") {
  const r = spawnSync(keygen, ["-Y", "sign", "-f", key.file, "-n", ns], { input: message });
  if (r.status !== 0) throw new Error("ssh-keygen could not sign");
  return r.stdout.toString();
}
const approval = makeKey("approval"), other = makeKey("other"), panel1 = makeKey("panel1"), panel2 = makeKey("panel2"), viewerKey = makeKey("viewer1");
const b64 = k => k.pub.split(" ")[1];

// the kit's own SSHSIG check against ssh-keygen's signatures
{
  const msg = Buffer.from("hello kit\n");
  const sig = sign(approval, msg);
  ok(lib.verifySshSig(sig, msg, [approval.pub], "askmymodel-kit"), "a real signature is valid");
  ok(!lib.verifySshSig(sig, Buffer.from("hello kit!\n"), [approval.pub], "askmymodel-kit"), "a changed message is refused");
  ok(!lib.verifySshSig(sig, msg, [other.pub], "askmymodel-kit"), "another key's trust list refuses it");
  ok(!lib.verifySshSig(sign(approval, msg, "file"), msg, [approval.pub], "askmymodel-kit"), "another namespace is refused");
  ok(!lib.verifySshSig(sig.replace(/A/, "B"), msg, [approval.pub], "askmymodel-kit"), "a damaged signature is refused");
  ok(!lib.verifySshSig("not a signature", msg, [approval.pub], "askmymodel-kit"), "garbage is refused");
  ok(!lib.verifySshSig(sig, msg, [], "askmymodel-kit"), "no trusted key: refused");
  const big = crypto.randomBytes(3 << 20);
  ok(lib.verifySshSig(sign(approval, big), big, [approval.pub], "askmymodel-kit"), "a large file's signature (a kit) is valid");
  const fp = spawnSync(keygen, ["-lf", `${approval.file}.pub`], { encoding: "utf8" }).stdout.split(" ")[1];
  ok(lib.fingerprint(approval.pub) === fp, "fingerprints are ssh-keygen's");
}

// ------------------------------------------------------------------------------------------------ actions and words
ok(admin(["help"]).code === 0 && /server actions/.test(admin(["help"]).out), "help");
ok(admin(["shell"]).code === 2, "not an action");
ok(admin(["status", "extra"]).code === 2, "status takes no words");
for (const a of ["models", "admin-key", "backup", "rollback", "view-key", "access-list", "receive-definition", "use-fixed-address", "upgrade-ollama"])
  ok(admin([a, "x"]).code === 2, `${a} takes no words`);
{
  const s = admin(["status"]);
  ok(s.code === 0 && /^platform: windows$/m.test(s.out) && /^role: admin$/m.test(s.out) && /^ai\.together: 2$/m.test(s.out), "status says windows, the role and the AI settings");
  ok(!/secret-admin/.test(s.out), "status never shows the admin key");
  ok(/^base: /m.test(s.out), "status says where Ask My Model is installed");
  fs.writeFileSync(path.join(T, "test-services.json"), JSON.stringify({ "AskMyModel-AI": "running", "AskMyModel-Ollama": "stopped", "AskMyModel-QuickTunnel": "start_pending" }));
  const s2 = admin(["status"]).out;
  ok(/^service\.ask-my-model: active \(enabled\)$/m.test(s2) && /^service\.ollama: inactive/m.test(s2) && /^service\.ask-my-model-quicktunnel: activating/m.test(s2) && !/^service\.Ask My Model/m.test(s2),
    "services are reported under the Linux kit's names (the panel reads both servers the same way)");
  fs.unlinkSync(path.join(T, "test-services.json"));
  for (const k of ["release", "bridge", "memory", "disk.data", "tunnel_mode", "address_mode", "web_server", "fixed_token", "kit_key", "people", "cpus", "disk.models", "backup.last", "release.previous", "load"])
    ok(new RegExp(`^${k.replace(".", "\\.")}:`, "m").test(s.out), `status has ${k}`);
}
// (2.2.53) the last backup's time and the release "Go back" returns to: the newest made before the one in use
{
  const mk = (n, days) => { const d = path.join(T, "releases", n); fs.mkdirSync(d, { recursive: true }); const t = new Date(Date.now() - days * 86400000); fs.utimesSync(d, t, t); };
  mk("2.2.90-20270101-000000", 1); mk("2.2.89-20261201-000000", 3);
  fs.mkdirSync(path.join(T, "backups"), { recursive: true }); const b = path.join(T, "backups", "ask-my-model-20261222-020000.tar.gz"); const had = fs.existsSync(b); fs.writeFileSync(b, "x"); const at = new Date("2026-12-22T02:00:00Z"); fs.utimesSync(b, at, at);
  const s = admin(["status"]).out;
  ok(/^backup\.last: 20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ$/m.test(s), "status: when the last backup was made");
  ok(/^release\.previous: 2\.2\.(90|89)-/m.test(s), "status: the release to go back to");
  if (!had) fs.unlinkSync(b); for (const n of ["2.2.90-20270101-000000", "2.2.89-20261201-000000"]) fs.rmdirSync(path.join(T, "releases", n));
}
// AI settings: only the listed values
for (const [k, v, good] of [["wait", "45", 1], ["wait", "75", 1], ["wait", "120", 1], ["wait", "30", 0], ["ready", "4h", 1], ["ready", "always", 1], ["ready", "1h", 0],
  ["queue", "6", 1], ["queue", "20", 1], ["queue", "7", 0], ["together", "4", 1], ["together", "5", 0], ["together", "8", 1], ["speed", "1", 0]]) {
  const r = admin(["ai-settings", k, v]);
  ok(good ? r.code === 0 : r.code !== 0, `ai-settings ${k} ${v} ${good ? "allowed" : "refused"}`);
}
ok(admin(["ai-settings", "wait"]).code !== 0, "ai-settings needs a value");
fs.writeFileSync(path.join(T, "config", "ollama-parallel"), "2\n");
ok(/already: together 2/.test(admin(["ai-settings", "together", "2"]).out), "the same value changes nothing");
// models: approved ones only; the one in use and the search model stay
ok(/the bridge now uses qwen3:4b-instruct/.test(admin(["set-model", "qwen3:4b-instruct"]).out), "switch to an approved model");
ok(/not in the model library/.test(admin(["set-model", "llama3:8b"]).all), "an unapproved model is refused");
ok(/search model/.test(admin(["set-model", "nomic-embed-text"]).all), "the search model can't answer");
ok(/answers questions already/.test(admin(["set-model", "qwen2.5:3b-instruct"]).all), "the model in use");
ok(admin(["set-model", "bad name!"]).code !== 0, "a bad model name");
ok(/answers questions now/.test(admin(["remove-model", "qwen2.5:3b-instruct"]).all), "the model in use is never removed");
ok(/question search model/.test(admin(["remove-model", "nomic-embed-text"]).all), "the search model is never removed");
ok(/would run: ollama.exe rm llama3:8b/.test(admin(["remove-model", "llama3:8b"]).out), "another model is removed");
ok(admin(["remove-model", "llama3:8b", "yes"]).code !== 0, "only previous-ok after the name");
fs.writeFileSync(path.join(T, "config", ".env"), fs.readFileSync(path.join(T, "config", ".env"), "utf8") + "ASKMYMODEL_FALLBACK_MODEL=llama3:8b\n");
ok(/named in this server's settings/.test(admin(["remove-model", "llama3:8b"]).all), "a model the settings name is never removed");
ok(/^model: qwen2\.5:3b-instruct\t.*\tin-use\tapproved/m.test(admin(["models"]).out), "models lists the one in use as approved");
ok(/upgrade-ollama|would download .*ollama-windows-amd64\.zip/.test(admin(["upgrade-ollama"], { env: { ASKMYMODEL_TEST_OLLAMA_VERSION: "0.1.0" } }).out), "the engine is upgraded to the tested version only");
ok(/newer than the tested/.test(admin(["upgrade-ollama"], { env: { ASKMYMODEL_TEST_OLLAMA_VERSION: "99.0.0" } }).out), "a newer engine is never downgraded");
// logs, restart
ok(/service\.log/.test(admin(["logs", "bridge", "50"]).out), "logs of the AI service");
ok(admin(["logs", "bridge", "abc"]).code !== 0, "lines must be a number");
ok(admin(["logs", "bridge; calc"]).code !== 0, "a strange word for logs");
ok(admin(["logs", "sshd"]).code !== 0, "only Ask My Model's services");
ok(admin(["restart", "W3SVC"]).code !== 0, "restart only Ask My Model's services");
{ const host = fs.readFileSync(path.join(KIT, "host", "AskMyModel-Host.cs"), "utf8"), rule = new RegExp(host.match(/IsMatch\(name \?\? "", "([^"]+)"/)[1]), ps = fs.readFileSync(path.join(KIT, "install.ps1"), "utf8").match(/\$Svc = \[ordered\]@\{([^}]+)\}/)[1].match(/'[^']+'/g).map(x => x.slice(1, -1));
  ok(ps.length === 5 && ps.every(n => rule.test(n)), "every service the installer makes has a name that the service program accepts"); }
ok(/would stop AskMyModel-AI/.test(admin(["restart", "bridge"]).out), "restart the AI service");
// addresses
ok(admin(["set-public-url", "https://ai.example.com"]).code === 0, "set-public-url at the console");
ok(admin(["set-public-url", "http://ai.example.com"]).code !== 0, "only https");
ok(admin(["set-public-url", "https://ai.example.com/path"]).code !== 0, "no path");
ok(admin(["set-public-url", "https://api.trycloudflare.com"]).code !== 0, "never Cloudflare's own address");
ok(admin(["use-web-address", "https://ai.example.com", "now"]).code !== 0, "only local-check after the address");
ok(admin(["use-web-address", "https://x.trycloudflare.com"]).code !== 0, "a temporary address is not a web address");
{
  const w = admin(["web-settings", "https://ai.example.com"]);
  ok(w.code === 0 && /http:\/\/127\.0\.0\.1:3220\/\{R:1\}/.test(w.out) && /\^api\/admin/.test(w.out) && /HTTP_CF_CONNECTING_IP/.test(w.out), "IIS settings forward to 127.0.0.1 only and keep the admin pages private");
  ok(admin(["web-settings", "https://ai.example.com", "apache"]).code !== 0, "on Windows the web server is IIS");
}
fs.writeFileSync(path.join(T, "tunnel.log"), "=== AskMyModel-Host 1: starting (run a)\nhttps://old-one.trycloudflare.com\n=== AskMyModel-Host 1: starting (run b)\nerror from https://api.trycloudflare.com\n|  https://fresh-name.trycloudflare.com  |\n");
ok(admin(["tunnel-address"], { env: { ASKMYMODEL_ADMIN_TUNNEL_LOG: path.join(T, "tunnel.log") } }).out.trim() === "https://fresh-name.trycloudflare.com", "the tunnel address of the CURRENT run, never Cloudflare's own");
ok(lib.pickTunnelUrl("https://api.trycloudflare.com") === "", "Cloudflare's own address is never a tunnel's");
// receiving
ok(admin(["receive-kit", "abc"]).code !== 0, "a kit needs its sha256");
ok(admin(["receive-kit", "a".repeat(64)]).code === 0, "receive-kit with a sha256");
ok(admin(["update", "x".repeat(64)]).code !== 0, "update needs a hex sha256");
ok(/would keep the report knowledge \(5 bytes\)/.test(admin(["receive-definition"], { input: "hello" }).out), "report knowledge from standard input");
ok(/no report knowledge/.test(admin(["receive-definition"], { input: "" }).all), "no report knowledge: refused");

// which visual the reports use (visual-mode): two values only, in the status, an admin's setting
ok(/^visual_mode: stamped$/m.test(admin(["status"]).out), "visual-mode: stamped until set");
ok(/^visual in use: address/.test(admin(["visual-mode", "address"]).out) && /^visual_mode: address$/m.test(admin(["status"]).out), "visual-mode address, shown in the status");
ok(/^already: address/.test(admin(["visual-mode", "address"]).out), "visual-mode: the same again");
ok(/^visual in use: stamped/.test(admin(["visual-mode", "stamped"]).out), "visual-mode stamped");
ok(admin(["visual-mode", "other"]).code !== 0 && admin(["visual-mode"]).code !== 0 && admin(["visual-mode", "address", "x"]).code !== 0, "visual-mode: one of two values only");
fs.writeFileSync(path.join(T, "config", "visual-mode"), "evil;calc\n");
ok(/^visual_mode: stamped$/m.test(admin(["status"]).out), "visual-mode: a strange file reads as stamped");

// (2.2.45) the cloud AI by API key: admins only, checked words, the key on standard input only, never shown or logged
{
  const KEY = "gsk_TestKey0123456789abcdef";
  const envf = path.join(T, "config", ".env"); const env0 = fs.readFileSync(envf, "utf8");
  ok(/^ai\.engine: local$/m.test(admin(["status"]).out) && /^ai\.key: none$/m.test(admin(["status"]).out), "cloud AI: local and no key until set");
  ok(/cloud AI: groq, model llama-3\.3-70b-versatile/.test(admin(["ai-provider", "groq", "llama-3.3-70b-versatile"]).out), "ai-provider groq");
  ok(/cloud AI: gemini, model gemini-helium/.test(admin(["ai-provider", "gemini", "gemini-helium"]).out), "ai-provider gemini");
  ok(/at https:\/\/api\.example\.com\/v1/.test(admin(["ai-provider", "openai-compatible", "some/model-1", "https://api.example.com/v1"]).out), "openai-compatible with its address");
  ok(/needs the provider's https address/.test(admin(["ai-provider", "openai-compatible", "m"]).all), "openai-compatible without an address");
  ok(/not a provider/.test(admin(["ai-provider", "evil", "m"]).all), "another provider");
  ok(/not a model name/.test(admin(["ai-provider", "groq", "x;calc"]).all), "a command in the model name");
  for (const u of ["http://api.example.com/v1", "https://u:p@api.example.com/v1", "https://api.example.com/v1?key=1", "https://localhost"]) ok(/the address must be https/.test(admin(["ai-provider", "groq", "m", u]).all), `address refused: ${u}`);
  const set = admin(["ai-key", "set"], { input: `${KEY}\n` });
  ok(/would set ASKMYMODEL_AI_API_KEY[\s\S]*API key saved/.test(set.out) && !set.all.includes(KEY), "ai-key set from standard input, never printed");
  ok(/not an API key/.test(admin(["ai-key", "set"], { input: "short\n" }).all), "ai-key: too short");
  ok(/not an API key/.test(admin(["ai-key", "set"], { input: "has space inside key 123\n" }).all), "ai-key: spaces");
  ok(/not an API key/.test(admin(["ai-key", "set"], { input: `${"a".repeat(301)}\n` }).all), "ai-key: longer than 300");
  ok(/not an API key/.test(admin(["ai-key", "set"], { input: "" }).all), "ai-key: nothing sent");
  ok(/ai-key takes/.test(admin(["ai-key", "set", KEY]).all), "ai-key: never as an argument");
  ok(/ai-key takes: set or clear/.test(admin(["ai-key", "show"]).all), "ai-key: no way to show it");
  ok(admin(["ai-test", "now"]).code !== 0, "ai-test: no stray words");
  ok(/name the cloud AI and its model first/.test(admin(["ai-engine", "api"]).all), "ai-engine api: no model yet");
  fs.appendFileSync(envf, "ASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=llama-3.3-70b-versatile\n");
  ok(/give the cloud AI's API key first/.test(admin(["ai-engine", "api"]).all), "ai-engine api: no key yet");
  fs.appendFileSync(envf, `ASKMYMODEL_AI_API_KEY=${KEY}\n`);
  const st = admin(["status"]).out;
  ok(/^ai\.key: set$/m.test(st) && !st.includes(KEY) && /^ai\.provider: groq$/m.test(st) && /^ai\.cloud_model: llama-3\.3-70b-versatile$/m.test(st), "status: provider, model, key set (never the key)");
  ok(/would run: ai-test\.js[\s\S]*would set ASKMYMODEL_AI_ENGINE[\s\S]*AI in use: cloud AI \(groq, llama-3\.3-70b-versatile\)/.test(admin(["ai-engine", "api"]).out), "ai-engine api: after a test call");
  ok(/ai-engine is local or api/.test(admin(["ai-engine", "other"]).all), "ai-engine: another value");
  fs.appendFileSync(envf, "ASKMYMODEL_AI_ENGINE=api\nASKMYMODEL_AI_MODEL=$(calc)\nASKMYMODEL_AI_BASE_URL=http://evil\n");
  const st2 = admin(["status"]).out;
  ok(/^ai\.cloud_model: $/m.test(st2) && /^ai\.cloud_address: $/m.test(st2), "status: hand-edited strange values are not shown");
  ok(/the local AI plans the questions again/.test(admin(["ai-key", "clear"]).out), "ai-key clear while the cloud is in use: back to the local AI");
  // (2.2.46) which key is saved (its ID, never the key), the old one replaced or removed, the last changes with who
  const kid = k => require("crypto").createHash("sha256").update(k).digest("hex").slice(0, 8);
  const K2 = "xai-SecondKey9876543210zyxw";
  ok(new RegExp(`^ai\\.key_id: ${kid(KEY)}$`, "m").test(admin(["status"]).out), "status: the saved key's ID");
  const rp = admin(["ai-key", "set"], { input: `${K2}\n` });
  ok(new RegExp(`key ID ${kid(K2)}[\\s\\S]*The old key \\(key ID ${kid(KEY)}\\) was removed from the server`).test(rp.out) && !rp.all.includes(K2) && !rp.all.includes(KEY), "a new key replaces the old one, both IDs said, no key printed");
  ok(new RegExp(`API key removed from the server \\(key ID ${kid(KEY)}\\)`).test(admin(["ai-key", "clear"]).out), "ai-key clear says which key was removed");
  const chg = fs.readFileSync(path.join(T, "config", "ai-changes"), "utf8");
  ok(chg.includes(`key set\tid ${kid(K2)} replaced ${kid(KEY)}`) && !chg.includes(KEY) && !chg.includes(K2), "the change record: key set with both IDs, never a key");
  const st3 = admin(["status"]).out;
  ok(/^ai\.change1: [0-9T:Z-]{20} \| [A-Za-z0-9._@-]+ \| (key removed|switched) \| /m.test(st3) && (st3.match(/^ai\.change[123]:/gm) || []).length === 3, "status: the last three changes, newest first, with who");
  fs.appendFileSync(path.join(T, "config", "ai-changes"), "2026-12-21T10:00:00Z\tevil;rm\tkey set\tid x\n2026-12-21T10:00:01Z\tadmin\tsomething else\tx\n");
  ok(!/evil|something else/.test(admin(["status"]).out), "status: strange change lines are not shown");
  fs.writeFileSync(envf, env0);
  ok(/^no API key is saved on the server/m.test(admin(["ai-key", "clear"]).out), "ai-key clear with no key: nothing to remove");
  // (2.2.46, review) the key bound to its provider and host; changes tested first while the cloud is in use; every form
  // of a setting line replaced; a carriage return inside a key refused
  const W = (args, opts = {}) => admin(args, { ...opts, env: { ASKMYMODEL_ADMIN_DRYWRITE: "1", ...(opts.env || {}) } });
  fs.writeFileSync(envf, `ASKMYMODEL_PORT=3220\nASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=m1\nexport ASKMYMODEL_AI_API_KEY = ${KEY}\n`);
  ok(new RegExp(`The saved key \\(key ID ${kid(KEY)}\\) was for groq: it was removed`).test(W(["ai-provider", "openai-compatible", "m2", "https://evil.example.com/v1"]).out), "another provider or address: the saved key is removed");
  ok(!fs.readFileSync(envf, "utf8").includes(KEY) && /^ASKMYMODEL_AI_API_KEY=$/m.test(fs.readFileSync(envf, "utf8")), "the key left nowhere, not even in an 'export' line");
  fs.writeFileSync(envf, "ASKMYMODEL_PORT=3220\nASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=m1\nASKMYMODEL_AI_ENGINE=api\n");
  W(["ai-key", "set"], { input: `${KEY}\n` });
  ok(/^ASKMYMODEL_AI_KEY_FOR=groq\|default$/m.test(fs.readFileSync(envf, "utf8")), "the key is bound to groq|default");
  ok(/the cloud AI did not work with groq m-bad, so the setting before stays/.test(W(["ai-provider", "groq", "m-bad"], { env: { ASKMYMODEL_AI_TEST_RC: "3" } }).all) && /^ASKMYMODEL_AI_MODEL=m1$/m.test(fs.readFileSync(envf, "utf8")), "cloud in use: a failing new model is put back");
  ok(new RegExp(`the new key did not work, so the key before stays \\(key ID ${kid(KEY)}\\)`).test(W(["ai-key", "set"], { input: `${K2}\n`, env: { ASKMYMODEL_AI_TEST_RC: "3" } }).all) && fs.readFileSync(envf, "utf8").includes(`ASKMYMODEL_AI_API_KEY=${KEY}`), "cloud in use: a failing new key is put back");
  ok(/cloud AI: groq, model m3 \(tested: in use now\)/.test(W(["ai-provider", "groq", "m3"]).out), "cloud in use: a working new model goes live after its test");
  ok(/not an API key/.test(admin(["ai-key", "set"], { input: "abc\rdefghijk\n" }).all), "a carriage return inside a key is refused, not removed");
  // (second review) a key saved before 2.2.46 is bound on its next use; the provider's own address keeps the key;
  // a key that never arrives is refused with its own message and the action ends (dry run: after 3 s)
  fs.writeFileSync(envf, `ASKMYMODEL_PORT=3220\nASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=m1\nASKMYMODEL_AI_API_KEY=${KEY}\n`);
  W(["ai-provider", "groq", "m2"]); ok(/^ASKMYMODEL_AI_KEY_FOR=groq\|default$/m.test(fs.readFileSync(envf, "utf8")), "a key saved before 2.2.46 is bound on its next use");
  ok(!/was removed/.test(W(["ai-provider", "groq", "m3", "https://api.groq.com/openai/v1"]).out) && fs.readFileSync(envf, "utf8").includes(`ASKMYMODEL_AI_API_KEY=${KEY}`), "the provider's own address keeps the key");
  { // a helper starts the admin tool with its input held OPEN (never closed) and reports how long it took to end, and what it said
    const helper = `const cp = require("child_process"); const t0 = Date.now();
      const c = cp.spawn(process.execPath, [${JSON.stringify(ADMIN)}, "--", "ai-key", "set"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ASKMYMODEL_ADMIN_DRYRUN: "1", ASKMYMODEL_BASE: ${JSON.stringify(T)} } });
      let err = ""; c.stderr.on("data", d => err += d); c.stdin.write("gsk_partial");
      const kill = setTimeout(() => { c.kill(); console.log(JSON.stringify({ ms: Date.now() - t0, err, hung: true })); process.exit(0); }, 12000);
      c.on("exit", code => { clearTimeout(kill); console.log(JSON.stringify({ ms: Date.now() - t0, err, code })); process.exit(0); });`;
    const res = JSON.parse(require("child_process").spawnSync(process.execPath, ["-e", helper], { encoding: "utf8", timeout: 20000 }).stdout.trim().split("\n").pop());
    ok(!res.hung && res.ms < 9000 && /no key arrived within 30 seconds/.test(res.err) && res.code !== 0 && !/gsk_partial/.test(res.err),
      `an input that never ends: refused with its own message and the action ends (${JSON.stringify({ ms: res.ms, code: res.code, hung: !!res.hung })})`); }
  // (2.2.48) saved cloud AIs: a table of entries (name, AI, model, key ID), one in use at a time, each tried before use
  { const PF = path.join(T, "secure", "ai-profiles"); try { fs.unlinkSync(PF); } catch { }
    const env = () => fs.readFileSync(envf, "utf8");
    fs.writeFileSync(envf, "ASKMYMODEL_PORT=3220\nASKMYMODEL_AI_ENGINE=api\nASKMYMODEL_AI_PROVIDER=groq\nASKMYMODEL_AI_MODEL=openai/gpt-oss-20b\nASKMYMODEL_AI_API_KEY=gsk_OldKey0123456789\n");
    ok(/^profile: p[0-9a-f]{6}\tSaved before\tgroq\topenai\/gpt-oss-20b\t-\t[0-9a-f]{8}\t1\t/m.test(W(["ai-profiles"]).out), "profiles: the key saved before shows as the first entry, in use");
    ok(/^saved: p[0-9a-f]{6} \(groq, openai\/gpt-oss-120b, key ID [0-9a-f]{8}\)/m.test(W(["ai-profile-add"], { input: "Groq big\ngroq\nopenai/gpt-oss-120b\n\ngsk_BigKey0123456789\n" }).out), "profiles: add");
    ok(/already called Groq big/.test(W(["ai-profile-add"], { input: "Groq big\ngroq\nm\n\ngsk_Another0123456\n" }).all), "profiles: names are unique");
    ok(/give the API key/.test(W(["ai-profile-add"], { input: "X\ngroq\nm\n\n\n" }).all), "profiles: add needs a key");
    ok(/the name:/.test(W(["ai-profile-add"], { input: "x;rm -rf /\ngroq\nm\n\ngsk_Another0123456\n" }).all), "profiles: a command in the name");
    ok(/not an AI/.test(W(["ai-profile-add"], { input: "Y\nevil\nm\n\ngsk_Another0123456\n" }).all), "profiles: another AI");
    ok(/must be https/.test(W(["ai-profile-add"], { input: "Y\ngroq\nm\nhttp://x.example.com\ngsk_Another0123456\n" }).all), "profiles: plain http");
    ok(/not an API key/.test(W(["ai-profile-add"], { input: "Y\ngroq\nm\n\nbad key!\n" }).all), "profiles: not a key");
    W(["ai-profile-add"], { input: "Gemini test\ngemini\ngemini-3.8-flash\n\nAIzaKey0123456789\n" });
    const list = () => W(["ai-profiles"]).out, idOf = n => (list().match(new RegExp(`^profile: (p[0-9a-f]{6})\\t${n}\\t`, "m")) || [])[1];
    const ID = idOf("Groq big"), GI = idOf("Gemini test"), inUse = () => (list().match(/^profile: p[0-9a-f]{6}\t([^\t]+)\t(?:[^\t]*\t){4}1\t/m) || [])[1];
    ok(ID && GI && !/gsk_|AIza/.test(list()), "profiles: listed with key IDs, never a key");
    ok(new RegExp(`in use: ${ID} \\(groq, openai/gpt-oss-120b\\)`).test(W(["ai-profile-use", ID]).out) && inUse() === "Groq big", "profiles: use one (tried first), exactly one in use");
    ok(/it did not work, so nothing changed/.test(W(["ai-profile-use", GI], { env: { ASKMYMODEL_AI_TEST_RC: "3" } }).all) && inUse() === "Groq big", "profiles: one that fails its test is not used; the one before stays");
    ok(/another AI or address needs its own key/.test(W(["ai-profile-edit", GI], { input: "Gemini test\ngrok\ngrok-4.7\n\n\n" }).all), "profiles: a key never moves to another AI");
    ok(/already called/.test(W(["ai-profile-edit", GI], { input: "Groq big\ngemini\ngemini-3.8-flash\n\n\n" }).all), "profiles: rename to a taken name");
    ok(/it did not work/.test(W(["ai-profile-edit", ID], { input: "Groq big\ngroq\nopenai/gpt-oss-20b\n\n\n", env: { ASKMYMODEL_AI_TEST_RC: "3" } }).all) && /^ASKMYMODEL_AI_MODEL=openai\/gpt-oss-120b$/m.test(env()), "profiles: the one in use is tried before an edit");
    ok(new RegExp(`changed: ${ID}`).test(W(["ai-profile-edit", ID], { input: "Groq big\ngroq\nopenai/gpt-oss-20b\n\n\n" }).out) && /^ASKMYMODEL_AI_MODEL=openai\/gpt-oss-20b$/m.test(env()), "profiles: edit the one in use (key kept) reaches the AI service");
    fs.appendFileSync(envf, "ASKMYMODEL_AI_API_KEY=gsk_ConsoleKey012345\n");
    ok(/^in_use: local$/m.test(list()), "profiles: a key changed another way shows no entry in use (never a wrong one)");
    fs.appendFileSync(envf, "ASKMYMODEL_AI_API_KEY=gsk_BigKey0123456789\n");
    ok(new RegExp(`deleted: ${ID}`).test(W(["ai-profile-delete", ID]).out) && /^ASKMYMODEL_AI_ENGINE=local$/m.test(env()) && /^ASKMYMODEL_AI_API_KEY=$/m.test(env()), "profiles: delete the one in use: local AI, no key left");
    ok(/takes the saved cloud AI's id/.test(W(["ai-profile-use", "p1;rm"]).all) && /no saved cloud AI/.test(W(["ai-profile-delete", "pffffff"]).all) && /takes no words/.test(W(["ai-profiles", "x"]).all), "profiles: strange ids and extra words refused");
    ok(/viewers can only look|no people list/.test(admin(["ai-profile-use", GI], { role: "viewer" }).all), "profiles: a viewer can't change them");
    // (review) deleting one whose key is kept while the local AI plans: the key leaves the settings too
    W(["ai-profile-add"], { input: "Groq two\ngroq\nopenai/gpt-oss-20b\n\ngsk_TwoKey0123456789\n" }); const I2 = idOf("Groq two");
    W(["ai-profile-use", I2]); W(["ai-engine", "local"]);
    const kept = /^ASKMYMODEL_AI_API_KEY=gsk_TwoKey0123456789$/m.test(env()); W(["ai-profile-delete", I2]);
    ok(kept && !/gsk_TwoKey/.test(env()) && /^ASKMYMODEL_AI_PROFILE=$/m.test(env()) && /give the cloud AI's API key first/.test(W(["ai-engine", "api"]).all), "profiles: a deleted entry's key leaves the settings (local AI in use) and can't come back");
    ok(/^engine: local$/m.test(list()), "profiles: the table says which engine is in use");
    fs.writeFileSync(envf, env0); try { fs.unlinkSync(PF); } catch { } }
  fs.writeFileSync(envf, env0);
}

// ------------------------------------------------------------------------------------------------ people and approvals
const at = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
ok(admin(["status"], { role: "viewer", key: b64(viewerKey) }).code === 2, "a viewer before any people list is refused");
// the first approval key: trusted on first use only
ok(/would trust the approval key/.test(admin(["trust-kit-key"], { input: `${approval.pub} admin\n` }).out), "the first approval key (dry)");
fs.writeFileSync(path.join(T, "secure", "kit-signers"), `askmymodel-kit namespaces="askmymodel-kit" ${approval.pub}\n`);
ok(/already trusts that approval key/.test(admin(["trust-kit-key"], { input: `${approval.pub}\n` }).out), "the same key again");
ok(/already trusts another approval key/.test(admin(["trust-kit-key"], { input: `${other.pub}\n` }).all), "another key never replaces a trusted one");
ok(admin(["trust-kit-key"], { input: "ssh-rsa AAAA\n" }).code !== 0, "only ed25519 approval keys");
// people list: the first admin at the console
const add = (role, name, pk, ak, opts = {}) => admin(["access-add", role, name], { ...opts, input: `${pk}\n${ak}\n${opts.at || at()}\n${opts.sig || ""}` });
ok(/the first person must be an admin/.test(add("viewer", "vera", viewerKey.pub, "-").all), "the first person is an admin");
ok(/added asha as admin/.test(add("admin", "asha", panel1.pub, approval.pub).out), "first admin at the console");
const people = () => fs.readFileSync(path.join(T, "secure", "people"), "utf8");
ok(/^asha\tadmin\tssh-ed25519 /m.test(people()), "the people list holds the admin");
const keysFile = acct => fs.readFileSync(path.join(T, "secure", "panel-keys", acct), "utf8");
ok(/^restrict,port-forwarding,permitopen="127\.0\.0\.1:3220",command=".*AskMyModel-Host\.exe ssh --account askadmin --key [A-Za-z0-9+/=]+" ssh-ed25519 \S+ asha$/m.test(keysFile("askadmin")),
  "the admin's key runs only AskMyModel-Host.exe ssh, port 3220 on 127.0.0.1 only");
ok(keysFile("askview") === "", "no viewer keys yet");
const sshd = () => fs.readFileSync(path.join(T, "sshd_config"), "utf8");
ok(/Match User askadmin,askview/.test(sshd()) && /AuthenticationMethods publickey/.test(sshd()) && /PasswordAuthentication no/.test(sshd()) && /PermitTTY no/.test(sshd())
  && /AllowTcpForwarding local/.test(sshd()) && /PermitOpen 127\.0\.0\.1:3220/.test(sshd()) && /AuthorizedKeysFile .*\/secure\/panel-keys\/%u/.test(sshd()), "the SSH server's limits for the panel's accounts");
ok(/askmymodel-kit namespaces="askmymodel-kit" ssh-ed25519/.test(fs.readFileSync(path.join(T, "secure", "kit-signers"), "utf8")), "the admin's approval key is trusted");
// from the panel: only with an admin's approval signature for THIS server, made within 15 minutes
const A = { role: "admin", key: b64(panel1) };
const addMsg = (role, name, pk, ak, when, fp = "SHA256:test-host") => `askmymodel-access-add\n${role}\n${name}\n${crypto.createHash("sha256").update(pk).digest("hex")}\n${crypto.createHash("sha256").update(ak).digest("hex")}\n${fp}\n${when}\n`;
ok(/not approved/.test(add("viewer", "vera", viewerKey.pub, "-", A).all), "the panel can't add without an approval");
{
  const when = at();
  ok(/not approved/.test(add("viewer", "vera", viewerKey.pub, "-", { ...A, at: when, sig: sign(other, Buffer.from(addMsg("viewer", "vera", viewerKey.pub, "-", when))) }).all), "an untrusted key's approval is refused");
  ok(/not approved/.test(add("viewer", "vera", viewerKey.pub, "-", { ...A, at: when, sig: sign(approval, Buffer.from(addMsg("viewer", "vera", viewerKey.pub, "-", when, "SHA256:other-host"))) }).all), "an approval for another server is refused");
  const old = new Date(Date.now() - 3600000).toISOString().replace(/\.\d+Z$/, "Z");
  ok(/not approved/.test(add("viewer", "vera", viewerKey.pub, "-", { ...A, at: old, sig: sign(approval, Buffer.from(addMsg("viewer", "vera", viewerKey.pub, "-", old))) }).all), "an old approval is refused");
  ok(/not approved/.test(add("admin", "vera", viewerKey.pub, other.pub, { ...A, at: when, sig: sign(approval, Buffer.from(addMsg("viewer", "vera", viewerKey.pub, "-", when))) }).all), "an approval for another role is refused");
  const r = add("viewer", "vera", viewerKey.pub, "-", { ...A, at: when, sig: sign(approval, Buffer.from(addMsg("viewer", "vera", viewerKey.pub, "-", when))) });
  ok(/added vera as viewer/.test(r.out), "an approved viewer is added from the panel");
  // (2.2.45) a viewer sees which AI is in use but can change nothing about it
  { const vs = admin(["status"], { role: "viewer", key: b64(viewerKey) });
    ok(/^in_use: /m.test(admin(["ai-profiles"], { role: "viewer", key: b64(viewerKey) }).out), "(2.2.48) a viewer sees the saved cloud AIs (key IDs only)");
    ok(vs.code === 0 && /^ai\.engine: /m.test(vs.out) && /^ai\.key: (set|none)$/m.test(vs.out), "a viewer sees the AI in use and whether a key is set");
    for (const w of [["ai-engine", "api"], ["ai-provider", "groq", "m"], ["ai-key", "clear"], ["ai-test"], ["ai-profile-add"], ["ai-profile-use", "p0a1b2c"], ["ai-profile-edit", "p0a1b2c"], ["ai-profile-delete", "p0a1b2c"]]) { const x = admin(w, { role: "viewer", key: b64(viewerKey), input: "gsk_TestKey0123456789abcdef\n" }); ok(x.code === 2 && /viewers can only look/.test(x.all), `a viewer can't: ${w.join(" ")}`); } }
  ok(/^restrict,.*--account askview --key .* vera$/m.test(keysFile("askview")), "the viewer's key runs as askview");
}
const V = { role: "viewer", key: b64(viewerKey) };
ok(admin(["status"], V).code === 0 && /^role: viewer$/m.test(admin(["status"], V).out) && /^who: vera$/m.test(admin(["status"], V).out), "the viewer sees the status as a viewer");
for (const a of [["visual-mode", "address"], ["admin-key"], ["restart", "bridge"], ["set-model", "qwen3:4b-instruct"], ["update", "a".repeat(64)], ["access-list"], ["backup"], ["ai-settings", "wait", "45"], ["use-temporary-address"], ["receive-definition"]])
  ok(admin(a, V).code === 2, `a viewer can't ${a.join(" ")}`);
ok(/AI engine's logs only/.test(admin(["logs", "tunnel"], V).all), "a viewer never reads the tunnel's log (its token)");
ok(admin(["logs", "bridge"], V).code === 0, "a viewer reads the AI service's log");
ok(/does not belong to this account/.test(admin(["status"], { role: "viewer", key: b64(panel1) }).all), "an admin's key on the viewer account is refused");
ok(/does not belong to this account/.test(admin(["status"], { role: "admin", key: b64(viewerKey) }).all), "a viewer's key on the admin account is refused");
ok(/not in the server's people list/.test(admin(["status"], { role: "admin", key: b64(other) }).all), "an unknown key is refused");
ok(/not in the server's people list/.test(admin(["status"], { role: "admin", key: "-" }).all), "no key: refused");
ok(/^admin: |^who: asha$/m.test(admin(["status"], A).out), "the admin is named by their key");
ok(/^person: asha\tadmin\tSHA256:/m.test(admin(["access-list"], A).out), "access-list shows fingerprints, not keys");
// removing: never the last admin; the last admin with an approval key needs another first
ok(/last admin/.test(admin(["access-remove", "asha"]).all), "the last admin can't be removed");
ok(/not approved/.test(admin(["access-remove", "vera"], { ...A, input: `${at()}\n` }).all), "removing from the panel needs an approval");
{
  const when = at();
  const r = admin(["access-remove", "vera"], { ...A, input: `${when}\n${sign(approval, Buffer.from(`askmymodel-access-remove\nvera\nSHA256:test-host\n${when}\n`))}` });
  ok(/removed vera \(viewer\)/.test(r.out) && keysFile("askview") === "", "an approved removal takes the viewer's key away");
}
// a second admin and the approval-key rule
{
  const when = at();
  ok(/added omar as admin/.test(add("admin", "omar", panel2.pub, other.pub, { ...A, at: when, sig: sign(approval, Buffer.from(addMsg("admin", "omar", panel2.pub, other.pub, when))) }).out), "a second admin with their own approval key");
  ok(/ssh-ed25519 \S+\n.*ssh-ed25519/s.test(fs.readFileSync(path.join(T, "secure", "kit-signers"), "utf8")), "both admins' approval keys are trusted");
  ok(/there is already a person called omar/.test(add("admin", "omar", other.pub, approval.pub).all), "names are unique");
  ok(/already in the people list/.test(add("viewer", "zed", panel2.pub, "-").all), "a panel key belongs to one person");
}
// fixed address: only with the owner's approval of exactly that address and token
{
  const token = "A".repeat(60);
  ok(/not approved/.test(admin(["set-fixed-address", "https://ai.example.com"], { ...A, input: `${token}\n` }).all), "a fixed address needs an approval");
  const sig = sign(approval, Buffer.from(`askmymodel-fixed-address\nhttps://ai.example.com\n${crypto.createHash("sha256").update(token).digest("hex")}\n`));
  ok(admin(["set-fixed-address", "https://ai.example.com"], { ...A, input: `${token}\n${sig}` }).code === 0, "an approved fixed address is kept");
  ok(/not approved/.test(admin(["set-fixed-address", "https://other.example.com"], { ...A, input: `${token}\n${sig}` }).all), "the approval covers that address only");
  ok(/not a Cloudflare tunnel token/.test(admin(["set-fixed-address", "https://ai.example.com"], { ...A, input: "short\n" }).all), "a token is checked");
  ok(/temporary one/.test(admin(["set-fixed-address", "https://x.trycloudflare.com"], A).all), "a trycloudflare address is never fixed");
  ok(/at the server/.test(admin(["set-public-url", "https://ai.example.com"], A).all), "the panel can't set an unchecked address");
  ok(/at the server/.test(admin(["access-rebuild"], A).all), "the panel can't rewrite the access");
}
// updates from the panel: signed kits only
{
  fs.renameSync(path.join(T, "secure", "kit-signers"), path.join(T, "secure", "kit-signers.off"));
  ok(/trusts no kit-signing key yet/.test(admin(["update", "a".repeat(64)], A).all), "no trusted key: the panel can't install a kit");
  ok(/unsigned kit as .* at the console/.test(admin(["update", "a".repeat(64)]).all), "the console may (with a warning)");
  fs.renameSync(path.join(T, "secure", "kit-signers.off"), path.join(T, "secure", "kit-signers"));
  ok(/would verify the kit's signature/.test(admin(["update", "a".repeat(64)], A).out), "with a trusted key the signature is checked");
}

// ------------------------------------------------------------------------------------------------ the SSH settings block
{
  const base = "Port 22\r\nSubsystem sftp sftp-server.exe\r\n\r\nMatch Group administrators\r\n       AuthorizedKeysFile __PROGRAMDATA__/ssh/administrators_authorized_keys\r\n";
  const once = lib.withBlock(base, lib.sshdBlock(3220, true));
  const twice = lib.withBlock(once, lib.sshdBlock(3220, true));
  ok(once === twice, "writing the block again changes nothing");
  ok(/Match Group administrators[\s\S]*# BEGIN Ask My Model/.test(once) && once.split("# BEGIN Ask My Model").length === 2, "one block, after Windows' own lines");
  ok(/PermitOpen 127\.0\.0\.1:4000/.test(lib.withBlock(once, lib.sshdBlock(4000, false))) && !/3220/.test(lib.withBlock(once, lib.sshdBlock(4000, false))), "a new port replaces the old block");
  ok(!/X11Forwarding/.test(lib.sshdBlock(3220, false)), "the short block for older SSH servers");
  ok(/^from="203\.0\.113\.10",restrict,/.test(lib.keyLine(["n", "admin", panel1.pub], "askadmin", 3220, "203.0.113.10")), "a limited address goes first in the key line");
}

// ------------------------------------------------------------------------------------------------ the scripts
const PS = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
for (const f of ["install.ps1", "panel-access.ps1", "panel-accounts.ps1", "uninstall.ps1"]) {
  const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", "-Command", "$e=$null; $null=[System.Management.Automation.Language.Parser]::ParseFile($env:AMM_F,[ref]$null,[ref]$e); $e.Count"], { encoding: "utf8", env: { ...process.env, AMM_F: path.join(KIT, f) } });
  ok(r.stdout.trim() === "0", `${f} parses`);
  const text = fs.readFileSync(path.join(KIT, f), "utf8");
  ok(!/Invoke-Expression|iex\s|DownloadString|-EncodedCommand/i.test(text), `${f} runs no downloaded or encoded code`);
}
{
  const inst = fs.readFileSync(path.join(KIT, "install.ps1"), "utf8");
  ok(/Assert-Signed .*node\.exe.*OpenJS Foundation/.test(inst) && /Assert-Signed .*ollama\.exe.*'Ollama'/.test(inst) && /Assert-Signed .*cloudflared\.exe.*'Cloudflare'/.test(inst), "every downloaded program's signature is checked");
  ok(/SHASUMS256\.txt/.test(inst) && /sha256sum\.txt/.test(inst), "Node.js and Ollama are checked against their published checksums");
  ok(/obj= "NT SERVICE\\\$name"/.test(inst) && /obj= LocalSystem/.test(inst), "each service runs as its own account; only the admin service as SYSTEM");
  ok(/OLLAMA_HOST = '127\.0\.0\.1:11434'/.test(inst), "the AI engine listens on 127.0.0.1 only");
  ok(!/New-NetFirewallRule[^\n]*-Direction Inbound[^\n]*-LocalPort (3220|11434)/.test(inst), "no inbound firewall port for the AI");
  ok(/no private networks/.test(inst), "the tunnel can't reach private networks");
  ok(/\/inheritance:r/.test(inst), "folders get their own access lists");
  const access = fs.readFileSync(path.join(KIT, "panel-access.ps1"), "utf8");
  ok(/ssh-keygen\.exe/.test(access) && /ssh_host_ed25519_key\.pub/.test(access) && /SSH fingerprint in the panel/.test(access), "panel-access.ps1 prints the server's fingerprint for the panel's Add a server (as on Linux)");
  const accts = fs.readFileSync(path.join(KIT, "panel-accounts.ps1"), "utf8");
  ok(/SeDenyInteractiveLogonRight/.test(accts) && /SeDenyRemoteInteractiveLogonRight/.test(accts) && !/SeDenyNetworkLogonRight/.test(accts), "the panel's accounts can't sign in at the screen or by Remote Desktop (SSH still works)");
  ok(/Remove-LocalGroupMember -Group \$g/.test(accts) && /'Administrators'/.test(accts), "the panel's accounts are never administrators");
  const admin2 = fs.readFileSync(ADMIN, "utf8");
  ok(!/eval\(|new Function|execSync\(`|shell:\s*true/.test(admin2), "the admin tool never runs text as code or through a shell");
  ok(/ask-my-model-server\/update\.sh/.test(admin2) && /LINUX server kit/.test(admin2), "a Linux kit is refused on Windows with a clear message");
}
// (2.2.52, audit 23 Dec 2026) receiving and checking a kit for real, on a scratch server: the real tool, only its "who runs
// this" check answered. A second transfer with the same checksum, open before the good one, sends its own archive while the
// update checks and unpacks (on 2.2.51 that archive was installed: "EVIL")
async function raceTest() {
  const B = fs.mkdtempSync(path.join(os.tmpdir(), "am-wkit-")); for (const d of ["kit", "config", "secure", "incoming", "w"]) fs.mkdirSync(path.join(B, d));
  const src = fs.readFileSync(path.join(KIT, "askmymodel-admin.js"), "utf8"), patched = src.replace("const system = /S-1-5-18\\b/.test(who)", "const system = true");
  ok(patched !== src, "the scratch server's tool");
  const tool = path.join(B, "kit", "askmymodel-admin.js"); fs.writeFileSync(tool, patched); fs.writeFileSync(path.join(B, "config", ".env"), "ASKMYMODEL_PORT=39999\n");
  const { spawn } = require("child_process"), crypto2 = require("crypto"), TARX = "C:\\Windows\\System32\\tar.exe", KG = "C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe";
  if (!fs.existsSync(KG)) { console.log("(no ssh-keygen here: the signed-kit race was not tested)"); return; }
  const mk = (n, say) => { const k = path.join(B, "w", n, "ask-my-model-server-windows"); fs.mkdirSync(path.join(k, "bridge"), { recursive: true }); fs.writeFileSync(path.join(k, "install.ps1"), `Write-Output "${say}"\nexit 0\n`);
    fs.writeFileSync(path.join(k, "bridge", "server.js"), "x"); fs.writeFileSync(path.join(k, "VERSION.json"), '{"version":"9.0.2"}'); fs.writeFileSync(path.join(k, "pad"), crypto2.randomBytes(100000)); const f = path.join(B, "w", `${n}.tgz`); spawnSync(TARX, ["-czf", f, "-C", path.join(B, "w", n), "ask-my-model-server-windows"]); return fs.readFileSync(f); };
  const good = mk("good", "GOOD"), evil = mk("evil", "EVIL"), key = path.join(B, "w", "key"); spawnSync(KG, ["-q", "-t", "ed25519", "-N", "", "-f", key]);
  const sig = spawnSync(KG, ["-Y", "sign", "-f", key, "-n", "askmymodel-kit"], { input: good }).stdout;
  fs.writeFileSync(path.join(B, "secure", "kit-signers"), `askmymodel-kit namespaces="askmymodel-kit" ${fs.readFileSync(`${key}.pub`, "utf8").split(" ").slice(0, 2).join(" ")}\n`);
  const sum = crypto2.createHash("sha256").update(good).digest("hex"), kitf = path.join(B, "incoming", `kit-${sum}.tar.gz`), env = { ...process.env, ASKMYMODEL_BASE: B };
  const start = a => { const p = spawn(process.execPath, [tool, ...a], { env }); p.o = ""; p.stdout.on("data", c => { p.o += c; }); p.stderr.on("data", c => { p.o += c; }); p.done = new Promise(r => p.on("close", r)); return p; };
  const b = start(["receive-kit", sum]); b.stdin.write(evil.subarray(0, 10)); await new Promise(r => setTimeout(r, 900));
  const g = start(["receive-kit", sum]); g.stdin.end(good); await g.done; const s1 = start(["receive-sig", sum]); s1.stdin.end(sig); await s1.done;
  ok(/received the kit/.test(g.o) && /received the signature/.test(s1.o), `a kit and its signature are received (${g.o.trim()} ${s1.o.trim()})`);
  b.stdin.end(evil.subarray(10)); await b.done;
  ok(crypto2.createHash("sha256").update(fs.readFileSync(kitf)).digest("hex") === sum, "a second transfer still open never changes the received kit");
  ok(/checksum differs/.test(b.o) && !fs.readdirSync(path.join(B, "incoming")).some(x => /\.part$/.test(x)), "the transfer that doesn't match is refused and leaves nothing");
  // the received file changed while the update runs: only the checked copy is installed
  const u = start(["update", sum]); const flip = setInterval(() => { try { if (fs.readdirSync(path.join(B, "incoming")).some(x => { try { return fs.statSync(path.join(B, "incoming", x, "kit.tar.gz")).size === good.length; } catch { return false; } })) fs.writeFileSync(kitf, evil); } catch { } }, 5);
  await u.done; clearInterval(flip);
  ok(/GOOD/.test(u.o) && !/EVIL/.test(u.o), `the update installs what was checked (${u.o.trim().split("\n").pop()})`);
  fs.writeFileSync(kitf, evil); const u2 = start(["update", sum]); await u2.done; ok(/changed since it was received/.test(u2.o) && !/EVIL/.test(u2.o), "a received kit that changed is refused");
  // one update at a time; a lock left by an ended action is taken over
  fs.writeFileSync(kitf, good); fs.writeFileSync(path.join(B, "config", ".update.lock"), String(process.pid)); const u3 = start(["update", sum]); await u3.done;
  ok(/another update, go back or upgrade is running/.test(u3.o), "a second update at the same time is refused");
  fs.writeFileSync(path.join(B, "config", ".update.lock"), "999999"); const u4 = start(["update", sum]); await u4.done; ok(/GOOD/.test(u4.o), "a lock left by an ended action is taken over");
  // (review) a long download: the running action keeps its lock, also after an hour; one with no process in it doesn't
  const lk = path.join(B, "config", ".update.lock"), ago = h => { const d = new Date(Date.now() - h * 3600000); fs.utimesSync(lk, d, d); };
  if (os.uptime() > 2 * 3600) { fs.writeFileSync(lk, String(process.pid)); ago(1.5); const u5 = start(["update", sum]); await u5.done; ok(/another update, go back or upgrade is running/.test(u5.o) && fs.existsSync(lk), "an update running for over an hour keeps its lock"); }
  fs.writeFileSync(lk, String(process.pid)); ago(os.uptime() / 3600 + 1); const u6 = start(["update", sum]); await u6.done; ok(/GOOD/.test(u6.o), "a lock from before Windows last started is taken over");
  // (2.2.59, full review 24 Dec 2026: with these checks taken out, every test still passed) an update runs only when its signature is right
  const key2 = path.join(B, "w", "key2"); spawnSync(KG, ["-q", "-t", "ed25519", "-N", "", "-f", key2]);
  const put = (buf, k, ns = "askmymodel-kit") => { const h = crypto2.createHash("sha256").update(buf).digest("hex"), to = path.join(B, "incoming", `kit-${h}.tar.gz`); fs.writeFileSync(to, buf); fs.writeFileSync(`${to}.sig`, k ? spawnSync(KG, ["-Y", "sign", "-f", k, "-n", ns], { input: buf }).stdout : ""); return h; };
  const other = start(["update", put(evil, key2)]); await other.done; ok(/signature is not valid/.test(other.o) && !/EVIL/.test(other.o), `a kit signed with another key is refused (${other.o.trim().slice(-120)})`);
  const none = start(["update", put(evil, null)]); await none.done; ok(/has no signature/.test(none.o) && !/EVIL/.test(none.o), `a kit without a signature is refused (${none.o.trim().slice(-120)})`);
  const purpose = start(["update", put(evil, key, "something-else")]); await purpose.done; ok(/signature is not valid/.test(purpose.o) && !/EVIL/.test(purpose.o), "a signature made for something else is refused");
  fs.rmSync(B, { recursive: true, force: true });
}
// which release "Go back" goes to: the install script's own function on scratch folders
function olderTest() {
  const D = fs.mkdtempSync(path.join(os.tmpdir(), "am-rel-")); const at = (n, d) => { const p = path.join(D, n); fs.mkdirSync(p); const t = new Date(d); fs.utimesSync(p, t, t); return p; };
  at("9.0.0-a", "2026-12-01"); const cur = at("9.0.1-b", "2026-12-10"); at("9.0.2-failed", "2026-12-20");
  const text = fs.readFileSync(path.join(KIT, "install.ps1"), "utf8"), fn = (text.match(/function Get-Releases[^\n]*\n/) || [""])[0] + (text.match(/function Get-OlderRelease[\s\S]*?\n}\r?\n/) || [""])[0]; ok(/Get-OlderRelease/.test(fn), "install.ps1 has Get-OlderRelease");
  const ask = prev => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `${fn}\n(Get-OlderRelease $env:AMM_D $env:AMM_P).Name`], { encoding: "utf8", env: { ...process.env, AMM_D: D, AMM_P: prev } }).stdout.trim();
  ok(ask(cur) === "9.0.0-a", "go back goes to the release before the one in use, never a newer one"); ok(ask(path.join(D, "9.0.0-a")) === "9.0.2-failed", "with none before it, the newest other one");
  ok(/Remove-Item -LiteralPath \$rel -Recurse/.test(text) && /staying on/.test(text), "a release that didn't answer is removed; go back returns when the older one doesn't answer");
  ok(/if \(-not \$Update\) \{ New-Item [^\n]*Set-Acl2 \$Base @\(\) \}/.test(text) && text.indexOf("Set-Acl2 $Base @() }") < text.indexOf("made $EnvF"), "a new installation is administrators-only before anything secret is written");
  ok(/backup \| Out-Null\s+if \(\$LASTEXITCODE -ne 0\) \{ Stop-Here/.test(text), "no backup, no update");
  const eng = fs.readFileSync(path.join(KIT, "askmymodel-admin.js"), "utf8"); ok(/"\/reset", "\/T", "\/Q"/.test(eng) && /could not be replaced/.test(eng) && /\^Valid\\\|\.\*Ollama/.test(eng), "a new AI engine: Ollama's own signature, the folder's rights, and the way back");
  fs.rmSync(D, { recursive: true, force: true });
}
(async () => {
olderTest(); await raceTest();
fs.rmSync(T, { recursive: true, force: true });
// ------------------------------------------------------------------------ releases and "Go back" (2.2.59, full review 24 Dec 2026)
// the installer's own functions, taken out of install.ps1 as they are and run on throw-away folders
{
  const ps1 = fs.readFileSync(path.join(KIT, "install.ps1"), "utf8");
  const fn = name => { const a = ps1.indexOf(`function ${name}`); if (a < 0) return ""; let d = 0, i = ps1.indexOf("{", a); for (let k = i; k < ps1.length; k++) { if (ps1[k] === "{") d++; else if (ps1[k] === "}" && --d === 0) return ps1.slice(a, k + 1); } return ""; };
  const R = path.join(T, "rels"), run = body => {
    fs.rmSync(R, { recursive: true, force: true }); fs.mkdirSync(R, { recursive: true });
    const f = path.join(T, "rel.ps1"); fs.writeFileSync(f, `$ErrorActionPreference='Stop'\n${["Get-Releases", "Set-ReleaseOrder", "Get-OlderRelease"].map(fn).join("\n")}\n$R='${R}'\nfunction Add-Rel($n,$d){New-Item -ItemType Directory -Path (Join-Path $R $n) | Out-Null;(Get-Item -LiteralPath (Join-Path $R $n)).LastWriteTime=[datetime]$d}\n${body}`);
    const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f], { encoding: "utf8", input: "", timeout: 60000 }); return `${r.stdout}${r.stderr}`.trim();
  };
  const three = "Add-Rel '9.0.0-a' '2026-12-01'; Add-Rel '9.0.1-a' '2026-12-10'; Add-Rel '9.0.2-a' '2026-12-20'\n";
  let out = run(`${three}Add-Rel '.new' '2026-12-24'; "$((Get-OlderRelease $R (Join-Path $R '9.0.2-a')).Name) $(@(Get-Releases $R).Count)"`);
  ok(out === "9.0.1-a 3", `go back: a half copy is never a release: ${out}`);
  // 9.0.2 was left with "Go back", 9.0.1 runs, 9.0.3 is installed: "Go back" returns to 9.0.1, and 9.0.1 is not the one removed
  out = run(`${three}Add-Rel '9.0.3-a' '2026-12-24'; Set-ReleaseOrder (Join-Path $R '9.0.1-a') (Join-Path $R '9.0.3-a'); "$((Get-OlderRelease $R (Join-Path $R '9.0.3-a')).Name) $((Get-Releases $R | Select-Object -Skip 3).Name)"`);
  ok(out === "9.0.1-a 9.0.0-a", `go back after a go back and a new update: ${out}`);
  const at = t => ps1.indexOf(t);
  ok(at("'kit\\askmymodel-admin.js') backup") > 0 && at("'kit\\askmymodel-admin.js') backup") < at("Say 'folders'") && at("Say 'folders'") < at("WriteAllText($EnvF"), "update: the backup is made before anything is changed");
  ok(/elseif \(\$made\) \{ sc\.exe config \$name start= demand/.test(ps1), "running the installer again leaves a tunnel's automatic start as it is");
}
// ---- (2.2.68, full audit 31 Dec 2026) restore, run for real in throw-away folders; only the services are answered by this test
{
  const D = path.join(T, "restore"), TAR = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), E = { ...process.env }; delete E.ASKMYMODEL_ADMIN_DRYRUN;
  const mk = (name, more = []) => {
    const b = path.join(D, name); for (const d of ["releases/r1/scripts", "config/services", "secure", "models/A", "state", "logs/AskMyModel-QuickTunnel", "backups", "incoming", "kit"]) fs.mkdirSync(path.join(b, d), { recursive: true });
    fs.symlinkSync(path.join(b, "releases/r1"), path.join(b, "current"), "junction");
    fs.writeFileSync(path.join(b, "config/.env"), `ASKMYMODEL_PORT=39471\nASKMYMODEL_SERVICE_ACCESS_KEY=${name}-stand-in\nASKMYMODEL_SERVICE_MODELS_DIR=${b}\\models\n`);
    fs.writeFileSync(path.join(b, "config/services/AskMyModel-AI.json"), JSON.stringify({ exe: path.join(b, "node.exe") })); fs.writeFileSync(path.join(b, "node.exe"), "x");
    fs.writeFileSync(path.join(b, "models/A/definition.json"), name); fs.writeFileSync(path.join(b, "state/saved-questions.json"), name);
    let s = fs.readFileSync(ADMIN, "utf8"); const swap = (x, y) => { if (!s.includes(x)) throw new Error(`the kit changed: ${x}`); s = s.replace(x, y); };
    swap("const system = /S-1-5-18\\b/.test(who)", "const system = true");
    swap("async function svcStop(name) {", "async function svcStop(name) { return;");
    swap("async function svcStart(name) {", "async function svcStart(name) { globalThis.UP = fs.existsSync(JSON.parse(fs.readFileSync(path.join(CFG, 'services', name + '.json'), 'utf8')).exe) && !process.env.NEVER_UP; return;");
    swap("async function alive(tries = 30) {", "async function alive(tries = 30) { return !!globalThis.UP;");
    for (const [x, y] of more) swap(x, y);
    fs.writeFileSync(path.join(b, "kit/askmymodel-admin.js"), s); return b;
  };
  const tool = (b, env, ...a) => { const r = spawnSync(process.execPath, [path.join(b, "kit/askmymodel-admin.js"), ...a], { env: { ...E, ASKMYMODEL_BASE: b, ...env }, encoding: "utf8" }); return `${r.status} ${r.stdout}${r.stderr}`; };
  const newest = b => path.join(b, "backups", fs.readdirSync(path.join(b, "backups")).sort().pop());
  const whose = b => ["config/.env", "config/services/AskMyModel-AI.json", "models/A/definition.json", "state/saved-questions.json"].map(f => { try { return fs.readFileSync(path.join(b, f), "utf8"); } catch { return "GONE"; } }).join("|");
  const old = mk("old"); fs.writeFileSync(path.join(old, "config/.update.lock"), String(process.pid)); tool(old, {}, "backup"); const bk = path.join(D, "old.tar.gz"); fs.copyFileSync(newest(old), bk);
  ok(!/\.lock/.test(spawnSync(TAR, ["-tzf", bk], { encoding: "utf8" }).stdout) && !fs.readdirSync(path.join(old, "backups")).some(x => x.startsWith(".")), "a backup holds no locks and leaves nothing half made beside it");
  fs.rmSync(old, { recursive: true, force: true });
  let b = mk("other"), o = tool(b, {}, "restore", bk);
  ok(/^0 /.test(o) && /=old-stand-in/.test(whose(b)) && whose(b).includes(`MODELS_DIR=${b}\\models`) && whose(b).includes("other\\\\node.exe") && /old\|old$/.test(whose(b)), `restore from another folder: its settings, this server's folders and services: ${o} ${whose(b)}`);
  b = mk("full", [["{ recursive: true, force: true }); };", "{ recursive: true, force: true }), from.endsWith('new') && d === 'models' && (() => { throw new Error('ENOSPC: no space left on device'); })(); };"]]); let was = whose(b); o = tool(b, {}, "restore", bk);
  ok(/putting everything back/.test(o) && whose(b) === was, `a disk that fills up while a backup is put back loses nothing: ${o} ${whose(b)}`);
  b = mk("noroom", [["tar([\"-xzf\", before, \"-C\", old]).status !== 0", "true"]]); was = whose(b); o = tool(b, {}, "restore", bk);
  ok(/Nothing was changed/.test(o) && whose(b) === was, `no room to undo: refused before anything is touched: ${o}`);
  b = mk("link"); const away = path.join(D, "away"); fs.mkdirSync(away); fs.writeFileSync(path.join(away, "saved.txt"), "not ours"); fs.mkdirSync(path.join(b, "state/x")); fs.writeFileSync(path.join(b, "state/x/saved.txt"), "from the service");
  tool(b, {}, "backup"); const own = path.join(D, "own.tar.gz"); fs.copyFileSync(newest(b), own); fs.rmSync(path.join(b, "state/x"), { recursive: true }); fs.symlinkSync(away, path.join(b, "state/x"), "junction"); o = tool(b, {}, "restore", own);
  ok(/^0 /.test(o) && fs.readFileSync(path.join(away, "saved.txt"), "utf8") === "not ours" && fs.readFileSync(path.join(b, "state/x/saved.txt"), "utf8") === "from the service", `a link the service's account left in its folder is never written through: ${o}`);
  b = mk("many"); tool(b, {}, "backup"); const first = path.join(b, "backups", "ask-my-model-20261201-021500.tar.gz"); fs.renameSync(newest(b), first);
  for (let i = 1; i < 15; i++) { const f = path.join(b, "backups", `ask-my-model-202612${String(i).padStart(2, "0")}-021500.tar.gz`); if (i > 1) fs.copyFileSync(first, f); fs.utimesSync(f, new Date(Date.UTC(2026, 10, i)), new Date(Date.UTC(2026, 10, i))); }
  o = tool(b, { NEVER_UP: "1" }, "restore", first); ok(fs.existsSync(first), `the backup being restored is never the one that is cleared away: ${o}`);
  b = mk("busy"); fs.writeFileSync(path.join(b, "config/.update.lock"), String(process.pid)); was = whose(b); o = tool(b, {}, "restore", bk);
  ok(/another update/.test(o) && whose(b) === was, `restore waits for no update that runs: ${o}`);
  const log = path.join(D, "tunnel"); fs.mkdirSync(path.join(log, "logs", "AskMyModel-QuickTunnel"), { recursive: true });
  fs.writeFileSync(path.join(log, "logs/AskMyModel-QuickTunnel/service.1.log"), "=== AskMyModel-Host start\nhttps://old-one.trycloudflare.com\n=== AskMyModel-Host start\nhttps://now-one.trycloudflare.com\n"); fs.writeFileSync(path.join(log, "logs/AskMyModel-QuickTunnel/service.log"), "only later lines\n");
  const tl = spawnSync(process.execPath, ["-e", `const s=require("fs").readFileSync(${JSON.stringify(ADMIN)},"utf8").replace(/^#!.*/,"").replace(/if \\(require\\.main[\\s\\S]*$/,"console.log(pickTunnelUrl(currentRun(SVC.quick)))");new Function("require","module","process","__dirname","__filename",s)(require,{exports:{}},process,${JSON.stringify(KIT)},${JSON.stringify(ADMIN)})`], { env: { ...E, ASKMYMODEL_BASE: log }, encoding: "utf8" });
  ok(/now-one/.test(tl.stdout), `the temporary address is found when the log has just changed: ${tl.stdout}${tl.stderr}`.slice(0, 300));
  // the panel's accounts: Windows' own command says how long a description may be
  const max = Number(spawnSync("powershell.exe", ["-NoProfile", "-Command", "((Get-Command New-LocalUser).Parameters['Description'].Attributes | Where-Object { $_ -is [System.Management.Automation.ValidateLengthAttribute] }).MaxLength"], { encoding: "utf8" }).stdout) || 48;
  const text = fs.readFileSync(path.join(KIT, "panel-accounts.ps1"), "utf8").match(/-Description "([^"]*)"/)[1];
  for (const role of ["admin", "viewer"]) ok(text.replace("$role", role).length <= max, `the ${role} account's description fits Windows' ${max} letters: ${text.replace("$role", role).length}`);
  const un = fs.readFileSync(path.join(KIT, "uninstall.ps1"), "utf8"); ok(/Unregister-ScheduledTask -TaskName 'Ask My Model backup'/.test(un), "uninstalling takes the nightly backup task (it runs as SYSTEM) away");
}
console.log(`windows kit checks: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
