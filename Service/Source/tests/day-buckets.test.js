"use strict";
// Day-range measures (day-buckets.js): "customers with aging > 120 days" and the like, read by code from the
// report's own range measures; a number inside a range is asked back. Run: node day-buckets.test.js
const assert = require("node:assert/strict");
const { bucketFamilies, readDayCondition, dayBucketRule } = require("../src/planner/day-buckets");
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };
const AGING = ["Aging 0-30 Days", "Aging 30-60 Days", "Aging 60-90 Days", "Aging 90-120 Days", "Aging >120 Days"];
const measures = [...AGING, "Invoice Balance", "Sales Value", "Last 30 Days Sales"].map(name => ({ name, expression: name.startsWith("Aging") ? "VAR AsonDate = TODAY() RETURN CALCULATE(SUMX(Ageing, 1), REMOVEFILTERS('Dim Calendar'[Date]))" : "" }));
const catalog = { measures, dateTable: { table: "Dim Calendar", column: "Date" } };
const nounColumn = w => (/^(customer)s?$/.test(w) ? { table: "Dim Customer", name: "Customer Name" } : /^routes?$/.test(w) ? { table: "Dim Geography", name: "Route Name" } : /^(month)s?$/.test(w) ? { table: "Dim Calendar", name: "Month" } : null);
const rule = q => dayBucketRule(q, { catalog, measures, nounColumn });

t("the report's aging measures are one family of day ranges, in order, the last one open", () => {
  const [f] = bucketFamilies(measures);
  assert.deepEqual(f.buckets.map(b => [b.lo, b.hi]), [[0, 30], [30, 60], [60, 90], [90, 120], [120, null]]);
  assert.equal(bucketFamilies(measures).length, 1, "'Last 30 Days Sales' is not a day range");
  assert.equal(bucketFamilies([{ name: "Aging 0-30 Days" }, { name: "Aging 60-90 Days" }, { name: "Aging >90 Days" }]).length, 0, "a gap: not a family");
  assert.deepEqual(bucketFamilies([{ name: "Overdue 0-30" }, { name: "Overdue 31-60" }, { name: "Overdue 61-90" }, { name: "Overdue 90+" }])[0].buckets.map(b => b.lo), [0, 30, 60, 90], "31-60 style");
});
t("greater than / less than / between are read in words and signs", () => {
  for (const [q, want] of [["aging > 120 days", { op: ">", x: 120 }], ["aging greater than 90", { op: ">", x: 90 }], ["older than 60 days", { op: ">", x: 60 }], ["120+ days", { op: ">", x: 120 }],
    ["aging less than 30 days", { op: "<", x: 30 }], ["under 60 days", { op: "<", x: 60 }], ["between 30 and 90 days", { op: "between", x: 30, y: 90 }]]) {
    const c = readDayCondition(q); assert.deepEqual({ op: c.op, x: c.x, ...(c.y ? { y: c.y } : {}) }, want, q);
  }
});
t("live 22 Oct 2026: 'show me client who fale under aging > 120 days' lists the customers with an aging >120 balance, largest first", () => {
  const r = rule("show me customer who fale under aging > 120 days");
  assert.deepEqual(r.plan, { intent: "data", measures: ["Aging >120 Days"], groupBy: ["Dim Customer[Customer Name]"], having: [{ measure: "Aging >120 Days", op: ">", value: 0 }], sort: { by: "Aging >120 Days", direction: "DESC" } });
  assert.match(r.notes.join(" "), /count the days up to today/);
});
t("several whole ranges are added up in the query (not in the model); a number inside a range is asked back, never rounded", () => {
  const r = rule("aging over 90 days by route");
  assert.deepEqual(r.derived.parts, ["Aging 90-120 Days", "Aging >120 Days"]);
  assert.equal(r.derived.expression, "[Aging 90-120 Days] + [Aging >120 Days]");
  assert.deepEqual(rule("aging less than 60 days").derived.parts, ["Aging 0-30 Days", "Aging 30-60 Days"]);
  assert.equal(rule("aging less than 30 days").plan.measures[0], "Aging 0-30 Days");
  assert.deepEqual(rule("aging between 30 and 90 days").derived.parts, ["Aging 30-60 Days", "Aging 60-90 Days"]);
  const ask = rule("customers with aging > 100 days").ask;
  assert.match(ask.answer, /0–30, 30–60, 60–90, 90–120, over 120 days, so "over 100 days" can't be worked out exactly/);
  assert.deepEqual(ask.suggestions.map(s => s.question), ["customers with aging > 90 days", "customers with aging > 120 days"]);
});
t("not a day-range question: left to the other rules", () => {
  for (const q of ["sales by route", "last 30 days sales", "aging by route", "invoice balance over 1000"]) assert.equal(rule(q), null, q);
});
console.log(`day-buckets tests: ${passed} passed`);
