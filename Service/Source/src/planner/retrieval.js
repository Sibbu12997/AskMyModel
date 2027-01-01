"use strict";
// RAG step 1 (22 Oct 2026): for each question the AI plans, find the report's own material that fits it best
// and put it in that question's message: earlier questions answered correctly in this report (with the plan
// that answered them), and measures the trimmed catalog left out whose names, descriptions or business terms
// match the question. Keyword search (BM25), no extra AI model; nothing is downloaded.
//   - Why in the question's message, not the instructions: the instructions stay the same for every question
//     of a report, so Ollama keeps them in its cache (a 3,000-token prompt is read in 0.2 s instead of many).
//   - Never numbers: what is found is wording and plans; every figure still comes from a live query, and a
//     found plan is only an example: the AI's new plan is checked like any other.
//   - Where examples come from: a thumbs up on the Desktop bridge (its owner's own answers), and an
//     "examples" list in the report's glossary. The Service bridge keeps no viewer's words, so it learns none.
//     A thumbs down on the same question removes what was learned from it.
const fs = require("fs");
const path = require("path");
const { BRIDGE_DIR, DATA_DIR } = require("../config/config");
const { STOP_WORDS } = require("./words");
const { figureWord, phrasesIn } = require("./verbs");

// ---------------------------------------------------------------- words
const SHORT_STOP = new Set(["by", "of", "in", "on", "at", "to", "a", "an", "is", "me", "my", "we", "it", "do", "be", "or", "as", "so", "up"]);
const SAME_WORD = { qty: "quantity", pct: "percent", percentage: "percent", "%": "percent", avg: "average", amt: "amount", val: "value", disp: "dispatch", ret: "return", cnt: "count", nos: "number", no: "number",
  // (25 Nov 2026) the verb for a figure: "how much did we sell" is about sales
  sell: "sale", sold: "sale", selling: "sale", sells: "sale", ordered: "order", delivered: "delivery", returned: "return", collected: "collection", paid: "payment", pay: "payment",
  // (2.2.22) the customer's side of the same sale: "how much did Panda buy" is its sales
  buy: "sale", buys: "sale", buying: "sale", bought: "sale" };
// report: the text is the report's own (figure and list names, labels, descriptions, glossary phrases). There a
// present form of a verb is an attribute or a verb, not the event's figure ("Must Selling List", "must sell list",
// "Selling Price", "available to sell", "days to pay"), so it stays as written: a question about "sales" never
// finds a report's must-selling-list (live 25 Nov 2026: a report with no sales figure sent "total sales" to the AI
// with the MSL figure). A past participle names what was done ("Qty Sold", "Amount Paid"): still the noun. The
// asker's words are read as before ("how much did we sell" is about sales).
const PRESENT = new Set(["sell", "selling", "sells", "pay", "buy", "buys", "buying"]);
// (2.2.22) a possessive's "s" ("Domino's", "customer's") and any other lone letter say nothing about a figure: a
// lone "s" matched figures by chance and the question's real word ("buy" = sales) lost its place
// (17 Dec 2026, review: "currency" became "current", "activity" "active") exact pairs only, never suffix rules
const DERIVED = { productivity: "productive", availability: "available", efficiency: "efficient", profitability: "profitable", reliability: "reliable", accuracy: "accurate", compliance: "compliant", utilisation: "utilised", utilization: "utilized" };
const derivedForm = w => DERIVED[w] || w;
// (17 Dec 2026, real-model run: "which area throws away the most" asked back) the asker's business phrases
// (askmymodel-domain.json "phrases": "throws away" = wastage, "behind target" = target achievement) read as their
// figure, as a one-word verb is; the report's own text keeps its words
function phrasesAsFigures(text) {
  let t = String(text || "").toLowerCase();
  for (const p of phrasesIn(t)) t = t.replace(new RegExp(`\\b${p.form.split(" ").map(w => w.replace(/[^a-z0-9]/g, "")).join("\\W+")}\\b`, "g"), ` ${p.figure} `);
  return t;
}
function wordsOf(text, { report = false } = {}) {
  return (report ? String(text || "").toLowerCase() : phrasesAsFigures(text)).replace(/['’]s\b/g, "").replace(/%/g, " % ").split(/[^a-z0-9%]+/).filter(w => w && (w.length > 1 || /[0-9%]/.test(w)))
    // (3 Dec 2026) the asker's other verbs for a figure, from Ask My Model's knowledge (askmymodel-domain.json "verbs":
    // "purchased" = sales, "wasted" = wastage); the report's own text keeps its words
    .map(w => (report && PRESENT.has(w) ? w : SAME_WORD[w] || (!report && figureWord(w)) || w)).map(w => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    // (16 Dec 2026, real-AI test: "how productive was each salesman" found no Productivity figure) one form for a quality
    // and its adjective, on both sides: productivity / productive, availability / available, efficiency / efficient
    .map(derivedForm)
    .filter(w => !STOP_WORDS.has(w) && !SHORT_STOP.has(w));
}

// ---------------------------------------------------------------- BM25
// docs: [{ id, text }] -> search(query) -> [{ id, score }] best first (score > 0 only)
function createIndex(docs, { k1 = 1.2, b = 0.75, report = false } = {}) {
  const items = docs.map(d => ({ id: d.id, words: wordsOf(d.text, { report }) }));
  const n = items.length || 1;
  const avg = items.reduce((s, d) => s + d.words.length, 0) / n || 1;
  const df = new Map();
  for (const d of items) for (const w of new Set(d.words)) df.set(w, (df.get(w) || 0) + 1);
  const idf = w => Math.log(1 + (n - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5));
  const search = query => {
    const q = [...new Set(wordsOf(query))];
    return items.map(d => {
      let score = 0;
      for (const w of q) {
        const tf = d.words.filter(x => x === w).length;
        if (tf) score += idf(w) * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * d.words.length / avg));
      }
      // (share of the document's own words the question has: a short example that matches whole ranks first)
      const covered = d.words.length ? new Set(d.words.filter(w => q.includes(w))).size / new Set(d.words).size : 0;
      return { id: d.id, score, covered };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || b.covered - a.covered);
  };
  return { search, size: items.length };
}

// ---------------------------------------------------------------- learned examples (Desktop thumbs up)
const EXAMPLES_MAX = 200;     // per report
let learned = null;           // { "<report>": [{ question, plan, at }] }
function file() {
  if (process.env.ASKMYMODEL_STORE_DIR) return path.join(process.env.ASKMYMODEL_STORE_DIR, "learned-examples.json");
  if (require.main && require.main.filename === path.join(BRIDGE_DIR, "server.js")) return path.join(DATA_DIR, "learned-examples.json");
  return null;
}
function load() {
  if (learned) return learned;
  learned = {};
  try { const f = file(); if (f && fs.existsSync(f)) { const j = JSON.parse(fs.readFileSync(f, "utf8")); if (j && typeof j.reports === "object" && !Array.isArray(j.reports)) learned = j.reports; } } catch { learned = {}; }
  return learned;
}
function save() {
  const f = file();
  if (!f) return;
  try { fs.writeFileSync(`${f}.tmp`, JSON.stringify({ version: 1, reports: learned }, null, 1)); fs.renameSync(`${f}.tmp`, f); } catch { /* best effort */ }
}
const same = (a, b) => String(a).toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim() === String(b).toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
// A confirmed question and the plan that answered it (the plan before any period: periods are read by code).
function learn(report, question, plan) {
  const q = String(question || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!report || !q || !plan || typeof plan !== "object" || JSON.stringify(plan).length > 2000) return false;
  const all = load();
  const list = (all[report] || []).filter(e => !same(e.question, q));
  list.unshift({ question: q, plan: JSON.parse(JSON.stringify(plan)), at: new Date().toISOString() });
  all[report] = list.slice(0, EXAMPLES_MAX);
  save();
  indexCache.delete(report);
  return true;
}
function unlearn(report, question) {
  const all = load();
  if (!report || !all[report]) return false;
  const before = all[report].length;
  all[report] = all[report].filter(e => !same(e.question, question));
  if (all[report].length === before) return false;
  save();
  indexCache.delete(report);
  return true;
}

// ---------------------------------------------------------------- finding examples for a question
const indexCache = new Map();   // report -> { stamp, index, items }
// glossaryExamples: [{ question, plan }] from the report's glossary. valid(plan) -> true when every field
// the plan names exists in the report now (a measure renamed since is never offered).
function examplesFor(question, { report, glossaryExamples = [], valid = () => true, k = 2, learned = false } = {}) {
  // (learned = false: only the glossary's own examples; examples learned from ratings are not used)
  const own = learned ? (load()[report] || []) : [];
  const stamp = `${own.length}|${own[0]?.at || ""}|${glossaryExamples.length}|${JSON.stringify(glossaryExamples).length}`;
  let hit = indexCache.get(report);
  if (!hit || hit.stamp !== stamp) {
    const items = [...glossaryExamples.map(e => ({ ...e, from: "glossary" })), ...own.map(e => ({ ...e, from: "learned" }))]
      .filter(e => e && typeof e.question === "string" && e.plan && typeof e.plan === "object");
    hit = { stamp, items, index: createIndex(items.map((e, i) => ({ id: i, text: e.question }))) };
    indexCache.set(report, hit);
    if (indexCache.size > 50) indexCache.delete(indexCache.keys().next().value);
  }
  const asked = new Set(wordsOf(question));
  if (!asked.size) return [];
  const out = [];
  for (const r of hit.index.search(question)) {
    const e = hit.items[r.id];
    // at least half of the example's words are in the question, and most of the question's are in it
    const ew = new Set(wordsOf(e.question));
    const back = [...asked].filter(w => ew.has(w)).length / asked.size;
    if (r.covered < 0.5 || back < 0.5) continue;
    if (!valid(e.plan)) continue;
    if (out.some(o => same(o.question, e.question))) continue;
    out.push({ question: e.question, plan: e.plan, from: e.from });
    if (out.length >= k) break;
  }
  return out;
}

// ---------------------------------------------------------------- measures the question describes
// candidates: measures the trimmed catalog left out; terms: the glossary terms ({ term, means }); shown: the
// measures the AI already sees. A measure is found by its name, its description, or a business term that
// means it, and only by words the shown measures don't already cover ("sales by month" is about a shown
// sales measure, not three more with "sales" in their names). Best first, at most k.
function measuresFor(question, candidates, { terms = [], shown = [], k = 3 } = {}) {
  if (!candidates.length) return [];
  const known = new Set(shown.flatMap(m => wordsOf(`${m.name} ${terms.filter(t => String(t.means || "").toLowerCase().includes(`the measure ${m.name.toLowerCase()}`)).map(t => t.term).join(" ")}`)));
  const left = wordsOf(question).filter(w => !known.has(w));
  if (!left.length) return [];
  question = left.join(" ");
  const termText = name => terms.filter(t => String(t.means || "").toLowerCase().includes(`the measure ${name.toLowerCase()}`)).map(t => t.term).join(" ");
  const index = createIndex(candidates.map((m, i) => ({ id: i, text: `${m.name} ${m.name} ${String(m.summary || "").slice(0, 200)} ${termText(m.name)}` })), { report: true });
  const hits = index.search(question);
  if (!hits.length) return [];
  const top = hits[0].score;
  // (clearly about the question: close to the best match and covering a fair part of the measure's own words)
  return hits.filter(h => h.score >= Math.max(0.8, top * 0.6) && h.covered >= 0.2).slice(0, k).map(h => candidates[h.id]);
}

module.exports = { createIndex, examplesFor, learn, measuresFor, unlearn, wordsOf, _reset: () => { learned = null; indexCache.clear(); } };
