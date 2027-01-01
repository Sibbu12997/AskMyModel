"use strict";
// Which dates a measure really has data for, and what that means for the periods in a question.
//
// "This month", "last year", "YTD" count back from the latest date with data, never from today's date
// (relative-periods.js). That date was one for the whole report (its main measure, reports.js
// loadDataRange). Measures don't all cover the same dates: in the second report, sales run Jan 2025 - Aug 2026 but
// call activity exists only for May and Jun 2026. So "calls this month" counted from the sales date asked
// for Aug 2026 and got nothing. Here each measure a question uses gets its own range:
//   - the measure's first and last date with data, read with one small query (as the viewer, so row-level
//     security applies), remembered for 10 minutes per viewer and report (a data refresh re-reads it);
//   - a date table that runs past the data (to the end of the year, say) never counts as data: only dates
//     on which the measure has a value do; a measure with a value on every date of the date table (not
//     filtered by date at all, or the range really is the whole table) is not trusted as a range;
//   - rows without a date (no match in the date table) are never given one: they count in totals with no
//     period, and in no period.
// choosePeriods() then re-reads the question's periods from the measures' last date when it is earlier, and
// says which parts of the periods have no data for which measure. A period with no data for any measure
// is answered with that fact and the dates that do have data, never with other years instead.
const relativePeriods = require("./relative-periods");
const { inRow } = require("./generic-query-planner");
const { executeDax, queryScope } = require("../powerbi/dax-runner");
const { act, calendar, cat, language, primaryMeasureName, rng } = require("../powerbi/state");
const { log } = require("../logging/logger");

const KEEP_MS = 10 * 60 * 1000;
const FAILED_MS = 60 * 1000;
const COVERAGE = new Map();      // viewer + report + model load + data end + measure -> { at, value }
const TOO_SLOW = new Map();      // the same key -> when its range took longer than an answer waits for it
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const q = s => `'${String(s).replace(/'/g, "''")}'`;
const col = s => `[${String(s).replace(/]/g, "]]")}]`;

// The DAX for a measure's range. The date table's own first and last dates come back too, so a measure
// with a value on every date of it can be told apart from one with real dates.
function coverageDax(measure, dt) {
  const d = `${q(dt.table)}${col(dt.column)}`;
  const days = `FILTER(ALL(${d}), NOT ISBLANK(${inRow(measure)}))`;
  return `EVALUATE ROW("__covfrom", FORMAT(MINX(${days}, ${d}), "yyyy-MM-dd"), "__covto", FORMAT(MAXX(${days}, ${d}), "yyyy-MM-dd"), `
    + `"__calfrom", FORMAT(MINX(ALL(${d}), ${d}), "yyyy-MM-dd"), "__calto", FORMAT(MAXX(ALL(${d}), ${d}), "yyyy-MM-dd"))`;
}
function readRow(r) {
  const from = r["[__covfrom]"], to = r["[__covto]"], calFrom = r["[__calfrom]"], calTo = r["[__calto]"];
  if (!ISO.test(String(from || "")) || !ISO.test(String(to || ""))) return { none: true };
  const calendarWide = ISO.test(String(calFrom || "")) && from === calFrom && to === calTo;
  return { from, to, calendarWide };
}

// The report's own range (its main measure) stands for that measure: no second query.
function fromDataRange(name) {
  const r = rng();
  if (!r || !ISO.test(String(r.from || "")) || !ISO.test(String(r.to || ""))) return null;
  const own = r.measure ? r.measure === name : name === primaryMeasureName();
  return own ? { from: r.from, to: r.to, calendarWide: Boolean(r.calendarWide), source: "report range" } : null;
}

// { from, to, calendarWide, source } | { none: true } (no data at all) | { unknown: true } (couldn't check).
// How a measure treats the report's dates, from its formula (and the formulas of the measures it adds up):
// "ignores dates" (it removes the date table's filter), "as of today" (it counts days up to TODAY()), or "".
// Neither kind has a range of dates with data to read (the second report's aging: as of today, all dates): no query.
function measureTexts(measure) {
  const exprOf = n => String((cat().measures || []).find(m => m.name === n)?.expression || "");
  const own = measure.kind === "measure" || !measure.kind ? exprOf(measure.name) : String(measure.expression || "");
  return [own, ...[...own.matchAll(/\[([^\]]+)\]/g)].map(m => exprOf(m[1]))].join("\n");
}
// worked out up to TODAY() (an overdue balance, ageing): "as of today"
const usesToday = measure => /\b(TODAY|NOW|UTCTODAY|UTCNOW)\s*\(/i.test(measureTexts(measure));
function dateBehaviour(measure) {
  const dt = cat().dateTable;
  const texts = measureTexts(measure);
  if (dt) {
    const t = dt.table.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b(REMOVEFILTERS|ALL|ALLNOBLANKROW)\\s*\\(\\s*'?${t}'?\\s*(\\)|\\[)`, "i").test(texts)) return "ignores dates";
  }
  if (/\b(TODAY|NOW|UTCTODAY|UTCNOW)\s*\(/i.test(texts)) return "as of today";
  return "";
}

const keyOf = measure => `${queryScope()}${act().key}\u0001${cat().loadedAt}\u0001${rng()?.to || ""}\u0001${measure.name}\u0001${measure.expression || ""}`;
const notFixed = m => !/^\s*-?\d+(?:\.\d+)?\s*$/.test(String(m?.expression || ""));
async function measureCoverage(measure, { signal, rid = "-" } = {}) {
  // (2.2.21) a fixed number (a target the viewer gave) has no dates: no coverage, no note about it
  if (/^\s*-?\d+(?:\.\d+)?\s*$/.test(String(measure?.expression || ""))) return null;
  const known = fromDataRange(measure.name);
  if (known) return known;
  const dt = cat().dateTable;
  if (!dt) return { unknown: true, reason: "no date table" };
  const how = dateBehaviour(measure);
  if (how) return { unknown: true, reason: how };
  const key = keyOf(measure);
  const hit = COVERAGE.get(key);
  if (hit && Date.now() - hit.at < (hit.value.unknown && hit.value.reason === "query failed" ? FAILED_MS : KEEP_MS)) return hit.value;
  let value;
  try {
    const res = await executeDax(coverageDax(measure, dt), { signal, timeoutMs: 15000, maxRows: 1 });
    value = { ...readRow(res.rows?.[0] || {}), source: "query" };
    // Blank on every single day is not "no data" when the figure has a value over a span of days (live, 23 Nov 2026:
    // # of Deliveries counts deliveries of the orders in the same period; an order and its delivery fall on
    // different days, so it is blank day by day and 23,090 for Jan-Oct 2024). Such a figure has no range of its own
    // to read: its periods are used as asked, like a figure that ignores dates.
    if (value.none) {
      const all = await executeDax(`EVALUATE ROW("__any", ${inRow(measure)})`, { signal, timeoutMs: 15000, maxRows: 1 });
      const v = all.rows?.[0]?.["[__any]"];
      if (v !== null && v !== undefined && v !== "" && Number(v) !== 0) value = { unknown: true, reason: "spans dates", source: "query" };
    }
    log(rid, "measure_coverage", { measure: measure.name, range: value.none ? "no data" : value.unknown ? `none of its own (${value.reason})` : `${value.from}..${value.to}`, ...(value.calendarWide ? { calendarWide: true } : {}) });
  } catch (e) {
    if (signal?.aborted) throw e;
    value = { unknown: true, reason: "query failed" };
    log(rid, "measure_coverage_failed", { measure: measure.name, kind: e.kind || "-", detail: String(e.detail || e.message || "").slice(0, 200) });
  }
  COVERAGE.set(key, { at: Date.now(), value });
  if (COVERAGE.size > 500) COVERAGE.delete(COVERAGE.keys().next().value);
  return value;
}

const day = d => relativePeriods.range(d, d);
const label = p => String(p.short || p.name || "").replace(/\s*\(.*\)$/, "") || relativePeriods.range(p.from, p.to);
const usable = c => c && !c.unknown && !c.none && !c.calendarWide;

// The question's periods again, counted from another last date (the same question, picked period or default).
function periodsAt(rel, question, picked, anchor) {
  // (3 Dec 2026) periods the AI read and code checked (period-ai.js) stay as checked: never re-read by the rules
  if (rel.ai) return null;
  const cal = calendar();
  if (rel.source === "picker" && picked) {
    const p = relativePeriods.fromRange(picked.from, picked.to, anchor, cal);
    return p ? { ...relativePeriods.compareWithPrevious(p, anchor, cal), source: "picker" } : null;
  }
  if (rel.source === "default") {
    const r = relativePeriods.parse("this month vs last month", anchor, cal);
    return r ? { ...r, implied: true, source: "default" } : null;
  }
  const r = relativePeriods.parse(question, anchor, cal);
  return r ? { ...r, ...(rel.implied ? { implied: true } : {}), ...(rel.source ? { source: rel.source } : {}) } : null;
}

// Where the question's periods should count back from, given the dates its measures have data for.
// Returns { rel: the periods moved (or null), covs: each measure's range, notes: [text] }.
//   - Moved only EARLIER than the report's latest date: when every measure asked about ends before it
//     (calls that stop in June). A measure with dates past it (a budget or target to December) never moves
//     "this month" into the future: said instead.
//   - With several measures, the latest end among them wins (the same periods whatever order they were
//     asked in); the measures with less data get notes (periodNotes).
// The caller rebuilds the plan from its state before the periods were applied (server.js finishPlan).
async function choosePeriods({ measures, rel, question, picked, signal, rid }) {
  const out = { rel: null, covs: [], notes: [] };
  measures = Array.isArray(measures) ? measures.filter(notFixed) : measures;   // (a target the viewer gave has no dates)
  if (!rel || !Array.isArray(measures) || !measures.length) return out;
  const ms = measures.slice(0, 4);
  out.covs = await Promise.all(ms.map(m => measureCoverage(m, { signal, rid })));
  const name = m => language.measureLabel(m.name);
  const reportRange = rng();
  const reportsOwn = ms.some(m => fromDataRange(m.name));
  // couldn't tell where a measure's data ends: said, not guessed
  ms.forEach((m, i) => {
    const c = out.covs[i];
    if (fromDataRange(m.name) || usable(c) || c?.none) return;
    if (c?.reason === "ignores dates") { out.notes.push(`${name(m)} doesn't follow the report's dates, so the period doesn't change it.`); return; }
    if (c?.reason === "as of today") { out.notes.push(`${name(m)} is worked out as of today (${require("./relative-periods").todayText()}), so the period may not change it.`); return; }
    const why = c?.calendarWide ? `${name(m)} has a value on every date of the date table` : `The available dates could not be checked: ${name(m)} has data for`;
    out.notes.push(`${why}, so the periods count back from the latest date with the report's main figures (${day(rel.anchor)}).`);
  });
  if (reportRange?.calendarWide) out.notes.push(`The latest date with data couldn't be told apart from the end of the report's calendar (${day(rel.anchor)}), so "this month" or "this year" may include dates with no data yet.`);
  ms.forEach((m, i) => {
    const c = out.covs[i];
    if (usable(c) && !fromDataRange(m.name) && c.to > rel.anchor) out.notes.push(`${name(m)} has figures up to ${day(c.to)}, past the latest actual data (${day(rel.anchor)}); the periods count back from ${day(rel.anchor)}.`);
  });
  if (reportsOwn) return out;
  const ends = out.covs.filter(usable).map(c => c.to).sort();
  const target = ends[ends.length - 1];
  if (!target || target >= rel.anchor) return out;
  const moved = periodsAt(rel, question, picked, target);
  const dates = r => (r.compare ? [r.compare.from, r.compare.to] : r.periods).map(p => `${p.from}..${p.to}`).join("|");
  // (periods named in the question, "2025", stay where they were: nothing to move or say)
  if (!moved || dates(moved) === dates(rel)) return out;
  const who = ms.filter((m, i) => usable(out.covs[i]) && out.covs[i].to === target).map(name).join(" and ");
  moved.scope = `${who} data ends on ${day(target)}, so the periods count back from that date${reportRange?.to ? ` (the report's main figures run to ${day(reportRange.to)})` : ""}.`;
  log(rid, "periods_moved_to_measure_data", { measures: ms.map(m => m.name).join(", "), from: rel.anchor, to: target });
  out.rel = moved;
  return out;
}

// Which of the periods have no data, or only part, for which measure; stop = the answer to give instead of a
// query when no period asked about has data for any measure (never other years instead).
function periodNotes({ measures, covs, rel, question }) {
  const out = { notes: [], stop: null };
  measures = Array.isArray(measures) ? measures.filter(notFixed) : measures;
  if (!rel || !Array.isArray(measures) || !measures.length) return out;
  const ms = measures.slice(0, 4);
  const name = m => language.measureLabel(m.name);
  const sides = rel.compare ? [rel.compare.from, rel.compare.to] : rel.periods.slice(0, 1);
  const empty = new Set();
  ms.forEach((m, i) => {
    const c = covs[i];
    if (c?.none) { out.notes.push(`${name(m)} has no data on any date in this report.`); sides.forEach(s => empty.add(`${i}|${s.from}`)); return; }
    if (!usable(c)) return;
    for (const s of sides) {
      if (s.to < c.from || s.from > c.to) { empty.add(`${i}|${s.from}`); out.notes.push(`${name(m)} has no data for ${label(s)}: its data runs from ${day(c.from)} to ${day(c.to)}.`); }
      else if (s.from < c.from) out.notes.push(`${name(m)} data starts on ${day(c.from)}, so ${label(s)} covers only ${relativePeriods.range(c.from, s.to)} for it.`);
      else if (s.to > c.to) out.notes.push(`${name(m)} data ends on ${day(c.to)}, so ${label(s)} covers only ${relativePeriods.range(s.from, c.to)} for it.`);
    }
  });
  const allKnown = ms.every((m, i) => usable(covs[i]) || covs[i]?.none);
  if (allKnown && ms.every((m, i) => sides.every(s => empty.has(`${i}|${s.from}`)))) {
    const ranges = ms.map((m, i) => (usable(covs[i]) ? `${name(m)} data runs from ${day(covs[i].from)} to ${day(covs[i].to)}` : `${name(m)} has no data on any date`)).join("; ");
    // (on the Service each viewer's dates are their own rows: "that your account can see", never "in this report"
    // when others may have data for it, audit 23 Oct 2026)
    const where = queryScope() ? "that your account can see" : "in this report";
    out.stop = `There is no ${ms.map(name).join(" or ")} data for ${sides.map(label).join(" or ")} ${where}, so there is nothing to ${sides.length > 1 ? "compare" : "show"} for ${sides.length > 1 ? "those periods" : "that period"}. ${ranges}.${/\b(19|20)\d{2}\b/.test(question) ? " I haven't used other years instead." : ""}`;
  }
  return out;
}
// For an answer with no period at all: a measure whose data covers much less time than the report's main
// figures (the second report's calls: May-Jun 2026 only) says so, so a total is not read as covering every year.
async function narrowCoverageNote(built, { signal, rid } = {}) {
  const r = rng();
  if (!built || !r || !Array.isArray(built.measures)) return "";
  const notes = [];
  // (2.2.52: the figures' ranges are read together, as choosePeriods does)
  const ms = built.measures.slice(0, 4).filter(m => !fromDataRange(m.name));
  const slow = m => Date.now() - (TOO_SLOW.get(keyOf(m)) || 0) < KEEP_MS && !COVERAGE.has(keyOf(m));
  const covs = await Promise.all(ms.map(m => (slow(m) ? null : measureCoverage(m, { signal, rid }).catch(e => {
    if (signal?.aborted && signal.reason?.kind === "too_slow") { if (TOO_SLOW.size > 500) TOO_SLOW.delete(TOO_SLOW.keys().next().value); TOO_SLOW.set(keyOf(m), Date.now()); }
    throw e;
  }))));
  for (const [i, m] of ms.entries()) {
    const c = covs[i];
    if (!usable(c)) continue;
    const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
    if (days(r.from, c.from) > 31 || days(c.to, r.to) > 31) notes.push(`${language.measureLabel(m.name)} data covers only ${relativePeriods.range(c.from, c.to)} (the report's main figures run from ${day(r.from)} to ${day(r.to)}).`);
  }
  return notes.join(" ");
}

// (a viewer signed out: what was read as them goes; null = everyone)
const forgetScope = scope => { for (const map of [COVERAGE, TOO_SLOW]) for (const k of [...map.keys()]) if (scope === null || k.startsWith(scope)) map.delete(k); };

module.exports = { measureCoverage, forgetScope, dateBehaviour, usesToday, choosePeriods, periodNotes, narrowCoverageNote, _reset: () => { COVERAGE.clear(); TOO_SLOW.clear(); } };
