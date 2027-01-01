"use strict";
// Runs the offline tests:  npm test   (or: node tests\run-tests.js, from any folder)
// They use a made-up model only (tests\fixtures).
// (23 Dec 2026) Several files run at once (each its own process, its output kept together and printed in order):
// ASKMYMODEL_TEST_JOBS=1 runs them one by one. A file that fails is a failure, never tried again.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const here = f => path.join(__dirname, f);
// the private files some tests need, and where they are
const FILE = {};
const TESTS = [
  { file: "config.test.js", needs: [] },
  { file: "chart-request.test.js", needs: [] },
  { file: "day-buckets.test.js", needs: [] },
  { file: "local-guard.test.js", needs: [] },
  { file: "plan-schema.test.js", needs: [] },
  { file: "retrieval.test.js", needs: [] },
  { file: "session-store.test.js", needs: [] },
  { file: "signins-restart-2267.test.js", needs: [] },
  { file: "stop-2252.test.js", needs: [] },
  { file: "ranking-percent.test.js", needs: [] },
  { file: "client-edition.test.js", needs: [] }
];
// (2.2.61: two new test files were never run, and the suite said "all passed") a test file that is not in the list is a failure
const unlisted = fs.readdirSync(__dirname).filter(f => /\.test\.js$/.test(f) && !TESTS.some(t => t.file === f));
if (unlisted.length) { console.log(`FAILED: not in the list of run-tests.js: ${unlisted.join(", ")}`); process.exit(1); }

const JOBS = Math.max(1, Math.min(12, Number(process.env.ASKMYMODEL_TEST_JOBS) || Math.min(6, Math.floor(require("os").cpus().length / 2))));
function runFile(t) {
  const missing = t.needs.filter(f => !fs.existsSync(FILE[f]));
  if (missing.length) return Promise.resolve({ skipped: true, out: `skipped ${t.file}: needs private model files not in Git (${missing.join(", ")})\n` });
  // the desktop tests run with Service mode off; service.test.js sets up its own Service settings
  // (ASKMYMODEL_ENV_FILE=off: this machine's own .env never changes a test's result; config.test.js tests .env)
  const env = { ...process.env, ASKMYMODEL_ENV_FILE: "off", ...(t.file.startsWith("service") ? {} : { ASKMYMODEL_MODE: "desktop" }) };
  return new Promise(resolve => {
    const t0 = Date.now(), chunks = [];
    const child = spawn(process.execPath, [here(t.file)], { stdio: ["ignore", "pipe", "pipe"], cwd: __dirname, env });
    child.stdout.on("data", c => chunks.push(c)); child.stderr.on("data", c => chunks.push(c));
    const end = (status, extra = "") => resolve({ failed: status !== 0, ms: Date.now() - t0, out: Buffer.concat(chunks).toString("utf8") + extra });
    child.on("error", e => end(1, `${e.message}\n`));
    child.on("close", code => end(code === null ? 1 : code));
  });
}
(async () => {
let failed = 0, skipped = 0, next = 0;
const results = TESTS.map(() => { const r = {}; r.done = new Promise(ok => { r.ok = ok; }); return r; });
// (the longest files first, so the last ones to finish are short)
const LONG = ["dashboard-parity.test.js", "server.test.js", "question-audit.test.js", "hard-questions.test.js", "intake-layer.test.js"];
const order = TESTS.map((t, i) => i).sort((a, b) => (LONG.indexOf(TESTS[a].file) + 1 || 99) - (LONG.indexOf(TESTS[b].file) + 1 || 99) || a - b);
for (let j = 0; j < JOBS; j++) (async () => { while (next < order.length) { const i = order[next++]; results[i].ok(await runFile(TESTS[i])); } })();
const slow = [];
for (let i = 0; i < TESTS.length; i++) {
  const r = await results[i].done;
  process.stdout.write(r.out);
  // (2.2.59, full review 24 Dec 2026: 17 files that ran nothing were counted as passed) a file that says it skipped itself is a skipped one;
  // the build asks for none (ASKMYMODEL_TEST_STRICT=1), so a missing private file stops it
  if (!r.failed && /^skipped \S+\.test\.js: /m.test(r.out)) r.skipped = true;
  if (r.skipped && process.env.ASKMYMODEL_TEST_STRICT === "1") { r.failed = true; r.skipped = false; }
  if (r.skipped) skipped++; else slow.push([r.ms, TESTS[i].file]);
  if (r.failed) { failed++; console.log(`FAILED ${TESTS[i].file}`); }
}
console.log(`test files: ${TESTS.length - skipped - failed} passed, ${failed} failed, ${skipped} skipped (${JOBS} at once; slowest: ${slow.sort((a, b) => b[0] - a[0]).slice(0, 5).map(([ms, f]) => `${f} ${(ms / 1000).toFixed(0)} s`).join(", ")})`);
if (skipped) console.log(`${skipped} test file(s) skipped; put the private model files in data\\ or tests\\fixtures\\ to run them.`);
process.exitCode = failed ? 1 : 0;
})();
