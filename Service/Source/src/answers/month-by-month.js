"use strict";
// Two periods compared month by month ("month on month sales trend 2025 vs 2026", "monthly sales this year
// vs last year", "quarter wise 2025 vs 2026"): each month of one period beside the same month of the other,
// on the report's own calendar (business months included). Worked out by code: one query, months lined up
// by name ("Aug 25" with "Aug 26"), a line per period and a short list.
const relativePeriods = require("../planner/relative-periods");
const { cat, rng, calendar, language } = require("../powerbi/state");
const { formatNumber, isPercentMeasure } = require("./formatting");
const { executeDax } = require("../powerbi/dax-runner");
const { timeColumnRef } = require("../planner/shapes");
const { goalMeasure } = require("./goals");
const { log } = require("../logging/logger");

const BY_MONTH = /\b(month on month|month over month|mom|monthly|month[- ]?wise|by month|each month|per month|month by month|trend)\b/i;
const BY_QUARTER = /\b(quarter on quarter|qoq|quarterly|quarter[- ]?wise|by quarter|each quarter|quarter by quarter)\b/i;
// another breakdown in the same question ("by route") is more than this answers
const OTHER_BREAKDOWN = /\b(by|per|each|wise)\s+(?!month|quarter|year|week)[a-z]+/i;

const dateOf = s => { const [y, m, d] = s.split("-").map(Number); return `DATE(${y}, ${m}, ${d})`; };
const iso = v => String(v || "").slice(0, 10);
// "Aug 26" / "Aug-2026" / "Q3 2026" -> "Aug" / "Q3": the position in the year, without the year
const inYear = label => relativePeriods.niceLabel(label).replace(/\s*(?:19|20)\d{2}$/, "").trim() || String(label);
const compact = (v, pct) => {
  if (v === null || v === undefined) return "–";
  if (pct) return formatNumber(v, { percent: true });
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  const f = (x, u) => `${sign}${x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 2 : 1 })}${u}`;
  if (a >= 1e9) return f(a / 1e9, "B");
  if (a >= 1e6) return f(a / 1e6, "M");
  if (a >= 1e4) return f(a / 1e3, "K");
  return formatNumber(v);
};

async function answerMonthByMonth(question, rel, { signal, rid = "-" } = {}) {
  if (!rel || !rel.compare || rel.source) return null;            // only two periods named in the question
  // a ranking of a list ("top 5 routes per month this year vs last year") is more than this answers: it would
  // show the months' totals and drop the ranking (live 23 Oct 2026)
  if (/\b(?:top|bottom|best|worst|highest|lowest|largest|biggest|smallest)\s+\d{1,3}\b|\b\d{1,3}\s+(?:top|bottom|best|worst|highest|lowest|largest|biggest|smallest)\b/i.test(question)) return null;
  const unit = BY_QUARTER.test(question) ? "quarter" : BY_MONTH.test(question) ? "month" : null;
  if (!unit || OTHER_BREAKDOWN.test(String(question).replace(/\b(by|per|each)\s+(month|quarter)s?\b/gi, ""))) return null;
  const { from: older, to: newer } = rel.compare;
  const days = p => (Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86400000;
  if (days(older) < 40 || days(newer) < 25) return null;          // a month inside a month says nothing new
  const dt = cat().dateTable, A = rng()?.to, col = timeColumnRef(unit);
  if (!dt || !A || !col) return null;
  const name = goalMeasure(question);
  if (!name) return null;
  const what = language.measureLabel(name);
  const pct = isPercentMeasure(cat().measures.find(x => x.name === name) || { name });
  // Months of a count of different customers (or an average) do not add up: no "up X in all" or totals.
  const adds = !/distinct|unique|different|average|\bavg\b|ratio|\brate\b|\bper\b/i.test(name);

  const m = col.match(/^(.+)\[(.+)\]$/);
  const cref = `'${m[1].replace(/'/g, "''")}'[${m[2].replace(/]/g, "]]")}]`;
  const dref = `'${dt.table.replace(/'/g, "''")}'[${dt.column.replace(/]/g, "]]")}]`;
  const mref = `[${name.replace(/]/g, "]]")}]`;
  const span = `FILTER(ALL(${dref}), ${dref} >= ${dateOf(older.from)} && ${dref} <= ${dateOf(newer.to)})`;
  const res = await executeDax(`EVALUATE SUMMARIZECOLUMNS(${cref}, ${span}, "__s", MIN(${dref}), "__e", MAX(${dref}), "__v", ${mref}) ORDER BY [__s]`, { signal, timeoutMs: 45000, maxRows: 500 });
  const inside = (d, p) => d >= p.from && d <= p.to;
  const sides = { old: new Map(), new: new Map() };
  const order = [];
  for (const r of res.rows) {
    const s = iso(r["[__s]"]), e = iso(r["[__e]"]), v = r["[__v]"] === null || r["[__v]"] === undefined || r["[__v]"] === "" ? null : Number(r["[__v]"]);
    const side = inside(s, older) ? "old" : inside(s, newer) ? "new" : null;
    // a row that runs from one side into the other (a column without the year) belongs to neither
    if (!side || side !== (inside(e, older) ? "old" : inside(e, newer) ? "new" : null)) continue;
    const key = inYear(r[col]);
    if (!order.includes(key)) order.push(key);
    sides[side].set(key, { v, s, e });
  }
  if (!order.length) return null;
  const nOld = String(older.short || older.name).replace(/\s*\(.*\)$/, ""), nNew = String(newer.short || newer.name).replace(/\s*\(.*\)$/, "");
  // the month holding the latest data, when it is not complete
  const running = relativePeriods.latest(unit, A, calendar());
  const partialKey = running && running.to > A ? [...sides.new.entries()].find(([, x]) => x.s >= running.from && x.s <= A)?.[0] : null;

  const both = order.filter(k => sides.old.get(k)?.v !== null && sides.old.get(k)?.v !== undefined && sides.new.get(k)?.v !== null && sides.new.get(k)?.v !== undefined);
  const out = [`${what} by ${unit}, ${nOld} vs ${nNew}${newer.to === A ? ` (${nNew} has data to ${relativePeriods.range(A, A)})` : ""}.`];
  if (both.length) {
    const full = both.filter(k => k !== partialKey);
    const use = full.length ? full : both;
    const a = use.reduce((t, k) => t + sides.old.get(k).v, 0), b = use.reduce((t, k) => t + sides.new.get(k).v, 0);
    const up = use.filter(k => sides.new.get(k).v > sides.old.get(k).v).length;
    // Months of a count of different customers (or an average) do not add up to a total: only "higher in N".
    if (!pct && adds) {
      const d = b - a, p = a ? (d / a) * 100 : null;
      out.push(`In the ${use.length} ${unit}s both years have${partialKey && full.length ? ` (not counting ${partialKey}, which is incomplete)` : ""}, ${nNew} is ${d >= 0 ? "up" : "down"} ${compact(Math.abs(d))}${p !== null ? ` (${d >= 0 ? "+" : "−"}${Math.abs(p).toLocaleString("en-US", { maximumFractionDigits: 1 })}%)` : ""} on ${nOld}: higher in ${up}, lower in ${use.length - up}.`);
    } else out.push(`${nNew} is higher in ${up} of the ${use.length} ${unit}s both years have.`);
  }
  if (out.length > 1) out.splice(1, 0, "");
  out.push("", `By ${unit}:`);
  for (const k of order) {
    const a = sides.old.get(k)?.v ?? null, b = sides.new.get(k)?.v ?? null;
    let change = "";
    if (a !== null && b !== null) {
      const d = b - a;
      change = pct ? `, ${d >= 0 ? "up" : "down"} ${Math.abs(d * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} points`
        : `, ${d >= 0 ? "up" : "down"} ${compact(Math.abs(d))}${a ? ` (${d >= 0 ? "+" : "−"}${Math.abs((d / a) * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%)` : ""}`;
    }
    out.push(`• ${k}${k === partialKey ? ` (${nNew} to ${relativePeriods.range(A, A)})` : ""}: ${compact(a, pct)} → ${compact(b, pct)}${change}`);
  }
  const point = (side, k) => {
    const x = sides[side].get(k);
    const p = { label: k, value: x?.v ?? null, display: x && x.v !== null ? formatNumber(x.v, { percent: pct }) : "–" };
    // the month still running: drawn dashed, so a short month does not read as a collapse
    if (side === "new" && k === partialKey && p.value !== null) { p.partial = true; p.display += ` (to ${relativePeriods.range(A, A)})`; }
    return p;
  };
  const totals = side => [...sides[side].values()].reduce((t, x) => t + (x.v || 0), 0);
  // A line per period, left out when that period has no value at all; no chart when neither has one.
  const series = [["old", nOld, false], ["new", nNew, true]].map(([side, name, emphasis]) => ({ name, emphasis, points: order.map(k => point(side, k)) }))
    .filter(s => s.points.some(p => p.value !== null));
  const chart = series.length ? { type: "line", title: `${what} by ${unit}, ${nOld} vs ${nNew}`, unit: pct ? "percent" : "number", series } : null;
  if (!chart) log(rid, "chart_none", { reason: "no value in either period" });
  log(rid, "month_by_month", { unit, measure: name, older: `${older.from}..${older.to}`, newer: `${newer.from}..${newer.to}`, keys: order.length });
  return {
    answer: out.join("\n"), mode: "dynamic-dax", periodUsed: `${nOld} vs ${nNew}`,
    details: [...(pct || !adds ? [] : [`Totals: ${nOld} ${formatNumber(totals("old"))}, ${nNew} ${formatNumber(totals("new"))}${newer.to === A ? ` (to ${relativePeriods.range(A, A)})` : ""}.`]),
      `Worked out from: ${what} by ${unit} · ${nOld} vs ${nNew} · live report data`],
    plan: { intent: "data", measures: [name], groupBy: [col], compareByPeriod: { older: { from: older.from, to: older.to }, newer: { from: newer.from, to: newer.to } } },
    chart
  };
}

module.exports = { answerMonthByMonth };
