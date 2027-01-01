"use strict";
// Click a bar to look inside it: an answer listed by one thing (Sales by area) offers, for any of its bars,
// the same figure for that one member over time and by the next, finer list ("North: Sales by month",
// "North: Sales by route"). The bridge sends ready-made follow-up plans with one empty filter (slot) and the
// members the bars stand for (bar label -> the value to filter on); the visual puts the clicked member in and
// sends the plan back, where it is checked like any follow-up plan and runs as the viewer.
const { memberText } = require("./chart-decider");
const { breakdownChoices, cat, language, prof } = require("../powerbi/state");
const { timeColumnRef } = require("../planner/shapes");

const MEMBERS_MAX = 200;
const MEMBER = "{member}";
const refOf = c => `${c.table}[${c.name}]`;
const same = (a, b) => String(a || "").replace(/'/g, "").toLowerCase() === String(b || "").replace(/'/g, "").toLowerCase();

// built: the answered query (generic-query-planner.js), plan: its plan, rows: the runner's rows.
function drillFor(plan, built, rows) {
  if (!plan || !built || built.outputKind !== "table" || (built.groupBy || []).length !== 1 || built.compare || built.datePoint) return null;
  const g = built.groupBy[0];
  const dt = cat().dateTable;
  if (dt && g.table === dt.table) return null;                       // a time list: a bar is a period, not a member
  if (!/text|string/i.test(g.dataType || "text")) return null;       // numbers ("Type" 1, 2, 3) read badly as a list to open
  const ref = refOf(g);
  // (two values shown with the same label can't be told apart by a click: neither opens)
  const members = Object.create(null), clash = new Set();
  for (const r of (rows || []).slice(0, MEMBERS_MAX)) {
    const raw = r[ref];
    if (raw === null || raw === undefined || raw === "" || typeof raw === "object") continue;
    const label = language.memberLabel(g, raw) ?? memberText(raw);
    if (Object.prototype.hasOwnProperty.call(members, label) && members[label] !== raw) clash.add(label);
    else members[label] = raw;
  }
  for (const label of clash) delete members[label];
  if (!Object.keys(members).length) return null;
  // The template: the same measures and filters, this member only, no ranking or calculation.
  const base = JSON.parse(JSON.stringify(plan));
  for (const k of ["top", "sort", "having", "calc", "within", "datePoint", "compare"]) delete base[k];
  base.filters = (Array.isArray(base.filters) ? base.filters : []).filter(f => !(f && same(f.column || f.field, ref)));
  const slot = base.filters.length;
  base.filters.push({ column: ref, op: "=", value: "" });
  const measures = (plan.measures || []).map(m => language.measureLabel(m)).join(" and ");
  const options = [];
  // over time: by month, or by day when the answer covers two months or less (one month is one bar)
  // (a range on the date, or one month / week / day picked on another column of the calendar)
  const onCalendar = f => { const c = String(f?.column || f?.field || "").replace(/'/g, "").toLowerCase(); return Boolean(dt) && c.startsWith(`${dt.table.toLowerCase()}[`); };
  const span = (base.filters || []).find(f => f && f.op === "between" && Array.isArray(f.value) && dt && same(f.column || f.field, refOf({ table: dt.table, name: dt.column })));
  const onePeriod = (base.filters || []).some(f => f && onCalendar(f) && !/year/i.test(String(f.column || f.field)) && (f.op === "=" || (f.op === "in" && [].concat(f.value).length === 1)));
  const days = span ? (Date.parse(span.value[1]) - Date.parse(span.value[0])) / 86400000 : onePeriod ? 31 : Infinity;
  const unit = days <= 62 ? "day" : "month";
  const time = dt ? timeColumnRef(unit) : null;
  if (time) options.push({ label: `by ${unit}`, question: `${MEMBER}: ${measures} by ${unit}`, plan: { ...JSON.parse(JSON.stringify(base)), groupBy: [time] } });
  // the next, finer list: one with more members than this one, from the same table first
  const count = c => Number(prof().columns?.[refOf(c)]?.count) || 0;
  const mine = count(g);
  const finer = breakdownChoices().filter(c => !same(refOf(c.col), ref) && /^[a-z][a-z ]*$/i.test(c.noun) && (!mine || !c.n || c.n > mine))
    .sort((a, b) => (b.col.table === g.table) - (a.col.table === g.table) || a.n - b.n).slice(0, 2);
  for (const c of finer) options.push({ label: `by ${c.noun}`, question: `${MEMBER}: ${measures} by ${c.noun}`, plan: { ...JSON.parse(JSON.stringify(base)), groupBy: [refOf(c.col)] } });
  if (!options.length) return null;
  return { noun: language.columnNoun(g), slot, placeholder: MEMBER, members, options };
}

module.exports = { drillFor };
