"use strict";
// What this edition must and must not do: no report and no process text inside, its word lists work for a report that has the names,
// and questions about a report it has never seen are answered from that report's own names.
const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const { run } = require("./edge-battery");   // (first: it sets how the service starts)
const data = path.join(__dirname, "..", "data");
let passed = 0; const t = async (name, fn) => { try { await fn(); passed++; console.log("ok - " + name); } catch (e) { console.log("FAIL " + name); console.error(e); process.exitCode = 1; } };
(async () => {
  await t("no report comes with it: no page layout, no model definition, no glossary tied to a report", () => {
    const has = d => (fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith(".json")) : []);
    assert.deepEqual(has(path.join(data, "dashboards")), []);
    for (const f of has(path.join(data, "glossaries"))) { const g = JSON.parse(fs.readFileSync(path.join(data, "glossaries", f), "utf8")); for (const k of ["model", "datasetId", "companyNames", "dashboard", "memberNames"]) assert.equal(g[k], undefined, `${f}: ${k}`); assert.ok(g.terms.length > 10); }
  });
  await t("no process texts: a question about how something is done is not answered from a text", async () => {
    const p = require("../src/answers/process"); assert.equal(p.hasProcesses(), false); assert.equal(await p.processAnswer("who approves a load request"), null); assert.ok(!fs.readdirSync(data).some(f => /process/.test(f)));
  });
  await t("a business term is explained, and no text speaks of another program", () => {
    const d = require("../src/answers/domain"), a = d.domainAnswer("what does strike rate mean"); assert.match(a.answer, /share of calls/);
    for (const c of d.concepts()) assert.ok(c.answer.length > 40 && !/inventory type|handheld|supervisor gives/i.test(c.answer), c.id);
  });
  const quiet = console.log; console.log = () => {};
  const out = await run(["what can you do", "how to do a load transfer", "balance due by region", "top 3 customers by balance due", "hi"].map(q => ({ q, noChat: true })), { info: require("./fixtures/synthetic-finance-model.json"), title: "Finance" }); console.log = quiet;
  const o = q => out.find(x => x.q === q);
  await t("what it can do is said without processes", () => { assert.match(o("what can you do").answer, /^Ask My Model answers questions/); assert.ok(!/process/i.test(JSON.stringify(o("what can you do")))); });
  await t("how something is done: no steps and no figure are made up", () => { const a = o("how to do a load transfer"); assert.notEqual(a.mode, "dynamic-dax"); assert.ok(!/\b1\. /.test(a.full || a.answer), a.answer); });
  await t("a report never seen before is answered from its own names, without the AI", () => { for (const q of ["balance due by region", "top 3 customers by balance due"]) { assert.equal(o(q).mode, "dynamic-dax", q + ": " + o(q).answer); assert.equal(o(q).ai, 0, q); } });
  await t("the installation's own word lists (models/glossaries) come before those of the program", () => {
    const os = require("os"), d = fs.mkdtempSync(path.join(os.tmpdir(), "amm-")), C = require("../src/config/config").CONFIG, was = [C.service, C.modelsDir]; fs.mkdirSync(path.join(d, "glossaries"));
    fs.writeFileSync(path.join(d, "glossaries", "own.json"), JSON.stringify({ terms: [{ term: "dues", means: "the measure Cash Received" }] })); C.service = null; C.modelsDir = d;
    try { const { glossaryCandidates, pickGlossaryFile } = require("../src/powerbi/model-catalog"), list = glossaryCandidates(data); assert.equal(list[0], path.join(d, "glossaries", "own.json")); assert.ok(list.length > 3);
      assert.equal(path.basename(pickGlossaryFile({ measures: [{ name: "Cash Received" }], columns: [] }, list, "Any report")), "own.json"); } finally { [C.service, C.modelsDir] = was; fs.rmSync(d, { recursive: true }); }
  });
  // a made-up model that has the names one word list mentions: its words are then known ("revenue" is the measure that list names)
  const g = JSON.parse(fs.readFileSync(path.join(data, "business-glossary.json"), "utf8")), cols = [...new Set([...Object.values(g.nouns), "Calendar[Date]"])].map(c => c.match(/^(.+)\[(.+)\]$/)).filter(Boolean);
  const names = [...new Set([...Object.keys(g.displayNames), ...[...JSON.stringify(g.terms).matchAll(/the measure ([A-Z#][\w %#()-]*?)(?= \(|"|\.)/g)].map(m => m[1].trim())])];
  const row = x => ({ "[IsHidden]": false, ...x }), tables = [...new Set(["Figures", ...cols.map(m => m[1])])];
  const info = { Tables: tables.map(n => row({ "[Name]": n })), Columns: cols.map(m => row({ "[Table]": m[1], "[Name]": m[2], "[DataType]": m[2] === "Date" ? "Date" : "Text", "[Type]": "Data" })),
    Measures: names.map(n => row({ "[Table]": "Figures", "[Name]": n, "[FormatString]": "#,0" })), Relationships: [] };
  console.log = () => {}; const sales = await require("child_process").spawnSync(process.execPath, ["-e", `console.log=()=>{};require(${JSON.stringify(path.join(__dirname, "edge-battery.js"))}).run(${JSON.stringify(["revenue by region", "turnover"].map(q => ({ q, noChat: true })))}, { info: ${JSON.stringify(info)}, title: "A sales report" }).then(o => { process.stdout.write("@@" + JSON.stringify(o.map(x => [x.mode, x.plan, x.ai]))); process.exit(0); })`], { encoding: "utf8" }); console.log = quiet;
  await t("a word list is used for any report that has its names", () => { const r = JSON.parse((sales.stdout.split("@@")[1] || "[]")); assert.equal(r.length, 2, sales.stderr.slice(-400)); for (const x of r) { assert.equal(x[0], "dynamic-dax"); assert.match(x[1], /^Sales Amt/); assert.equal(x[2], 0); } });
  console.log(`client-edition tests: ${passed} passed${process.exitCode ? ", some FAILED" : ""}`); process.exit(process.exitCode || 0);
})();
