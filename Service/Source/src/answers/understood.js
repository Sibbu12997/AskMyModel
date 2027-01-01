"use strict";
// "Understood as": how a question was read, shown with the answer as small parts the viewer can change with
// one tap (the measure, each breakdown, the filters, the period, a ranking, a calculation). Each choice is a
// ready-made plan (a follow-up plan: checked like any other, run as the viewer) and the question it stands
// for, so a wrong reading is fixed without typing it again. Built from the plan that was answered; the names
// shown are the report's business words, never model names.
const { resolveColumn, resolveMeasure } = require("../planner/generic-query-planner");
const { breakdownChoices, calendar, cat, language, plannerMeasures, primaryMeasureName, rng } = require("../powerbi/state");
const relativePeriods = require("../planner/relative-periods");
const { timeColumnRef } = require("../planner/shapes");
const TIME_UNITS = ["day", "week", "month", "quarter", "year"];

const clone = x => JSON.parse(JSON.stringify(x));
const refOf = c => `${c.table}[${c.name}]`;
const same = (a, b) => String(a || "").replace(/'/g, "").toLowerCase() === String(b || "").replace(/'/g, "").toLowerCase();
const words = s => String(s || "").toLowerCase().split(/[^a-z0-9%]+/).filter(w => w.length >= 3);
const CALC_WORDS = { share: "share of total", rank: "rank", running: "running total", moving: "moving average", ratio: "ratio", variance: "vs target", pareto: "80/20" };

function col(ref) { try { return resolveColumn(ref, cat()); } catch { return null; } }
const noun = ref => { const c = col(ref); return c ? language.columnNoun(c) : String(ref); };
const mLabel = name => language.measureLabel(name);
const isDate = ref => { const c = col(ref), dt = cat().dateTable; return Boolean(c && dt && c.table === dt.table); };

// A question that reads like the plan ("Sales value by route, top 10, Aug 2026"), for the chosen option's bubble.
function describe(plan, periodText = "") {
  const ms = (plan.measures || []).map(mLabel).join(" and ");
  const by = (plan.groupBy || []).length ? ` by ${(plan.groupBy || []).map(noun).join(" and ")}` : "";
  const f = (plan.filters || []).filter(x => x && !x.period && !x.relative && !isDate(x.column || x.field)).map(x => `${x.op === "<>" || x.op === "not in" ? "excluding " : "in "}${[].concat(x.value).join(", ")}`).join(", ");
  const top = plan.top ? `, ${plan.sort?.direction === "ASC" ? "bottom" : "top"} ${plan.top}` : "";
  const calc = plan.calc?.type ? `, ${CALC_WORDS[plan.calc.type] || plan.calc.type}` : "";
  // (25 Nov 2026, live: a "latest date" answer's "by sub area" choice read "Sales by sub area", and showed one day)
  const dp = String(plan.datePoint || "").toLowerCase();
  const when = dp === "last" ? "Latest date with " : dp === "first" ? "First date with " : dp === "range" ? "Dates with " : "";
  return `${when}${when ? ms.toLowerCase() : ms}${by}${f ? ` ${f}` : ""}${top}${calc}${periodText ? `, ${periodText}` : ""}`.replace(/^\w/, c => c.toUpperCase());
}

// Other measures someone may have meant: those sharing a word with the one used ("Sales Value" -> Gross
// Sales, Sales Quantity), then the report's main measure. At most 4.
// (time-shifted and ratio variants, "Sales Value SPLY", "Growth %", only when the one used is such a variant)
const VARIANT = /%|\b(ytd|mtd|qtd|wtd|ly|sply|py|lm|pm|growth|vs|var|variance|target|rank|cumulative|running|rolling|moving|test|cmp|title|color|colour)\b/i;
function otherMeasures(name) {
  const own = new Set(words(name));
  const variantOk = VARIANT.test(name);
  const inGlossary = new Set(language.terms().map(t => (String(t.means).match(/^\s*the measure\s+(.+?)(?:\s*\(|\.(?:\s|$)|;|$)/i) || [])[1]).filter(Boolean).map(n => n.toLowerCase()));
  const scored = plannerMeasures().filter(m => m.name !== name && !/[_]/.test(m.name) && (variantOk || !VARIANT.test(m.name)))
    // (a measure the report's glossary defines counts more: those are the business's own figures)
    .map(m => ({ m, s: words(m.name).filter(w => own.has(w)).length + (inGlossary.has(m.name.toLowerCase()) ? 0.5 : 0) - (/^no\b/i.test(m.name) ? 1 : 0) }))
    .filter(x => x.s > 0).sort((a, b) => b.s - a.s || a.m.name.length - b.m.name.length).map(x => x.m.name);
  const main = primaryMeasureName();
  const list = [...new Set([...scored, ...(main && main !== name ? [main] : [])])];
  return list.slice(0, 4);
}

function swapMeasure(plan, from, to) {
  const p = clone(plan);
  p.measures = (p.measures || []).map(m => (m === from ? to : m));
  if (p.sort && p.sort.by === from) p.sort.by = to;
  if (Array.isArray(p.having)) p.having = p.having.map(h => (h && h.measure === from ? { ...h, measure: to } : h));
  return p;
}

// { parts: [{ kind, text, options: [{ label, question, plan }] }] } for the answered plan.
function understoodFor(plan, { periodText = "" } = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.measures) || !plan.measures.length) return null;
  const parts = [];
  const opt = (label, p) => ({ label, question: describe(p, periodText), plan: p });
  const m0 = plan.measures[0];
  let known = true;
  try { resolveMeasure(m0, cat()); } catch { known = false; }
  // (a target the viewer gave is shown with its "vs target" calculation, not as a figure of the report)
  const shownMs = plan.measures.filter(m => String(m) !== "Your target");
  parts.push({ kind: "measure", text: shownMs.map(mLabel).join(" + "), options: known && shownMs.length === 1 ? otherMeasures(m0).map(n => opt(mLabel(n), swapMeasure(plan, m0, n))) : [] });
  // breakdowns: another list instead, or none (the total)
  const lists = breakdownChoices().filter(c => /^[a-z][a-z ]*$/i.test(c.noun)).slice(0, 12);
  (plan.groupBy || []).forEach((g, i) => {
    // a time breakdown: another grain of the report's own calendar (day, week, month, quarter, year), or the total
    if (isDate(g)) {
      const refs = TIME_UNITS.map(u => ({ u, ref: timeColumnRef(u) })).filter(x => x.ref);
      const mine = refs.find(x => same(x.ref, g))?.u;
      // (one choice per calendar column: a report whose week and day are the same column offers it once)
      const options = refs.filter((x, k) => !same(x.ref, g) && refs.findIndex(y => same(y.ref, x.ref)) === k)
        .map(x => { const p = clone(plan); p.groupBy[i] = x.ref; if (p.sort && same(p.sort.by, g)) p.sort.by = x.ref; return opt(`by ${x.u}`, p); });
      const total = clone(plan); total.groupBy.splice(i, 1); if (!total.groupBy.length) { delete total.sort; delete total.top; }
      parts.push({ kind: "by", text: `by ${mine || noun(g)}`, options: [...options, opt("no breakdown (total)", total)] });
      return;
    }
    const others = lists.filter(c => !same(refOf(c.col), g) && !(plan.groupBy || []).some(x => same(x, refOf(c.col)))).slice(0, 5)
      .map(c => { const p = clone(plan); p.groupBy[i] = refOf(c.col); return opt(`by ${c.noun}`, p); });
    const total = clone(plan); total.groupBy.splice(i, 1); delete total.top; if (!total.groupBy.length) { delete total.sort; delete total.having; delete total.calc; }
    parts.push({ kind: "by", text: `by ${noun(g)}`, options: [...others, opt("no breakdown (total)", total)] });
  });
  if (!(plan.groupBy || []).length) {
    const options = lists.slice(0, 5).map(c => { const p = clone(plan); p.groupBy = [refOf(c.col)]; return opt(`by ${c.noun}`, p); });
    if (options.length) parts.push({ kind: "by", text: "total", options });
  }
  // a first / latest date reading: the figure over every date instead
  if (plan.datePoint) {
    const all = clone(plan); delete all.datePoint;
    const dp = String(plan.datePoint).toLowerCase();
    parts.push({ kind: "when", text: dp === "first" ? "first date" : dp === "range" ? "dates with data" : "latest date", options: [opt("all dates (total)", all)] });
  }
  // filters the question named (not the period): each can be taken away
  (plan.filters || []).forEach((f, i) => {
    if (!f || f.period || f.relative || isDate(f.column || f.field)) return;
    const p = clone(plan); p.filters.splice(i, 1);
    const value = [].concat(f.value).join(", ");
    // (3 Dec 2026) a word found inside the members of a list: "customer contains 'catering'"
    parts.push({ kind: "filter", text: `${f.op === "<>" || f.op === "not in" ? "excluding" : noun(f.column || f.field)}${f.op === "contains" ? ` contains '${value}'` : ` ${value}`}`.trim(), options: [opt(`without "${value}"`, p)] });
  });
  // (2.2.21) conditions on a figure ("sales over 1,000"): each can be taken away
  (Array.isArray(plan.having) ? plan.having : []).forEach((h, i) => {
    if (!h || typeof h !== "object") return;
    const p = clone(plan); p.having.splice(i, 1); if (!p.having.length) delete p.having;
    const op = { ">": "over", ">=": "at least", "<": "under", "<=": "at most", "=": "exactly", "<>": "not" }[String(h.op)] || String(h.op);
    const pct = /%|ratio|rate|share/i.test(`${h.measure} ${mLabel(h.measure)}`) && Math.abs(Number(h.value)) <= 1.5;
    // (2.2.51) a figure against another ("returns over sales")
    const v = /blank|zero/i.test(String(h.op)) ? "none" : h.than ? mLabel(h.than).toLowerCase() : pct ? `${+(Number(h.value) * 100).toFixed(2)}%` : Number(h.value).toLocaleString("en-US");
    parts.push({ kind: "condition", text: `${mLabel(h.measure).toLowerCase()} ${/blank|zero/i.test(String(h.op)) ? "with none" : `${op} ${v}`}`, options: [opt("without this condition", p)] });
  });
  // (2.2.21) a limit on the change between the compared periods ("growth over 30%"): other limits, or none
  const ch = plan.compare && plan.compare.change;
  if (ch && typeof ch === "object") {
    const pctK = ch.kind !== "abs", down = Number(ch.value) < 0 || ch.upTo === 0;
    const show = x => (pctK ? `${+(Math.abs(x) * 100).toFixed(2)}%` : Math.abs(x).toLocaleString("en-US"));
    const word = down ? "fell" : "grew";
    const more = /</.test(ch.op) === down;   // "more than" in the asked direction
    // (from the viewer's own number, never a fixed list: half and double of what was asked)
    const asked = Math.abs(Number(ch.value));
    const steps = [asked / 2, asked * 2].map(x => (pctK ? Math.round(x * 1000) / 1000 : Math.round(x))).filter(x => x > 0);
    const options = steps.filter(x => Math.abs(x - Math.abs(Number(ch.value))) > 1e-9).map(x => {
      const p = clone(plan); p.compare.change = { ...ch, value: down ? -x : x };
      return opt(`${word} ${more ? "more" : "less"} than ${show(x)}`, p);
    });
    const any = clone(plan); delete any.compare.change;
    options.push(opt("any change", any));
    parts.push({ kind: "condition", text: `${word} ${more ? "more" : "less"} than ${show(Number(ch.value))}`, options });
  }
  // (2.2.65) two figures, each with its direction: the other way round, or both figures without the condition
  const chs = plan.compare && Array.isArray(plan.compare.changes) ? plan.compare.changes : null;
  if (chs && chs.length > 1) {
    const SAID = require("../planner/two-changes").SAID, FLIP = { ">": "<", "<": ">", ">=": "<=", "<=": ">=" };
    const say = list => list.map(c => `${mLabel(c.measure).toLowerCase()} ${SAID[c.op]}`).join(", ");
    const turn = (p, list) => { p.compare.changes = list; if (p.sort && typeof p.sort === "object") p.sort.direction = list[0].op.startsWith(">") ? "DESC" : "ASC"; return p; };
    const round = chs.map(c => ({ ...c, op: FLIP[c.op] || c.op })), any = clone(plan); delete any.compare.changes;
    parts.push({ kind: "condition", text: say(chs), options: [opt(say(round), turn(clone(plan), round)), opt("any change", any)] });
  }
  // the period: always shown (time filters must be seen and changeable), with the usual choices counted from the
  // latest date with data, and all dates; a comparison offers the usual comparisons
  const dated = (plan.filters || []).some(f => f && (f.relative || (isDate(f.column || f.field) && !f.period))) || (plan.compare && isDate(plan.compare.column));
  if (!plan.datePoint) {
    const undated = clone(plan); undated.filters = (undated.filters || []).filter(f => !(f && (f.relative || (isDate(f.column || f.field) && !f.period)))); delete undated.compare;
    if (!undated.filters.length) delete undated.filters;
    const options = periodChoices(plan, undated, periodText);
    if (dated) options.push({ label: "all dates", question: describe(undated), plan: undated });
    // (a figure for one day, the report's "Today" cards: its day is the last date in the selection, never "all dates")
    const oneDay = (plan.measures || []).some(m => require("./latest-day").latestDayFigure(String(m)));
    parts.push({ kind: "period", text: periodText || (oneDay ? "last date in the selection" : "all dates"), options });
  }
  if (plan.top) {
    const dir = plan.sort?.direction === "ASC" ? "bottom" : "top", flip = dir === "top" ? "bottom" : "top";
    const options = [5, 10, 20].filter(n => n !== plan.top).map(n => { const p = clone(plan); p.top = n; return opt(`${dir} ${n}`, p); });
    // (2.2.21) the other end of the ranking, the same number (live: a "top" answer offered no "bottom")
    if (plan.sort && typeof plan.sort === "object") { const p = clone(plan); p.sort.direction = flip === "bottom" ? "ASC" : "DESC"; options.unshift(opt(`${flip} ${plan.top}`, p)); }
    const all = clone(plan); delete all.top; options.push(opt("all of them", all));
    parts.push({ kind: "top", text: `${dir} ${plan.top}`, options });
  }
  if (plan.calc?.type) {
    const p = clone(plan); delete p.calc;
    // (a target the viewer gave goes with its calculation)
    if (plan.calc.type === "variance") p.measures = p.measures.filter(m => String(m) !== "Your target");
    parts.push({ kind: "calc", text: CALC_WORDS[plan.calc.type] || plan.calc.type, options: [opt("without it", p)] });
  }
  return { parts: parts.slice(0, 8) };
}

// The usual periods, as ready-made plans: one date range (or, for a comparison, two periods) counted from the latest
// date with data, as a question naming them is; the one already used is left out.
const PERIOD_WORDS = [["latest day", null], ["this week", "this week"], ["this month", "this month"], ["last month", "last month"], ["this year", "this year"], ["last year", "last year"]];
const COMPARE_WORDS = ["this month vs last month", "this year vs last year"];
function periodChoices(plan, undated, periodText) {
  const dt = cat().dateTable, end = rng()?.to;
  if (!dt || !end) return [];
  const dateRef = `${dt.table}[${dt.column}]`;
  const cal = (() => { try { return calendar(); } catch { return null; } })();
  const parse = w => { try { return relativePeriods.parse(w, end, cal); } catch { return null; } };
  const out = [];
  if (plan.compare) {
    for (const w of COMPARE_WORDS) {
      const r = parse(w);
      if (!r || !r.compare) continue;
      const { from, to } = r.compare;
      const label = `${from.short} vs ${to.short}`;
      if (periodText && periodText.replace(/\s+/g, " ").includes(relativePeriods.range(to.from, to.to))) continue;
      const p = clone(undated);
      p.compare = { ...(plan.compare.change ? { change: clone(plan.compare.change) } : {}), column: dateRef, from: { between: [from.from, from.to] }, to: { between: [to.from, to.to] }, fromLabel: from.short, toLabel: to.short };
      out.push({ label, question: describe(p, label), plan: p });
    }
    return out;
  }
  for (const [label0, w] of PERIOD_WORDS) {
    const p0 = w ? parse(w)?.periods?.[0] : { from: end, to: end, short: relativePeriods.range(end, end) };
    if (!p0) continue;
    const label = w ? `${label0} (${relativePeriods.range(p0.from, p0.to)})` : `latest day (${p0.short})`;
    if (periodText && periodText.includes(relativePeriods.range(p0.from, p0.to))) continue;
    const p = clone(undated);
    p.filters = [...(p.filters || []), { column: dateRef, op: "between", value: [p0.from, p0.to], relative: true, label: `${p0.short || label0}${w ? ` (${relativePeriods.range(p0.from, p0.to)})` : ""}` }];
    out.push({ label, question: describe(p, label), plan: p });
  }
  return out.slice(0, 6);
}

module.exports = { understoodFor, describe, VARIANT };
