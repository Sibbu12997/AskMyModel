"use strict";
// Small shared word lists and readers used by several modules (time words, month names, calculation words).
const { figureColumns, figureRef, plannerMeasures } = require("../powerbi/state");

// Loose word match for business wording: "salesmen" ~ "salesman", "items" ~ "item", "shops" ~ "shop".
// Two words mean the same thing: plural and other endings ("route" / "routes", "delivery" / "deliveries"),
// but not a compound ("sales" is not "salesman", "sale" is not "salesperson").
const COMPOUND_END = /^(man|men|person|persons|people|woman|women|wise|house|point)$/;
function wordMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const restA = a.slice(i), restB = b.slice(i);
  if (COMPOUND_END.test(restA) || COMPOUND_END.test(restB) || /^(s|es)?(man|men|person|people)$/.test(restA) || /^(s|es)?(man|men|person|people)$/.test(restB)) return false;
  if (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  return i >= 5;
}
const TIME_WORDS = /\b(month\w*|year\w*|annual\w*|week\w*|dai\w*|day\w*|date\w*|quarter\w*|trend\w*|period\w*|over time|mom|yoy|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|20\d\d|q[1-4])\b/i;
const STOP_WORDS = new Set(["the", "and", "for", "with", "what", "which", "who", "how", "show", "give", "tell", "list", "our", "are", "was", "were", "you", "can", "does", "did", "all", "any", "per", "each", "from", "into", "about", "please", "this", "that", "have", "has", "its", "their", "there", "between", "across", "most", "more", "less", "than", "vs", "versus"]);
const { RANK_HIGH, RANK_LOW } = require("./rank-words");

// ---------------------------------------------------------------- period picker (sent by the visual)
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const isoOk = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const prettyDate = v => { const [y, m, d] = v.split("-"); return `${d}-${MONTHS[Number(m) - 1]}-${y}`; };

// The longest visible measure whose whole name appears in the question ("total coverage this year" -> Coverage).
function longerTermFigure(q, shorter) {
  let language, measureRefsIn;
  try { ({ language } = require("../powerbi/state")); ({ measureRefsIn } = require("./glossary-check")); } catch { return null; }
  const names = plannerMeasures().map(m => m.name);
  let hit = null;
  for (const t of language.terms()) {
    if (!t || typeof t.term !== "string" || !/^\s*the measure\b/i.test(String(t.means || ""))) continue;
    const m = measureRefsIn(t.means, names)[0];
    if (!m) continue;
    for (const w of t.term.toLowerCase().split(/\s*[/,;|]\s*|\s+or\s+/).map(x => x.replace(/[^a-z0-9%]+/g, " ").trim())) {
      if (w.length > shorter.length && w.includes(shorter) && q.includes(` ${w} `) && (!hit || w.length > hit.len)) hit = { m, len: w.length };
    }
  }
  return hit ? hit.m : null;
}
function measureNamedIn(question) {
  const q = ` ${String(question).toLowerCase().replace(/[^a-z0-9%]+/g, " ")} `;
  const hits = plannerMeasures().filter(m => { const n = m.name.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim(); return n.length >= 4 && q.includes(` ${n} `); });
  const best = hits.sort((a, b) => b.name.length - a.name.length)[0]?.name;
  // (25 Nov 2026) a longer business phrase around that name names its own figure: "cancelled order amount" (the
  // page's Cancelled Order Amount card) is not the measure "Cancelled Order" with "amount" left over
  if (best) {
    const n = best.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
    const longer = longerTermFigure(q, n);
    return longer || best;
  }
  // else a number column named as a figure ("outstanding this month", Outstanding being a column): one only
  const cols = figureColumns().filter(c => { const n = c.name.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim(); return n.length >= 4 && q.includes(` ${n} `); });
  return cols.length === 1 ? figureRef(cols[0]) : null;
}

// ---------------------------------------------------------------- calculations on top of measures
// Which calculation the question asks for is read from its words (the small AI is not relied on for
// it); the DAX for it is always written by the builder.
const CALC_WORDS = {
  // (2.2.51, live 22 Dec 2026: "wastage is more than 2% of sales" was read as an 80/20 split at 2%) "N% of sales" after a
  // comparison word is a condition, never a split
  pareto: /\b(80\s*\/\s*20|80\s*-\s*20|pareto|abc analysis|make(?:s)? up \d{1,2}\s*%|account(?:s)? for \d{1,2}\s*%|(?<!(?:more|less|fewer|greater|higher|lower|bigger|smaller)\s+than\s+|(?:over|above|below|under|exceeds?|exceeding|beyond|at\s+least|at\s+most|up\s+to)\s+|[<>]=?\s*)\d{1,2}\s*% of (?:the |our |total )*(?:sales|revenue|value|volume|quantity))\b/i,
  // ("what %" has no word boundary after the "%", so it is matched on its own: "what % of sales is Abha")
  share: /\b(share|contribution|contribut\w*|percent(?:age)? of (?:the )?(?:total|all|overall)|what percent(?:age)?|how much percent(?:age)?)\b|(?:^|[\s(])(?:what|how much)\s*%(?![\w%])|%\s*of\s+(?:the\s+)?total\b/i,
  moving: /\b(?:moving|rolling)\s+(?:\d+\s*[- ]?\s*(?:month|week|day|period)s?\s+)?(?:average|avg|mean)\b|\b\d+\s*[- ]?\s*(?:month|week|day|period)s?\s+(?:moving|rolling)\s+(?:average|avg|mean)\b/i,
  running: /\b(running total|running sum|rolling total|rolling sum|cumulative\w*|cumulated|ytd|mtd|year[- ]to[- ]date|month[- ]to[- ]date|so far this (?:year|month))\b/i,
  rank: /\b(rank|ranks|ranking|ranked|position|where (?:does|do|is|are) .{1,60} (?:stand|rank))\b/i,
  variance: /\b(achievement|achieved|attainment)\b|\b(target|budget|quota|goal)s?\b.*\b(vs|versus|against|compared|variance|gap|short|below|above|behind|ahead|hit|meet|met|miss\w*|achiev\w*)\b|\b(vs|versus|against|compared to)\b.*\b(target|budget|quota|goal)s?\b/i,
  ratio: /\b(ratio|divided by)\b/i
};

// The question without the names of the report's own figures that hold a period word ("MTD Wastage Amt", "Today
// Sales Amt"): those words name the figure, not a period or a running total of the question (25 Nov 2026)
function withoutPageFigures(question) {
  let q = String(question || "");
  let terms = [];
  try { terms = require("../powerbi/state").language.terms(); } catch { return q; }
  for (const t of terms) {
    if (!t || !t.page || !/\b(today|yesterday|mtd|ytd|qtd|wtd|month|year|week|quarter|cy|py|ly|current|previous|last|this)\b/.test(t.term)) continue;
    const re = new RegExp(`\\b${t.term.replace(/[.*+?^${}()|[\]\\%]/g, "\\$&").replace(/ /g, "[^a-z0-9%]+")}\\b`, "ig");
    q = q.replace(re, " figure ");
  }
  return q;
}
function detectCalc(question) {
  const q = withoutPageFigures(question);
  if (CALC_WORDS.pareto.test(q)) {
    const pctWord = q.match(/(\d{1,2})\s*%/);
    return { type: "pareto", threshold: pctWord && !/80\s*[\/-]\s*20/.test(q) ? Number(pctWord[1]) / 100 : 0.8 };
  }
  if (CALC_WORDS.moving.test(q)) {
    const n = q.match(/(\d+)\s*[- ]?\s*(?:month|week|day|period)/i);
    return { type: "moving", window: n ? Math.min(24, Math.max(2, Number(n[1]))) : 3 };
  }
  if (CALC_WORDS.running.test(q)) {
    const reset = /\b(ytd|year[- ]to[- ]date|so far this year)\b/i.test(q) ? "year" : /\b(mtd|month[- ]to[- ]date|so far this month)\b/i.test(q) ? "month" : null;
    return { type: "running", reset };
  }
  if (CALC_WORDS.variance.test(q)) return { type: "variance" };
  if (CALC_WORDS.share.test(q)) return { type: "share" };
  if (CALC_WORDS.rank.test(q)) return { type: "rank", direction: /\b(worst|lowest|bottom|least)\b/i.test(q) ? "ASC" : "DESC" };
  if (CALC_WORDS.ratio.test(q)) return { type: "ratio" };
  return null;
}
// A year, a month or a quarter named in the question. Months as whole words only: "declined", "decrease",
// "market", "novel" are not December, March or November (live 23 Oct 2026: "which routes declined most" was
// read as naming a month, so no comparison was made and it was answered as plain sales by route).
const NAMED_PERIOD = /\b(19|20)\d{2}\b|\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\bq[1-4]\b/i;

module.exports = { MONTHS, NAMED_PERIOD, RANK_HIGH, RANK_LOW, STOP_WORDS, TIME_WORDS, detectCalc, isoOk, measureNamedIn, prettyDate, wordMatch };
