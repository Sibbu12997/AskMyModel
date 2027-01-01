"use strict";
// Two (or more) rankings asked together (3 Dec 2026, live: "which salesman had the highest sales but the lowest wastage
// last month" was planned by the AI as wastage, bottom 1, and "highest sales" was dropped without a word).
//   "highest X but lowest Y", "most X and least Y", "top 5 <list> by X with the lowest Y", "best X but worst Y"
// Each ranked part names a figure, read with the words the rest of the bridge uses (shapes.js namedMeasure: the
// figure's name, label, the glossary's and the pages' words). Read by code when every word is accounted for and one
// list (salesman, route, customer...) is named; otherwise the AI plans it and its plan must hold every figure here.
// Nothing here names a report's fields.

const { RANK_HIGH, RANK_LOW } = require("./rank-words");
const HIGH = new Set(RANK_HIGH.filter(w => w !== "leading"));
const LOW = new Set(RANK_LOW);
// what joins the ranked parts
// ("too" / "also" / "as well": "buy a lot but return a lot too")
const JOIN = new Set(["but", "and", "while", "yet", "with", "whereas", "though", "although", "having", "plus", "too", "also"]);
// (3 Dec 2026) everyday amount words, read as a ranking only right next to a figure: after a verb for a figure ("buy a
// lot", "return little", "sell the most"; verbs.js) or before a figure's words ("high returns", "low sales", "lots of
// wastage"). Elsewhere ("high value customers", "a lot of routes") they are no ranking.
const AFTER_VERB = { DESC: [["a", "lot"], ["lots"], ["heavily"], ["much"], ["many"], ["the", "most"], ["most"]], ASC: [["little"], ["few"], ["the", "least"], ["least"]] };
const BEFORE_FIGURE = { DESC: [["a", "lot", "of"], ["lots", "of"], ["high"], ["big"], ["large"], ["many"], ["much"]], ASC: [["low"], ["small"], ["few"], ["little"]] };
// words that ask, point or join and name nothing
const FILLER = new Set(("which who whose what is are was were the a an had has have did does do with having show me list give tell " +
  "find get name names of in for please kindly can could you see our my there that also by on at during to").split(" "));
const TIME = /^(day|days|daily|week|weeks|weekly|month|months|monthly|quarter|quarters|quarterly|year|years|yearly|trend|trends|date|dates)$/;

// -> null, or { asks: [{ measure, direction, text, word, belowZero }], list (column ref or null), nSaid ("top 5"), joiners,
//    complete } (complete: code reads the whole question; else only the figures are known, for the plan check)
// (no cache across calls: nothing of a question is kept between requests or viewers; each reading is kept cheap by the
// lookups remembered within it, the cap on amount words and the cut at 6 rankings)
function readTwoRankings(question, deps = {}) {
  try { return read(question, deps); } catch { return null; }
}
// The amount words next to a figure as ranking words: "customers buy a lot but return a lot too" -> "customers most
// sales but most returns too" (the verb's figure word, verbs.js), "low sales but high returns" -> "least sales but most
// returns". said: position of each new ranking word -> the words as written; verb: position -> the verb's entry.
// (security review: each figure lookup is slow on a large model, so lookups are remembered within the question and at
// most MAX_AMOUNT amount words are tried; a question needs two rankings, a few more are never needed)
const MAX_AMOUNT = 6;
// the first words of every figure's phrases (name, label, glossary and page words), once per report: a word no figure
// phrase starts with needs no lookup ("high low big ...", "high value customers")
const FIRST = new WeakMap();   // (2.2.52: per model read) measures -> { terms, words }
function figureFirstWords(shapes) {
  try {
    const st = require("../powerbi/state");
    const measures = st.cat().measures, terms = st.language.terms();
    const had = measures && FIRST.get(measures);
    if (had && had.terms === terms) return had.words;
    const words = new Set();
    for (const m of measures || []) for (const p of shapes.figurePhrases(m.name)) { const f = p.phrase.split(" ")[0]; words.add(f); words.add(f.replace(/(?:es|s)$/, "")); }
    if (measures) FIRST.set(measures, { terms, words });
    return words;
  } catch { return null; }
}
function amountRankings(q, shapes, verbOf) {
  const w = q.split(" ");
  const out = [], said = new Map(), verb = new Map(), memo = new Map();
  let tried = 0;
  const first = typeof shapes.figurePhrases === "function" ? figureFirstWords(shapes) : null;
  const mayStart = x => !first || first.has(x) || first.has(x.replace(/(?:es|s)$/, ""));
  const named = s => { if (!memo.has(s)) memo.set(s, shapes.namedMeasure(s)); return memo.get(s); };
  const at = (i, seq) => seq.every((s, j) => w[i + j] === s);
  const find = (i, table) => { for (const dir of ["DESC", "ASC"]) for (const seq of table[dir]) if (at(i, seq)) return { dir, len: seq.length }; return null; };
  // the words from i on start with a figure's words (the shortest run first: a longer one may name another figure
  // further on, "sales but high returns")
  const namesFigure = i => {
    if (!w[i] || !mayStart(w[i])) return false;
    for (let n = 1; n <= 4 && i + n <= w.length; n++) {
      const rest = w.slice(i, i + n).join(" ");
      const m = named(rest);
      if (m && m.name && m.phrase && ` ${rest} `.startsWith(` ${m.phrase} `)) return true;
    }
    return false;
  };
  for (let i = 0; i < w.length; i++) {
    if (tried >= MAX_AMOUNT) { out.push(w[i]); continue; }
    const v = verbOf(w[i]);
    const after = v ? find(i + 1, AFTER_VERB) : null;
    if (after) {
      tried++;
      said.set(out.length, w.slice(i, i + 1 + after.len).join(" ")); verb.set(out.length, v);
      out.push(after.dir === "DESC" ? "most" : "least", v.figure);
      i += after.len;
      continue;
    }
    const before = find(i, BEFORE_FIGURE);
    if (before) tried++;
    if (before && namesFigure(i + before.len)) {
      said.set(out.length, w.slice(i, i + before.len).join(" "));
      out.push(before.dir === "DESC" ? "most" : "least");
      i += before.len - 1;
      continue;
    }
    out.push(w[i]);
  }
  return { q: out.join(" "), said, verb };
}

function read(question, deps) {
  const shapes = deps.shapes || require("./shapes");
  const language = deps.language || require("../powerbi/state").language;
  let q = shapes.norm(String(question || ""));
  if (!q) return null;
  // ("most sales and least wastage per route" = by route; with a number, "top 3 items per route" is a ranking per group)
  if (!/\d/.test(q)) q = q.replace(/\bper\b/g, "by");
  // ("as well" is "also"; amount words next to a figure are ranking words)
  q = q.replace(/\bas well\b/g, "also");
  const amounts = amountRankings(q, shapes, deps.verbOf || require("./verbs").verbOf);
  q = amounts.q;
  const words = q.split(" ");
  // ("at least 5", "at most": a condition, not a ranking)
  const pos = words.map((w, i) => ((HIGH.has(w) || LOW.has(w)) && words[i - 1] !== "at" ? i : -1)).filter(i => i >= 0);
  // (security review: more rankings than a plan can hold are not read here; each would be looked up)
  if (pos.length < 2 || pos.length > 6) return null;
  // a ranking within each group is read elsewhere (grouped-rank.js); a change ranked is a comparison
  if (/\b(each|every|per|vs|versus|compare\w*|growth|grew|declin\w*|increas\w*|decreas\w*|drop\w*)\b/.test(q)) return null;
  const joiners = [];
  for (let k = 0; k + 1 < pos.length; k++) {
    const between = words.slice(pos[k] + 1, pos[k + 1]);
    const j = [...between].reverse().find(w => JOIN.has(w));
    if (!j) return null;
    joiners.push(j);
  }
  let n = null;
  const asks = [];
  const used = new Set(pos);
  let list = null, extra = false;
  const tryList = w => {
    if (!w || TIME.test(w) || /^\d+$/.test(w) || FILLER.has(w)) return null;
    let c = null;
    try { c = language.nounColumn(w); } catch { c = null; }
    return c ? `${c.table}[${c.name}]` : null;
  };
  const takeList = (w, i) => {
    const ref = tryList(w);
    if (!ref) return false;
    if (list && list !== ref) { extra = true; return true; }
    list = ref; used.add(i);
    return true;
  };
  for (let k = 0; k < pos.length; k++) {
    const start = pos[k] + 1;
    let end = k + 1 < pos.length ? pos[k + 1] : words.length;
    // the part runs to the joiner before the next ranking word
    if (k + 1 < pos.length) { for (let i = end - 1; i >= start; i--) if (JOIN.has(words[i])) { end = i; used.add(i); break; } }
    let idx = [];
    for (let i = start; i < end; i++) idx.push(i);
    // "top 5 ...": how many
    if (idx.length && /^\d{1,3}$/.test(words[idx[0]])) { if (n === null) n = Number(words[idx[0]]); used.add(idx[0]); idx = idx.slice(1); }
    // "top 5 customers by sales": the list, then the figure after "by"; "lowest wastage by route": the figure, then the list
    const by = idx.findIndex(i => words[i] === "by");
    if (by >= 0) {
      const before = idx.slice(0, by), after = idx.slice(by + 1);
      used.add(idx[by]);
      if (before.length === 1 && takeList(words[before[0]], before[0])) idx = after;
      else if (after.length && after.every(i => tryList(words[i]) || FILLER.has(words[i]))) { for (const i of after) if (!FILLER.has(words[i])) takeList(words[i], i); else used.add(i); idx = before; }
      else if (after.length && TIME.test(words[after[after.length - 1]])) return null;   // "by month": a trend, not this
    }
    const content = idx.filter(i => !FILLER.has(words[i]));
    // ("top 5 items with the highest sales": the first part names only the list, so one ranking, not two)
    if (!content.length || content.every(i => tryList(words[i]))) return null;
    // (the part as written, its small words too: "share of shelf" is a figure's phrase)
    const text = idx.map(i => words[i]).join(" ");
    const m = shapes.namedMeasure(text);
    if (!m || !m.name) return null;
    const covered = new Set(String(m.phrase || "").split(" "));
    for (const i of idx) {
      if (covered.has(words[i]) || FILLER.has(words[i])) used.add(i);
      // a list word after the figure ("highest sales salesman") is the list
      else if (!list) takeList(words[i], i);
    }
    const word = words[pos[k]], v = amounts.verb.get(pos[k]), said = amounts.said.get(pos[k]);
    // (3 Dec 2026) a figure that is no real amount at zero or below (net sales after returns; askmymodel-domain.json verbs
    // "belowZero"): its verb's wording when it was named by one, else the first verb of that figure
    let belowZero = null;
    try {
      const zv = [...(v && v.belowZero ? [v] : []), ...(deps.belowZeroVerbs || require("./verbs").belowZeroVerbs)()];
      for (const z of zv) { const zm = shapes.namedMeasure(z.figure); if (zm && zm.name === m.name) { belowZero = z.belowZero; break; } }
    } catch { belowZero = null; }
    // (named by a verb: its words as written, "buy a lot")
    asks.push({ measure: m.name, direction: LOW.has(word) ? "ASC" : "DESC", word, text: v ? said : `${said || word} ${m.phrase || text}`.trim(),
      ...(belowZero ? { belowZero } : {}) });
  }
  // the same figure ranked both ways ("highest and lowest sales") is not two figures: read elsewhere
  if (new Set(asks.map(a => a.measure)).size !== asks.length) return null;
  // the list may be named before the first ranking word ("which salesman had ...", "routes with ...")
  for (let i = 0; i < pos[0]; i++) {
    if (used.has(i)) continue;
    if (FILLER.has(words[i])) { used.add(i); continue; }
    takeList(words[i], i);
  }
  // every other word must be read for code to answer it whole ("in Riyadh", "for new customers": the AI's)
  const left = words.filter((w, i) => !used.has(i) && !FILLER.has(w) && !JOIN.has(w));
  const complete = Boolean(list) && !extra && !left.length;
  return { asks, list, nSaid: n, joiners, complete };
}

// A rule-read plan: the list with every figure, sorted by the first ranking (all rows: the medians and the ranks
// are over every member, never only those shown; the answer keeps the members meeting both, explain.js).
function twoRankingsRule(question, deps = {}) {
  const r = readTwoRankings(question, deps);
  // (security review) a plan holds at most 4 figures: more rankings than that are not read by this rule
  if (!r || !r.complete || r.asks.length > 4) return null;
  const ratio = ratioOf(r);
  const plan = { intent: "data", measures: [...r.asks.map(a => a.measure), ...(ratio ? [ratio] : [])], groupBy: [r.list], sort: { by: r.asks[0].measure, direction: r.asks[0].direction } };
  return { plan, complete: true, kind: "twoRankings", twoRankings: info(r, ratio) };
}
// (ratio: the report's second-over-first figure; its denominator is the first ranked figure)
const info = (r, ratio = null) => ({ asks: r.asks.map(a => ({ measure: a.measure, direction: a.direction, text: a.text, ...(a.belowZero ? { belowZero: a.belowZero } : {}) })),
  ...(r.nSaid ? { nSaid: r.nSaid } : {}), joiners: r.joiners, ...(ratio ? { ratio, ratioOver: r.asks[0].measure } : {}) });

// (3 Dec 2026) The report's own figure of the second ranked figure over the first ("Return %" = DIVIDE([Good Return
// Value], [Sales Value])), found by its DAX, never by its name. Shown beside the two ("customers who buy a lot but
// return a lot too": how much of what they buy comes back); where the first figure is zero or below it is n/a and that
// member is not ranked (explain.js). Only that way round (security review): its denominator must be the first figure. Null when there are not
// exactly two rankings or the report has no such figure.
const REF = "(?:(?:'[^']+'|[A-Za-z_][A-Za-z0-9_ ]*)?\\[([^\\]]+)\\])";
const DIVISION = [new RegExp(`^DIVIDE\\s*\\(\\s*${REF}\\s*,\\s*${REF}\\s*(?:,\\s*[-0-9.]+\\s*)?\\)$`, "i"), new RegExp(`^${REF}\\s*/\\s*${REF}$`)];
function ratioFrom(first, second, measures) {
  let best = null;
  for (const m of measures || []) {
    const e = String(m.expression || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(\/\/|--).*$/gm, " ").replace(/\s+/g, " ").trim();
    if (!e || m.name === first || m.name === second) continue;
    if (DIVISION.some(re => { const x = e.match(re); return x && x[1] === second && x[2] === first; }) && (!best || m.name.length < best.length)) best = m.name;
  }
  return best;
}
// (3 Dec 2026) What a ratio figure divides, read from its DAX: the whole formula (or its RETURN) a DIVIDE / "/" of two
// figures, or one DIVIDE of two figures inside a guard ("IF ( NOT [..], DIVIDE ( [A], [B] ) )") -> { numerator,
// denominator } (names as written in the DAX), else null. Used to show a ratio as "n/a" where its denominator is zero
// or below, never an absurd percentage.
const ONE_DIVIDE = new RegExp(`DIVIDE\\s*\\(\\s*${REF}\\s*,\\s*${REF}\\s*(?:,\\s*[-0-9.]+\\s*)?\\)`, "gi");
const cleanDax = s => String(s || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(\/\/|--).*$/gm, " ").replace(/\s+/g, " ").trim();
function ratioParts(name, measures) {
  const m = (measures || []).find(x => x && x.name === name);
  const e = m ? cleanDax(m.expression) : "";
  if (!e) return null;
  const tail = (e.split(/\bRETURN\b/i).pop() || "").trim();
  for (const s of [e, tail]) for (const re of DIVISION) { const x = s.match(re); if (x) return { numerator: x[1], denominator: x[2] }; }
  const all = [...e.matchAll(ONE_DIVIDE)];
  return all.length === 1 ? { numerator: all[0][1], denominator: all[0][2] } : null;
}
function ratioOf(r) {
  if (!r || r.asks.length !== 2) return null;
  let measures = [];
  try { measures = require("../powerbi/state").plannerMeasures() || []; } catch { measures = []; }
  return ratioFrom(r.asks[0].measure, r.asks[1].measure, measures);
}

// The figures of the rankings that a plan leaves out: [{ why: "figure named", text, name }] (empty when all are in).
// (3 Dec 2026: also a figure ranked by its verb alone, "customers who buy a lot": the verb names it)
function missingRankings(question, plan, deps = {}) {
  const r = readTwoRankings(question, deps);
  const asks = r ? r.asks : verbRankings(question, deps);
  if (!asks.length) return [];
  const have = new Set((Array.isArray(plan?.measures) ? plan.measures : []).map(m => String(m && typeof m === "object" ? m.measure || m.name : m)));
  // (16 Dec 2026) "which routes wasted the most units": the figure in units (its glossary twin) is the figure asked
  // (17 Dec 2026, variety test: "which item sold the least in litres" refused) every unit word the other checks know,
  // and the same quantity in the other unit (pieces / litres) as the report pairs them
  const units = /\b(units?|quantity|qty|volume|pieces|pcs|cases?|cartons?|litres?|liters?|ltrs?|kgs?|kilos?|kilograms?|packs?|bottles?|boxes|crates?|trays?|tons?|tonnes?|cans?)\b/i.test(String(question || ""));
  const twins = m => {
    if (!units) return [];
    try {
      const L = deps.language || require("../powerbi/state").language;
      const t = L.unitsAlternative(m);
      const pair = t && (typeof L.unitPairs === "function" ? L.unitPairs() : []).find(x => x.pieces === t || x.litres === t);
      return [t, pair && pair.pieces, pair && pair.litres].filter(Boolean);
    } catch { return []; }
  };
  return asks.filter(a => !have.has(a.measure) && !twins(a.measure).some(t => have.has(t))).map(a => ({ why: "figure named", text: a.text, name: a.measure }));
}
// The figures named by a verb with an amount word ("buy a lot", "return the least"): [{ measure, text }]
function verbRankings(question, deps = {}) {
  try {
    const shapes = deps.shapes || require("./shapes");
    const a = amountRankings(shapes.norm(String(question || "")), shapes, deps.verbOf || require("./verbs").verbOf);
    const out = [];
    for (const [i, v] of a.verb) {
      const m = shapes.namedMeasure(v.figure);
      if (m && m.name && !out.some(x => x.measure === m.name)) out.push({ measure: m.name, text: a.said.get(i) });
    }
    return out;
  } catch { return []; }
}

// An AI plan with every figure and one list, made into the same shape the rule makes. Returns the rankings info, or null.
function shapeAiPlan(question, plan, deps = {}) {
  const r = readTwoRankings(question, deps);
  if (!r || !plan || typeof plan !== "object" || !Array.isArray(plan.measures)) return null;
  if (missingRankings(question, plan, deps).length) return null;
  const gb = Array.isArray(plan.groupBy) ? plan.groupBy.filter(Boolean) : [];
  if (gb.length !== 1 || plan.compare || (plan.calc && typeof plan.calc === "object" && plan.calc.type && plan.calc.type !== "rank")) return null;
  const ratio = ratioOf(r);
  plan.measures = [...r.asks.map(a => a.measure), ...(ratio ? [ratio] : [])];
  plan.sort = { by: r.asks[0].measure, direction: r.asks[0].direction };
  delete plan.top; delete plan.calc;
  return info(r, ratio);
}

module.exports = { twoRankingsRule, missingRankings, shapeAiPlan, ratioFrom, ratioParts };
