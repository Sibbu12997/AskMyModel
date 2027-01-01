"use strict";
// Targets worked out by code (the AI is not asked: it cannot do the arithmetic and invents plans for it).
//   growth  "if I want 25% growth in September 2026, what sales target do I need"
//           -> the same period last year x 1.25 (and the period before x 1.25, as the other reading)
//   amount  "how much more do I need to reach 10M this month"
//           -> 10M minus the value so far, and what that means per remaining day
// Every number comes from the report; the answer says which periods it used.
const relativePeriods = require("../planner/relative-periods");
const { cat, rng, calendar, language, primaryMeasureName, plannerMeasures } = require("../powerbi/state");
const { measureNamedIn } = require("../planner/words");
const { formatNumber, isPercentMeasure } = require("./formatting");
const { executeDax } = require("../powerbi/dax-runner");
const { readRelative } = require("../planner/periods");
const { log } = require("../logging/logger");
const { gaugeSpec } = require("./chart-decider");
const { betterFor, polarityOf } = require("./polarity");

const ASKS_FOR_TARGET = /\b(target|need|needed|required|require|should|want|aim|goal|plan|if|how much|what (?:will|would|should|is) (?:the|my|our)?\s*(?:target|goal))\b/;
// (and "how much am I lagging behind", "how far behind", "am I on track", "achieved", live 22 Oct 2026)
const ASKS_FOR_GAP = /\b(how much|how far|need|needed|required|remaining|left|short|shortfall|gap|more|extra|to go|lag|lagging|behind|below|ahead|above|on track|achieved|achievement|reached|away)\b/;
const UNIT = "k|thousand|m|mn|mio|million|b|bn|billion|l|lac|lacs|lakh|lakhs|cr|crore|crores";
const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, mio: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9,
  l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };
const DOWN = /^(decline|decrease|drop|less|lower|down|fall|reduce|reduction|cut)/;
const amountOf = (num, unit) => Number(String(num).replace(/,/g, "")) * (unit ? SCALE[unit] || 1 : 1);

// What target the question asks for, or null.
function readGoal(question) {
  const q = ` ${String(question).toLowerCase().replace(/[^a-z0-9%.,]+/g, " ").replace(/\s+/g, " ")} `;
  // "25% growth", "25 % more", "grow by 25%", "10% decline"
  let m = q.match(/(\d+(?:\.\d+)?)\s*%\s*(?:of\s+)?(growth|grow|increase|more|higher|up|rise|uplift|decline|decrease|drop|less|lower|down|fall|reduction)/);
  let pct = null, down = false;
  if (m) { pct = Number(m[1]); down = DOWN.test(m[2]); }
  else if ((m = q.match(/\b(grow|increase|raise|rise|up|decline|drop|reduce|decrease|cut)\w*\s+(?:it\s+|sales\s+)?(?:by\s+)?(\d+(?:\.\d+)?)\s*%/))) { pct = Number(m[2]); down = DOWN.test(m[1]); }
  if (pct !== null && pct > 0 && pct <= 1000 && ASKS_FOR_TARGET.test(q)) return { kind: "growth", pct: down ? -pct : pct };
  // "achieve 10 M", "reach 50 lakh", "10M mark", "target of 1 crore", "my sales target is 20 M"
  const a = q.match(new RegExp(`\\b(?:achieve|reach|hit|cross|touch|make|get to|target(?:\\s+(?:of|is|was|will be|=))?|goal(?:\\s+(?:of|is|was|will be|=))?)\\s+(?:a\\s+|an\\s+|the\\s+|of\\s+|to\\s+)*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${UNIT})?\\b`))
    || q.match(new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${UNIT})?\\s+(?:mark|target|goal)\\b`));
  // "hit the 2025 target", "reach 2026 level": a year, not an amount ("reach 2000 mark" stays an amount)
  if (a && !a[2] && /^(19|20)\d{2}$/.test(a[1])
    && new RegExp(`\\b(?:the|of|in|for|fy)\\s+${a[1]}\\b|\\b${a[1]}\\s+(?:target|goal|level|budget|plan|figures?|numbers?|performance)\\b`).test(q)) return null;
  if (a && ASKS_FOR_GAP.test(q)) {
    const amount = amountOf(a[1], a[2]);
    if (Number.isFinite(amount) && amount > 0) return { kind: "amount", amount };
  }
  return null;
}

// The measure the target is about: the one named in the question (never a target measure itself), else
// the business word ("sales") or the report's main measure.
const TARGETISH = /target|budget|goal|plan|forecast|achiev/i;
function goalMeasure(question) {
  const named = measureNamedIn(question);
  if (named && !TARGETISH.test(named)) return named;
  const detected = language.detectMeasure(question);
  if (detected && !TARGETISH.test(detected)) return detected;
  const main = primaryMeasureName();
  return plannerMeasures().some(m => m.name === main) ? main : null;
}

const compact = v => {
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  const f = (x, u) => `${sign}${x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 2 : 1 })}${u}`;
  if (a >= 1e9) return f(a / 1e9, "B");
  if (a >= 1e6) return f(a / 1e6, "M");
  if (a >= 1e4) return f(a / 1e3, "K");
  return formatNumber(v);
};
const fmt = v => formatNumber(v);
const dateOf = s => { const [y, m, d] = s.split("-").map(Number); return `DATE(${y}, ${m}, ${d})`; };
const label = p => String(p.short || p.name).replace(/\s*\(.*\)$/, "");
const spanText = p => relativePeriods.range(p.from, p.to);

// "in total", "overall", "all data": the whole date range of the data (amount goals only).
const ALL_DATA = /\b(in total|overall|all (?:the )?data|all[- ]time|till date|to date|in all|altogether|cumulative(?:ly)?)\b/i;
// No period in the question and none picked in the visual: ask which, with ready questions.
function askPeriod(question, goal, what, A) {
  const q = String(question).trim().replace(/[?.!\s]+$/, "");
  const P = w => relativePeriods.parse(w, A, calendar())?.periods?.[0] || null;
  const opts = [["this month", P("this month")], ["this year", P("this year")]].filter(([, p]) => p)
    .map(([w, p]) => ({ label: `${label(p)}${p.to > A || p.partial ? " (so far)" : ""}`, question: `${q} ${w}?` }));
  if (goal.kind === "amount") opts.push({ label: "All the data", question: `${q} in total?` });
  else { const qtr = P("this quarter"); if (qtr) opts.splice(1, 0, { label: label(qtr), question: `${q} this quarter?` }); }
  const target = goal.kind === "amount" ? `reach ${compact(goal.amount)} ${what.toLowerCase()}` : `${goal.pct >= 0 ? goal.pct : -goal.pct}% ${goal.pct >= 0 ? "growth" : "decline"} in ${what.toLowerCase()}`;
  return { mode: "clarify", live: false, answer: `For which period? To ${target}, a month, a year and all the data need very different amounts. Pick one (or pick a period at the top of the visual).`,
    suggestions: opts, suggestionsTitle: "For:", chart: null };
}

// Answers a target question in full ({ answer, details, chart, ... }), or null when it is not one.
async function answerGoal(question, { picked = null, signal, rid = "-" } = {}) {
  const goal = readGoal(question);
  if (!goal) return null;
  const dt = cat().dateTable, A = rng()?.to;
  if (!dt || !A) return null;
  const name = goalMeasure(question);
  if (!name) return null;
  const mdef = cat().measures.find(x => x.name === name) || { name };
  const what = language.measureLabel(name);
  if (isPercentMeasure(mdef)) {
    return { answer: `${what} is a percentage, so a target of "${goal.kind === "growth" ? `${goal.pct}% growth` : compact(goal.amount)}" on it is unclear. Ask for a value such as sales instead.`, details: [], chart: null, mode: "unsupported" };
  }
  // The period: the one in the question, else the one picked in the visual; "in total" = all the data.
  // None of those: ask which (a month, a year and all the data are very different amounts to reach).
  const rel = readRelative(question);
  let P = rel?.periods?.[0] || null;
  if (!P && picked) P = relativePeriods.fromRange(picked.from, picked.to, A, calendar());
  if (!P && goal.kind === "amount" && ALL_DATA.test(question) && rng()?.from) P = { from: rng().from, to: A, name: "All data", short: "all data" };
  if (!P) return askPeriod(question, goal, what, A);

  const dref = `'${dt.table.replace(/'/g, "''")}'[${dt.column.replace(/]/g, "]]")}]`;
  const mref = `[${name.replace(/]/g, "]]")}]`;
  const valueIn = p => `CALCULATE(${mref}, FILTER(ALL(${dref}), ${dref} >= ${dateOf(p.from)} && ${dref} <= ${dateOf(p.to)}))`;
  const num = v => (v === null || v === undefined || v === "" ? null : Number(v));
  const by = /\b(by|per|each|every|which|who|wise)\b/.test(String(question).toLowerCase()) ? "\n\nNote: this is the target for the total; targets for each salesman, route or item are not worked out yet." : "";

  if (goal.kind === "growth") {
    const year = relativePeriods.yearEarlier(P, calendar());
    const prev = relativePeriods.previousOf(P, calendar());
    const res = await executeDax(`EVALUATE ROW("p", ${valueIn(P)}, "y", ${valueIn(year)}, "m", ${valueIn(prev)})`, { signal, timeoutMs: 30000, maxRows: 5 });
    const r = res.rows[0] || {};
    const now = num(r["[p]"]), lastYear = num(r["[y]"]), before = num(r["[m]"]);
    const factor = 1 + goal.pct / 100;
    const word = goal.pct >= 0 ? `${goal.pct}% growth` : `a ${-goal.pct}% fall`;
    const asksMonthBefore = /\b(last|previous|prior)\s+(month|week|quarter)\b|\bmom\b|month on month|than (?:the )?(?:last|previous)/i.test(question);
    const asksYear = P.kind === "year" || (!asksMonthBefore);
    const lead = asksYear && lastYear ? { base: year, value: lastYear } : before ? { base: prev, value: before } : lastYear ? { base: year, value: lastYear } : null;
    if (!lead) return { answer: `There is no ${what.toLowerCase()} in ${label(year)} or ${label(prev)} to grow from, so no target can be set for ${label(P)}.`, details: [], chart: null, mode: "dynamic-dax" };
    const other = lead.base === year ? (before ? { base: prev, value: before } : null) : (lastYear ? { base: year, value: lastYear } : null);
    const target = lead.value * factor;
    const out = [`Target for ${label(P)}: ${fmt(target)} ${what.toLowerCase()}, which is ${word} on ${label(lead.base)} (${fmt(lead.value)}, ${lead.base.to > A ? `${relativePeriods.range(lead.base.from, A)}, data so far` : spanText(lead.base)}).`];
    if (now) out.push(now >= target ? `${label(P)} already has ${fmt(now)}, above the target.` : `${label(P)} has ${fmt(now)} so far, so ${fmt(target - now)} more is needed.`);
    // a base period the data does not fully cover (the month still running) is said to be incomplete
    const cover = b => (b.to > A ? `, data only to ${relativePeriods.range(A, A)}` : b.partial ? `, ${spanText(b)} only` : "");
    if (other) out.push(`On ${label(other.base)} instead (${fmt(other.value)}${cover(other.base)}), the same ${word} would mean ${fmt(other.value * factor)}.`);
    const details = [`Target = ${what} in ${label(lead.base)} × ${factor.toLocaleString("en-US", { maximumFractionDigits: 4 })}.`,
      `Worked out from: ${what} · ${label(lead.base)}${other ? `, ${label(other.base)}` : ""} · live report data`];
    log(rid, "goal", { kind: "growth", pct: goal.pct, measure: name, period: `${P.from}..${P.to}`, base: `${lead.base.from}..${lead.base.to}`, baseValue: lead.value, target });
    return {
      answer: out.join("\n\n") + by, details, mode: "dynamic-dax", periodUsed: label(P), ...polarityOf([name]),
      plan: { intent: "goal", goal: { kind: "growth", pct: goal.pct }, measures: [name], period: { from: P.from, to: P.to }, base: { from: lead.base.from, to: lead.base.to } },
      // Actual so far against the target (a dial); with no figure for the period yet, the target alone.
      chart: (now !== null && gaugeSpec({ title: `${what}, ${label(P)}: actual vs target`, label: `${what}, ${label(P)}${P.to > A || P.partial ? " so far" : ""}`,
        value: now, display: compact(now), full: fmt(now), target: { value: target, display: compact(target), full: fmt(target), label: `Target: ${word} on ${label(lead.base)}` } }))
        || { type: "kpi", title: "", tiles: [{ label: `Target for ${label(P)}`, value: compact(target), full: fmt(target), sub: `${word} on ${label(lead.base)} (${compact(lead.value)})` }] }
    };
  }

  // amount: how far the period is from a value
  const res = await executeDax(`EVALUATE ROW("p", ${valueIn(P)})`, { signal, timeoutMs: 30000, maxRows: 5 });
  const actual = num(res.rows[0]?.["[p]"]) || 0;
  const gap = goal.amount - actual;
  const soFar = P.partial || (P.from <= A && A < P.to) ? " so far" : "";
  const out = [];
  // a figure whose rise is bad (wastage, returns, overdue): the amount is a limit to stay under
  const lower = betterFor(name) === "lower";
  if (lower) {
    out.push(gap >= 0
      ? `${what} in ${label(P)}${soFar} (${spanText(P)}) is ${fmt(actual)}: ${gap === 0 ? "exactly at" : `${fmt(gap)} under`} the limit of ${fmt(goal.amount)}, which is good.`
      : `${what} in ${label(P)}${soFar} (${spanText(P)}) is ${fmt(actual)}: ${fmt(-gap)} over the limit of ${fmt(goal.amount)}, so it needs to come down by ${fmt(-gap)}.`);
    log(rid, "goal", { kind: "amount", amount: goal.amount, measure: name, period: `${P.from}..${P.to}`, actual, gap, better: "lower" });
    return {
      answer: out.join("\n\n") + by, mode: "dynamic-dax", periodUsed: label(P), ...polarityOf([name]),
      details: [`Difference = ${fmt(goal.amount)} − ${what.toLowerCase()} in ${label(P)}${soFar}; less ${what.toLowerCase()} is better.`, `Worked out from: ${what} · ${label(P)} · live report data`],
      plan: { intent: "goal", goal: { kind: "amount", amount: goal.amount }, measures: [name], period: { from: P.from, to: P.to } },
      chart: { type: "kpi", title: "", tiles: [{ label: `${what}, ${label(P)}${soFar}`, value: compact(actual), full: fmt(actual), better: "lower",
        delta: { text: gap >= 0 ? `${compact(gap)} under the limit of ${compact(goal.amount)}` : `${compact(-gap)} over the limit of ${compact(goal.amount)}`, dir: gap >= 0 ? "down" : "up" },
        meter: Math.max(0, Math.min(1, actual / goal.amount)) }] }
    };
  }
  if (gap <= 0) out.push(`${what} in ${label(P)}${soFar} (${spanText(P)}) is ${fmt(actual)}: already ${fmt(-gap)} above ${fmt(goal.amount)}.`);
  else {
    out.push(`${what} in ${label(P)}${soFar} (${spanText(P)}) is ${fmt(actual)}, so ${fmt(gap)} more is needed to reach ${fmt(goal.amount)}.`);
    // days left in a period that is still running (after the latest date with data)
    const full = P.kind && ["week", "month", "quarter", "year"].includes(P.kind) ? relativePeriods.latest(P.kind, A, calendar()) : null;
    if (full && full.from <= A && A < full.to && P.to === A) {
      const days = Math.round((Date.parse(`${full.to}T00:00:00Z`) - Date.parse(`${A}T00:00:00Z`)) / 86400000);
      if (days > 0) out.push(`The data runs to ${relativePeriods.range(A, A)}; over the ${days} days left to ${relativePeriods.range(full.to, full.to)} that is about ${fmt(gap / days)} a day.`);
    }
  }
  log(rid, "goal", { kind: "amount", amount: goal.amount, measure: name, period: `${P.from}..${P.to}`, actual, gap });
  return {
    answer: out.join("\n\n") + by, mode: "dynamic-dax", periodUsed: label(P),
    details: [`Gap = ${fmt(goal.amount)} − ${what.toLowerCase()} in ${label(P)}${soFar}.`, `Worked out from: ${what} · ${label(P)} · live report data`],
    plan: { intent: "goal", goal: { kind: "amount", amount: goal.amount }, measures: [name], period: { from: P.from, to: P.to } },
    // Actual against the amount asked for (a dial); a negative actual (returns above sales) keeps the tile.
    chart: gaugeSpec({ title: `${what}, ${label(P)}${soFar}: ${gap <= 0 ? `${compact(-gap)} above` : `${compact(gap)} to go to`} ${compact(goal.amount)}`, label: `${what}, ${label(P)}${soFar}`,
      value: actual, display: compact(actual), full: fmt(actual), target: { value: goal.amount, display: compact(goal.amount), full: fmt(goal.amount), label: "Goal" } })
      || { type: "kpi", title: "", tiles: [{ label: `${what}, ${label(P)}${soFar}`, value: compact(actual), full: fmt(actual),
        delta: { text: gap <= 0 ? `${compact(-gap)} above ${compact(goal.amount)}` : `${compact(gap)} to go to ${compact(goal.amount)}`, dir: gap <= 0 ? "up" : "down" },
        meter: Math.max(0, Math.min(1, actual / goal.amount)) }] }
  };
}

// Numbers in the question that the plan never uses ("25%" in "25% growth", "10 M" in "reach 10 M"): the
// plan answers a different question, so it must not be shown as the answer.
function ignoredNumbers(question, plan, built) {
  const text = String(question);
  const found = [...text.matchAll(new RegExp(`(?<![\\w.,])(\\d[\\d,]*(?:\\.\\d+)?)\\s*(%|${UNIT})?(?![\\w])`, "gi"))];
  if (!found.length) return [];
  const blob0 = JSON.stringify({ plan, top: built?.topN, calc: built?.calc, filters: built?.filters });
  // (3 Dec 2026) the month and day of a date in the plan are not the question's numbers: "30" in "sales in week 30
  // 2026" is not the "-30" of "2026-11-30" (the year stays: "sales in 2024" may be a 2024-01-01..2024-12-31 range).
  // A number written inside a date in the question itself ("2024-03-31") is checked against the dates as they are.
  const dateless = blob0.replace(/\b((?:19|20)\d{2})-\d{2}-\d{2}(?:T[\d:.]+Z?)?/g, "$1");
  const inDate = m => /\d[-/]$/.test(text.slice(0, m.index)) || /^[-/]\d/.test(text.slice(m.index + m[1].length));
  const usedIn = b => (b.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
  const usedAll = usedIn(blob0), usedPlain = usedIn(dateless);
  const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  return found.filter(m => {
    const raw = m[1], n = Number(raw.replace(/,/g, "")), unit = (m[2] || "").toLowerCase();
    if (!Number.isFinite(n)) return false;
    // "0 sales" is the plan's "zero or blank" condition
    if (n === 0 && /zero|blank/i.test(JSON.stringify(plan?.having || []))) return false;
    // (the number itself, not a part of another one: "20" is not in a date "2024-03-31", live 22 Oct 2026)
    const blob = inDate(m) ? blob0 : dateless, used = inDate(m) ? usedAll : usedPlain;
    if (new RegExp(`(?<![\\d.])${raw.replace(/[.,]/g, m2 => `\\${m2}`)}(?![\\d])`).test(blob)) return false;
    const forms = [n, n / 100, unit && SCALE[unit] ? n * SCALE[unit] : n];
    return !forms.some(f => used.some(u => close(u, f)));
  }).map(m => m[0].trim());
}

module.exports = { readGoal, answerGoal, ignoredNumbers, goalMeasure };
