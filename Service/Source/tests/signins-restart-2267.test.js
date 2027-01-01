"use strict";
// (2.2.67) The real service, as a Windows server runs it (its own process, a state folder beside the release): the sign-ins are there
// again after a restart, written to the state folder and not into the release, and gone when another release wrote them.
// Before: the file went into the release's data folder, which the service's own account may only read on an installed server.
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path"), net = require("net"), { spawn } = require("child_process");
const { protectSync, unprotectSync } = require("../src/auth/session-store");
if (process.platform !== "win32") { console.log("sign-ins after a restart: Windows only, skipped"); process.exit(0); }
const ROOT = path.join(__dirname, ".."), DIR = fs.mkdtempSync(path.join(os.tmpdir(), "am-signins-")), FILE = path.join(DIR, "signins.bin"), OLD = path.join(ROOT, "data", "signins.bin");
process.on("exit", () => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* temp folder */ } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const ID = "z".repeat(32), was = () => (fs.existsSync(OLD) ? fs.statSync(OLD).mtimeMs : 0);
const put = home => fs.writeFileSync(FILE, protectSync(JSON.stringify({ version: 1, home, sessions: [{ id: ID, refreshToken: "RENEWAL-SECRET", user: { name: "Nora", upn: "nora@example.com", key: "k1" }, signedInAt: Date.now() - 60000, lastUse: Date.now() - 1000, client: "c", caller: "" }] })));
// starts the service, waits until it can be stopped as the Windows service's host stops it, stops it, and gives back what it wrote
const logs = () => fs.readdirSync(DIR).filter(f => /\.log/.test(f)).map(f => fs.readFileSync(path.join(DIR, f), "utf8")).join("\n");
async function run() {
  const port = await freePort(), said = logs().length;
  const c = spawn(process.execPath, [path.join(ROOT, "server.js")], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...process.env, ASKMYMODEL_ENV_FILE: "off", ASKMYMODEL_MODE: "service", ASKMYMODEL_PORT: String(port),
    ASKMYMODEL_SERVICE_CLIENT_ID: "11111111-1111-4111-8111-111111111111", ASKMYMODEL_SERVICE_TENANT_ID: "22222222-2222-4222-8222-222222222222", ASKMYMODEL_SERVICE_ACCESS_KEY: "k".repeat(48), ASKMYMODEL_SERVICE_VIEW_KEY: "v".repeat(48),
    ASKMYMODEL_SUPERVISED: "1", ASKMYMODEL_HOST_STDIN: "1", ASKMYMODEL_EMBED_MODEL: "off", ASKMYMODEL_LOG_DIR: DIR, ASKMYMODEL_SERVICE_MODELS_DIR: path.join(DIR, "models"), ASKMYMODEL_STORE_DIR: DIR } });
  let out = "", code = null; c.stdout.on("data", d => { out += d; }); c.stderr.on("data", d => { out += d; }); const ended = new Promise(r => c.on("exit", x => { code = x; r(); }));
  try {
    for (let i = 0; i < 200 && !/^host_stop_ready\r?$/m.test(out) && code === null; i++) await sleep(100);
    assert.match(out, /^host_stop_ready\r?$/m, out.slice(-800));
    let up = false; for (let i = 0; i < 200 && !up && code === null; i++) { up = await fetch(`http://127.0.0.1:${port}/ping`).then(r => r.ok, () => false); if (!up) await sleep(100); } assert.ok(up, "it answers");
    c.stdin.write("stop\n"); await Promise.race([ended, sleep(10000)]); assert.equal(code, 0, "stopped by itself");
  } finally { if (code === null) c.kill(); }
  return out + logs().slice(said);
}
(async () => {
  fs.mkdirSync(path.join(DIR, "models")); const before = was();
  put(ROOT); let out = await run();
  assert.match(out, /sign_ins_restored count=1/, out.slice(-800)); assert.doesNotMatch(out, /sign_ins_not_saved|RENEWAL-SECRET/);
  let kept = fs.readFileSync(FILE, "utf8"); assert.doesNotMatch(kept, /RENEWAL-SECRET|nora/); kept = JSON.parse(unprotectSync(kept));
  assert.equal(kept.home, ROOT); assert.deepEqual(kept.sessions.map(s => s.id), [ID]); assert.equal(was(), before, "nothing written into the release");
  console.log("ok - after a restart the person is still signed in, kept in the state folder, encrypted");
  assert.match(await run(), /sign_ins_restored count=1/); console.log("ok - and after one more, from the file the service itself wrote");
  put("C:\\another\\release"); out = await run();
  assert.doesNotMatch(out, /sign_ins_restored count=1/); assert.match(out, /sign_ins_not_restored/); assert.ok(!fs.existsSync(FILE));
  console.log("ok - written by another release: everyone signs in again, and the file is gone");
  console.log("sign-ins after a restart: 3 passed"); process.exit(0);
})().catch(e => { console.log(`FAIL - ${e.stack}`); process.exit(1); });
