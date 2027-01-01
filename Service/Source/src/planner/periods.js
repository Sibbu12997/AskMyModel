"use strict";
// Periods: the period picker, relative periods in the question ("this month", "July 2025"), comparisons.
const relativePeriods = require("./relative-periods");
const { resolveColumn, resolveMeasure } = require("./generic-query-planner");
const { NAMED_PERIOD, isoOk, prettyDate } = require("./words");
const { calendar, cat, language, primaryMeasureName, rng } = require("../powerbi/state");
const { log } = require("../logging/logger");

function normalizePeriod(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { from, to } = raw;
  if (!isoOk(from) || !isoOk(to) || from > to) return null;
  const name = typeof raw.label === "string" ? raw.label.replace(/[^\w\s\-–/()]/g, "").trim().slice(0, 40) : "";
  const range = from === to ? prettyDate(from) : `${prettyDate(from)} to ${prettyDate(to)}`;
  return { from, to, label: name ? `${name} (${range})` : range };
}
// Adds the selected period as a date filter. A period written in the question wins; comparisons keep their own periods.
function applyPeriod(plan, period, catalog = cat()) {
  if (!plan || typeof plan !== "object") return { applied: false, note: null };
  plan.filters = (Array.isArray(plan.filters) ? plan.filters : []).filter(f => !(f && f.period));
  const dt = catalog.dateTable;
  if (!period || !dt || plan.undated) return { applied: false, note: null };   // (2.2.50: a current balance, never dated)
  if (plan.compare) {
    const side = v => (v && typeof v === "object" && !Array.isArray(v) && v.between ? relativePeriods.range(v.between[0], v.between[1]) : [].concat(v).join(" + "));
    const c = plan.compare;
    return { applied: false, note: `This compares ${String(c.fromLabel || side(c.from)).replace(/\s*\(.*\)$/, "")} with ${String(c.toLabel || side(c.to)).replace(/\s*\(.*\)$/, "")}, so the selected period (${period.label.replace(/\s*\(.*\)$/, "")}) was not used.` };
  }
  const onDateTable = f => { try { return resolveColumn(f.column || f.field || "", catalog).table === dt.table; } catch { return false; } };
  if (plan.filters.some(onDateTable)) return { applied: false, note: `Used the period in your question instead of the selected period (${period.label}).` };
  plan.filters.push({ column: `${dt.table}[${dt.column}]`, op: "between", value: [period.from, period.to], period: true, label: period.label });
  return { applied: true, note: null };
}

// Relative periods from the question ("this month", "last 3 months", "this month vs last month"):
// exact dates counted back from the latest date with data. They replace any time filter or period
// comparison the AI guessed, and win over the period picker.
const DECLINE_WORDS = /\b(declin\w*|drop\w*|fell|fall\w*|decreas\w*|down|lost|loss|worse|reduc\w*|lowest|least|bottom)\b/i;

// (2.2.21) A limit on the change between two compared periods: "areas with growth more than 30% this year",
// "which routes declined more than 10% vs last month", "items with less than 5% growth". Read by code, so the
// condition is applied to the % change of the compared figure (live: it was dropped, and the AI picked a
// ready-made growth % figure, which the comparison then compared with itself). Returns null or
// { op, value (a fraction, signed), down, text (the words read, taken out of the question) }.
const UP_WORD = "growth|grow|grew|grown|growing|increase|increased|increasing|rise|rose|risen|gain|gained|up|improve|improved|improvement";
const DOWN_WORD = "decline|declined|declining|decrease|decreased|drop|dropped|fall|fell|fallen|down|loss|reduction|reduced";
const LIMIT_WORD = "more than|over|above|greater than|higher than|at least|less than|under|below|lower than|at most|>=|<=|>|<";
// (an amount: "30%", "10,000", "5k", "1.2 million"; a % is a % change, any other amount the change itself)
const AMOUNT = "(\\d[\\d,]*(?:\\.\\d+)?)\\s*(%|percent\\b|k\\b|thousand\\b|m\\b|mn\\b|million\\b)?";
const CHANGE_LIMIT = new RegExp(`\\b(${UP_WORD}|${DOWN_WORD}|change|changed)\\s+(?:of\\s+|by\\s+|is\\s+|was\\s+)?(${LIMIT_WORD})\\s*${AMOUNT}`, "i");
const LIMIT_CHANGE = new RegExp(`(${LIMIT_WORD})\\s*${AMOUNT}\\s+(?:of\\s+)?(${UP_WORD}|${DOWN_WORD}|change)\\b`, "i");
function readChangeLimit(question) {
  const q = String(question);
  let m = q.match(CHANGE_LIMIT), word, limit, num, unit;
  if (m) [word, limit, num, unit] = [m[1], m[2], m[3], m[4]];
  else if ((m = q.match(LIMIT_CHANGE))) [limit, num, unit, word] = [m[1], m[2], m[3], m[4]];
  else return null;
  const pct = /^(%|percent)$/i.test(unit || "");
  const scale = /^(k|thousand)$/i.test(unit || "") ? 1e3 : /^(m|mn|million)$/i.test(unit || "") ? 1e6 : 1;
  const n = Number(String(num).replace(/,/g, "")) * (pct ? 0.01 : scale);
  if (!Number.isFinite(n)) return null;
  const down = new RegExp(`^(${DOWN_WORD})$`, "i").test(word);
  const atLeast = /^(more than|over|above|greater than|higher than|>)$/i.test(limit) ? ">" : /^(at least|>=)$/i.test(limit) ? ">=" : /^(at most|<=)$/i.test(limit) ? "<=" : "<";
  // a decline of more than 10% is a change below -10%; growth below 5% (any decline included) stays as asked
  const op = down ? { ">": "<", ">=": "<=", "<": ">", "<=": ">=" }[atLeast] : atLeast;
  return { kind: pct ? "pct" : "abs", op, value: down ? -n : n, down, upTo: down && (atLeast === "<" || atLeast === "<=") ? 0 : null, text: m[0].trim() };
}

// (2.2.21) A target the viewer gives: "sales vs target 500000 by area", "against a budget of 1.2 million", "target of
// 50k". The report needs no target figure for it: the answer is the actual against that number (difference and %).
// Returns null or { value, label, text }.
const GIVEN_TARGET = /\b(?:(?:vs\.?|versus|against|compared\s+(?:to|with)|relative\s+to)\s+(?:a\s+|the\s+|my\s+|our\s+)?)?(target|budget|goal|quota|plan)\s+(?:of\s+|is\s+|=\s*|at\s+)?(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|m|mn|million)?\b/i;
// the question without a given target's words, whatever became of its punctuation ("1.2 million" may read "1 2 million")
// (and "how am I performing", "are we on track", "if my ... ": with a target given, they only ask for the comparison)
const stripGivenTarget = text => String(text).replace(/\b(?:(?:vs\.?|versus|against|compared\s+(?:to|with)|relative\s+to)\s+(?:a\s+|the\s+|my\s+|our\s+)?)?(?:target|budget|goal|quota|plan)\s+(?:of\s+|is\s+|=\s*|at\s+)?\d[\d,.\s]*(?:k|thousand|m|mn|million)?\b/i, " ")
  // ("against a wastage target of 20k": the target gone, "against a" is left; the figure's word stays)
  .replace(/\b(?:vs\.?|versus|against|compared\s+(?:to|with)|relative\s+to)\s+(?:(?:a|the|my|our)\s+)?/i, " ")
  .replace(/\bhow\s+(?:am\s+i|i\s*m|im|are\s+we|we\s+are|is\s+it|it\s+is|is\s+my|is\s+our|are\s+my|are\s+our|are\s+you|do\s+we|do\s+i)\s+(?:performing|doing|going|tracking|placed|faring)\b|\b(?:am\s+i|are\s+we|is\s+it)\s+on\s+track\b|\b(?:my|our)\s+performance\b|^\s*(?:if|when)\s+(?:my|our|the)?\b|\b(?:my|our)\b/gi, " ")
  .replace(/\s+/g, " ").trim();
function readGivenTarget(question) {
  const m = String(question).match(GIVEN_TARGET);
  if (!m) return null;
  const scale = /^(k|thousand)$/i.test(m[3] || "") ? 1e3 : /^(m|mn|million)$/i.test(m[3] || "") ? 1e6 : 1;
  const value = Number(m[2].replace(/,/g, "")) * scale;
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, label: value.toLocaleString("en-US"), word: m[1].toLowerCase(), text: m[0].trim() };
}

// (2.2.24, review 26 Nov 2026) The question without its figures' own names, for reading change words: "drop size per
// customer by area" has "drop" in a figure's name and was answered as a month-on-month comparison; "sales vs wastage
// this month" sets two figures side by side, it does not compare this month with the last.
function withoutFigureNames(question) {
  let text = ` ${String(question || "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim()} `;
  try {
    const sh = require("./shapes");
    const mark = t => {
      for (let i = 0; i < 3; i++) {
        const m = sh.namedMeasure(t.trim());
        if (!m || !m.phrase || !t.includes(` ${m.phrase} `)) break;
        t = t.replace(` ${m.phrase} `, " figureq ");
      }
      return t;
    };
    text = mark(text);
    // (2.2.26) two figures named with words of the same length ("load compared with sales") are read as none when
    // taken together: each side of the joining word is read by itself (live test 26 Nov 2026: the question was
    // answered as load this month against last month, with sales left out)
    const JOIN = / (?:vs|versus|against|compared to|compared with|and|with) /;
    if (JOIN.test(text)) text = text.split(/( (?:vs|versus|against|compared to|compared with|and|with) )/).map((part, i) => (i % 2 ? part : mark(` ${part.trim()} `))).join("").replace(/\s+/g, " ").replace(/^ ?/, " ").replace(/ ?$/, " ");
  } catch { /* as written */ }
  // ("load amount compared with sales": the word that says the figure's kind may follow its name)
  return text.replace(/ figureq(?: (?:amount|amounts|amt|value|values|volume|qty|quantity|units?))? (?:vs|versus|against|compared (?:to|with)|and|with) (?=figureq )/g, " figureq ").trim();
}
function readRelative(question) {
  const dt = cat().dateTable;
  if (!dt || !rng()?.to) return null;
  // (25 Nov 2026) a figure the report's pages name with a period word in it ("Today Wastage Amt", "MTD Sales Amt",
  // "Last Year Wastage Amt") is that figure, worked out by the report as on its latest day: its words are not a
  // period of the question ("today" would be the calendar's today, with no data)
  const pageFigures = pagePeriodFigures(question);
  let q = question;
  for (const [i, p] of pageFigures.entries()) q = q.replace(new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\%]/g, "\\$&").replace(/ /g, "[^a-z0-9%]+")}\\b`, "i"), `pagefigure${"q".repeat(i + 1)}`);
  let rel;
  try { rel = relativePeriods.parse(q, rng().to, calendar(), { changeText: withoutFigureNames(q) }); } catch { return null; }
  if (rel && pageFigures.length && typeof rel.cleaned === "string") pageFigures.forEach((p, i) => { rel.cleaned = rel.cleaned.replace(`pagefigure${"q".repeat(i + 1)}`, () => p); });
  return rel;
}
const PERIOD_WORD = /\b(today|yesterday|mtd|ytd|qtd|wtd|month|year|week|quarter|cy|py|ly|current|previous|last|this)\b/;
function pagePeriodFigures(question) {
  const q = ` ${String(question).toLowerCase().replace(/[^a-z0-9%]+/g, " ")} `;
  let terms = [];
  try { terms = language.terms(); } catch { return []; }
  return terms.filter(t => t && t.page && PERIOD_WORD.test(t.term) && q.includes(` ${t.term} `)).map(t => t.term).sort((a, b) => b.length - a.length);
}
// How the earlier of two compared periods sits against the later one: "YEAR" (the same dates a year earlier),
// "QUARTER" or "MONTH" (likewise), else null (two periods of different shape: no date-for-date comparison).
function compareShift(rel) {
  const c = rel && rel.compare;
  if (!c || !c.from || !c.to) return null;
  const back = (d, months) => {
    const [y, m, day] = String(d).split("-").map(Number);
    const monthEnd = day === new Date(Date.UTC(y, m, 0)).getUTCDate();
    const t = new Date(Date.UTC(y, m - 1 - months, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(monthEnd ? last : Math.min(day, last)).padStart(2, "0")}`;
  };
  for (const [months, unit] of [[12, "YEAR"], [3, "QUARTER"], [1, "MONTH"]]) if (back(c.to.from, months) === c.from.from && back(c.to.to, months) === c.from.to) return unit;
  return null;
}

function applyRelative(plan, rel, question) {
  if (!rel || !plan || typeof plan !== "object") return;
  const dt = cat().dateTable;
  const dateRef = `${dt.table}[${dt.column}]`;
  const onDateTable = x => { try { return resolveColumn(typeof x === "object" && x ? (x.column || x.field || x) : x, cat()).table === dt.table; } catch { return false; } };
  plan.filters = (Array.isArray(plan.filters) ? plan.filters : []).filter(f => !(f && !f.period && onDateTable(f)));
  if (plan.compare && onDateTable(plan.compare.column || plan.compare.field || "")) delete plan.compare;
  // "top 5 routes per month this year vs same period last year": the ranking within each group (and its month
  // breakdown) is kept for the later period, and each member's figure for the same dates one year (quarter,
  // month) earlier is shown beside it, worked out in the same query (DATEADD over the report's date column).
  // Never the comparison alone, which would drop the ranking and the months (live 23 Oct 2026).
  const perGroup = plan.calc && String(plan.calc.type) === "rank" && Number(plan.calc.top) >= 1 && Array.isArray(plan.groupBy) && plan.groupBy.length >= 2;
  const shift = rel.compare && perGroup ? compareShift(rel) : null;
  if (shift && Array.isArray(plan.measures) && plan.measures.length) {
    const { from, to } = rel.compare;
    plan.filters.push({ column: dateRef, op: "between", value: [to.from, to.to], relative: true, label: to.short });
    const base = String(plan.measures[0]);
    let expr;
    try { expr = resolveMeasure(base, cat()).expression; } catch { return; }
    const q = `'${dt.table.replace(/'/g, "''")}'`;
    const name = `${base} · ${from.short}`;
    const def = { name, expression: `CALCULATE(${expr}, REMOVEFILTERS(${q}), DATEADD(${q}[${dt.column.replace(/]/g, "]]")}], -1, ${shift}))`,
      formatString: (cat().measures.find(m => m.name === base) || {}).formatString || "#,0", previousOf: base, periodLabel: from.short, currentLabel: to.short };
    cat().derivedMeasures = [...(cat().derivedMeasures || []).filter(d => d.name !== name), def];
    plan.measures = [base, name, ...plan.measures.slice(1).map(String).filter(m => m !== name)];
    delete plan.compare;
    return;
  }
  if (rel.compare) {
    const { from, to } = rel.compare;
    plan.compare = { column: dateRef, from: { between: [from.from, from.to] }, to: { between: [to.from, to.to] }, fromLabel: from.short, toLabel: to.short };
    plan.groupBy = (Array.isArray(plan.groupBy) ? plan.groupBy : []).filter(g => !onDateTable(g));
    delete plan.datePoint;   // (2.2.21 a condition on the figure is kept: on the later period)
    if (plan.groupBy.length) {
      const by = Array.isArray(plan.measures) && plan.measures[0];
      const ranked = /\b(top|bottom|most|least|best|worst|highest|lowest|biggest|largest)\b/i.test(question);
      if (DECLINE_WORDS.test(question)) plan.sort = { by, direction: "ASC" };
      else if (ranked || /\b(grow\w*|grew|increas\w*|gain\w*|up)\b/i.test(question)) plan.sort = { by, direction: "DESC" };
      // No made-up limit: every member comes back, ranked, and the visual pages through them.
    }
  } else {
    const p = rel.periods[0];
    plan.filters.push({ column: dateRef, op: "between", value: [p.from, p.to], relative: true, label: p.short });
  }
}
// "Which regions declined most this month vs last month" is about the change in a value (sales), which
// the comparison works out itself. A ready-made growth / change measure ("Growth %" = vs last year)
// compared between two periods gives "the change of a change", which no reader can use. Swap it for the
// value measure, unless the question really asks about the rate ("growth % this month vs last month").
const CHANGE_MEASURE = /\b(growth|change|chg|variance|vs|yoy|mom|wow|qoq|diff|difference|delta|increase|decrease|decline)\b/i;
function useValueMeasureForCompare(plan, question, rid = "-") {
  if (!plan || typeof plan !== "object" || !plan.compare || !Array.isArray(plan.measures)) return;
  if (/%|percent|rate\b/i.test(question)) return;
  const asked = String(question).replace(/\b(growth|grow\w*|grew|declin\w*|drop\w*|fell|fall\w*|increas\w*|decreas\w*|chang\w*|vs|versus|compar\w*)\b/gi, " ");
  let value = language.detectMeasure(asked);
  if (!value || CHANGE_MEASURE.test(value)) value = primaryMeasureName();
  if (!value || CHANGE_MEASURE.test(value) || !cat().measures.some(m => m.name === value)) return;
  const before = plan.measures.map(String);
  plan.measures = [...new Set(plan.measures.map(m => (typeof m === "string" && CHANGE_MEASURE.test(m) ? value : m)))];
  if (plan.sort && typeof plan.sort === "object" && CHANGE_MEASURE.test(String(plan.sort.by || ""))) plan.sort.by = value;
  if (Array.isArray(plan.having)) plan.having = plan.having.filter(h => !CHANGE_MEASURE.test(String(h?.measure || "")));
  if (before.join("|") !== plan.measures.map(String).join("|")) log(rid, "compare_uses_value_measure", { from: before.join(", "), to: plan.measures.join(", ") });
}

const CHANGE_QUESTION = /\b(grew|grow|grows|growing|growth|declin\w*|drop\w*|fell|fall\w*|increas\w*|decreas\w*|improv\w*|worsen\w*|gain\w*)\b/i;
function impliedComparison(question, period) {
  const dt = cat().dateTable, anchor = rng()?.to;
  // ("how has the wastage rate changed over time", "sales trend": a trend, not this month against the last)
  // (2.2.50, question audit 22 Dec 2026) "falls in / under the 61-90 bucket" is where something belongs, not a decline
  // (live: "customers whose outstanding fall in bucket > 90 days" became this month vs last month, and was refused)
  const changeText = withoutFigureNames(question).replace(/\b(?:falls?|falling|fell)\s+(?:in|into|under|within|between|inside|on|onto|in\s+to)\b/gi, " ");
  if (!dt || !anchor || !CHANGE_QUESTION.test(changeText) || NAMED_PERIOD.test(question) || /%|percent|rate\b/i.test(question) || /\bover time\b|\btrend/i.test(question)) return null;
  if (period) {
    const p = relativePeriods.fromRange(period.from, period.to, anchor, calendar());
    if (p) return { ...relativePeriods.compareWithPrevious(p, anchor, calendar()), source: "picker" };
  }
  const r = relativePeriods.parse("this month vs last month", anchor, calendar());
  return r ? { ...r, implied: true, source: "default" } : null;
}

module.exports = { applyPeriod, applyRelative, compareShift, impliedComparison, normalizePeriod, readChangeLimit, readGivenTarget, readRelative, stripGivenTarget, useValueMeasureForCompare, withoutFigureNames };
