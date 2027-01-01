"use strict";
// Sign-ins that survive a bridge restart (2.2.25, the owner's decision of 26 Nov 2026: the Server Panel restarts a
// bridge that stopped, and viewers must not be asked to sign in again because of it).
//
// What is kept: for each signed-in viewer, the session id their visual holds, who they are, when they signed in and
// last asked, the browser the session is bound to, and the renewal (refresh) token Microsoft gave. Never the Power BI
// access token: a fresh one is fetched with the renewal token at the viewer's next question.
// How it is kept: one file in the folder for saved state (2.2.67: ASKMYMODEL_STORE_DIR; before, the data folder of the release, which an
// installed Windows server's service account may only read, so nothing was ever kept there), encrypted with Windows' own data protection (DPAPI) for the
// Windows account the bridge runs as: another account on this PC, or the file copied to another PC, cannot read it.
// The limits are unchanged: a sign-in still ends after 12 hours without a question and 24 hours in all, sign-out and
// "sign everyone out" remove it from the file too, and a session still works only from the browser that started it.
// Off with ASKMYMODEL_KEEP_SIGNINS=off (then a restart signs everyone out, as before). Windows only; Service mode only.
// A file that can't be read (another account, damaged) is ignored: viewers sign in again, nothing else breaks.
// Only the release that wrote the file uses it (`home`): after an update or "Go back" everyone signs in again, because the release
// before can't know who was signed out in between. Backups leave the file out for the same reason (askmymodel-admin.js).
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const PS_PROTECT = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); " +
  "[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser))";
const PS_UNPROTECT = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); " +
  "[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser))";
const PS_ARGS = script => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script];
const powershell = () => path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

function protectSync(text) {
  const r = cp.spawnSync(powershell(), PS_ARGS(PS_PROTECT), { input: Buffer.from(text, "utf8").toString("base64"), encoding: "utf8", windowsHide: true, timeout: 20000 });
  if (r.status !== 0 || !r.stdout.trim()) throw new Error("data protection failed");
  return r.stdout.trim();
}
function unprotectSync(blob) {
  const r = cp.spawnSync(powershell(), PS_ARGS(PS_UNPROTECT), { input: String(blob).trim(), encoding: "utf8", windowsHide: true, timeout: 20000 });
  if (r.status !== 0 || !r.stdout.trim()) throw new Error("data protection failed");
  return Buffer.from(r.stdout.trim(), "base64").toString("utf8");
}
function protectAsync(text) {
  return new Promise((resolve, reject) => {
    const child = cp.execFile(powershell(), PS_ARGS(PS_PROTECT), { encoding: "utf8", windowsHide: true, timeout: 20000 }, (err, stdout) => {
      if (err || !String(stdout).trim()) reject(new Error("data protection failed")); else resolve(String(stdout).trim());
    });
    child.stdin.end(Buffer.from(text, "utf8").toString("base64"));
  });
}

// file: where to keep them (null = keep nothing). idleMs / maxMs: the sign-in limits (a kept sign-in past them is dropped).
function createStore({ file, idleMs, maxMs, home = "", log = () => {}, protect = protectAsync, unprotect = unprotectSync, salt = null } = {}) {
  let timer = null, writing = false, again = false, lastSaved = 0;
  const kept = sessions => [...sessions].filter(([, s]) => s && s.status === "ok" && s.refreshToken && s.user)
    .map(([id, s]) => ({ id, refreshToken: s.refreshToken, user: s.user, signedInAt: s.signedInAt || 0, lastUse: s.lastUse || 0, client: s.client || "", caller: s.caller || "" }));
  const alive = s => Date.now() - (s.lastUse || 0) <= idleMs && (!s.signedInAt || Date.now() - s.signedInAt <= maxMs);

  // At start: the kept sign-ins that are still within their limits. Returns how many were restored.
  function load(sessions) {
    if (!file) return 0;
    let n = 0;
    try {
      if (!fs.existsSync(file)) return 0;
      const j = JSON.parse(unprotect(fs.readFileSync(file, "utf8")));
      if (home && j?.home !== home) { fs.rmSync(file, { force: true }); log("auth", "sign_ins_not_restored", { reason: "written by another release" }); return 0; }
      for (const s of Array.isArray(j?.sessions) ? j.sessions : []) {
        if (!s || typeof s.id !== "string" || s.id.length < 20 || typeof s.refreshToken !== "string" || !s.refreshToken || !s.user || typeof s.user.key !== "string" || !alive(s) || sessions.has(s.id)) continue;
        // (no access token is kept: tokenExp 0 makes the first question fetch one with the renewal token)
        sessions.set(s.id, { status: "ok", token: null, tokenExp: 0, refreshToken: s.refreshToken, user: s.user, signedInAt: Number(s.signedInAt) || Date.now(), lastUse: Number(s.lastUse) || Date.now(), client: String(s.client || ""), caller: String(s.caller || "") });
        n++;
      }
      if (n && salt && typeof j.salt === "string") salt.use(j.salt);   // (2.2.52) the browsers they are bound to are recognised again
      lastSaved = Date.now();
      log("auth", "sign_ins_restored", { count: n });
    } catch (e) { log("auth", "sign_ins_not_restored", { reason: e.message }); }
    return n;
  }
  function write(sessions) {
    if (!file) return Promise.resolve();
    if (writing) { again = true; return writing; }
    writing = put(sessions).finally(() => { writing = null; if (again) { again = false; saveSoon(sessions); } });
    return writing;
  }
  // (2.2.52, review) at a stop: a save already running holds an older list, so it is waited for and the list as it is now is
  // written after it (a sign-out in between came back); at most limitMs, so a stop always ends
  async function saveNow(sessions, limitMs = 4000) {
    if (!file) return;
    if (timer) { clearTimeout(timer); timer = null; }
    const all = (async () => { if (writing) await writing; again = false; await write(sessions); })();
    await Promise.race([all, new Promise(r => { setTimeout(r, limitMs).unref?.(); })]);
  }
  let failed = 0;
  async function put(sessions) {
    try {
      const list = kept(sessions);
      if (!list.length) { if (fs.existsSync(file)) fs.unlinkSync(file); }
      else {
        const blob = await protect(JSON.stringify({ version: 1, savedAt: new Date().toISOString(), ...(home ? { home } : {}), ...(salt ? { salt: salt.text() } : {}), sessions: list }));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, blob, { mode: 0o600 });
        fs.renameSync(`${file}.tmp`, file);
      }
      lastSaved = Date.now(); failed = 0;
    } catch (e) {
      log("auth", "sign_ins_not_saved", { reason: e.message });
      // (2.2.68, audit: a sign-out whose one write failed was back after a restart) tried again until it is written
      // (by the one timer every save uses: a file that can't be written for hours is tried once a minute, not by a timer for each question)
      lastSaved = Date.now();
      if (!timer) saveSoon(sessions, [1000, 5000, 30000, 60000][Math.min(failed++, 3)]);
    }
  }
  // After a sign-in, a renewal, a sign-out: written shortly after (several changes together are one write).
  function saveSoon(sessions, delayMs = 1500) {
    if (!file) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void write(sessions); }, delayMs);
    timer.unref?.();
  }
  // A question was asked: the "last asked" time is written at most every 10 minutes.
  function touched(sessions) { if (file && Date.now() - lastSaved > 10 * 60 * 1000) saveSoon(sessions); }
  return { load, saveSoon, saveNow, touched, enabled: Boolean(file) };
}

// Where the running bridge keeps them: the folder for saved state (without one, its data folder), in Service mode on Windows (never in
// tests or tools).
function defaultFile({ BRIDGE_DIR, DATA_DIR, service, keep = true, storeDir = process.env.ASKMYMODEL_STORE_DIR, main = require.main?.filename }) {
  if (!keep) return null;   // (ASKMYMODEL_KEEP_SIGNINS=off, read by config.js)
  if (process.platform !== "win32" || !service) return null;
  if (main !== path.join(BRIDGE_DIR, "server.js")) return null;
  return path.join(storeDir || DATA_DIR, "signins.bin");
}

module.exports = { createStore, defaultFile, protectSync, unprotectSync };
