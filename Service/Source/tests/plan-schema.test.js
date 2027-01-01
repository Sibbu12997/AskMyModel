"use strict";
// The plan contract (plan-schema.js) matches what the DAX builder accepts, refuses what it can't take, and
// only makes meaning-keeping repairs. Run: node plan-schema.test.js   (no private files needed)
const assert = require("node:assert/strict");
const { catalogFromInfo } = require("../src/powerbi/model-catalog");
const { buildDaxFromPlan, PlanError } = require("../src/planner/generic-query-planner");
const S = require("../src/planner/plan-schema");

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

// A small model: sales with a date table and a route list.
const row = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`[${k}]`, v]));
const catalog = catalogFromInfo({
  Tables: ["Sales", "Calendar", "Route"].map(Name => row({ Name, IsHidden: false })),
  Columns: [
    row({ Table: "Sales", Name: "Date", DataType: "DateTime" }), row({ Table: "Sales", Name: "RouteKey", DataType: "Int64", IsHidden: true }), row({ Table: "Sales", Name: "Amount", DataType: "Double" }),
    row({ Table: "Calendar", Name: "Date", DataType: "DateTime" }), row({ Table: "Calendar", Name: "Year", DataType: "Int64" }), row({ Table: "Calendar", Name: "Month Year", DataType: "String" }),
    row({ Table: "Route", Name: "RouteKey", DataType: "Int64", IsHidden: true }), row({ Table: "Route", Name: "Route Name", DataType: "String" })
  ],
  Measures: [row({ Table: "Sales", Name: "Sales Amt", Expression: "SUM(Sales[Amount])" }), row({ Table: "Sales", Name: "Visits", Expression: "COUNTROWS(Sales)" })],
  Relationships: [row({ FromTable: "Sales", FromColumn: "Date", ToTable: "Calendar", ToColumn: "Date", IsActive: true }), row({ FromTable: "Sales", FromColumn: "RouteKey", ToTable: "Route", ToColumn: "RouteKey", IsActive: true })]
}, "test");

t("the schema's keys are exactly the contract's, and no object in it takes keys it doesn't name", () => {
  const sc = S.planJsonSchema();
  assert.deepEqual(Object.keys(sc.properties), S.PLAN_KEYS);
  assert.deepEqual(sc.required, ["intent"]);
  const walk = (node, at) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "object") assert.equal(node.additionalProperties, false, `${at} must not take other keys`);
    for (const [k, v] of Object.entries(node)) if (v && typeof v === "object") walk(v, `${at}.${k}`);
  };
  walk(sc, "plan");
  assert.equal(sc.properties.top.maximum, 10000, "a big top N is accepted here and capped (with a note) by the builder");
  assert.equal(sc.properties.measures.maxItems, 4);
  assert.equal(sc.properties.groupBy.maxItems, 4, "three breakdowns plus the list a ranking within groups ranks");
  assert.equal(sc.properties.filters.maxItems, 10);
});

t("every filter and condition operator the schema allows is one the DAX builder accepts", () => {
  const vals = { "=": "Route A", in: ["Route A", "Route B"], "<>": "Route A", "not in": ["Route A"], contains: "A", ">": 2023, ">=": 2023, "<": 2025, "<=": 2025, between: [2023, 2025] };
  for (const op of S.FILTER_OPS) {
    const column = typeof vals[op] === "number" || op === "between" ? "Calendar[Year]" : "Route[Route Name]";
    const built = buildDaxFromPlan({ intent: "data", measures: ["Sales Amt"], groupBy: ["Route[Route Name]"], filters: [{ column, op, value: vals[op] }] }, catalog);
    assert.match(built.dax, /^EVALUATE/, op);
  }
  for (const op of S.HAVING_OPS) {
    const built = buildDaxFromPlan({ intent: "data", measures: ["Sales Amt"], groupBy: ["Route[Route Name]"], having: [{ measure: "Sales Amt", op, value: 0 }] }, catalog);
    assert.match(built.dax, /^EVALUATE/, op);
  }
  for (const type of S.CALC_TYPES) {
    const plan = { intent: "data", measures: type === "ratio" || type === "variance" ? ["Sales Amt", "Visits"] : ["Sales Amt"], groupBy: [/running|moving/.test(type) ? "Calendar[Month Year]" : "Route[Route Name]"], calc: { type } };
    assert.match(buildDaxFromPlan(plan, catalog).dax, /^EVALUATE/, type);
  }
});

t("strict mode: only the names the AI was shown (plus raw-table aggregates for measures)", () => {
  const sc = S.planJsonSchema({ measures: ["Sales Amt", "Visits"], columns: ["Route[Route Name]", "Calendar[Year]"] });
  assert.deepEqual(sc.properties.groupBy.items.enum, ["Route[Route Name]", "Calendar[Year]"]);
  assert.deepEqual(sc.properties.measures.items.anyOf[0].enum, ["Sales Amt", "Visits"]);
  assert.match("COUNTROWS(Sales)", new RegExp(sc.properties.measures.items.anyOf[1].pattern));
  assert.equal(sc.properties.filters.items.properties.column.enum.length, 2);
});

t("meaning-keeping repairs only: unknown keys out, one name made a list, a numeric string made a number, intent from measures", () => {
  const { plan, changes } = S.checkPlanShape({ task: "PLAN", measures: "Sales Amt", groupBy: ["Route[Route Name]", ""], top: "10", note: "x" });
  assert.deepEqual(plan, { measures: ["Sales Amt"], groupBy: ["Route[Route Name]"], top: 10, intent: "data" });
  assert.ok(changes.some(c => /removed "task"/.test(c)) && changes.some(c => /removed "note"/.test(c)));
  const f = S.checkPlanShape({ intent: "data", measures: ["Sales Amt"], filters: [{ column: "Route[Route Name]", op: "=", value: "A", why: "the AI's note" }] }).plan;
  assert.deepEqual(f.filters[0], { column: "Route[Route Name]", op: "=", value: "A" });
});

t("refused: no intent and no measures, an unknown intent or operator, a limit out of range, a contradictory plan, a non-object", () => {
  const bad = [
    [{ groupBy: ["Route[Route Name]"] }, /no intent/],
    [{ intent: "chart", measures: ["Sales Amt"] }, /Unknown intent/],
    [{ intent: "data", measures: ["Sales Amt"], filters: [{ column: "Route[Route Name]", op: "LIKE", value: "A" }] }, /Unsupported filter operator/],
    [{ intent: "data", measures: ["Sales Amt"], having: [{ measure: "Sales Amt", op: "~", value: 1 }] }, /Unsupported condition operator/],
    [{ intent: "data", measures: ["Sales Amt"], top: 0 }, /top must be/],
    [{ intent: "data", measures: ["Sales Amt"], top: 20000 }, /top must be/],
    [{ intent: "data", measures: ["Sales Amt"], top: 2.5 }, /top must be/],
    [{ intent: "data", measures: ["Sales Amt"], sort: { by: "Sales Amt", direction: "UP" } }, /direction/],
    [{ intent: "data", measures: ["Sales Amt"], datePoint: "middle" }, /datePoint/],
    [{ intent: "data", measures: ["Sales Amt"], datePoint: "last", compare: { column: "Calendar[Year]", from: "2023", to: "2024" } }, /cannot be combined/],
    [{ intent: "data", measures: [{ table: "Sales", name: "Sales Amt" }] }, /must be a name/],
    [[], /JSON object/], [null, /JSON object/]
  ];
  for (const [plan, why] of bad) assert.throws(() => S.checkPlanShape(plan), e => e instanceof PlanError && why.test(e.message), JSON.stringify(plan));
});

t("a fourth column only for a ranking within groups (the ranked list is no breakdown of its own)", () => {
  const four = ["Calendar[Year]", "Calendar[Month Year]", "Calendar[Date]", "Route[Route Name]"];
  assert.throws(() => buildDaxFromPlan({ intent: "data", measures: ["Sales Amt"], groupBy: four }, catalog), /At most 3 group-by columns/);
  const built = buildDaxFromPlan({ intent: "data", measures: ["Sales Amt"], groupBy: four, calc: { type: "rank", direction: "DESC", top: 2 } }, catalog);
  assert.match(built.dax, /RANKX\(FILTER\(__b, TRUE\(\) && 'Calendar'\[Year\] = __g0 && 'Calendar'\[Month Year\] = __g1 && 'Calendar'\[Date\] = __g2\)/);
  assert.throws(() => buildDaxFromPlan({ intent: "data", measures: ["Sales Amt"], groupBy: [...four, "Sales[Date]"], calc: { type: "rank", direction: "DESC", top: 2 } }, catalog), /At most 3 group-by columns are allowed, plus the list that is ranked/);
});

t("a follow-up plan: the bridge's own period details are kept, limits are checked, and it must be a data plan", () => {
  const fp = { intent: "data", measures: ["Sales Amt"], filters: [{ column: "Calendar[Date]", op: "between", value: ["2026-01-01", "2026-01-31"], relative: true, label: "Jan 2026", period: true }] };
  assert.deepEqual(S.checkPlanShape(fp, { from: "follow-up" }).plan.filters[0], fp.filters[0]);
  assert.throws(() => S.checkPlanShape({ intent: "general" }, { from: "follow-up" }), /data plan/);
  assert.throws(() => S.checkPlanShape({ intent: "data", measures: ["a", "b", "c", "d", "e"] }, { from: "follow-up" }), /At most 4 measures/);
  // an AI plan's extra breakdowns are cut back by the question first (planning.js), not refused here
  assert.equal(S.checkPlanShape({ intent: "data", measures: ["a"], groupBy: ["a", "b", "c", "d", "e"] }).plan.groupBy.length, 5);
});

t("a loosely written name must point at one field: two candidates are refused, never guessed", () => {
  const two = { ...catalog, measures: [...catalog.measures, { table: "Sales", name: "Sales-Amt", expression: "1", hidden: false }] };
  assert.throws(() => buildDaxFromPlan({ intent: "data", measures: ["sales amt!"] }, two), /ambiguous/);
  assert.match(buildDaxFromPlan({ intent: "data", measures: ["Sales Amt"] }, two).dax, /\[Sales Amt\]/, "the exact name still works");
});

// (17 Dec 2026) "within" is in the schema only when a ranking inside a ranking is asked: a plain "by X" can only be groupBy
t("within only for a ranking inside a ranking", () => {
  const ps = require("../src/planner/plan-schema");
  for (const q of ["bottom 10 items from the top 5 routes", "top 3 items of the top 10 customers", "worst 5 products among the best 3 areas"]) assert.equal(ps.withinAsked(q), true, q);
  for (const q of ["load cut percentage per route", "top 5 routes by sales", "best and worst salesman", "sales by area", "which depot wasted the most"]) assert.equal(ps.withinAsked(q), false, q);
  assert.ok(!("within" in ps.planJsonSchema(null, { within: false }).properties));
  assert.ok("within" in ps.planJsonSchema().properties && "within" in ps.planJsonSchema(null, { within: true }).properties);
  assert.ok(!("within" in ps.planJsonSchema({ measures: ["Sales"], columns: ["T[C]"] }, { within: false }).properties));
});
console.log(`plan-schema tests: ${passed} passed`);
