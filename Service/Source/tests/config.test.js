"use strict";
// Run: node tests\config.test.js - the settings (src\config\config.js, env-file.js, paths.js, scripts\check-config.js):
// each bridge reads its OWN
// .env (never the current folder's, never the other bridge's), values are checked, and secrets are never shown.
// Every case runs the real files, copied into throwaway "bridge" folders, in a separate node process started
// from another folder; nothing here reads or changes this folder's own .env.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseEnv } = require("../src/config/env-file");

let passed = 0;
// the least a Service bridge needs (1.24): the app registration viewers sign in through
const SVC = "ASKMYMODEL_MODE=service\nASKMYMODEL_SERVICE_CLIENT_ID=c1c1c1c1-0000-4000-8000-000000000002\nASKMYMODEL_SERVICE_TENANT_ID=7e7e7e7e-0000-4000-8000-000000000001\n";
const t = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), "askmymodel-cfg-"));
const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "askmymodel-cwd-"));   // the folder commands are started from
// a fresh bridge folder holding the real settings files, an optional .env (and, to test the refusal, an old service-config.json)
let n = 0;
const ROOT = path.join(__dirname, "..");
const CHECK = path.join("scripts", "check-config.js");
const configIn = dir => path.join(dir, "src", "config", "config.js");
function bridge({ env = null, service = null, name = `b${++n}` } = {}) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  // the same layout as a real bridge folder: src\config\ and scripts\
  fs.mkdirSync(path.join(dir, "src", "config"), { recursive: true }); fs.mkdirSync(path.join(dir, "scripts"));
  for (const f of ["config.js", "env-file.js", "paths.js", "hints.js"]) fs.copyFileSync(path.join(ROOT, "src", "config", f), path.join(dir, "src", "config", f));
  fs.copyFileSync(path.join(ROOT, "scripts", "check-config.js"), path.join(dir, CHECK));
  if (env !== null) fs.writeFileSync(path.join(dir, ".env"), env);
  if (service) fs.writeFileSync(path.join(dir, "service-config.json"), JSON.stringify(service));
  return dir;
}
// the process environment the children get: none of this machine's ASKMYMODEL_* settings
const cleanEnv = extra => {
  const e = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^ASKMYMODEL_/.test(k)));
  return { ...e, ...extra };
};
// loads <dir>/src/config/config.js from another folder and returns what it exported (as JSON), or the failure
const SHOW = "const c = require(process.argv[1]); process.stdout.write(JSON.stringify({ CONFIG: c.CONFIG, ENV: c.ENV, LOG_DIR: c.LOG_DIR, describe: c.describeConfig(), envSeen: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^ASKMYMODEL_/.test(k))) }))";
function load(dir, extra = {}) {
  const r = spawnSync(process.execPath, ["-e", SHOW, configIn(dir)], { cwd: elsewhere, env: cleanEnv(extra), encoding: "utf8" });
  return r.status === 0 ? { ok: true, ...JSON.parse(r.stdout) } : { ok: false, status: r.status, err: r.stderr };
}
const run = (dir, file, args = [], extra = {}) => spawnSync(process.execPath, [path.join(dir, file), ...args], { cwd: elsewhere, env: cleanEnv(extra), encoding: "utf8" });

try {
  t(".env lines: comments, blank lines, export, quotes, comments after a value, a repeated name, a bad line", () => {
    const { values, problems } = parseEnv("\uFEFF# a comment\n\nexport A=1\nB = two words  # note\nC=\"has # inside\"\nD='x y'\nE=\nB=last\nnot a setting\nF=\"open\n");
    assert.deepEqual(values, { A: "1", B: "last", C: "has # inside", D: "x y", E: "" });
    assert.equal(problems.length, 3);
    assert.match(problems.join("|"), /B is set twice/); assert.match(problems.join("|"), /line 9: not in the form/); assert.match(problems.join("|"), /F has an opening "/);
  });

  t("no .env: the documented defaults (the behaviour before .env files)", () => {
    const r = load(bridge());
    assert.ok(r.ok, r.err);
    const c = r.CONFIG;
    assert.deepEqual([c.mode, c.port, c.ollamaUrl, c.ollamaModel, c.numCtx, c.plannerTimeoutMs, c.repairTimeoutMs, c.daxTimeoutMs, c.requestBudgetMs, c.maxRows, c.autoModel, c.debug, c.logContent],
      ["desktop", 3210, "http://127.0.0.1:11434", "qwen2.5:3b-instruct", 4096, 75000, 30000, 45000, 115000, 5000, true, false, "full"]);
    assert.equal(r.ENV.exists, false);
  });

  t("a .env sets the port, model, address, folders, limits and switches; numbers and true/false are typed", () => {
    const dir = bridge({ env: "ASKMYMODEL_PORT=3310\nASKMYMODEL_OLLAMA_MODEL=qwen2.5-coder:3b\nASKMYMODEL_OLLAMA_URL=http://10.0.0.5:11434/\nASKMYMODEL_PLANNER_TIMEOUT_MS=90000\nASKMYMODEL_NUM_CTX=8192\nASKMYMODEL_DEBUG=false\nASKMYMODEL_AUTO_MODEL=off\nASKMYMODEL_LEARN_FROM_RATINGS=yes\nASKMYMODEL_LOG_DIR=data/logs\n" });
    const r = load(dir);
    assert.ok(r.ok, r.err);
    const c = r.CONFIG;
    assert.deepEqual([c.port, c.ollamaModel, c.ollamaUrl, c.plannerTimeoutMs, c.numCtx], [3310, "qwen2.5-coder:3b", "http://10.0.0.5:11434", 90000, 8192]);
    assert.equal(c.debug, false, "\"false\" is false, never true");
    assert.equal(c.autoModel, false);
    assert.equal(c.learnFromRatings, true);
    assert.equal(r.LOG_DIR, path.join(dir, "data", "logs"), "a relative folder is the bridge's own, not the folder the command was started from");
    assert.equal(r.describe.find(s => s.name === "ASKMYMODEL_PORT").source, ".env");
    assert.equal(r.describe.find(s => s.name === "ASKMYMODEL_REPAIR_TIMEOUT_MS").source, "default");
  });

  t("wrong ports, numbers, true/false, addresses and choices stop the start, each setting named, its value not repeated", () => {
    const dir = bridge({ env: "ASKMYMODEL_PORT=70000\nASKMYMODEL_MAX_ROWS=lots\nASKMYMODEL_DEBUG=maybe\nASKMYMODEL_OLLAMA_URL=127.0.0.1:11434\nASKMYMODEL_PLAN_SCHEMA=loose\nASKMYMODEL_KEEP_WARM_MIN=-1\nASKMYMODEL_PBI_API_URL=http://api.powerbi.com/v1.0/myorg\nASKMYMODEL_PBI_RESOURCE=https://x.example/a;rm\n" });
    const r = load(dir);
    assert.equal(r.ok, false);
    for (const [k, why] of [["ASKMYMODEL_PORT", /from 1 to 65535/], ["ASKMYMODEL_MAX_ROWS", /whole number/], ["ASKMYMODEL_DEBUG", /true or false/], ["ASKMYMODEL_OLLAMA_URL", /must be a full address such as http/],
      ["ASKMYMODEL_PLAN_SCHEMA", /one of: repair, shape, strict, off/], ["ASKMYMODEL_KEEP_WARM_MIN", /from 0/], ["ASKMYMODEL_PBI_API_URL", /https:\/\//], ["ASKMYMODEL_PBI_RESOURCE", /only contain/]]) {
      assert.match(r.err, new RegExp(`${k} [^\\n]*${why.source}`), k);
    }
    assert.doesNotMatch(r.err, /lots|maybe|70000|loose/, "the values themselves are not echoed");
    assert.match(r.err, new RegExp(`Fix these in ${path.join(dir, ".env").replace(/[\\.]/g, "\\$&")}`));
  });

  t("the bridge itself stops with the reason and no stack trace; tools get an error to show", () => {
    const dir = bridge({ env: "ASKMYMODEL_PORT=abc\n" });
    fs.writeFileSync(path.join(dir, "server.js"), "require('./src/config/config'); console.log('started');");
    const r = run(dir, "server.js");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ASKMYMODEL_PORT must be a whole number/);
    assert.doesNotMatch(r.stdout + r.stderr, /started|at Object\.|node:internal/);
    const c = run(dir, CHECK);
    assert.equal(c.status, 1); assert.match(c.stdout, /FIX {3}Ask My Model settings are not valid/);
  });

  t("an empty value means the default; a value wrongly set in the environment is said to come from there", () => {
    const r = load(bridge({ env: "ASKMYMODEL_PORT=\nASKMYMODEL_OLLAMA_MODEL=\n" }));
    assert.ok(r.ok, r.err);
    assert.deepEqual([r.CONFIG.port, r.CONFIG.ollamaModel], [3210, "qwen2.5:3b-instruct"]);
    const bad = load(bridge(), { ASKMYMODEL_NUM_CTX: "big" });
    assert.match(bad.err, /ASKMYMODEL_NUM_CTX must be a whole number[^\n]*comes from an environment variable, not from \.env/);
  });

  t("an environment variable wins over .env (and is reported as such); ASKMYMODEL_ENV_FILE=off skips the file", () => {
    const dir = bridge({ env: "ASKMYMODEL_PORT=3310\nASKMYMODEL_OLLAMA_MODEL=from-file\n" });
    const r = load(dir, { ASKMYMODEL_PORT: "3400" });
    assert.equal(r.CONFIG.port, 3400);
    assert.equal(r.CONFIG.ollamaModel, "from-file");
    assert.deepEqual(r.ENV.shadowed, ["ASKMYMODEL_PORT"]);
    assert.equal(r.describe.find(s => s.name === "ASKMYMODEL_PORT").source, "environment");
    const off = load(dir, { ASKMYMODEL_ENV_FILE: "off" });
    assert.deepEqual([off.CONFIG.port, off.CONFIG.ollamaModel, off.ENV.skipped], [3210, "qwen2.5:3b-instruct", true]);
  });

  t("two bridges side by side: each reads its own .env, whichever folder it is started from; nothing crosses over", () => {
    const local = bridge({ name: "LocalBridge", env: "ASKMYMODEL_OLLAMA_MODEL=qwen2.5-coder:3b\nASKMYMODEL_DEBUG=true\n" });
    const svc = bridge({ name: path.join("ServiceTest", "Bridge"), env: `${SVC}ASKMYMODEL_SERVICE_ACCESS_KEY=abcdefghijklmnopqrstuvwxyz0123\n` });
    const a = load(local), b = load(svc);
    assert.ok(a.ok && b.ok, a.err || b.err);
    assert.deepEqual([a.CONFIG.mode, a.CONFIG.port, a.CONFIG.ollamaModel, a.CONFIG.debug], ["desktop", 3210, "qwen2.5-coder:3b", true]);
    assert.deepEqual([b.CONFIG.mode, b.CONFIG.port, b.CONFIG.ollamaModel, b.CONFIG.debug], ["service", 3220, "qwen2.5:3b-instruct", false]);
    assert.equal(b.envSeen.ASKMYMODEL_DEBUG, undefined, "the Local bridge's settings are not in the Service bridge's process");
    assert.equal(a.envSeen.ASKMYMODEL_SERVICE_ACCESS_KEY, undefined, "the Service bridge's key is not in the Local bridge's process");
    // started from inside the OTHER bridge's folder: still its own settings
    const fromOther = spawnSync(process.execPath, ["-e", SHOW, configIn(local)], { cwd: svc, env: cleanEnv(), encoding: "utf8" });
    assert.equal(JSON.parse(fromOther.stdout).CONFIG.mode, "desktop");
    // each bridge is self-contained (3 Nov 2026): no other bridge's folder unless one is set
    assert.equal(JSON.parse(fromOther.stdout).CONFIG.peerBridgeDir, null);
    assert.equal(b.CONFIG.peerBridgeDir, null);
    assert.equal(b.CONFIG.service.modelsFolder, path.join(svc, "models"));
  });

  t("Service mode from .env alone: the access key is required to be long, made once when missing, saved to .env, never shown", () => {
    const short = load(bridge({ env: `${SVC}ASKMYMODEL_SERVICE_ACCESS_KEY=short-key-123\n` }));
    assert.match(short.err, /ASKMYMODEL_SERVICE_ACCESS_KEY must be at least 24 characters/);
    assert.doesNotMatch(short.err, /short-key-123/);
    const dir = bridge({ env: SVC });
    const first = load(dir);
    assert.ok(first.ok, first.err);
    const saved = fs.readFileSync(path.join(dir, ".env"), "utf8").match(/^ASKMYMODEL_SERVICE_ACCESS_KEY=(\S+)$/m);
    assert.ok(saved && saved[1].length >= 24, "made and saved in this bridge's .env");
    assert.equal(first.CONFIG.service.accessKey, saved[1]);
    assert.equal(load(dir).CONFIG.service.accessKey, saved[1], "the same key on the next start");
    const out = run(dir, CHECK);
    assert.equal(out.status, 0, out.stdout);
    assert.ok(!out.stdout.includes(saved[1]), "check-config never prints the key");
    assert.match(out.stdout, /ASKMYMODEL_SERVICE_ACCESS_KEY\s+\(set, \d+ characters\)/);
    assert.equal(run(dir, CHECK, ["--get", "accessKey"]).status, 2);
    assert.equal(run(dir, CHECK, ["--get", "port"]).stdout.trim(), "3220");
  });

  t("Service mode fails securely at start: sign-in can't be off, the app registration and tenant are required GUIDs, lists and addresses are checked", () => {
    const K = "ASKMYMODEL_SERVICE_ACCESS_KEY=abcdefghijklmnopqrstuvwxyz0123\n";
    const none = load(bridge({ env: `ASKMYMODEL_MODE=service\n${K}` }));
    assert.match(none.err, /ASKMYMODEL_SERVICE_CLIENT_ID is required/); assert.match(none.err, /ASKMYMODEL_SERVICE_TENANT_ID is required/);
    assert.match(load(bridge({ env: `${SVC.replace(/TENANT_ID=.*\n/, "TENANT_ID=organizations\n")}${K}` })).err, /ASKMYMODEL_SERVICE_TENANT_ID is required/, "any organisation: refused");
    assert.match(load(bridge({ env: `${SVC.replace(/CLIENT_ID=.*\n/, "CLIENT_ID=my-app\n")}${K}` })).err, /CLIENT_ID must be the app registration's Application \(client\) ID/);
    const off = load(bridge({ env: `${SVC}${K}ASKMYMODEL_SERVICE_PER_USER_SIGN_IN=false\n` }));
    assert.match(off.err, /ASKMYMODEL_SERVICE_PER_USER_SIGN_IN can't be false: every question runs as the viewer/);
    assert.match(load(bridge({ env: `${SVC}${K}ASKMYMODEL_SERVICE_ALLOWED_REPORTS=a0a0a0a0-0000-4000-8000-0000000000a1, Sales report\n` })).err, /ALLOWED_REPORTS must list report ids/);
    assert.match(load(bridge({ env: `${SVC}${K}ASKMYMODEL_PUBLIC_URL=http://old-tunnel.trycloudflare.com\n` })).err, /ASKMYMODEL_PUBLIC_URL must start with https:\/\//);
    const ok = load(bridge({ env: `${SVC}${K}ASKMYMODEL_PUBLIC_URL=https://new-tunnel.trycloudflare.com/\nASKMYMODEL_SERVICE_ALLOWED_REPORTS=A0A0A0A0-0000-4000-8000-0000000000A1\n` }));
    assert.ok(ok.ok, ok.err);
    assert.deepEqual([ok.CONFIG.service.perUserSignIn, ok.CONFIG.service.publicUrl, ok.CONFIG.service.allowedReports], [true, "https://new-tunnel.trycloudflare.com", ["a0a0a0a0-0000-4000-8000-0000000000a1"]]);
    // a report's model named by the administrator (viewers without a workspace role): ids checked, name kept
    assert.match(load(bridge({ env: `${SVC}${K}ASKMYMODEL_SERVICE_REPORT_MODELS=a0a0a0a0-0000-4000-8000-0000000000a1:Sales model\n` })).err, /REPORT_MODELS each entry is <report id>:<model id>/);
    const pin = load(bridge({ env: `${SVC}${K}ASKMYMODEL_SERVICE_REPORT_MODELS=A0A0A0A0-0000-4000-8000-0000000000A1:b0b0b0b0-0000-4000-8000-0000000000b1:Sales: the sales report\n` }));
    assert.ok(pin.ok, pin.err);
    assert.deepEqual(pin.CONFIG.service.reportModels, { "a0a0a0a0-0000-4000-8000-0000000000a1": { datasetId: "b0b0b0b0-0000-4000-8000-0000000000b1", name: "Sales: the sales report" } });
  });

  t("settings of earlier versions are said at start, not silently half used (no default model any more)", () => {
    const dir = bridge({ env: `${SVC}ASKMYMODEL_SERVICE_ACCESS_KEY=abcdefghijklmnopqrstuvwxyz0123\nASKMYMODEL_SERVICE_WORKSPACE_ID=ws\nASKMYMODEL_SERVICE_DATASET_ID=ds\nASKMYMODEL_SERVICE_AUTO_DETECT_MODEL=true\nASKMYMODEL_SERVICE_PER_USER_SIGN_IN=true\n` });
    const r = spawnSync(process.execPath, ["-e", "const c = require(process.argv[1]); process.stdout.write(JSON.stringify({ notices: c.CONFIG_NOTICES, svc: c.CONFIG.service }))", configIn(dir)], { cwd: elsewhere, env: cleanEnv(), encoding: "utf8" });
    const j = JSON.parse(r.stdout);
    assert.equal(j.notices.length, 3, j.notices.join("\n"));
    assert.match(j.notices.join("\n"), /ASKMYMODEL_SERVICE_WORKSPACE_ID is no longer used \(there is no default model/);
    assert.match(j.notices.join("\n"), /ASKMYMODEL_SERVICE_AUTO_DETECT_MODEL is no longer used/);
    assert.equal(j.svc.workspaceId, undefined); assert.equal(j.svc.datasetId, undefined); assert.equal(j.svc.autoDetectModel, undefined);
  });

  t("Service settings: the whole list from .env, typed; a service-config.json left in the folder stops the start", () => {
    const dir = bridge({ env: `${SVC}ASKMYMODEL_PORT=3230\n` +
      "ASKMYMODEL_SERVICE_ACCESS_KEY=abcdefghijklmnopqrstuvwxyz0123\nASKMYMODEL_SERVICE_ALLOWED_ORIGINS=https://app.powerbi.com, null\n" +
      "ASKMYMODEL_SERVICE_SESSION_BINDING=ip+agent\nASKMYMODEL_SERVICE_SIGN_IN_CODE_MINUTES=4\nASKMYMODEL_SERVICE_TRUSTED_PROXY=forwarded\nASKMYMODEL_SERVICE_REQUESTS_PER_MINUTE=20\n" +
      "ASKMYMODEL_SERVICE_TEST_REPORT_LINK=https://app.powerbi.com/groups/g/reports/r\nASKMYMODEL_PUBLIC_URL=\"https://abc-def.trycloudflare.com\"\n" });
    const r = load(dir);
    assert.ok(r.ok, r.err);
    const s = r.CONFIG.service;
    assert.deepEqual([r.CONFIG.mode, r.CONFIG.port, s.perUserSignIn, s.allowedOrigins, s.sessionBinding, s.signInCodeMinutes, s.trustedProxy, s.requestsPerMinute, s.testReportLink, s.publicUrl, s.allowedReports],
      ["service", 3230, true, ["https://app.powerbi.com", "null"], "ip+agent", 4, "forwarded", 20, "https://app.powerbi.com/groups/g/reports/r", "https://abc-def.trycloudflare.com", []]);
    assert.equal(r.CONFIG.logContent, "redacted", "the Service bridge logs redacted questions by default");
    // the old file is never read, and never silently ignored either
    fs.writeFileSync(path.join(dir, "service-config.json"), JSON.stringify({ accessKey: "very-secret-value-0123456789", port: 9999 }));
    const old = load(dir);
    assert.match(old.err, /service-config\.json is no longer read: its settings belong in \.env/);
    assert.doesNotMatch(old.err, /very-secret-value/);
    assert.match(load(bridge({ service: { port: 1 } })).err, /service-config\.json is no longer read/, "also in a desktop folder");
  });

  t("check-config --live: the AI address and the port are tried (nothing listening -> said, exit 1)", () => {
    const dir = bridge({ env: "ASKMYMODEL_OLLAMA_URL=http://127.0.0.1:9\n" });
    const r = run(dir, CHECK, ["--live"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /FIX {3}Ollama not reachable at http:\/\/127\.0\.0\.1:9/);
    assert.match(r.stdout, /port 3210(?: is free|: an Ask My Model bridge| is used by another program)/);
  });

  t("the shipped templates are valid, list only real settings, and hold no secret", () => {
    const known = new Set(require("../src/config/config").describeConfig().map(s => s.name).concat(["ASKMYMODEL_MODE", "ASKMYMODEL_ADOMD_DLL", "ASKMYMODEL_SERVICE_ACCESS_KEY", "ASKMYMODEL_AS_PORT"]));
    // (every ASKMYMODEL_ setting config.js can read, from its source, as written or minified)
    const src = fs.readFileSync(path.join(ROOT, "src", "config", "config.js"), "utf8");
    for (const m of src.matchAll(/"(ASKMYMODEL_[A-Z_]+)"|[{,\s](ASKMYMODEL_[A-Z_]+):\s*"/g)) known.add(m[1] || m[2]);
    for (const f of [".env.example", "service.env.example"]) {
      const text = fs.readFileSync(path.join(ROOT, f), "utf8");
      const { values, problems } = parseEnv(text);
      assert.deepEqual(problems, [], f);
      const named = [...text.matchAll(/^#?\s*(ASKMYMODEL_[A-Z_]+)=/gm)].map(m => m[1]);
      // (a retired setting is still read, and said to be no longer used)
      for (const k of named) assert.ok(known.has(k), `${f}: ${k} is not a setting the bridge reads`);
      assert.ok(!values.ASKMYMODEL_SERVICE_ACCESS_KEY, `${f}: no access key`);
      assert.doesNotMatch(text, /^ASKMYMODEL_SERVICE_(CLIENT|TENANT|WORKSPACE|DATASET)_ID=[0-9a-f]{8}-/m, `${f}: no real ids`);
      // a template, used as it is, gives a bridge that starts
      const dir = bridge({ env: text });
      const r = load(dir);
      if (f === ".env.example") assert.ok(r.ok && r.CONFIG.mode === "desktop", r.err);
      else assert.match(r.err || "", /ASKMYMODEL_SERVICE_CLIENT_ID is required/, "the Service template asks for the app registration before it starts");
    }
  });
  t("the keeper does not pass on what it read from .env: the bridge reads .env itself, so an edit is never hidden", () => {
    // (only the Local bridge has a keeper; the Service bridge is started in its own window)
    if (!fs.existsSync(path.join(ROOT, "bridge-supervisor.js"))) return;
    const src = fs.readFileSync(path.join(ROOT, "bridge-supervisor.js"), "utf8");
    assert.match(src, /for \(const k of ENV\.loaded\) delete e\[k\]/);
    assert.match(src, /env: childEnv\(\)/);
  });

  t("one source per setting: no other module reads a ASKMYMODEL_ setting or repeats an address, port or model default", () => {
    // (process switches set by the bridge itself or by tests, not settings: the keeper's child flag, test folders, test poll speed, e2e target)
    const INTERNAL = new Set(["ASKMYMODEL_SUPERVISED", "ASKMYMODEL_HOST_STDIN", "ASKMYMODEL_STORE_DIR", "ASKMYMODEL_AUTH_MIN_POLL_S", "ASKMYMODEL_BRIDGE", "ASKMYMODEL_ENV_FILE"]);
    // (all the bridge's code, the keeper, the scripts and the test tools; not the tests themselves)
    const { codeFiles } = require("../src/config/paths");
    const files = codeFiles().concat(["bridge-supervisor.js", "tests/e2e-test.js"].filter(f => fs.existsSync(path.join(ROOT, f))), fs.readdirSync(path.join(ROOT, "scripts")).filter(x => x.endsWith(".js")).map(x => `scripts/${x}`))
      .filter(f => !["src/config/config.js", "src/config/env-file.js"].includes(f));
    assert.ok(files.length > 50 && files.includes("src/planner/vocabulary.js") && files.includes("scripts/check-service.js"), "the code is found");
    for (const f of files) {
      const code = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n").filter(l => !/^\s*(\/\/|\*)/.test(l)).join("\n");
      for (const m of code.matchAll(/process\.env(?:\.|\[")(ASKMYMODEL_[A-Z_]+)/g)) assert.ok(INTERNAL.has(m[1]), `${f} reads ${m[1]} itself (read it through config.js)`);
      assert.doesNotMatch(code, /process\.env\[(?!")/, `${f} reads environment variables by a computed name`);
      assert.doesNotMatch(code, /11434|qwen2\.5:3b|api\.powerbi\.com|login\.microsoftonline\.com|analysis\.windows\.net/, `${f} repeats a default that belongs in config.js`);
      assert.doesNotMatch(code, /[":]3210\b|[":]3220\b|[":]3211\b/, `${f} repeats a port`);
    }
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(elsewhere, { recursive: true, force: true });
}
console.log(`config tests: ${passed} passed`);
