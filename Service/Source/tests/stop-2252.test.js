"use strict";
// (2.2.52, review) A stop keeps what it promises: the sign-ins on disk are the ones at that moment, also when an older save
// was still running; and under the Windows service (no signals there) the bridge stops when its host asks on its input.
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path"), net = require("net"), { spawn } = require("child_process");
const { createStore } = require("../src/auth/session-store");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "am-stop-"));
process.on("exit", () => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* temp folder */ } });
const id = x => x.repeat(24);   // (a real session id is long)
const S = id => ({ status: "ok", refreshToken: `r-${id}`, user: { upn: id, key: id }, signedInAt: Date.now(), lastUse: Date.now() });
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log(`ok - ${name}`); };
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
(async () => {
  await t("a stop during a save: the newer sign-in is kept and the signed-out one does not come back", async () => {
    const file = path.join(DIR, "a.bin"), opt = { file, idleMs: 1e9, maxMs: 1e9, protect: async x => { await sleep(150); return x; }, unprotect: x => x };
    const store = createStore(opt), m = new Map([[id("a"), S("a")], [id("b"), S("b")]]);
    await store.saveNow(m); m.set(id("c"), S("c")); store.saveSoon(m, 0); await sleep(40); m.delete(id("b")); await store.saveNow(m);
    const back = new Map(); await createStore(opt).load(back);
    assert.deepEqual([...back.keys()].sort(), [id("a"), id("c")]);
  });
  await t("a save that never ends does not hold the stop", async () => {
    const store = createStore({ file: path.join(DIR, "b.bin"), idleMs: 1e9, maxMs: 1e9, protect: () => new Promise(() => {}), unprotect: x => x }), t0 = Date.now();
    await Promise.all([store.saveNow(new Map([["a", S("a")]]), 300), sleep(400)]); assert.ok(Date.now() - t0 < 1500);
  });
  if (process.platform === "win32") await t("the service's host asks on the input: the bridge says it listens, and ends by itself with code 0", async () => {
    const port = await freePort();
    const c = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
      env: { ...process.env, ASKMYMODEL_ENV_FILE: "off", ASKMYMODEL_MODE: "desktop", ASKMYMODEL_PORT: String(port), ASKMYMODEL_SUPERVISED: "1", ASKMYMODEL_HOST_STDIN: "1", ASKMYMODEL_LOG_DIR: DIR, ASKMYMODEL_STORE_DIR: DIR } });
    let out = "", code = null; c.stdout.on("data", d => { out += d; }); c.stderr.on("data", () => {}); const ended = new Promise(r => c.on("exit", x => { code = x; r(); }));
    try {
      for (let i = 0; i < 150 && !/^host_stop_ready\r?$/m.test(out) && code === null; i++) await sleep(100);
      assert.match(out, /^host_stop_ready\r?$/m); assert.equal(code, null);
      c.stdin.write("\uFEFFstop\n")   /* as Windows writes it on a UTF-8 server */; await Promise.race([ended, sleep(8000)]); assert.equal(code, 0);
    } finally { if (code === null) c.kill(); }
  });
  else console.log("skip - host stdin stop handshake: Windows only");
  console.log(`stop tests: ${passed} passed`); process.exit(0);
})().catch(e => { console.log(`FAIL - ${e.stack}`); process.exit(1); });
