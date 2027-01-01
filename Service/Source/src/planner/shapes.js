"use strict";
// Question shapes code reads without the AI (the AI is slow on a CPU and sometimes adds things nobody
// asked for). One measure named in full, plus any of:
//   a ranking      "top 10 items by sales", "bottom 5 routes by sales value", "which route has the highest sales"
//   a breakdown    "sales by region", "sales by month", "monthly sales", "sales trend"
//   a member       "sales in Kathmandu", "sales value for route R7", "top 5 items by sales in West"
//   two breakdowns "monthly sales by area", "sales by year and month", "sales by area and route"
//   a member's share "what % of sales is Abha", "Abha area's share of sales", "share of route R7 in sales"
// Periods ("this month", "July 2025") are taken out of the question before this runs. Anything more
// (calculations, comparisons, several measures or filters, unusual wording) still goes to the AI.
// Also: misspelt shape words ("leaset" -> least).
const { detectCalc } = require("./words");
const { act, cat, figureColumns, figureRef, language, plannerColumns, plannerMeasures, primaryMeasureName } = require("../powerbi/state");
const { monthColumnRef, rateLike } = require("./calculations");
const { executeDax, queryScope } = require("../powerbi/dax-runner");
const { log } = require("../logging/logger");
const { measureRefsIn } = require("./glossary-check");

const FILLER = new Set(("what is was are were the our my total overall show me give tell get see of all a an please us " +
  "which who has have had with that sold selling made make value values amount amounts list plot draw display " +
  // (2.2.20) a unit says how a figure is measured, not which one ("Actual SOS (Meter)": shelf length in meters)
  "meter meters metre metres " +
  // (2.2.21) politeness and hurry words name nothing ("show me sales kindly" was looked up as a name "kindly")
  "kindly pls plz pl just quickly quick asap now " +
  // (2.2.22) "can you show sales by area", "could you give me ...": the asking, not the question
  "can could would will you u").split(" "));
// Words that mean the question needs more than this reader understands.
const BLOCK = /\b(per|ratio|share|vs|versus|compare\w*|than|growth|grow\w*|change\w*|increase\w*|decrease\w*|declin\w*|drop\w*|fell|fall\w*|rose|explain|why|how|average|avg|mean|median|target|budget|plan|forecast|without|except|exclud\w*|not|no|zero|only|between|and|or|each\s+day|percent\w*|%|contribution|cumulative|running|ytd|mtd|rank\w*|first|last|latest|earliest|date)\b/;
const SHARE_WORDS = /(?:^|\s)(?:%|percent(?:age)?s?|pct|contribution|share)(?=\s|$)/;
const SHARE_WORDS_ALL = new RegExp(SHARE_WORDS.source, "g");
const RANK = /\b(top|bottom|best|worst|highest|lowest|least|most|biggest|smallest|largest|maximum|minimum|greatest|strongest|weakest|poorest|fewest)\b(?:\s+(\d{1,3}))?/;
const DOWN = /^(bottom|worst|lowest|least|smallest|minimum|weakest|poorest|fewest)$/;
// (16 Dec 2026, real-AI test: "who are our ten biggest buyers" was taken for chat) a count said before the ranking
// word, in figures or words ("10 biggest", "five worst"), is put after it ("biggest 10"), the order read below
const COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, fifty: 50, hundred: 100 };
const COUNT_FIRST = new RegExp(`\\b(\\d{1,3}|${Object.keys(COUNT_WORDS).join("|")})\\s+(${RANK.source.match(/\(([a-z|]+)\)/)[1]})\\b`, "g");
// (17 Dec 2026, review: "top 5 best salesmen" became "top best 5") a count after top / bottom stays where it is
const rankFirst = q => String(q).replace(COUNT_FIRST, (all, n, w, at, s) => (/\b(top|bottom|first|last)\s+$/.test(s.slice(0, at)) ? all : `${w} ${COUNT_WORDS[n] || n}`));
const TIME_UNIT = { day: "day", daily: "day", date: "day", week: "week", weekly: "week", month: "month", monthly: "month", trend: "month", trends: "month", trending: "month",
  quarter: "quarter", quarterly: "quarter", year: "year", yearly: "year", annual: "year", annually: "year" };
// (2.2.20) "trend" with no time step: the step that gives the report's data at least 3 points (months when it
// covers 3 months or more, else weeks, else days). Live: Merchandising's data is one month, so its "trend" by month
// was one point per line; the report's own trend charts are by week.
function trendUnit() {
  const r = require("../powerbi/state").rng();
  const days = r?.from && r?.to ? (Date.parse(r.to) - Date.parse(r.from)) / 86400000 + 1 : NaN;
  if (!(days < 90)) return "month";
  if (days >= 21 && timeColumnRef("week")) return "week";
  return timeColumnRef("day") ? "day" : "month";
}
const unitFor = w => (/^trend(s|ing)?$/.test(w) ? trendUnit() : TIME_UNIT[w]);
// (2.2.21) A word of the question that looks like a name: not an English word (data\english-words.txt), or written in
// the question with a digit, a hyphen or a capital letter after the first word ("d-mart", "R101", "Al Othaim")
// typed: judged by how it is typed only (not by being outside the English word list): a made-up lowercase word
// ("what is blorptastic") is a word the report doesn't have, said as such, not a name to look up
// (3 Dec 2026, live: "tomorrow's date" was looked up as a name) time words are never names to look up in the lists
const TIME_NAME = /^(?:today|tomorrow|yesterday|tonight|now|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|may|june|july|august|september|october|november|december)(?:['’]?s)?$/;
function looksLikeName(word, question, { typed = false } = {}) {
  const w = String(word).toLowerCase();
  if (TIME_NAME.test(w)) return false;
  let english = null;
  try { english = require("./vocabulary").englishWords(); } catch { english = null; }
  // (the word list holds words of 4+ letters: a shorter one, "net", is judged by how it is typed only)
  if (!typed && w.length >= 4 && english && english.size && !english.has(w) && !english.has(w.replace(/s$/, ""))) return true;
  const raw = String(question || "");
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // as typed: "d-mart" (the hyphen joined it to another letter), "R101", or capitalised after the first word
  if (new RegExp(`[a-z0-9]-${esc}\\b|\\b${esc}-[a-z0-9]`, "i").test(raw)) return true;
  if (/\d/.test(w)) return true;
  // (2.2.22) a possessive: "Domino's sales value" (live: an English word at the start, answered as everyone's total)
  if (new RegExp(`\\b${esc}['’]s\\b`, "i").test(raw) || (w === "s" && /[A-Za-z]['’]s\b/.test(raw))) return true;
  const m = raw.match(new RegExp(`(^|[^A-Za-z])(${esc})(?![A-Za-z])`, "i"));
  // (2.2.26: nor the first word of a second sentence, "sales by area. Also, ..." asked for a name called "Also")
  return Boolean(m && m.index > 0 && /^[A-Z]/.test(m[2]) && !/[.!?]\s*$/.test(raw.slice(0, m.index + m[1].length)));
}
// "milk 1l by area" -> ["milk 1l", " by area"] when "area" is one of the report's lists (or a time unit); else as is
function splitTrailingBreakdown(text) {
  const m = String(text).match(/^(.+?)\s+by\s+([a-z][a-z ]*?)$/);
  if (!m) return [text, ""];
  const list = m[2].trim();
  return breakdownRef(list).ref || TIME_UNIT[list] || TIME_UNIT[list.replace(/s$/, "")] ? [m[1].trim(), ` by ${list}`] : [text, ""];
}
// ("daywise", "monthwise": the same as "day wise", "month wise")
const norm = x => String(x).toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\b(day|date|week|month|quarter|year)wise\b/g, "$1 wise").replace(/\s+/g, " ").trim();

// The date table's readable column for a unit ("Month Year" for month, "Year" for year...).
function timeColumnRef(unit) {
  const dt = cat().dateTable;
  if (!dt) return null;
  if (unit === "month") return monthColumnRef();
  if (unit === "day") return `${dt.table}[${dt.column}]`;
  const cols = plannerColumns().filter(c => c.table === dt.table && !/sort|key|\bid\b|\bno\b|index/i.test(c.name));
  const re = unit === "year" ? /^(fiscal |financial |business )?year$/i : new RegExp(unit, "i");
  const text = c => /text|string/i.test(c.dataType || "");
  // A quarter / week column that also names the year ("Quarter Year", "Q1 2024"), so 2024 and 2025 never merge.
  const withYear = unit === "year" ? [] : cols.filter(c => re.test(c.name) && /year/i.test(c.name));
  // ("Is Weekend" / "Weekday" are not weeks; a plain "Week No" is the report's own week axis when nothing better)
  const notWeek = c => unit === "week" && /weekend|weekday|week\s*day/i.test(c.name);
  const c = withYear.filter(x => !notWeek(x)).find(text) || withYear.filter(x => !notWeek(x))[0] || cols.find(c => re.test(c.name) && !notWeek(c) && text(c)) || cols.find(c => re.test(c.name) && !notWeek(c))
    || (unit === "week" ? plannerColumns().find(c => c.table === dt.table && /^week\s*(no|num|number|of year)$/i.test(c.name.trim())) : null);
  return c ? `${c.table}[${c.name}]` : null;
}

// One measure named in full in the question (its model name or its business label); null when none or two.
// The report's glossary words for a measure ("net sales" -> Sales Value): each word has one meaning there
// (glossary-check.js), so a glossary phrase names its measure as surely as the measure's own name.
// (2.2.22) made once per report and glossary (the same terms list and measures): it was made again for every
// figure and every lookup, ~6 s the first time a report's question reached the AI, and part of every question's time
// (2.2.52: per model read, so viewers asking at the same time keep their own)
const GLOSSARY_PHRASES = new WeakMap();   // measures -> { terms, out }
function glossaryPhrases() {
  const terms = language.terms(), measures = cat().measures;
  const had = measures && GLOSSARY_PHRASES.get(measures);
  if (had && had.terms === terms) return had.out;
  const out = new Map();   // measure name -> [phrases]
  const names = (measures || []).map(x => x.name);
  for (const t of terms) {
    if (!/^\s*the measure\b/i.test(String(t?.means || ""))) continue;
    const named = measureRefsIn(t.means, names)[0];
    const m = named ? [null, named] : null;
    if (!m) continue;
    const alts = String(t.term).toLowerCase().split(/\s*[/,;|]\s*|\s+or\s+/).map(norm).filter(a => a.length >= 3);
    // ("returns" names "return" too: a phrase written in the plural also matches its singular, audit 23 Oct 2026)
    for (const a of [...alts]) if (/[^s]s$/.test(a) && a.length > 4 && !alts.includes(a.slice(0, -1))) alts.push(a.slice(0, -1));
    out.set(m[1].trim().toLowerCase(), [...(out.get(m[1].trim().toLowerCase()) || []), ...alts]);
  }
  if (measures) GLOSSARY_PHRASES.set(measures, { terms, out });
  return out;
}
// A figure's phrase in the singular and the plural ("outstanding" / "outstandings", "delivery" / "deliveries",
// "overdue" / "overdues"): people use either (live 24 Nov 2026: one worked and the other didn't)
const { singular: oneOf, pluralize: manyOf } = require("./business-language");
function numberForms(phrase) {
  const p = String(phrase || "");
  const m = p.match(/^(.*?)([a-z]{4,})$/);
  if (!m || /%$/.test(p)) return [p];
  const last = m[2];
  const one = oneOf(last), many = /s$/.test(one) ? one : manyOf(one);
  return [...new Set([p, `${m[1]}${one}`, `${m[1]}${many}`])];
}
const hiddenFiguresUsable = () => require("../config/config").CONFIG.hiddenFields !== "hide";
const EVERYDAY = new Set("amount total value count number sum sale sales qty quantity volume customer customers item items product products user date time rate price cost average avg min max all base unit mode label title name type status level target actual of no".split(" "));
function hiddenFigures() {
  const { DESIGN_HELPER } = require("../powerbi/model-catalog");
  const text = new Set((require("../powerbi/state").prof().textMeasures) || []);
  return (cat().measures || []).filter(m => m.hidden && !text.has(m.name) && !DESIGN_HELPER.test(m.name) && /[\p{L}\p{N}]/u.test(m.name)
    // (a name of everyday words only is a figure when the report's words or pages name it: "Total Customer" card)
    && (!norm(m.name).split(" ").every(w => EVERYDAY.has(w) || EVERYDAY.has(w.replace(/s$/, ""))) || glossaryPhrases().has(m.name.toLowerCase()))
    && !language.ignoredMeasures().has(m.name.toLowerCase()));
}
// Word spans of two phrases in the question; whether the second overlaps the first and adds only unit words
// ("amount", "value", "qty"...), and the words both cover together.
const UNIT_ONLY = new Set("amount amt value values total qty quantity volume vol sum".split(" "));
function spanOf(q, phrase) {
  const at = ` ${q} `.indexOf(` ${phrase} `);
  if (at < 0) return null;
  const s = at === 0 ? 0 : q.slice(0, at).trim().split(" ").filter(Boolean).length;
  return [s, s + phrase.split(" ").length];
}
function overlapsOnlyByUnit(q, mine, other) {
  const a = spanOf(q, mine), b = spanOf(q, other);
  if (!a || !b || b[0] >= a[1] || a[0] >= b[1]) return false;
  const words = q.split(" ");
  const extra = [];
  for (let i = b[0]; i < b[1]; i++) if (i < a[0] || i >= a[1]) extra.push(words[i]);
  return extra.length > 0 && extra.every(w => UNIT_ONLY.has(w));
}
function unionPhrase(q, mine, other) {
  const a = spanOf(q, mine), b = spanOf(q, other);
  return q.split(" ").slice(Math.min(a[0], b[0]), Math.max(a[1], b[1])).join(" ");
}
// The words of the question that say `phrase`, or null: as written, or with any of its words in the singular or the
// plural ("items delivery ratio" says "item delivery ratio", live 25 Nov 2026)
// (2.2.52: the last question's words and their singulars, worked out once for all the figures' phrases)
let LAST_WORDS = { q: null, qs: [], ones: [], stems: null };
function questionWords(q, one) {
  if (LAST_WORDS.q !== q) { const qs = q.split(" "); LAST_WORDS = { q, qs, ones: qs.map(one), stems: null }; }
  return LAST_WORDS;
}
// forms: where the phrase's own forms are kept between questions (one model read's entry), when the caller has one
function wordsIn(q, phrase, forms = null) {
  if (` ${q} `.includes(` ${phrase} `)) return phrase;
  const one = w => (/^[a-z]{4,}$/.test(w) ? oneOf(w) : w);
  let f = forms && forms.get(phrase);
  if (!f) { f = { ps: phrase.split(" ").map(one), pst: null }; if (forms) forms.set(phrase, f); }
  const { qs, ones } = questionWords(q, one), ps = f.ps;
  for (let i = 0; i + ps.length <= qs.length; i++) if (ps.every((w, j) => ones[i + j] === w)) return qs.slice(i, i + ps.length).join(" ");
  // ...or with a word's ending dropped ("planned invoice" says "planned invoiced", "delivered" / "delivery" stay apart)
  const stem = w => (/^[a-z]{5,}$/.test(w) ? one(w).replace(/(?:ed|e)$/, "") : w);
  const pst = f.pst || (f.pst = phrase.split(" ").map(stem));
  if (pst.length < 2) return null;
  const stems = LAST_WORDS.stems || (LAST_WORDS.stems = qs.map(stem));
  for (let i = 0; i + pst.length <= qs.length; i++) if (pst.every((w, j) => stems[i + j] === w)) return qs.slice(i, i + pst.length).join(" ");
  return null;
}
const NAMED_PHRASES = new WeakMap();   // measures -> { terms, glossary, profile, hidden, main, of, said, read }
// (2.2.52) the same words name the same figure: a question asks this up to a few hundred times (each reading, each period
// word, each check), so each text is read once per model read, glossary and value profile. A copy is given each time.
function namedMeasure(q) {
  const e = namedEntry(), key = String(q);
  let r = e.read.get(key);
  if (r === undefined) {
    r = readNamedMeasure(q, e);
    if (e.read.size >= 2000) e.read.clear();
    e.read.set(key, r);
  }
  return r && { ...r };
}
function namedEntry() {
  const glossary = glossaryPhrases(), terms = language.terms(), measures = cat().measures || [], profile = require("../powerbi/state").prof(), hidden = hiddenFiguresUsable(), main = primaryMeasureName();
  let e = NAMED_PHRASES.get(measures);
  if (!e || e.terms !== terms || e.glossary !== glossary || e.profile !== profile || e.hidden !== hidden || e.main !== main) {
    const said = new Set();
    for (const [n, ps] of glossary) for (const p of ps) for (const f of numberForms(p)) said.add(`${n}\u0001${f}`);
    e = { terms, glossary, profile, hidden, main, of: new Map(), said, read: new Map(), forms: new Map() };
    NAMED_PHRASES.set(measures, e);
  }
  return e;
}
function readNamedMeasure(q, entry) {
  let best = null, tie = false;
  // (2.2.26) each figure's phrases, and the phrases said on purpose, are made once per report and glossary: they were
  // made again on every call (about 100 ms a call on the sales reportmodel, several calls a question)
  const { glossary } = entry;
  const phrasesOf = m => {
    let set = entry.of.get(m.name);
    if (!set) {
      // (16 Dec 2026: "what is call strike rate" left "call" over and went to the AI) a rate's name without its trailing
      // "%" ("Call Strike Rate %" = "call strike rate"), when two or more words stay ("Wastage %" never becomes "wastage")
      const bare = /%\s*$/.test(m.name) ? norm(m.name.replace(/\s*%\s*$/, "")) : "";
      // (2.2.53: "daily sales target by area" was read as the monthly target) and without its unit in brackets ("Daily Sales
      // Target (Ltr)"), when three or more words stay and no other figure has them ("Sales Qty (Ltr)" and "(Pcs)" do)
      const noUnit = n => String(n).replace(/\s*\([^)]*\)\s*$/, "");
      const plain = /\)\s*$/.test(m.name) && plannerMeasures().filter(x => noUnit(x.name).toLowerCase() === noUnit(m.name).toLowerCase()).length === 1 ? norm(noUnit(m.name)) : "";
      set = new Set([norm(m.name), plain.split(" ").length >= 3 ? plain : "", norm(language.measureLabel(m.name)), norm(language.glossaryLabel?.(m.name) || ""), bare.split(" ").length >= 2 ? bare : "", ...(glossary.get(m.name.toLowerCase()) || [])].filter(Boolean).flatMap(numberForms));
      // (17 Dec 2026, variety test: "how many customers have outstanding" read as Total Outstanding) a name with "with"
      // is also said with "have": "Customers with Outstanding" = "customers have / having / that have / who have outstanding"
      for (const p of [...set]) if (/ with /.test(p)) for (const v of ["have", "having", "that have", "who have", "which have"]) set.add(p.replace(/ with /, ` ${v} `));
      entry.of.set(m.name, set);
    }
    return set;
  };
  // (25 Nov 2026) words the glossary or the report's pages give a figure are said on purpose: at the same length
  // they win over another figure's own or automatic name ("opening stock": the Truck Stock page's Opening Stock,
  // not Opening Stock Amt's automatic "Opening stock"; "unplan prod call" over a period copy's name)
  const said = entry.said;
  const weight = (m, phrase) => phrase.length + (said.has(`${m.name.toLowerCase()}\u0001${phrase}`) ? 0.5 : 0);
  for (const m of entry.shown || (entry.shown = plannerMeasures())) {
    for (const p0 of phrasesOf(m)) {
      const phrase = p0.length < 3 ? null : wordsIn(q, p0, entry.forms);
      if (!phrase) continue;
      const w = weight(m, p0);
      if (!best || w > best.w) { best = { name: m.name, phrase, w }; tie = false; }
      else if (w === best.w && best.name !== m.name) tie = true;
    }
  }
  // (24 Nov 2026) a hidden figure named in full, when no visible one is: "deliveries by route" on a report whose
  // delivery figures are hidden in the model but shown on its pages. Never a design helper, a figure named only
  // with everyday words ("Amount", "Total Customer"), or anything while ASKMYMODEL_HIDDEN_FIELDS=hide.
  // (a visible figure named as fully wins; a hidden one only when its name covers more of the question:
  // "collection rate %" over a visible "Collections")
  if (hiddenFiguresUsable()) {
    let hb = null, htie = false;
    for (const m of entry.hiddenList || (entry.hiddenList = hiddenFigures())) {   // (2.2.68: made once per model read, like the rest of the entry)
      for (const p0 of phrasesOf(m)) {
        const phrase = p0.length < 3 ? null : wordsIn(q, p0, entry.forms);
        if (!phrase) continue;
        const w = weight(m, p0);
        if (!hb || w > hb.w) { hb = { name: m.name, phrase, hidden: true, w }; htie = false; }
        else if (w === hb.w && hb.name !== m.name) htie = true;
      }
    }
    if (hb && !htie && (!best || hb.w > best.w)) return hb;
    if (hb && htie && !best) return null;
  }
  // Two of the measure's own phrases that overlap name it together: "call strike rate" is "call strike" and
  // "strike rate" (both Call Strike), so the whole run is the measure's phrase and no "rate" is left over
  // (live 22 Oct 2026: the left-over word sent the question to the AI, which added a "latest date" to it).
  if (best && !tie) {
    const words = q.split(" ");
    const spans = [];
    for (const p of phrasesOf(plannerMeasures().find(m => m.name === best.name))) {
      const pw = p.split(" ");
      for (let i = 0; i + pw.length <= words.length; i++) if (pw.every((w, j) => words[i + j] === w)) spans.push([i, i + pw.length]);
    }
    const at = ` ${q} `.indexOf(` ${best.phrase} `);
    const start0 = at <= 0 ? 0 : q.slice(0, at).trim().split(" ").length;
    let [s, e] = [start0, start0 + best.phrase.split(" ").length];
    for (let grew = true; grew;) { grew = false; for (const [a, b] of spans) if (a < e && b > s && (a < s || b > e)) { s = Math.min(s, a); e = Math.max(e, b); grew = true; } }
    best.phrase = words.slice(s, e).join(" ");
  }
  // a number column asked for as a figure ("outstanding by customer", Outstanding being a column): summed.
  // A measure named as fully wins over a column of the same name (only a longer column phrase replaces it).
  for (const c of figureColumns()) {
    const name = figureRef(c);
    for (const phrase of new Set([norm(c.name), norm(language.measureLabel(`Sum of ${c.name}`))].flatMap(numberForms))) {
      if (phrase.length < 3 || !` ${q} `.includes(` ${phrase} `)) continue;
      // (25 Nov 2026, live: "net sales amount" -> the number column "Sales Amount" over the figure "net sales",
      // leaving "net" unread) a column's name that only adds a unit word to a figure's own words is that figure
      if (best && !best.column && overlapsOnlyByUnit(q, best.phrase, phrase)) { best = { ...best, phrase: unionPhrase(q, best.phrase, phrase) }; continue; }
      if (!best || phrase.length > best.phrase.length) { best = { name, phrase, column: true }; tie = false; }
      else if (phrase.length === best.phrase.length && best.name !== name && best.column) tie = true;
    }
  }
  if (best || tie) return best && !tie ? best : null;
  // "sales" alone names the report's main measure when its name starts with that word ("Sales Value",
  // "Sales Amt"), and no other measure is named in full ("sales volume" stays Sales Volume, above)
  const main = primaryMeasureName();
  const head = main ? norm(main).split(" ")[0] : "";
  const hit = head.length >= 4 && plannerMeasures().some(x => x.name === main) ? q.match(new RegExp(`(?:^| )(${head}s?)(?= |$)`)) : null;
  return hit ? { name: main, phrase: hit[1] } : null;
}
const onlyFiller = text => !text.trim() || text.trim().split(/\s+/).every(t => FILLER.has(t));
const listColumn = noun => {
  const w = norm(noun);
  if (!w || TIME_UNIT[w] || TIME_UNIT[w.replace(/s$/, "")]) return null;
  const c = language.nounColumn(w);
  return c ? `${c.table}[${c.name}]` : null;
};

// Reads the question's shape. Returns { plan, value } (value: words naming a member, looked up in the model
// by shapeRule) or null when the question needs the AI.
// A month name column ("Jan"), for "by year and month": a line per year. Null when the model has none.
function monthNameRef() {
  const dt = cat().dateTable;
  if (!dt) return null;
  const c = plannerColumns().find(x => x.table === dt.table && /^month( name)?$/i.test(x.name) && /text|string/i.test(x.dataType || ""));
  return c ? `${c.table}[${c.name}]` : null;
}
const breakdownRef = noun => {
  const n = noun.trim();
  const unit = TIME_UNIT[n] || TIME_UNIT[n.replace(/s$/, "")];
  // "sub area" is "Subarea Name" in some models
  return unit ? { ref: timeColumnRef(unit), unit } : { ref: listColumn(n) || (/\s/.test(n) ? listColumn(n.replace(/\s+/g, "")) : null), unit: null };
};

// Why the last question was not read by code (a short code, for the log; see shape_not_read in server.js).
let lastMiss = "";
const miss = why => { lastMiss = why; return null; };
const shapeMiss = () => lastMiss;
function readShape(question) {
  lastMiss = "";
  // (2.2.21) commas between members ("for Riyadh, Jeddah and Dammam") are kept as "and" (norm drops punctuation)
  const listed = String(question).replace(/\b(in|for|of|at|from|excluding|except|without)\s+[^?!.]*,[^?!.]*$/i, t => t.replace(/\s*,\s*/g, " and "))
    // ("above 5 percent", "5 per cent", "5 pct" = 5%)
    .replace(/(\d)\s*(?:percent|per cent|pct)\b/gi, "$1%")
    // ("wastage in total", "sales overall", "all time": every date, which a question with no period gets anyway)
    .replace(/\b(?:in total|in all|altogether|all[- ]time|for all time|till date)\b/gi, " ");
  let q = rankFirst(norm(listed).replace(/\s*%\s*/g, " % ").trim());
  // (16 Dec 2026) "value of cancelled orders by area" = "cancelled orders value by area": read that way when it names a
  // figure more fully (CancelledOrderNetSalesValue, not the count Cancelled Order)
  {
    const vo = q.replace(/\b(value|amount|amt) of (?:the )?([a-z][a-z ]*?)(?=\s+(?:by|per|in|for|from|across|each|every)\b|$)/, "$2 $1");
    if (vo !== q) { let a0 = null, b0 = null; try { a0 = namedMeasure(q); b0 = namedMeasure(vo); } catch { /* none */ } if (b0 && (!a0 || (b0.w || 0) > (a0.w || 0))) q = vo; }
  }
  // (2.2.26) "closing van stock in units by route", "load in litres": the unit says which of the figure's twins (the
  // glossary's quantity figure, or the litres / pieces one), chosen from the question's words when the plan is
  // finished (server.js unitsFigures, unitPairSwap); the rest is read as usual. Only when the report's glossary
  // gives such a figure for what is named.
  {
    const um = q.match(/\s+in\s+(?:units?|litres?|liters?|ltrs?|pieces|pcs|quantity|qty|volume|kgs?|cases?)\b/);
    if (um) {
      const rest = `${q.slice(0, um.index)}${q.slice(um.index + um[0].length)}`.replace(/\s+/g, " ").trim();
      const f = namedMeasure(rest);
      let twin = false;
      try { twin = Boolean(f && (language.unitsAlternative(f.name) || (language.unitPairs ? language.unitPairs() : []).some(p => p.pieces === f.name || p.litres === f.name))); } catch { twin = false; }
      if (twin) q = rest;
    }
  }
  // "non moving items", "dead stock items", "items not moving": the items with no sales (the stock they hold
  // is not checked: said in a note)
  let notes = [];
  const still = q.match(/^(?:(?:show|list|give|get|find)(?: me)?\s+)?(?:(?:which|what|the|all)\s+)?(?:(?:non|not|no|zero)\s?moving|nonmoving|unmoving|dead stock|unmoved|unsold)\s+([a-z]+)$/)
    || q.match(/^(?:(?:show|list|give|get|find)(?: me)?\s+)?(?:(?:which|what|the|all)\s+)?([a-z]+)\s+(?:(?:that|which)\s+)?(?:(?:are|is|were)\s+)?(?:not|non)\s?(?:moving|sold|selling)$/)
    || q.match(/^(?:(?:show|list|give|get|find)(?: me)?\s+)?(?:(?:which|what|the|all)\s+)?([a-z]+)\s+(?:that|which)\s+(?:did not|didn t|didnt|have not|haven t|has not)\s+(?:move|moved|sell|sold)$/);
  if (still && /^(items?|products?|skus?|articles?|materials?|brands?)$/.test(still[1])) {
    q = `${still[1]} with no sales`;
    notes = ["Non-moving here means no sales in the period: whether the item had stock is not checked."];
  }
  // "customers who did not purchase", "customers that didn't buy anything", "non buying customers": the members
  // of a list with nothing recorded for the report's main figure (audit 23 Oct 2026: the AI answered total
  // sales, the "not" lost)
  const noBuy = q.match(/^(?:(?:show|list|give|get|find)(?: me)?\s+)?(?:(?:which|what|the|all)\s+)?([a-z]+(?:\s(?!who\b|that\b|which\b)[a-z]+)?)\s+(?:(?:who|that|which)\s+)?(?:did not|didn t|didnt|do not|don t|dont|have not|haven t|havent|has not|hasn t|hasnt|never)\s+(?:buy|bought|purchase|purchased|order|ordered|transact|transacted|sell|sold)(?:\s+(?:anything|any))?$/)
    || q.match(/^(?:(?:show|list|give|get|find)(?: me)?\s+)?(?:(?:which|what|the|all)\s+)?non\s?(?:buying|purchasing|ordering|transacting)\s+([a-z]+(?:\s[a-z]+)?)$/);
  const mainPhrase = primaryMeasureName() ? (namedMeasure(norm(language.measureLabel(primaryMeasureName())))?.name === primaryMeasureName() ? norm(language.measureLabel(primaryMeasureName())) : norm(primaryMeasureName())) : "";
  if (noBuy && mainPhrase && !TIME_UNIT[noBuy[1]] && breakdownRef(noBuy[1]).ref) q = `${noBuy[1]} with no ${mainPhrase}`;
  // "sum of sales by area", "total of wastage": the same as "sales by area" (a measure is already a total)
  q = q.replace(/^(?:(?:show|give|get)(?: me)?\s+)?(?:the\s+)?(?:sum|total)\s+of\s+(?:the\s+)?/, "");
  // "month on month trend", "week over week trend": a trend by month (not the change between two months, which
  // has its own words: "month on month change", read by the period reader as a comparison)
  q = q.replace(/\b(day|week|month|quarter|year) (?:on|over) \1\b(?=.*\btrend)/, (all, u) => ({ day: "daily", week: "weekly", month: "monthly", quarter: "quarterly", year: "yearly" })[u]);
  // "monthly sales for all years", "compare monthly sales across years", "month wise sales for every year": each year
  // month by month (a line per year), the same as "sales by year and month"; "compare"/"comparison" asks for
  // nothing more here (live 23 Oct 2026: went to the AI)
  if (/\b(?:month|monthly|months|month wise)\b/.test(q) && /\b(?:(?:for|across|over|in|of|by)\s+(?:all|every|each)\s+(?:the\s+)?years?|across\s+(?:the\s+)?years|by\s+years)\b/.test(q)) {
    q = q.replace(/\b(?:(?:for|across|over|in|of|by)\s+(?:all|every|each)\s+(?:the\s+)?years?|across\s+(?:the\s+)?years|by\s+years)\b/, "by year")
      .replace(/^(?:compare|comparing)\s+/, "").replace(/\s+(?:comparison|compared)\b/, "").replace(/\s+/g, " ").trim();
  }
  // "how has the wastage rate changed over time", "sales over time": the trend
  q = q.replace(/^how (?:has|have|did) (?:the |our |my )?(.+?) (?:changed|moved|developed|evolved|been) over time$/, "$1 trend").replace(/^(.+?) over time$/, "$1 trend");
  // "wastage %", "wastage percentage", "wastage rate", "% of wastage": a figure that IS a percentage (audit
  // 23 Oct 2026: "monthly trend of wastage %" went to the AI, which may answer with the wastage AMOUNT)
  const pctFig = readPercentFigure(q);
  if (pctFig?.clarify || pctFig?.refuse) return pctFig;
  if (pctFig?.q) q = pctFig.q;
  // "the monthly trend for the wastage % on sales": the figure's monthly trend
  q = q.replace(/\btrend (?:for|of|in) (?:the )?/, "trend ");
  // "month wise area wise sales", "area wise sales": the "X wise" words are breakdowns ("sales by month and area")
  const wise = [...q.matchAll(/\b([a-z]+)\s+wise\b/g)].map(x => x[1]);
  if (wise.length && wise.length <= 2) q = `${q.replace(/\b[a-z]+\s+wise\b/g, " ").replace(/\s+/g, " ").trim()} by ${wise.join(" and ")}`;
  // "monthly sales by area excluding WS": the member left out (at the end) is looked up in the model by shapeRule
  let exclude = null;
  const ex = q.match(/\s(?:excluding|exclude|except(?: for)?|without|other than|apart from|leaving out)\s+([a-z0-9][a-z0-9 ]*)$/);
  if (ex) {
    // (2.2.21) "sales excluding Riyadh by area": the breakdown named after the member stays a breakdown (was read as
    // the member "Riyadh by", not found)
    const [name, tail] = splitTrailingBreakdown(ex[1].trim());
    exclude = name; q = `${q.slice(0, ex.index).trim()}${tail}`.trim();
  }
  // "sales % by area", "area sales contribution %", "sales share by area": each member's share of the total
  // (prepareCalc makes it a share). Read here when what's left is one measure that isn't a % or rate already
  // ("wastage % on sales by area" is that measure by area) and one list.
  let share = false;
  // (not when the % is a condition's number: "routes with wastage % above 5%")
  if (SHARE_WORDS.test(q) && !/\b(of|in)\b/.test(q) && !/\b(?:more than|greater than|higher than|above|over|at least|less than|lower than|below|under|at most)\s+\d|[<>]=?\s*\d/.test(q)) {
    const rest = q.replace(SHARE_WORDS_ALL, " ").replace(/\s+/g, " ").trim();
    const withWord = namedMeasure(q), base = namedMeasure(rest);
    if (base && !(withWord && withWord.name !== base.name) && !rateLike(base.name)) { q = rest; share = true; }
  }
  // "by area by month": the same as "by area and month"
  q = q.replace(/\bby\s+([a-z]+(?:\s[a-z]+){0,2})\s+by\s+([a-z]+(?:\s[a-z]+){0,2})$/, "by $1 and $2");
  // "by area and route", "by year and month": two breakdowns (the "and" would otherwise send it to the AI)
  let second = null;
  const pair = q.match(/\bby\s+([a-z]+(?:\s[a-z]+){0,2})\s+and\s+([a-z]+(?:\s[a-z]+){0,2})$/);
  if (pair) { second = pair[2]; q = `${q.slice(0, pair.index)}by ${pair[1]}`; }
  // "top 5 routes across all areas", "best items in all categories": the whole report, not a breakdown
  q = q.replace(/\s+(?:across|in|over|from|among)\s+all\s+(?:the\s+)?([a-z]+(?:\s[a-z]+)?)(?=\s+by\s|$)/, (all, n) => (breakdownRef(n).ref && !TIME_UNIT[n] && RANK.test(q) ? "" : all));
  // "how is sales trending", "how are sales trending": the figure's trend
  q = q.replace(/^how (?:is|are|has|have) (?:our |my |the )?(.+?) (?:been )?(?:trending|moving|doing over time)$/, "$1 trend");
  // "items with sales more than 10000", "routes with wastage % above 5%", "customers where sales are below 1 lakh":
  // the members of one list with a condition on one figure (audit 23 Oct 2026: went to the AI)
  const cond = q.match(/^(?:(?:show|list|give|get|find)(?: me)?\s+)?(?:(?:which|what|the|all)\s+)?([a-z]+(?:\s[a-z]+)?)\s+(?:with|having|where|whose|that have|that had|have|has|had)\s+(?:a\s+|the\s+)?([a-z0-9 %]+?)\s+(?:is\s+|are\s+|was\s+|were\s+)?(more than|greater than|higher than|above|over|at least|less than|lower than|below|under|at most|>=|<=|>|<)\s+(\d[\d,]*(?:\.\d+)?)\s*(%|k|m|mn|bn|thousand|million|billion|lakhs?|lacs?|crores?|cr)?$/);
  if (cond && !second && !exclude) {
    const list = breakdownRef(cond[1]);
    const cm = namedMeasure(cond[2]);
    const pct = cond[5] === "%";
    const scale = require("./conditions").SCALE[cond[5]] || 1;
    const ops = { "more than": ">", "greater than": ">", "higher than": ">", above: ">", over: ">", "at least": ">=", ">=": ">=", ">": ">", "less than": "<", "lower than": "<", below: "<", under: "<", "at most": "<=", "<=": "<=", "<": "<" };
    // (a % only for a figure that is a rate: "sales above 5%" says 5% of what?)
    if (list.ref && !list.unit && cm && !cm.column && onlyFiller(` ${cond[2]} `.replace(` ${cm.phrase} `, " ")) && (!pct || rateLike(cm.name))) {
      // (2.2.24, review 26 Nov 2026) a figure shown as a % with a plain number, "wastage % below 5", means 5%: read
      // as the stored fraction 5 it was 500%, so every route passed the test. A number under 1 (0.05) is taken as typed.
      const typedN = Number(cond[4].replace(/,/g, ""));
      const asPct = pct || (!cond[5] && typedN >= 1 && rateLike(cm.name));
      const value = typedN * scale / (asPct ? 100 : 1);
      return { plan: { intent: "data", measures: [cm.name], groupBy: [list.ref], having: [{ measure: cm.name, op: ops[cond[3]], value }] }, value: null, exclude: null, notes };
    }
  }
  // "sales and wastage by area", "compare wastage and good return by area", "sales vs wastage": two figures side by side
  const two = q.match(/^(?:(?:compare|show|give|get)(?: me)?\s+)?(?:the\s+)?([a-z0-9 %]+?)\s+(?:and|vs|versus|with|against|compared (?:to|with)|along with)\s+([a-z0-9 %]+?)(?:\s+(?:by|for each|for every|of each)\s+([a-z]+(?:\s[a-z]+)?))?$/);
  if (two && !second && !exclude) {
    let a = namedMeasure(two[1]), b = namedMeasure(two[2]);
    // (2.2.26) "cash vs cheque collection": the shared last words go with both ("cash collection" vs "cheque collection")
    if (b && (!a || a.name === b.name) && b.phrase === norm(two[2])) {
      const w = norm(two[2]).split(" ");
      for (let k = 1; k < w.length && (!a || a.name === b.name); k++) {
        const t = `${norm(two[1])} ${w.slice(k).join(" ")}`;
        const x = namedMeasure(t);
        if (x && x.phrase === t && x.name !== b.name) { a = x; two[1] = t; }
      }
    }
    const g = two[3] ? breakdownRef(two[3]) : null;
    // (2.2.26) "load amount compared with sales by route": the figure's name may be followed by a word that only says
    // its kind ("amount", "value"), unless the figure is a count (kindMismatch); "compared with" joins two figures
    // like "vs" (live test 26 Nov 2026: answered as load this month against last month, sales left out)
    const whole = (t, f) => f.phrase === norm(t) || (onlyFiller(` ${norm(t)} `.replace(` ${f.phrase} `, " ")) && !kindMismatch(t, f.name));
    if (a && b && a.name !== b.name && !a.column && !b.column && whole(two[1], a) && whole(two[2], b) && (!two[3] || g?.ref)) {
      return { plan: { intent: "data", measures: [a.name, b.name], ...(g?.ref ? { groupBy: [g.ref] } : {}) }, value: null, exclude: null, notes };
    }
  }
  // "customers with no sales", "which items have no sales": each member of the list with nothing recorded
  // (zero or no rows), one list and one measure only
  const zero = q.match(/^(?:(?:show|list|give|get|find)(?: me)?\s+)?(?:(?:which|what|the|all)\s+)?([a-z]+(?:\s[a-z]+)?)\s+(?:with|have|has|had|that have|that had|having)\s+(?:no|zero|0|nil)\s+([a-z0-9 %]+)$/);
  if (zero && !second && !exclude) {
    const list = breakdownRef(zero[1]);
    const zm = namedMeasure(zero[2]);
    if (list.ref && !list.unit && zm && onlyFiller(` ${zero[2]} `.replace(` ${zm.phrase} `, " "))) {
      return { plan: { intent: "data", measures: [zm.name], groupBy: [list.ref], having: [{ measure: zm.name, op: "zeroOrBlank" }] }, value: null, exclude: null, notes };
    }
  }
  // "rank regions by sales": every member of one list with its rank (the rank is written by code, calculations.js)
  const ranked = q.match(/^rank(?:ing)?\s+(?:of\s+)?(?:the\s+|all\s+)?([a-z]+(?:\s[a-z]+)?)\s+by\s+([a-z0-9 %]+)$/);
  if (ranked && !second && !exclude) {
    const list = breakdownRef(ranked[1]);
    const rm = namedMeasure(ranked[2]);
    if (list.ref && !list.unit && rm && onlyFiller(` ${ranked[2]} `.replace(` ${rm.phrase} `, " "))) {
      return { plan: { intent: "data", measures: [rm.name], groupBy: [list.ref], calc: { type: "rank", direction: "DESC" } }, value: null, exclude: null };
    }
  }
  // "what percentage of total sales comes from each region": each member's share of the total (the share is
  // written by code: calculations.js prepareCalc reads "percentage of total" in the question)
  const shareEach = q.match(/^(?:what|how much)\s+(?:is\s+)?(?:the\s+)?(?:%|percent|percentage|share)\s+of\s+(?:the\s+)?(?:total\s+|overall\s+)?([a-z0-9 ]+?)\s+(?:comes?|came|is|was)\s+from\s+(?:each|every)\s+([a-z]+(?:\s[a-z]+)?)$/);
  if (shareEach && !second && !exclude) {
    const list = breakdownRef(shareEach[2]);
    const sm = namedMeasure(shareEach[1]);
    if (list.ref && !list.unit && sm && !rateLike(sm.name) && onlyFiller(` ${shareEach[1]} `.replace(` ${sm.phrase} `, " "))) {
      return { plan: { intent: "data", measures: [sm.name], groupBy: [list.ref] }, value: null, exclude: null };
    }
  }
  // "cumulative sales this year by month", "running total of sales by month": a running total over one time
  // breakdown is the rest of the question read as usual, plus the running total (written by code)
  const run = detectCalc(q);
  if (run && run.type === "running" && !run.reset && !second && !exclude) {
    const rest = q.replace(/\b(?:cumulative|cumulatively|running(?: total| sum)?(?: of)?)\b/g, " ").replace(/\s+/g, " ").trim();
    if (rest !== q && !detectCalc(rest)) {
      const inner = readShape(rest);
      const dt = cat().dateTable;
      const g = inner?.plan?.groupBy || [];
      if (inner && inner.plan && !inner.value && !inner.exclude && !inner.plan.top && !inner.plan.calc && g.length === 1 && dt && String(g[0]).startsWith(`${dt.table}[`)) {
        return { plan: { ...inner.plan, calc: { type: "running" } }, value: null, exclude: null };
      }
      lastMiss = "";
    }
  }
  // (a measure whose own name holds such a word, "No Sales Customers", is read: its name is taken out first, audit 23 Oct 2026)
  const named0 = q ? namedMeasure(q) : null;
  const unblocked = named0?.phrase ? ` ${q} `.replace(` ${named0.phrase} `, " ").trim() : q;
  // (and a calculation word that is part of the figure's own name, "FTF Ratio", asks for no calculation)
  // (2.2.21) "and" / "or" between members at the end ("in riyadh and jeddah by route") join names, not figures or
  // questions: looked up one by one in shapeRule (each must be found, in one list)
  const unjoined = unblocked.replace(/\b(in|for|of|at|from|excluding|except|without)\s+[a-z0-9][a-z0-9 ]*$/, t => t.replace(/\b(and|or)\b/g, " "));
  if (!q || BLOCK.test(unjoined) || detectCalc(named0?.phrase ? unblocked : q)) return miss("a word that needs the AI (or a calculation)");
  let m = namedMeasure(q);
  // "best route", "worst 5 items", "highest selling item", "top performing salesman": a ranking of one list that
  // names no figure ranks by the report's main one (said in the answer's Understood as)
  if (!m && RANK.test(q) && primaryMeasureName() && plannerMeasures().some(x => x.name === primaryMeasureName())) {
    const q2 = q.replace(/\b(?:selling|seller|sellers|performing|performer|performers)\b/g, " ").replace(/\s+/g, " ").trim();
    const words = q2.replace(RANK, " ").split(" ").filter(w => w && !FILLER.has(w) && !/^\d+$/.test(w));
    if (words.length >= 1 && words.length <= 2 && listColumn(words.join(" "))) { q = q2; m = { name: primaryMeasureName(), phrase: "" }; }
  }
  // "the daily", "monthly trend": only time words (and filler) name no measure, so they mean the report's main one
  if (!m && q.split(" ").every(w => !w || FILLER.has(w) || TIME_UNIT[w]) && q.split(" ").some(w => TIME_UNIT[w]) && primaryMeasureName()
    && plannerMeasures().some(x => x.name === primaryMeasureName())) m = { name: primaryMeasureName(), phrase: "" };
  if (!m) return miss(`no measure named (${q})`);
  let rest = (m.phrase ? ` ${q} `.replace(` ${m.phrase} `, " ") : q).replace(/\s+/g, " ").trim();
  const plan = { intent: "data", measures: [m.name] };
  let value = null;

  // a member: "in Kathmandu", "for route R7" (at the end, after anything else)
  const v = rest.match(/\b(?:in|for|of|at|from|on)\s+([a-z0-9][a-z0-9 ]*)$/);
  // (2.2.21) a comparison or a % is never a name: "items with wastage % above 5%" read "% above 5 %" as an item
  const NOT_A_NAME = /%|\b(above|below|over|under|more than|less than|greater than|higher than|lower than|at least|at most|percent|percentage)\b/;
  // (16 Dec 2026: "value of cancelled orders by area" looked up "by" as an area) a breakdown word is never a name
  if (v && !TIME_UNIT[v[1].trim()] && !/^(each|every|all|by|per|across)\b/.test(v[1]) && !onlyFiller(v[1]) && !NOT_A_NAME.test(v[1])) {
    // (2.2.21) "sales of Milk 1L by area", "wastage in Jeddah by item group": a breakdown after the member is kept
    const [name, tail] = splitTrailingBreakdown(v[1].trim());
    value = name; rest = `${rest.slice(0, v.index).trim()}${tail}`.trim();
  }
  // (2.2.21) a list word, then a name: "salesman Ahmed sales this month", "route R7 sales" -> the same as "for
  // salesman Ahmed" (live-like: the name was dropped and every salesman's total answered)
  if (value === null) {
    // ("route R7 sales by item": the breakdown after it stays one)
    const [head, tail] = splitTrailingBreakdown(rest);
    // (the list word may be one or two words: "customer Panda Hypermarket", "sub area Olaya North")
    const ws = /\bby\b/.test(head) ? [] : head.split(" ");
    for (const k of [2, 1]) {
      if (ws.length <= k) continue;
      const list = ws.slice(0, k).join(" "), name = ws.slice(k).join(" ");
      // (never a joining or ranking word: "area with maximum wastage" is a ranking, not an area "with maximum")
      if (breakdownRef(list).ref && !breakdownRef(name).ref && !TIME_UNIT[name] && !onlyFiller(name) && !NOT_A_NAME.test(name)
        && !/^(with|having|has|have|had|where|whose|that|which|who|of|in|for|from|at|by|on|is|are|was|were)\b/.test(name) && !RANK.test(name)) { value = head; rest = tail.trim(); break; }
    }
  }

  // a ranking: "top 10", "bottom 5", "highest"
  const r = rest.match(RANK);
  let rankNoun = null;
  if (r) {
    const down = DOWN.test(r[1]);
    // ("worst 3 items by wastage": the most wastage; best/worst follow the figure's good direction, rank-words.js)
    plan.sort = { by: m.name, direction: require("./rank-words").judgedDirection(r[1], m.name) || (down ? "ASC" : "DESC") };
    plan.top = r[2] ? Number(r[2]) : /^(top|bottom)$/.test(r[1]) ? 10 : 1;
    // (17 Dec 2026, review: "who is the top salesman" gave ten) "top / bottom" then a list word in the singular: the one
    if (!r[2] && /^(top|bottom)$/.test(r[1])) {
      const next = rest.slice(r.index + r[0].length).trim().split(" ")[0] || "";
      const one = next.replace(/men$/, "man").replace(/ies$/, "y").replace(/([^s])s$/, "$1");
      if (next && one === next && !/(ss|us|is)$/.test(next) && language.nounColumn(next)) plan.top = 1;
    }
    // (2.2.52, question audit: "best selling products this month" gave one product) "best / worst / highest / lowest"
    // then a list word in the plural, with no number: the ten, like "top products"
    // (not "most / least", which ask for the one: "who sold the least items"; nor after another list: "which area has
    // the worst routes")
    if (!r[2] && plan.top === 1 && !/^(most|least|fewest)$/.test(r[1]) && !rest.slice(0, r.index).split(" ").some(w => /^(with|has|have|had|having)$/.test(w) || (w && language.nounColumn(w)))) {
      const next = rest.slice(r.index + r[0].length).trim().replace(/^(?:selling|performing)\s+/, "").split(" ")[0] || "";
      const one = next.replace(/men$/, "man").replace(/ies$/, "y").replace(/(ch|sh|x|ss)es$/, "$1").replace(/([^s])s$/, "$1");
      if (one !== next && !/(ss|us|is)$/.test(next) && language.nounColumn(one)) plan.top = 10;
    }
    if (!plan.top || plan.top > 100) return miss("top N out of range");
    // (16 Dec 2026) "which items had the highest sales": every item, ranked (the plural asks for the list)
    if (!r[2] && plan.top === 1 && require("./rank-words").pluralWhich(question, w => language.nounColumn(w))) delete plan.top;
    rest = `${rest.slice(0, r.index)} ${rest.slice(r.index + r[0].length)}`.replace(/\s+/g, " ").trim();
    // "top 10 customers with the lowest sales": "top 10" only says how many, "lowest" says which end
    // (audit 23 Oct 2026: read as the 10 highest). The other way round ("bottom 5 ... highest") is a
    // contradiction: left to be asked back.
    const other = rest.match(/\b(?:(?:with|having|by|in)\s+)?(?:the\s+)?(lowest|least|smallest|worst|highest|largest|biggest|best|most)\b/);
    if (other) {
      const otherDown = /^(lowest|least|smallest|worst)$/.test(other[1]);
      if (r[1] === "top" && otherDown) plan.sort.direction = "ASC";
      else if (otherDown !== down) return miss("a ranking asked both ways");
      rest = `${rest.slice(0, other.index)} ${rest.slice(other.index + other[0].length)}`.replace(/\s+/g, " ").trim();
    }
  }
  // a breakdown: "by region", "by month", "monthly", "trend"
  // "top 10 items by [sales]", "top 10 customers by total [sales]": the measure was the "by" ("total",
  // "overall"... are only filler there, never a list)
  rest = rest.replace(/\bby((?:\s+[a-z]+)*)$/, (all, tail) => (tail.trim().split(" ").every(w => !w || FILLER.has(w)) ? "" : all)).trim();
  const BY = /\b(?:by|for each|for every|of each|of every|in each|in every|across|split by|broken down by)\s+([a-z ]+)$/;
  // "oos % by major category trend", "sales by area monthly": a time word after the list is about the figure
  // ("oos % trend by major category"), not part of the list's name (live 25 Nov 2026: read as a list called
  // "major category trend", then planned with no time). Only when the list is found without it.
  const late = rest.match(BY);
  if (late && !breakdownRef(late[1]).ref) {
    const words = late[1].trim().split(" "), moved = [];
    while (words.length > 1 && TIME_UNIT[words[words.length - 1]] && !/^(day|date|week|month|quarter|year)s?$/.test(words[words.length - 1])) moved.unshift(words.pop());
    if (moved.length && breakdownRef(words.join(" ")).ref) rest = `${moved.join(" ")} ${rest.slice(0, late.index + late[0].length - late[1].length)}${words.join(" ")}`.replace(/\s+/g, " ").trim();
  }
  const by = rest.match(BY) || rest.match(/^([a-z]+)\s+wise$/);
  let groupBy = null;
  let extra = [];
  if (by) {
    const first = breakdownRef(by[1]);
    groupBy = first.ref;
    if (!groupBy) return miss(`no list called "${by[1]}"`);
    rest = rest.slice(0, by.index).trim();
    if (second) {
      const two = breakdownRef(second);
      // year and month: the month name, so each year gets its own line ("Jan".."Dec")
      const ref = first.unit === "year" && two.unit === "month" ? monthNameRef() || two.ref : first.unit === "month" && two.unit === "year" ? null : two.ref;
      if (!ref || ref === groupBy) return miss(`no second list called "${second}"`);
      extra = [ref];
    }
    // "monthly sales by area": the month as well
    const adj = rest.split(" ").filter(w => TIME_UNIT[w] && !/^(day|date|week|month|quarter|year)$/.test(w));
    // ("sales trend by month", "monthly sales by month": the time word only repeats the list asked for)
    if (adj.length && !second && first.unit && adj.every(w => w === "trend" || TIME_UNIT[w] === first.unit)) {
      rest = rest.split(" ").filter(w => !adj.includes(w)).join(" ");
    } else if (adj.length && !second) {
      const t = timeColumnRef(unitFor(adj.find(w => w !== "trend") || adj[0]));
      if (!t || t === groupBy) return miss("no time column for the month/year word");
      // "monthly sales by year": each year month by month, a line per year (Jan..Dec), never "Jan-2023" by year
      if (first.unit === "year" && unitFor(adj.find(w => w !== "trend") || adj[0]) === "month" && monthNameRef()) extra = [monthNameRef()];
      else { extra = [groupBy]; groupBy = t; }
      rest = rest.split(" ").filter(w => !adj.includes(w)).join(" ");
    }
  } else if (share && !second && !r) {
    // "area sales %": the list named before the measure
    const words = rest.split(" ").filter(w => w && !FILLER.has(w));
    const ref = words.length >= 1 && words.length <= 2 ? breakdownRef(words.join(" ")).ref : null;
    if (!ref) return miss("a share with no list to share by");
    groupBy = ref; rest = "";
  } else {
    if (second) return miss("two breakdowns without \"by\"");
    // "monthly", "trend", "monthly trend"
    const adj = rest.split(" ").filter(w => TIME_UNIT[w] && !/^(day|date|week|month|quarter|year)$/.test(w));
    if (adj.length) {
      groupBy = timeColumnRef(unitFor(adj.find(w => w !== "trend") || adj[0]));
      if (!groupBy) return miss("no time column for the month/year word");
      rest = rest.split(" ").filter(w => !adj.includes(w)).join(" ");
    }
  }
  // what a ranking ranks: "items", "which route"
  if (r && !groupBy) {
    const words = rest.split(" ").filter(w => w && !FILLER.has(w));
    if (words.length < 1 || words.length > 2) return miss("unclear what the ranking ranks");
    const unit = TIME_UNIT[words.join(" ")] || TIME_UNIT[words.join(" ").replace(/s$/, "")];
    rankNoun = unit ? timeColumnRef(unit) : listColumn(words.join(" "));       // "best month by sales" ranks months
    if (!rankNoun) return miss("the ranked list was not found");
    groupBy = rankNoun;
    rest = "";
  }
  // (2.2.21) the only words left are a few that name nothing of the report: a name, looked up in the report's lists
  // by shapeRule; not found is said, never answered without it (live: "d-mart sales for last month" went to the AI,
  // and the answer was every customer's total)
  let leftover = false;
  if (!onlyFiller(rest)) {
    const left = rest.split(" ").filter(w => w && !FILLER.has(w));
    const joinWord = /^(with|having|has|have|where|whose|that|which|who|of|in|for|from|at|by|on|and|or|vs|than|per)$/;
    // (only words that look like a name: not ordinary English, or typed with a hyphen, a digit or a capital letter
    // ("D-Mart", "R101", "Othaim"); "net sales", "something interesting" stay for the usual reading)
    const nameLike = left.some(w => looksLikeName(w, question));
    if (nameLike && value === null && !exclude && left.length >= 1 && left.length <= 4 && !BLOCK.test(` ${rest} `) && !left.some(w => TIME_UNIT[w] || joinWord.test(w))
      && !NOT_A_NAME.test(rest) && !RANK.test(rest) && !left.every(w => /^\d+$/.test(w))) { value = left.join(" "); leftover = true; rest = ""; }
    else return miss(`words left over: "${rest}"`);
  }
  if (groupBy) plan.groupBy = [groupBy, ...extra];
  // a ranking with two breakdowns ("top 10 X by A and B": per A, or overall?): the AI reads it. (2.2.21: a member
  // with two breakdowns is not ambiguous, "sos trend by brand in Jeddah" = week x brand for Jeddah; it went to the AI)
  if (extra.length && r) return miss("a ranking with two breakdowns");
  if (r && !plan.groupBy) return miss("a ranking with no list");
  if (share && (!plan.groupBy || plan.groupBy.length > 1)) return miss("a share needs one list to share by");
  if (exclude && value) return miss("a member and an exclusion together");
  return { plan, value, exclude, ...(leftover ? { leftover: true } : {}) };
}

// What code can read from any question for certain, for the AI's context and to check its plan: the measure
// named, and the breakdowns named ("by area", "area wise", "for each route", "monthly"), each as the report's
// exact column. Words that name no list are left out (the AI reads them); nothing here is a guess.
// Returns { measure: name|null, breakdowns: [{ word, column }] }.
// (the words after each are read without consuming them, so "by sales for each sub area" finds both)
const BY_WORDS = /\b(?:by|for each|for every|across|split by|broken down by|per|each)\s+(?=([a-z]+(?:\s[a-z]+){0,2}))/g;
const STOP = new Set(["and", "by", "for", "in", "of", "this", "last", "with", "vs", "versus", "from", "where", "top", "bottom", "on", "at", "to", "than", "during", "between", "excluding", "except", "without", "only", "as", "which", "that", "who", "when", "the"]);
function questionHints(question) {
  let q = norm(question);
  const out = { measure: null, breakdowns: [] };
  const m = namedMeasure(q);
  if (m) out.measure = m.name;
  const add = (word, column) => { if (column && !out.breakdowns.some(b => b.column === column)) out.breakdowns.push({ word, column }); };
  // a list named by up to three words: the longest run that is a list ("sub area" before "sub")
  const resolve = words => {
    for (let n = Math.min(3, words.length); n >= 1; n--) {
      const w = words.slice(0, n).join(" ");
      // ("sub area" is also written "subarea", as some models name the list)
      for (const v of n > 1 ? [w, words.slice(0, n).join("")] : [w]) {
        const r = breakdownRef(v);
        if (r.ref) return { word: w, column: r.ref };
      }
    }
    return null;
  };
  for (const x of q.matchAll(/\b([a-z]+(?:\s[a-z]+)?)\s+wise\b/g)) { const r = resolve(x[1].split(" ").slice(-1)) || resolve(x[1].split(" ")); if (r) add(r.word, r.column); }
  for (const x of q.matchAll(BY_WORDS)) {
    const words = x[1].split(" ");
    const cut = words.findIndex(w => STOP.has(w));
    const head = cut === -1 ? words : words.slice(0, cut);
    // "top 10 customers by order value": "by" names the figure to rank by, not a list (live 23 Nov 2026: "order"
    // was read as a list of the order table); a head that starts with a figure's name or business term is skipped
    const figure = head.length > 1 && namedMeasure(head.join(" "));
    const r = head.length && !(figure && ` ${head.join(" ")} `.startsWith(` ${String(figure.phrase || "").split(" ")[0]} `)) ? resolve(head) : null;
    if (r) add(r.word, r.column);
    // "by area and route"
    const and = q.slice(x.index).match(/^\S+(?:\s\S+){0,3}?\s+and\s+([a-z]+(?:\s[a-z]+){0,2})/);
    if (and && /^(?:by|for each|for every|across|split by|broken down by|per|each)\b/.test(q.slice(x.index))) {
      const w2 = and[1].split(" "); const c2 = w2.findIndex(w => STOP.has(w));
      const r2 = resolve(c2 === -1 ? w2 : w2.slice(0, c2));
      if (r2 && r) add(r2.word, r2.column);
    }
  }
  // "monthly", "weekly", "daily", "yearly", "quarterly", "annual" (a time breakdown by themselves)
  for (const w of q.split(" ")) {
    if (TIME_UNIT[w] && !/^(day|date|week|month|quarter|year|trend)$/.test(w)) add(w, timeColumnRef(TIME_UNIT[w]));
  }
  return out;
}

// (2.2.63, live 29 Dec 2026: "where do most shops refuse to buy" was split by customer) "where do / is ..." asks for a place: a plan of
// the AI that names none is split by the report's widest place that breaks its figure down, in place of the list the AI chose.
// Returns the note for the log, or null. (A split the question names itself, "where ... by route", is left alone.)
const PLACES = ["area", "region", "city", "depot", "branch", "route"];
function whereIsAPlace(plan, question) {
  if (!plan || !Array.isArray(plan.measures) || !plan.measures.length || !/^\s*(?:(?:and|so|but)\s+)?where\s+(?:do|does|did|is|are|was|were|has|have)\b/i.test(question) || plan.compare || plan.within || plan.calc || plan.datePoint) return null;
  // ("where does route R7 rank": a position, not a place; a plan already limited to one member of its list stays as it is)
  if (/\b(?:by|per|each|every|which|what|rank\w*|stands?|placed|position)\b/i.test(question)) return null;
  const bare = r => String(r && typeof r === "object" ? `${r.table}[${r.name}]` : r || "").replace(/'/g, "").toLowerCase(), had = (Array.isArray(plan.groupBy) ? plan.groupBy : []).filter(Boolean);
  const places = PLACES.map(w => breakdownRef(w).ref).filter(Boolean);
  if (had.length > 1 || had.some(g => places.some(p => bare(p) === bare(g)) || (plan.filters || []).some(f => f && bare(f.column || f.field) === bare(g)))) return null;
  let index = null; try { index = require("./planning").semanticIndex(); } catch { index = null; }
  const semantic = require("./semantic-index"), facts = index ? plan.measures.flatMap(m => semantic.factsOfMeasure(index, String(m))) : [];
  const place = places.find(p => !(plan.filters || []).some(f => f && bare(f.column || f.field) === bare(p)) && (!facts.length || semantic.columnFilters(index, String(p).replace(/'/g, "").replace(/\[.*$/, ""), facts) !== false));
  if (!place) return null;
  plan.groupBy = [place];
  return `split by ${place} ("where"), not ${had.map(bare).join(", ") || "at all"}`;
}

// "sales value", "top 10 items by sales", "sales by month": read without the model (no member named).
function simpleRule(question) {
  const s = readShape(question);
  return s && s.plan && !s.value ? { plan: s.plan, complete: true, kind: "simple", ...(s.notes && s.notes.length ? { notes: s.notes } : {}) } : null;
}

// Which list a named member belongs to ("Kathmandu" -> Area), from the model itself: one quick query over
// the lists people filter by. Remembered per report.
const VALUE_CACHE = new Map();
const daxText = s => `"${String(s).replace(/"/g, '""')}"`;
const daxRef = ref => { const m = ref.match(/^(.+)\[(.+)\]$/); return `'${m[1].replace(/'/g, "''")}'[${m[2].replace(/]/g, "]]")}]`; };
// (check: the lookup that checks an AI plan's filter names, marked in its query so it can be told from the others)
// (2.2.24) remembered for this load of the model and its data only (a name added by a refresh is found after it),
// and "not found" for five minutes only: it was kept until the bridge restarted
const memberKey = (text, columns, numeric = false) => `${queryScope()}${act().key}\u0001${cat().loadedAt || ""}\u0001${require("../powerbi/state").rng()?.to || ""}\u0001${columns.join("|")}\u0001${numeric ? "#" : ""}${String(text).toLowerCase()}`;
const MISS_MS = 5 * 60 * 1000;
function rememberMember(key, hits) {
  VALUE_CACHE.delete(key);
  if (VALUE_CACHE.size > 300) VALUE_CACHE.delete(VALUE_CACHE.keys().next().value);
  VALUE_CACHE.set(key, { hits, at: Date.now() });
}
// (2.2.52, live 22 Dec 2026: 9 lookups one after the other, 6 s, for "laban wahda litre qty") several spellings or parts
// of a name looked up in ONE query, as this viewer, and remembered for the findMember calls that follow: the same rows,
// the same viewer's own cache. Two or more names not yet known only; when it fails, findMember asks one by one as before.
const PREFETCH_ROWS = 480;   // (a UNION of rows, below the 500 the lookups read)
async function prefetchMembers(texts, columns, { signal, rid } = {}) {
  if (!columns?.length || columns.length > PREFETCH_ROWS / 2) return;
  const todo = [...new Map(texts.map(t => String(t ?? "").trim()).filter(Boolean).map(t => [t.toLowerCase(), t])).values()]
    .filter(t => { const had = VALUE_CACHE.get(memberKey(t, columns)); return !(had && (had.hits.length || Date.now() - had.at < MISS_MS)); })
    .slice(0, Math.floor(PREFETCH_ROWS / columns.length));
  if (todo.length < 2) return;
  const parts = todo.flatMap(t => columns.map(ref => `ROW("c", ${daxText(ref)}, "v", CALCULATE(FIRSTNONBLANK(${daxRef(ref)}, 1), ${daxRef(ref)} = ${daxText(t)}), "t", ${daxText(t)})`));
  const keys = new Map(todo.map(t => [t, memberKey(t, columns)]));
  let res;
  try { res = await executeDax(`EVALUATE UNION(${parts.join(", ")})`, { signal, timeoutMs: 15000, maxRows: 500 }); }
  catch (e) { if (signal?.aborted) throw e; log(rid, "member_prefetch_failed", { names: todo.length, kind: e.kind || "-" }); return; }
  // (every row must say which name it answers: anything else is not remembered, and the names are asked one by one)
  const rows = res.rows || [];
  if (res.truncated || rows.length !== parts.length || rows.some(r => !keys.has(r["[t]"]))) return;
  let found = 0;
  for (const t of todo) {
    const hits = rows.filter(r => r["[t]"] === t && r["[v]"] !== null && r["[v]"] !== undefined && r["[v]"] !== "").map(r => ({ column: r["[c]"], value: String(r["[v]"]) }));
    if (hits.length) found++;
    rememberMember(keys.get(t), hits);
  }
  log(rid, "member_prefetch", { names: todo.length, columns: columns.length, found });
}
async function findMember(text, columns, { signal, rid, check = false, numeric = false }) {
  const key = memberKey(text, columns, numeric);
  // (2.2.50) a number code ("customer code 100245") is compared as a number on a number column, never as text
  if (numeric && !/^\d{1,15}$/.test(String(text))) return [];
  const had = VALUE_CACHE.get(key);
  if (had && (had.hits.length || Date.now() - had.at < MISS_MS)) return had.hits;
  const parts = columns.map(ref => `ROW("c", ${daxText(ref)}, "v", CALCULATE(FIRSTNONBLANK(${daxRef(ref)}, 1), ${daxRef(ref)} = ${numeric ? String(Number(text)) : daxText(text)})${check ? ', "__f", 1' : ""})`);
  const res = await executeDax(`EVALUATE ${parts.length === 1 ? parts[0] : `UNION(${parts.join(", ")})`}`, { signal, timeoutMs: 15000, maxRows: 500 });
  const hits = res.rows.filter(r => r["[v]"] !== null && r["[v]"] !== undefined && r["[v]"] !== "").map(r => ({ column: r["[c]"], value: String(r["[v]"]) }));
  rememberMember(key, hits);
  log(rid, "member_lookup", { text, columns: columns.length, found: hits.map(h => h.column).join(", ") || "none" });
  return hits;
}
// (2.2.50) a code typed for a member: "R101", "100245", "code 100245", "#100245" -> exact hits in the code columns of
// the named list's table (else of the report's lists): text codes as text, number codes as numbers; [] when none
async function codeHits(text, columns, { signal, rid }) {
  const code = String(text).trim().replace(/^(?:code|no\.?|number|num|#)\s*/i, "").replace(/^#/, "");
  if (!/^(?=[a-z0-9-]*\d)[a-z0-9][a-z0-9-]{1,19}$/i.test(code)) return [];
  const tables = new Set((columns || memberColumns()).map(ref => String(ref).replace(/^'?([^'\[]+)'?\[.*$/, "$1")));
  const codeCols = plannerColumns().filter(c => tables.has(c.table) && /(^|\s|_)?code$/i.test(c.name) && !/key|guid/i.test(c.name));
  const text0 = codeCols.filter(c => /text|string/i.test(c.dataType || "")).map(c => `${c.table}[${c.name}]`);
  const num0 = /^\d{1,15}$/.test(code) ? codeCols.filter(c => /^(int64|integer|int|whole number|decimal|double|number)$/i.test(c.dataType || "")).map(c => `${c.table}[${c.name}]`) : [];
  let hits = text0.length ? await findMember(code, text0, { signal, rid }) : [];
  if (!hits.length && num0.length) hits = await findMember(code, num0, { signal, rid, numeric: true });
  return hits;
}
// The lists a member could be in: readable text columns outside the date table (names, not codes, keys or
// addresses: the second report's customer address columns hold "WS" too, and pushed the real Channel choice off the list).
function memberColumns() {
  const dt = cat().dateTable;
  const cols = plannerColumns().filter(c => /text|string/i.test(c.dataType || "") && !(dt && c.table === dt.table)
    && !/(^|\s|_)(key|id|code|guid|sort|flag|url|path|email|phone)$/i.test(c.name) && !/address|street|postcode|zip/i.test(c.name));
  // (wide tables list hundreds of text columns: the report's own lists, and name columns, are looked in first,
  // so "share of shelf for Panda Hypermarket" finds the customer name even when it is column 200 of 290)
  const key = c => `${c.table}[${c.name}]`.toLowerCase();
  const nounCols = new Set(language.nounWords().map(w => language.nounColumn(w)).filter(Boolean).map(key));
  const named = c => /(^|\s|_)(name|description|desc|title)$|name$|^(customer|outlet|route|area|region|brand|channel|category|salesman|item|product)$/i.test(c.name);
  const rank = c => (nounCols.has(key(c)) ? 0 : named(c) && !/^arb|arabic|_ar$/i.test(c.name) ? 1 : 2);
  return cols.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).slice(0, 80).map(({ c }) => `${c.table}[${c.name}]`);
}

// "what % of sales is Abha", "what percentage of sales comes from route R7", "Abha area's share of sales",
// "share of Abha in sales": the member's share of the measure's total. Returns { measure, text } or null.
function readShare(question) {
  const q = norm(String(question).replace(/['’]s\b/g, ""));
  const m = q.match(/^(?:what|how much)\s+(?:is\s+(?:the\s+)?)?(?:%|percent|percentage|share)\s+of\s+(?:the\s+)?(?:total\s+)?(.+?)\s+(?:is|was|are|comes from|came from|come from|does|did|from|for|in|by)\s+(?:the\s+)?(.+?)(?:\s+(?:contribute|make|account for|have|bring))?$/)
    || q.match(/^(?:what is\s+)?(?:the\s+)?(.+?)\s+share\s+of\s+(?:the\s+)?(?:total\s+)?(.+)$/)
    || q.match(/^(?:what is\s+)?(?:the\s+)?share\s+of\s+(.+?)\s+in\s+(?:the\s+)?(?:total\s+)?(.+)$/);
  if (!m) return null;
  // the first two shapes name the measure first; "X share of sales" and "share of X in sales" name the member first
  const memberFirst = !/^(?:what|how much)\b/.test(q);
  const [measureText, rawMember] = memberFirst ? [m[2], m[1]] : [m[1], m[2]];
  const memberText = rawMember.replace(/^(?:from|in|for|of|the)\s+/, "");
  // "share of sales by area" / "... comes from each region" is a breakdown: each member's share (readShape)
  if (/\b(by|each|every|all)\b/.test(memberText) || !memberText.trim()) return null;
  // (17 Dec 2026, realistic test: "which area has the lowest share of shelf" looked for a brand called "which area has the
  // lowest") a question or a ranking is never a member's name: the usual shapes read it (a ranking of the lists)
  const { HIGH_RE: HI, LOW_RE: LO } = require("./rank-words");
  if (/^(which|what|who|where|how|when)/.test(memberText.trim()) || HI.test(memberText) || LO.test(memberText) || /(has|have|had|is|are|was|were|does|did)/.test(memberText)) return null;
  let measure = namedMeasure(norm(measureText));
  // "brandc share of shelf": the figure is named "share of shelf" (the word "share" is part of its name), not
  // "shelf" with a share of it taken
  if ((!measure || !onlyFiller(` ${norm(measureText)} `.replace(` ${measure.phrase} `, " "))) && memberFirst && !namesFigure(q, rawMember) && !/\b(vs|versus|and|or|compared|against|than|total|overall|company|our|my|own|competitor|competitors|other|all|average|avg)\b/.test(rawMember)) {
    const whole = namedMeasure(norm(`share of ${measureText}`));
    if (whole && onlyFiller(` ${norm(`share of ${measureText}`)} `.replace(` ${whole.phrase} `, " "))) {
      const lt = listOrTime(memberText);
      if (lt?.time) return null;
      if (lt?.ref) return rateLike(whole.name) ? { measure: whole.name, groupBy: lt.ref } : null;
      return fixedLists().length ? { measure: whole.name, text: memberText.trim(), member: true } : null;
    }
  }
  if (!measure || !onlyFiller(` ${norm(measureText)} `.replace(` ${measure.phrase} `, " "))) return null;
  return { measure: measure.name, text: memberText.trim() };
}

// "brandb sos", "brandc share", "brandd shelf length": a member named before a figure whose top part is
// fixed to one member of that member's list (the company's share of shelf), read like "share of shelf for
// brandc" (calculations.js then gives that member's share, or the company figure when it is the company).
// "brand share of shelf" / "weekly share of shelf": the words before the figure name a list or a time unit,
// not a member: a breakdown (or the usual shapes)
function listOrTime(words) {
  const w = norm(words);
  if (TIME_UNIT[w] || TIME_UNIT[w.replace(/s$/, "")] || /^(this|last|next|previous|current|latest|wise)$/.test(w)) return { time: true };
  const col = listColumn(w) || listColumn(w.replace(/s$/, ""));
  return col ? { ref: col } : null;
}
// the whole question is one figure's own name ("competitor share of shelf", "our share"): no member in it
function namesFigure(q, words) {
  const direct = namedMeasure(q.replace(/^(?:what is\s+|show(?: me)?\s+)?(?:the\s+)?/, ""));
  return Boolean(direct && ` ${direct.phrase} `.includes(` ${norm(words)} `));
}
// The lists some figure of the report is fixed to one member of (the brand list of a company share of shelf),
// from the model's DAX; most reports have none, and then nothing here runs.
const FIXED = new WeakMap();   // (2.2.52: per model read) catalog -> [columns]
function fixedLists() {
  const key = cat();
  if (!FIXED.has(key)) {
    const { fixesColumn } = require("./calculations");
    const cols = [];
    for (const ref of memberColumns()) {
      const c = resolveColumnSafe(ref);
      if (c && plannerMeasures().some(m => /\[[^\]]+\]\s*(=|<>)\s*"/.test(m.expression || "") && fixesColumn(m.name, c))) cols.push(ref);
    }
    FIXED.set(key, cols);
  }
  return FIXED.get(key);
}
function readMemberFigure(question) {
  if (!fixedLists().length) return null;
  const q = norm(String(question).replace(/['’]s\b/g, ""));
  const body = q.replace(/^(?:what is\s+|what s\s+|show(?: me)?\s+|give(?: me)?\s+)?(?:the\s+)?/, "");
  const words = body.split(" ");
  // one or two words of a name, then the figure's own name and nothing else ("brandd shelf length")
  for (const n of [1, 2]) {
    if (words.length <= n) continue;
    const member = words.slice(0, n).join(" "), rest = words.slice(n).join(" ");
    if (words.slice(0, n).some(w => /^(vs|versus|and|or|top|bottom|total|all|each|every|our|my|company|competitor|competitors|other|average|avg|by|per|in|for|of|with|without|no|wise)$/.test(w) || TIME_UNIT[w]) || namesFigure(q, member)) continue;
    // ("brandc share": the report's main figure when it is a share)
    const main = primaryMeasureName();
    const measure = /^(share|share %|sos|sos %)$/.test(rest) && main && rateLike(main) && /share|sos/i.test(`${main} ${language.measureLabel(main)}`) ? { name: main, phrase: rest } : namedMeasure(rest);
    if (!measure || measure.column || !onlyFiller(` ${rest} `.replace(` ${measure.phrase} `, " "))) continue;
    const lt = listOrTime(member);
    if (lt?.time) return null;
    if (lt?.ref) return rateLike(measure.name) ? { measure: measure.name, groupBy: lt.ref } : null;
    return { measure: measure.name, text: member, member: true };
  }
  return null;
}
// A member named before a figure: looked for in the list the figure is fixed to (the brand of a company share
// of shelf), else in every list; not found in the fixed list -> said; not found elsewhere -> null (other shapes).
async function memberFigureRule(share, { signal, rid }) {
  const { fixesColumn } = require("./calculations");
  const fixedCol = fixedLists().find(ref => { const c = resolveColumnSafe(ref); return Boolean(c) && fixesColumn(share.measure, c); });
  // (the member of another figure — "brandd shelf length" — is looked for in those fixed lists only)
  const columns = fixedCol ? [fixedCol] : fixedLists();
  if (!columns.length) return null;
  let hits;
  try { hits = await findMember(share.text, columns, { signal, rid }); } catch { return null; }
  if (!hits.length) return fixedCol && rateLike(share.measure) ? { notFound: { column: fixedCol, text: share.text } } : null;
  hits = narrowHits(hits, [share.measure]);
  const plan = { intent: "data", measures: [share.measure], filters: [{ column: hits[0].column, op: "=", value: hits[0].value }] };
  if (hits.length === 1) return { plan, complete: true, kind: "memberFigure" };
  return { ask: hits.map(h => ({ column: h.column, value: h.value })), plan: { intent: "data", measures: [share.measure] }, text: share.text };
}

// The list a member belongs to: "abha area" / "route r7" name the list; else every list people filter by.
function memberLookupArgs(value) {
  const words = value.split(" ");
  for (const [noun, rest] of [[words[0], words.slice(1)], [words.slice(0, 2).join(" "), words.slice(2)], [words[words.length - 1], words.slice(0, -1)]]) {
    if (!rest.length) continue;
    const col = listColumn(noun);
    // (2.2.26: "in the Eastern region" names "eastern", not "the eastern")
    // (suffix: the list's word came last, "Marhaba Store": it may be part of the name, which is then said whole)
    if (col) return { columns: [col], text: rest.join(" ").replace(/^the (?=\S)/, ""), named: true, noun, suffix: noun === words[words.length - 1] && words.length > 1 && noun !== words[0] };
  }
  return { columns: memberColumns(), text: value, named: false };
}
// (2.2.26) A name not found in the list its word says: the whole words may be the name ("Al Noor Store": "store" also
// says customer), or the name is in another list of the same word ("the Eastern region" is in the orders' own region
// list, while "region" says area here). Looked up in every list before it is said to be missing (live test
// 26 Nov 2026: both were answered "couldn't find"). A name found only in a list of another kind is not taken.
async function widerHits(value, text, noun, { signal, rid }) {
  const all = memberColumns();
  const whole = String(value).replace(/^the (?=\S)/, "");
  let hits = await findMember(whole, all, { signal, rid });
  if (hits.length || !noun) return hits;
  const said = singularWord(String(noun).split(" ").pop());
  if (!said || said.length < 3) return [];
  hits = await findMember(text, all, { signal, rid });
  return hits.filter(h => {
    const c = resolveColumnSafe(h.column);
    let nounOf = ""; try { nounOf = c ? language.columnNoun(c) : ""; } catch { nounOf = ""; }
    return `${nounOf} ${h.column}`.toLowerCase().split(/[^a-z0-9]+/).some(w => w && (singularWord(w) === said || (w.length > said.length && w.startsWith(said))));
  });
}

// The full reader: the shape, plus the member looked up in the model. Returns a rule ({ plan, complete })
// or, when the name is in more than one list, { ask: [...] } so the visual can offer the choices.
// A percentage the question names: worked out from the report's own metadata (percent-resolver.js: the figure's
// exact name, an approved glossary phrase, or one visible percentage figure for that concept; several -> asked
// which). Hidden -> said; only an amount -> said (an amount is never shown as a percentage), except "sales % by
// area", which is each area's share of the total (read below). Returns { q } (the question with the figure's own
// name) | { clarify } | { refuse } | null (no percentage named, or named in full already).
const PCT_TAIL = "(?:%|percent|percentage|percentages|pct|rate|rates|ratio|ratios)";
const SHARE_SHAPE = /\b(?:by|per|for each|for every|across|among)\s+(?!month|week|day|year|quarter|date|time)[a-z]|\b[a-z]+ wise\b|\b(?:share|contribution)\b/;
function readPercentFigure(q) {
  const { resolvePercent } = require("./percent-resolver");
  const r = resolvePercent(q);
  if (!r || r.level === "exact" || r.none) return null;
  const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const label = name => String(language.measureLabel(name));
  // the words naming the percentage, as written: "wastage %", "% of wastage", an approved phrase
  const p = r.phrase.split(" ").map(esc).join("\\s+");
  // ("collection rate %": both percentage words are part of the span, never a "%" left over)
  const span = r.level === "alias" ? new RegExp(`\\b${p}(?:\\s*${PCT_TAIL}){0,2}(?=\\s|$)`)
    : new RegExp(`\\b${p}(?:\\s*${PCT_TAIL}){1,2}(?=\\s|$)|(?:^|\\s)${PCT_TAIL}\\s+of\\s+${p}(?=\\s|$)`);
  // (16 Dec 2026: "call strike rate by salesman" became "call call strike rate %" and went to the AI) the figure's whole
  // name already in the question, without its "%": that is what is replaced
  if (r.measure) {
    const bare = norm(r.measure).replace(/\s*%$/, "").trim();
    const whole = bare.split(" ").length >= 2 && ` ${q} `.includes(` ${bare} `) ? new RegExp(`\\b${bare.split(" ").map(esc).join("\\s+")}(?:\\s*${PCT_TAIL})?(?=\\s|$)`) : null;
    return { q: q.replace(whole || span, () => ` ${norm(r.measure)} `).replace(/\s+/g, " ").trim(), measure: r.measure, level: r.level };
  }
  if (r.clarify) return { clarify: { answer: `"${r.phrase} %" could be ${r.clarify.length} figures in this report. Which one did you mean?`,
    options: r.clarify.slice(0, 4).map(n => ({ label: label(n), question: q.replace(span, () => ` ${label(n).toLowerCase()} `).replace(/\s+/g, " ").trim() })) } };
  const shown = plannerMeasures().filter(x => rateLike(x.name) && /%|percent|rate|ratio/i.test(x.name) && !/\b(colou?r|chip|bg|icon|font|led|display)\b/i.test(x.name.replace(/_/g, " "))).slice(0, 3).map(x => label(x.name).toLowerCase());
  if (r.hidden) return { refuse: { reason: "hidden_percentage", answer: `This report keeps its ${r.phrase} percentage figure hidden, so it is not available.${shown.length ? ` Percentage figures you can ask about: ${shown.join(", ")}.` : ""}\n\nIf it should be available, the report's author can unhide it in the semantic model.`,
    options: shown.slice(0, 2).map(x => ({ label: `Monthly ${x}`, question: `monthly trend of ${x}` })) } };
  if (r.amountOnly) {
    if (SHARE_SHAPE.test(q)) return null;   // each member's share of the amount's total
    const amount = label(r.amountOnly).toLowerCase();
    return { refuse: { reason: "no_such_percentage", answer: `This report has no ${r.phrase} percentage figure, only ${amount} as an amount.`, options: [{ label: `Monthly ${amount}`, question: `monthly ${amount}` }] } };
  }
  return null;
}

// "average daily sales", "average sales per customer", "mean monthly wastage": the measure by
// that one breakdown, with the average per member said first (explain.js). Only for amounts: an average of a
// rate or a % (strike rate per route) means nothing on its own, so those are left to the planner, which
// may only answer them if its plan keeps the average (asks.js). Audit 23 Oct 2026: the AI dropped "average"
// and answered sales by day.
const AVG_LEAD = "^(?:(?:what is|what s|whats|show|give|get|tell|find)(?: me)?\\s+)?(?:the\\s+|our\\s+|my\\s+)?";
function readAverage(question) {
  const q = norm(question);
  const adj = { daily: "day", weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year", annual: "year" };
  let phrase = null, per = null;
  let m = q.match(new RegExp(`${AVG_LEAD}(?:average|avg|mean)\\s+(daily|weekly|monthly|quarterly|yearly|annual)\\s+([a-z0-9 %]+)$`));
  if (m) { phrase = m[2]; per = adj[m[1]]; }
  if (!m) {
    // ("sales per route" with no "average" is left alone: people say it for "sales by route" too)
    m = q.match(new RegExp(`${AVG_LEAD}(?:average|avg|mean)\\s+([a-z0-9 %]+?)\\s+(?:per|by|for each|for every|each|a|an|in each)\\s+([a-z]+(?:\\s[a-z]+)?)$`));
    if (m) { phrase = m[1]; per = m[2]; }
  }
  if (!phrase || !per) return null;
  // ("average shelf length per day" is the report's own "Avg Actual Length per Day": the whole phrase names it)
  const whole = namedMeasure(q.replace(new RegExp(AVG_LEAD), ""));
  if (whole && /\b(average|avg|mean)\b/.test(whole.phrase)) return null;
  const mm = namedMeasure(phrase);
  if (!mm || !onlyFiller(` ${phrase} `.replace(` ${mm.phrase} `, " ")) || mm.column || rateLike(mm.name)) return null;
  // ("sales per visit": two figures, a ratio, never an average per member)
  if (namedMeasure(per)) return null;
  const unit = TIME_UNIT[per] || TIME_UNIT[per.replace(/s$/, "")];
  const ref = unit ? timeColumnRef(unit) : breakdownRef(per).ref;
  if (!ref) return null;
  return { plan: { intent: "data", measures: [mm.name], groupBy: [ref] } };
}

// A ranking done separately inside each group, in any usual word order (grouped-rank.js reads the parts):
// "top 5 routes for each area along with their sales", "for every area, list the top 3 routes by sales and show
// their collection", "bottom 5 customers in each region with their outstanding balance". Every part is kept and
// matched against the viewer's own model: what is ranked and the group (the report's lists; the group may be a
// time unit), N and the end, the ranking figure (named after "by"; else the one figure asked for alongside; else
// the report's main figure, said in the answer), the figures shown alongside, and a member the answer is
// limited to. A part this report doesn't have is said, never replaced by something else and never left out of
// the query: { plan } | { clarify } | { refuse } | { ask, plan, text } | null (not this shape: the AI's plan is
// then checked against the question, server.js).
const listsOfReport = () => [...new Set(plannerColumns().filter(c => !c.hidden && /text|string/i.test(c.dataType || "")).map(c => language.columnNoun(c)).filter(Boolean))].slice(0, 30);
// One figure named by the question's words: { name } | { clarify: [names] } | { hidden: name } | { missing }
function figureNamed(phrase) {
  const p = norm(phrase).replace(/\s*%\s*/g, " % ").trim();
  if (/(?:^| )(?:%|percent|percentage|pct|rate|ratio)(?= |$)/.test(p)) {
    const r = require("./percent-resolver").resolvePercent(p);
    if (r?.measure) return { name: r.measure };
    if (r?.clarify) return { clarify: r.clarify };
    if (r?.hidden) return { hidden: r.hidden[0] };
    if (r) return { missing: true, why: r.amountOnly ? `only ${String(language.measureLabel(r.amountOnly)).toLowerCase()} as an amount` : null };
  }
  const m = namedMeasure(p);
  if (m && onlyFiller(` ${p} `.replace(` ${m.phrase} `, " "))) return { name: m.name };
  const hid = cat().measures.find(x => x.hidden && (norm(x.name) === p || norm(language.measureLabel(x.name)) === p));
  if (hid) return { hidden: hid.name };
  return { missing: true };
}
// An AI plan for a ranking within each group, checked part by part against the question's own words before it
// runs (the reader above could not place every word, so the AI planned it): N, the end, the group and what is
// ranked are set from the question where it names them; every figure the plan uses must be one the question
// names (or the report's main figure, when it names none), and every figure the question asks for alongside
// must be in the plan. Returns { fixes: [notes], problems: [{ text, why }] }.
function figureMentioned(question, name) {
  const q = ` ${norm(question)} `;
  const m = plannerMeasures().find(x => x.name === name);
  if (!m) return /^SUM\(/.test(String(name)) && q.includes(` ${norm(String(name).replace(/^SUM\('?[^']*'?\[|\]\)$/g, ""))} `);
  const glossary = glossaryPhrases().get(m.name.toLowerCase()) || [];
  if ([norm(m.name), norm(language.measureLabel(m.name)), ...glossary].some(p => p.length >= 3 && q.includes(` ${p} `))) return true;
  const r = require("./percent-resolver").resolvePercent(question);
  if (r && (r.measure === name || (r.clarify || []).includes(name))) return true;
  const nm = namedMeasure(norm(question));
  if (nm && nm.name === name) return true;
  // (2.2.63) said in other words: a business phrase or verb that means this figure ("ended in the bin" = wastage), or words that
  // describe it (one after "by what ..." / "by how much ...", else two). Live 29 Dec 2026: the AI's right Wastage Value became Sales
  try {
    const layer = require("./semantic-layer");
    return layer.spokenFigures(question).some(s => s.name === name) || layer.explains(name, question).length >= (DESCRIBED.test(question) ? 1 : 2);
  } catch { return false; }
}
// a ranking by something described, not named: "top 5 routes by what ended in the bin"
const DESCRIBED = /\bby\s+(?:what|how)\s+\S/i;
// what is ranked by, said in other words ("how much they still owe", "goods end up" [in the bin]), means this figure: every word of it that
// could name a figure is one of the figure's own words, or of the phrase or verb that means it. One word left over: not this figure
function describesFigure(phrase, name, question) {
  try {
    const layer = require("./semantic-layer"), own = new Set(layer.explains(name, phrase)), stem = w => require("./retrieval").wordsOf(w);
    const said = new Set(layer.spokenFigures(question).filter(s => s.name === name).flatMap(s => s.said.split(" ")));
    const words = norm(phrase).split(" ").filter(w => w && !layer.saysNoFigure(w) && !layer.isAskingWord(w));
    return words.length > 0 && words.every(w => said.has(w) || (stem(w).length > 0 && stem(w).every(x => own.has(x))));
  } catch { return false; }
}
function alignRankingPlan(plan, question) {
  const out = { fixes: [], problems: [] };
  if (!plan || typeof plan !== "object") return out;
  const parts = require("./grouped-rank").readRankingParts(question);
  if (!parts || !parts.n || !parts.entity) return out;
  const lists = rankingLists(parts);
  const perGroup = parts.groups.length > 0;
  const say = (text, why) => out.problems.push({ text, why });
  const same = (a, b) => String(a || "").replace(/'/g, "").toLowerCase() === String(b || "").replace(/'/g, "").toLowerCase();
  const dt = cat().dateTable;
  const isDate = ref => { try { return Boolean(dt) && String(ref).replace(/'/g, "").startsWith(`${dt.table}[`); } catch { return false; } };
  // what is ranked, and what it is ranked within: the report's lists the question names, never others
  if (lists.entityIsDate) { if (perGroup) say(`${parts.entity}`, "per group"); return out; }
  if (!lists.entityRef) { say(parts.entity, "ranked list"); return out; }
  if (perGroup && (lists.missing.length || lists.repeated)) { say(lists.missing[0] || parts.groups.join(" and "), "per group"); return out; }
  // the figure that ranks: the one the question names ("by sales value", "with the highest total sales")
  const measures = (Array.isArray(plan.measures) ? plan.measures : []).map(String);
  let asked = parts.metric ? figureNamed(parts.metric) : null;
  if (asked && !asked.name && measures[0] && describesFigure(parts.metric, measures[0], question)) asked = { name: measures[0] };
  if (asked && !asked.name) { say(parts.metric, "figure"); return out; }
  if (asked && measures[0] !== asked.name) {
    out.fixes.push(`ranked by ${asked.name} (the question's figure), not ${measures[0] || "nothing"}`);
    plan.measures = [asked.name, ...measures.filter(m => m !== asked.name)];
  }
  // (no figure named: the report's main figure, as code reads it; a figure the AI added that the question never
  // names is dropped, said in the log: it would rank or show something nobody asked for)
  const main = primaryMeasureName();
  if (!asked && main && !(plan.measures.length && (DESCRIBED.test(question) || figureMentioned(question, String(plan.measures[0]))))) {
    if (plan.measures[0] !== main) out.fixes.push(`ranked by ${main} (no figure named), not ${plan.measures[0] || "nothing"}`);
    plan.measures = [main, ...plan.measures.map(String).filter(m => m !== main)];
  }
  const extrasNamed = parts.extras.map(x => figureNamed(x).name).filter(Boolean);
  const kept = plan.measures.map(String).filter((m, i) => i === 0 || extrasNamed.includes(m) || figureMentioned(question, m));
  if (kept.length < plan.measures.length) { out.fixes.push(`dropped ${plan.measures.filter(m => !kept.includes(String(m))).join(", ")} (not in the question)`); plan.measures = kept; }
  if (!plan.measures.length) { say(parts.metric || "figure", "figure"); return out; }
  const now = plan.measures.map(String);
  // figures asked for alongside ("with their collection") must be in the plan, as the figures the question names
  for (const x of parts.extras) { const f = figureNamed(x); if (!f.name || !now.includes(f.name)) say(x, "figure"); }
  // (2.2.59, full review 24 Dec 2026: a right "worst 3 items by wastage" was turned round here) what best and worst mean: the figure says
  const direction = require("./rank-words").judgedDirection(parts.said, plan.measures && plan.measures[0]) || parts.direction;
  if (perGroup) {
    // within each group (one group or more): [groups..., ranked list], the rank's own N and end, no global top
    const want = [...lists.groupRefs, lists.entityRef];
    const had = (Array.isArray(plan.groupBy) ? plan.groupBy : []).map(String);
    if (had.length !== want.length || had.some((g, i) => !same(g, want[i]))) { out.fixes.push(`groupBy ${had.join(", ") || "none"} -> ${want.join(", ")} (the question's groups and ranked list)`); plan.groupBy = want; }
    const calc = { type: "rank", direction: direction, top: parts.n };
    if (!plan.calc || String(plan.calc.type) !== "rank" || Number(plan.calc.top) !== parts.n || String(plan.calc.direction || "").toUpperCase() !== direction) {
      out.fixes.push(`calc ${JSON.stringify(plan.calc || null)} -> ${JSON.stringify(calc)} (top ${parts.n} within each group)`);
    }
    plan.calc = calc;
    if (plan.top !== undefined || plan.sort !== undefined) out.fixes.push("global top/sort removed (the limit is per group)");
    delete plan.top; delete plan.sort;
    return out;
  }
  // one ranking overall ("top 5 items by sales"): the list the question names, its N and its end
  if (parts.overall || !perGroup) {
    const had = (Array.isArray(plan.groupBy) ? plan.groupBy : []).map(String);
    const lists0 = had.filter(g => !isDate(g));
    if (!lists0.some(g => same(g, lists.entityRef))) {
      if (lists0.length <= 1) { out.fixes.push(`ranked list ${lists0[0] || "none"} -> ${lists.entityRef} (the question's list)`); plan.groupBy = [...had.filter(isDate), lists.entityRef]; }
      else { say(parts.entity, "ranked list"); return out; }
    }
    if (!(plan.calc && String(plan.calc.type) === "rank")) {
      if (Number(plan.top) !== parts.n) { out.fixes.push(`top ${plan.top ?? "none"} -> ${parts.n}`); plan.top = parts.n; }
      const sort = plan.sort && typeof plan.sort === "object" ? plan.sort : {};
      if (String(sort.direction || "").toUpperCase() !== direction) { out.fixes.push(`order -> ${direction}`); plan.sort = { by: plan.measures[0], direction: direction }; }
    }
  }
  return out;
}
// The lists a ranking's words name, in this report: { entityRef, groupRefs, missing: [words], entityIsDate,
// repeated, unplaced }. A two-word name that isn't a list, whose first word is ("area quickly"), is "unplaced"
// when strict (a word the reader can't place: the AI's turn); loose, the last then the first word is tried
// ("individual items" -> items). A group may be a time unit ("month" -> the report's month column).
function rankingLists(parts, { strict = false } = {}) {
  const out = { entityRef: null, groupRefs: [], missing: [], entityIsDate: false, repeated: false, unplaced: false };
  const find = w => {
    const r = breakdownRef(w);
    if (r.ref || !/\s/.test(w)) return r;
    const ws = w.split(" ");
    if (strict) { if (breakdownRef(ws[0]).ref) out.unplaced = true; return r; }
    const last = breakdownRef(ws[ws.length - 1]);
    return last.ref ? last : breakdownRef(ws[0]);
  };
  const ent = parts.entity ? find(parts.entity) : { ref: null };
  if (ent.unit) out.entityIsDate = true;
  else if (ent.ref) out.entityRef = ent.ref;
  else if (parts.entity) out.missing.push(parts.entity);
  for (const g of parts.groups || []) {
    const r = find(g);
    if (!r.ref) { out.missing.push(g); continue; }
    if (out.groupRefs.includes(r.ref) || r.ref === out.entityRef) out.repeated = true;
    else out.groupRefs.push(r.ref);
  }
  return out;
}

// A whole ranking question (what is ranked is one of the report's lists, and it names its groups or its figure):
// never read as a change to an earlier answer.
function isWholeRanking(question) {
  const parts = require("./grouped-rank").readRankingParts(question);
  if (!parts || !parts.entity || !(parts.groups.length || parts.metric)) return false;
  return Boolean(rankingLists(parts).entityRef);
}

// (2.2.26) "the best selling item in each area", "worst route per region": an end with no number is the one best / worst
// of each group (live test 26 Nov 2026: answered with the single best area-and-item pair of all). Written as "top 1
// item ..." / "bottom 1 route ..." for the ranking reader, only when the word after the end is one of the report's
// lists and the question ranks within groups ("each", "every", "per").
function singleInEachGroup(question) {
  const q = String(question || "");
  if (/\d/.test(q.replace(/\b(?:19|20)\d{2}\b/g, "")) || !/\b(?:each|every|per)\b/i.test(q)) return q;
  const m = q.match(/\b(?:the\s+)?(best|top|highest|biggest|largest|worst|bottom|lowest|smallest)(?:\s+(?:selling|performing))?\s+([a-z]+)\b/i);
  if (!m) return q;
  let list = null;
  try { list = breakdownRef(m[2].toLowerCase()); } catch { list = null; }
  if (!list || !list.ref || list.unit) return q;
  return q.replace(m[0], `${/^(?:best|worst)$/i.test(m[1]) ? m[1] : /^(?:bottom|lowest|smallest)$/i.test(m[1]) ? "bottom" : "top"} 1 ${m[2]}`);
}
async function readGroupedTop(question0, { signal, rid = "-" } = {}) {
  const { parseGroupedAsk } = require("./grouped-rank");
  const question = singleInEachGroup(question0);
  const a = parseGroupedAsk(question);
  if (!a) return null;
  const label = n => String(language.measureLabel(n));
  const r = rankingLists(a, { strict: true });
  if (r.unplaced) return null;    // ("for each area quickly": a list, then a word this reader can't place)
  const groupWords = a.groups.join(" and ");
  // what is ranked must be one of the report's lists (never dates); a group may be a list or a time unit
  if (r.entityIsDate) return { refuse: { reason: "rank_dates_within_group", answer: `A ranking within each ${groupWords} ranks one of the report's lists, not dates. Ask for the ${a.entity} by ${groupWords} instead, or name the list to rank.`, options: [] } };
  if (r.missing.length) {
    const lists = listsOfReport();
    const fit = r.missing.map(w => lists.filter(l => l.includes(singularWord(w)) || singularWord(w).includes(l))).flat();
    return { clarify: { answer: `This report has no ${r.missing.map(w => `"${w}"`).join(" or ")} list${r.missing.length > 1 ? "s" : ""} to rank ${r.missing.some(w => a.groups.includes(w)) ? "within" : ""}. Which list did you mean?`.replace(/\s+\./, "."),
      options: (fit.length ? fit : lists.slice(0, 4)).slice(0, 4).map(l => ({ label: l, question: String(question).replace(new RegExp(`\\b${r.missing[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"), () => l) })) } };
  }
  if (r.repeated) return null;   // the same list twice ("top 5 routes for each route"): not a ranking within groups
  // the ranking figure and the figures shown alongside
  let metric = a.metric;
  const extras = [...a.extras];
  if (!metric && extras.length === 1) metric = extras.shift();   // "top 5 routes for each area with their sales": ranked by sales
  else if (!metric && extras.length > 1) {
    const choices = extras.map(x => ({ x, f: figureNamed(x) })).filter(c => c.f.name);
    return { clarify: { answer: `Which figure should rank the ${a.entity} in each ${groupWords}: ${extras.map(x => `"${x}"`).join(" or ")}? The others are shown alongside.`,
      options: choices.slice(0, 4).map(c => ({ label: `By ${label(c.f.name).toLowerCase()}`, question: `${a.direction === "ASC" ? "Bottom" : "Top"} ${a.n} ${a.entity} for each ${groupWords} by ${c.x} with their ${extras.filter(y => y !== c.x).join(" and ")}` })) } };
  }
  const named = [metric, ...extras].filter(Boolean).map(x => ({ x, f: figureNamed(x) }));
  const amb = named.find(c => c.f.clarify);
  if (amb) return { clarify: { answer: `"${amb.x}" could be ${amb.f.clarify.length} figures in this report. Which one did you mean?`,
    options: amb.f.clarify.slice(0, 4).map(n => ({ label: label(n), question: String(question).replace(new RegExp(amb.x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s*"), "i"), () => label(n).toLowerCase()) })) } };
  const hidden = named.filter(c => c.f.hidden);
  if (hidden.length) return { refuse: { reason: "hidden_figure_in_ranking", answer: `${hidden.map(c => `"${label(c.f.hidden)}"`).join(" and ")} ${hidden.length > 1 ? "are" : "is"} kept hidden in this report, so the answer can't ${hidden.some(c => c.x === metric) ? "rank by it or " : ""}show it.\n\nIf it should be available, the report's author can unhide it in the semantic model.`, options: [] } };
  const missing = named.filter(c => c.f.missing);
  if (missing.length) {
    // figures that share a word with what was asked: offered as choices, never used on their own
    const words = missing.flatMap(c => norm(c.x).split(" ")).filter(w => w.length >= 4).map(singularWord);
    const near = plannerMeasures().filter(m => norm(m.name).split(" ").map(singularWord).some(w => words.includes(w))).slice(0, 3);
    return { refuse: { reason: "figure_not_in_report", answer: `This report has no ${missing.map(c => `"${c.x}"`).join(" or ")} figure${missing.length > 1 ? "s" : ""}${missing[0].f.why ? ` (${missing[0].f.why})` : ""}, so the answer can't ${missing.some(c => c.x === metric) ? "rank by it" : "show it alongside"}.${near.length ? ` Figures with similar names: ${near.map(m => label(m.name).toLowerCase()).join(", ")}.` : ""}`,
      options: near.map(m => ({ label: label(m.name), question: String(question).replace(new RegExp(missing[0].x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s*"), "i"), () => label(m.name).toLowerCase()) })) } };
  }
  const rank = metric ? named[0].f.name : primaryMeasureName();
  const usableFig = n => plannerMeasures().some(x => x.name === n) || (hiddenFiguresUsable() && cat().measures.some(x => x.name === n && x.hidden && !require("../powerbi/model-catalog").DESIGN_HELPER.test(x.name)));
  if (!rank || !(usableFig(rank) || /^SUM\(/.test(rank))) return null;
  const shown = [...new Set(named.slice(metric ? 1 : 0).map(c => c.f.name))].filter(n => n !== rank);
  const plan = { intent: "data", measures: [rank, ...shown], groupBy: [...r.groupRefs, r.entityRef], calc: { type: "rank", direction: require("./rank-words").judgedDirection(a.said, rank) || a.direction, top: a.n } };
  // one member the answer is limited to ("in the West region"): looked up in the model, never guessed
  if (a.member) {
    let mf = null;
    try { mf = await memberFilter(a.member, a.memberOp || "=", { signal, rid }); } catch { mf = null; }
    if (!mf || (mf.notFound && !mf.notFound.column)) return { refuse: { reason: "member_not_found", answer: `"${a.member}" was not found in this report's lists, so the ranking can't be limited to it.`, options: [] } };
    if (mf.notFound) return { notFound: mf.notFound };
    if (mf.ask) return { ask: mf.ask, plan, text: mf.text };
    plan.filters = [mf.filter];
  }
  return { plan, metricNamed: Boolean(metric) };
}

const HINDI_TAIL = / (?:ka|ki|ke|ko|se|me|mein)$/;
const singularWord = w => String(w).toLowerCase().replace(/ies$/, "y").replace(/([^s])s$/, "$1");

// (2.2.26, the owner's request of 26 Nov 2026) "how did Ahmed perform last month", "how is Panda Hypermarket doing",
// "Riyadh's performance", "performance of route R101": one name of the report's data and how it did. Answered with
// the report's key figures for that name: its main figure first, then the figures its glossary names, each one the
// name's list really breaks down (the model's relationships), at most three. The name is looked up in the data as
// the viewer; not found is said. Returns null when the question is not this shape or names a figure itself.
const PERFORMANCE = [
  /^(?:how\s+(?:did|does|do|is|was|has|have|are|were)\s+)(?<x>.+?)\s+(?:perform(?:ed|ing|s)?|do(?:ing)?|done|go(?:ing)?|gone|look(?:ing)?|fare[ds]?|faring)$/,
  /^(?:how(?:\s+is|\s+s|\s+was))\s+(?<x>.+?)\s+(?:s\s+)?performance$/,
  /^(?:(?:show|give|tell)(?:\s+me)?\s+)?(?:the\s+)?(?<x>.+?)\s+(?:s\s+)?performance(?:\s+(?:summary|overview|review|report))?$/,
  /^(?:(?:show|give|tell)(?:\s+me)?\s+)?(?:the\s+)?performance(?:\s+(?:summary|overview|review|report))?\s+(?:of|for)\s+(?<x>.+?)$/
];
async function performanceRule(question, { signal, rid = "-" } = {}) {
  const q = norm(String(question || "").replace(/['’]s\b/g, " s"));
  let x = null;
  for (const re of PERFORMANCE) { const m = q.match(re); if (m) { x = m.groups.x.trim(); break; } }
  if (!x || x.split(" ").length > 6) return null;
  x = x.replace(/^(?:the|our|my)\s+/, "").replace(/\s+s$/, "");
  if (!x || /^(?:we|it|things|business|the business|everything|you|they|i|us|sales|all)$/.test(x) || namedMeasure(x)) return null;
  const words = x.split(" ");
  if (words.length === 1 && listColumn(x)) return null;   // "how did routes perform": the lists, not one name
  let mf = null;
  try { mf = await memberFilter(x, "=", { signal, rid }); } catch { return null; }
  if (!mf) return null;
  if (mf.notFound) return { notFound: mf.notFound };
  // the figures: the report's main one, then the glossary's, that this name's list breaks down
  let index = null;
  try { index = require("./planning").semanticIndex(); } catch { index = null; }
  const sem = require("./semantic-index");
  const usable = new Set(plannerMeasures().map(m => m.name));
  if (hiddenFiguresUsable()) for (const m of hiddenFigures()) usable.add(m.name);
  const text = new Set(require("../powerbi/state").prof().textMeasures || []);
  const { VARIANT } = require("../answers/understood");
  const fits = (name, column) => {
    if (!index) return true;
    const facts = sem.factsOfMeasure(index, name);
    const table = String(column).replace(/\[.*$/, "").replace(/^'|'$/g, "");
    return !facts.length || sem.columnFilters(index, table, facts) !== false;
  };
  const pick = column => {
    const out = [];
    for (const n of [primaryMeasureName(), ...language.labelledMeasures()]) {
      if (!n || out.includes(n) || !usable.has(n) || text.has(n) || VARIANT.test(n) || index?.info?.get(n)?.helper || index?.info?.get(n)?.variantOf) continue;
      if (fits(n, column)) out.push(n);
      if (out.length >= 3) break;
    }
    return out;
  };
  const hits = mf.ask ? mf.ask : [mf.filter];
  // a name in two lists: the one whose figures include the report's main figure (sales area before order area)
  const choice = hits.map(h => ({ h, figs: pick(h.column) })).filter(c => c.figs.length).sort((a, b) => (b.figs[0] === primaryMeasureName()) - (a.figs[0] === primaryMeasureName()) || b.figs.length - a.figs.length);
  if (!choice.length) return null;
  if (mf.ask && choice.length > 1 && choice[0].figs[0] === choice[1].figs[0]) return { ask: mf.ask, plan: { intent: "data", measures: choice[0].figs }, text: x };
  const c = choice[0];
  return { plan: { intent: "data", measures: c.figs, filters: [{ column: c.h.column, op: "=", value: c.h.value }] }, complete: true, kind: "performance" };
}

// (2.2.26) A chart of the report asked by its title ("Ageing Analysis", "show me the collection trend chart"): that
// chart's figures by its lists (language.pageVisuals, read from the report's pages). A trend chart with no list is by
// month. The question's period is applied as usual. Returns null when the words are not one chart's whole title.
function pageVisualRule(question) {
  let list = [];
  try { list = language.pageVisuals() || []; } catch { list = []; }
  if (!list.length) return null;
  const q = norm(question).replace(/^(?:(?:please|pls|can you|could you)\s+)?(?:(?:show|give|get|open|display)(?:\s+me)?\s+)?(?:the\s+)?/, "").replace(/\s+(?:chart|visual|graph|report|page|view)$/, "").trim();
  if (!q) return null;
  const v = list.find(x => x.key === q);
  if (!v) return null;
  // (a title that reads as a question by itself, "Outstanding by Customer", is read the usual way)
  try { if (simpleRule(question)) return null; } catch { /* read as the chart */ }
  // (a column summed beside a figure of the report on one chart is shown once, as the figure)
  const named = v.measures.filter(n => !/^[A-Z]+\(/.test(n));
  const plan = { intent: "data", measures: named.length ? named : [...v.measures] };
  let groupBy = [...v.groupBy];
  if (!groupBy.length && /\btrend\b/i.test(v.title)) { const m = timeColumnRef("month"); if (m) groupBy = [m]; }
  if (groupBy.length) plan.groupBy = groupBy;
  return { plan, complete: true, kind: "pageVisual" };
}

// (2.2.26) A list named with no figure, "Ageing Analysis", "ageing report", "payment type breakdown": when the list is
// a column of a fact table whose figures are of one business area (Fact_Ageing[Ageing Bucket]: only the ageing
// figures come from that table), it is that area's first figure (the glossary's order) by the list. Never when the
// table also holds the report's main figure (an invoice table's columns would make it "sales by ...": too much of a
// guess) or figures of two areas. Returns null otherwise.
function listOnlyRule(question) {
  const rest = norm(question).split(" ").filter(w => w && !/^(analysis|analyses|report|reports|summary|breakdown|overview|split|distribution|wise|view|details?|show|me|give|get|the|a|an|by|of|please|chart|table|profile)$/.test(w)).join(" ");
  if (!rest || rest.split(" ").length > 3 || namedMeasure(rest)) return null;
  const ref = listColumn(rest);
  if (!ref) return null;
  let index = null;
  try { index = require("./planning").semanticIndex(); } catch { index = null; }
  if (!index?.info) return null;
  const table = String(ref).replace(/\[.*$/, "").replace(/^'|'$/g, "");
  const sem = require("./semantic-index");
  const usable = new Set(plannerMeasures().map(m => m.name));
  if (hiddenFiguresUsable()) for (const m of hiddenFigures()) usable.add(m.name);
  const own = [...index.info.keys()].filter(n => usable.has(n) && !index.info.get(n)?.helper && !index.info.get(n)?.variantOf && sem.factsOfMeasure(index, n).length === 1 && sem.factsOfMeasure(index, n)[0] === table);
  if (!own.length || own.includes(primaryMeasureName())) return null;
  if (new Set(own.map(n => index.info.get(n)?.domain || "-")).size !== 1) return null;
  const order = language.labelledMeasures();
  const fig = own.slice().sort((x, y) => ((order.indexOf(x) + 1 || 999) - (order.indexOf(y) + 1 || 999)))[0];
  return { plan: { intent: "data", measures: [fig], groupBy: [ref] }, complete: true, kind: "listOnly" };
}

// (2.2.52: written once, for the lookups and their one query) a name's other spellings: a possessive as written or
// without it ("domino s" = "Domino's" / "Domino" / "Dominos"), with a hyphen, joined ("d mart" = "D-Mart" / "DMart")
const nameSpellings = text => [...(/ s$/.test(text) ? [text.replace(/ s$/, "'s"), text.replace(/ s$/, ""), text.replace(/ s$/, "s")] : []), text.replace(/\s+/g, "-"), text.replace(/\s+/g, "")];
// the parts of up to 3 words that could be a name on their own, longest first
const QWORD = /^(did|does|do|is|are|was|were|has|have|had|how|what|which|who|its|it|their|his|her|our|my|hit|meet|met|reach|reached|achieve|achieved|doing|perform|performing|lost|lose|losing|gain|gained|items?|products?|sales|sell|sold|the|a|an|of|for|in|on|at|to|with|and|or|vs|versus|than|any|all|each|every|much|many)$/i;
function nameParts(text) {
  const ws = String(text).split(/\s+/).filter(Boolean), out = [];
  for (let n = Math.min(3, ws.length - 1); n >= 1; n--) for (let i = 0; i + n <= ws.length; i++) {
    const part = ws.slice(i, i + n);
    if (!part.every(w => QWORD.test(w)) && part.join(" ").length >= 3) out.push(part.join(" "));
  }
  return out;
}

async function shapeRule(question, { signal, rid = "-" } = {}) {
  const page = pageVisualRule(question) || listOnlyRule(question);
  if (page) return page;
  const perf = await performanceRule(question, { signal, rid });
  if (perf) return perf;
  const grouped = await readGroupedTop(question, { signal, rid });
  if (grouped && !grouped.plan) return grouped;   // a question back, a refusal, a member not found
  if (grouped?.ask) return grouped;
  if (grouped) return { plan: grouped.plan, complete: true, kind: "groupedTop" };
  const avg = readAverage(question);
  if (avg) return { plan: avg.plan, complete: true, kind: "average" };
  const share = readShare(question) || readMemberFigure(question);
  // ("brandc share of shelf", "brandb sos": the member is looked for in the list the figure is fixed to, the
  // brand list, and a name that isn't there is said at once; any other reading falls back to the usual shapes)
  if (share && share.groupBy) return { plan: { intent: "data", measures: [share.measure], groupBy: [share.groupBy] }, complete: true, kind: "listFigure" };
  if (share && share.member) {
    const r = await memberFigureRule(share, { signal, rid });
    if (r) return r;
  }
  const s = share && !share.member && !share.groupBy ? { plan: { intent: "data", measures: [share.measure] }, value: share.text } : readShape(question);
  if (!s) return null;
  if (s.clarify) return { clarify: s.clarify };
  if (s.refuse) return { refuse: s.refuse };
  if (s.exclude) return excludeRule(s, { signal, rid });
  if (!s.value) return { plan: s.plan, complete: true, kind: "simple", ...(s.notes && s.notes.length ? { notes: s.notes } : {}) };
  // a business name from the report's glossary ("Saudi Arabia" for company SML): that value, no lookup
  const alias = language.memberAlias(s.value);
  if (alias) return { plan: { ...s.plan, filters: [{ column: alias.column, op: "=", value: alias.value }] }, complete: true, kind: "glossaryMember" };
  // (2.2.50, question audit 22 Dec 2026) the words are a list's own name ("item group share of sales"): a breakdown, never
  // a member called "group" (live: "I couldn't find an item called "group"")
  if (listColumn(s.value) || listColumn(String(s.value).replace(/s$/, ""))) return miss(`"${s.value}" is a list's own name`);
  // "route R7" / "R7 route": the list is named, the rest is the member
  const { columns, text, named, noun, suffix } = memberLookupArgs(s.value);
  if (!columns.length) return null;
  let hits;
  // (2.2.52) a name of several words left over in the question: its spellings and parts in one query
  const sides = String(text).split(/\s*,\s*|\s+(?:and|&|or)\s+/).map(x => x.trim()).filter(Boolean);
  if (/\s/.test(text) && (s.leftover || (sides.length >= 2 && sides.length <= 10))) {
    try { await prefetchMembers([text, ...(sides.length >= 2 ? sides : []), ...(s.leftover ? [...nameSpellings(text), ...(named ? [] : nameParts(text))] : [])], columns, { signal, rid }); } catch { return null; }
  }
  try { hits = await findMember(text, columns, { signal, rid }); } catch { return null; }   // the AI plan can still try
  if (!hits.length && named) { try { hits = await widerHits(s.value, text, noun, { signal, rid }); } catch { return null; } }
  // (2.2.50, question audit) "Dammam salesmen", "Riyadh routes": a name of ANOTHER list before the list's word is where
  // they are ("salesmen in Dammam"): that list filtered, the named list broken down; only when found in exactly one list
  // (live: "achievement for Dammam salesmen" -> "I couldn't find a salesman called Dammam")
  if (!hits.length && named && suffix && /(s|men|people)$/i.test(String(noun))) {
    let other = []; try { other = await findMember(text, memberColumns().filter(c => !columns.includes(c)), { signal, rid }); } catch { other = []; }
    const cols = [...new Set(other.map(h => h.column))];
    if (cols.length === 1) {
      const where = other.find(h => h.column === cols[0]);
      return { plan: { ...s.plan, groupBy: [...new Set([...(s.plan.groupBy || []), columns[0]])], filters: [...(s.plan.filters || []), { column: where.column, op: "=", value: where.value }] },
        complete: true, kind: "membersOfPlace", notes: [`Read "${s.value}" as each ${singularWord(String(noun))} in ${where.value}.`] };
    }
  }
  // (2.2.50, question audit 22 Dec 2026) a code ("route R101", "customer code 100245", "#100245"): codes are no names
  // and are left out of the name lookup, but people use them; looked up exactly in the code columns of the list's own
  // table (the named list's, else the report's lists), never loosely (live: "how is route R101 doing" -> not found)
  if (!hits.length) {
    try { hits = await codeHits(text, named ? columns : null, { signal, rid }); } catch { return null; }
  }
  // (2.2.26) a Hindi / Urdu joining word after the name, "ahmed ka sales": the name without it
  if (!hits.length && HINDI_TAIL.test(text)) { try { hits = await findMember(text.replace(HINDI_TAIL, ""), columns, { signal, rid }); } catch { return null; } }
  // (2.2.21) a name left over in the question: also as written with a hyphen or joined ("d mart" = "D-Mart" / "DMart")
  if (!hits.length && s.leftover && /\s/.test(text)) {
    // (and a possessive as written or without it: "domino s" = "Domino's" / "Domino" / "Dominos")
    for (const t of nameSpellings(text)) {
      try { hits = await findMember(t, columns, { signal, rid }); } catch { return null; }
      if (hits.length) break;
    }
  }
  // (2.2.21) several members of one list: "Riyadh and Jeddah", "R7, R9 and R12" (a name holding "and" is tried whole
  // first); every one must be found, in the same list, or it is not read here
  const parts = sides;
  if (!hits.length && parts.length >= 2 && parts.length <= 10) {
    const each = [];
    for (const p of parts) { let h; try { h = narrowHits(await findMember(p, columns, { signal, rid }), s.plan.measures); } catch { return null; } each.push(h); }
    const col = each[0]?.[0]?.column;
    if (col && each.every(h => h.length === 1 && h[0].column === col)) {
      return { plan: { ...s.plan, filters: [{ column: col, op: "in", value: each.map(h => h[0].value) }] }, complete: true, kind: "simpleMembers" };
    }
  }
  // (2.2.59, full review 24 Dec 2026: "CENTRAL REGION and WESTERN REGION" was not found: "region" was taken for the list's word) names that
  // hold the list's own word: each looked up the way a name on its own is
  if (!hits.length && named && /\s(?:and|or|&)\s/.test(s.value)) {
    const each = [];
    for (const p of s.value.split(/\s*,\s*|\s+(?:and|&|or)\s+/).filter(Boolean).slice(0, 10)) { const r = await memberFilter(p, "=", { signal, rid, measures: s.plan.measures }); each.push(r && r.filter); }
    if (each.length >= 2 && each.every(f => f && f.column === each[0].column)) return { plan: { ...s.plan, filters: [{ column: each[0].column, op: "in", value: [...new Set(each.map(f => f.value))] }] }, complete: true, kind: "simpleMembers" };
  }
  // "route Top Routes" with no such route: say so now (no AI wait); an unnamed list may still be the AI's to read.
  // (2.2.21) a name left over in the question and in none of the lists: said, never answered without it
  // (the list's word is said as part of the name only when it was typed like one: "Marhaba Store", not "abha route")
  const nounTyped = suffix && noun && new RegExp(`\\b${String(noun).charAt(0).toUpperCase()}${String(noun).slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(String(question));
  // (3 Dec 2026, owner's rule) never dropped and never only "couldn't find": the word is looked for loosely (inside the
  // members' names, or the closest members of the list it names), else asked which list it is in (member-words.js)
  // (2.2.50, question audit 22 Dec 2026) a name INSIDE the leftover words ("did route R101 hit", "did Jeddah meet its",
  // "yoghurt items lost"): the other words ask something the rules don't read ("hit target", "lost sales"), so the AI
  // plans it; never "couldn't find" for words that hold a real name (live: "I couldn't find "did Jeddah meet its"")
  // (2.2.51, live 22 Dec 2026: "laban wahda litre sales qty", "fresh milk 2L in Dammam") a name the data writes its own way,
  // word by word inside the members ("laban 1 litre" in "LABAN 1 LTR"): in one list, read here with those members
  if (!hits.length && /\s/.test(text)) {
    const mw = require("./member-words");
    // (a figure's unit word next to the name, "laban 1 litre sales qty": not part of the name)
    const nameText = String(text).replace(/\b(qty|quantity|quantities|pcs|units|value|amount|volume)\b/gi, " ").replace(/\s+/g, " ").trim();
    if (mw.nameWords(nameText)) {
      let w = [];
      // (review) a list the question names is the only one searched ("customer riyadh depot" is never the depot)
      try { w = await mw.wordsMembers(nameText, named ? columns : memberColumns(), { signal, rid }); } catch (e) { if (signal?.aborted) throw e; w = []; }
      if (w.length > 1) { const kept = narrowHits(w.map(x => ({ column: x.column, value: x.values[0] })), s.plan.measures).map(h => h.column); w = w.filter(x => kept.includes(x.column)); }
      if (w.length === 1 && w[0].n <= 100) {
        const x = w[0];
        let noun = ""; try { noun = language.columnNoun(resolveColumnSafe(x.column)) || ""; } catch { noun = ""; }
        const shown = x.values.length > 3 ? `${x.values.slice(0, 3).join(", ")} and ${x.values.length - 3} more` : x.values.join(", ");
        // (review) said in the answer, like every name read loosely
        return { plan: { ...s.plan, filters: [...(s.plan.filters || []), { column: x.column, op: x.values.length > 1 ? "in" : "=", value: x.values.length > 1 ? x.values : x.values[0] }] }, complete: true, kind: "simpleMembers",
          notes: [`Read "${nameText}" as ${noun ? `${noun} ` : ""}${shown}.`] };
      }
    }
  }
  if (!hits.length && s.leftover && /\s/.test(text)) {
    const inParts = nameParts(text), everywhere = memberColumns();
    let inside = null;
    if (named) { try { await prefetchMembers(inParts, everywhere, { signal, rid }); } catch { return null; } }
    for (const part of inParts) {
      let h = []; try { h = await findMember(part, everywhere, { signal, rid }); if (!h.length && !/\s/.test(part)) h = await codeHits(part, null, { signal, rid }); } catch { h = []; }
      if (h.length) { inside = { text: part, hits: h }; break; }
    }
    if (inside) { miss(`"${inside.text}" is a name inside other words ("${text}"): planned by the AI`); return null; }
  }
  if (!hits.length && (named || s.leftover)) {
    let r = null;
    try { r = await require("./member-words").lookupWord(text, { signal, rid, measures: s.plan.measures, column: named ? columns[0] : null }); }
    catch (e) { if (signal?.aborted) throw e; r = null; }
    if (r?.filter) return { plan: { ...s.plan, filters: [r.filter] }, complete: true, kind: "memberWord", notes: [`Read "${text}" as ${r.label}.`] };
    if (r?.ask?.length) return { askMembers: { text, options: r.ask }, plan: s.plan };
    if (r?.near?.values?.length) return { askMembers: { text, near: r.near.column, options: r.near.values.map(v => ({ column: r.near.column, filter: { column: r.near.column, op: "=", value: v }, label: v })) }, plan: s.plan };
    // (found nowhere: said as before, with the lists it could be in as buttons)
    if (!named && r?.lists?.length) return { notFound: { column: null, text, lists: columns.length }, listChoices: r.lists };
  }
  if (!hits.length) return named ? { notFound: { column: columns[0], text: nounTyped ? s.value : text } } : s.leftover ? { notFound: { column: null, text, lists: columns.length } } : null;
  hits = narrowHits(hits, s.plan.measures);
  const plan = { ...s.plan, filters: [{ column: hits[0].column, op: "=", value: hits[0].value }] };
  if (hits.length === 1) return { plan, complete: true, kind: share ? "shareMember" : "simpleMember" };
  return { ask: hits.map(h => ({ column: h.column, value: h.value })), plan: s.plan, text };
}

// A name found in several lists, kept to the lists that break down the figures asked (1.26): "sales of Riyadh"
// with Riyadh in Area (sales side) and in Or_Area (orders side) is the sales area, not a question back with
// two identical-looking choices ("Riyadh (area) | Riyadh (area)"). Lists of the same name and value after that
// are one choice. When the model's structure is unknown, every hit stays (as before).
function narrowHits(hits, measures) {
  if (!Array.isArray(hits) || hits.length < 2) return hits;
  let index = null;
  try { index = require("./planning").semanticIndex(); } catch { index = null; }
  const sem = require("./semantic-index");
  let out = hits;
  if (index && measures && measures.length) {
    const facts = [...new Set(measures.flatMap(m => sem.factsOfMeasure(index, m)))];
    const table = ref => String(ref).replace(/\[.*$/, "").replace(/^'|'$/g, "");
    const keep = facts.length ? hits.filter(h => sem.columnFilters(index, table(h.column), facts) !== false) : hits;
    if (keep.length) out = keep;
  }
  // the same value under the same noun twice (two copies of one list): the first
  const seen = new Set();
  return out.filter(h => { let noun = h.column; try { noun = language.columnNoun(resolveColumnSafe(h.column)); } catch { /* keep the ref */ }
    const k = `${String(noun).toLowerCase()}|${String(h.value).toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
function resolveColumnSafe(ref) { try { return require("./generic-query-planner").resolveColumn(ref, cat()); } catch { return null; } }

// "... excluding WS": the member is looked up in the report's lists. Found in one list (or in one of the lists
// the question breaks down by): that member is left out. Not found in a list the question names: said so.
// In several lists (none of them the one asked for): asked which, as for a named member. Not found: the AI reads
// the question, with the fields code read.
async function excludeRule(s, { signal, rid }) {
  const alias = language.memberAlias(s.exclude);
  if (alias) return { plan: { ...s.plan, filters: [{ column: alias.column, op: "<>", value: alias.value }] }, complete: true, kind: "glossaryExclude" };
  const { columns, text, named, noun } = memberLookupArgs(s.exclude);
  if (!columns.length) return miss("no list to look the excluded name up in");
  let hits;
  try { hits = await findMember(text, columns, { signal, rid }); } catch { return miss("the excluded name could not be looked up"); }
  if (!hits.length && named) { try { hits = await widerHits(s.exclude, text, noun, { signal, rid }); } catch { return miss("the excluded name could not be looked up"); } }
  // (2.2.59, full review 24 Dec 2026: "excluding Riyadh and Jeddah" was looked up as one name) several names left out: each on its own
  if (!hits.length && /\s(?:and|or)\s/.test(s.exclude)) {
    const out = [];
    for (const part of s.exclude.split(/\s+(?:and|or)\s+/).slice(0, 8)) {
      const r = await memberFilter(part, "<>", { signal, rid, measures: s.plan.measures });
      if (r?.notFound?.column) return { notFound: r.notFound };
      if (!r?.filter) return miss(`"${part}" of the names left out is not one name of one list`);
      out.push(r.filter);
    }
    return { plan: { ...s.plan, filters: out }, complete: true, kind: "simpleExclude" };
  }
  if (!hits.length) return named ? { notFound: { column: columns[0], text } } : miss(`"${text}" was not found in any list`);
  hits = narrowHits(hits, s.plan.measures);
  const same = (a, b) => String(a).replace(/'/g, "").toLowerCase() === String(b).replace(/'/g, "").toLowerCase();
  const inBreakdown = hits.filter(h => (s.plan.groupBy || []).some(g => same(g, h.column)));
  const hit = hits.length === 1 ? hits[0] : inBreakdown.length === 1 ? inBreakdown[0] : null;
  // in several lists ("WS" is an area and a channel in the second report, with very different totals): ask which
  if (!hit) return { ask: hits, plan: s.plan, text };
  return { plan: { ...s.plan, filters: [{ column: hit.column, op: "<>", value: hit.value }] }, complete: true, kind: "simpleExclude" };
}

// One member named on its own ("Riyadh", "route R7"), for a follow-up that narrows the last answer ("only
// Riyadh", "excluding WS"): { filter } | { ask: [hits] } | { notFound } | null (no list to look it up in).
async function memberFilter(value, op = "=", { signal, rid = "-", measures = null } = {}) {
  const alias = language.memberAlias(value);
  if (alias) return { filter: { column: alias.column, op, value: alias.value } };
  const { columns, text, named, noun } = memberLookupArgs(norm(value));
  if (!columns.length) return null;
  let hits;
  try { hits = await findMember(text, columns, { signal, rid }); } catch { return null; }
  if (!hits.length && named) { try { hits = await widerHits(norm(value), text, noun, { signal, rid }); } catch { return null; } }
  if (!hits.length) return named ? { notFound: { column: columns[0], text } } : { notFound: { column: null, text } };
  hits = narrowHits(hits, measures);
  if (hits.length > 1) return { ask: hits, text };
  return { filter: { column: hits[0].column, op, value: hits[0].value } };
}

// Common misspellings of the words that decide a question's shape ("leaset" -> least). Only whole words,
// only this short list: business names (routes, items) are never touched.
const SHAPE_TYPOS = [
  [/\b(leaset|leest|leats|lesat|leastt)\b/gi, "least"],
  [/\b(lowset|lowst|lowets|loweest|loest)\b/gi, "lowest"],
  [/\b(higest|hightest|highst|higheset|hihgest|heighest)\b/gi, "highest"],
  [/\b(bottem|botom|buttom)\b/gi, "bottom"],
  [/\b(wrost|worest)\b/gi, "worst"],
  [/\b(avarage|averge|avrage|averag)\b/gi, "average"],
  [/\b(cumulitive|cumalative|cummulative|cumulatve)\b/gi, "cumulative"],
  [/\b(runing)\b/gi, "running"],
  [/\b(contibution|contrubution|contribtion)\b/gi, "contribution"],
  [/\b(percentge|percantage|precentage|percetage)\b/gi, "percentage"],
  [/\b(rnak|rankk|rnk)\b/gi, "rank"],
  [/\b(comapre|compre|campare)\b/gi, "compare"],
  [/\b(totl|totla|toatl|totall)\b/gi, "total"],
  [/\b(custmers|cusotmers|customres|costumers|custumers)\b/gi, "customers"],
  [/\b(custmer|cusotmer|costumer|custumer)\b/gi, "customer"],
];
function fixShapeTypos(q) {
  let out = q;
  for (const [re, word] of SHAPE_TYPOS) out = out.replace(re, word);
  return out;
}

// (the figure some words name in full, for follow-ups that swap it: "what about wastage")
const measureIn = text => namedMeasure(norm(text));
// (the percentage figure a question names by its root word, "wastage %" -> Wastage % on Sales; null when none or several)
// (a visible percentage figure, or several to choose from, for the % the question names)
const percentAsked = question => { const r = require("./percent-resolver").resolvePercent(question); return Boolean(r && (r.measure || r.clarify)); };
const percentFigureFor = question => require("./percent-resolver").resolvePercent(question)?.measure || null;

// The phrases that name a figure (its name, its label, the glossary's and the report pages' words for it), each
// with whether it was given on purpose (glossary / pages): the semantic layer reads figures with the same words
// the rules do (semantic-layer.js).
function figurePhrases(name) {
  const g = glossaryPhrases();
  const m = (cat().measures || []).find(x => x.name === name);
  if (!m) return [];
  const said = new Set((g.get(m.name.toLowerCase()) || []).flatMap(numberForms));
  return [...new Set([norm(m.name), norm(language.measureLabel(m.name)), ...said].flatMap(numberForms))].filter(p => p.length >= 3).map(p => ({ phrase: p, said: said.has(p) }));
}
// (2.2.22) The last check before an answer runs: a name in the question that the plan doesn't use (live: "Domino's
// sales value" was answered with every customer's total). Words that look like a name (looksLikeName) and that the
// report has no meaning for, not in the plan, joined into phrases ("domino s", "al othaim"); each is looked up in the
// report's lists as the viewer (also as "Domino's" / "Domino" / "Dominos" / hyphenated / joined). Returns null (nothing
// left out), { filters: [...] } (each found in exactly one list: added) or { notFound: "<as typed>" } (said, never
// the total for everyone).
// (3 Dec 2026) words that join, weigh or point and never name a member ("high sales but low returns", "buy a lot")
const GRAMMAR = new Set(("but yet while whereas though although with without plus too also very really quite lot lots little few much many more " +
  "most less least heavily highly mostly than then and nor not any some each every both either neither one ones own such same other another " +
  "who whom whose where when why how which that this these those there their them they its his her into onto upon from off out " +
  "good bad well better worse big small large huge tiny right wrong " +
  // (16 Dec 2026, real-AI test: "the fewest units", "the strongest sales", "still overdue" were looked up as names) the
  // ranking words (rank-words.js) and words that only say when or how much
  `${require("./rank-words").RANK_HIGH.join(" ")} ${require("./rank-words").RANK_LOW.join(" ")} ` +
  "still already currently ever yet actually just overall altogether roughly approximately nearly almost exactly " +
  // (verbs and money words: "explain sales", "we got", "in local currency without vat")
  "explain explained describe got gotten get reach reached reaching hit made make did done earned generated recorded booked posted achieved " +
  "local foreign currency vat tax taxes gst inclusive exclusive incl excl").split(" "));
const STOP_WORDS_SET = () => { try { return require("./words").STOP_WORDS; } catch { return new Set(); } };
async function namesLeftOut(question, plan, { signal, rid } = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.measures) || !plan.measures.length) return null;
  const q = norm(question);
  let unknown;
  try { unknown = new Set(require("./semantic-layer").reportUnknownWords(q)); } catch { return null; }
  // (2.2.26: by whole words. It was "is the word anywhere in the plan's text", so "Al" of "Al Othaim" counted as used
  // because "Calendar" holds those letters, and only "Othaim" was looked up, and not found)
  const used = new Set(JSON.stringify([(plan.filters || []).map(f => f && f.value), plan.measures, plan.groupBy || []]).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  // (2.2.51) a size the plan's names write their own way ("2l" in "FRESH MILK FULL FAT 2 LTR") is used
  const values = (plan.filters || []).flatMap(f => [].concat(f && f.value)).filter(v => v !== null && v !== undefined);
  const { sizeIn } = require("./member-words");
  for (const w of q.split(" ")) if (/^\d+(?:\.\d+)?[a-z]+$/.test(w) && values.some(v => sizeIn(w, v))) used.add(w);
  const cand = w => w && w.length >= 2 && unknown.has(w) && !FILLER.has(w) && !TIME_UNIT[w] && !/^\d+$/.test(w) && looksLikeName(w, question) && !used.has(w);
  // (2.2.26) a word of the name that the report also knows as an ordinary word ("Tamimi Markets", "Al Noor Store"),
  // typed like a name next to one: part of the name, tried with it first (live test 26 Nov 2026: "Tamimi" alone was
  // looked up and not found)
  const also = w => w && w.length >= 2 && !cand(w) && !FILLER.has(w) && !TIME_UNIT[w] && !/^\d+$/.test(w) && !/^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/.test(w)
    && looksLikeName(w, question, { typed: true }) && !used.has(w);
  const phrases = [], fuller = new Map();
  let cur = [];
  const close = () => {
    const core = cur.filter(x => x.core).map(x => x.w).join(" ");
    if (core) { phrases.push(core); const full = cur.map(x => x.w).join(" "); if (full !== core) fuller.set(core, full); }
    cur = [];
  };
  for (const w of q.split(" ")) {
    if (cand(w) || (w === "s" && cur.length)) cur.push({ w, core: true });
    else if (also(w)) cur.push({ w, core: false });
    else close();
  }
  close();
  // (3 Dec 2026, owner's rule: never drop a filter word; live "catering sales value" answered everyone's sales) a plain
  // word the plan leaves out and the report has no meaning for (no figure, list, period, asking or business-phrase word)
  // is a member to look for loosely (member-words.js): found in one list it is added; in several, or in none, asked
  // (2.2.53, audit: "recent milk sales in Jeddah" and "recent yoghurt sales to key accounts" filtered one name and dropped
  // the other) every such word, also beside a name typed like one; at most three
  const plainNames = async taken => {
    let neutral = new Set();
    try { neutral = require("../answers/unused-words").NEUTRAL; } catch { neutral = new Set(); }
    const { isAskingWord } = require("./semantic-layer");
    const phraseWords = new Set(require("./verbs").phrasesIn(q).flatMap(p => p.form.split(" ")));
    const ws = q.split(" ");
    // (where a member is said: right before the figure asked, "catering sales value", or after "for / in / at / from / of",
    // "sales for catering"; never right before a list, "new customers" is a kind of customer)
    const beforeFigure = i => {
      for (let n = 1; n <= 4 && i + 1 + n <= ws.length; n++) {
        const rest = ws.slice(i + 1, i + 1 + n).join(" "), m = namedMeasure(rest);
        if (m && plan.measures.includes(m.name) && ` ${rest} `.startsWith(` ${m.phrase} `)) return true;
      }
      return false;
    };
    const listWord = w => Boolean(w) && Boolean(language.nounColumn(w) || language.nounColumn(w.replace(/men$/, "man")) || language.nounColumn(w.replace(/(?:es|s)$/, "")));
    const lone = !taken.size;
    const isPlain = (w, i) => w && w.length >= 3 && !taken.has(w) && unknown.has(w) && !used.has(w) && !FILLER.has(w) && !TIME_UNIT[w] && !/\d/.test(w)
      && !neutral.has(w) && !isAskingWord(w) && !phraseWords.has(w) && !GRAMMAR.has(w) && !STOP_WORDS_SET().has(w) && !TIME_NAME.test(w) && !listWord(w)
      && !/^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/.test(w)
      && !listWord(ws[i + 1]) && (beforeFigure(i) || ["for", "to", "in", "at", "from", "of"].includes(ws[i - 1]));
    const out = { filters: [], read: [] };
    for (let n = 0; n < 3; n++) {
      const at = ws.findIndex(isPlain);
      const plain = at >= 0 ? ws[at] : null;
      if (!plain) break;
      taken.add(plain);
      const r = await require("./member-words").lookupWord(plain, { signal, rid, measures: plan.measures });
      if (r?.filter) {
        out.filters.push(r.filter); out.read.push({ text: plain, label: r.label });
        // (the rest of that member's own name in the question, "key accounts", is read with it)
        for (const v of [].concat(r.filter.value)) for (const w of norm(String(v)).split(" ")) taken.add(w);
        continue;
      }
      if (r?.ask?.length) return { memberWord: { text: plain, options: r.ask } };
      // (review: "sales by route to understand demand") "to" and a dictionary word is a purpose, not a name
      if (r && ws[at - 1] === "to" && require("./vocabulary").englishWords().has(plain)) continue;
      if (r?.lists?.length) return { memberWord: { text: plain, lists: r.lists } };
      if (r) return { notFound: plain };
      if (lone && !out.filters.length) return null;
    }
    return out.filters.length ? out : null;
  };
  if (!phrases.length) return plainNames(new Set());
  const columns = memberColumns();
  const filters = [];
  const variantsOf = text => [...(fuller.has(text) ? [fuller.get(text)] : []), text, ...(/\s/.test(text) ? nameSpellings(text) : [])];
  await prefetchMembers(phrases.slice(0, 3).flatMap(variantsOf), columns, { signal, rid });
  for (const text of phrases.slice(0, 3)) {
    const variants = variantsOf(text);
    let hits = [];
    for (const t of [...new Set(variants)]) { hits = narrowHits(await findMember(t, columns, { signal, rid }), plan.measures); if (hits.length) break; }
    const typed = (String(question).match(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s\\-_.'’]*"), "i")) || [text])[0];
    if (hits.length !== 1) return { notFound: typed, several: hits.length > 1 ? hits.map(h => h.column) : null };
    // (2.2.24, review) "sales not from Riyadh": everything but that name, never the name itself
    let negated = false;
    try { negated = require("./planning").negatedInQuestion(question, typed) === true; } catch { negated = false; }
    filters.push({ column: hits[0].column, op: negated ? "<>" : "=", value: hits[0].value });
  }
  const more = await plainNames(new Set(phrases.flatMap(p => `${p} ${fuller.get(p) || ""}`.split(" ")).filter(Boolean)));
  if (more && !more.filters) return more;
  // (two names in one list are both wanted, "milk and Jeddah" are two lists: a list already filtered isn't filtered twice)
  const extra = more ? more.filters.filter(f => !filters.some(x => x.column === f.column)) : [];
  return { filters: [...filters, ...extra], ...(extra.length ? { read: more.read.filter((_, i) => extra.includes(more.filters[i])) } : {}) };
}

// (2.2.24, review 26 Nov 2026) A count answered when a value was asked: "delivery amount" was read as Deliveries (the
// number of deliveries), because "amount" / "value" are skipped as filler when reading the figure. When such a word
// is in the question outside the figure's own name and the figure read is a count, that is not what was asked.
// Returns null, or { word, figure, others: [value figures that share its words] } for the caller to ask back.
function kindMismatch(question, measureName) {
  const q = norm(question);
  let read = null;
  try { read = namedMeasure(q); } catch { read = null; }
  if (!read || read.name !== measureName) return null;
  let rest = ` ${q} `.replace(` ${read.phrase} `, " ");
  // (2.2.26) "order value and number of deliveries": "value" is part of another figure the question names, not a
  // word about the count (live test 26 Nov 2026: refused as "Deliveries is a count, not a value")
  for (let i = 0; i < 3; i++) {
    let other = null;
    try { other = namedMeasure(rest.trim()); } catch { other = null; }
    if (!other || !other.phrase || other.name === measureName || !rest.includes(` ${other.phrase} `)) break;
    rest = rest.replace(` ${other.phrase} `, " ");
  }
  const word = (rest.match(/ (value|values|amount|amounts|worth|revenue) /) || [])[1];
  if (!word) return null;
  let index = null;
  try { index = require("./planning").semanticIndex(); } catch { index = null; }
  const info = index?.info?.get(measureName);
  if (!info || info.unit !== "count") return null;
  const { wordsOf } = require("./retrieval");
  const root = new Set(wordsOf(read.phrase));
  const usable = [...plannerMeasures(), ...(hiddenFiguresUsable() ? hiddenFigures() : [])];
  const others = usable.filter(m => m.name !== measureName && index.info.get(m.name)?.unit === "value" && !index.info.get(m.name)?.helper && !index.info.get(m.name)?.variantOf
    && wordsOf(`${m.name.replace(/([a-z])([A-Z])/g, "$1 $2")} ${language.measureLabel(m.name)}`, { report: true }).some(w => root.has(w))).map(m => m.name).slice(0, 3);
  return { word, figure: measureName, others };
}

// (2.2.24, review 26 Nov 2026) Words typed in another script, or with accents ("sales of الرياض", "café sales"): the
// rules read English letters only, so such a name vanished from the question and everyone's total was answered. Each
// run of such words is looked up as typed (and with its accents taken off) in the report's lists, as the viewer,
// BEFORE anything is planned. Returns null (none), { notFound: "<as typed>" }, or { names: [{ text, hits }], cleaned }
// where cleaned is the question without those words (and the "of / for / in" that led to them); the list is chosen
// once the figure is known (nameFilters). A lookup that fails is an error for the caller: never read as "no name".
function foreignPhrases(question) {
  const out = [];
  let cur = [];
  // (typographic quotes and dashes are punctuation, not another script)
  const text = String(question || "").replace(/[\u2018\u2019\u00b4`]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-");
  for (const tok of text.split(/\s+/)) {
    const core = tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (core && /(?=[^\u0000-\u007f])\p{L}/u.test(core)) cur.push(core);
    else { if (cur.length) out.push(cur.join(" ")); cur = []; }
  }
  if (cur.length) out.push(cur.join(" "));
  return out;
}
async function foreignNames(question, { signal, rid } = {}) {
  const phrases = foreignPhrases(question);
  if (!phrases.length) return null;
  const columns = memberColumns();
  const names = [];
  let cleaned = String(question).replace(/[\u2018\u2019\u00b4`]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-");
  for (const text of phrases.slice(0, 3)) {
    const plain = text.normalize("NFD").replace(/\p{M}+/gu, "");
    let hits = [];
    for (const t of [...new Set([text, plain])]) { hits = await findMember(t, columns, { signal, rid }); if (hits.length) break; }
    if (!hits.length) return { notFound: text };
    names.push({ text, hits });
    const esc = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
    cleaned = cleaned.replace(new RegExp(`(?:\\b(?:of|for|in|at|from|to|called|named)\\s+)?${esc}`, "u"), " ").replace(/\s{2,}/g, " ").trim();
  }
  if (phrases.length > 3) return { notFound: phrases[3] };
  return { names, cleaned };
}
// The filters for those names once the plan's figures are known: the list that breaks the figures down when a name is
// in two (Area and the order tables' own area). Returns { filters } or { several: "<name>" }.
function nameFilters(names, measures) {
  const filters = [];
  for (const n of names || []) {
    const hits = narrowHits(n.hits, measures);
    if (hits.length !== 1) return { several: n.text };
    filters.push({ column: hits[0].column, op: "=", value: hits[0].value });
  }
  return { filters };
}

// (2.2.51) A name of the question that is no member exactly, looked for loosely (member-words.js): as a code, inside the
// members' names, then word by word. In one list: that list's filter ("= the member", "contains", "in the members");
// in several: those lists (asked which). The plan's own list is preferred; a list the plan breaks down by is left out
// when others hold the name too ("routes in Riyadh": Riyadh is where the routes are, not a route). part: a "contains"
// filter, kept as it is when its text is inside the plan's own list. -> null | { filter, label } | { several } | { keep }
async function looseMember(text, cols, ref, plan, { signal, rid, part = false } = {}) {
  const mw = require("./member-words");
  const same = (a, b) => String(a).replace(/'/g, "").toLowerCase() === String(b).replace(/'/g, "").toLowerCase();
  const tableOf = c => String(c).replace(/^'?([^'\[]+)'?\[.*$/, "$1").toLowerCase();
  const byTables = new Set((plan.groupBy || []).map(g => tableOf(typeof g === "string" ? g : `${g?.table}[x]`)));
  const pick = found => {
    if (!found.length) return [];
    if (ref) { const own = found.filter(x => same(x.column, ref)); if (own.length) return own; }
    const notBy = found.filter(x => !byTables.has(tableOf(x.column)));
    let keep = notBy.length ? notBy : found;
    if (keep.length > 1) { const kept = narrowHits(keep.map(x => ({ column: x.column, value: x.value || (x.values || [])[0] })), plan.measures).map(h => h.column); if (kept.length) keep = keep.filter(x => kept.includes(x.column)); }
    return keep;
  };
  // a code ("R101", "100245") in the code columns
  if (!part && /\d/.test(text) && !/\s/.test(text)) {
    let hits = [];
    try { hits = await codeHits(text, null, { signal, rid }); } catch (e) { if (signal?.aborted) throw e; hits = []; }
    hits = narrowHits(hits, plan.measures);
    if (hits.length === 1) return { filter: { column: hits[0].column, op: "=", value: hits[0].value }, label: `${hits[0].column} = ${hits[0].value}` };
    if (hits.length > 1) return { several: hits };
  }
  // (2.2.52) the name as written and word by word are asked together (the second is used only when the first finds nothing)
  const soft = p => p.catch(e => { if (signal?.aborted) throw e; return []; });
  const wordsRead = soft(mw.wordsMembers(text, cols, { signal, rid }));
  wordsRead.catch(() => {});
  if (String(text).replace(/[^a-z0-9]/gi, "").length >= 3) {
    const inside = await soft(mw.containsMembers(text, cols, { signal, rid }));
    if (part && ref && inside.some(x => same(x.column, ref))) return { keep: true };
    const one = pick(inside);
    if (one.length === 1) {
      const x = one[0];
      return x.n === 1 ? { filter: { column: x.column, op: "=", value: x.value }, label: `${x.column} = ${x.value}` }
        : { filter: { column: x.column, op: "contains", value: text }, label: `${x.column} contains ${text} (${x.n})` };
    }
    if (one.length > 1) return { several: one.slice(0, 4).map(x => ({ column: x.column, value: x.n === 1 ? x.value : text, contains: x.n > 1 })) };
  }
  const w = pick(await wordsRead);
  if (w.length === 1) {
    const x = w[0];
    if (x.n > 100) return null;
    return { filter: { column: x.column, op: x.values.length > 1 ? "in" : "=", value: x.values.length > 1 ? x.values : x.values[0] }, label: `${x.column} ${x.values.length > 1 ? "in" : "="} ${x.values.slice(0, 3).join(", ")}${x.values.length > 3 ? " ..." : ""}` };
  }
  if (w.length > 1) return { several: w.slice(0, 4).map(x => ({ column: x.column, value: x.values[0] })) };
  return null;
}

// (2.2.26) The names an AI plan filters by, checked in the report's data before anything runs. The AI never sees the
// report's data, so it can only guess which list a name is in, and it guessed among the lists it was shown (live test
// 26 Nov 2026: "Milk 1L" as a category, "Laban 2L" as an area, "Riyadh" as part of a customer's name: each came back
// with no data, as if there were none). Each name of the question that a filter uses is looked up as the viewer: in
// the plan's own list -> kept, written as the data writes it; only in another list -> the filter moves there (the
// list that breaks the plan's figures down, when it is in two); in several -> asked which; a name in none -> said.
// A part of a name the question asks for in those words ("containing mart") is left as it is.
// Returns null | { changes: [text] } | { several: name, hits } | { notFound: name }; plan.filters is updated.
async function verifyFilterMembers(plan, question, { signal, rid } = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.filters) || !plan.filters.length) return null;
  const qn = ` ${norm(question)} `;
  const dt = cat().dateTable?.table;
  const all = memberColumns();
  const saysPart = /\b(contain\w*|start\w*|begin\w*|ending with|ends with|includ\w*|like)\b/i.test(String(question));
  const same = (a, b) => String(a).replace(/'/g, "").toLowerCase() === String(b).replace(/'/g, "").toLowerCase();
  const out = [], changes = [];
  for (const f of plan.filters) {
    const op = String(f?.op || f?.operator || "=").toLowerCase().trim();
    const values = Array.isArray(f?.value) ? f.value : [f?.value];
    const col = f && typeof f === "object" ? resolveColumnSafe(String(f.column || f.field || "")) : null;
    // (names, and codes typed as numbers, on a list of text: "customer = 10000" is checked like "customer = Riyadh")
    const plainValues = values.length > 0 && values.every(v => (typeof v === "string" || typeof v === "number") && /[a-z0-9]/i.test(String(v)));
    const textual = plainValues && /text|string/i.test(col?.dataType || "");
    const isList = /^(=|==|in|<>|!=|not in)$/.test(op), isPart = /contain|start|begin|like/.test(op);
    // (2.2.51, live 22 Dec 2026: "routes in Riyadh" came as Dim_Route[Region] = Riyadh, a list the report doesn't have, and
    // the repair lost the salesmen asked for) a name of the question on a list that doesn't exist is looked up in every list
    const unknownList = !col && plainValues && isList && String(f?.column || f?.field || "").trim() && values.every(v => qn.includes(` ${norm(v)} `));
    if (!unknownList && (!col || (dt && col.table === dt) || !textual || !(isList || isPart) || (isPart && saysPart))) { out.push(f); continue; }
    const ref = col ? `${col.table}[${col.name}]` : null;
    const negative = /^(<>|!=|not in)$/.test(op) || /\bnot\b|doesn|does not/.test(op);
    const placed = new Map();   // list -> the names found in it
    const noSuch = [];
    let asItIs = false;
    for (const v of values) {
      const nv = norm(v);
      if (!nv) { asItIs = true; break; }
      // (typed: the question's own words. A value the AI wrote in other words is looked up too: one that is a name in
      // no list, "<Not in Jeddah>", "Sales > 3000 and Wastage > 100", can only empty the answer and is not kept;
      // whether a real name the question never said stays is the grounding's check)
      const typed = qn.includes(` ${nv} `);
      const cols = ref ? [ref, ...all.filter(c => !same(c, ref))] : all;
      // (2.2.68: one list that Power BI can't read, or 80 lists that take too long, and no name could ever be checked) then in the filter's own list
      let hits = await findMember(String(v).trim(), cols, { signal, rid, check: true }).catch(async e => {
        if (signal?.aborted || !ref || cols.length < 2) throw e;
        const own = await findMember(String(v).trim(), [ref], { signal, rid, check: true });
        if (!own.length) throw e;
        return own;
      });
      const own = ref ? hits.find(h => same(h.column, ref)) : null;
      let hit = own || null;
      if (!hit) {
        hits = narrowHits(hits, plan.measures);
        if (hits.length > 1) return { several: v, hits };
        hit = hits[0] || null;
      }
      // (2.2.51) a name the data writes inside a longer one ("Riyadh" in "RIYADH NORTH"), word by word ("fresh milk 2L" in
      // "FRESH MILK FULL FAT 2 LTR") or as a code ("R101"): looked for loosely before it is said to be missing
      if (!hit && typed && !negative) {
        const loose = await looseMember(String(v).trim(), cols, ref, plan, { signal, rid, part: isPart });
        if (loose && loose.several) return { several: v, hits: loose.several };
        if (loose && loose.keep) { asItIs = true; break; }
        if (loose && loose.filter) { out.push(loose.filter); changes.push(`${ref || String(f?.column || f?.field || "")} ${op} ${v} -> ${loose.label}`); continue; }
      }
      if (!hit) {
        // a part of a name ("panda" for Panda Hypermarket): as the AI read it
        if (isPart) { asItIs = true; break; }
        // (a word of letters that looks like a name; "top 10 routes" has none, its "10" is a number)
        if (typed && nv.split(" ").some(w => /[a-z]/i.test(w) && looksLikeName(w, question))) return { notFound: v };
        // an everyday word or a number that is no name in any list ("customer = overdue", "customer = 10000": the AI
        // put the question's other words in a filter): an "=" on it can only empty the answer, so it is not kept
        noSuch.push(v);
        continue;
      }
      placed.set(hit.column, [...(placed.get(hit.column) || []), hit.value]);
    }
    if (asItIs) { out.push(f); continue; }
    if (noSuch.length) changes.push(`${ref || String(f?.column || f?.field || "")} ${op} ${noSuch.join(", ")} dropped (no such name in the report's lists)`);
    for (const [column, vs] of placed) {
      out.push({ column, op: negative ? (vs.length > 1 ? "not in" : "<>") : (vs.length > 1 ? "in" : "="), value: vs.length > 1 ? vs : vs[0] });
      if (!ref || !same(column, ref) || isPart) changes.push(`${ref || String(f?.column || f?.field || "")} ${op} ${vs.join(", ")} -> ${column}`);
    }
  }
  // (the same filter written twice by the AI is one)
  const seen = new Set();
  plan.filters = out.filter(f => { const k = JSON.stringify([String(f?.column || f?.field || "").replace(/'/g, "").toLowerCase(), String(f?.op || f?.operator || "=").toLowerCase(), f?.value]); if (seen.has(k)) return false; seen.add(k); return true; });
  return changes.length ? { changes } : null;
}

// a viewer has signed out (null: everyone): the names looked up as them go too
function forgetScope(scope) { for (const k of [...VALUE_CACHE.keys()]) if (scope === null || k.startsWith(scope)) VALUE_CACHE.delete(k); }
module.exports = { forgetScope, whereIsAPlace, findMember, memberColumns, narrowHits, resolveColumnSafe, verifyFilterMembers, singleInEachGroup, figurePhrases, kindMismatch, foreignNames, nameFilters, hiddenFigures, hiddenFiguresUsable, wordsIn, norm, namedMeasure, alignRankingPlan, fixShapeTypos, isWholeRanking, looksLikeName, measureIn, memberFilter, namesLeftOut, percentAsked, percentFigureFor, questionHints, shapeMiss, simpleRule, shapeRule, monthNameRef, timeColumnRef };
