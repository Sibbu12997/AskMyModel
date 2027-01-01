"use strict";
// RAG step 1 (retrieval.js): keyword search over earlier confirmed questions and the measures' own words.
// Run: node retrieval.test.js   (no private files needed)
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "am-retrieval-"));
process.env.ASKMYMODEL_STORE_DIR = dir;
const r = require("../src/planner/retrieval");
try {
  t("words: plurals, short forms and filler words read one way", () => {
    assert.deepEqual(r.wordsOf("Show the Stales Qty % per routes"), ["stale", "quantity", "percent", "route"]);
  });
  t("BM25: the closest question first; a rare word counts more than a common one", () => {
    const ix = r.createIndex([{ id: 1, text: "sales by area" }, { id: 2, text: "stales value by area" }, { id: 3, text: "sales by route" }]);
    assert.deepEqual(ix.search("stales by area this month").map(x => x.id), [2, 1], "\"by\" alone matches nothing");
    assert.deepEqual(ix.search("weather"), []);
  });
  t("examples: a confirmed question is offered for a similar one, never for an unrelated one; forgetting removes it", () => {
    const plan = { intent: "data", measures: ["Sales Value"], groupBy: ["Dim Geography[Area Name]"] };
    assert.equal(r.learn("Rep", "how are the areas doing on turnover", plan), true);
    assert.deepEqual(r.examplesFor("how are areas doing on turnover now", { report: "Rep" }), [], "learned examples are not used unless asked for (learning from ratings is off by default)");
    assert.deepEqual(r.examplesFor("how are areas doing on turnover now", { report: "Rep", learned: true }).map(e => e.question), ["how are the areas doing on turnover"]);
    assert.deepEqual(r.examplesFor("top customers by collections", { report: "Rep", learned: true }), []);
    assert.deepEqual(r.examplesFor("how are areas doing on turnover", { report: "Other report", learned: true }), [], "per report");
    assert.deepEqual(r.examplesFor("how are areas doing on turnover", { report: "Rep", valid: () => false, learned: true }), [], "a plan whose fields are gone is never offered");
    assert.equal(r.unlearn("Rep", "How are the areas doing on turnover?"), true);
    assert.deepEqual(r.examplesFor("how are areas doing on turnover now", { report: "Rep", learned: true }), []);
  });
  t("examples: the glossary's own examples count too; at most two", () => {
    const g = [{ question: "wastage by route", plan: { measures: ["Stales Value"], groupBy: ["R[Route]"] } }, { question: "wastage by route and month", plan: { measures: ["Stales Value"] } }, { question: "wastage by area", plan: { measures: ["Stales Value"] } }];
    const got = r.examplesFor("show wastage by route", { report: "G", glossaryExamples: g });
    assert.equal(got.length, 2); assert.equal(got[0].question, "wastage by route");
  });
  t("measures: found by description or a business term, not by a common word alone", () => {
    const ms = [{ name: "Stales Value", summary: "expired goods returned" }, { name: "Collections", summary: "amount paid by customers" }, { name: "Sales Value", summary: "net sales" }];
    assert.deepEqual(r.measuresFor("how much expired stock came back", ms).map(m => m.name), ["Stales Value"]);
    assert.deepEqual(r.measuresFor("receivables by customer", ms, { terms: [{ term: "outstanding / receivables", means: "the measure Collections" }] }).map(m => m.name), ["Collections"]);
    assert.deepEqual(r.measuresFor("by route this month", ms), []);
    assert.deepEqual(r.measuresFor("sales value by month", ms.slice(0, 2), { shown: [ms[2]] }), [], "a word the shown measures cover finds nothing more");
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
// (17 Dec 2026, review) a quality and its adjective are one word for the search; other endings never change a word
{
  const { wordsOf } = require("../src/planner/retrieval");
  assert.deepEqual(wordsOf("productivity"), wordsOf("productive"));
  assert.ok(wordsOf("local currency").includes("currency") && !wordsOf("local currency").includes("current"));
  assert.ok(wordsOf("activity").includes("activity") && !wordsOf("activity").includes("active"));
}
console.log(`retrieval tests: ${passed} passed`);
