"use strict";
// The picture of an answer (chart contract v2, see docs\CHART-CONTRACT.md), chosen by code from the result's
// shape and the plan - never by the AI, never with a value that is not in the returned rows.
//
//   one value / a few values            -> KPI tiles (with the change when two periods are compared)
//   actual vs a real target (one value) -> gauge
//   a breakdown by one column           -> bar (the visual may draw a donut when it is a share of a whole)
//   a trend over time                   -> line; running total / YTD / MTD -> area
//   change by member                    -> diverging bars
//   time x one other column             -> stacked columns (amounts that add up, none negative: each period's
//                                          whole split into its members); else ribbon (2..8 members);
//                                          1 member -> line; 1 period -> bar
//   two time columns (year x month)     -> a line per year
//   2..3 non-time columns               -> decomposition tree (amounts that add up), else bars of the combinations
//   first..last date per member         -> gantt
// Lists of members with no value, single dates and the time x several-columns mix get no chart; every
// "no chart" comes back with a reason so the log says why.
//
// decide() returns { chart, reason }: reason is null when a chart was made.

const CHART_ITEMS = 300;      // bars / tasks sent for the visual to page through
const RIBBON_MEMBERS = 8;
const COLUMN_MEMBERS = 8;     // segments per column, "Other" included
const RIBBON_PERIODS = 24;    // the latest ones, when there are more
const LINE_SERIES = 8;
const TREE_LEVELS = 3;
// Amounts whose rows do not add up to a total (counts of different customers, averages, rates).
const NON_ADDITIVE = /distinct|unique|different|average|\bavg\b|ratio|\brate\b|\bper\b/i;

// ---------------------------------------------------------------- pure builders (unit-tested on their own)
// "2024-01-05", "2024-01-05T00:00:00" -> "2024-01-05"; anything else (or an impossible date) -> null.
function isoDate(v) {
  const m = String(v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/);
  if (!m) return null;
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d ? d : null;
}

// Gantt: one bar per member from its start to its end date. Rows with a missing or reversed range are
// dropped and counted; null when no row has a usable range.
function ganttSpec({ title, tasks, total = null, max = CHART_ITEMS }) {
  const ok = [];
  let dropped = 0;
  for (const t of tasks || []) {
    const start = isoDate(t.start), end = isoDate(t.end);
    if (!start || !end || start > end) { dropped++; continue; }
    ok.push({ label: String(t.label), start, end, ...(t.group !== undefined && t.group !== null ? { group: String(t.group) } : {}) });
  }
  if (!ok.length) return null;
  const spec = { type: "gantt", title, tasks: ok.slice(0, max) };
  if (dropped) spec.dropped = dropped;
  // members beyond the ones sent (the 300 cap, or rows the query cut off), so the visual can say "of N"
  if (total !== null && total > spec.tasks.length + dropped) spec.total = total;
  return spec;
}

// Gauge: an actual value against a real target. Null when there is no positive target or the actual is
// not a value a 0-based dial can show (negative).
function gaugeSpec({ title = "", label, value, display, full, target, unit = "number" }) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  if (!target || typeof target.value !== "number" || !Number.isFinite(target.value) || target.value <= 0) return null;
  const spec = { type: "gauge", title, label, value, display, ...(full && full !== display ? { full } : {}),
    target: { value: target.value, display: target.display, ...(target.full && target.full !== target.display ? { full: target.full } : {}), ...(target.label ? { label: target.label } : {}) },
    min: 0, unit };
  return spec;
}

// A member as shown: a date from the model ("2026-01-03T00:00:00", as Power BI sends dates) reads "3 Jan 2026".
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function memberText(x) {
  const s = String(x);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.0+)?Z?)?$/);
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${Number(m[3])} ${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}` : s;
}

// The periods in time order: by the first date of each period when the rows carry it ([__period]),
// else in the order the rows came in (the query sorts them by period). Rows with no period (sales whose
// date isn't in the report's calendar: "(no month)") are not a point in time, so they are left out of
// time charts; the answer says how much they are.
function periodOrder(rows, periodOf) {
  const order = [], first = new Map();
  for (const r of rows) {
    const p = periodOf(r);
    if (first.has(p) || /^\(no [^)]*\)$|^Without a date$/.test(String(p))) continue;
    first.set(p, r["[__period]"]);
    order.push(p);
  }
  const ts = order.map(p => { const d = isoDate(first.get(p)); return d ? Date.parse(`${d}T00:00:00Z`) : NaN; });
  if (!ts.every(Number.isFinite)) return order;
  return order.map((p, i) => ({ p, t: ts[i], i })).sort((a, b) => a.t - b.t || a.i - b.i).map(x => x.p);
}

// Ribbon: how 2..8 members rank across >= 2 ordered periods. cells: [{ period, member, value }].
// More members than fit: the top ones by total (or by average for amounts that do not add up).
function ribbonSpec({ title, unit, periods, cells, display, additive, maxMembers = RIBBON_MEMBERS, maxPeriods = RIBBON_PERIODS }) {
  const shownPeriods = periods.slice(-maxPeriods);
  if (shownPeriods.length < 2) return null;
  const inShown = new Set(shownPeriods);
  const byMember = new Map();
  for (const c of cells) {
    if (!inShown.has(c.period)) continue;
    if (!byMember.has(c.member)) byMember.set(c.member, new Map());
    if (c.value !== null && c.value !== undefined && Number.isFinite(c.value)) byMember.get(c.member).set(c.period, c.value);
  }
  const members = [...byMember.entries()].filter(([, m]) => m.size > 0).map(([name, m], i) => {
    const vals = [...m.values()];
    const sum = vals.reduce((t, x) => t + x, 0);
    return { name, m, i, score: additive ? sum : sum / vals.length };
  });
  if (members.length < 2) return null;
  const top = [...members].sort((a, b) => b.score - a.score || a.i - b.i).slice(0, maxMembers);
  const series = top.map(x => ({ name: x.name, values: shownPeriods.map(p => (x.m.has(p) ? x.m.get(p) : null)),
    displays: shownPeriods.map(p => (x.m.has(p) ? display(x.m.get(p)) : "–")) }));
  return { spec: { type: "ribbon", title, unit, periods: shownPeriods, series }, reducedMembers: members.length > top.length ? members.length : 0, reducedPeriods: periods.length > shownPeriods.length };
}

// Stacked columns: one column per period, split into the members of one other column (the parts of that
// period's whole). Members are in the same order (biggest overall at the bottom) in every column, so each keeps
// its place and its colour. More members than fit: the biggest by total, and the rest added up into one
// "Other" segment (only amounts that add up come here, so the sum is that period's real remainder).
// cells: [{ period, member, value }]. A negative value is not a part of a whole: null (no stacked columns).
function columnSpec({ title, unit, periods, cells, display, otherLabel = n => `Other (${n})`, maxMembers = COLUMN_MEMBERS, maxPeriods = RIBBON_PERIODS }) {
  const shown = periods.slice(-maxPeriods);
  if (shown.length < 2) return null;
  const inShown = new Set(shown);
  const byMember = new Map();
  for (const c of cells) {
    if (!inShown.has(c.period) || c.value === null || c.value === undefined || !Number.isFinite(c.value)) continue;
    if (c.value < 0) return null;
    if (!byMember.has(c.member)) byMember.set(c.member, new Map());
    const m = byMember.get(c.member);
    m.set(c.period, (m.get(c.period) || 0) + c.value);
  }
  const members = [...byMember.entries()].map(([name, m], i) => ({ name, m, i, total: [...m.values()].reduce((t, x) => t + x, 0) }))
    .filter(x => x.total > 0).sort((a, b) => b.total - a.total || a.i - b.i);
  if (members.length < 2) return null;
  const top = members.length <= maxMembers ? members : members.slice(0, maxMembers - 1);
  const rest = members.slice(top.length);
  const series = top.map(x => {
    const values = shown.map(p => (x.m.has(p) ? x.m.get(p) : null));
    return { name: x.name, values, displays: values.map(v => (v === null ? "–" : display(v))) };
  });
  if (rest.length) {
    const values = shown.map(p => { const vs = rest.filter(x => x.m.has(p)).map(x => x.m.get(p)); return vs.length ? vs.reduce((t, x) => t + x, 0) : null; });
    series.push({ name: otherLabel(rest.length), other: true, members: rest.length, values, displays: values.map(v => (v === null ? "–" : display(v))) });
  }
  const totals = shown.map((p, j) => { const vs = series.map(s => s.values[j]).filter(v => v !== null); return vs.length ? vs.reduce((t, x) => t + x, 0) : null; });
  return { spec: { type: "column", title, unit, stacked: true, periods: shown, series, totals: { values: totals, displays: totals.map(t => (t === null ? "–" : display(t))) } },
    others: rest.length, reducedPeriods: periods.length > shown.length };
}

// Decomposition tree from the returned rows only: parents are the sums of their children (so only for
// amounts that add up). rows: [{ path: [top, ..., leaf], value }]. Children sorted biggest first.
function treeSpec({ title, unit, measure, levels, rows, format, total, partial = null }) {
  const root = new Map();
  let sum = 0, any = false;
  for (const r of rows) {
    if (r.value === null || r.value === undefined || !Number.isFinite(r.value)) continue;
    any = true; sum += r.value;
    let level = root, node = null;
    for (const name of r.path) {
      if (!level.has(name)) level.set(name, { label: name, value: 0, kids: new Map() });
      node = level.get(name);
      node.value += r.value;
      level = node.kids;
    }
  }
  if (!any) return null;
  const out = level => [...level.values()].sort((a, b) => b.value - a.value || String(a.label).localeCompare(String(b.label))).map(n => {
    const f = format(n.value);
    const kids = out(n.kids);
    return { label: n.label, value: n.value, display: f.display, ...(f.full && f.full !== f.display ? { full: f.full } : {}), ...(kids.length ? { children: kids } : {}) };
  });
  const t = total && Number.isFinite(total.value) ? total.value : sum;
  const tf = format(t);
  const spec = { type: "tree", title, unit, measure, total: { value: t, display: tf.display, ...(tf.full && tf.full !== tf.display ? { full: tf.full } : {}) }, levels, root: out(root) };
  if (partial) spec.partial = partial;
  return spec;
}

// Waterfall: a start level, the changes that move it, and the end level (or, with no start, the parts that
// build a total from zero). Every bar is a value from the rows or a verified total; nothing is estimated.
//   start / end: { label, value } or null; steps: [{ label, value }] (the changes, in the order given)
//   fold: keep the biggest changes (by size), the rest added up into one "Other" step
//   restFromTotals: rows are only some members (top N): "Other" is what the verified totals leave over
// The bars must reconcile (start + changes = end) or there is no waterfall (null): a measure whose
// members do not add up to its total (distinct counts, rates) cannot be split into changes.
const WATERFALL_STEPS = 12;
// the chart types a question may ask for by name (chart-request.js); "table" is the list view
const CHART_TYPE_REQUESTS = ["donut", "ribbon", "gantt", "waterfall", "gauge", "line", "area", "bar", "column", "tree", "kpi"];
function waterfallSpec({ title, unit, start = null, steps, end = null, display, signed, fold = true, maxSteps = WATERFALL_STEPS, otherLabel = n => `Other (${n})`, restFromTotals = false, restLabel = "All others" }) {
  const real = (steps || []).filter(s => s && typeof s.value === "number" && Number.isFinite(s.value));
  if (!real.length) return null;
  const okLevel = x => !x || (typeof x.value === "number" && Number.isFinite(x.value));
  if (!okLevel(start) || !okLevel(end)) return null;
  let shown = real, rest = [];
  if (fold && real.length > maxSteps) {
    const bySize = [...real].map((s, i) => ({ s, i })).sort((a, b) => Math.abs(b.s.value) - Math.abs(a.s.value) || a.i - b.i);
    const keep = new Set(bySize.slice(0, maxSteps - 1).map(x => x.i));
    shown = real.filter((_, i) => keep.has(i));
    rest = real.filter((_, i) => !keep.has(i));
  }
  const sum = list => list.reduce((t, s) => t + s.value, 0);
  const base = start ? start.value : 0;
  // How close "adds up" must be: rounding only. Measured against the changes (not the levels: a distinct
  // count of 10,000 customers whose area changes add to +80 while the total moved +40 must not pass).
  // The same rule is in the visual (waterfallLevels in charts.ts).
  const tol = waterfallTolerance(base, end ? end.value : 0, real.map(s => s.value));
  const close = (a, b) => Math.abs(a - b) <= tol;
  const steps2 = shown.map(s => ({ label: String(s.label), value: s.value, display: signed(s.value), kind: "delta" }));
  if (restFromTotals) {
    if (!end) return null;
    const left = end.value - base - sum(shown) - sum(rest);
    if (rest.length || !close(left, 0)) steps2.push({ label: restLabel, value: left + sum(rest), display: signed(left + sum(rest)), kind: "delta", other: true });
  } else {
    if (rest.length) steps2.push({ label: otherLabel(rest.length), value: sum(rest), display: signed(sum(rest)), kind: "delta", other: true });
    if (end && !close(base + sum(real), end.value)) return null;   // the changes do not add up to the end level
  }
  const items = [];
  if (start) items.push({ label: String(start.label), value: start.value, display: display(start.value), kind: "total" });
  items.push(...steps2);
  const last = end ? end.value : base + steps2.reduce((t, s) => t + s.value, 0);
  items.push({ label: end ? String(end.label) : "Total", value: last, display: display(last), kind: "total" });
  return { spec: { type: "waterfall", title, unit, items }, others: rest.length };
}

function waterfallTolerance(start, end, deltas) {
  const moved = deltas.reduce((t, x) => t + Math.abs(x), 0);
  return Math.max(1e-9, Math.max(Math.abs(start), Math.abs(end)) * 1e-6, moved * 0.001);
}

// A v2 chart for a visual that only draws some types (it says which; older visuals draw kpi/bar/line/diverging):
// the nearest older picture of the same values, or null (the text answer stands). Nothing is invented.
const V1_TYPES = ["kpi", "bar", "line", "diverging"];
function fitChart(chart, supported = V1_TYPES) {
  if (!chart || !Array.isArray(supported) || supported.includes(chart.type)) return chart || null;
  const can = t => supported.includes(t);
  if (chart.type === "area" && can("line")) { const { stacked, ...rest } = chart; void stacked; return { ...rest, type: "line" }; }
  if (chart.type === "gauge" && can("kpi")) {
    const t = chart.target;
    return { type: "kpi", title: chart.title || "", tiles: [{ label: chart.label, value: chart.display, ...(chart.full ? { full: chart.full } : {}), ...(t ? { sub: `${t.label || "Target"} ${t.display}` } : {}), meter: Math.max(0, Math.min(1, t ? chart.value / t.value : chart.value)) }] };
  }
  if (chart.type === "ribbon" && can("line")) {
    return { type: "line", title: chart.title, unit: chart.unit, series: chart.series.map((s, i) => ({ name: s.name, emphasis: i === 0, points: chart.periods.map((p, j) => ({ label: p, value: s.values[j], display: s.displays[j] })) })) };
  }
  if (chart.type === "column") {
    // one series (the columns of one breakdown, asked for by name): the same values as bars
    if (chart.series.length === 1 && can("bar")) return { type: "bar", title: chart.title, unit: chart.unit, items: chart.periods.map((p, j) => ({ label: p, value: chart.series[0].values[j], display: chart.series[0].displays[j] })).filter(x => x.value !== null), whole: null };
    const own = chart.series.filter(x => !x.other);   // (a ribbon ranks members: "Other" is not one)
    if (can("ribbon") && own.length >= 2) return { type: "ribbon", title: chart.title, unit: chart.unit, periods: chart.periods, series: own.map(({ name, values, displays }) => ({ name, values, displays })) };
    if (can("line")) return { type: "line", title: chart.title, unit: chart.unit, series: chart.series.map((x, i) => ({ name: x.name, emphasis: !x.other && i === 0, points: chart.periods.map((p, j) => ({ label: p, value: x.values[j], display: x.displays[j] })) })) };
    return null;
  }
  if (chart.type === "tree" && can("bar")) {
    return { type: "bar", title: `${chart.measure} by ${chart.levels[0]}`, unit: chart.unit, items: chart.root.map(n => ({ label: n.label, value: n.value, display: n.display, ...(n.full ? { full: n.full } : {}) })), whole: null, total: chart.root.length };
  }
  // a waterfall's changes, as bars up / down from zero (the start and end levels are in the text)
  if (chart.type === "waterfall" && can("diverging")) {
    const items = chart.items.filter(x => x.kind === "delta").map(x => ({ label: x.label, value: x.value, display: x.display }));
    return items.length ? { type: "diverging", title: chart.title, unit: chart.unit, items, total: items.length } : null;
  }
  return null;
}

// ---------------------------------------------------------------- the decision
// h: the explainer's wording and number helpers (explain.js), so a chart says what the text says.
function createChartDecider(h) {
  const { num, fmtVal, compact, isRate, changeText, pctOf, ratioText, ordinal, calcLabel, dateOnly, lc, cap, columnNoun, dateTable, measureLabel, plural } = h;
  const memberLabel = typeof h.memberLabel === "function" ? h.memberLabel : () => null;
  const none = reason => ({ chart: null, reason });
  const made = chart => (chart ? { chart, reason: null } : { chart: null, reason: "no values to draw" });

  // The chart for an answer. requested: a chart type the question named (chart-request.js); it is drawn
  // when the answer's data can make it correctly, else the usual chart stays and the result says why.
  function decide(args) {
    const d = decideDefault(args);
    if (!args.requested) return d;
    try { return honour(args.requested, args, d); }
    catch (e) { return { ...d, request: { type: args.requested, honoured: false, why: `that chart could not be made (${e.message})` } }; }
  }

  function decideDefault({ built: rawBuilt, rows, summary, truncated }) {
    if (!rawBuilt) return none("no plan");
    if (!rows || !rows.length) return none("no rows");
    const built = { ...rawBuilt, groupBy: rawBuilt.groupBy || [], measures: (rawBuilt.measures || []).map(m => ({ ...m, modelName: m.modelName || m.name, name: measureLabel(m.modelName || m.name) })) };
    if (!built.measures.length) return none("no measure");
    if (built.blankInclusive) return none("a list of members with no value");
    if (built.outputKind === "datepoint") return datePoint(built, rows, summary);
    if (built.outputKind === "scalar") return scalar(built, rows);
    if (built.groupBy.length === 1) return oneColumn(built, rows, summary, truncated);
    return severalColumns(built, rows, summary, truncated);
  }

  // shared bits for one answer
  function ctx(built, rows, summary) {
    const key = alias => `[${alias}]`;
    const v = (r, alias) => num(r[key(alias)]);
    const unit = m => (isRate(m) ? "percent" : "number");
    const keyOf = g => `${g.table}[${g.name}]`;
    const one = (r, g) => { const x = r[keyOf(g)]; return x === null || x === undefined || x === "" ? (dateTable && g.table === dateTable.table ? "Without a date" : `(no ${columnNoun(g)})`) : (memberLabel(g, x) ?? memberText(x)); };
    const label = r => built.groupBy.map(g => one(r, g)).join(" / ");
    // (2.2.51) a day of the week ("Day Name", "Is Weekend") is a list, not a time line
    const isTime = g => Boolean(dateTable) && g.table === dateTable.table && !/\b(day\s*name|week\s*day|weekday|day\s*of\s*(the\s*)?week|is\s*weekend|month\s*name|short\s*month)\b/i.test(String(g.name || ""));
    const count = num(summary?.["[__n]"]) ?? rows.length;
    const item = (r, alias, m) => { const x = v(r, alias); return x === null ? null : { label: label(r), value: x, display: compact(m, x), full: fmtVal(m, x) }; };
    const items = (alias, m, list = rows) => list.slice(0, CHART_ITEMS).map(r => item(r, alias, m)).filter(Boolean);
    const noun = built.groupBy.map(g => columnNoun(g)).join("/");
    return { key, v, unit, keyOf, one, label, isTime, count, item, items, noun };
  }

  // Rows add up to the total: checked against the totals query when every row is here, else by the name.
  function additive(m, rows, summary, complete, v) {
    if (isRate(m)) return false;
    const t = num(summary?.[`[${m.alias}]`]);
    if (complete && t !== null) {
      const vals = rows.map(r => v(r, m.alias)).filter(x => x !== null);
      return Math.abs(vals.reduce((s, x) => s + x, 0) - t) <= Math.max(Math.abs(t) * 0.005, 1e-9);
    }
    return !NON_ADDITIVE.test(m.modelName || m.name);
  }

  // A line over ordered periods; fewer than 3 points read better as ordered bars.
  function trend(title, m, pointsIn, unit) {
    const points = pointsIn.map(p => ({ label: p.label, value: p.value, display: p.value === null ? "–" : fmtVal(m, p.value) }));
    const real = points.filter(p => p.value !== null);
    if (!real.length) return null;
    if (real.length < 3) return { type: "bar", title, unit, items: real, ordered: true };
    return { type: "line", title, unit, series: [{ name: m.name, emphasis: true, points }] };
  }

  // ---- a chart the question asked for
  // Made from the same rows as the usual chart, only when its shape fits the answer: the type's data
  // needs (an ordered time axis, parts of one whole, a target, start and end dates...) are checked here,
  // never assumed. Not possible: the usual chart stays and `why` says what the asked type needs.
  const NEEDS = {
    line: "a line chart needs values over time (for example \"monthly sales\")",
    area: "an area chart needs values over time (for example \"monthly sales\")",
    ribbon: "a ribbon chart shows how members' ranks change over time, so it needs a time breakdown and one other breakdown (for example \"monthly sales by area\")",
    gantt: "a timeline (Gantt chart) needs a start and an end date for each row (for example \"first and last sale date by area\")",
    gauge: "a gauge needs one actual value and its target (for example \"sales vs target this month\"), or one percentage between 0% and 100% (for example a rate)",
    tree: "a decomposition tree needs two or three breakdowns of an amount that adds up (for example \"sales by area and route\")",
    kpi: "number cards show one total or a few totals, not a breakdown",
    donut: "a donut shows the parts of one whole, so it needs one breakdown of an amount that adds up, with no negative values",
    column: "stacked columns need amounts that add up, with no negative values",
    bar: "bars need a breakdown (for example \"sales by area\")",
    waterfall: "a waterfall needs changes that add up to a total: a change between two periods by member, a breakdown of an amount that adds up, or values over time"
  };
  function honour(type, args, current) {
    const asked = { type, honoured: true };
    const ok = chart => ({ chart, reason: null, request: asked });
    const no = why => ({ ...current, request: { type, honoured: false, why } });
    const cur = current.chart;
    // bars asked for: never a donut (the visual may draw a bar spec that is a whole as one)
    if (type === "bar" && cur && cur.type === "bar") { const { prefer, ...rest } = cur; void prefer; return ok({ ...rest, whole: null }); }
    if (cur && cur.type === type) return { ...current, request: asked };
    if (type === "table") return { ...current, request: asked };   // the list view (the visual opens it)
    if (!CHART_TYPE_REQUESTS.includes(type)) return no(`the chart type ${type} is not supported`);
    const { built: rawBuilt, rows, summary, truncated } = args;
    if (!rawBuilt || !rows || !rows.length) return no("there are no values to draw");
    const built = { ...rawBuilt, groupBy: rawBuilt.groupBy || [], measures: (rawBuilt.measures || []).map(m => ({ ...m, modelName: m.modelName || m.name, name: measureLabel(m.modelName || m.name) })) };
    if (!built.measures.length) return no("there is no measure to draw");
    const cx = ctx(built, rows, summary);
    const { v, unit, label, isTime, count, one } = cx;
    const m0 = built.measures[0];
    const timeCols = built.groupBy.filter(isTime), otherCols = built.groupBy.filter(g => !isTime(g));
    const partial = Boolean(truncated) || Boolean(built.topN) || rows.length < count;
    const ordered = built.sort?.kind === "period";
    const signed = signedOf(m0);
    const plain = !built.calc && !built.compare && built.outputKind === "table";
    // the series over time this answer already has (a trend, or a line per member), or null
    const timeSeries = () => {
      if (!cur) return null;
      if (cur.type === "line" || cur.type === "area") return cur.series;
      if (cur.type === "bar" && cur.ordered) return [{ name: m0.name, emphasis: true, points: cur.items }];
      if (cur.type === "ribbon" || cur.type === "column") return cur.series.map((x, i) => ({ name: x.name, emphasis: !x.other && i === 0, points: cur.periods.map((p, j) => ({ label: p, value: x.values[j], display: x.displays[j] })) }));
      return null;
    };
    // why time x one other column can't be drawn from this answer (null: it can, or it isn't that shape)
    const gridWhy = () => (plain && timeCols.length === 1 && otherCols.length === 1
      ? (!ordered ? "the periods are sorted by value, not in time order" : partial ? "not every row of the answer came back, so some periods would miss members" : null) : null);
    // time x one other column, in time order, every row here
    const grid = () => {
      if (!plain || timeCols.length !== 1 || otherCols.length !== 1 || !ordered || partial) return null;
      const tg = timeCols[0], og = otherCols[0];
      return { tg, og, periods: periodOrder(rows, r => one(r, tg)), cells: rows.map(r => ({ period: one(r, tg), member: one(r, og), value: v(r, m0.alias) })) };
    };

    switch (type) {
      case "line": case "area": {
        const series = timeSeries();
        if (!series || !series.length || Math.max(...series.map(s => s.points.length)) < 2) return no(NEEDS[type]);
        const stacked = type === "area" && cur.type === "column" && !cur.series.some(x => x.other);
        return ok({ type, title: (cur.title || `${m0.name} by ${cx.noun}`).replace(", split by ", ", by "), unit: cur.unit || unit(m0), ...(type === "area" ? { stacked } : {}), series: series.map(s => ({ ...s, points: s.points.map(p => ({ label: p.label, value: p.value ?? null, display: p.display ?? "–" })) })) });
      }
      case "ribbon": {
        const g = grid();
        if (!g) return no(gridWhy() || NEEDS.ribbon);
        const res = ribbonSpec({ title: "", unit: unit(m0), periods: g.periods, cells: g.cells, display: x => compact(m0, x), additive: additive(m0, rows, summary, true, v) });
        if (!res) return no("a ribbon chart needs at least two members with values in at least two periods");
        const tNoun = columnNoun(g.tg), oNoun = columnNoun(g.og);
        const bits = [`${m0.name} by ${oNoun} and ${tNoun}, ranked`];
        if (res.reducedMembers) bits.push(`top ${res.spec.series.length} ${plural(oNoun, res.spec.series.length)} of ${res.reducedMembers}`);
        if (res.reducedPeriods) bits.push(`last ${res.spec.periods.length} ${plural(tNoun, res.spec.periods.length)}`);
        res.spec.title = bits.join(", ");
        res.spec.measure = m0.name;
        return ok(res.spec);
      }
      case "column": {
        const g = grid();
        if (g) {
          if (!additive(m0, rows, summary, true, v) || g.cells.some(x => x.value !== null && x.value < 0)) return no(NEEDS.column);
          const col = columnSpec({ title: `${m0.name} by ${columnNoun(g.tg)}, split by ${columnNoun(g.og)}`, unit: unit(m0), periods: g.periods, cells: g.cells, display: x => compact(m0, x), otherLabel: n => `Other ${plural(columnNoun(g.og), n)} (${n})` });
          return col ? ok(col.spec) : no(NEEDS.column);
        }
        const gw = gridWhy();
        if (gw) return no(gw);
        // one breakdown: one column per member (time in order; others biggest first, up to 24)
        if (!plain || built.groupBy.length !== 1) return no("columns need one breakdown, or a time breakdown split by one other column");
        const time = isTime(built.groupBy[0]);
        let list = rows.map(r => ({ p: label(r), value: v(r, m0.alias) })).filter(x => x.value !== null);
        if (list.some(x => x.value < 0)) return no(NEEDS.column);
        if (!time) list = [...list].sort((a, b) => b.value - a.value);
        const shown = time ? list.slice(-24) : list.slice(0, 24);
        if (shown.length < 2) return no("columns need at least two values");
        const noun = columnNoun(built.groupBy[0]);
        const values = shown.map(x => x.value);
        const more = list.length > shown.length || rows.length < count ? `, ${time ? "last" : "top"} ${shown.length} of ${Math.max(list.length, count)}` : "";
        return ok({ type: "column", title: `${m0.name} by ${noun}${more}`, unit: unit(m0), periods: shown.map(x => x.p),
          series: [{ name: m0.name, values, displays: values.map(x => compact(m0, x)) }], totals: { values, displays: values.map(x => compact(m0, x)) } });
      }
      case "bar": {
        const series = timeSeries();
        if (cur && cur.type === "diverging") return ok({ ...cur, type: "bar" });
        if (cur && cur.type === "tree") return ok(fitChart(cur, ["bar"]));
        if (cur && cur.type === "line" && series && series.length === 1) return ok({ type: "bar", title: cur.title, unit: cur.unit, items: series[0].points.filter(p => p.value !== null), ordered: true });
        if (cur && cur.type === "waterfall") return ok({ type: "bar", title: cur.title, unit: cur.unit, items: cur.items.filter(x => x.kind === "delta").map(x => ({ label: x.label, value: x.value, display: x.display })) });
        return no(NEEDS.bar);
      }
      case "donut": {
        if (cur && cur.type === "bar" && cur.prefer === "pie" && cur.whole) return ok(cur);
        if (!plain || built.groupBy.length !== 1 || isRate(m0)) return no(NEEDS.donut);
        const its = cx.items(m0.alias, m0);
        if (its.length < 2 || its.some(x => x.value < 0)) return no(NEEDS.donut);
        const t = num(summary?.[`[${m0.alias}]`]);
        const sum = its.reduce((s, x) => s + x.value, 0);
        // every member here: their sum must be the total (an amount that adds up); only some (top N):
        // the rest of the whole comes from the verified total, so the slices are true shares of it
        // (no total to check against: the name must say it adds up; an average or a rate never does)
        const whole = !partial ? (t === null ? (!NON_ADDITIVE.test(m0.modelName || m0.name) ? { rest: 0 } : null) : Math.abs(sum - t) <= Math.max(Math.abs(t) * 0.005, 1e-9) ? { rest: 0 } : null)
          : t !== null && t > 0 && !NON_ADDITIVE.test(m0.modelName || m0.name) && sum <= t * 1.005 ? { rest: Math.max(0, 1 - sum / t), restLabel: `All other ${plural(cx.noun, 2)}` } : null;
        if (!whole || sum <= 0) return no(NEEDS.donut);
        const base = partial ? t : sum;
        return ok({ type: "bar", title: `${m0.name} by ${cx.noun}`, unit: unit(m0), prefer: "pie", whole,
          items: its.map(x => ({ ...x, share: x.value / base })), total: count });
      }
      case "waterfall": {
        if (built.compare && built.groupBy.length) {
          const w = changeWaterfall(built, rows, summary, truncated);
          return w ? ok(w) : no("the changes by member don't add up to the change in the total, so they can't be shown as a waterfall");
        }
        if (built.compare && built.outputKind === "scalar") {
          const r = rows[0], a = v(r, m0.prevAlias), b = v(r, m0.alias);
          if (a === null || b === null) return no("one of the two periods has no value");
          const res = waterfallSpec({ title: `${m0.name}, ${dateOnly(built.compare.from)} to ${dateOnly(built.compare.to)}`, unit: unit(m0),
            start: { label: dateOnly(built.compare.from), value: a }, end: { label: dateOnly(built.compare.to), value: b }, steps: [{ label: "Change", value: b - a }],
            display: x => compact(m0, x), signed });
          return res ? ok(res.spec) : no(NEEDS.waterfall);
        }
        if (!plain || built.groupBy.length !== 1 || isRate(m0)) return no(NEEDS.waterfall);
        const g0 = built.groupBy[0];
        const vals = rows.map(r => ({ label: label(r), value: v(r, m0.alias) })).filter(x => x.value !== null);
        if (vals.length < 2) return no(NEEDS.waterfall);
        if (isTime(g0)) {
          // over time: the first period's value, each period's change from the one before, the last value
          if (!ordered || partial) return no("a waterfall over time needs every period in time order");
          // a period with no value between two that have one: its change can't be told apart from the next
          const all = rows.map(r => v(r, m0.alias));
          const first = all.findIndex(x => x !== null), last = all.length - 1 - [...all].reverse().findIndex(x => x !== null);
          if (all.slice(first, last + 1).some(x => x === null)) return no("a waterfall over time needs a value in every period, and some periods have none");
          const shown = vals.slice(-24);
          const steps = shown.slice(1).map((x, i) => ({ label: x.label, value: x.value - shown[i].value }));
          const res = waterfallSpec({ title: `${m0.name}: change from ${columnNoun(g0)} to ${columnNoun(g0)}, ${shown[0].label} to ${shown[shown.length - 1].label}`, unit: unit(m0),
            start: { label: `Start: ${shown[0].label}`, value: shown[0].value }, end: { label: `End: ${shown[shown.length - 1].label}`, value: shown[shown.length - 1].value }, steps,
            display: x => compact(m0, x), signed, fold: false });
          return res ? ok(res.spec) : no(NEEDS.waterfall);
        }
        // a breakdown: each member's part, building the total from zero (only for amounts that add up)
        const t = num(summary?.[`[${m0.alias}]`]);
        if (!additive(m0, rows, summary, !partial, v) || t === null) return no(NEEDS.waterfall);
        if (partial && vals.every(x => x.value >= 0) && vals.reduce((s2, x) => s2 + x.value, 0) > t + Math.abs(t) * 1e-6) return no(`${lc(m0)} doesn't add up across its members, so it can't be split into parts of the total`);
        const res = waterfallSpec({ title: `${m0.name} by ${cx.noun}, adding up to the total`, unit: unit(m0), start: null, end: { label: `Total ${lc(m0)}`, value: t },
          steps: vals, display: x => compact(m0, x), signed: x => compact(m0, x), otherLabel: n => `Other ${plural(cx.noun, n)} (${n})`,
          restFromTotals: partial, restLabel: `All other ${plural(cx.noun, 2)}` });
        return res ? ok(res.spec) : no(NEEDS.waterfall);
      }
      case "gauge": {
        const c = built.calc;
        // one percentage on its own (a rate such as a strike rate): a dial from 0% to 100%, no target invented
        // (docs\CHART-CONTRACT.md: "or the value is a bounded share 0..1")
        if (built.outputKind === "scalar" && !built.compare && !(c && c.type === "variance") && built.measures.length === 1 && unit(m0) === "percent") {
          const a = v(rows[0], m0.alias);
          if (a === null || a < 0 || a > 1) return no(`${lc(m0)} is ${a === null ? "blank" : fmtVal(m0, a)}, outside 0% to 100%, so it can't be shown on a 0–100% gauge`);
          return ok({ type: "gauge", title: m0.name, label: m0.name, value: a, display: compact(m0, a), ...(fmtVal(m0, a) !== compact(m0, a) ? { full: fmtVal(m0, a) } : {}), min: 0, max: 1, unit: "percent" });
        }
        if (built.outputKind !== "scalar" || !c || c.type !== "variance" || !built.measures[1]) return no(NEEDS.gauge);
        const r = rows[0], a = v(r, m0.alias), m1 = built.measures[1], b = v(r, m1.alias);
        const g = gaugeSpec({ title: `${m0.name} vs ${lc(m1)}`, label: m0.name, value: a, display: compact(m0, a ?? 0), full: a === null ? "" : fmtVal(m0, a),
          target: { value: b, display: b === null ? "" : compact(m1, b), full: b === null ? "" : fmtVal(m1, b), label: cap(lc(m1)) }, unit: unit(m0) });
        return g ? ok(g) : no("the gauge needs a positive target and an actual value that is not negative");
      }
      case "tree": {
        if (!plain || timeCols.length || otherCols.length < 2 || otherCols.length > TREE_LEVELS) return no(NEEDS.tree);
        return no(`${NEEDS.tree}; ${m0.name} doesn't add up across its members`);
      }
      case "kpi": {
        if (built.outputKind !== "scalar") return no(NEEDS.kpi);
        if (cur && cur.type === "gauge") return ok(fitChart(cur, ["kpi"]));
        return no("there is no single total in this answer to show as a number card");
      }
      case "gantt": return no(NEEDS.gantt);
      default: return no(`the chart type ${type} is not supported`);
    }
  }

  // ---- first / last date
  function datePoint(built, rows, summary) {
    if (built.datePoint !== "range") return none("single dates (first / last) are listed, not drawn");
    if (!built.groupBy.length) return none("one date range for the whole selection: the text says it");
    const { label, one, count } = ctx(built, rows, summary);
    const m0 = built.measures[0];
    const two = built.groupBy.length === 2;
    // two columns ("by route and area"): a bar per member of the finer one, coloured by the coarser one
    // (fewer members), whichever order the question named them in
    const distinct = g => new Set(rows.map(r => one(r, g))).size;
    const [coarse, fine] = two && distinct(built.groupBy[1]) < distinct(built.groupBy[0]) ? [built.groupBy[1], built.groupBy[0]] : built.groupBy;
    const tasks = rows.map(r => ({ label: two ? one(r, fine) : label(r), group: two ? one(r, coarse) : undefined, start: r["[__first]"], end: r["[__last]"] }));
    const noun = built.groupBy.map(g => columnNoun(g)).join("/");
    const spec = ganttSpec({ title: `First to last ${lc(m0)} date by ${noun}`, tasks, total: count });
    return spec ? made(spec) : none("no row has a valid first and last date");
  }

  // ---- one value or a few values
  function scalar(built, rows) {
    const { v, unit } = ctx(built, rows, null);
    const m0 = built.measures[0], m1 = built.measures[1], c = built.calc;
    const r = rows[0];
    if (c && c.type === "share") {
      const s = v(r, "__c1"), all = v(r, "__c2"), val = v(r, m0.alias);
      // No filter to take a share of: the whole total (100%), shown as the value it is.
      if (!(built.shareOf || []).length) return val === null ? none("no value") : made({ type: "kpi", title: "", tiles: [{ label: m0.name, value: compact(m0, val), full: fmtVal(m0, val) }] });
      if (s === null) return none("no share value");
      // Kept as a KPI tile with a meter (not a gauge): the tile also carries "600 of 1,000", which a gauge has no place for.
      return made({ type: "kpi", title: `Share of ${lc(m0)}`, tiles: [{ label: /^total\b/i.test(lc(m0)) ? `Share of ${lc(m0)}` : `Share of total ${lc(m0)}`, value: pctOf(s), sub: `${fmtVal(m0, val)} of ${fmtVal(m0, all)}`, meter: Math.max(0, Math.min(1, s)) }] });
    }
    if (c && c.type === "ratio") {
      const x = v(r, "__c1");
      if (x === null) return none("no ratio value (divisor blank or zero)");
      return made({ type: "kpi", title: cap(calcLabel(built)), tiles: [{ label: cap(calcLabel(built)), value: ratioText(x), sub: `${compact(m0, v(r, m0.alias))} ÷ ${compact(m1, v(r, m1.alias))}` }] });
    }
    if (c && c.type === "variance") {
      const a = v(r, m0.alias), b = v(r, m1.alias), d = v(r, "__c1") ?? (a !== null && b !== null ? a - b : null);
      if (a === null) return none("no actual value");
      // No target for this selection: the actual alone, no dial.
      if (!b) return made({ type: "kpi", title: "", tiles: [{ label: m0.name, value: compact(m0, a), full: fmtVal(m0, a) }] });
      const g = gaugeSpec({ title: `${m0.name} vs ${lc(m1)}`, label: m0.name, value: a, display: compact(m0, a), full: fmtVal(m0, a),
        target: { value: b, display: compact(m1, b), full: fmtVal(m1, b), label: cap(lc(m1)) }, unit: unit(m0) });
      if (g) return made(g);
      return made({ type: "kpi", title: `${m0.name} vs ${lc(m1)}`, tiles: [{ label: m0.name, value: compact(m0, a), full: fmtVal(m0, a), sub: `${lc(m1)} ${compact(m1, b)}`, delta: { text: `${d >= 0 ? "above" : "below"} by ${compact(m0, Math.abs(d))}`, dir: d >= 0 ? "up" : "down" } }] });
    }
    if (built.compare) {
      const cmp = built.compare;
      const tiles = built.measures.slice(0, 4).map(m => {
        const a = v(r, m.prevAlias), b = v(r, m.alias), d = v(r, m.deltaAlias) ?? ((b ?? 0) - (a ?? 0));
        if (a === null && b === null) return null;
        return { label: m.name, value: b === null ? "–" : compact(m, b), full: b === null ? "" : fmtVal(m, b), sub: `${dateOnly(cmp.to)} · was ${a === null ? "nothing" : compact(m, a)} in ${dateOnly(cmp.from)}`,
          delta: { text: changeText(m, a, d), dir: d > 0 ? "up" : d < 0 ? "down" : "flat" } };
      }).filter(Boolean);
      return tiles.length ? made({ type: "kpi", title: "", tiles }) : none("no value in either period");
    }
    const tiles = built.measures.slice(0, 4).map(m => { const x = v(r, m.alias); return x === null ? null : { label: m.name, value: compact(m, x), full: fmtVal(m, x) }; }).filter(Boolean);
    return tiles.length ? made({ type: "kpi", title: "", tiles }) : none("no value for this selection");
  }

  // ---- calculations drawn as bars (any number of columns: the labels join them, as the list does)
  function calcBars(built, rows, summary, noun) {
    const { v, unit, label, items, count } = ctx(built, rows, summary);
    const m0 = built.measures[0], m1 = built.measures[1], c = built.calc;
    if (c.type === "share") {
      const its = rows.slice(0, CHART_ITEMS).map(r => { const s = v(r, "__c1"); return s === null ? null : { label: label(r), value: v(r, m0.alias) ?? 0, display: pctOf(s), full: `${pctOf(s)} · ${fmtVal(m0, v(r, m0.alias))}`, share: s }; }).filter(Boolean);
      if (!its.length) return none("no share values");
      const positive = its.every(x => x.value >= 0 && x.share >= 0);
      const sum = its.reduce((t, x) => t + x.share, 0);
      return made({ type: "bar", title: `Share of ${lc(m0)} by ${noun}`, unit: unit(m0), items: its, prefer: "pie",
        whole: positive && !isRate(m0) ? { rest: Math.max(0, 1 - sum), restLabel: `All other ${plural(noun, 2)}` } : null,
        total: count });
    }
    if (c.type === "rank") {
      if (built.postFilters && built.postFilters.length) {
        const r = rows[0], rk = v(r, "__c1");
        return rk === null ? none("no rank") : made({ type: "kpi", title: "", tiles: [{ label: `${label(r)}: rank by ${lc(m0)}`, value: ordinal(rk), sub: `of ${count.toLocaleString("en-US")} ${plural(noun, count)} · ${fmtVal(m0, v(r, m0.alias))}` }] });
      }
      const its = items(m0.alias, m0);
      return made(its.length ? { type: "bar", title: `${m0.name} by ${noun}, ranked`, unit: unit(m0), items: its, total: count } : null);
    }
    if (c.type === "ratio") {
      const its = rows.slice(0, CHART_ITEMS).map(r => { const x = v(r, "__c1"); return x === null ? null : { label: label(r), value: x, display: ratioText(x) }; }).filter(Boolean);
      return made(its.length ? { type: "bar", title: `${cap(calcLabel(built))} by ${noun}`, unit: "number", items: its, total: count } : null);
    }
    if (c.type === "variance") {
      const its = rows.filter(r => v(r, m1.alias)).slice(0, CHART_ITEMS).map(r => { const d = v(r, "__c1"); return d === null ? null : { label: label(r), value: d, display: `${d >= 0 ? "+" : "−"}${compact(m0, Math.abs(d))}`, full: `${fmtVal(m0, v(r, m0.alias))} vs ${fmtVal(m1, v(r, m1.alias))}` }; }).filter(Boolean);
      return its.length ? made({ type: "diverging", title: `${m0.name} against ${lc(m1)}, by ${noun}`, unit: unit(m0), items: its, total: count }) : none("no member has a target");
    }
    if (c.type === "pareto") {
      const its = items(m0.alias, m0);
      return made(its.length ? { type: "bar", title: `${m0.name} by ${noun}, biggest first`, unit: unit(m0), items: its, total: count } : null);
    }
    return none(`calculation "${c.type}" has no chart`);
  }

  // ---- change between two periods, by member (labels join the columns)
  // Every member of a complete answer, an amount that adds up and few enough members to show them all:
  // a waterfall from the first period's total, through each member's change, to the second's. Otherwise
  // (a top N, many members, counts of different customers) bars up / down from zero.
  function changeBars(built, rows, summary, truncated) {
    const { v, unit, label, count } = ctx(built, rows, summary);
    const m0 = built.measures[0], cmp = built.compare;
    const its = rows.slice(0, CHART_ITEMS).map(r => {
      const a = v(r, m0.prevAlias), d = v(r, m0.deltaAlias);
      return d === null ? null : { label: label(r), value: d, display: changeText(m0, a, d), full: `${compact(m0, a)} → ${compact(m0, v(r, m0.alias))}` };
    }).filter(Boolean);
    if (!its.length) return none("no change figures");
    const complete = !truncated && !built.topN && rows.length === count && its.length === rows.length;
    if (complete && its.length <= WATERFALL_STEPS - 1 && !isRate(m0)) {
      const w = changeWaterfall(built, rows, summary, truncated);
      if (w) return made(w);
    }
    return made({ type: "diverging", title: `Change in ${lc(m0)}, ${dateOnly(cmp.from)} to ${dateOnly(cmp.to)}`, unit: unit(m0), items: its, total: count });
  }

  const signedOf = m => x => `${x >= 0 ? "+" : "−"}${compact(m, Math.abs(x))}`;
  // From the first period's verified total, each member's change, to the second period's total. With only
  // some members in the rows (a top N), the rest is what the totals leave over ("All other areas").
  function changeWaterfall(built, rows, summary, truncated) {
    const { v, unit, label, count, noun } = ctx(built, rows, summary);
    const m0 = built.measures[0], cmp = built.compare;
    if (isRate(m0)) return null;
    const from = num(summary?.[`[${m0.prevAlias}]`]), to = num(summary?.[`[${m0.alias}]`]);
    if (from === null || to === null) return null;
    const steps = rows.map(r => ({ label: label(r), value: v(r, m0.deltaAlias) })).filter(s => s.value !== null);
    const partial = Boolean(truncated) || Boolean(built.topN) || rows.length < count;
    // only some members: the rest comes from the totals, which is right only for amounts that add up. The name
    // says so, and the members shown can't be more than the whole ("Customer Count" by area: 60 + 30 of 70)
    if (partial) {
      if (NON_ADDITIVE.test(m0.modelName || m0.name)) return null;
      for (const [alias, total] of [[m0.prevAlias, from], [m0.alias, to]]) {
        const vals = rows.map(r => v(r, alias)).filter(x => x !== null);
        if (vals.every(x => x >= 0) && vals.reduce((t, x) => t + x, 0) > total + Math.abs(total) * 1e-6) return null;
      }
    }
    const res = waterfallSpec({ title: `Change in ${lc(m0)} by ${noun}, ${dateOnly(cmp.from)} to ${dateOnly(cmp.to)}`, unit: unit(m0),
      start: { label: dateOnly(cmp.from), value: from }, end: { label: dateOnly(cmp.to), value: to }, steps,
      display: x => compact(m0, x), signed: signedOf(m0), otherLabel: n => `Other ${plural(noun, n)} (${n})`,
      restFromTotals: partial, restLabel: `All other ${plural(noun, 2)}` });
    return res ? res.spec : null;
  }

  // ---- one column
  function oneColumn(built, rows, summary, truncated) {
    const { v, unit, label, isTime, count, items, keyOf } = ctx(built, rows, summary);
    const m0 = built.measures[0], c = built.calc;
    const g = built.groupBy[0];
    const noun = columnNoun(g);
    const time = isTime(g);

    if (c) {
      if (c.type === "running" || c.type === "moving") {
        if (!time) return none(`a ${c.type === "running" ? "running total" : "moving average"} needs a time breakdown`);
        const name = calcLabel(built);
        const pts = alias => rows.map(r => ({ label: label(r), value: v(r, alias), display: v(r, alias) === null ? "–" : fmtVal(m0, v(r, alias)) }));
        // A running total / YTD / MTD is cumulative: an area. A moving average beside its measure stays a line.
        if (c.type === "running") return made({ type: "area", title: `${m0.name}: ${name} by ${noun}`, unit: unit(m0), stacked: false, series: [{ name: cap(name), emphasis: true, points: pts("__c1") }] });
        return made({ type: "line", title: `${m0.name}: ${name} by ${noun}`, unit: unit(m0), series: [{ name: m0.name, emphasis: false, points: pts(m0.alias) }, { name: cap(name), emphasis: true, points: pts("__c1") }] });
      }
      return calcBars(built, rows, summary, noun);
    }
    if (built.compare) return changeBars(built, rows, summary, truncated);

    // ---- trend over time
    if (time && built.sort?.kind === "period") {
      // (rows with no date in the calendar are no point in time: not on the line)
      const dated = rows.filter(r => ![null, undefined, ""].includes(r[keyOf(g)]));
      const spec = trend(`${m0.name} by ${noun}`, m0, dated.map(r => ({ label: label(r), value: v(r, m0.alias) })), unit(m0));
      return spec ? made(spec) : none("no values in any period");
    }

    // ---- breakdown / ranking
    const sortM = built.measures.find(m => m.alias === built.sort?.alias) || m0;
    const its = items(sortM.alias, sortM);
    if (!its.length) return none("no values to draw");
    const complete = !truncated && !built.topN && its.length === rows.length && rows.length === count;
    const positive = its.every(x => x.value > 0);
    const desc = built.sort?.kind !== "measure" || built.sort.direction !== "ASC";
    return made({ type: "bar", title: `${sortM.name} by ${noun}${desc ? "" : ", lowest first"}`, unit: unit(sortM), items: its,
      whole: complete && positive && !isRate(sortM) && !time ? { rest: 0 } : null, total: count });
  }

  // ---- two or more columns
  function severalColumns(built, rows, summary, truncated) {
    const cx = ctx(built, rows, summary);
    const { v, unit, one, isTime, count } = cx;
    const m0 = built.measures[0], c = built.calc;
    let timeCols = built.groupBy.filter(isTime), otherCols = built.groupBy.filter(g => !isTime(g));
    // (2.2.66) "Year" with "Month Name" (Jan, Feb ...) is two time columns like "Year" with "Month": a line per year, never two bars of twelve parts
    if (timeCols.length === 1 && otherCols.length === 1 && /year/i.test(timeCols[0].name) && !/month|quarter/i.test(timeCols[0].name) && otherCols[0].table === timeCols[0].table && /^(?:short\s*month|month(?:\s*name)?)$/i.test(otherCols[0].name)) { timeCols = built.groupBy.slice(); otherCols = []; }
    const partialRows = Boolean(truncated) || Boolean(built.topN) || rows.length < count;
    const ordered = built.sort?.kind === "period";
    const noun = built.groupBy.map(g => columnNoun(g)).join("/");

    if (c) {
      if (c.type === "running" || c.type === "moving") {
        if (timeCols.length !== 1 || otherCols.length !== 1) return none(`a ${c.type === "running" ? "running total" : "moving average"} by several columns is drawn only for time x one other column`);
        if (!ordered) return none("periods not in time order");
        return perMemberCalc(built, rows, summary, truncated, timeCols[0], otherCols[0]);
      }
      return calcBars(built, rows, summary, noun);
    }
    if (built.compare) return changeBars(built, rows, summary, truncated);

    // time x one other column: ribbon (or a line for one member, bars for one period)
    if (timeCols.length === 1 && otherCols.length === 1) {
      if (!ordered) return none("time breakdown not in time order (sorted by a value)");
      if (partialRows) return none("rows were cut off, so some periods would miss members");
      const tg = timeCols[0], og = otherCols[0];
      const periods = periodOrder(rows, r => one(r, tg));
      const cells = rows.map(r => ({ period: one(r, tg), member: one(r, og), value: v(r, m0.alias) }));
      const members = [...new Set(cells.filter(x => x.value !== null).map(x => x.member))];
      const tNoun = columnNoun(tg), oNoun = columnNoun(og);
      if (!members.length) return none("no values to draw");
      if (members.length === 1) {
        const mine = new Map(cells.filter(x => x.member === members[0]).map(x => [x.period, x.value]));
        const spec = trend(`${m0.name} by ${tNoun}, ${members[0]}`, m0, periods.map(p => ({ label: p, value: mine.has(p) ? mine.get(p) : null })), unit(m0));
        return made(spec);
      }
      if (periods.length < 2) {
        const its = cells.filter(x => x.value !== null).sort((a, b) => b.value - a.value).slice(0, CHART_ITEMS)
          .map(x => ({ label: x.member, value: x.value, display: compact(m0, x.value), full: fmtVal(m0, x.value) }));
        return made({ type: "bar", title: `${m0.name} by ${oNoun}, ${periods[0]}`, unit: unit(m0), items: its, whole: null, total: its.length });
      }
      const add = additive(m0, rows, summary, true, v);
      // amounts that add up (checked against the total) and none negative: each period's whole, split by member
      if (add && cells.every(x => x.value === null || x.value >= 0)) {
        const col = columnSpec({ title: "", unit: unit(m0), periods, cells, display: x => compact(m0, x), otherLabel: n => `Other ${plural(oNoun, n)} (${n})` });
        if (col) {
          const bits = [`${m0.name} by ${tNoun}, split by ${oNoun}`];
          if (col.others) bits.push(`top ${col.spec.series.length - 1} ${plural(oNoun, col.spec.series.length - 1)} + other`);
          if (col.reducedPeriods) bits.push(`last ${col.spec.periods.length} ${plural(tNoun, col.spec.periods.length)}`);
          col.spec.title = bits.join(", ");
          return made(col.spec);
        }
      }
      const res = ribbonSpec({ title: "", unit: unit(m0), periods, cells, display: x => compact(m0, x), additive: add });
      if (!res) return none("fewer than 2 members with values in the periods shown");
      const bits = [`${m0.name} by ${oNoun} and ${tNoun}`];
      if (res.reducedMembers) bits.push(`top ${res.spec.series.length} ${plural(oNoun, res.spec.series.length)} of ${res.reducedMembers}`);
      if (res.reducedPeriods) bits.push(`last ${res.spec.periods.length} ${plural(tNoun, res.spec.periods.length)}`);
      res.spec.title = bits.join(", ");
      return made(res.spec);
    }

    // two time columns (year x month): a line per year when the months repeat across years, else one timeline
    if (timeCols.length === 2 && !otherCols.length) {
      if (!ordered) return none("time breakdown not in time order (sorted by a value)");
      if (partialRows) return none("rows were cut off");
      return made(yearLines(built, rows, timeCols));
    }

    // 2..3 non-time columns: a decomposition tree for amounts that add up; else bars of the combinations
    if (!timeCols.length && otherCols.length >= 2) {
      const sortM = built.measures.find(m => m.alias === built.sort?.alias) || m0;
      const complete = !partialRows;
      if (otherCols.length <= TREE_LEVELS && additive(sortM, rows, summary, complete, v)) {
        // coarsest level on top (fewest members), ties in the question's order
        const distinct = g => new Set(rows.map(r => one(r, g))).size;
        const levelCols = otherCols.map((g, i) => ({ g, i, n: distinct(g) })).sort((a, b) => a.n - b.n || a.i - b.i).map(x => x.g);
        const t = num(summary?.[`[${sortM.alias}]`]);
        const spec = treeSpec({ title: `${sortM.name} by ${levelCols.map(g => columnNoun(g)).join(" and ")}`, unit: unit(sortM), measure: sortM.name,
          levels: levelCols.map(g => columnNoun(g)), rows: rows.map(r => ({ path: levelCols.map(g => one(r, g)), value: v(r, sortM.alias) })),
          format: x => ({ display: compact(sortM, x), full: fmtVal(sortM, x) }), total: t !== null ? { value: t } : null,
          partial: partialRows ? { shown: rows.length, total: count } : null });
        return spec ? made(spec) : none("no values to draw");
      }
      const its = cx.items(sortM.alias, sortM);
      if (!its.length) return none("no values to draw");
      const desc = built.sort?.kind !== "measure" || built.sort.direction !== "ASC";
      return made({ type: "bar", title: `${sortM.name} by ${noun}${desc ? "" : ", lowest first"}`, unit: unit(sortM), items: its, whole: null, total: count });
    }
    return none("a time breakdown with several other columns is listed, not drawn");
  }

  // Running total / moving average for each member of one other column, over ordered periods.
  function perMemberCalc(built, rows, summary, truncated, tg, og) {
    const { v, unit, one } = ctx(built, rows, summary);
    const m0 = built.measures[0], c = built.calc;
    const name = calcLabel(built);
    const periods = periodOrder(rows, r => one(r, tg));
    const byMember = new Map();
    rows.forEach((r, i) => {
      const m = one(r, og);
      if (!byMember.has(m)) byMember.set(m, { i, at: new Map(), raw: [] });
      const x = byMember.get(m);
      x.at.set(one(r, tg), v(r, "__c1"));
      const raw = v(r, m0.alias); if (raw !== null) x.raw.push(raw);
    });
    const members = [...byMember.entries()].map(([label, x]) => {
      const last = [...periods].reverse().map(p => x.at.get(p)).find(y => y !== null && y !== undefined);
      return { label, x, score: c.type === "running" ? (last ?? -Infinity) : (x.raw.length ? x.raw.reduce((s, y) => s + y, 0) / x.raw.length : -Infinity) };
    }).filter(m => [...m.x.at.values()].some(y => y !== null && y !== undefined));
    if (!members.length) return none("no values to draw");
    const top = [...members].sort((a, b) => b.score - a.score || a.x.i - b.x.i).slice(0, LINE_SERIES);
    const series = top.map((m, i) => ({ name: m.label, emphasis: i === 0,
      points: periods.map(p => { const y = m.x.at.has(p) ? m.x.at.get(p) : null; return { label: p, value: y ?? null, display: y === null || y === undefined ? "–" : fmtVal(m0, y) }; }) }));
    const oNoun = columnNoun(og), tNoun = columnNoun(tg);
    const reduced = members.length > top.length ? `, top ${top.length} ${plural(oNoun, top.length)} of ${members.length}` : "";
    if (c.type === "running") {
      // Stacked only when the members are every part of one whole: all of them, all rows, an amount that adds up.
      const stacked = !reduced && !truncated && !isRate(m0) && !NON_ADDITIVE.test(m0.modelName || m0.name) && series.every(s => s.points.every(p => p.value === null || p.value >= 0));
      return made({ type: "area", title: `${m0.name}: ${name} by ${tNoun}, by ${oNoun}${reduced}`, unit: unit(m0), stacked, series });
    }
    return made({ type: "line", title: `${m0.name}: ${name} by ${tNoun}, by ${oNoun}${reduced}`, unit: unit(m0), series });
  }

  // Year x month: the coarser column (fewer members) makes the lines, the finer one the x axis.
  function yearLines(built, rows, timeCols) {
    const { v, unit, one } = ctx(built, rows, null);
    const m0 = built.measures[0];
    const distinct = g => new Set(rows.map(r => one(r, g))).size;
    const [coarse, fine] = distinct(timeCols[0]) <= distinct(timeCols[1]) ? timeCols : [timeCols[1], timeCols[0]];
    const owners = new Map();
    for (const r of rows) { const f = one(r, fine); if (!owners.has(f)) owners.set(f, new Set()); owners.get(f).add(one(r, coarse)); }
    const xs = periodOrder(rows, r => one(r, fine));
    // Each month belongs to one year only ("Jan-2024" with "2024"): it is one timeline.
    if ([...owners.values()].every(s => s.size === 1)) {
      const at = new Map(rows.map(r => [one(r, fine), v(r, m0.alias)]));
      return trend(`${m0.name} by ${columnNoun(fine)}`, m0, xs.map(x => ({ label: x, value: at.get(x) ?? null })), unit(m0));
    }
    const lines = periodOrder(rows, r => one(r, coarse)).slice(-LINE_SERIES);
    const at = new Map(rows.map(r => [`${one(r, coarse)}\u0000${one(r, fine)}`, v(r, m0.alias)]));
    const series = lines.map((s, i) => ({ name: s, emphasis: i === lines.length - 1,
      points: xs.map(x => { const y = at.get(`${s}\u0000${x}`); return { label: x, value: y ?? null, display: y === null || y === undefined ? "–" : fmtVal(m0, y) }; }) }))
      .filter(s => s.points.some(p => p.value !== null));
    if (!series.length) return null;
    return { type: "line", title: `${m0.name} by ${columnNoun(fine)}, by ${columnNoun(coarse)}`, unit: unit(m0), series };
  }

  return { decide };
}

module.exports = { createChartDecider, fitChart, memberText, V1_TYPES, columnSpec, ganttSpec, gaugeSpec, ribbonSpec, treeSpec, waterfallSpec, periodOrder, isoDate };
