"use strict";
// The report's semantic layer, and the short list of fields one question can use (RAG for planning, 25 Nov 2026).
//
// Why: the planning AI (a 3B model, a 4K window) could see about 12 of 40+ figures and 60 of 378 lists in its
// instructions, so it often could not see the figure asked about, and code grew one rule per phrase to make up for
// it. Now, for every report, the same steps, with nothing written per report:
//   1. the layer: every figure a viewer may ask about (the report's measures, and the hidden ones its pages show),
//      each with the words that name it (its name, its label, the glossary's and the report pages' words:
//      dashboard-words.js), what it is (description, its author's notes) and its area (semantic-index.js); every
//      list (text column) with its words, and which figures it can break down, read from the model's
//      relationships and their filter direction (semantic-index.js reach);
//   2. retrieval: the question's words against the layer (named phrases first, then BM25 over the rest), giving a
//      short list: up to 8 figures, the lists that break them down, the calendar's own columns;
//   3. the AI plans from that short list only: the reply's JSON schema allows only those names (plan-schema.js),
//      so it cannot name a field that does not exist or was not offered; the plan is then checked like any other.
//   4. no figure found for a data question: said, with the figures it could mean; never a guess.
// Metadata only: names, labels, descriptions; never data or the viewer's words kept anywhere.
const { cat, language, plannerColumns, plannerMeasures, prof } = require("../powerbi/state");
const retrieval = require("./retrieval");
const embeddings = require("./embeddings");
const semantic = require("./semantic-index");
const { phrasesIn } = require("./verbs");

const MAX_FIGURES = 8, MAX_LISTS = 8;
const MAX_UNNAMED = 10;      // (2.2.54) figures offered when the question names none: the right one is less sure to be among the first
const KEEP_BY_MEANING = 6;   // figures nearest in meaning that keep a place on the list
const KEYISH = /(^|[^a-z])(key|id|guid|code|sort|order|index|flag|lat|latitude|long|longitude)$|^(key|id)|transaction|routekey|visitkey/i;
const lc = s => String(s || "").toLowerCase();
const norm = s => lc(s).replace(/#/g, " number ").replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim();

let CACHE = new WeakMap();   // catalog.measures -> { stamp, layer }

let SHAPES = null;   // (loaded at first use: the two files need each other; 2.2.52: looked up once)
function shapes() { return SHAPES || (SHAPES = require("./shapes")); }

// Figures a viewer may ask about: the planner's measures and the hidden ones the report's pages show (when hidden
// fields are used), never a design helper or a text measure.
function figureCandidates() {
  const { DESIGN_HELPER } = require("../powerbi/model-catalog");
  const text = new Set(prof().textMeasures || []);
  const seen = new Set();
  const out = [];
  // (2.2.53: "Period End Date" was offered as a figure for "which one threw away the most") a date is no figure to plan with
  const { isCalendarDate } = require("../powerbi/model-catalog");
  const add = m => { if (m && !isCalendarDate(m) && !seen.has(m.name) && !text.has(m.name) && !DESIGN_HELPER.test(m.name)) { seen.add(m.name); out.push(m); } };
  for (const m of plannerMeasures()) add(m);
  const sh = shapes();
  if (sh.hiddenFiguresUsable()) for (const m of sh.hiddenFigures()) add(m);
  return out;
}

// (2.2.53, security review) a description written in the model, as one short line of plain words: no line breaks, control
// characters, braces or code fences that could look like part of the instructions; cut at a word
function plainText(text, max) {
  const t = String(text || "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]+/g, " ").replace(/[`{}<>]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, "")}...` : t;
}

function buildLayer(index) {
  const sh = shapes();
  const dt = cat().dateTable?.table || null;
  const figures = figureCandidates().map(m => {
    const phrases = sh.figurePhrases(m.name);
    const info = index?.info?.get(m.name) || null;
    const about = String(m.description || "").replace(/\s+/g, " ").trim() || String(m.summary || "").split(/\s=\s|^=\s/)[0].trim();
    return { name: m.name, label: language.measureLabel(m.name), phrases, about: plainText(about, 140), domain: info?.domain || null, unit: info?.unit || null, facts: info?.facts || [], hidden: Boolean(m.hidden), folder: String(m.folder || ""),
      // a period copy of another figure (X_PrD: the page's period picker) or a helper: offered only when named
      copy: Boolean(info?.variantOf) || /_prd$|\bprd\b|_svg$|\bcmp\b/i.test(m.name), helper: Boolean(info?.helper) };
  });
  // ("AmountPaid" reads as "amount paid", "LDInvEndStock" as "ld inv end stock")
  const spaced = s => String(s).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[_()]/g, " ");
  const figureIndex = retrieval.createIndex(figures.map((f, i) => ({ id: i, text: [spaced(f.name), f.label, ...[...f.phrases, ...f.phrases.filter(p => p.said)].map(p => p.phrase).filter(t => t && t.split(" ").length <= 6)].concat([f.about, f.domain || ""]).join(" ") })), { report: true });
  const lists = plannerColumns().filter(c => c.table !== dt && /text|string/i.test(c.dataType || "") && !KEYISH.test(c.name)).map(c => {
    let noun = "";
    try { noun = language.columnNoun(c); } catch { noun = ""; }
    const said = { noun: norm(noun), name: norm(c.name), table: norm(c.table.replace(/^[a-z]{1,3}_/i, "")) };
    return { ref: `${c.table}[${c.name}]`, table: c.table, name: c.name, noun, said, words: [...new Set(Object.values(said).filter(Boolean))] };
  });
  const listIndex = retrieval.createIndex(lists.map((l, i) => ({ id: i, text: [...l.words, ...l.words].join(" ") })), { report: true });
  return { figures, figureIndex, lists, listIndex };
}

function layerFor(index) {
  const c = cat();
  const stamp = `${c.loadedAt || ""}|${(c.measures || []).length}|${language.terms().length}|${prof().generatedAt || ""}`;
  const hit = CACHE.get(c.measures);
  if (hit && hit.stamp === stamp) return hit.layer;
  const layer = buildLayer(index);
  CACHE.set(c.measures, { stamp, layer });
  return layer;
}

// an everyday list: names, categories, areas, routes...; never a contact, address, Arabic or audit column
const everyday = l => /name|description|category|channel|area|region|route|group|type|status|segment|class|brand|city/i.test(l.name) && !/contact|phone|mobile|email|address|^arb|alternate|created|modified|mdat|parent|local$/i.test(l.name);

// The words of a question that name a phrase (as written, singular/plural, or a dropped ending): shapes.wordsIn
function named(q, phrase) { return shapes().wordsIn(q, phrase); }

// ---------------------------------------------------------------- embedding search beside BM25 (3 Dec 2026)
// What is searched by meaning: each figure (not a period copy or helper) and each everyday list, as short metadata texts,
// embedded once per text in the background (embeddings.js); never data, member values or anything of a viewer's.
// (2.2.54, audit of the search: on 130 new questions the right figure was found by meaning in 7 of 10) One text per way of
// saying a figure (its name, its label, each glossary and page word) and one for its description, and the figure is as near
// as its nearest text. It was one text with everything in it: the everyday word was lost among the others, and its 8 places
// went to plurals and repeats ("sales value; sales values; Sales Value"), so "receivables" and "turnover" were never in it.
const spacedName = s => String(s).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[_()]/g, " ").replace(/\s+/g, " ").trim();
// (a chart's own measures: "Coverage Bar", "SalesAvgLineChart30Days")
const DISPLAY_ONLY = /\bbar\b|line ?chart|\bwin (?:start|end)\b/i;
// the figure of exactly that name (its unit in brackets left off), else the one a label, glossary or page word of exactly
// these words names: never part of them ("gross sales" is no other report's "sales"), never a period or display copy
// (2.2.68: over half of the work of opening a report for one more person was here, the same names made ready 144 times)
const NAMES = new WeakMap();   // figures -> [name, name without its unit] of each
function figureCalled(words, figures) {
  const w = norm(words), own = x => !variantNotAsked(x.name, w);
  if (!NAMES.has(figures)) NAMES.set(figures, figures.map(x => [norm(x.name), norm(String(x.name).replace(/\s*\([^)]*\)\s*$/, ""))]));
  const names = NAMES.get(figures), exact = figures.find((x, i) => names[i][0] === w && own(x)) || figures.find((x, i) => names[i][1] === w && own(x));
  if (exact) return exact.name;
  let m = null;
  try { m = shapes().namedMeasure(w); } catch { m = null; }
  if (m && m.phrase === w && !variantNotAsked(m.name, w)) return m.name;
  return figures.find(x => x.phrases.some(p => p.said && p.phrase === w) && own(x))?.name || null;
}
const MAX_WAYS = 16;               // ways of saying one figure
const sameWay = t => norm(t).split(" ").map(w => w.replace(/ies$/, "y").replace(/([^s])s$/, "$1")).join(" ");
function waysToSay(f) {
  const out = new Map();
  for (const w of [spacedName(f.name), f.label, ...f.phrases.filter(p => p.said).map(p => p.phrase), ...f.phrases.filter(p => !p.said).map(p => p.phrase)]) {
    const t = String(w || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 120), k = sameWay(t);
    if (k && !out.has(k)) out.set(k, t);
  }
  return [...out.values()].slice(0, MAX_WAYS);
}
function searchDocs(layer) {
  if (!layer._search) {
    const texts = [], at = new Map(), figureDoc = new Map(), listDoc = new Map();
    const put = t => { if (!at.has(t)) { at.set(t, texts.length); texts.push(t); } return at.get(t); };
    // Ask My Model's everyday descriptions of a figure (askmymodel-domain.json "ways"), for the first figure of that name the report has
    const everydayWays = new Map();
    for (const w of require("./verbs").waysList()) {
      let name = null;
      for (const n of w.figures) if ((name = figureCalled(n, layer.figures))) break;
      if (name) everydayWays.set(name, [...(everydayWays.get(name) || []), ...w.say]);
    }
    layer.figures.forEach((f, i) => {
      if (f.copy || f.helper || DISPLAY_ONLY.test(f.name)) return;
      const ways = waysToSay(f);
      figureDoc.set(i, [...ways, ...(f.about && ways.length ? [`${ways[0]}: ${f.about}`] : []), ...(everydayWays.get(f.name) || [])].map(put));
    });
    layer.lists.forEach((l, i) => {
      if (!everyday(l)) return;
      listDoc.set(i, put([...new Set([l.noun, spacedName(l.name), spacedName(l.table)].map(w => String(w || "").trim()).filter(Boolean))].join("; ").slice(0, 200)));
    });
    layer._search = { texts, figureDoc, listDoc, fp: null, fpModel: null };
  }
  const sd = layer._search, model = embeddings.modelKey();
  if (sd.fpModel !== model || !sd.fp) { sd.fp = embeddings.fingerprint(sd.texts); sd.fpModel = model; }
  return sd;
}
// The question's words searched among the figures: without the words that name a list or a time split (as BM25)
function figureQuery(q, layer) {
  const listWords = new Set();
  for (const l of layer.lists) for (const w of [norm(l.noun), norm(l.name)]) { const hit = w.length >= 3 ? named(q, w) : null; if (hit) for (const x of hit.split(" ")) listWords.add(x); }
  // (2.2.26) nor the words that say a time split or a period ("each month", "by week", "per day"): they matched every
  // figure with "Month" in its name (live test 26 Nov 2026: "how much did we sell to Tamimi Markets each month" was
  // offered Last Month Sales and "Current vs Last Month %" and not Sales; a figure named in full is found above)
  const TIME_SPLIT = /^(day|days|daily|week|weeks|weekly|month|months|monthly|quarter|quarters|quarterly|year|years|yearly|annual|annually)$/;
  return q.split(" ").filter(w => !listWords.has(w) && !TIME_SPLIT.test(w)).join(" ") || q.split(" ").filter(w => !listWords.has(w)).join(" ") || q;
}
// The question's words searched by meaning: also without its ranking and period words ("top 10", "last month", "trend"),
// its numbers and its members' names, which are near "Sales Last Year" or "Top 10 Items" and never near the figure asked
const NOT_MEANT = new Set(("top bottom last this next previous current today yesterday tomorrow date dates mtd ytd qtd wtd so far trend trends period periods " +
  "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
  "every each by wise per show me list give tell please the a an our my").split(" "));
function meaningQuery(q, layer) {
  const base = figureQuery(q, layer), members = memberWords(q, layer);
  const plain = base.split(" ").filter(w => !NOT_MEANT.has(w) && !/^\d+(?:\.\d+)?%?$/.test(w));
  return plain.filter(w => !members.has(w)).join(" ") || plain.join(" ") || base;
}
// The question's vectors for the short list (before planning; awaited by the caller within a short time). The report's
// document vectors must be ready: if not, they are started in the background and this question uses BM25 only.
// -> { fp, figure, list } or { reason }
async function queryVectors(question, { index = null, extraText = "", rid = "-", timeoutMs = embeddings.QUERY_TIMEOUT_MS } = {}) {
  let layer, sd;
  try { layer = layerFor(index); sd = searchDocs(layer); } catch { return { reason: "no_layer" }; }
  if (!sd.texts.length) return { reason: "no_documents" };
  if (!embeddings.ready(sd.fp)) {
    const p = embeddings.prepare(sd.texts, rid);
    if (p && p.catch) p.catch(() => {});
    return { reason: embeddings.status(sd.fp) === "failed" ? "unavailable" : "pending" };
  }
  const q = norm(`${question} ${extraText}`);
  const r = await embeddings.embedQuery([meaningQuery(q, layer), q], { timeoutMs, rid });
  if (!r.vectors) return { reason: r.reason || "error" };
  return { fp: sd.fp, figure: r.vectors[0], list: r.vectors[1] };
}
// (17 Dec 2026) the fingerprint of the report's search documents (the panel shows whether its search is ready)
function searchFingerprint(index = null) { try { return searchDocs(layerFor(index)).fp || null; } catch { return null; } }
// The report's document vectors made now (when a report is prepared): later questions don't wait for them
function warmSearch(index = null, rid = "warmup") {
  const sd = searchDocs(layerFor(index));
  return embeddings.prepare(sd.texts, rid);
}
const RRF_K = 60;
// reciprocal rank fusion of ranked id lists -> Map(id -> score)
function fuse(...ranked) {
  const out = new Map();
  for (const list of ranked) list.forEach((id, k) => out.set(id, (out.get(id) || 0) + 1 / (RRF_K + k + 1)));
  return out;
}

// question -> { figures: [{ name, label, why, about, domain, unit }], lists: [{ ref, noun, breaks: [names] }], time: [refs],
//               confidence: "named" | "related" | "none", embeddings (when search was given): "used" or why not,
//               closest: [names] (nothing found, the figures nearest in meaning: offered, never planned) }
// search: the question's vectors (queryVectors) or null: BM25 only, exactly as before embeddings
// (2.2.51) A figure that is a period or display copy of another ("Good Return YAGO", "Sales Qty (Ltr) MTD", "Good Return
// Daily", "Return vs LY Chip", "Sales (View)") and what a question must say to mean it. Display copies (chips, sparks,
// captions, a page's switchable "(View)" figure, a numbered copy) are never meant unless named in full.
const VARIANT_KINDS = [
  { name: /\b(chip|spark|caption|fill|colou?r|title|text|label|subtitle)\b|\(view\)|\(\d+\)\s*$|\btop\s*\d+\b(?!.*\bshare\b)|\bmonthly trend\b|\bday wise\b/i, asked: null },
  { name: /\b(yago|ly|sply|py|ya)\b|\b(last|prev(ious)?|prior) year\b|\byear ago\b/i, asked: /\b(last|previous|prior|same\s+\w+\s+last|same)\s+year\b|\bly\b|\byago\b|\bya\b|\byear\s+ago\b|\byoy\b|\bvs\.?\s+(?:\d{4}|last)\b|\b20\d\d\b/i },
  { name: /\bmtd\b/i, asked: /\bmtd\b|month\s+to\s+date|(?:this|current)\s+month\s+so\s+far|so\s+far\s+this\s+month/i },
  { name: /\bytd\b/i, asked: /\bytd\b|year\s+to\s+date|so\s+far\s+this\s+year|(?:this|current)\s+year\s+so\s+far/i },
  { name: /\bqtd\b/i, asked: /\bqtd\b|quarter\s+to\s+date/i },
  { name: /\bwtd\b/i, asked: /\bwtd\b|week\s+to\s+date/i },
  { name: /\b(prev|previous|last|prior)\s+(day|month|mtd|ytd|week)\b|\b(pm|lm)\b/i, asked: /\b(previous|last|prior)\s+(day|month|week)\b|\byesterday\b|\bmom\b/i },
  { name: /\b(latest|peak)\s+day\b/i, asked: /\blatest\b|\bpeak\b|\bbest\s+day\b|\bhighest\s+day\b/i },
  { name: /\bdaily\b/i, asked: /\bdaily\b|\b(?:per|each|every)\s+day\b|\bby\s+day\b|\ba\s+day\b|\bday\s+by\s+day\b/i },
];
function variantNotAsked(name, question) {
  const n = String(name || ""), q = String(question || "").toLowerCase();
  return VARIANT_KINDS.some(k => k.name.test(n) && !(k.asked && k.asked.test(q)));
}
// the figure a period or display copy is a copy of: the visible figure whose name holds the copy's own words without the
// copy's ("Good Return YAGO" -> Good Return Value; "Sales Qty (Ltr) MTD" -> Sales Qty (Ltr)); null when not one
function baseOfVariant(name, measures) {
  const strip = s => String(s).toLowerCase().replace(/\(view\)|\(\d+\)/g, " ").replace(/\b(yago|ly|sply|py|ya|mtd|ytd|qtd|wtd|pm|lm|daily|chip|spark|caption|fill|colou?r|title|text|label|trend|monthly|latest|peak|day|wise|prev|previous|last|prior|year|ago|month|week|top\s*\d+)\b/g, " ").replace(/[^a-z0-9%()]+/g, " ").trim();
  const core = strip(name).split(" ").filter(Boolean);
  if (!core.length) return null;
  const cands = (measures || []).filter(m => m && m.name !== name && !m.hidden && !VARIANT_KINDS.some(k => k.name.test(m.name))
    // (2.2.53: "Daily Sales Target" is no copy of "Month Sales Target") another period's figure is never the figure itself
    && (/\b(month|week|quarter|year)(ly)?\b/i.test(name) || !/\b(month|week|quarter|year)(ly)?\b/i.test(m.name)) && !/%/.test(m.name) === !/%/.test(name))
    .map(m => ({ m, w: String(m.name).toLowerCase().replace(/[^a-z0-9%()]+/g, " ").trim().split(" ").filter(Boolean) }))
    .filter(x => core.every(c => x.w.includes(c)))
    .sort((a, b) => a.w.length - b.w.length || a.m.name.localeCompare(b.m.name));
  return cands.length ? cands[0].m.name : null;
}

// (2.2.55: "how many shops does each salesman see" was refused for "shops", the report's customers) the everyday words for the
// report's lists (shop, outlet, rep), read as the list's own word, as everywhere else in the service
function ownListWords(q, layer) {
  if (!layer._nouns) layer._nouns = new Map();
  return q.split(" ").map(w => {
    if (w.length < 3) return w;
    if (!layer._nouns.has(w)) {
      let to = w;
      if (unknownWords(w, layer).length) { try { const c = language.nounColumn(w), l = c && layer.lists.find(x => x.ref === `${c.table}[${c.name}]`); if (l && l.said.noun && !l.said.noun.includes(" ")) to = /[^s]s$/.test(w) ? `${l.said.noun}s` : l.said.noun; } catch { to = w; } }
      if (layer._nouns.size < 5000) layer._nouns.set(w, to); else return to;
    }
    return layer._nouns.get(w);
  }).join(" ");
}
function shortlist(question, { index = null, hints = null, extraText = "", search = null } = {}) {
  const layer = layerFor(index);
  // asked: the question alone; q: with the chat's earlier words (extraText), for a follow-up that names no figure
  const asked = ownListWords(norm(question), layer);
  const q = ownListWords(norm(`${question} ${extraText}`), layer);
  const scores = new Map();   // figure index -> { s, why }
  const bump = (i, s, why) => { const x = scores.get(i) || { s: 0, why: [] }; x.s += s; if (why && !x.why.includes(why)) x.why.push(why); scores.set(i, x); };
  // named in full (its name, its label, the glossary's or the pages' words): the strongest evidence
  let namedHere = false;   // a figure named by the question itself (not only by the chat's earlier words)
  layer.figures.forEach((f, i) => {
    let best = null;
    for (const p of f.phrases) { const w = named(q, p.phrase); if (w && (!best || p.phrase.length + (p.said ? 0.5 : 0) > best.len)) best = { len: p.phrase.length + (p.said ? 0.5 : 0), phrase: p.phrase }; }
    if (best) bump(i, 100 + best.len * 2, `named "${best.phrase}"`);
    if (best && asked !== q && f.phrases.some(p => named(asked, p.phrase))) namedHere = true;
  });
  if (asked === q) namedHere = [...scores.values()].some(v => v.s >= 100);
  // (2.2.53, audit: "which salesmen visit fewer customers than planned", "invoices not settled", "and which one threw away
  // the most") the figures the question's own verbs and phrases name (Ask My Model's knowledge), always on the list
  const { figureWord } = require("./verbs");
  let spokenHere = false;
  for (const s of spokenFigures(asked)) {
    const i = layer.figures.findIndex(f => f.name === s.name);
    if (i < 0) continue;
    spokenHere = true;
    if ((scores.get(i)?.s || 0) < 100) bump(i, 95, `the question's word for it "${s.figure}"`);
    // ("wasted the most units": the glossary's figure in units, beside the one in money)
    const alt = UNIT_SAID.test(asked) ? language.unitsAlternative(s.name) : null, a = alt ? layer.figures.findIndex(f => f.name === alt) : -1;
    if (a >= 0 && (scores.get(a)?.s || 0) < 95) bump(a, 95, `"${s.figure}" in units`);
  }
  // ("sales in litres by category": the glossary's figure in units beside the one in money it names)
  if (UNIT_SAID.test(asked)) for (const [i, v] of [...scores]) {
    const alt = v.s >= 100 ? language.unitsAlternative(layer.figures[i].name) : null, a = alt ? layer.figures.findIndex(f => f.name === alt) : -1;
    if (a >= 0 && (scores.get(a)?.s || 0) < 95) bump(a, 95, `"${layer.figures[i].label}" in units`);
  }
  // (in a chat, a figure only the earlier words name stays below the ones the new question names)
  if (asked !== q && (namedHere || spokenHere)) layer.figures.forEach((f, i) => { const v = scores.get(i); if (v && v.s >= 100 && !f.phrases.some(p => named(asked, p.phrase))) v.s = 50; });
  // code read it (the rules' own reading): kept on the list
  if (hints?.measure) { const i = layer.figures.findIndex(f => f.name === hints.measure); if (i >= 0) bump(i, 80, "read by code"); }
  // A word the report has no meaning for, and no figure named in full: a partial match on the other words is not
  // evidence ("debtor days": "days" alone is in a few names); said, never guessed
  // (no word of the question that the report knows, beyond lists, periods and question words: "debtor days",
  // "rainfall by route"; "unpaid invoices" keeps "invoices", "where we did not sell along the coast" keeps "sell")
  // (judged on the question itself: in a chat, "total sales" after a share-of-shelf answer is a new figure the
  // report doesn't have, not a follow-up; the earlier words only help a question that names no figure, "by area")
  // (3 Dec 2026) business phrases read whole before their single words ("on track" = target achievement,
  // askmymodel-domain.json "phrases"): their words are no unknown figure word ("track"), their figure words are searched
  const phrases = phrasesIn(asked);
  const phraseWords = new Set(phrases.flatMap(p => p.form.split(" ")));
  const rest0 = qfNoLists(asked, layer);
  const rest = phrases.length ? [...rest0.split(" ").filter(w => !phraseWords.has(w)), ...phrases.flatMap(p => p.figure.split(" "))].join(" ") : rest0;
  const members = memberWords(asked, layer);
  // (2.2.22) a word typed like a name ("Panda Hypermarket", "Domino's", "d-mart") is a member to look up, not a figure the
  // report lacks: the plan goes on with the figure asked, and the name is checked before the answer (namesLeftOut)
  for (const w of asked.split(" ")) { try { if (w && shapes().looksLikeName(w, question, { typed: true })) members.add(w); } catch { /* none */ } }
  const strange = unknownWords(rest, layer).filter(w => !members.has(w));
  const content = rest.split(" ").filter(w => w && !ASKING.has(w) && !members.has(w) && !/^\d+(?:\.\d+)?%?$/.test(w));
  // described: the question's words against the figures' words (BM25), without the words that name a list
  // ("stock left on trucks by sub area": "area" says the list, not the figure)
  // (a phrase no figure is named by, "on track" in a report without the glossary's term: its figure words are searched)
  const qf = `${figureQuery(q, layer)}${phrases.length && !namedHere ? ` ${phrases.map(p => p.figure).join(" ")}` : ""}`;
  const f0 = i => `${layer.figures[i].name} ${layer.figures[i].label}`;
  // (2.2.54: a period or display copy nobody asked for is left out first; "Sales Last Year", "Sales Last 30 Days" and the like
  // took the places of the figures asked, and were dropped only afterwards)
  const fits = i => { const f = layer.figures[i]; return !f.copy && !f.helper && !variantNotAsked(f.name, asked); };
  const bm = layer.figureIndex.search(qf).filter(r => fits(r.id)).slice(0, 16);
  // (3 Dec 2026) and by meaning (embeddings): the two rankings fused by reciprocal rank fusion, in the same range as
  // the words' own scores, so a figure named in full still comes first. Only when the question has a word of its own
  // (not only lists, periods and question words: then the report's main figure, as before), and only with the
  // report's document vectors ready for this layer; else BM25 alone, exactly as before.
  const sd = search && search.fp ? searchDocs(layer) : null;
  const vecs = sd && sd.fp === search.fp ? embeddings.ready(sd.fp) : null;
  const useEmb = Boolean(vecs && search.figure && content.length);
  // (2.2.54) the question's words that no named figure explains ("how much money do shops still owe": all of them; "sales by
  // route": none)
  const covered = new Set([...scores.values()].flatMap(v => v.why).flatMap(w => [(w.match(/^named "(.+)"$/) || [])[1], (w.match(/^the question's word for it "(.+)"$/) || [])[1]].filter(Boolean).join(" ").split(" ")).filter(Boolean));
  for (const p of phrases) for (const w of p.form.split(" ")) covered.add(w);
  for (const w of asked.split(" ")) if (figureWord(w)) covered.add(w);
  for (const w of [...covered]) if (/ies$/.test(w)) covered.add(w.replace(/ies$/, "y"));   // ("productivities" named for "productivity")
  const stemOf = w => retrieval.wordsOf(w)[0] || w, stems = new Set([...covered].map(stemOf));
  // ("how far are we from target": how far is what is asked; "so far this month" is a period)
  const far = /\bfar\b/.test(asked) && !/\bso far\b/.test(asked);
  const left = qf.split(" ").filter(w => w && !covered.has(w) && !stems.has(stemOf(w)) && (!ASKING.has(w) || (w === "far" && far)) && !members.has(w) && !UNIT_OR_VALUE_SAID.test(w));
  const own = new Set();   // figures that keep a place on the list when others score higher
  // (a hidden figure only when the glossary or the pages name it: a model's own building blocks are never brought in by meaning)
  const known = i => !layer.figures[i].hidden || layer.figures[i].phrases.some(p => p.said);
  let byMeaning = [];
  if (useEmb) byMeaning = [...sd.figureDoc].filter(([i]) => fits(i)).map(([i, ds]) => [i, Math.max(...ds.map(d => embeddings.dot(search.figure, vecs[d])))]).sort((a, b) => b[1] - a[1]);
  // (3 Dec 2026: words and meaning fused by reciprocal rank fusion, in the range of the words' own scores, so a figure named
  // in full still comes first. 2.2.54: meaning only when a word is left unexplained, and then its nearest figures keep a
  // place: fused alone, half of the figures only meaning found were pushed off the list by weaker matches of common words)
  if (useEmb && (left.length || !covered.size)) {
    const words = bm.map(r => r.id), meaning = byMeaning.slice(0, 16).map(x => x[0]);
    const fused = fuse(words, meaning), max = Math.max(...fused.values());
    for (const [i, s] of fused) bump(i, 60 * s / max, words.includes(i) && meaning.includes(i) ? "related words and meaning" : words.includes(i) ? "related words" : "similar meaning");
    for (const i of meaning.filter(known).slice(0, KEEP_BY_MEANING)) own.add(i);
  } else for (const r of bm) bump(r.id, Math.min(60, r.score * 6), "related words");
  // (2.2.53, audit) and by the words no named figure covers ("missed visits", "visits per day", "what did we collect and
  // what is outstanding"): one generic word named in full hid the exact figure. The best three keep a place on the list
  if (scores.size && covered.size && left.length) {
    // (2.2.59, full review 24 Dec 2026: worked out again for every figure, a long question held the server for over a second)
    const leftForms = new Set(left.flatMap(w => retrieval.wordsOf(w)));
    const again = layer.figureIndex.search(qf).filter(r => { const f = layer.figures[r.id]; return !f.copy && !f.helper && !(scores.get(r.id)?.s >= 95); })
      .filter(r => { const has = ` ${norm(`${f0(r.id)}`)} `; return retrieval.wordsOf(has).some(x => leftForms.has(x)); }).slice(0, 3);
    for (const r of again) own.add(r.id);
  }
  // (2.2.54) a very near meaning (embeddings.js strongMatch) is evidence of its own: "when do the routes set off" is another way
  // of saying Route Start Time, though the report has none of its words. Offered to the AI, never answered by itself.
  const strong = useEmb && (left.length || !covered.size) ? byMeaning.filter(x => x[1] >= embeddings.strongMatch() && known(x[0])).slice(0, 3).map(x => x[0]) : [];
  for (const i of strong) { own.add(i); if ((scores.get(i)?.s || 0) < 60) bump(i, 60, "another way of saying it"); }
  if (strange.length && content.length === strange.length && !namedHere && !spokenHere) {
    if (strong.length) { for (const i of [...scores.keys()]) if (!strong.includes(i)) scores.delete(i); } else scores.clear();
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1].s - a[1].s);
  const top = ranked.length ? ranked[0][1].s : 0;
  // (figures far behind the best one are noise: a word shared with many names)
  // (2.2.51, live 22 Dec 2026: "customers who returned more than they bought" was offered Good Return YAGO, Good Return
  // Daily YAGO, Good Return MTD... and the AI took the year-ago one) a period or display copy of a figure is offered only
  // when the question asks for that period or names the figure in full
  const room = covered.size ? MAX_FIGURES : MAX_UNNAMED;
  const picked = ranked.filter(([i, v]) => v.s >= 100 || !variantNotAsked(layer.figures[i].name, asked))
    .filter(([i, v], k, a) => own.has(i) || v.s >= Math.min((a[0] ? a[0][1].s : top) * 0.25, 40))
    // (their places are kept when many others are named; never one of the figures the question names, review: "sales, wastage,
    // collection, outstanding and productivity" lost its collection to a guess by meaning)
    .filter(([i, v], k, a) => v.s >= 95 || k < room - a.slice(room).filter(([j]) => own.has(j)).length || own.has(i)).slice(0, room).map(([i, v]) => ({ ...layer.figures[i], why: v.why.join("; "), score: v.s }));
  // No figure found, and every word of the question is a list, a period, a ranking or a question word ("which
  // routes declined most from 2023 to 2024?"): the report's main figure, as everywhere else in the bridge. A word
  // the report doesn't know ("rainfall by route") is never read as the main figure.
  if (!picked.length && !unknownWords(asked, layer).filter(w => !members.has(w)).length) {
    const main = require("../powerbi/state").primaryMeasureName();
    const f = main && layer.figures.find(x => x.name === main);
    if (f) picked.push({ ...f, why: "the report's main figure (no figure named)", score: 1 });
  }
  const confidence = picked.some(f => f.score >= 100) ? "named" : picked.length && picked[0].score > 1 ? "related" : picked.length ? "main" : "none";
  // the lists: named in the question first, then those that break the picked figures down (relationship direction)
  const facts = [...new Set(picked.flatMap(f => f.facts))];
  const breaksOf = l => (index ? picked.filter(f => f.facts.length && semantic.columnFilters(index, l.table, f.facts)).map(f => f.name) : picked.map(f => f.name));
  const lscore = new Map();
  // (named by its own noun or name; named only by its table's word, "salesman" for every Or_Salesman column: its everyday lists)
  layer.lists.forEach((l, i) => {
    for (const [kind, w] of Object.entries(l.said)) {
      if (!w || w.length < 3 || !named(q, w) || (kind !== "name" && !everyday(l))) continue;
      lscore.set(i, Math.max(lscore.get(i) || 0, 100 + w.length * 3 - (kind === "table" ? 20 : 0) + (/name|description/i.test(l.name) ? 5 : 0) - (/\d$/.test(l.name) ? 3 : 0)));
    }
  });
  for (const b of hints?.breakdowns || []) { const i = layer.lists.findIndex(l => l.ref.replace(/'/g, "") === String(b.column).replace(/'/g, "")); if (i >= 0) lscore.set(i, Math.max(lscore.get(i) || 0, 150)); }
  // (found by shared words only: an everyday list, never a contact, address, Arabic or audit column)
  const listWordsHit = layer.listIndex.search(q).slice(0, 10).filter(r => everyday(layer.lists[r.id]));
  for (const r of listWordsHit) lscore.set(r.id, Math.max(lscore.get(r.id) || 0, r.score * 5));
  // (3 Dec 2026) a split asked for ("by", "per", "each", "wise") that names no list of the report: the 2 everyday lists
  // nearest in meaning, fused with those found by shared words (a list the question names is never displaced)
  if (useEmb && search.list && ![...lscore.values()].some(v => v >= 100) && /\b(by|per|each|every|across|wise)\b/.test(asked)) {
    const near = [...sd.listDoc].map(([i, d]) => [i, embeddings.dot(search.list, vecs[d])]).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]);
    const fused = fuse(listWordsHit.map(r => r.id), near), max = Math.max(...fused.values());
    for (const [i, v] of fused) lscore.set(i, Math.max(lscore.get(i) || 0, 30 * v / max));
  }
  let lists = [...lscore.entries()].sort((a, b) => b[1] - a[1]).map(([i]) => ({ ...layer.lists[i] })).map(l => ({ ...l, breaks: breaksOf(l) }));
  // a list that breaks down none of the figures is no use to them (unless nothing is known of the figures' tables)
  if (facts.length) lists = lists.filter(l => l.breaks.length);
  // the everyday lists of the picked figures' own tables, when the question names none: room for "top 10 ..." readings
  if (lists.length < 3 && index && facts.length) {
    const own = layer.lists.filter(l => everyday(l) && /name|description/i.test(l.name) && picked.some(f => f.facts.length && semantic.columnFilters(index, l.table, f.facts)))
      .filter(l => !lists.some(x => x.ref === l.ref))
      // (2.2.53: "who owes us the most" was offered areas and categories, never customers) first the lists a picked
      // figure's own name counts or names ("Customers with Outstanding"), then as the report has them
      .map((l, k) => ({ l, k, named: [l.noun, l.said?.table].filter(Boolean).some(w => picked.some(f => named(norm(f.name), norm(w)))) ? 0 : 1 })).sort((a, b) => a.named - b.named || a.k - b.k).map(x => x.l)
      .slice(0, 4).map(l => ({ ...l, breaks: breaksOf(l) }));
    lists = [...lists, ...own];
  }
  lists = lists.slice(0, MAX_LISTS);
  const time = ["day", "week", "month", "quarter", "year"].map(u => { try { return shapes().timeColumnRef(u); } catch { return null; } }).filter(Boolean);
  // nothing found and the question's own word is unknown to the report: the figures nearest in meaning, to offer (never planned)
  // (only figures a viewer knows: visible ones, or hidden ones the glossary or the pages name; the nearest few)
  const nearest = byMeaning.filter(([i]) => known(i));
  // (3 Dec 2026) nothing found for a business phrase ("on track" in a report with no target figure): said for the whole
  // phrase, never as one of its words, and no "Did you mean" buttons for a word of it
  const unknownHere = picked.length ? [] : unknownPhrase(phrases.length ? rest0.split(" ").filter(w => !phraseWords.has(w)).join(" ") : rest0, layer).filter(w => !members.has(w));
  const phrase = !picked.length && phrases.length && !unknownHere.length ? phrases[0] : null;
  // (2.2.56) told to the AI beside the list: the figure nearest in meaning, when the question has words no named figure explains
  // (study questions: "unpaid bills" planned as Customer Count, Open Invoices was far nearer). Not with a "not" or "without" in
  // the question: the search can't tell "with a sale" from "without a sale"
  const inList = useEmb && left.length ? byMeaning.filter(([i]) => fitsNegation(question, layer.figures[i]) && picked.some(f => f.name === layer.figures[i].name)) : [];
  const near = inList.length && inList[0][1] >= NEAR_NOTE ? inList.filter(x => x[1] >= inList[0][1] - 0.02).slice(0, 2).map(([i]) => layer.figures[i].name) : [];
  const closest = !picked.length && !phrase && useEmb && nearest.length ? nearest.filter(x => x[1] >= nearest[0][1] - 0.03).slice(0, 3).map(([i]) => layer.figures[i].name) : [];
  return { figures: picked, lists, time: [...new Set(time)], confidence, unknown: phrase ? phrase.form.split(" ") : unknownHere,
    ...(phrase ? { phrase: { form: phrase.form, figure: phrase.figure, about: phrase.about } } : {}),
    ...(search ? { embeddings: useEmb ? "used" : search.reason || (!content.length ? "not_needed" : "stale") } : {}), closest, near };
}

// (3 Dec 2026) Figures that fit a question equally: the value and the quantity of one subject ("wastage this month":
// Wastage Value and Wastage Qty (Ltr), the twins choosePrimaryMeasure pairs, model-catalog.js). Asked which, with one
// ready question per figure (the visual's clarify buttons), instead of a silent pick. Not when the question says a
// unit or value word, names a longer figure ("wastage target", "wastage %"), a glossary or page term it uses names one
// of them, or one of them is the report's main figure (bare "sales": the main figure decides).
// -> null or { subject, figures: [names], options: [{ label, question }] } (askText: the question as typed, for the options)
const UNIT_OR_VALUE_SAID = /\b(values?|amounts?|amt|revenue|money|worth|cost|qty|quantity|quantities|volumes?|units?|litres?|liters?|ltrs?|pcs|pieces?|kgs?|cases?|cartons?|count|number|%|percent|percentage|share|rate|ratio)\b|%/i;
function twinChoice(question, { index = null, askText = question } = {}) {
  const { measureSubject, UNIT_WORD, MONEY_WORD } = require("../powerbi/model-catalog");
  const q = norm(question);
  if (!q || UNIT_OR_VALUE_SAID.test(q)) return null;
  const layer = layerFor(index);
  const groups = new Map();
  for (const f of layer.figures) {
    if (f.copy || f.helper || !(UNIT_WORD.test(f.name) || MONEY_WORD.test(f.name))) continue;
    const s = measureSubject(f.name);
    if (s && s.length >= 3) groups.set(s, [...(groups.get(s) || []), f]);
  }
  let best = null;
  for (const [subject, fs] of groups) {
    if (!fs.some(f => MONEY_WORD.test(f.name) && !UNIT_WORD.test(f.name)) || !fs.some(f => UNIT_WORD.test(f.name))) continue;
    if (!named(q, subject)) continue;
    if (!best || subject.length > best.subject.length) best = { subject, figures: fs };
  }
  if (!best) return null;
  // a longer figure name the question says: that figure, not the twins
  const subjectWords = best.subject.split(" ");
  const strip = n => norm(String(n).replace(new RegExp(UNIT_WORD.source, "gi"), " ").replace(new RegExp(MONEY_WORD.source, "gi"), " ")).split(" ").filter(Boolean);
  for (const f of layer.figures) {
    if (best.figures.includes(f)) continue;
    const words = strip(f.name);
    if (!subjectWords.every(w => words.includes(w))) continue;
    const extra = words.filter(w => !subjectWords.includes(w));
    if (extra.length && extra.every(w => named(q, w))) return null;
  }
  // the report's main figure decides
  const main = require("../powerbi/state").primaryMeasureName();
  if (best.figures.some(f => f.name === main)) return null;
  // a glossary or page term the question uses that names one of them decides
  const { measureRefsIn } = require("./glossary-check");
  const names = layer.figures.map(f => f.name);
  for (const t of language.terms()) {
    if (!t || !t.term || !t.means) continue;
    if (!String(t.term).split(/\s*[/,;|]\s*/).map(p => norm(p)).some(w => w.length >= 2 && named(q, w))) continue;
    const first = String(measureRefsIn(t.means, names)[0] || "").toLowerCase();
    // (2.2.69: "van load" is Net Load Value in the glossary; asked back once the model had a Load Value and a Load Qty too) or a longer figure of the same subject
    if (first && (best.figures.some(f => f.name.toLowerCase() === first) || subjectWords.every(w => strip(first).includes(w)))) return null;
  }
  const re = new RegExp(`\\b${subjectWords.map(w => w.replace(/[^a-z0-9%]/gi, "")).join("\\W+")}(?:s|es)?\\b`, "i");
  if (!re.test(askText)) return null;
  const ordered = [...best.figures.filter(f => !UNIT_WORD.test(f.name)), ...best.figures.filter(f => UNIT_WORD.test(f.name))].slice(0, 4);
  // (each option names its figure with its unit or value word, so asking it again is never asked back)
  const say = f => (UNIT_OR_VALUE_SAID.test(String(f.label || "")) ? String(f.label) : f.name);
  // (a replacer function: a figure's name is text, never a replacement pattern: "Sales $& Value")
  return { subject: best.subject, figures: ordered.map(f => f.name), options: ordered.map(f => ({ label: say(f), question: askText.replace(re, () => say(f).toLowerCase()) })) };
}

// the question without the words that name a list ("debtor days by region" -> "debtor days")
function qfNoLists(q, layer) {
  const drop = new Set();
  for (const l of layer.lists) for (const w of [norm(l.noun), norm(l.name)]) { const hit = w.length >= 3 ? named(q, w) : null; if (hit) for (const x of hit.split(" ")) drop.add(x); }
  return q.split(" ").filter(w => !drop.has(w)).join(" ");
}
// The words that name what the report doesn't have, as a phrase: from the first unknown word on, up to a joining
// word ("debtor days by region" -> "debtor days")
const JOIN = new Set("by of in on at to for from with and or vs per the a an is are was were this last next".split(" "));
function unknownPhrase(q, layer) {
  const words = q.split(" "), unknown = new Set(unknownWords(q, layer));
  const i = words.findIndex(w => unknown.has(w));
  if (i < 0) return [];
  const out = [];
  for (let k = i; k < words.length && !JOIN.has(words[k]) && out.length < 4; k++) out.push(words[k]);
  return out;
}
// The question's words this report has no meaning for: not in any figure's or list's words, nor a period, a
// ranking, a comparison or an everyday question word.
const ASKING = new Set(("which what who whom whose how when where why is are was were be been do does did done the a an of in on at to for from by with " +
  "and or vs versus than compared compare comparison between show me give tell list get see find most least more less top bottom best worst highest " +
  "lowest biggest smallest largest greatest declined decline dropped drop fell fall grew grow growth rose rise increased increase decreased decrease " +
  "change changed changes up down each every all any total overall our my we us please number count many much rank ranking ranked trend trends " +
  "monthly weekly daily yearly quarterly annual so far ytd mtd qtd wtd last this next previous current same period periods today yesterday " +
  "day days week weeks month months quarter quarters year years date dates time wise only just about give performance performing perform performed performs doing going " +
  "did had has have it its was not no zero none without excluding except doesn didn isn aren wasn weren hasn haven hadn wouldn couldn shouldn people person persons folks guys").split(" "));
// Words that name members, not figures: what follows "in", "for", "at", "from", "of", "called" ("in dubai area",
// "for route GB03", "customer al noor"): the model's values aren't in the layer, and are looked up live by code
const MEMBER_LEAD = new Set(["in", "for", "at", "from", "called", "named", "within", "inside", "excluding", "except", "without", "only"]);
function memberWords(q, layer) {
  const words = q.split(" "), out = new Set();
  const listWord = new Set(layer.lists.flatMap(l => [l.said.noun, l.said.table].filter(Boolean).flatMap(w => w.split(" "))).flatMap(w => [w, `${w}s`]));
  for (let i = 0; i < words.length; i++) {
    if (!MEMBER_LEAD.has(words[i]) && !listWord.has(words[i])) continue;
    for (let k = i + 1; k < words.length && k <= i + 4; k++) { if (JOIN.has(words[k]) || listWord.has(words[k])) break; out.add(words[k]); }
  }
  return out;
}
// (2.2.26) a month's own name only: the pattern was "starts with jan / mar / dec ...", so "Markets", "Marhaba",
// "Decathlon" and "Novotel" counted as month words, were never looked up as names, and the answer was for everyone
const MONTH_WORD = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/;
const NUMBER_WORD = /^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)$/;
function unknownWords(q, layer) {
  if (!layer._known) {
    const known = new Set();
    const text = [...layer.figures.map(f => [f.name.replace(/([a-z])([A-Z])/g, "$1 $2"), f.label, ...f.phrases.map(p => p.phrase), f.about].join(" ")), ...layer.lists.map(l => l.words.join(" "))].join(" ");
    for (const w of norm(text).split(" ")) known.add(w);
    for (const w of retrieval.wordsOf(text, { report: true })) known.add(w);
    layer._known = known;
  }
  const one = w => w.replace(/(ies)$/, "y").replace(/([^s])s$/, "$1");
  // (the same word forms retrieval uses: "sell" is "sale", "sold" is "sale")
  const asWord = w => retrieval.wordsOf(w)[0] || w;
  return q.split(" ").filter(w => w && !/^\d+(?:\.\d+)?%?$/.test(w) && !NUMBER_WORD.test(w) && !MONTH_WORD.test(w) && !/^q[1-4]$/.test(w)
    && !ASKING.has(w) && !layer._known.has(w) && !layer._known.has(one(w)) && !layer._known.has(asWord(w)));
}
// The short list as the lines the AI reads with the question (names exactly as the plan must write them).
function shortlistText(sl) {
  if (!sl || !sl.figures.length) return "";
  const fig = f => `- ${f.name}${f.label && norm(f.label) !== norm(f.name) ? ` ("${f.label}")` : ""}${f.about ? `: ${f.about}` : ""}${f.domain || f.unit ? ` [${[f.domain, f.unit === "value" ? "an amount" : f.unit === "count" ? "a count" : f.unit === "quantity" ? "units" : f.unit === "percent" ? "a %" : null].filter(Boolean).join(", ")}]` : ""}`;
  // (two lists said the same way, "customer" and "customer", can't be told apart: the later ones by their own name)
  const nouns = sl.lists.map(l => norm(l.noun || ""));
  const list = (l, i) => `- ${l.ref}${l.noun && nouns.indexOf(norm(l.noun)) === i ? ` (${l.noun})` : ""}${l.breaks && l.breaks.length && l.breaks.length < sl.figures.length ? ` breaks down only: ${l.breaks.join(", ")}` : ""}`;
  return `FIELDS FOR THIS QUESTION (found in the report's model for it; use ONLY these names, exactly as written)\nMeasures:\n${sl.figures.map(fig).join("\n")}\n` +
    `${sl.lists.length ? `Columns for breakdowns and filters:\n${sl.lists.map(list).join("\n")}\n` : ""}Time columns: ${sl.time.join(", ")}\n`;
}

// (2.2.22) The report's business terms that apply to one question (RAG, like its fields): a term whose words the
// question uses, then terms about a figure or list on its short list; at most 8. Before, every term of the glossary
// was in the instructions of every question (the instructions grew with the glossary, up to the AI's budget).
const MAX_TERMS = 8;
// Only terms whose words the question uses (measured on the real AI: terms merely related to a short-listed figure
// pulled it to that figure, "van stock" for "stock left on the trucks"), and never a term whose words are only part
// of a longer list the question names ("customer" inside "customer category").
// (2.2.53, real-model test: "who starts late in the morning" was offered Route Start Time and refused, "no measure for it")
// what the question's own verbs and business phrases mean in this report (Ask My Model's knowledge, askmymodel-domain.json):
// [{ said, figure, name, about, phrase }]
function spokenFigures(text) {
  const { figureWord } = require("./verbs");
  const t = norm(text), out = [];
  const add = (said, figure, about, phrase, prefer = null) => {
    // (the figure of exactly that name first, its unit left off: "Daily Sales Target (Ltr)", not the "sales target" in it)
    const byName = n => plannerMeasures().find(x => norm(String(x.name).replace(/\s*\([^)]*\)\s*$/, "")) === n) || null;
    let m = (prefer && byName(prefer)) || byName(figure);
    try { m = m || shapes().namedMeasure(figure); } catch { m = null; }
    // (2.2.54, review: "sold" meant the page's switchable copy "Sales (View)", which is never offered, so nothing said Sales Value)
    if (m && variantNotAsked(m.name, t)) { const figures = figureCandidates(), own = figures.find(x => x.name === baseOfVariant(m.name, figures)); m = own || m; }
    if (m && m.name && !out.some(x => x.name === m.name)) out.push({ said, figure, name: m.name, about: about || "", phrase });
  };
  const phrases = phrasesIn(t);
  for (const p of phrases) add(p.form, p.figure, p.about, true, p.prefer);
  for (const w of new Set(t.split(" "))) { const f = figureWord(w); if (f && !phrases.some(p => p.form.split(" ").includes(w))) add(w, f, "", false); }
  return out;
}
const NEAR_NOTE = 0.68;
const UNIT_SAID = /\b(units?|quantity|qty|volume|pieces|pcs|cases?|cartons?|litres?|liters?|ltrs?|kgs?|kilos?)\b/;
function shortlistTerms(question, sl, { extraText = "" } = {}) {
  const q = norm(`${question} ${extraText}`);
  // (a list's words: its noun, its column's name, its table's name: "customer category" is Or_Customer Category's)
  const longer = (sl?.lists || []).flatMap(l => [l.noun, ...(l.words || [])].map(w => norm(w || ""))).filter(w => w.includes(" ") && named(q, w));
  // (a verb with a unit word, "wasted the most units", is left to the figure's unit pair)
  const said = spokenFigures(question).filter(s => (sl?.figures || []).some(f => f.name === s.name) && (s.phrase || !UNIT_SAID.test(q)))
    .map(s => `- "${s.said}" in this question: measure ${s.name}${s.about ? ` (${s.about})` : ""}`);
  for (const e of language.terms()) {
    if (!e || !e.term || !e.means || e.page) continue;
    const hit = String(e.term).split(/\s*[/,;|]\s*/).map(p => norm(p)).find(w => w.length >= 2 && named(q, w) && !longer.some(L => L !== w && ` ${L} `.includes(` ${w} `)));
    if (hit) said.push(`- ${e.term}: ${String(e.means).replace(/^the (measure|column) /i, "$1 ")}`);
  }
  const near = (sl?.near || []).filter(n => !said.some(s => s.includes(n)));
  if (near.length) said.unshift(`- nearest in meaning to the whole question: ${near.map(n => `measure ${n}`).join(" or ")}`);
  return said.slice(0, MAX_TERMS);
}

// (2.2.22) the words of a text this report has no meaning for (no figure's, list's or glossary's word), for the check
// that a name in the question is never left out of the answer (shapes.js namesLeftOut)
function reportUnknownWords(text) { return unknownWords(norm(text), layerFor(null)); }

// (2.2.24) only words that ask ("how did we do", "show me the total"): nothing that names a figure, a list or a condition
const onlyAskingWords = text => norm(text).split(" ").filter(Boolean).every(w => ASKING.has(w) || /^\d+$/.test(w));

const isAskingWord = w => ASKING.has(String(w).toLowerCase()) || JOIN.has(String(w).toLowerCase());

// (2.2.56) What a figure is about, in single words: its name, label, description, the words the glossary and pages use for it, and
// Ask My Model's everyday ways of saying it. The checks after the AI compared a question with a figure's NAME only, and threw away
// right choices ("visits that ended without a sale" -> Unproductive Calls refused, for "visits" is Total Calls Made).
const stems = text => new Set(retrieval.wordsOf(norm(text)));
function aboutWords(name, index = null) {
  const layer = layerFor(index), i = layer.figures.findIndex(f => f.name === name);
  if (i < 0) return null;
  layer._about = layer._about || new Map();
  if (!layer._about.has(name)) { const f = layer.figures[i], sd = searchDocs(layer), ds = sd.figureDoc.get(i) || []; layer._about.set(name, stems([spacedName(f.name), f.label, f.about, ...f.phrases.map(p => p.phrase), ...ds.map(d => sd.texts[d])].join(" "))); }
  return layer._about.get(name);
}
// the question's own words: no list, no period, no question word
function ownWords(question, layer) {
  const lists = new Set([...layer.lists.flatMap(l => l.words).flatMap(w => w.split(" "))].flatMap(w => [...stems(w)]));
  return [...new Set(norm(question).split(" ").filter(w => w.length > 2 && !ASKING.has(w) && !saysNoFigure(w) && !MONTH_WORD.test(w) && !/^\d/.test(w)).flatMap(w => [...stems(w)]))].filter(w => !lists.has(w));
}
// (2.2.63: "visits where we sold nothing" was no question about something not done, so Unproductive Calls didn't fit it)
const NEGATED = /\b(?:without|no|not|never|none|non|nothing|nobody|neither|nor|cannot|refus\w*|\w+n['’]t|(?:do|does|did|is|are|was|were|has|have|had|ca|wo|would|could|should)n\s?t|un(?!it|til|der|ique|load)[a-z]{5,}|missed|missing|fail\w*)\b/i;
// (2.2.63) the search can't tell "with a sale" from "without a sale", so after a "not", "nothing" or "without" a figure near in meaning
// counts only when it is itself about something not done ("Unproductive Calls", "Planned Calls Not Visited")
const fitsNegation = (question, f) => !NEGATED.test(question) || Boolean(f) && NEGATED.test(`${f.name} ${f.label || ""}`);
// The words of the question a figure explains (its meaning), those of `than` left out
function explains(name, question, { than = null, index = null } = {}) {
  try {
    const layer = layerFor(index), about = aboutWords(name, index), other = than ? aboutWords(than, index) : null;
    return about ? ownWords(question, layer).filter(w => about.has(w) && !(other && other.has(w))) : [];
  } catch { return []; }
}
// A plan's figure says what the question means better than the figure one of its words names: it explains that word too, and at
// least one more of the question's own words, and both or neither are about something NOT done (never "visits with a sale" for
// "visits without one"). Not for a list of figures ("sales and returns"): each is asked.
function saysItBetter(name, named, question, { index = null } = {}) {
  try {
    if ((require("./plan-checks").figuresListed(question) || []).length > 1) return false;
    const layer = layerFor(index), f = layer.figures.find(x => x.name === name), about = aboutWords(name, index);
    if (!f || !about || ![...stems(named.phrase)].every(w => about.has(w))) return false;
    // (review: Productive Calls' description says "planned and unplanned", so it passed for "visits without a sale") by its name
    if (NEGATED.test(question) !== NEGATED.test(`${f.name} ${f.label}`)) return false;
    // (review: "how many visits were productive" with Time per Productive Customer) a time is asked for as a time, a rate as a rate
    const timely = t => /\b(?:time|duration|minutes?|hours?|long|late|early|when)\b/i.test(t);
    if (timely(question) !== timely(`${f.name} ${f.label}`)) return false;
    // (review: "sales net of returns" with Gross Sales, "visits outside the plan" with Planned Calls) a word that takes something
    // off, or turns it round, must be one the figure itself is described with
    const turns = norm(question).match(/\b(?:excluding|exclude|except|less|minus|net|after|before|outside|instead|beyond|over|under|above|below)\b/g) || [];
    if (turns.some(w => ![...stems(w)].some(x => about.has(x)))) return false;
    // (review: "returns of expired products" with all wastage) a word that is another figure's own ("expired", "damaged") asks for that one
    const { figureWord, phrasesIn } = require("./verbs"), inPhrase = new Set(phrasesIn(norm(question)).flatMap(p => p.form.split(" ")));
    // (2.2.63: "visits where we sold nothing" was refused for "sold", Sales Value's word) in a question about something not done, a word the
    // figure is described with says what was not done
    if (NEGATED.test(question)) for (const w of norm(question).split(" ")) if (stems(w).size && [...stems(w)].every(x => about.has(x))) inPhrase.add(w);
    if (!turns.length && norm(question).split(" ").some(w => { const g = !inPhrase.has(w) && !named.phrase.split(" ").includes(w) && w.length > 3 && !ASKING.has(w) ? figureWord(w) || w : null; if (!g) return false; let m = null; try { m = shapes().namedMeasure(g); } catch { m = null; } return Boolean(m && m.name && m.phrase && m.name !== name && m.name !== named.name); })) return false;
    return explains(name, question, { than: named.name, index }).length > 0;
  } catch { return false; }
}
// (2.2.56) the listed figure that is far nearer in meaning to the question than the plan's own: { name, than, about } or null.
// Measured on the study questions (0.69 and 0.06 or more): never wrong where the AI had picked right; the AI itself has the last
// word (server.js, second look). After a "not" or "without" only a figure about something not done counts: see `fitsNegation`
const NEARER = 0.69, NEARER_BY = 0.06;
function nearerFigure(plan, question, search, { index = null, listed = [] } = {}) {
  try {
    if (!plan || plan.intent !== "data" || !Array.isArray(plan.measures) || !plan.measures.length || plan.measures.length > 1 || typeof plan.measures[0] !== "string") return null;
    // (2.2.63) "no sales" already kept as a condition: a figure for what was not done would turn it round twice
    if (NEGATED.test(question) && Array.isArray(plan.having) && plan.having.some(h => /zero|blank|<=|</i.test(String(h?.op || "")) || (h?.op === "=" && Number(h.value) === 0))) return null;
    if ((require("./plan-checks").figuresListed(question) || []).length > 1) return null;
    const layer = layerFor(index), sd = searchDocs(layer), vecs = search && search.fp && search.fp === sd.fp ? embeddings.ready(sd.fp) : null;
    if (!vecs || !search.figure) return null;
    const score = n => { const i = layer.figures.findIndex(f => f.name === n), ds = i >= 0 ? sd.figureDoc.get(i) : null; return ds ? Math.max(...ds.map(d => embeddings.dot(search.figure, vecs[d]))) : null; };
    const mine = plan.measures.map(score).filter(x => x !== null);
    if (!mine.length) return null;
    const best = listed.map(n => [n, score(n)]).filter(x => x[1] !== null && !plan.measures.includes(x[0]) && fitsNegation(question, layer.figures.find(f => f.name === x[0])) && !variantNotAsked(x[0], norm(question))).sort((a, b) => b[1] - a[1])[0];
    // (review: "above 5000" kept its number when Sales Value became Wastage %) an amount and a rate are never swapped under a condition
    if (best && Array.isArray(plan.having) && plan.having.length && /%/.test(best[0]) !== /%/.test(plan.measures[0])) return null;
    if (!best || best[1] < NEARER || best[1] - Math.max(...mine) < NEARER_BY) return null;
    // (a figure the question names word for word is what is asked, whatever is near)
    if (plan.measures.some(n => layer.figures.find(f => f.name === n)?.phrases.some(p => p.phrase.includes(" ") && named(norm(question), p.phrase)))) return null;
    const said = n => { const f = layer.figures.find(x => x.name === n); return `${n}${f?.about ? ` - ${f.about}` : ""}`; };
    return { name: best[0], than: plan.measures.join(" and "), mine: said(plan.measures[0]), its: said(best[0]) };
  } catch { return null; }
}
// The figures so near in meaning to the question that they are another way of saying it (names, at most 3), or []
// near: true: also one that is only near (told to the AI, never answered by itself)
function meansFigures(question, search, index = null, { near: alsoNear = false } = {}) {
  try {
    const layer = layerFor(index), sd = searchDocs(layer), vecs = search && search.fp === sd.fp ? embeddings.ready(sd.fp) : null;
    if (!vecs || !search.figure) return [];
    const near = alsoNear ? Math.min(NEAR_NOTE, embeddings.strongMatch()) : embeddings.strongMatch();
    return [...sd.figureDoc].filter(([i]) => !variantNotAsked(layer.figures[i].name, norm(question)) && !layer.figures[i].hidden).map(([i, ds]) => [layer.figures[i].name, Math.max(...ds.map(d => embeddings.dot(search.figure, vecs[d])))])
      .filter(x => x[1] >= near).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
  } catch { return []; }
}
// a word that says nothing about which figure is asked ("does", "each", "off")
const saysNoFigure = w => ASKING.has(w) || /^(?:off|out|away|in|on|see|sees|set|sets|go|goes|went|get|gets|got|come|comes|came|take|takes|took|make|makes|made|have|having|still|really|actually|they|them|their|there|he|she|you|your|i|can|could|will|would|should|may|might|if|because|so|too|also|even|yet|ever|never|always|often|usually)$/.test(w);
module.exports = { nearerFigure, explains, saysItBetter, meansFigures, saysNoFigure, _figureCalled: w => figureCalled(w, layerFor(null).figures), _search: index => { const layer = layerFor(index); return { layer, ...searchDocs(layer) }; }, _meaningQuery: (q, index) => meaningQuery(norm(q), layerFor(index)), spokenFigures, variantNotAsked, baseOfVariant, isAskingWord, onlyAskingWords, queryVectors, searchFingerprint, reportUnknownWords, shortlist, shortlistTerms, shortlistText, layerFor, twinChoice, warmSearch, _reset: () => { CACHE = new WeakMap(); } };
