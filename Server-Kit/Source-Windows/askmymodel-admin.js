#!/usr/bin/env node
"use strict";
// Ask My Model - the server actions the Server Panel may run, on a WINDOWS server (Windows server kit, first made 18 Dec 2026).
// The same actions, words and answers as the Linux kit's askmymodel-admin, so the panel works the same on both.
//
//   (at the server, in an elevated PowerShell)   & "<base>\bin\node\node.exe" "<base>\kit\askmymodel-admin.js" <action> [words]
//                                                (or simply: <base>\kit\askmymodel-admin.cmd <action> [words])
//   (from the Server Panel)                     ssh askadmin@<server> <action> [words]
//       The panel's key runs only "AskMyModel-Host.exe ssh" (its command= in the server's key file); that passes the
//       request to the AskMyModel-Admin service (LocalSystem), which asks Windows which account is calling and runs
//       this tool with that account's role (--role admin|viewer, --key <the key that signed in>).
//
// Actions: status, models, set-model, remove-model, ai-settings, upgrade-ollama, receive-definition, restart, logs,
// admin-key, view-key, tunnel-address, use-tunnel-address, set-public-url, set-fixed-address, use-fixed-address,
// use-temporary-address, use-web-address, web-settings, receive-kit, receive-sig, update, rollback, backup,
// trust-kit-key, access-list, access-add, access-remove, access-rebuild, visual-mode, ai-engine, ai-provider, ai-key,
// ai-test (the cloud AI by API key; the key on standard input only), help. (What each does: the Linux kit's
// askmymodel-admin; Windows differences are noted where they are.)
//
// Every action is written to <base>\secure\admin-actions.log (who, what, when, how it ended).
// ASKMYMODEL_ADMIN_DRYRUN=1 prints what would be done instead (the kit's tests; ASKMYMODEL_BASE = a test folder).
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync, spawn } = require("child_process");

const DRY = !!process.env.ASKMYMODEL_ADMIN_DRYRUN;
const BASE = process.env.ASKMYMODEL_BASE || path.resolve(__dirname, "..");
const KIT = path.join(BASE, "kit");
const CFG = path.join(BASE, "config");
const SECURE = path.join(BASE, "secure");
const ENVF = path.join(CFG, ".env");
const PEOPLE = path.join(SECURE, "people");
const SIGNERS = DRY && process.env.ASKMYMODEL_SIGNERS ? process.env.ASKMYMODEL_SIGNERS : path.join(SECURE, "kit-signers");
const FROMF = path.join(SECURE, "panel-from");
const FIXEDF = path.join(SECURE, "fixed-address");
const TOKENF = path.join(SECURE, "tunnel-token");
const WEBF = path.join(SECURE, "web-address");
const ADMINLOG = path.join(SECURE, "admin-actions.log");
const KEYS_DIR = path.join(SECURE, "panel-keys");
const BUSYF = path.join(SECURE, "busy");
const PREVF = path.join(CFG, "previous-model");
const PARALLELF = path.join(CFG, "ollama-parallel");
// which visual the reports use: "stamped" (Ask My Model (Service), Prepare visual) or "address" (Ask My Model 1.25,
// Format > Connection > Server address); none set = stamped. Both keep working either way.
const VISUALF = path.join(CFG, "visual-mode");
const visualMode = () => ((read(VISUALF) || "").trim() === "address" ? "address" : "stamped");
const nextVisual = () => (visualMode() === "address" ? "type it in each report's Ask My Model visual: Format > Connection > Server address" : "prepare the visual (Prepare visual) and import it into the reports");
const LIB = DRY && process.env.ASKMYMODEL_MODEL_LIBRARY ? process.env.ASKMYMODEL_MODEL_LIBRARY : path.join(KIT, "model-library.json");
const SSH_DIR = DRY ? BASE : path.join(process.env.ProgramData || "C:\\ProgramData", "ssh");
const SSHD_CONFIG = path.join(SSH_DIR, "sshd_config");
const SSHD_EXE = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "sshd.exe");
const HOST_EXE = path.join(BASE, "bin", "AskMyModel-Host.exe");
const NODE_EXE = path.join(BASE, "bin", "node", "node.exe");
const OLLAMA_EXE = path.join(BASE, "bin", "ollama", "ollama.exe");
const TAR = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
const PS = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const SVC = { bridge: "AskMyModel-AI", ollama: "AskMyModel-Ollama", quick: "AskMyModel-QuickTunnel", named: "AskMyModel-NamedTunnel", admin: "AskMyModel-Admin" };
const OLLAMA = "http://127.0.0.1:11434";
// (the status says each service under the Linux kit's name, so the Server Panel reads both kinds of server the same way)
const PANEL_NAME = { [SVC.bridge]: "ask-my-model", [SVC.ollama]: "ollama", [SVC.quick]: "ask-my-model-quicktunnel", [SVC.named]: "ask-my-model-namedtunnel", [SVC.admin]: "askmymodel-admin", Cloudflared: "cloudflared" };
const PANEL_STATE = { running: "active", stopped: "inactive", start_pending: "activating", stop_pending: "deactivating", paused: "inactive", continue_pending: "activating", pause_pending: "deactivating" };

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(:[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$/;
const URL_RE = /^https:\/\/[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+(:[0-9]{2,5})?\/?$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const TOKEN_RE = /^[A-Za-z0-9+/=_-]+$/;
const KEY_RE = /^ssh-ed25519 [A-Za-z0-9+/=]{60,}( [A-Za-z0-9._@-]{0,64})?$/;
const NAME_RE = /^[a-z][a-z0-9._-]{1,31}$/;
const PANELKEY_RE = /^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384) [A-Za-z0-9+/=]{60,}$/;
const APPROVALKEY_RE = /^ssh-ed25519 [A-Za-z0-9+/=]{60,}$/;
const FROM_RE = /^([0-9]{1,3}\.){3}[0-9]{1,3}(\/[0-9]{1,2})?(,([0-9]{1,3}\.){3}[0-9]{1,3}(\/[0-9]{1,2})?)*$/;
const ACTIONS = ["status", "models", "remove-model", "ai-settings", "ai-engine", "ai-provider", "ai-key", "ai-test", "ai-profiles", "ai-profile-add",
  "ai-profile-edit", "ai-profile-delete", "ai-profile-use", "receive-definition", "tunnel-address", "use-tunnel-address", "set-public-url",
  "restart", "logs", "admin-key", "set-model", "upgrade-ollama", "receive-kit", "receive-sig", "update", "rollback", "backup", "trust-kit-key",
  "set-fixed-address", "use-fixed-address", "use-temporary-address", "use-web-address", "web-settings", "view-key", "access-list", "access-add",
  "access-remove", "access-rebuild", "visual-mode", "restore", "help"];
// what a VIEWER may run (people who only watch): enforced here, whatever the panel shows
const VIEWER_ACTIONS = ["status", "models", "logs", "tunnel-address", "view-key", "ai-profiles", "help"];
const NO_WORDS = ["status", "models", "ai-test", "ai-profiles", "ai-profile-add", "tunnel-address", "use-tunnel-address", "admin-key", "upgrade-ollama", "rollback", "backup", "trust-kit-key",
  "use-fixed-address", "use-temporary-address", "view-key", "access-list", "access-rebuild", "receive-definition"];
const LONG = ["update", "receive-kit", "use-fixed-address", "use-temporary-address", "use-web-address", "use-tunnel-address", "upgrade-ollama", "rollback",
  "set-model", "remove-model", "ai-settings", "ai-engine", "ai-provider", "ai-key", "ai-test", "ai-profile-add", "ai-profile-edit", "ai-profile-delete",
  "ai-profile-use", "restart", "backup", "restore"];

// ------------------------------------------------------------------------------------------------ who is asking
let ROLE = "console", KEYB64 = "-", ACCOUNT = "", WHO = "", ACTION = "?";
class Stop extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const out = s => process.stdout.write(`${s}\n`);
const printable = s => String(s).replace(/[^\x20-\x7e]/g, "").slice(0, 300);
function note(msg) {
  if (DRY) return;
  try { if (fs.statSync(ADMINLOG).size > 5242880) fs.renameSync(ADMINLOG, `${ADMINLOG}.1`); } catch { /* none yet */ }   // kept small: the one before stays
  try { fs.mkdirSync(SECURE, { recursive: true }); fs.appendFileSync(ADMINLOG, `${new Date().toISOString().replace(/\.\d+Z$/, "Z")} ${WHO || ACCOUNT || os.userInfo().username} ${ACTION} ${printable(msg)}\n`); } catch { /* never stops an action */ }
}
const die = msg => { throw new Stop(1, msg); };
const refuse = msg => { throw new Stop(2, msg); };

// ------------------------------------------------------------------------------------------------ small helpers
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = (f, max = 1 << 20) => { try { const st = fs.lstatSync(f); if (!st.isFile() || st.size > max) return null; return fs.readFileSync(f, "utf8"); } catch { return null; } };
const nonEmpty = f => { try { return fs.statSync(f).size > 0; } catch { return false; } };
function writeAtomic(file, text) { const tmp = `${file}.${process.pid}.new`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
function run(exe, args, opts = {}) {
  if (DRY) { out(`would run: ${path.basename(exe)} ${args.join(" ")}`); return { status: 0, stdout: "", stderr: "" }; }
  const r = spawnSync(exe, args, { encoding: "utf8", windowsHide: true, timeout: opts.timeout || 120000, input: opts.input, env: opts.env || process.env, maxBuffer: 64 << 20 });
  return { status: r.status === null ? 1 : r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
// PowerShell with FIXED script text only: values reach it as environment variables (RP_*), never as code
function powershell(script, env = {}, timeout = 120000) {
  return run(PS, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { env: { ...process.env, ...env }, timeout });
}
async function stdinBytes(max) {
  const chunks = []; let size = 0;
  for await (const c of process.stdin) { size += c.length; if (size > max) return { tooBig: true, buf: null, size }; chunks.push(c); }
  return { tooBig: false, buf: Buffer.concat(chunks), size };
}

// ------------------------------------------------------------------------------------------------ settings (.env)
// read as the bridge reads .env (src/config/env-file.js): "export KEY=...", spaces around "=", quotes, " # comment"
function envValue(key) {
  const text = read(ENVF); if (text == null) return null;
  let v = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=(.*)$`));
    if (!m) continue;
    let x = m[1].replace(/\s+#.*$/, "").trim();
    x = x.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    v = x;
  }
  return v;
}
function setEnv(key, value) {
  if (DRY) { out(`would set ${key} in ${ENVF}`); if (!process.env.ASKMYMODEL_ADMIN_DRYWRITE) return; }
  const text = read(ENVF); if (text == null) die(`${ENVF} not found`);
  // every line the bridge would read for this setting ("export K=", " K = "), not only "K=": the old
  // value never stays behind (a removed key really is removed)
  const kept = text.split(/\r?\n/).filter(l => l !== "" && !new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`).test(l));
  // (written in config\ beside it: the folder's access list (the bridge's account may read, nobody else) is kept)
  writeAtomic(ENVF, `${kept.join("\n")}\n${key}=${value}\n`);
}
// the cloud AI's settings: only allowed shapes are shown or written; the key is never shown, only set/none
const AI_PROVIDERS = ["groq", "gemini", "grok", "openai-compatible"];
const AI_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,99}$/;
const AI_KEY_RE = /^[A-Za-z0-9._~+\/=:-]{8,300}$/;
const AI_URL_RE = /^https:\/\/[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+(:[0-9]{2,5})?(\/[A-Za-z0-9._-]+)*\/?$/;
function aiValue(key, dflt) {
  const v = envValue(key) || dflt;
  if (key === "ASKMYMODEL_AI_ENGINE") return v === "api" ? "api" : "local";
  if (key === "ASKMYMODEL_AI_PROVIDER") return AI_PROVIDERS.includes(v) ? v : "groq";
  if (key === "ASKMYMODEL_AI_MODEL") return AI_MODEL_RE.test(v) ? v : "";
  if (key === "ASKMYMODEL_AI_BASE_URL") return AI_URL_RE.test(v) ? v : "";
  return "";
}
// what changed and who changed it: the key's ID (the first 8 characters of its SHA-256: says which key, and
// that it changed, without showing it), the switches, the provider; newest last, at most 20 lines
const AICHANGES = path.join(CFG, "ai-changes");
const keyId = k => (k ? sha(k).slice(0, 8) : "");
const AI_CHANGE_RE = /^[0-9T:Z-]{20}\t[A-Za-z0-9._@-]{1,40}\t(key set|key removed|switched|provider|profile added|profile changed|profile removed)\t[A-Za-z0-9._:/@ ()-]{0,120}$/;
function aiChange(what, detail) {
  const who = String(WHO || ACCOUNT || "console").replace(/[^A-Za-z0-9._@-]/g, "").slice(0, 40) || "console";
  const line = `${new Date().toISOString().replace(/\.\d+Z$/, "Z")}\t${who}\t${what}\t${String(detail).replace(/[^A-Za-z0-9._:/@ ()-]/g, "").slice(0, 120)}`;
  const old = (read(AICHANGES) || "").split(/\r?\n/).filter(Boolean).slice(-19);
  writeAtomic(AICHANGES, `${[...old, line].join("\n")}\n`);
}
// the test call with the bridge's own settings (current\.env) -> { rc, text }; never the key
// which provider and host a key belongs to: "<provider>|<host or default>". A key is never sent to
// another one: changing the provider or the host removes the saved key (the bridge also refuses a mismatch).
function aiTarget(p, addr) {
  let h = "";
  if (addr) { h = String(addr).replace(/^https:\/\//, "").split("/")[0].replace(/:443$/, "").toLowerCase(); }
  // the provider's own documented host is its default (typing Groq's own address keeps the saved key)
  if ({ groq: "api.groq.com", gemini: "generativelanguage.googleapis.com", grok: "api.grok.com" }[p] === h) h = "";
  return `${p}|${h || "default"}`;
}
// one change to the AI settings at a time on this server: a lock file (taken over,
// when an action that held it was killed)
let aiLocked = false;
// a lock whose action has ended (its process is gone: killed, or the server restarted) is taken over at once
const lockGone = f => { const pid = Number(read(f)); if (!pid) return false; try { process.kill(pid, 0); return false; } catch (e) { return e.code === "ESRCH"; } };
// may this lock be taken over? Its action has ended; or it was made before Windows last started; or it names no
// process and is old. A running action keeps its lock however long a download takes (6 hours at most: a process number
// can be given again to another program)
function lockFree(f, oldMs) {
  if (lockGone(f)) return true;
  let made; try { made = fs.statSync(f).mtimeMs; } catch { return true; }
  const age = Date.now() - made;
  if (made < Date.now() - os.uptime() * 1000 - 60000) return true;
  return age > (Number(read(f)) ? 6 * 3600000 : oldMs);
}
// (only this action's own lock is removed at its end, never one another action has taken over)
const lockEnd = f => process.on("exit", () => { try { if (Number(read(f)) === process.pid) fs.unlinkSync(f); } catch { } });
// one update, go back or engine upgrade at a time: two together left half of each
function opLock() {
  if (DRY) return;
  const f = path.join(CFG, ".update.lock");
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(f, String(process.pid), { flag: "wx" }); lockEnd(f); return; }
    catch (e) { if (e.code !== "EEXIST") die("cannot lock the update"); if (lockFree(f, 3600000)) { try { fs.unlinkSync(f); } catch { } } }
  }
  die("another update, go back or upgrade is running on this server: wait until it has finished");
}
async function aiLock() {
  if (aiLocked) return;
  const f = path.join(CFG, ".env.lock");
  for (let i = 0; i < 120; i++) {
    try { fs.writeFileSync(f, String(process.pid), { flag: "wx" }); aiLocked = true; lockEnd(f); return; }
    catch { try { if (lockFree(f, 600000)) { fs.unlinkSync(f); continue; } } catch { } }
    await sleep(1000);
  }
  die("another change to this server's settings is running: try again in a minute");
}
// aiTest(candidate): settings to try INSTEAD of the saved ones, for this test only, in the test's
// environment (never an argument, never written): nothing is saved until the test has worked
function aiTest(candidate = {}) {
  // (tests only, in a dry run: ASKMYMODEL_AI_TEST_RC=3 makes the test call fail, so the refusal paths are checked too)
  if (DRY) { out("would run: ai-test.js"); return (process.env.ASKMYMODEL_AI_TEST_RC || "0") === "0" ? { rc: 0, text: "{\"ok\":true,\"dry\":true}" } : { rc: 3, text: "{\"ok\":false,\"why\":\"api_unauthorized\",\"dry\":true}" }; }
  const script = path.join(BASE, "current", "scripts", "ai-test.js");
  if (!fs.existsSync(script)) return { rc: 3, text: "{\"ok\":false,\"why\":\"this server release has no cloud AI: install the server update first\"}" };
  const r = spawnSync(NODE_EXE, [script], { encoding: "utf8", windowsHide: true, timeout: 30000, env: { ...process.env, ...candidate } });
  return { rc: r.status === null ? 3 : r.status, text: String(r.stdout || "").replace(/[^\x20-\x7e]/g, "").slice(0, 2000) };
}
// saved cloud AIs: one line each, in secure\ (administrators and SYSTEM only, like the tunnel token): id, name
// (base64), AI, model, address ("-" for the AI's own), key, when, who. The AI service sees only the key of the one in use
// (.env); which one that is: ASKMYMODEL_AI_PROFILE in .env (with ASKMYMODEL_AI_ENGINE=api).
const PROFF = path.join(SECURE, "ai-profiles");
const PROF_RE = /^p[0-9a-f]{6}\t[A-Za-z0-9+\/=]{4,80}\t(groq|gemini|grok|openai-compatible)\t[A-Za-z0-9][A-Za-z0-9._:\/-]{0,99}\t(-|https:\/\/[^\t ]{4,200})\t[A-Za-z0-9._~+\/=:-]{8,300}\t[0-9T:Z-]{20}\t[A-Za-z0-9._@-]{1,40}$/;
const PNAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,39}$/;
const b64 = s => Buffer.from(s, "utf8").toString("base64"), unb64 = s => Buffer.from(s, "base64").toString("utf8");
function profLines() {
  try { if (fs.lstatSync(PROFF).isSymbolicLink()) return []; } catch { return []; }
  return (read(PROFF) || "").split(/\r?\n/).filter(l => PROF_RE.test(l));
}
const profParse = l => { const [id, n, p, m, a, k, c, w] = l.split("\t"); return { id, name: unb64(n), p, m, a: a === "-" ? "" : a, k, c, w }; };
const profLine = o => [o.id, b64(o.name), o.p, o.m, o.a || "-", o.k, o.c, o.w].join("\t");
function profWrite(lines) { if (!fs.existsSync(SECURE)) fs.mkdirSync(SECURE, { recursive: true }); writeAtomic(PROFF, lines.length ? `${lines.join("\n")}\n` : ""); }
const newProfId = () => `p${crypto.randomBytes(3).toString("hex")}`;
const whoSafe = () => String(WHO || ACCOUNT || "console").replace(/[^A-Za-z0-9._@-]/g, "").slice(0, 40) || "console";
const nowZ = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
// the one in use: only while the cloud AI plans AND the AI service's settings are exactly that entry's (a change made
// another way, e.g. ai-key on the console, shows no entry in use rather than a wrong one)
function inUseProfile() {
  if (aiValue("ASKMYMODEL_AI_ENGINE", "local") !== "api") return "";
  const id = envValue("ASKMYMODEL_AI_PROFILE") || ""; if (!/^p[0-9a-f]{6}$/.test(id)) return "";
  const l = profLines().find(x => x.split("\t")[0] === id); if (!l) return "";
  const o = profParse(l);
  return o.p === aiValue("ASKMYMODEL_AI_PROVIDER", "groq") && o.m === aiValue("ASKMYMODEL_AI_MODEL", "") && o.a === aiValue("ASKMYMODEL_AI_BASE_URL", "")
    && o.k === (envValue("ASKMYMODEL_AI_API_KEY") || "") ? id : "";
}
// a key saved before 2.2.48 (only in .env): kept as the first saved cloud AI, "Saved before" (in use if it is)
function profMigrate() {
  if (fs.existsSync(PROFF)) return;
  const k = envValue("ASKMYMODEL_AI_API_KEY") || "", m = aiValue("ASKMYMODEL_AI_MODEL", "");
  if (!AI_KEY_RE.test(k) || !m) return;
  const id = newProfId();
  profWrite([profLine({ id, name: "Saved before", p: aiValue("ASKMYMODEL_AI_PROVIDER", "groq"), m, a: aiValue("ASKMYMODEL_AI_BASE_URL", ""), k, c: nowZ(), w: whoSafe() })]);
  if (aiValue("ASKMYMODEL_AI_ENGINE", "local") === "api") setEnv("ASKMYMODEL_AI_PROFILE", id);
}
// one saved cloud AI from standard input: name, AI, model, address (or empty), key (or empty); 30 s at most
async function profRead() {
  const got = await Promise.race([stdinBytes(2000), new Promise(r => setTimeout(() => r({ timedOut: true }), DRY ? 3000 : 30000).unref())]);
  if (got.timedOut) { try { process.stdin.destroy(); } catch { } die("the details did not arrive within 30 seconds: nothing was changed"); }
  if (got.tooBig) die("too much was sent: nothing was changed");
  const v = String(got.buf || "").split("\n").map(x => x.replace(/\r$/, ""));
  const o = { name: v[0] || "", p: v[1] || "", m: v[2] || "", a: v[3] || "", k: v[4] || "" };
  if (!PNAME_RE.test(o.name)) die("the name: letters, digits, spaces and . _ ( ) - only, at most 40");
  if (!AI_PROVIDERS.includes(o.p)) die("not an AI: groq, gemini, grok or openai-compatible");
  if (!AI_MODEL_RE.test(o.m)) die("not a model name: letters, digits and . _ : / - only, at most 100");
  if (o.a && !AI_URL_RE.test(o.a)) die("the address must be https://host[/path] (no user name, query or spaces)");
  if (o.p === "openai-compatible" && !o.a) die("openai-compatible needs the provider's https address");
  if (o.k && !AI_KEY_RE.test(o.k)) die("that is not an API key (one line of 8 to 300 letters, digits or . _ ~ + / = : -)");
  return o;
}
const nameTaken = (name, except) => profLines().map(profParse).some(o => o.id !== except && o.name === name);
// use a saved entry: tried with its own settings first, then written to .env and the AI service restarted
async function profApply(o) {
  const tgt = aiTarget(o.p, o.a);
  const r = aiTest({ ASKMYMODEL_AI_PROVIDER: o.p, ASKMYMODEL_AI_MODEL: o.m, ASKMYMODEL_AI_BASE_URL: o.a, ASKMYMODEL_AI_API_KEY: o.k, ASKMYMODEL_AI_KEY_FOR: tgt });
  if (r.rc !== 0) die(`it did not work, so nothing changed: ${r.text.slice(0, 300)}`);
  setEnv("ASKMYMODEL_AI_PROVIDER", o.p); setEnv("ASKMYMODEL_AI_MODEL", o.m); setEnv("ASKMYMODEL_AI_BASE_URL", o.a);
  setEnv("ASKMYMODEL_AI_API_KEY", o.k); setEnv("ASKMYMODEL_AI_KEY_FOR", tgt); setEnv("ASKMYMODEL_AI_PROFILE", o.id); setEnv("ASKMYMODEL_AI_ENGINE", "api");
  aiChange("switched", `cloud (${o.p} ${o.m})`);
  await svcRestart(SVC.bridge);
  if (!DRY && !(await aliveLong())) { setEnv("ASKMYMODEL_AI_ENGINE", "local"); aiChange("switched", `local (no answer on ${o.p})`); await svcRestart(SVC.bridge); await aliveLong(); die("the AI service did not answer on it: back to the local AI"); }
}
async function profToLocal() {   // the one in use was deleted: the local AI plans again, no key left in .env
  setEnv("ASKMYMODEL_AI_ENGINE", "local"); setEnv("ASKMYMODEL_AI_API_KEY", ""); setEnv("ASKMYMODEL_AI_KEY_FOR", ""); setEnv("ASKMYMODEL_AI_PROFILE", "");
  aiChange("switched", "local (the cloud AI in use was deleted)"); await svcRestart(SVC.bridge); if (!DRY) await aliveLong();
}
const PROF_ID_RE = /^p[0-9a-f]{6}$/;

const port = () => { const p = envValue("ASKMYMODEL_PORT"); return /^\d{2,5}$/.test(p || "") ? Number(p) : 3220; };
const chatModel = () => envValue("ASKMYMODEL_OLLAMA_MODEL") || "qwen2.5:3b-instruct";
function embedModel() { const e = envValue("ASKMYMODEL_EMBED_MODEL"); if (e == null) return "nomic-embed-text"; return /^(off|none)$/.test(e) ? "" : e; }
function namedInSettings() {
  const text = read(ENVF) || "";
  return text.split(/\r?\n/).map(l => l.match(/^\s*(?:export\s+)?ASKMYMODEL_[A-Z_]*MODEL\s*=(.*)$/)).filter(Boolean)
    .map(m => m[1].replace(/\s+#.*$/, "").replace(/["']/g, "").trim()).filter(Boolean);
}

// ------------------------------------------------------------------------------------------------ services
function svcState(name) {
  if (DRY) { try { return JSON.parse(read(path.join(BASE, "test-services.json")) || "{}")[name] || "not-found"; } catch { return "not-found"; } }
  const r = spawnSync("sc.exe", ["query", name], { encoding: "utf8", windowsHide: true });
  const m = String(r.stdout || "").match(/STATE\s*:\s*\d+\s+(\w+)/);
  return m ? m[1].toLowerCase() : "not-found";
}
function svcStartType(name) {
  if (DRY) return svcState(name) === "not-found" ? "" : "auto";
  const r = spawnSync("sc.exe", ["qc", name], { encoding: "utf8", windowsHide: true });
  const m = String(r.stdout || "").match(/START_TYPE\s*:\s*\d+\s+(\w+)/);
  return !m ? "" : /AUTO/.test(m[1]) ? "auto" : /DISABLED/.test(m[1]) ? "disabled" : "manual";
}
const active = name => svcState(name) === "running";
async function svcWait(name, want, seconds) { for (let i = 0; i < seconds; i++) { if (svcState(name) === want) return true; await sleep(1000); } return false; }
async function svcStop(name) {
  if (DRY) { out(`would stop ${name}`); return; }
  if (svcState(name) === "stopped" || svcState(name) === "not-found") return;
  run("sc.exe", ["stop", name]); await svcWait(name, "stopped", 40);
}
async function svcStart(name) {
  if (DRY) { out(`would start ${name}`); return; }
  run("sc.exe", ["start", name]); await svcWait(name, "running", 40);
}
async function svcRestart(name) { await svcStop(name); await svcStart(name); }
function svcStartMode(name, mode) { run("sc.exe", ["config", name, "start=", mode === "auto" ? "auto" : mode === "manual" ? "demand" : "disabled"]); }
async function svcEnableNow(name) { svcStartMode(name, "auto"); await svcRestart(name); }
async function svcDisableNow(name) { if (svcState(name) === "not-found") return; await svcStop(name); svcStartMode(name, "manual"); }

// ------------------------------------------------------------------------------------------------ http checks
async function get(url, ms = 5000) {
  if (DRY) return null;
  try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); if (!r.ok) return null; return await r.text(); } catch { return null; }
}
async function alive(tries = 30) { for (let i = 0; i < tries; i++) { if (await get(`http://127.0.0.1:${port()}/ping`, 3000) != null) return true; await sleep(1000); } return false; }
const aliveLong = () => alive(90);
async function ollamaUp(tries = 60) { for (let i = 0; i < tries; i++) { if (await get(`${OLLAMA}/api/tags`, 3000) != null) return true; await sleep(1000); } return false; }
async function modelAnswers(m) {
  if (DRY) return true;
  try {
    const r = await fetch(`${OLLAMA}/api/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(180000),
      body: JSON.stringify({ model: m, prompt: "hi", stream: false, options: { num_predict: 1 } }) });
    return r.ok;
  } catch { return false; }
}

// ------------------------------------------------------------------------------------------------ logs and tunnels
const logFile = svc => path.join(BASE, "logs", svc, "service.log");
function lastLines(svc, n) {
  const files = [logFile(svc), path.join(BASE, "logs", svc, "service.1.log")];
  let lines = [];
  for (const f of files) {
    const t = read(f, 64 << 20); if (t == null) continue;
    lines = t.split(/\r?\n/).filter(Boolean).concat(lines);
    if (lines.length >= n) break;
  }
  return lines.slice(-n);
}
// the lines of a service's CURRENT run (AskMyModel-Host writes a marker at every start)
function currentRun(svc) {
  const t = DRY && process.env.ASKMYMODEL_ADMIN_TUNNEL_LOG ? read(process.env.ASKMYMODEL_ADMIN_TUNNEL_LOG) : read(logFile(svc), 64 << 20);
  if (t == null) return "";
  const i = t.lastIndexOf("=== AskMyModel-Host");
  if (i >= 0) return t.slice(i);
  const before = read(logFile(svc).replace(/\.log$/, ".1.log"), 64 << 20) || "";   // this run began in the log before: the file was full and changed
  return before.slice(Math.max(0, before.lastIndexOf("=== AskMyModel-Host"))) + t;
}
const pickTunnelUrl = text => { const all = (text.match(/https:\/\/[a-z0-9-]*\.trycloudflare\.com/g) || []).filter(u => u !== "https://api.trycloudflare.com"); return all.length ? all[all.length - 1] : ""; };
function tunnelUrl() {
  if (DRY && process.env.ASKMYMODEL_ADMIN_TUNNEL_LOG) return pickTunnelUrl(currentRun(SVC.quick));
  if (!active(SVC.quick)) return "";
  return pickTunnelUrl(currentRun(SVC.quick));
}
async function namedConnected() { for (let i = 0; i < 40; i++) { if (/Registered tunnel connection/.test(currentRun(SVC.named))) return true; await sleep(1000); } return false; }
function tunnelMode() { if (active(SVC.named)) return "fixed"; if (active(SVC.quick)) return "temporary"; if (nonEmpty(WEBF)) return "web"; return "none"; }
const webServer = () => (svcState("W3SVC") === "running" ? "iis" : "none");
const legacyTunnel = () => { const s = svcState("Cloudflared"); return s === "running" ? "running" : s === "not-found" ? "none" : "installed"; };
function notCloudflareApi(u) { if (/^https:\/\/api\.trycloudflare\.com/.test(u)) die(`that is Cloudflare's own service address, not a tunnel: ${u}`); }
function hideTokens(text) {
  const toks = [read(TOKENF), read(`${TOKENF}.pending`)].map(t => ((t || "").match(/^TUNNEL_TOKEN=(.*)$/m) || [])[1]).filter(t => t && t.length >= 20);
  let s = text; for (const t of toks) s = s.split(t).join("[tunnel token hidden]");
  return s;
}
// the address reaches THIS bridge (a one-time secret only this server's bridge can read; it answers its SHA-256)
async function reachesBridge(url, local = false, tries = 12) {
  if (DRY) return true;
  const f = path.join(CFG, "tunnel-check");
  const r = crypto.randomBytes(32).toString("hex"); const want = sha(r);
  try { fs.writeFileSync(f, `${r}\n`); } catch { return false; }
  try {
    for (let i = 0; i < tries; i++) {
      const body = local ? await localGet(url) : await get(`${url.replace(/\/$/, "")}/ping?check=1`, 8000);
      const m = String(body || "").slice(0, 2000).match(/"check":"([0-9a-f]{64})"/);
      if (m && m[1] === want) return true;
      await sleep(4000);
    }
    return false;
  } finally { try { fs.unlinkSync(f); } catch { } }
}
// "local": the web server ON THIS SERVER is asked for the address (its certificate checked for the name, as a browser
// would), without going out to the internet
function localGet(url) {
  return new Promise(resolve => {
    const u = new URL(url);
    const req = require("https").request({ host: "127.0.0.1", port: u.port || 443, servername: u.hostname, path: "/ping?check=1", headers: { Host: u.host }, timeout: 8000 }, res => {
      let b = ""; res.setEncoding("utf8"); res.on("data", c => { if (b.length < 4000) b += c; }); res.on("end", () => resolve(b));
    });
    req.on("error", () => resolve(null)); req.on("timeout", () => { req.destroy(); resolve(null); }); req.end();
  });
}

// ------------------------------------------------------------------------------------------------ SSH signatures
// ssh-keygen -Y sign signatures (SSHSIG), checked here without ssh-keygen (Windows Server 2019's OpenSSH 7.7 has no -Y)
function sshString(buf, at) { const n = buf.readUInt32BE(at); return [buf.subarray(at + 4, at + 4 + n), at + 4 + n]; }
const keyBlob = line => Buffer.from(String(line).trim().split(/\s+/)[1] || "", "base64");
function fingerprint(line) { const b = keyBlob(line); return b.length ? `SHA256:${crypto.createHash("sha256").update(b).digest("base64").replace(/=+$/, "")}` : ""; }
function ed25519Public(blob) {
  const [type, at] = sshString(blob, 0); const [pk] = sshString(blob, at);
  if (type.toString() !== "ssh-ed25519" || pk.length !== 32) return null;
  return crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pk]), format: "der", type: "spki" });
}
function verifySshSig(armored, message, allowed, namespace) {
  try {
    const m = String(armored).match(/-----BEGIN SSH SIGNATURE-----([\s\S]*?)-----END SSH SIGNATURE-----/);
    if (!m) return false;
    const b = Buffer.from(m[1].replace(/\s+/g, ""), "base64");
    if (b.subarray(0, 6).toString() !== "SSHSIG" || b.readUInt32BE(6) !== 1) return false;
    let at = 10, pub, ns, reserved, hashAlg, sig;
    [pub, at] = sshString(b, at); [ns, at] = sshString(b, at); [reserved, at] = sshString(b, at); [hashAlg, at] = sshString(b, at); [sig, at] = sshString(b, at);
    if (ns.toString() !== namespace) return false;
    const alg = hashAlg.toString(); if (alg !== "sha512" && alg !== "sha256") return false;
    if (!allowed.some(k => keyBlob(k).equals(pub))) return false;
    const key = ed25519Public(pub); if (!key) return false;
    const [sigType, s2] = sshString(sig, 0); const [raw] = sshString(sig, s2);
    if (sigType.toString() !== "ssh-ed25519") return false;
    const h = crypto.createHash(alg).update(message).digest();
    const str = x => { const l = Buffer.alloc(4); l.writeUInt32BE(x.length); return Buffer.concat([l, x]); };
    const signed = Buffer.concat([Buffer.from("SSHSIG"), str(Buffer.from(namespace)), str(reserved), str(Buffer.from(alg)), str(h)]);
    return crypto.verify(null, signed, key, raw);
  } catch { return false; }
}
// the approval keys this server trusts ("askmymodel-kit namespaces=\"askmymodel-kit\" ssh-ed25519 AAAA...")
const trustedKeys = () => (read(SIGNERS) || "").split(/\r?\n/).map(l => (l.match(/(ssh-ed25519 [A-Za-z0-9+/=]+)/) || [])[1]).filter(Boolean);
const signedByAdmin = (message, input) => trustedKeys().length > 0 && verifySshSig(input, Buffer.from(`${message}\n`), trustedKeys(), "askmymodel-kit");
function kitKeyFp() { const k = trustedKeys(); if (!k.length) return ""; return fingerprint(k[0]) + (k.length > 1 ? ` (and ${k.length - 1} more)` : ""); }
function hostFps() {
  if (DRY) return [process.env.ASKMYMODEL_HOSTKEY_FP || "SHA256:test-host"];
  return ["ssh_host_ed25519_key.pub", "ssh_host_ecdsa_key.pub"].map(f => read(path.join(SSH_DIR, f))).filter(Boolean).map(fingerprint).filter(Boolean);
}
function freshTime(t) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(t || "")) return false;
  const s = Date.parse(t); return Number.isFinite(s) && Math.abs(Date.now() - s) <= 900000;
}
const signedForThisServer = (msg, at, input) => freshTime(at) && hostFps().some(fp => signedByAdmin(`${msg}\n${fp}\n${at}`, input));
function approvedAddress(u, token, input) {
  return trustedKeys().length > 0 && verifySshSig(input, Buffer.from(`askmymodel-fixed-address\n${u}\n${sha(token)}\n`), trustedKeys(), "askmymodel-kit");
}

// ------------------------------------------------------------------------------------------------ people
const peopleRows = () => (read(PEOPLE) || "").split(/\r?\n/).filter(Boolean).map(l => l.split("\t"));
const writePeople = rows => writeAtomic(PEOPLE, rows.map(r => r.join("\t")).join("\n") + (rows.length ? "\n" : ""));
function personByKey(b64) { const hit = peopleRows().find(r => (r[2] || "").split(" ")[1] === b64); return hit ? { name: hit[0], role: hit[1] } : null; }
let lockFd = null;
async function lockPeople() {
  if (DRY) return;
  const f = `${PEOPLE}.lock`;
  for (let i = 0; i < 30; i++) {
    try { lockFd = fs.openSync(f, "wx"); fs.writeSync(lockFd, String(process.pid)); return; }
    catch {
      // a lock left by an action that ended (its process is gone) is taken over
      const pid = Number(read(f)); let gone = !pid;
      if (pid) { try { process.kill(pid, 0); } catch { gone = true; } }
      if (gone) { try { fs.unlinkSync(f); } catch { } continue; }
      await sleep(1000);
    }
  }
  die("another change of people is running: try again in a moment");
}
function unlockPeople() { if (lockFd != null) { try { fs.closeSync(lockFd); fs.unlinkSync(`${PEOPLE}.lock`); } catch { } lockFd = null; } }
// the panel's account files, the SSH server's limits and the trusted approval keys, written from the people list
function keyLine(row, acct, p, from) {
  const cmd = `${HOST_EXE} ssh --account ${acct} --key ${row[2].split(" ")[1]}`;
  return `${from ? `from="${from}",` : ""}restrict,port-forwarding,permitopen="127.0.0.1:${p}",command="${cmd}" ${row[2]} ${row[0]}`;
}
const BLOCK_BEGIN = "# BEGIN Ask My Model Control Panel (askmymodel-admin access-rebuild)";
const BLOCK_END = "# END Ask My Model Control Panel";
function sshdBlock(p, full) {
  const keys = path.join(KEYS_DIR, "%u").replace(/\\/g, "/");
  const opts = ["AuthorizedKeysFile " + keys, "AuthenticationMethods publickey", "PasswordAuthentication no", "PermitTTY no", "AllowTcpForwarding local", `PermitOpen 127.0.0.1:${p}`];
  if (full) opts.push("AllowAgentForwarding no", "GatewayPorts no", "PermitTunnel no", "X11Forwarding no", "AllowStreamLocalForwarding no");
  return [BLOCK_BEGIN, "Match User askadmin,askview", ...opts.map(o => `    ${o}`), BLOCK_END].join("\n");
}
function withBlock(config, block) {
  const lines = config.replace(/\r\n/g, "\n").split("\n");
  const keep = []; let inside = false;
  for (const l of lines) { if (l === BLOCK_BEGIN) { inside = true; continue; } if (inside && l === BLOCK_END) { inside = false; continue; } if (!inside) keep.push(l); }
  while (keep.length && keep[keep.length - 1] === "") keep.pop();
  return `${keep.join("\n")}\n\n${block}\n`;
}
async function rebuildAccess() {
  const p = port(); let from = (read(FROMF) || "").split(/\r?\n/)[0].trim(); if (from === "any") from = "";
  if (from && !FROM_RE.test(from)) die(`the panel's allowed addresses are not valid: ${from}`);
  const rows = peopleRows();
  if (!rows.length) die("nobody in the people list yet (panel-access.ps1 -Key first)");
  if (!rows.some(r => r[1] === "admin")) die("the people list has no admin: nothing changed");
  // the accounts (no known password, no desktop or Remote Desktop sign-in; SSH key only, through the lines below)
  if (!DRY) {
    const r = run(PS, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(KIT, "panel-accounts.ps1")], { timeout: 120000 });
    if (r.status !== 0) die(`the panel's accounts could not be set up: ${printable((r.stderr || r.stdout).trim().split(/\r?\n/).pop() || "")}`);
  }
  // the SSH server's limits for both accounts (checked with sshd -t first; a failed check leaves everything as it was)
  const config = DRY ? (read(SSHD_CONFIG) || "# test sshd_config\n") : read(SSHD_CONFIG);
  if (config == null) die(`the SSH server's settings (${SSHD_CONFIG}) were not found: is OpenSSH Server installed?`);
  let next = null;
  for (const full of [true, false]) {
    const candidate = withBlock(config, sshdBlock(p, full));
    if (DRY) { next = candidate; break; }
    const tmp = path.join(SECURE, `sshd_config.check.${process.pid}`);
    fs.writeFileSync(tmp, candidate);
    const t = run(SSHD_EXE, ["-t", "-f", tmp]); try { fs.unlinkSync(tmp); } catch { }
    if (t.status === 0) { next = candidate; break; }
  }
  if (!next) die("the SSH server's check failed: its settings were left as they were");
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  let changed = false;
  if (next !== config) {
    if (!DRY) fs.copyFileSync(SSHD_CONFIG, `${SSHD_CONFIG}.askmymodel-prev`);
    writeAtomic(SSHD_CONFIG, next); changed = true;
  }
  // the keys that may sign in, per account; each runs only AskMyModel-Host.exe ssh (no shell), the bridge's port only
  let admins = 0;
  for (const [acct, role] of [["askadmin", "admin"], ["askview", "viewer"]]) {
    const lines = rows.filter(r => r[1] === role && PANELKEY_RE.test(r[2] || "")).map(r => keyLine(r, acct, p, from));
    if (role === "admin") admins = lines.length;
    writeAtomic(path.join(KEYS_DIR, acct), lines.join("\n") + (lines.length ? "\n" : ""));
  }
  if (admins < 1) die(`no admin key was written: check ${PEOPLE}`);
  // the approval keys: exactly the admins' (a removed admin's key is no longer trusted)
  const signers = rows.filter(r => r[1] === "admin" && r[3] && r[3] !== "-").map(r => `askmymodel-kit namespaces="askmymodel-kit" ${r[3]}`);
  if (signers.length) writeAtomic(SIGNERS, signers.join("\n") + "\n"); else { try { fs.unlinkSync(SIGNERS); } catch { } }
  if (changed && !DRY) { await svcRestart("sshd"); }
}
let MIGRATED = false;
function migratePeople() {
  if (nonEmpty(PEOPLE)) return;
  const f = path.join(KEYS_DIR, "askadmin"); const t = read(f); if (!t) return;
  const k = (t.match(/(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384) [A-Za-z0-9+/=]{60,}/) || [])[0]; if (!k) return;
  const a = trustedKeys()[0] || "-";
  writePeople([["admin", "admin", k, a, new Date().toISOString().replace(/\.\d+Z$/, "Z"), "migrated"]]);
  MIGRATED = true; out("people: the panel key in use became the admin \"admin\"");
}
function busyOn() { if (!DRY) { try { fs.writeFileSync(BUSYF, String(process.pid)); } catch { } } }

// ------------------------------------------------------------------------------------------------ the model library
const libOk = () => { try { const st = fs.lstatSync(LIB); return st.isFile() && !st.isSymbolicLink() && st.size <= 65536; } catch { return false; } };
const nn = s => { s = String(s || "").trim(); return s && !s.includes(":") ? `${s}:latest` : s; };
async function modelLib(mode, name) {
  let tags = null;
  if (DRY) tags = read(path.join(CFG, "test-tags.json")); else tags = await get(`${OLLAMA}/api/tags`, 5000);
  const up = tags != null;
  let lib = { models: [] }; const lok = libOk();
  if (lok) { try { const j = JSON.parse(fs.readFileSync(LIB, "utf8")); if (j && Array.isArray(j.models)) lib = j; } catch { } }
  const models = (lib.models || []).filter(m => m && MODEL_RE.test(String(m.name || "")));
  let inst = []; try { const j = JSON.parse(tags || "{}"); if (j && Array.isArray(j.models)) inst = j.models.filter(t => t && MODEL_RE.test(String(t.name || ""))); } catch { }
  const chat = nn(chatModel()), embed = nn(embedModel()), prev = nn((read(PREVF) || "").trim());
  const entry = m => models.find(x => nn(x.name) === nn(m)); const have = m => inst.find(t => nn(t.name) === nn(m));
  const clean = s => String(s == null ? "" : s).replace(/[\t\r\n\x00-\x1f]+/g, " ").slice(0, 200);
  const num = v => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : 0);
  const hex = v => String(v || "").replace(/[^0-9a-f]/gi, "").slice(0, 12);
  const role = e => (e && /^(chat|embed)$/.test(e.role) ? e.role : "-");
  const approval = t => { const e = entry(t.name); return !e ? "not-approved" : e.digest === t.digest ? "approved" : "other-version"; };
  const use = t => nn(t.name) === chat ? "in-use" : embed && nn(t.name) === embed ? "search" : prev && nn(t.name) === prev ? "previous" : "-";
  const engine = () => { const v = String((lib.engine && lib.engine.ollama) || ""); return /^[0-9]+(\.[0-9]+){1,3}$/.test(v) ? v : ""; };
  if (mode === "list") {
    const lines = [];
    for (const t of inst) { const e = entry(t.name); lines.push(`model: ${nn(t.name)}\t${num(t.size)}\t${hex(t.digest)}\t${use(t)}\t${approval(t)}\t${role(e)}\t${clean(e && e.licence)}\t${clean(e && e.tested)}`); }
    if (up) for (const e of models) if (!have(e.name)) lines.push(`available: ${nn(e.name)}\t${num(e.sizeBytes)}\t${role(e)}\t${clean(e.licence)}\t${clean(e.tested)}`);
    lines.push(`chat_model: ${MODEL_RE.test(chat) ? chat : "-"}`, `search_model: ${embed && MODEL_RE.test(embed) ? embed : "off"}`, `previous_model: ${MODEL_RE.test(prev) ? prev : ""}`,
      `engine_tested: ${engine()}`, `library: ${lok && models.length ? "ok" : "missing"}`, `ollama: ${up ? "answering" : "not answering"}`);
    return lines.join("\n");
  }
  if (!lok || !models.length) return "NO-LIBRARY";
  if (mode === "engine") return engine();
  if (!up) return "OLLAMA-DOWN";
  if (mode === "can-switch") {
    const e = entry(name), t = have(name);
    return !e ? "NOT-APPROVED" : e.role !== "chat" ? "NOT-CHAT" : !t ? "NOT-INSTALLED" : t.digest !== e.digest ? "OTHER-VERSION" : nn(name) === chat ? "IN-USE" : "OK";
  }
  if (mode === "can-remove") {
    const t = have(name);
    return !t ? "NOT-INSTALLED" : nn(name) === chat ? "IN-USE" : embed && nn(name) === embed ? "SEARCH" : prev && nn(name) === prev ? `PREVIOUS ${t.name}` : `OK ${t.name}`;
  }
  return "";
}
function ollamaVersion() {
  if (DRY) return process.env.ASKMYMODEL_TEST_OLLAMA_VERSION || "";
  const r = run(OLLAMA_EXE, ["--version"], { env: { ...process.env, OLLAMA_HOST: "127.0.0.1:11434" }, timeout: 20000 });
  return (`${r.stdout} ${r.stderr}`.match(/(\d+\.\d+(\.\d+){0,2})/) || [])[1] || "";
}
const versionCmp = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };

// the AI engine's service settings: <base>\config\services\AskMyModel-Ollama.json (written by install.ps1)
const ollamaService = () => path.join(CFG, "services", `${SVC.ollama}.json`);
function setOllamaParallel(n) {
  const f = ollamaService(); const j = JSON.parse(read(f) || "null");
  if (!j || typeof j !== "object" || !j.env) die(`${f} is missing: install the server update again`);
  j.env.OLLAMA_NUM_PARALLEL = String(n);
  writeAtomic(f, JSON.stringify(j, null, 2));
}
function currentParallel() {
  const t = (read(PARALLELF) || "").trim(); if (/^\d+$/.test(t)) return t;
  try { return String(JSON.parse(read(ollamaService()) || "{}").env.OLLAMA_NUM_PARALLEL || ""); } catch { return ""; }
}

// ------------------------------------------------------------------------------------------------ downloads
async function download(url, file, maxBytes) {
  const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(3600000) });
  if (!r.ok) die(`download failed (${r.status}): ${url}`);
  const w = fs.createWriteStream(file); let size = 0;
  for await (const c of r.body) { size += c.length; if (size > maxBytes) { w.destroy(); die(`download too large: ${url}`); } if (!w.write(c)) await new Promise(ok => w.once("drain", ok)); }
  await new Promise((ok, bad) => w.end(e => (e ? bad(e) : ok())));
}
const fileSha = f => new Promise((ok, bad) => { const h = crypto.createHash("sha256"); fs.createReadStream(f).on("data", c => h.update(c)).on("end", () => ok(h.digest("hex"))).on("error", bad); });
// a program's publisher, as Windows checks it (Authenticode): "Valid|<signer>" or the problem
function signer(file) {
  const r = powershell("$s = Get-AuthenticodeSignature -LiteralPath $env:AMM_FILE; \"$($s.Status)|$($s.SignerCertificate.Subject)\"", { AMM_FILE: file }, 60000);
  return r.stdout.trim();
}

// ------------------------------------------------------------------------------------------------ the actions
async function main() {
  const argv = process.argv.slice(2);
  // the agent says who is asking (Windows told it); without it, this is the server's own administrator
  let viaAgent = false;
  while (argv.length && argv[0].startsWith("--")) {
    const a = argv.shift();
    if (a === "--") break;
    if (a === "--role") { ROLE = argv.shift(); viaAgent = true; }
    else if (a === "--key") KEYB64 = argv.shift() || "-";
    else if (a === "--account") ACCOUNT = argv.shift() || "";
    else refuse(`unknown option: ${a}`);
  }
  if (!["admin", "viewer", "console"].includes(ROLE)) refuse("unknown role");
  if (!/^[A-Za-z0-9+/=]{20,}$/.test(KEYB64)) KEYB64 = "-";
  if (!DRY) {
    const who = spawnSync("whoami", ["/user", "/groups", "/fo", "list"], { encoding: "utf8", windowsHide: true }).stdout || "";
    const system = /S-1-5-18\b/.test(who), elevated = /S-1-16-(12288|16384)\b/.test(who);
    // (only the AskMyModel-Admin service (SYSTEM) speaks for the panel's accounts; at the console: an elevated administrator)
    if (viaAgent && ROLE !== "console" && !system) refuse("the panel's roles are given by the AskMyModel-Admin service only");
    if (!system && !elevated) refuse("run it in PowerShell opened as Administrator");
  }
  WHO = ACCOUNT || os.userInfo().username;
  if (ROLE !== "console") {
    if (nonEmpty(PEOPLE)) {
      const hit = personByKey(KEYB64);
      if (!hit) refuse("this panel's key is not in the server's people list (ask an admin to add you)");
      if (hit.role !== ROLE) refuse("this panel's key does not belong to this account");
      WHO = hit.name;
    } else if (ROLE === "viewer") refuse("no people list yet");
  }
  ACTION = argv.shift() || "help";
  const args = argv;
  if (ROLE === "viewer" && !VIEWER_ACTIONS.includes(ACTION)) refuse(`viewers can only look (health, logs, users): ask an admin for ${ACTION}`);
  if (!ACTIONS.includes(ACTION)) refuse(`not an action: ${ACTION} (run: help)`);
  if (ACTION === "help") { out(fs.readFileSync(__filename, "utf8").split("\n").slice(2, 24).map(l => l.replace(/^\/\/ ?/, "")).join("\n")); return 0; }
  if (NO_WORDS.includes(ACTION) && args.length) refuse(`${ACTION} takes no words after it`);
  if (["update", "rollback", "upgrade-node", "upgrade-ollama"].includes(ACTION)) opLock();
  // every change of the settings file by the lock the cloud AI's changes already took (two at once lost one)
  if (["set-model", "ai-settings", "set-public-url", "set-fixed-address", "use-fixed-address", "use-temporary-address", "use-web-address", "use-tunnel-address", "visual-mode"].includes(ACTION)) await aiLock();
  if (LONG.includes(ACTION)) busyOn();
  const fn = ACTIONS_IMPL[ACTION];
  return (await fn(args)) || 0;
}

const ACTIONS_IMPL = {
  async status() {
    const lines = [];
    lines.push(`time: ${new Date().toISOString().replace(/\.\d+Z$/, "Z")}`);
    lines.push("platform: windows", `base: ${BASE}`);
    lines.push(`os: ${printable(typeof os.version === "function" ? os.version() : "Windows")} ${os.release()}`);
    for (const s of [SVC.bridge, SVC.ollama, SVC.quick, SVC.named, SVC.admin, "Cloudflared"]) {
      const st = svcState(s); if (st === "not-found") continue;
      lines.push(`service.${PANEL_NAME[s]}: ${PANEL_STATE[st] || st} (${svcStartType(s) === "auto" ? "enabled" : "disabled"})`);
    }
    let rel = ""; try { rel = path.basename(fs.realpathSync(path.join(BASE, "current"))); } catch { }
    lines.push(`release: ${rel}`);
    lines.push(`bridge: ${(await get(`http://127.0.0.1:${port()}/ping`, 5000)) || "not answering"}`.replace(/[\r\n]+/g, " ").slice(0, 4000));   // (one line, whatever it says)
    lines.push(`ollama.version: ${ollamaVersion()}`);
    lines.push(`ai.model: ${envValue("ASKMYMODEL_OLLAMA_MODEL") || ""}`);
    lines.push(`ai.previous_model: ${(read(PREVF) || "").trim()}`);
    for (const k of ["CLIENT", "TENANT"]) { const v = envValue(`ASKMYMODEL_SERVICE_${k}_ID`) || ""; lines.push(`service.${k.toLowerCase()}_id: ${/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : ""}`); }
    lines.push(`ai.wait_ms: ${envValue("ASKMYMODEL_PLANNER_TIMEOUT_MS") || ""}`, `ai.keep_ready: ${envValue("ASKMYMODEL_KEEP_ALIVE") || ""}`, `ai.queue: ${envValue("ASKMYMODEL_AI_QUEUE") || ""}`);
    lines.push(`ai.together: ${currentParallel()}`);
    lines.push(`memory: ${os.totalmem()} total, ${os.freemem()} available`);
    try { const st = fs.statfsSync(BASE); lines.push(`disk.data: ${st.bsize * st.blocks} total, ${st.bsize * st.bavail} free`); } catch { lines.push("disk.data: "); }
    lines.push("load: ", `uptime.seconds: ${Math.floor(os.uptime())}`);
    lines.push(`public_url: ${envValue("ASKMYMODEL_PUBLIC_URL") || ""}`, `tunnel_url: ${tunnelUrl()}`, `kit_key: ${kitKeyFp()}`);
    lines.push(`role: ${ROLE === "viewer" ? "viewer" : "admin"}`, `who: ${WHO}`);
    lines.push(`kit_keys: ${trustedKeys().map(fingerprint).join(",")}`);
    const rows = peopleRows(); lines.push(`people: ${rows.length ? `${rows.filter(r => r[1] === "admin").length} admin(s), ${rows.filter(r => r[1] === "viewer").length} viewer(s)` : ""}`);
    const mode = tunnelMode();
    lines.push(`tunnel_mode: ${mode}`, `address_mode: ${mode}`, `web_address: ${(read(WEBF) || "").trim()}`, `web_server: ${webServer()}`, `visual_mode: ${visualMode()}`);
    // the AI that plans the questions; the cloud AI's provider, model and address; a key set or not (never the key)
    // the Node.js the AI service runs on (on Windows a new install brings the approved line: no upgrade action)
    lines.push(`node.version: ${/^v\d{1,3}\.\d{1,4}\.\d{1,4}$/.test(process.version) ? process.version : ""}`);
    lines.push(`ai.engine: ${aiValue("ASKMYMODEL_AI_ENGINE", "local")}`, `ai.provider: ${aiValue("ASKMYMODEL_AI_PROVIDER", "groq")}`, `ai.cloud_model: ${aiValue("ASKMYMODEL_AI_MODEL", "")}`,
      `ai.cloud_address: ${aiValue("ASKMYMODEL_AI_BASE_URL", "")}`, `ai.key: ${envValue("ASKMYMODEL_AI_API_KEY") ? "set" : "none"}`,
      `ai.key_id: ${keyId(envValue("ASKMYMODEL_AI_API_KEY"))}`,
      // how many cloud AIs are saved (the table: ai-profiles); a key saved before counts as one
      `ai.profiles: ${profLines().length || (!fs.existsSync(PROFF) && AI_KEY_RE.test(envValue("ASKMYMODEL_AI_API_KEY") || "") ? 1 : 0)}`);
    // the last three changes, newest first: time | who | what | detail (only lines of that exact shape)
    (read(AICHANGES) || "").split(/\r?\n/).filter(l => AI_CHANGE_RE.test(l)).reverse().slice(0, 3).forEach((l, i) => lines.push(`ai.change${i + 1}: ${l.split("\t").join(" | ")}`));
    lines.push(`fixed_address: ${(read(FIXEDF) || "").trim()}`, `fixed_token: ${nonEmpty(TOKENF) ? "set" : "none"}`, `fixed_pending: ${(read(`${FIXEDF}.pending`) || "").trim()}`, `legacy_tunnel: ${legacyTunnel()}`);
    lines.push(`cpus: ${os.cpus().length}`);
    // what Ask My Model ITSELF uses: each service's programs (AskMyModel-Host and what it started), memory now and at
    // most, processor time over one second
    if (!DRY) {
      const script = "$n = $env:AMM_SVCS -split ','; $sv = Get-CimInstance Win32_Service | Where-Object { $n -contains $_.Name } | Select-Object Name,ProcessId; " +
        "$a = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,PeakWorkingSetSize,KernelModeTime,UserModeTime; $t = [Diagnostics.Stopwatch]::StartNew(); Start-Sleep -Milliseconds 1000; " +
        "$b = Get-CimInstance Win32_Process | Select-Object ProcessId,KernelModeTime,UserModeTime; $ms = $t.ElapsedMilliseconds; @{ s = $sv; a = $a; b = $b; ms = $ms } | ConvertTo-Json -Depth 3 -Compress";
      const r = powershell(script, { AMM_SVCS: [SVC.bridge, SVC.ollama, SVC.quick, SVC.named].join(",") }, 60000);
      try {
        const j = JSON.parse(r.stdout); const all = [].concat(j.a || []); const later = new Map([].concat(j.b || []).map(p => [p.ProcessId, p]));
        // the whole server's processor, as the number of cores busy (Windows has no load average; process 0 is "idle")
        const cpuMs = p => (Number(p.KernelModeTime) + Number(p.UserModeTime)) / 10000;
        const busy = all.reduce((n, p) => { const q = p.ProcessId ? later.get(p.ProcessId) : null; return n + (q ? Math.max(0, cpuMs(q) - cpuMs(p)) : 0); }, 0);
        if (all.length) lines[lines.indexOf("load: ")] = `load: ${Math.min(os.cpus().length, busy / Math.max(1000, Number(j.ms) || 1000)).toFixed(2)}`;
        for (const s of [].concat(j.s || [])) {
          if (!s.ProcessId) { lines.push(`use.${PANEL_NAME[s.Name] || s.Name}: mem=- peak=- cpu_ms=-`); continue; }
          const tree = new Set([s.ProcessId]); let grew = true;
          while (grew) { grew = false; for (const p of all) if (tree.has(p.ParentProcessId) && !tree.has(p.ProcessId)) { tree.add(p.ProcessId); grew = true; } }
          let mem = 0, peak = 0, cpu = 0;
          for (const p of all) if (tree.has(p.ProcessId)) {
            mem += Number(p.WorkingSetSize) || 0; peak += (Number(p.PeakWorkingSetSize) || 0) * 1024;
            const q = later.get(p.ProcessId); if (q) cpu += ((Number(q.KernelModeTime) + Number(q.UserModeTime)) - (Number(p.KernelModeTime) + Number(p.UserModeTime))) / 10000;
          }
          lines.push(`use.${PANEL_NAME[s.Name] || s.Name}: mem=${mem} peak=${peak} cpu_ms=${Math.max(0, Math.round(cpu * 1000 / Math.max(1000, Number(j.ms) || 1000)))}`);
        }
      } catch { /* the numbers are left out */ }
    }
    // when the last backup was made, and the release "Go back" would return to (as install.ps1 -Rollback chooses it)
    lines.push(`backup.last: ${lastBackup()}`, `release.previous: ${previousRelease()}`);
    const du = dirSizes({ models: path.join(BASE, "ollama-models"), releases: path.join(BASE, "releases"), logs: path.join(BASE, "logs"), backups: path.join(BASE, "backups"), state: path.join(BASE, "state"), defs: path.join(BASE, "models") }, 10000);
    lines.push(`disk.models: ${du.models}`);
    for (const d of ["releases", "logs", "backups", "state"]) lines.push(`disk.app.${d}: ${du[d]}`);
    lines.push(`disk.app.models: ${du.defs}`);
    out(lines.join("\n"));
  },

  async "trust-kit-key"() {
    const { buf } = await stdinBytes(600);
    const k = String(buf || "").split(/\r?\n/)[0].trim();
    if (!KEY_RE.test(k)) die("that is not an ssh-ed25519 public key");
    const kk = k.split(" ").slice(0, 2).join(" ");
    if (trustedKeys().length) {
      if (trustedKeys().includes(kk)) { out("this server already trusts that approval key"); return 0; }
      die("this server already trusts another approval key: an admin adds yours (People > Add a person, from your access request), or at the server: panel-access.ps1 -KitKey <file>");
    }
    if (DRY && !nonEmpty(PEOPLE)) { out(`would trust the approval key in ${SIGNERS}`); return 0; }
    await lockPeople(); migratePeople();
    if (nonEmpty(PEOPLE)) {
      if (ROLE === "viewer") die("only an admin has an approval key");
      const rows = peopleRows();
      if (!rows.some(r => r[0] === WHO && r[1] === "admin")) die("you are not an admin in the people list");
      const before = read(PEOPLE);
      writePeople(rows.map(r => (r[0] === WHO ? [r[0], r[1], r[2], kk, r[4], r[5]] : r)));
      try { await rebuildAccess(); } catch (e) { writeAtomic(PEOPLE, before); if (MIGRATED) fs.unlinkSync(PEOPLE); die("could not trust the approval key: nothing changed"); }
    } else {
      // (created only if it still does not exist: two requests at once cannot both win)
      try { fs.writeFileSync(SIGNERS, `askmymodel-kit namespaces="askmymodel-kit" ${kk}\n`, { flag: "wx" }); } catch { die("this server already trusts an approval key"); }
    }
    note(`ok ${kitKeyFp()}`); out(`this server now trusts that approval key: ${kitKeyFp()}`);
  },

  async "view-key"() {
    if (DRY) { out("would print the view key"); return 0; }
    const k = envValue("ASKMYMODEL_SERVICE_VIEW_KEY"); if (!k) die(`no view key in ${ENVF}`); out(k);
  },

  async "access-list"() {
    if (!nonEmpty(PEOPLE)) { await lockPeople(); migratePeople(); if (MIGRATED) { try { await rebuildAccess(); } catch { fs.unlinkSync(PEOPLE); die("could not write the people list from the panel's key"); } } }
    if (!nonEmpty(PEOPLE)) die("nobody in the people list yet");
    for (const r of peopleRows()) out(`person: ${r[0]}\t${r[1]}\t${fingerprint(r[2])}\t${r[3] === "-" ? "-" : fingerprint(r[3])}\t${r[4]}\t${r[5]}`);
  },

  async "access-add"(args) {
    const [r, n] = args;
    if (r !== "admin" && r !== "viewer") die("the role is admin or viewer");
    if (!NAME_RE.test(n || "")) die("a name is 2 to 32 small letters, digits, dot, dash or underscore, starting with a letter");
    const { buf } = await stdinBytes(20000); const input = String(buf || "");
    const ls = input.split(/\r?\n/);
    const pk = (ls[0] || "").trim().split(/\s+/).slice(0, 2).join(" ");
    const l2 = (ls[1] || "").replace(/\s/g, ""); const ak = l2 === "-" ? "-" : (ls[1] || "").trim().split(/\s+/).slice(0, 2).join(" ");
    const at = (ls[2] || "").replace(/\s/g, "");
    if (!PANELKEY_RE.test(pk)) die("the first line is not a panel key (ssh-ed25519 ...)");
    if (r === "admin") { if (!APPROVALKEY_RE.test(ak)) die("an admin needs an approval key (they set it up in their panel before asking)"); }
    else if (ak !== "-") die("a viewer has no approval key");
    if (ROLE !== "console" && !signedForThisServer(`askmymodel-access-add\n${r}\n${n}\n${sha(pk)}\n${sha(ak)}`, at, input))
      die("not approved: an admin's approval signature for this server, made in the last 15 minutes, is needed (Approval key...): nothing changed");
    await lockPeople(); migratePeople();
    const rows = peopleRows(); const before = read(PEOPLE);
    if (rows.length) {
      if (rows.some(x => x[0] === n)) die(`there is already a person called ${n}`);
      if (rows.some(x => x[2] === pk)) die("that panel key is already in the people list");
      if (ak !== "-" && rows.some(x => x[3] === ak)) die("that approval key is already in the people list");
    } else if (r !== "admin") die("the first person must be an admin");
    writePeople([...rows, [n, r, pk, ak, new Date().toISOString().replace(/\.\d+Z$/, "Z"), WHO]]);
    try { await rebuildAccess(); }
    catch (e) {
      if (before && !MIGRATED) { writeAtomic(PEOPLE, before); try { await rebuildAccess(); } catch { } } else { try { fs.unlinkSync(PEOPLE); } catch { } }
      die(`could not add ${n}: nothing changed (${e.message})`);
    }
    note(`ok ${r} ${n}`); out(`added ${n} as ${r}`);
  },

  async "access-remove"(args) {
    const [n] = args; if (!NAME_RE.test(n || "")) die(`not a name: ${n}`);
    const { buf } = await stdinBytes(6000); const input = String(buf || "");
    const at = (input.split(/\r?\n/)[0] || "").replace(/\s/g, "");
    if (ROLE !== "console" && !signedForThisServer(`askmymodel-access-remove\n${n}`, at, input))
      die("not approved: an admin's approval signature for this server, made in the last 15 minutes, is needed (Approval key...): nothing changed");
    await lockPeople(); migratePeople();
    const rows = peopleRows(); const line = rows.find(x => x[0] === n);
    if (!line) die(`nobody called ${n} in the people list`);
    const [, r, , a4] = line;
    if (r === "admin" && rows.filter(x => x[1] === "admin").length < 2) die(`${n} is the last admin: add another admin first`);
    if (r === "admin" && a4 !== "-" && ROLE !== "console" && rows.filter(x => x[1] === "admin" && x[3] !== "-" && x[0] !== n).length < 1)
      die(`${n} is the last admin with an approval key: another admin must set theirs up first`);
    const before = read(PEOPLE);
    writePeople(rows.filter(x => x[0] !== n));
    try { await rebuildAccess(); } catch { writeAtomic(PEOPLE, before); try { await rebuildAccess(); } catch { } die(`could not remove ${n}: nothing changed`); }
    note(`ok ${r} ${n}`); out(`removed ${n} (${r})`);
    // their open connection ends: a viewer's now; an admin's a few seconds after this answer has gone back, and not
    // while a long action runs
    if (!DRY) {
      const acct = r === "viewer" ? "askview" : "askadmin";
      if (r === "viewer") run("taskkill.exe", ["/F", "/FI", `USERNAME eq ${acct}`]);
      else {
        const script = "Start-Sleep 5; $b = Get-Content -LiteralPath $env:AMM_BUSY -ErrorAction SilentlyContinue; if ($b -and (Get-Process -Id $b -ErrorAction SilentlyContinue)) { exit 0 }; taskkill.exe /F /FI \"USERNAME eq askadmin\" | Out-Null";
        spawn(PS, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, AMM_BUSY: BUSYF } }).unref();
      }
    }
  },

  async "access-rebuild"() {
    if (ROLE !== "console") die("access-rebuild is run at the server (install, update, panel-access.ps1)");
    await lockPeople(); migratePeople();
    if (!nonEmpty(PEOPLE)) { out("no people list yet: nothing to write"); return 0; }
    try { await rebuildAccess(); } catch (e) { if (MIGRATED) fs.unlinkSync(PEOPLE); die(`the panel's access could not be written: left as it was (${e.message})`); }
    note("ok"); out("panel access written from the people list");
  },

  async "tunnel-address"() { const u = tunnelUrl(); if (!u) die(`no quick-tunnel address yet (is ${SVC.quick} running?)`); out(u); },

  async "use-tunnel-address"() {
    const u = tunnelUrl(); if (!u) die("no quick-tunnel address yet");
    if (!URL_RE.test(u)) die(`unexpected address: ${u}`); notCloudflareApi(u);
    setEnv("ASKMYMODEL_PUBLIC_URL", u); await svcRestart(SVC.bridge);
    if (!DRY && !(await alive())) die(`the bridge did not answer after the restart: see ${logFile(SVC.bridge)}`);
    note(`ok ${u}`); out(`public address: ${u} (now ${nextVisual()})`);
  },

  async "set-fixed-address"(args) {
    const u = String(args[0] || "").replace(/\/$/, "");
    if (!URL_RE.test(u)) die(`not an https address: ${u}`);
    if (/\.trycloudflare\.com(:\d+)?$/.test(u)) die("a trycloudflare.com address is a temporary one: the fixed address is on your own domain");
    const { buf } = await stdinBytes(12000); const input = String(buf || "");
    const t = (input.split(/\r?\n/)[0] || "").replace(/[\r\n ]/g, "");
    if (!(TOKEN_RE.test(t) && t.length >= 40 && t.length <= 4000)) die("that is not a Cloudflare tunnel token (copy it from the tunnel's install command in the Cloudflare dashboard)");
    if (trustedKeys().length) { if (!approvedAddress(u, t, input)) die("not approved: the approval signature does not match (Approval key...): nothing changed"); }
    else if (ROLE === "admin") die("this server trusts no approval key yet (in the Server Panel: Approval key... > Give it): nothing changed");
    if (DRY) { out(`would keep the fixed address ${u} and its tunnel token as pending (administrators only)`); return 0; }
    // (kept as PENDING in the administrators-only folder: the address in use is never touched here)
    writeAtomic(`${TOKENF}.pending`, `TUNNEL_TOKEN=${t}\n`);
    writeAtomic(`${FIXEDF}.pending`, `${u}\n`);
    note(`ok ${u}`); out(`fixed address kept: ${u} (nothing switched: switch to it with use-fixed-address)`);
  },

  async "use-fixed-address"() {
    if (DRY) {
      if (!nonEmpty(`${TOKENF}.pending`) && !nonEmpty(TOKENF)) die("no fixed address yet: set it first (set-fixed-address)");
      out("would start the named tunnel, check the fixed address reaches this bridge, use it and stop the quick tunnel"); return 0;
    }
    const was = active(SVC.named), wasMode = tunnelMode();
    let swapped = false;
    if (nonEmpty(`${TOKENF}.pending`) && nonEmpty(`${FIXEDF}.pending`)) {
      for (const f of [TOKENF, FIXEDF]) { try { fs.unlinkSync(`${f}.prev`); } catch { } if (fs.existsSync(f)) fs.renameSync(f, `${f}.prev`); fs.renameSync(`${f}.pending`, f); }
      swapped = true;
    }
    if (!nonEmpty(TOKENF) || !nonEmpty(FIXEDF)) die("no fixed address yet: set it first (set-fixed-address)");
    grantTokenRead();
    const u = (read(FIXEDF) || "").split(/\r?\n/)[0].trim();
    const back = async () => {
      if (swapped && fs.existsSync(`${TOKENF}.prev`)) { for (const f of [TOKENF, FIXEDF]) { fs.renameSync(f, `${f}.pending`); fs.renameSync(`${f}.prev`, f); } grantTokenRead(); }
      if (was) await svcRestart(SVC.named); else await svcDisableNow(SVC.named);
    };
    await svcEnableNow(SVC.named);
    if (!(await namedConnected())) { await back(); die(`Cloudflare's named tunnel did not connect (check the token): nothing switched, the ${wasMode} address stays in use`); }
    if (!(await reachesBridge(u))) { await back(); die(`${u} does not reach this server's AI (in Cloudflare, the route's Service URL must be http://127.0.0.1:${port()}): nothing switched, the ${wasMode} address stays in use`); }
    for (const f of [TOKENF, FIXEDF]) { try { fs.unlinkSync(`${f}.prev`); } catch { } }
    const tk = ((read(TOKENF) || "").match(/^TUNNEL_TOKEN=(.*)$/m) || [])[1] || "";
    if (tk.length >= 24 && currentRun(SVC.named).includes(tk.slice(0, 24))) out(`warning: the tunnel token appears in ${logFile(SVC.named)}; consider making a new token in Cloudflare`);
    setEnv("ASKMYMODEL_PUBLIC_URL", u); setEnv("ASKMYMODEL_SERVICE_TRUSTED_PROXY", "cloudflare"); try { fs.unlinkSync(WEBF); } catch { }
    await svcRestart(SVC.bridge);
    if (!(await alive())) die(`the bridge did not answer after the restart (its public address IS now ${u}): see ${logFile(SVC.bridge)}`);
    await svcDisableNow(SVC.quick);
    if (active("Cloudflared")) { await svcDisableNow("Cloudflared"); out("(a cloudflared service set up by hand was stopped: this fixed address replaces it)"); }
    note(`ok ${u}`); out(`public address: ${u} (fixed). Now ${nextVisual()}: it never changes again.`);
  },

  async "use-temporary-address"() {
    if (tunnelMode() === "temporary") die("a temporary address is already in use: for its newest address use use-tunnel-address");
    if (DRY) { out("would start the quick tunnel, use its new address and stop the named tunnel"); return 0; }
    const wasMode = tunnelMode();
    await svcEnableNow(SVC.quick);
    let u = ""; for (let i = 0; i < 90 && !u; i++) { u = tunnelUrl(); if (!u) await sleep(1000); }
    if (!u) { await svcDisableNow(SVC.quick); die(`Cloudflare gave no temporary address (it may be refusing for a while: try again later); nothing switched, the ${wasMode} address stays in use`); }
    notCloudflareApi(u);
    setEnv("ASKMYMODEL_PUBLIC_URL", u); setEnv("ASKMYMODEL_SERVICE_TRUSTED_PROXY", "cloudflare"); try { fs.unlinkSync(WEBF); } catch { }
    await svcRestart(SVC.bridge);
    if (!(await alive())) die(`the bridge did not answer after the restart (its public address IS now ${u}): see ${logFile(SVC.bridge)}`);
    await svcDisableNow(SVC.named); await svcDisableNow("Cloudflared");
    note(`ok ${u}`); out(`public address: ${u} (temporary: it changes when the tunnel or the server restarts). Now ${nextVisual()}.`);
  },

  async "use-web-address"(args) {
    if (args.length > 2) die("use-web-address takes the address and at most the word local-check");
    const u = String(args[0] || "").replace(/\/$/, ""), how = args[1] || "";
    if (!URL_RE.test(u)) die(`not an https address: ${u}`);
    if (/\.trycloudflare\.com(:\d+)?$/.test(u)) die("a trycloudflare.com address is a temporary Cloudflare one: the web address is on your own domain");
    notCloudflareApi(u);
    if (how && how !== "local-check") die("the second word can only be local-check");
    if (DRY) { out(`would check ${u} reaches this bridge through the web server, then use it (bridge behind a web server) and stop the tunnels`); return 0; }
    const wasMode = tunnelMode(); let checked = "";
    if (await reachesBridge(u, false, 6)) checked = "from the internet";
    else if (await reachesBridge(u, true, 3)) {
      if (how !== "local-check") die(`LOCAL-ONLY: the web server on this server serves ${u} correctly (name, certificate, forwarding), but ${u} did not answer when this server called it through the internet. Check that the DNS record points to this server's public IP and that port 443 is open to everyone. Some networks can't reach their own public address from inside: if both are right, switch anyway. Nothing switched, the ${wasMode} address stays in use.`);
      checked = "through the web server on this server";
    } else die(`${u} does not reach this server's AI. The web server (IIS) on this server must have a site for this name that forwards to http://127.0.0.1:${port()} with a valid certificate (web-settings ${u} shows the settings), and the DNS record must point to this server. Nothing switched, the ${wasMode} address stays in use.`);
    writeAtomic(WEBF, `${u}\n`);
    setEnv("ASKMYMODEL_PUBLIC_URL", u); setEnv("ASKMYMODEL_SERVICE_TRUSTED_PROXY", "forwarded");
    await svcRestart(SVC.bridge);
    if (!(await alive())) die(`the bridge did not answer after the restart (its public address IS now ${u}): see ${logFile(SVC.bridge)}`);
    await svcDisableNow(SVC.quick); await svcDisableNow(SVC.named);
    if (active("Cloudflared")) { await svcDisableNow("Cloudflared"); out("(a cloudflared service set up by hand was stopped)"); }
    note(`ok ${u}, checked ${checked}`);
    out(`public address: ${u} (your own web server; checked ${checked}). Now ${nextVisual()}: it never changes again.`);
  },

  async "web-settings"(args) {
    if (args.length > 2) die("web-settings takes the address and at most iis");
    const u = String(args[0] || "").replace(/\/$/, ""), kind = args[1] || "iis";
    if (!URL_RE.test(u)) die(`not an https address: ${u}`);
    if (kind !== "iis") die("on a Windows server the web server is IIS (iis)");
    const h = new URL(u).hostname, p = port();
    out(`<!-- IIS site for ${h}: what IT sets up once (read only: nothing is changed here)
  1. Server Manager > Add roles: Web Server (IIS). Then install Microsoft's free IIS add-ons "URL Rewrite" and
     "Application Request Routing" (ARR) from https://www.iis.net/downloads/microsoft/url-rewrite and
     https://www.iis.net/downloads/microsoft/application-request-routing
  2. IIS Manager > the server > Application Request Routing Cache > Server Proxy Settings: Enable proxy; Time-out 130;
     "Preserve client IP in the following header": X-Forwarded-For, "Include TCP port from client IP" UNTICKED;
     "Reverse rewrite host in response headers" UNTICKED. Apply.
  3. Add a site (any empty folder, e.g. C:\\inetpub\\ask-my-model) with an https binding for ${h} and your
     company's certificate (Require Server Name Indication ticked). Put the web.config below in that folder.
  4. URL Rewrite > View Server Variables: add HTTP_CF_CONNECTING_IP (the rule below clears it).
  5. DNS: an A record for ${h} pointing to this server's public IP. Ports 443 (and 80) open to everyone.
  The AI listens only on 127.0.0.1:${p}; never open that port. Then in the Server Panel: Change address... >
  Your own domain > Switch to your domain. -->
<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="Ask My Model admin pages stay on the server" stopProcessing="true">
          <match url="^api/admin" />
          <action type="CustomResponse" statusCode="403" statusReason="Forbidden" statusDescription="Forbidden" />
        </rule>
        <rule name="Ask My Model" stopProcessing="true">
          <match url="(.*)" />
          <serverVariables>
            <set name="HTTP_CF_CONNECTING_IP" value="" />
          </serverVariables>
          <action type="Rewrite" url="http://127.0.0.1:${p}/{R:1}" />
        </rule>
      </rules>
    </rewrite>
    <security>
      <requestFiltering>
        <requestLimits maxAllowedContentLength="2097152" />
      </requestFiltering>
    </security>
    <httpErrors existingResponse="PassThrough" />
  </system.webServer>
</configuration>`);
  },

  async "set-public-url"(args) {
    if (ROLE !== "console") die("set-public-url is for an administrator at the server; the panel uses Address... (it checks the address first)");
    const u = String(args[0] || ""); if (!URL_RE.test(u)) die(`not an https address: ${u}`);
    notCloudflareApi(u);
    setEnv("ASKMYMODEL_PUBLIC_URL", u.replace(/\/$/, "")); await svcRestart(SVC.bridge);
    if (!DRY && !(await alive())) die("the bridge did not answer after the restart");
    note(`ok ${u.replace(/\/$/, "")}`); out(`public address: ${u.replace(/\/$/, "")}`);
  },

  async restart(args) {
    const s = unitOf(args[0]);
    await svcRestart(s);
    if (s === SVC.bridge && !DRY && !(await alive())) die("the bridge did not answer after the restart");
    note(`ok ${s}`); out(`restarted ${s}`);
    if (s === SVC.quick) out(`the quick-tunnel address changes: run use-tunnel-address once it is up, then ${nextVisual()}`);
  },

  async logs(args) {
    const w = args[0] || "bridge";
    // (a viewer reads the bridge's and the AI engine's logs only: the tunnel's may hold its secret token)
    if (ROLE === "viewer" && w !== "bridge" && w !== "ollama") die("viewers can read the bridge's and the AI engine's logs only");
    const s = unitOf(w);
    let n = args[1] || "200"; if (!/^\d{1,4}$/.test(n)) die("lines must be a number"); n = Math.min(1000, Number(n));
    if (DRY) { out(`would show the last ${n} lines of ${logFile(s)} (tokens hidden)`); return 0; }
    out(hideTokens(lastLines(s, n).join("\n")));
  },

  async "admin-key"() {
    if (DRY) { out("would print the admin key"); return 0; }
    const k = envValue("ASKMYMODEL_SERVICE_ACCESS_KEY"); if (!k) die(`no admin key in ${ENVF}`); note("read"); out(k);
  },

  async models() { out(await modelLib("list")); },

  async "set-model"(args) {
    const m = args[0] || ""; if (!MODEL_RE.test(m)) die(`not a model name: ${m}`); if (args.length > 1) die("set-model takes one model name");
    if (!DRY || nonEmpty(path.join(CFG, "test-tags.json"))) {
      const r = await modelLib("can-switch", m);
      const why = { "IN-USE": `${m} answers questions already`, "NOT-APPROVED": `${m} is not in the model library (only tested models can be used)`,
        "NOT-CHAT": `${m} is the question search model, not one that answers questions`, "NOT-INSTALLED": `${m} is approved but not downloaded yet: download it first`,
        "OTHER-VERSION": `the ${m} on this server is not the version Ask My Model tested (its publisher changed it since): it can't be used until a server update approves the new version`,
        "NO-LIBRARY": "this server's model library is missing: install the server update again (Install update...)",
        "OLLAMA-DOWN": "the AI engine (Ollama) is not answering: restart it first (Restart... > AI engine)" };
      if (r !== "OK") die(why[r] || `could not check ${m} against the model library`);
    }
    const before = chatModel();
    setEnv("ASKMYMODEL_OLLAMA_MODEL", m); await svcRestart(SVC.bridge);
    if (!DRY && !((await aliveLong()) && (await modelAnswers(m)))) {
      setEnv("ASKMYMODEL_OLLAMA_MODEL", before); await svcRestart(SVC.bridge); await aliveLong();
      die(`${m} did not answer on this server (too little memory, or it failed to load): switched back to ${before}`);
    }
    if (!DRY) fs.writeFileSync(PREVF, `${before}\n`);
    note(`ok ${before} -> ${m}`); out(`the bridge now uses ${m} (switch back to ${before} at any time)`);
  },

  async "receive-definition"() {
    const models = path.join(BASE, "models");
    const { tooBig, buf, size } = await stdinBytes(16777216);
    if (tooBig) die("the report knowledge is too large (16 MB at most)");
    if (!size) die("no report knowledge was sent");
    if (DRY) { out(`would keep the report knowledge (${size} bytes) in ${models}`); return 0; }
    // (the models folder belongs to the bridge's account: a link or junction planted there is never followed)
    const plain = p => { try { const st = fs.lstatSync(p); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };
    if (!plain(models)) die(`the models folder ${models} is missing or is a link`);
    for (const d of fs.readdirSync(models)) { let st; try { st = fs.lstatSync(path.join(models, d)); } catch { continue; } if (st.isSymbolicLink()) die(`${path.join(models, d)} is a link: nothing was kept`); }
    const script = path.join(BASE, "current", "scripts", "receive-definition.js");
    if (!fs.existsSync(script)) die("this server's release is too old for this: install the server update first");
    const r = spawnSync(NODE_EXE, [script, "--models", models], { input: buf, encoding: "utf8", windowsHide: true, timeout: 60000 });
    const text = String(`${r.stdout || ""}${r.stderr || ""}`).replace(/[^\x20-\x7e\n]/g, "").slice(0, 600);
    // (the new file gets the folder's access list: the bridge's account may read and change it, as its own)
    note(`${r.status === 0 ? "ok" : `refused (${r.status})`} ${text.split("\n")[0].slice(0, 200)}`);
    out(text.trim()); return r.status === null ? 1 : r.status;
  },

  async "ai-settings"(args) {
    if (args.length !== 2) die("ai-settings takes a setting and a value: wait 45|75|120, ready 60m|4h|24h|always, together 1|2|3|4|6|8, or queue 2|4|6|8|10|12|16|20");
    const [k0, v0] = args;
    if (k0 === "together") {
      if (!["1", "2", "3", "4", "6", "8"].includes(v0)) die(`not an allowed AI setting: together ${v0} (1|2|3|4|6|8)`);
      const before = currentParallel();
      if (before === v0) { out(`already: together ${v0}`); return 0; }
      if (DRY) { fs.writeFileSync(PARALLELF, `${v0}\n`); out(`would restart ${SVC.ollama}`); note(`ok together ${v0}`); out(`AI setting saved: together ${v0} (the AI engine was restarted)`); return 0; }
      // (its own file, kept by updates; the engine's service settings follow it)
      setOllamaParallel(v0); fs.writeFileSync(PARALLELF, `${v0}\n`);
      await svcRestart(SVC.ollama);
      if (!(await ollamaUp(60))) {
        if (before) { setOllamaParallel(before); fs.writeFileSync(PARALLELF, `${before}\n`); } else { setOllamaParallel(2); try { fs.unlinkSync(PARALLELF); } catch { } }
        await svcRestart(SVC.ollama);
        die(`the AI engine did not answer with ${v0} at a time: the setting before was put back`);
      }
      note(`ok together ${v0}`); out(`AI setting saved: together ${v0} (the AI engine was restarted)`); return 0;
    }
    const table = {
      queue: { k: "ASKMYMODEL_AI_QUEUE", ok: ["2", "4", "6", "8", "10", "12", "16", "20"], v: x => x, dflt: "6" },
      wait: { k: "ASKMYMODEL_PLANNER_TIMEOUT_MS", ok: ["45", "75", "120"], v: x => String(Number(x) * 1000), dflt: "75000" },
      ready: { k: "ASKMYMODEL_KEEP_ALIVE", ok: ["60m", "4h", "24h", "always"], v: x => (x === "always" ? "-1m" : x), dflt: "60m" }
    };
    const t = table[k0];
    if (!t || !t.ok.includes(v0)) die(`not an allowed AI setting: ${k0} ${v0} (wait 45|75|120, ready 60m|4h|24h|always, together 1|2|3|4|6|8, or queue 2|4|6|8|10|12|16|20)`);
    const v = t.v(v0); const before = envValue(t.k) || t.dflt;
    if (before === v) { out(`already: ${k0} ${v0}`); return 0; }
    setEnv(t.k, v); await svcRestart(SVC.bridge);
    if (!DRY && !(await aliveLong())) { setEnv(t.k, before); await svcRestart(SVC.bridge); await aliveLong(); die("the AI service did not answer with the new setting: the setting before was put back"); }
    note(`ok ${k0} ${v0}`); out(`AI setting saved: ${k0} ${v0}`);
  },

  async "remove-model"(args) {
    const m = args[0] || ""; if (!MODEL_RE.test(m)) die(`not a model name: ${m}`);
    if (args.length > 1 && args[1] !== "previous-ok") die("remove-model takes a model name and, only for the model to switch back to, previous-ok");
    if (args.length > 2) die("remove-model takes at most two words");
    const r = await modelLib("can-remove", m); let name;
    if (r.startsWith("OK ")) name = r.slice(3);
    else if (r.startsWith("PREVIOUS ")) { if (args[1] !== "previous-ok") die(`PREVIOUS: ${m} is the model to switch back to; remove it anyway?`); name = r.slice(9); }
    else if (r === "NO-LIBRARY") name = m;
    else die({ "IN-USE": `${m} answers questions now: switch to another model first`, SEARCH: `${m} is the question search model: the AI needs it`,
      "NOT-INSTALLED": `this server has no model called ${m}`, "OLLAMA-DOWN": "the AI engine (Ollama) is not answering: nothing was removed" }[r] || `could not check ${m}`);
    if (!MODEL_RE.test(name)) die("unexpected model name from Ollama");
    // the safety net: never a model a ASKMYMODEL_*MODEL setting names
    if (namedInSettings().some(s => nn(s) === nn(name))) die(`${name} is named in this server's settings (.env): it is in use`);
    const x = run(OLLAMA_EXE, ["rm", name], { env: { ...process.env, OLLAMA_HOST: "127.0.0.1:11434" } });
    if (x.status !== 0) die(`Ollama could not remove ${name}`);
    if (r.startsWith("PREVIOUS ") && !DRY) { try { fs.unlinkSync(PREVF); } catch { } }
    note(`ok ${name}`); out(`removed ${name}`);
  },

  async "upgrade-ollama"() {
    const before = ollamaVersion();
    const want = await modelLib("engine");
    if (!/^[0-9]+(\.[0-9]+){1,3}$/.test(want)) die("this server's model library is missing or names no tested AI engine version: install the server update again (Install update...)");
    if (before && before !== want && versionCmp(before, want) > 0) { note(`kept ${before} (newer than the tested ${want})`); out(`the AI engine ${before} is newer than the tested ${want}: kept as it is (nothing changed)`); return 0; }
    if (before === want) { note(`already ${want}`); out(`the AI engine is already the tested version ${want}`); return 0; }
    const base = `https://github.com/ollama/ollama/releases/download/v${want}`;
    if (DRY) { out(`would download ${base}/ollama-windows-amd64.zip, check it against ${base}/sha256sum.txt and Windows' signature check, and replace ${path.dirname(OLLAMA_EXE)}`); return 0; }
    const w = fs.mkdtempSync(path.join(BASE, "incoming", "ollama-"));
    try {
      const zip = path.join(w, "ollama-windows-amd64.zip");
      await download(`${base}/sha256sum.txt`, path.join(w, "sums"), 1 << 20);
      const sum = ((read(path.join(w, "sums")) || "").match(/^([0-9a-f]{64})\s+\*?\.?\/?ollama-windows-amd64\.zip$/m) || [])[1];
      if (!sum) die("Ollama's published checksum for the Windows engine was not found: nothing changed");
      await download(`${base}/ollama-windows-amd64.zip`, zip, 8 * 1024 ** 3);
      if ((await fileSha(zip)) !== sum) die("the downloaded AI engine does not match its published checksum: nothing changed");
      const next = path.join(w, "ollama"); fs.mkdirSync(next);
      if (run(TAR, ["-xf", zip, "-C", next]).status !== 0 || !fs.existsSync(path.join(next, "ollama.exe"))) die("the AI engine's archive could not be unpacked: nothing changed");
      const sig = signer(path.join(next, "ollama.exe"));
      if (!/^Valid\|.*Ollama/.test(sig)) die(`the AI engine's program is not validly signed (${printable(sig)}): nothing changed`);
      const dir = path.dirname(OLLAMA_EXE), prev = `${dir}.prev`;
      await svcStop(SVC.ollama);
      // a file still held (a virus scanner) ends the swap with the engine before back in its place, running
      try { fs.rmSync(prev, { recursive: true, force: true }); fs.renameSync(dir, prev); fs.renameSync(next, dir); }
      catch (e) {
        if (!fs.existsSync(dir) && fs.existsSync(prev)) fs.renameSync(prev, dir);
        await svcStart(SVC.ollama); die(`the AI engine's files could not be replaced (${e.code || "error"}): the one before stays`);
      }
      // a folder moved on the same drive keeps the rights it was unpacked with (administrators only): the new
      // engine takes bin\'s own, or the engine's service account could not start it
      if (run("icacls", [dir, "/reset", "/T", "/Q"]).status !== 0) out("warning: the new engine's folder rights could not be set");
      await svcStart(SVC.ollama);
      if (!(await ollamaUp(60))) {
        await svcStop(SVC.ollama); fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(prev, dir); await svcStart(SVC.ollama);
        die(`the AI engine ${want} did not start: the one before (${before || "?"}) was put back`);
      }
      const after = ollamaVersion();
      note(`ok ${before || "?"} -> ${after || "?"}`); out(`Ollama ${before || "?"} -> ${after || "?"}`);
    } finally { fs.rmSync(w, { recursive: true, force: true }); }
  },

  async "receive-kit"(args) {
    const sum = args[0] || ""; if (!SHA_RE.test(sum)) die("give the kit's sha256 (64 hex characters)");
    const inc = path.join(BASE, "incoming"); const f = path.join(inc, `kit-${sum}.tar.gz`);
    if (DRY) { out(`would read the kit from standard input into ${f}`); return 0; }
    fs.mkdirSync(inc, { recursive: true });
    // (security) a file of its own per transfer: a second one with the same checksum, opened earlier, kept writing
    // into the received kit after it was checked. Leftovers of cut-off transfers and updates go after a day
    for (const x of fs.readdirSync(inc)) if (/\.part$|^(run|ollama|dl)-/.test(x)) { const p = path.join(inc, x); try { if (Date.now() - fs.statSync(p).mtimeMs > 86400000) fs.rmSync(p, { recursive: true, force: true }); } catch { /* in use */ } }
    const part = path.join(inc, `recv-${crypto.randomBytes(8).toString("hex")}.part`);
    const h = crypto.createHash("sha256"); const w = fs.createWriteStream(part, { flags: "wx" }); let size = 0;
    for await (const c of process.stdin) { size += c.length; if (size > 524288000) { w.destroy(); fs.rmSync(part, { force: true }); die("the kit is too large"); } h.update(c); if (!w.write(c)) await new Promise(ok => w.once("drain", ok)); }
    await new Promise(ok => w.end(ok));
    const got = h.digest("hex");
    if (got !== sum) { fs.rmSync(part, { force: true }); die(`checksum differs (got ${got}): not installed`); }
    fs.renameSync(part, f);
    // (only listed here: it is unpacked by update, after its signature is checked, from this same file)
    const list = run(TAR, ["-tzf", f]).stdout.split(/\r?\n/);
    if (!list.includes("ask-my-model-server-windows/install.ps1")) {
      fs.rmSync(f, { force: true });
      die(list.includes("ask-my-model-server/update.sh") ? "that is the LINUX server kit: this server runs Windows (use Ask-My-Model-ServerKit-Windows-<version>.tar.gz)" : "the archive has no Windows server kit inside");
    }
    const kits = fs.readdirSync(inc).filter(x => /^kit-[0-9a-f]{64}\.tar\.gz$/.test(x)).map(x => path.join(inc, x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const old of kits.slice(3)) { fs.rmSync(old, { force: true }); fs.rmSync(`${old}.sig`, { force: true }); }
    note(`ok ${sum}`); out(`received the kit (${sum})`);
  },

  async "receive-sig"(args) {
    const sum = args[0] || ""; if (!SHA_RE.test(sum)) die("give the kit's sha256 (64 hex characters)");
    const f = path.join(BASE, "incoming", `kit-${sum}.tar.gz.sig`);
    if (DRY) { out(`would read the signature from standard input into ${f}`); return 0; }
    if (!fs.existsSync(path.join(BASE, "incoming", `kit-${sum}.tar.gz`))) die(`receive the kit first (receive-kit ${sum})`);
    const { buf } = await stdinBytes(4096);
    if (!/BEGIN SSH SIGNATURE/.test(String(buf || ""))) die("that is not an SSH signature");
    fs.writeFileSync(f, buf); note(`ok ${sum}`); out(`received the signature for ${sum}`);
  },

  async update(args) {
    const sum = args[0] || ""; if (!SHA_RE.test(sum)) die("give the received kit's sha256");
    let f = path.join(BASE, "incoming", `kit-${sum}.tar.gz`);
    if (!DRY && !fs.existsSync(f)) die("no received kit with that checksum (receive-kit first)");
    // (security) checked and unpacked from ONE private copy: nothing else has it open, so what was checked is what
    // is installed (between the check and the unpacking, the received file could still be changed)
    const w = DRY ? null : fs.mkdtempSync(path.join(BASE, "incoming", "run-"));
    try {
    if (w) { const c = path.join(w, "kit.tar.gz"); fs.copyFileSync(f, c); if (fs.existsSync(`${f}.sig`)) fs.copyFileSync(`${f}.sig`, `${c}.sig`); f = c; }
    if (!DRY && (await fileSha(f)) !== sum) die("the received kit changed since it was received: not installed");
    // only kits signed with the approval key this server trusts: a stolen panel key can't install code of its own
    if (fs.existsSync(SIGNERS)) {
      if (DRY) out(`would verify the kit's signature with ${SIGNERS}`);
      else {
        const sig = read(`${f}.sig`, 8192); if (!sig) die(`the kit has no signature (receive-sig ${sum})`);
        if (!verifySshSig(sig, fs.readFileSync(f), trustedKeys(), "askmymodel-kit")) die("the kit's signature is not valid for the trusted approval key: not installed");
      }
    } else if (ROLE === "admin") die("this server trusts no kit-signing key yet (panel-access.ps1 -KitKey): the panel can't install kits");
    else out(`warning: no kit-signing key is trusted yet; installing an unsigned kit as ${WHO} at the console`);
    if (DRY) { out("would unpack the checked kit into a new folder and run its install.ps1 -Update"); return 0; }
      if (run(TAR, ["-xzf", f, "-C", w]).status !== 0) die("not a kit archive");
      const k = path.join(w, "ask-my-model-server-windows");
      if (!fs.existsSync(path.join(k, "install.ps1")) || !fs.existsSync(path.join(k, "bridge", "server.js"))) die("the archive has no Windows server kit inside");
      // the panel never goes back to an older release this way (Go back does that, on purpose)
      const ver = file => { try { return String(JSON.parse(fs.readFileSync(file, "utf8")).version || ""); } catch { return ""; } };
      const nw = ver(path.join(k, "VERSION.json")); let cur = ""; try { cur = (path.basename(fs.realpathSync(path.join(BASE, "current"))).match(/^[0-9][0-9.]*/) || [""])[0]; } catch { }
      if (ROLE === "admin" && nw && cur && nw !== cur && versionCmp(nw, cur) < 0) die(`this kit (${nw}) is older than the installed release (${cur}): not installed (use Go back to return to the release before)`);
      const r = await new Promise(resolve => {
        const p = spawn(PS, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(k, "install.ps1"), "-Update", "-Base", BASE], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        p.stdout.on("data", c => process.stdout.write(c)); p.stderr.on("data", c => process.stderr.write(c));
        p.on("close", code => resolve(code)); p.on("error", () => resolve(1));
      });
      if (r !== 0) die(`install.ps1 -Update ended with ${r} (it goes back by itself when the new release doesn't answer)`);
      note(`ok ${sum} ${nw}`);
    } finally { if (w) fs.rmSync(w, { recursive: true, force: true }); }
  },

  async rollback() {
    if (DRY) { out(`would run: ${path.join(KIT, "install.ps1")} -Rollback`); return 0; }
    const r = run(PS, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(KIT, "install.ps1"), "-Rollback", "-Base", BASE], { timeout: 600000 });
    out(r.stdout.trim()); if (r.status !== 0) die(`rollback failed: ${printable(r.stderr.trim().split(/\r?\n/).pop() || "")}`); note("ok");
  },

  async "ai-provider"(args) {
    if (args.length < 2 || args.length > 3) die("ai-provider takes: groq|gemini|grok|openai-compatible <model> [https://address]");
    const [p, m, addr = ""] = args;
    if (!AI_PROVIDERS.includes(p)) die(`not a provider: ${printable(p)} (groq, gemini, grok or openai-compatible)`);
    if (!AI_MODEL_RE.test(m)) die("not a model name: letters, digits and . _ : / - only, at most 100");
    if (addr && !AI_URL_RE.test(addr)) die("the address must be https://host[/path] (no user name, query or spaces)");
    if (p === "openai-compatible" && !addr) die("openai-compatible needs the provider's https address (its API root, e.g. https://host/v1)");
    await aiLock();
    const p0 = aiValue("ASKMYMODEL_AI_PROVIDER", "groq"), m0 = aiValue("ASKMYMODEL_AI_MODEL", ""), a0 = aiValue("ASKMYMODEL_AI_BASE_URL", "");
    const engine = aiValue("ASKMYMODEL_AI_ENGINE", "local");
    const k0 = envValue("ASKMYMODEL_AI_API_KEY") || "", for0 = envValue("ASKMYMODEL_AI_KEY_FOR") || aiTarget(p0, a0);
    const keep = Boolean(k0) && for0 === aiTarget(p, addr);
    // the cloud in use and the key kept: the new setting is TRIED first (never saved before it works)
    if (engine === "api" && keep) {
      const r = aiTest({ ASKMYMODEL_AI_PROVIDER: p, ASKMYMODEL_AI_MODEL: m, ASKMYMODEL_AI_BASE_URL: addr, ASKMYMODEL_AI_KEY_FOR: for0 });
      if (r.rc !== 0) die(`the cloud AI did not work with ${p} ${m}, so the setting before stays: ${r.text.slice(0, 300)}`);
    }
    setEnv("ASKMYMODEL_AI_PROVIDER", p); setEnv("ASKMYMODEL_AI_MODEL", m); setEnv("ASKMYMODEL_AI_BASE_URL", addr);
    // (a key saved before 2.2.46 is bound now, to the provider and host it is kept for)
    if (keep && !envValue("ASKMYMODEL_AI_KEY_FOR")) setEnv("ASKMYMODEL_AI_KEY_FOR", for0);
    aiChange("provider", `${p} ${m}${addr ? ` ${addr}` : ""}`);
    if (k0 && !keep) {
      // a saved key belongs to its provider and host: another one never gets it (it is removed)
      setEnv("ASKMYMODEL_AI_API_KEY", ""); setEnv("ASKMYMODEL_AI_KEY_FOR", ""); aiChange("key removed", `id ${keyId(k0)} (another provider or address)`);
      out(`The saved key (key ID ${keyId(k0)}) was for ${for0.split("|")[0]}: it was removed. Give the key for ${p} (ai-key set).`);
      if (engine === "api") { setEnv("ASKMYMODEL_AI_ENGINE", "local"); aiChange("switched", "local (the key was removed)"); await svcRestart(SVC.bridge); if (!DRY) await aliveLong(); out("the local AI plans the questions again"); }
    } else if (engine === "api") {
      await svcRestart(SVC.bridge);
      if (!DRY && !(await aliveLong())) {
        setEnv("ASKMYMODEL_AI_PROVIDER", p0); setEnv("ASKMYMODEL_AI_MODEL", m0); setEnv("ASKMYMODEL_AI_BASE_URL", a0); aiChange("provider", `${p0} ${m0}${a0 ? ` ${a0}` : ""} (back: no answer)`);
        await svcRestart(SVC.bridge); await aliveLong(); die("the AI service did not answer after the change: the setting before was put back");
      }
    }
    note(`ok ${p} ${m}${addr ? ` ${addr}` : ""}`);
    out(`cloud AI: ${p}, model ${m}${addr ? `, at ${addr}` : ""}${engine === "api" && envValue("ASKMYMODEL_AI_API_KEY") ? " (tested: in use now)" : " (test it with ai-test before switching to it)"}`);
  },
  async "ai-key"(args) {
    // the key from standard input only (an argument could be seen in the process list); never echoed or logged
    if (args.length !== 1) die("ai-key takes: set (the key on standard input) or clear");
    if (args[0] === "set") {
      await aiLock();
      // a panel that never ends its input does not keep the action waiting: 30 s at most (said as such,
      // and the input closed so the action ends); only the line's own ending is taken off (a carriage return inside a key
      // is refused, not removed)
      const got = await Promise.race([stdinBytes(400), new Promise(r => setTimeout(() => r({ timedOut: true }), DRY ? 3000 : 30000).unref())]);
      if (got.timedOut) { try { process.stdin.destroy(); } catch { } die("no key arrived within 30 seconds: nothing was changed"); }
      let key = got.tooBig ? "" : String(got.buf || "").split("\n")[0].replace(/\r$/, "").trim();
      if (!AI_KEY_RE.test(key)) { key = ""; die("that is not an API key (one line of 8 to 300 letters, digits or . _ ~ + / = : -)"); }
      const oldId = keyId(envValue("ASKMYMODEL_AI_API_KEY") || ""), newId = keyId(key);
      const tgt = aiTarget(aiValue("ASKMYMODEL_AI_PROVIDER", "groq"), aiValue("ASKMYMODEL_AI_BASE_URL", ""));
      if (aiValue("ASKMYMODEL_AI_ENGINE", "local") === "api") {
        // the cloud is in use: the new key is TRIED first, never saved before it works (the key before
        // stays as it is if the test fails, or if this is cut off half-way)
        const r = aiTest({ ASKMYMODEL_AI_API_KEY: key, ASKMYMODEL_AI_KEY_FOR: tgt });
        if (r.rc !== 0) { key = ""; die(`the new key did not work, so the key before stays (key ID ${oldId || "none"}): ${r.text.slice(0, 300)}`); }
        setEnv("ASKMYMODEL_AI_API_KEY", key); key = ""; setEnv("ASKMYMODEL_AI_KEY_FOR", tgt);
        aiChange("key set", `id ${newId}${oldId ? ` replaced ${oldId}` : ""}`);
        await svcRestart(SVC.bridge); if (!DRY && !(await aliveLong())) die("the AI service did not answer after the change");
      } else { setEnv("ASKMYMODEL_AI_API_KEY", key); key = ""; setEnv("ASKMYMODEL_AI_KEY_FOR", tgt); aiChange("key set", `id ${newId}${oldId ? ` replaced ${oldId}` : ""}`); }
      note(`ok set (key id ${newId}${oldId ? `, replaced ${oldId}` : ""}; key not logged)`);
      out(`API key saved on the server (key ID ${newId}; never shown again).`);
      if (oldId && oldId !== newId) out(`The old key (key ID ${oldId}) was removed from the server.`);
      out("Check it with ai-test."); return 0;
    }
    if (args[0] === "clear") {
      await aiLock();
      const oldId = keyId(envValue("ASKMYMODEL_AI_API_KEY"));
      if (!oldId) { out("no API key is saved on the server"); return 0; }
      setEnv("ASKMYMODEL_AI_API_KEY", ""); setEnv("ASKMYMODEL_AI_KEY_FOR", "");
      aiChange("key removed", `id ${oldId}`);
      if (aiValue("ASKMYMODEL_AI_ENGINE", "local") === "api") { setEnv("ASKMYMODEL_AI_ENGINE", "local"); aiChange("switched", "local (the key was removed)"); await svcRestart(SVC.bridge); if (!DRY) await aliveLong(); out("the local AI plans the questions again"); }
      note(`ok clear (key id ${oldId})`); out(`API key removed from the server (key ID ${oldId})`); return 0;
    }
    die("ai-key takes: set or clear");
  },
  // the saved cloud AIs, for admins and viewers: never a key, only its ID
  async "ai-profiles"() {
    // the one-time move of a key saved before 2.2.48 runs under the settings lock, like every other change
    if (ROLE !== "viewer" && !fs.existsSync(PROFF)) { await aiLock(); profMigrate(); }
    const act = inUseProfile();
    for (const o of profLines().map(profParse)) out(`profile: ${[o.id, o.name.replace(/[^A-Za-z0-9 ._()-]/g, "").slice(0, 40), o.p, o.m, o.a || "-", keyId(o.k), o.id === act ? 1 : 0, o.c, o.w].join("\t")}`);
    out(`in_use: ${act || "local"}`); out(`engine: ${aiValue("ASKMYMODEL_AI_ENGINE", "local")}`); return 0;
  },
  async "ai-profile-add"() {
    await aiLock(); profMigrate();
    const o = await profRead();
    if (!o.k) die("give the API key (the last line)");
    const lines = profLines();
    if (lines.length >= 20) die("20 cloud AIs are saved: delete one first");
    if (nameTaken(o.name)) die(`a saved cloud AI is already called ${o.name}`);
    o.id = newProfId(); o.c = nowZ(); o.w = whoSafe();
    profWrite([...lines, profLine(o)]);
    const kid = keyId(o.k); o.k = "";
    aiChange("profile added", `${o.p} ${o.m} key ${kid}`);
    note(`ok ${o.id} ${o.p} ${o.m} (key id ${kid}; key not logged)`);
    out(`saved: ${o.id} (${o.p}, ${o.m}, key ID ${kid}). Use it with: ai-profile-use ${o.id}`); return 0;
  },
  async "ai-profile-edit"(args) {
    if (args.length !== 1 || !PROF_ID_RE.test(args[0])) die("ai-profile-edit takes the saved cloud AI's id (p + 6 letters/digits)");
    await aiLock(); profMigrate();
    const lines = profLines(), i = lines.findIndex(l => l.split("\t")[0] === args[0]);
    if (i < 0) die(`no saved cloud AI ${args[0]}`);
    const old = profParse(lines[i]), o = await profRead();
    if (nameTaken(o.name, old.id)) die(`a saved cloud AI is already called ${o.name}`);
    if (!o.k) { if (aiTarget(old.p, old.a) !== aiTarget(o.p, o.a)) die("another AI or address needs its own key (the last line)"); o.k = old.k; }
    o.id = old.id; o.c = old.c; o.w = old.w;
    // the one in use: tried first and applied (or nothing changes)
    if (inUseProfile() === old.id) await profApply(o);
    lines[i] = profLine(o); profWrite(lines);
    const kid = keyId(o.k); o.k = "";
    aiChange("profile changed", `${o.p} ${o.m} key ${kid}`);
    note(`ok ${o.id} ${o.p} ${o.m} (key id ${kid})`); out(`changed: ${o.id} (${o.p}, ${o.m}, key ID ${kid})`); return 0;
  },
  async "ai-profile-delete"(args) {
    if (args.length !== 1 || !PROF_ID_RE.test(args[0])) die("ai-profile-delete takes the saved cloud AI's id");
    await aiLock(); profMigrate();
    const lines = profLines(), l = lines.find(x => x.split("\t")[0] === args[0]);
    if (!l) die(`no saved cloud AI ${args[0]}`);
    const ok0 = profParse(l).k, kid = keyId(ok0);
    // its key leaves the settings too whenever it is there: in use, or kept while the local AI plans
    const ek = envValue("ASKMYMODEL_AI_API_KEY") || "", ep = envValue("ASKMYMODEL_AI_PROFILE") || "";
    if (inUseProfile() === args[0] || (ek && ek === ok0) || ep === args[0]) {
      if (aiValue("ASKMYMODEL_AI_ENGINE", "local") === "api") await profToLocal();
      else { setEnv("ASKMYMODEL_AI_API_KEY", ""); setEnv("ASKMYMODEL_AI_KEY_FOR", ""); setEnv("ASKMYMODEL_AI_PROFILE", ""); aiChange("key removed", `id ${kid}`); }
    }
    profWrite(lines.filter(x => x !== l));
    aiChange("profile removed", `key ${kid}`);
    note(`ok ${args[0]} (key id ${kid})`); out(`deleted: ${args[0]} (key ID ${kid})`); return 0;
  },
  async "ai-profile-use"(args) {
    if (args.length !== 1 || !PROF_ID_RE.test(args[0])) die("ai-profile-use takes the saved cloud AI's id");
    await aiLock(); profMigrate();
    const l = profLines().find(x => x.split("\t")[0] === args[0]);
    if (!l) die(`no saved cloud AI ${args[0]}`);
    if (inUseProfile() === args[0]) { out(`already in use: ${args[0]}`); return 0; }
    await profApply(profParse(l));
    note(`ok ${args[0]}`); out(`in use: ${args[0]} (${aiValue("ASKMYMODEL_AI_PROVIDER", "groq")}, ${aiValue("ASKMYMODEL_AI_MODEL", "")})`); return 0;
  },
  async "ai-test"() {
    const r = aiTest(); note(`${r.rc === 0 ? "ok" : "failed"} test`); out(r.text); return r.rc === 0 ? 0 : 3;
  },
  async "ai-engine"(args) {
    if (args.length !== 1) die("ai-engine takes one word: local or api");
    const v = args[0]; if (v !== "local" && v !== "api") die("ai-engine is local or api");
    await aiLock();
    const before = aiValue("ASKMYMODEL_AI_ENGINE", "local");
    if (before === v) { out(`already: ${v}`); return 0; }
    if (v === "api") {
      if (!aiValue("ASKMYMODEL_AI_MODEL", "")) die("name the cloud AI and its model first (ai-provider)");
      if (!envValue("ASKMYMODEL_AI_API_KEY")) die("give the cloud AI's API key first (ai-key set)");
      const r = aiTest(); if (r.rc !== 0) die(`the cloud AI did not work, so the local AI stays: ${r.text.slice(0, 300)}`);
    }
    setEnv("ASKMYMODEL_AI_ENGINE", v); await svcRestart(SVC.bridge);
    if (!DRY && !(await aliveLong())) { setEnv("ASKMYMODEL_AI_ENGINE", before); await svcRestart(SVC.bridge); await aliveLong(); die("the AI service did not answer with the new setting: the setting before was put back"); }
    aiChange("switched", v === "api" ? `cloud (${aiValue("ASKMYMODEL_AI_PROVIDER", "groq")} ${aiValue("ASKMYMODEL_AI_MODEL", "")})` : "local");
    note(`ok ${v}`); out(`AI in use: ${v === "api" ? `cloud AI (${aiValue("ASKMYMODEL_AI_PROVIDER", "groq")}, ${aiValue("ASKMYMODEL_AI_MODEL", "")})` : "the local AI on this server"}`);
  },

  async "visual-mode"(args) {
    if (args.length !== 1) die("visual-mode takes one word: stamped or address");
    const v = args[0]; if (v !== "stamped" && v !== "address") die("visual-mode is stamped or address");
    if (visualMode() === v && nonEmpty(VISUALF)) { out(`already: ${v}`); return 0; }
    writeAtomic(VISUALF, `${v}\n`);
    note(`ok ${v}`); out(`visual in use: ${v} (${v === "address" ? "Ask My Model: the address is typed in its Format pane" : "Ask My Model (Service): Prepare visual builds the address in"})`);
  },

  async backup(keepAll) {
    const dir = path.join(BASE, "backups"); const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const f = path.join(dir, `ask-my-model-${stamp}.tar.gz`);
    if (DRY) { out(`would back up config, models and state into ${f}`); return 0; }
    fs.mkdirSync(dir, { recursive: true });
    // (the archive holds the admin key: the backups folder is administrators-only, like secure\)
    // Windows' tar stops when the service replaces a file it is reading, and leaves half an archive: that one
    // is removed (it would push a good one out of the 14 kept) and the backup is made again
    // never who is signed in (state\signins.bin): a backup put back later would sign people in again who were signed out since
    // and the panel's side (people, trusted approval keys, fixed address and token, saved cloud AIs), so a lost server can be made
    // again from one file (restore ... --access)
    const side = fs.mkdtempSync(path.join(dir, ".side-")); fs.mkdirSync(path.join(side, "access"));
    for (const n of ACCESS_FILES) { const x = path.join(SECURE, n); try { if (fs.lstatSync(x).isFile()) fs.copyFileSync(x, path.join(side, "access", n)); } catch { /* not there */ } }
    fs.writeFileSync(path.join(side, "access", "backup-info"), `made ${new Date().toISOString().replace(/\.\d+Z$/, "Z")}\nrelease ${currentRelease()}\n`);
    // written under a name nothing looks for and named when it is whole; never the locks: a restored one kept updates out
    for (const x of fs.readdirSync(dir)) { const y = path.join(dir, x); if (/^\.(ask-my-model-.*\.part|side-.*)$/.test(x) && y !== side && Date.now() - fs.statSync(y).mtimeMs > 7200000) fs.rmSync(y, { recursive: true, force: true }); }
    const part = path.join(dir, `.${path.basename(f)}.part`); let made = false;
    try { for (let i = 0; i < 4 && !made; i++) { if (i) await sleep(1000); made = run(TAR, ["-czf", part, "--exclude", "state/signins.bin*", "--exclude", "config/.*.lock", "-C", BASE, "config", "models", "state", "-C", side, "access"], { timeout: 600000 }).status === 0; if (!made) fs.rmSync(part, { force: true }); } } finally { fs.rmSync(side, { recursive: true, force: true }); }
    if (!made) die("backup failed");
    fs.renameSync(part, f);
    const all = fs.readdirSync(dir).filter(x => /^ask-my-model-.*\.tar\.gz$/.test(x)).map(x => path.join(dir, x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (keepAll !== true) for (const old of all.slice(14)) fs.rmSync(old, { force: true });
    note("ok"); out(f);
  },

  // (after the recovery drill of 29 Dec 2026) put a backup back: read whole and checked before anything is touched, what is there now
  // backed up first, and everything put back as it was when the service doesn't answer. Only at the server's console.
  //   restore <backup file>             settings, report knowledge and pinned questions
  //   restore <backup file> --access    also the panel's people, approval keys, fixed address and saved cloud AIs: a NEW server
  async restore(args) {
    if (ROLE !== "console") die("restore is run at the server, not from the panel");
    if (args.length < 1 || args.length > 2 || (args[1] && args[1] !== "--access")) die("restore takes: <backup file> [--access]");
    const f = path.resolve(args[0]); let access = args[1] === "--access";
    if (!fs.existsSync(f)) die(`no such backup: ${f}`);
    if (DRY) { out(`would restore ${path.basename(f)}${access ? " with the panel's access" : ""}`); return 0; }
    // never beside an update, a "go back" or a change of the settings: the same two locks they take
    opLock(); await aiLock();
    fs.mkdirSync(path.join(BASE, "incoming"), { recursive: true });
    const w = fs.mkdtempSync(path.join(BASE, "incoming", "restore-")), tar = a => spawnSync(TAR, a, { encoding: "utf8", windowsHide: true, timeout: 600000, maxBuffer: 64 << 20 });
    try {
      // (Windows' tar unpacks a damaged archive without a word: the archive's own checksum is checked here first)
      try { require("zlib").gunzipSync(fs.readFileSync(f)); } catch { die("this backup is damaged or no backup: it can't be read to its end. Nothing was changed"); }
      const l = tar(["-tvzf", f]), names = tar(["-tzf", f]);
      if (l.status !== 0 || names.status !== 0) die("this backup is damaged or no backup: it can't be read to its end. Nothing was changed");
      if (l.stdout.split(/\r?\n/).some(x => x && !/^[-d]/.test(x))) die("this file holds links or devices: not an Ask My Model backup. Nothing was changed");
      const all = names.stdout.split(/\r?\n/).filter(Boolean).map(x => x.replace(/\\/g, "/"));
      if (all.some(x => !/^(config|models|state|access)(\/|$)/.test(x) || /(^|\/)\.\.(\/|$)|:/.test(x)) || !all.includes("config/.env")) die("not an Ask My Model backup (config, models, state). Nothing was changed");
      const nu = path.join(w, "new"); fs.mkdirSync(nu); if (tar(["-xzf", f, "-C", nu]).status !== 0) die("the backup could not be unpacked (is the disk full?). Nothing was changed");
      // this server's own folders and services stay: a backup from D:\ brought D:\'s paths, and nothing started
      fs.rmSync(path.join(nu, "config", "services"), { recursive: true, force: true });
      for (const x of fs.readdirSync(path.join(nu, "config"))) if (/^\..*\.lock$/.test(x)) fs.rmSync(path.join(nu, "config", x), { force: true });
      const ef = path.join(nu, "config", ".env"), here = ["ASKMYMODEL_SERVICE_MODELS_DIR", "ASKMYMODEL_LOG_DIR"].map(k => [k, envValue(k)]).filter(x => x[1]);
      fs.writeFileSync(ef, fs.readFileSync(ef, "utf8").split(/\r?\n/).map(t => { const h = here.find(([k]) => new RegExp(`^\\s*(?:export\\s+)?${k}\\s*=`).test(t)); return h ? `${h[0]}=${h[1]}` : t; }).join("\n"));
      for (const x of ["signins.bin", "signins.bin.tmp"]) fs.rmSync(path.join(nu, "state", x), { force: true });   // (never from a backup, whoever made it)
      if (!/^ASKMYMODEL_SERVICE_ACCESS_KEY=./m.test(fs.readFileSync(path.join(nu, "config", ".env"), "utf8"))) die("the settings in this backup are not whole. Nothing was changed");
      if (access && !nonEmpty(path.join(nu, "access", "people"))) { out("this backup has no people list (made before kit 2.2.63): restored without it; connect the first admin with panel-access.ps1"); access = false; }
      const dir = path.join(BASE, "backups"), had = new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
      await ACTIONS_IMPL.backup(true); const before = fs.readdirSync(dir).filter(x => /\.tar\.gz$/.test(x) && !had.has(x)).map(x => path.join(dir, x))[0] || path.join(dir, fs.readdirSync(dir).filter(x => /\.tar\.gz$/.test(x)).sort().pop());
      // unpacked and looked at before the service stops: without it "as it was" deleted the settings of a server with a full disk
      const old = path.join(w, "old"); fs.mkdirSync(old); if (tar(["-xzf", before, "-C", old]).status !== 0 || !nonEmpty(path.join(old, "config", ".env"))) die("there is no room to undo a restore (is the disk full?). Nothing was changed");
      // models and state are the service's own folders: a link it had put there made this write wherever it pointed. Only the link goes
      const noLinks = d => { for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) { const x = path.join(d, e.name); if (fs.lstatSync(x).isSymbolicLink()) { out(`WARNING: removed a link in the service's folder: ${x}`); try { fs.unlinkSync(x); } catch { fs.rmdirSync(x); } } else if (e.isDirectory()) noLinks(x); } };
      const put = from => { for (const d of ["models", "state"]) noLinks(path.join(BASE, d)); for (const d of ["config", "models", "state"]) if (fs.existsSync(path.join(from, d))) fs.cpSync(path.join(from, d), path.join(BASE, d), { recursive: true, force: true }); };
      const undo = async why => { out(`${why}: putting everything back as it was`); await svcStop(SVC.bridge); for (const d of ["models", "state"]) noLinks(path.join(BASE, d));
        // (what only the refused backup brought goes again)
        for (const x of fs.readdirSync(nu, { recursive: true }).map(String)) if (!/^access/.test(x) && fs.statSync(path.join(nu, x)).isFile() && !fs.existsSync(path.join(old, x))) fs.rmSync(path.join(BASE, x), { force: true });
        put(old); await svcStart(SVC.bridge); die(await alive(60) ? "not restored: running as before" : "not restored, and the service does not answer: see the log"); };
      await svcStop(SVC.bridge);
      try { put(nu); } catch (e) { await undo(`the backup could not be put in place (${e.message})`); }
      await svcStart(SVC.bridge); if (!await alive(60)) await undo("the AI service does not answer with these settings");
      out("restored: settings, report knowledge and pinned questions");
      if (access) {
        fs.mkdirSync(SECURE, { recursive: true }); for (const n of ACCESS_FILES) { const x = path.join(nu, "access", n); if (fs.existsSync(x)) writeAtomic(path.join(SECURE, n), fs.readFileSync(x, "utf8")); }
        try { await rebuildAccess(); } catch (e) { out(`WARNING: the panel's access could not be written (${e.message}): connect the first admin with panel-access.ps1`); }
        out(`restored: ${peopleRows().length} people of the panel, their approval keys, the saved cloud AIs`);
        out(`every panel must be given this server's NEW fingerprint (Settings... of the server): ${hostFps().join(" ") || "run panel-access.ps1"}`);
        if (nonEmpty(TOKENF)) out("the fixed address comes back with:  askmymodel-admin.cmd use-fixed-address");
      }
      note("ok");
    } finally { fs.rmSync(w, { recursive: true, force: true }); }
  }
};
// the panel's side of a server, beside the settings (administrators only)
const ACCESS_FILES = ["people", "panel-from", "kit-signers", "fixed-address", "tunnel-token", "web-address", "ai-profiles"];
const currentRelease = () => { try { return path.basename(fs.realpathSync(path.join(BASE, "current"))); } catch { return "unknown"; } };

function lastBackup() {
  try {
    const dir = path.join(BASE, "backups");
    const t = fs.readdirSync(dir).filter(x => /^ask-my-model-.*\.tar\.gz$/.test(x)).map(x => fs.statSync(path.join(dir, x)).mtimeMs);
    return t.length ? new Date(Math.max(...t)).toISOString().replace(/\.\d+Z$/, "Z") : "";
  } catch { return ""; }
}
// the one install.ps1 -Rollback takes: the newest made before the one in use, or else the newest other one
function previousRelease() {
  try {
    const dir = path.join(BASE, "releases"); let now = ""; try { now = path.basename(fs.realpathSync(path.join(BASE, "current"))); } catch { }
    const all = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith(".")).map(d => ({ n: d.name, t: fs.statSync(path.join(dir, d.name)).mtimeMs })).sort((a, b) => b.t - a.t).map(x => x.n);
    const at = all.indexOf(now);
    return printable(at >= 0 && all[at + 1] ? all[at + 1] : all.find(n => n !== now) || "");
  } catch { return ""; }
}
function unitOf(w) {
  if (w === "bridge") return SVC.bridge;
  if (w === "ollama") return SVC.ollama;
  if (w === "tunnel") {
    if (tunnelMode() === "web") die(`this server uses its own web address (no tunnel): restart the web server (${webServer()}) instead if needed`);
    return tunnelMode() === "fixed" && svcState(SVC.named) !== "not-found" ? SVC.named : SVC.quick;
  }
  return die(`unknown service "${w}" (bridge, ollama or tunnel)`);
}
// the named tunnel's own account may read its token (and nothing else in secure\); the bridge's account can't
function grantTokenRead() {
  if (DRY) return;
  run("icacls.exe", [TOKENF, "/grant", `NT SERVICE\\${SVC.named}:(R)`]);
}
function dirSizes(dirs, ms) {
  const until = Date.now() + ms; const outv = {};
  for (const [k, d] of Object.entries(dirs)) {
    let total = 0; const stack = [d]; let done = true;
    while (stack.length) {
      if (Date.now() > until) { done = false; break; }
      const x = stack.pop(); let ents; try { ents = fs.readdirSync(x, { withFileTypes: true }); } catch { continue; }
      for (const e of ents) { const p = path.join(x, e.name); if (e.isSymbolicLink()) continue; if (e.isDirectory()) stack.push(p); else { try { total += fs.statSync(p).size; } catch { } } }
    }
    outv[k] = done && fs.existsSync(d) ? String(total) : "";
  }
  return outv;
}

if (require.main === module) {
  main().then(code => { unlockPeople(); process.exitCode = code || 0; })
    .catch(e => {
      unlockPeople();
      if (e instanceof Stop) { process.stderr.write(`ERROR: ${e.message}\n`); if (e.code === 1) note(`failed: ${e.message}`); process.exitCode = e.code; }
      else { process.stderr.write(`ERROR: ${e.message}\n`); note(`failed: ${e.message}`); process.exitCode = 1; }
    });
}
module.exports = { verifySshSig, fingerprint, withBlock, sshdBlock, keyLine, pickTunnelUrl, versionCmp, URL_RE, MODEL_RE };
