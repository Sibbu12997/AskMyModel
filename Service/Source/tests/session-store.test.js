"use strict";
// Sign-ins kept across a bridge restart (2.2.25): what is written, that it is encrypted, what comes back, and that
// nothing breaks when the file can't be read. The store's own logic with a stand-in cipher everywhere; on Windows also
// the real one (Windows data protection for this account). Run: node session-store.test.js
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createStore, protectSync, unprotectSync, defaultFile } = require("../src/auth/session-store");

let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log(`ok - ${name}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "askmymodel-signins-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
const HOUR = 60 * 60 * 1000;
// (a stand-in cipher: reversible, and not the text itself)
const fake = { protect: async s => Buffer.from(s, "utf8").toString("hex"), unprotect: b => Buffer.from(String(b), "hex").toString("utf8") };
const session = (over = {}) => ({ status: "ok", token: "ACCESS-TOKEN-NEVER-KEPT", tokenExp: Date.now() + HOUR, refreshToken: "RENEWAL-TOKEN-SECRET", signedInAt: Date.now() - HOUR, lastUse: Date.now() - 60000,
  client: "browser-a", caller: "caller-a", user: { name: "Viewer One", upn: "viewer.one@example.com", tenant: "t", key: "t#viewer.one@example.com#oid-1" }, ...over });
const ID1 = "a".repeat(32), ID2 = "b".repeat(32), ID3 = "c".repeat(32), ID4 = "d".repeat(32);

(async () => {
  await t("signed-in sessions are written encrypted, without the access token; waiting sign-ins are not kept", async () => {
    const file = path.join(dir, "one.bin");
    const store = createStore({ file, idleMs: 12 * HOUR, maxMs: 24 * HOUR, ...fake });
    const sessions = new Map([[ID1, session()], [ID2, { status: "pending", deviceCode: "x", lastUse: Date.now(), expiresAt: Date.now() + 1000 }], [ID3, session({ refreshToken: null })]]);
    await store.saveNow(sessions);
    const raw = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(raw, /RENEWAL-TOKEN-SECRET|viewer\.one|ACCESS-TOKEN/, "nothing readable in the file");
    const plain = JSON.parse(fake.unprotect(raw));
    assert.equal(plain.sessions.length, 1, "only the signed-in session with a renewal token");
    assert.doesNotMatch(JSON.stringify(plain), /ACCESS-TOKEN-NEVER-KEPT|deviceCode/);
    assert.equal(plain.sessions[0].client, "browser-a", "the browser it is bound to is kept");
  });

  await t("after a restart the sign-in is back, bound to the same browser, and fetches a fresh token at the first question", async () => {
    const file = path.join(dir, "one.bin");
    const store = createStore({ file, idleMs: 12 * HOUR, maxMs: 24 * HOUR, ...fake });
    const back = new Map();
    assert.equal(store.load(back), 1);
    const s = back.get(ID1);
    assert.equal(s.status, "ok"); assert.equal(s.token, null); assert.equal(s.tokenExp, 0);
    assert.equal(s.refreshToken, "RENEWAL-TOKEN-SECRET"); assert.equal(s.user.key, "t#viewer.one@example.com#oid-1"); assert.equal(s.client, "browser-a");
  });

  await t("a kept sign-in past its limits is not restored (12 hours idle, 24 hours in all)", async () => {
    const file = path.join(dir, "old.bin");
    const store = createStore({ file, idleMs: 12 * HOUR, maxMs: 24 * HOUR, ...fake });
    await store.saveNow(new Map([[ID1, session({ lastUse: Date.now() - 13 * HOUR })], [ID2, session({ signedInAt: Date.now() - 25 * HOUR })], [ID4, session()]]));
    const back = new Map();
    assert.equal(store.load(back), 1);
    assert.deepEqual([...back.keys()], [ID4]);
  });

  await t("sign-out removes it from the file; with nobody signed in the file is gone", async () => {
    const file = path.join(dir, "out.bin");
    const store = createStore({ file, idleMs: 12 * HOUR, maxMs: 24 * HOUR, ...fake });
    const sessions = new Map([[ID1, session()], [ID4, session({ user: { name: "Two", upn: "two@example.com", tenant: "t", key: "t#two#oid-2" } })]]);
    await store.saveNow(sessions);
    sessions.delete(ID1);
    await store.saveNow(sessions);
    assert.deepEqual(JSON.parse(fake.unprotect(fs.readFileSync(file, "utf8"))).sessions.map(s => s.id), [ID4]);
    sessions.clear();
    await store.saveNow(sessions);
    assert.equal(fs.existsSync(file), false);
  });

  await t("a file that can't be read, or isn't ours, is ignored: nobody restored, nothing thrown", async () => {
    const file = path.join(dir, "bad.bin");
    fs.writeFileSync(file, "not a protected file");
    const logged = [];
    const store = createStore({ file, idleMs: 12 * HOUR, maxMs: 24 * HOUR, log: (a, b) => logged.push(b), protect: fake.protect, unprotect: () => { throw new Error("data protection failed"); } });
    const back = new Map();
    assert.equal(store.load(back), 0); assert.equal(back.size, 0); assert.deepEqual(logged, ["sign_ins_not_restored"]);
    // (entries that aren't sessions are skipped)
    fs.writeFileSync(file, await fake.protect(JSON.stringify({ sessions: [{ id: "short", refreshToken: "x", user: { key: "k" } }, { id: ID1, user: { key: "k" } }, null, 7] })));
    const s2 = createStore({ file, idleMs: 12 * HOUR, maxMs: 24 * HOUR, ...fake });
    assert.equal(s2.load(back), 0);
  });

  await t("kept nowhere when switched off, in tests and tools, or outside Service mode", async () => {
    const off = createStore({ file: null, idleMs: 1, maxMs: 1, ...fake });
    assert.equal(off.enabled, false); assert.equal(off.load(new Map()), 0);
    await off.saveNow(new Map([[ID1, session()]]));
    assert.equal(defaultFile({ BRIDGE_DIR: __dirname, DATA_DIR: dir, service: { clientId: "x" } }), null, "this test is not the bridge's server.js");
    assert.equal(defaultFile({ BRIDGE_DIR: __dirname, DATA_DIR: dir, service: null }), null);
  });

  await t("(2.2.67) kept in the folder for saved state, never in the release's own folder when there is one", async () => {
    if (process.platform !== "win32") return;
    const at = { BRIDGE_DIR: "C:\\S\\releases\\a", DATA_DIR: "C:\\S\\releases\\a\\data", service: { clientId: "x" }, main: "C:\\S\\releases\\a\\server.js" };
    assert.equal(defaultFile({ ...at, storeDir: "C:\\S\\state" }), "C:\\S\\state\\signins.bin");
    assert.equal(defaultFile({ ...at, storeDir: "" }), "C:\\S\\releases\\a\\data\\signins.bin", "a PC without such a folder: as before");
    assert.equal(defaultFile({ ...at, storeDir: "C:\\S\\state", keep: false }), null);
  });

  await t("(2.2.67) another release's sign-ins are not taken over: an update or going back signs everyone out", async () => {
    const file = path.join(dir, "home.bin"), opt = { file, idleMs: 12 * HOUR, maxMs: 24 * HOUR, ...fake }, one = () => new Map([[ID1, session()]]), said = [];
    await createStore({ ...opt, home: "release-1" }).saveNow(one());
    const same = new Map(); assert.equal(createStore({ ...opt, home: "release-1" }).load(same), 1, "a plain restart keeps them");
    const next = new Map(); assert.equal(createStore({ ...opt, home: "release-2", log: (...x) => said.push(x) }).load(next), 0);
    assert.equal(next.size, 0); assert.ok(!fs.existsSync(file), "and the file is gone, so going back doesn't find it either"); assert.equal(said[0][1], "sign_ins_not_restored");
    await createStore(opt).saveNow(one()); assert.equal(createStore({ ...opt, home: "release-1" }).load(new Map()), 0, "a file that doesn't say whose it is isn't used");
  });

  if (process.platform === "win32") {
    await t("Windows data protection: what is written can be read back by this account, and is not the text", async () => {
      const text = JSON.stringify({ sessions: [{ id: ID1, refreshToken: "RENEWAL-TOKEN-SECRET", user: { name: "أحمد", key: "k" } }] });
      const blob = protectSync(text);
      assert.doesNotMatch(blob, /RENEWAL-TOKEN-SECRET/);
      assert.equal(unprotectSync(blob), text, "names in any script come back unchanged");
      const file = path.join(dir, "real.bin");
      const store = createStore({ file, idleMs: 12 * HOUR, maxMs: 24 * HOUR });
      await store.saveNow(new Map([[ID1, session()]]));
      assert.doesNotMatch(fs.readFileSync(file, "utf8"), /RENEWAL-TOKEN-SECRET|viewer\.one/);
      const back = new Map();
      assert.equal(createStore({ file, idleMs: 12 * HOUR, maxMs: 24 * HOUR }).load(back), 1);
      assert.equal(back.get(ID1).refreshToken, "RENEWAL-TOKEN-SECRET");
    });
  }
  console.log(`session-store tests: ${passed} passed`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
