"use strict";
// The query-plan contract, written once and used three ways:
//   1. as Ollama's structured-output schema ("format"), so the AI can only write a plan of this shape
//      (Ollama's "format":"json" alone accepts any JSON object: live on 21 Oct 2026 a plan came back as
//      {"task":"PLAN",...} with no "intent");
//   2. to check the shape of every plan before it is used (an AI plan, or a follow-up plan a visual sends
//      back), so unknown keys, wrong types and out-of-range numbers are caught here with a clear reason;
//   3. in the tests, against what generic-query-planner.js really accepts.
// The schema says nothing about meaning: names are resolved against the model by the DAX builder, and the
// question decides which filters, limits, conditions and calculations may stay (planning.js grounding,
// calculations.js prepareCalc).
const { PlanError } = require("./generic-query-planner");

const INTENTS = ["data", "general", "unsupported"];
// generic-query-planner.js buildFilter / buildHaving
const FILTER_OPS = ["=", "in", "<>", "not in", ">", ">=", "<", "<=", "between", "contains"];
const HAVING_OPS = ["=", "<>", ">", ">=", "<", "<=", "zeroOrBlank", "blank"];
const CALC_TYPES = ["share", "running", "moving", "rank", "ratio", "variance", "pareto"];
const DIRECTIONS = ["ASC", "DESC"];
const DATE_POINTS = ["first", "last", "range"];
// top: the DAX builder shows at most 100 rows and says so; a larger number asked for ("top 200") is accepted
// here and capped there, never refused or changed by the schema (the answer then says it shows 100)
// (groupBy: three breakdowns plus the list a ranking within groups ranks; the query builder allows the fourth
// only for that ranking)
const LIMITS = { measures: 4, groupBy: 4, filters: 10, having: 4, top: 10000 };
const MAX_VALUES = 200, MAX_TEXT = 400;   // (an AI plan: values in one list, characters in one text)
const PLAN_KEYS = ["intent", "measures", "groupBy", "filters", "having", "sort", "top", "compare", "within", "datePoint", "calc", "reason"];

const scalar = { anyOf: [{ type: "string" }, { type: "number" }] };
const value = { anyOf: [{ type: "string" }, { type: "number" }, { type: "array", items: scalar, maxItems: 24 }] };
// names: free text ("shape"), or only the names this question may use ("strict": the catalog the AI was shown,
// plus raw-table aggregates such as COUNTROWS(Table) for measures)
const AGGREGATE = "^(COUNTROWS|DISTINCTCOUNT|SUM|AVERAGE|MIN|MAX|COUNT)\\([^\"]{1,160}\\)$";
function nameSchema(names, { aggregates = false } = {}) {
  if (!names || !names.length) return { type: "string", maxLength: 200 };
  const only = { type: "string", enum: [...new Set(names)] };
  return aggregates ? { anyOf: [only, { type: "string", pattern: AGGREGATE }] } : only;
}

// (17 Dec 2026, real-model test: Qwen3 4B put almost every "by X" in "within", with a top 10 of its own, whatever the
// instructions said) A ranking inside a ranking ("bottom 10 items from the top 5 routes") has two ranking words and one
// joined to the other ("from / of / among / in the top ..."). Without one, "within" is left out of the schema the AI
// writes under, so the model itself can only put a breakdown in "groupBy".
const RANK_WORD = "top|bottom|best|worst|highest|lowest|largest|biggest|smallest";
function withinAsked(question) {
  const q = String(question || "").toLowerCase();
  return (q.match(new RegExp(`\\b(?:${RANK_WORD})\\b`, "g")) || []).length >= 2 && new RegExp(`\\b(?:from|of|among|in|within)\\s+(?:the\\s+|our\\s+)?(?:${RANK_WORD})\\b`).test(q);
}
// The JSON Schema given to Ollama. `names` = { measures: [...], columns: ["Table[Column]", ...] } for "strict".
// { within: false }: without "within" (no ranking inside a ranking asked)
function planJsonSchema(names = null, { within = true } = {}) {
  const measure = nameSchema(names?.measures, { aggregates: true });
  const column = nameSchema(names?.columns);
  const sortBy = names ? { anyOf: [measure, column].map(s => s.anyOf ? s.anyOf : [s]).flat() } : { type: "string", maxLength: 200 };
  const schema = {
    type: "object",
    properties: {
      intent: { type: "string", enum: INTENTS },
      measures: { type: "array", items: measure, maxItems: LIMITS.measures },
      groupBy: { type: "array", items: column, maxItems: LIMITS.groupBy },
      filters: { type: "array", maxItems: LIMITS.filters, items: { type: "object", properties: { column, op: { type: "string", enum: FILTER_OPS }, value }, required: ["column", "op", "value"], additionalProperties: false } },
      having: { type: "array", maxItems: LIMITS.having, items: { type: "object", properties: { measure, op: { type: "string", enum: HAVING_OPS }, value: { type: "number" } }, required: ["measure", "op"], additionalProperties: false } },
      sort: { type: "object", properties: { by: sortBy, direction: { type: "string", enum: DIRECTIONS } }, required: ["by", "direction"], additionalProperties: false },
      top: { type: "integer", minimum: 1, maximum: LIMITS.top },
      compare: { type: "object", properties: { column, from: value, to: value }, required: ["column", "from", "to"], additionalProperties: false },
      within: { type: "object", properties: { column, top: { type: "integer", minimum: 1, maximum: LIMITS.top }, direction: { type: "string", enum: DIRECTIONS }, by: measure }, required: ["column", "top"], additionalProperties: false },
      datePoint: { type: "string", enum: DATE_POINTS },
      calc: { type: "object", properties: { type: { type: "string", enum: CALC_TYPES }, window: { type: "integer", minimum: 2, maximum: 24 }, reset: { type: "string", enum: ["year", "month"] }, threshold: { type: "number", minimum: 0.05, maximum: 0.99 }, direction: { type: "string", enum: DIRECTIONS }, top: { type: "integer", minimum: 1, maximum: LIMITS.top } }, required: ["type"], additionalProperties: false },
      reason: { type: "string", maxLength: 300 }
    },
    required: ["intent"],
    additionalProperties: false
  };
  if (!within) delete schema.properties.within;
  return schema;
}

// Checks a plan's shape and returns a clean copy plus what was changed, or throws PlanError (the AI gets one
// repair call with the reason). Changes are only the ones that keep the plan's meaning: keys this contract
// doesn't have are removed, a single name is made a list, a numeric string is made a number, and a plan with
// measures but no intent is a data plan. Anything else that doesn't fit the contract is refused.
//   from = "ai" | "follow-up": a follow-up plan the bridge made itself may carry its own extra details
//   (period labels on filters and comparisons), which the builder uses; an AI plan may not.
function checkPlanShape(raw, { from = "ai" } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new PlanError("The plan must be a JSON object.");
  // (2.2.59, full review 24 Dec 2026: a list nested 300,000 deep in a saved plan was a server error) no plan is deeper than this
  for (let level = [raw], d = 0; level.length; d++) { if (d > 12) throw new PlanError("The plan is nested too deeply."); level = level.flatMap(x => Object.values(x).filter(v => v && typeof v === "object")); }
  // (2.2.68, audit: a plan sent back with 900 KB of "reason" was kept with the chat, until the memory was full) a real one is a few KB
  if (from === "follow-up" && JSON.stringify(raw).length > 100000) throw new PlanError("The plan is too large.");
  const changes = [];
  const plan = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "measure" && !raw.measures) { plan.measures = [v]; changes.push("measure -> measures"); continue; }
    if (!PLAN_KEYS.includes(k)) { changes.push(`removed "${k}"`); continue; }
    plan[k] = v;
  }
  const list = (k, max) => {
    if (plan[k] === undefined || plan[k] === null) { delete plan[k]; return; }
    if (!Array.isArray(plan[k])) { plan[k] = [plan[k]]; changes.push(`${k} made a list`); }
    // (an AI plan's extra breakdowns, filters and conditions are first cut back to what the question asks for
    // by planning.js groundPlanInQuestion; the DAX builder enforces the limits after that)
    if (from !== "ai" && plan[k].length > max) throw new PlanError(`At most ${max} ${k} are allowed (got ${plan[k].length}).`);
  };
  list("measures", LIMITS.measures); list("groupBy", LIMITS.groupBy); list("filters", LIMITS.filters); list("having", LIMITS.having);
  for (const k of ["measures", "groupBy"]) {
    if (!plan[k]) continue;
    // empty names (a small model writes "groupBy":[""]) are dropped; anything that isn't a name is refused
    const kept = plan[k].filter(x => !(typeof x === "string" && !x.trim()) && x !== null && x !== undefined);
    if (kept.length !== plan[k].length) { changes.push(`removed empty ${k} entries`); plan[k] = kept; }
    for (const x of plan[k]) if (typeof x !== "string" && !(from === "follow-up" && x && typeof x === "object" && x.table && (x.name || x.column))) throw new PlanError(`Every entry in ${k} must be a name.`);
  }
  if (plan.intent === undefined || plan.intent === null || plan.intent === "") {
    if (plan.measures?.length) { plan.intent = "data"; changes.push("intent set to data (measures given)"); }
    else throw new PlanError("The plan has no intent.", `Use "intent": one of ${INTENTS.join(", ")}.`);
  }
  plan.intent = String(plan.intent).toLowerCase().trim();
  // (2.2.53, real-model test) a small model copied the list of choices itself, with a whole plan beside it
  if (!INTENTS.includes(plan.intent) && plan.intent.split(/[|,/]/).some(x => x.trim() === "data") && plan.measures?.length) { plan.intent = "data"; changes.push("intent set to data (several given, with measures)"); }
  if (!INTENTS.includes(plan.intent)) throw new PlanError(`Unknown intent "${plan.intent}".`, `Use one of ${INTENTS.join(", ")}.`);
  if (plan.intent !== "data" && from === "follow-up") throw new PlanError("A follow-up plan must be a data plan.");
  // (2.2.51, live 22 Dec 2026: "return rate above 5%" came as the filter {"measure":"Return %","op":">","value":5}; its
  // "measure" key was removed and the condition lost) a condition on a figure written among the filters is a condition
  if (from === "ai" && Array.isArray(plan.filters)) {
    const moved = plan.filters.filter(f => f && typeof f === "object" && !Array.isArray(f) && typeof f.measure === "string" && f.measure.trim() && !f.column && !f.field);
    if (moved.length) {
      plan.filters = plan.filters.filter(f => !moved.includes(f));
      plan.having = [...(Array.isArray(plan.having) ? plan.having : plan.having ? [plan.having] : []), ...moved.map(f => ({ measure: f.measure, op: f.op ?? f.operator ?? ">", ...(f.value !== undefined ? { value: f.value } : {}) }))];
      changes.push(`condition on ${moved.map(f => f.measure).join(", ")} moved from filters to having`);
      if (!plan.filters.length) delete plan.filters;
    }
  }
  // (2.2.53, security review) what an AI plan compares with is text, a number or a short list of them, and every name in
  // it is text: anything else (an object, a list of thousands) is refused here, not met by surprise later on
  // (a plan sent back by the visual the same, with the ranges the bridge itself writes: { between: [from, to] })
  {
    const range = v => from === "follow-up" && v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && Array.isArray(v.between) && v.between.length === 2 && v.between.every(one);
    const one = v => v === null || v === undefined || typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= MAX_TEXT && !v.includes("\u0000"));
    const many = v => one(v) || (Array.isArray(v) && v.length <= MAX_VALUES && v.every(one));
    const side = v => many(v) || (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every(many));
    // (a name: text, or in a plan sent back by the visual { table, name })
    const name = v => one(v) || (from === "follow-up" && typeof v === "object" && !Array.isArray(v) && Object.values(v).every(one));
    for (const k of ["measures", "groupBy"]) for (const x of plan[k] || []) if (!name(x)) throw new PlanError(`Every entry in ${k} must be a name.`);
    const bad = what => { throw new PlanError(`${what} must be text, a number or a list of at most ${MAX_VALUES} of them.`); };
    for (const f of plan.filters || []) if (f && typeof f === "object") { if (!many(f.value) && !range(f.value)) bad("A filter's value"); if (!name(f.column ?? f.field)) bad("A filter's column"); }
    for (const h of plan.having || []) if (h && typeof h === "object") { if (!one(h.value) || !name(h.measure) || !name(h.than)) bad("A condition's figure and value"); }
    for (const [k, names, sides] of [["compare", ["column"], ["from", "to"]], ["within", ["column", "by"], ["top"]], ["sort", ["by"], []], ["calc", ["type", "than", "window", "threshold", "reset", "target"], []]]) {
      const x = plan[k];
      if (!x || typeof x !== "object" || Array.isArray(x)) continue;
      if (!names.every(n => name(x[n])) || !sides.every(n => side(x[n]))) bad(`"${k}"`);
    }
  }
  if (plan.calc && typeof plan.calc === "object" && plan.calc.target !== undefined && (typeof plan.calc.target !== "number" || !Number.isFinite(plan.calc.target))) throw new PlanError("\"calc\": the target must be a number.");
  for (const f of plan.filters || []) {
    if (!f || typeof f !== "object" || Array.isArray(f)) throw new PlanError("Every filter must be an object with column, op and value.");
    const op = String(f.op ?? f.operator ?? "=").trim().toLowerCase();
    if (![...FILTER_OPS, "==", "!="].includes(op) && !(from === "follow-up" && f.period)) throw new PlanError(`Unsupported filter operator "${f.op}".`, `Use one of ${FILTER_OPS.join(", ")}.`);
    if (from === "ai") for (const k of Object.keys(f)) if (!["column", "field", "op", "operator", "value"].includes(k)) { delete f[k]; changes.push(`removed filter "${k}"`); }
  }
  for (const h of plan.having || []) {
    if (!h || typeof h !== "object" || Array.isArray(h)) throw new PlanError("Every condition must be an object with measure, op and value.");
    const op = String(h.op ?? h.operator ?? "=").trim().toLowerCase();
    if (![...HAVING_OPS.map(o => o.toLowerCase()), "==", "!=", "isblank", "blank_or_zero"].includes(op)) throw new PlanError(`Unsupported condition operator "${h.op}".`, `Use one of ${HAVING_OPS.join(", ")}.`);
  }
  if (plan.top !== undefined && plan.top !== null && plan.top !== "") {
    const n = Number(plan.top);
    if (!Number.isInteger(n) || n < 1 || n > LIMITS.top) throw new PlanError(`top must be a whole number from 1 to ${LIMITS.top}.`);
    if (plan.top !== n) changes.push("top made a number");
    plan.top = n;
  } else delete plan.top;
  if (plan.sort !== undefined && plan.sort !== null) {
    if (typeof plan.sort !== "object" || Array.isArray(plan.sort)) throw new PlanError("sort must be an object with by and direction.");
    if (plan.sort.direction !== undefined && !DIRECTIONS.includes(String(plan.sort.direction).toUpperCase())) throw new PlanError(`sort direction must be ASC or DESC (got "${plan.sort.direction}").`);
  } else delete plan.sort;
  if (plan.datePoint !== undefined && plan.datePoint !== null && !DATE_POINTS.includes(String(plan.datePoint).toLowerCase())) throw new PlanError(`datePoint must be one of ${DATE_POINTS.join(", ")}.`);
  if (plan.compare !== undefined && plan.compare !== null && (typeof plan.compare !== "object" || Array.isArray(plan.compare))) throw new PlanError("compare must be an object with column, from and to.");
  if (plan.within !== undefined && plan.within !== null && (typeof plan.within !== "object" || Array.isArray(plan.within))) throw new PlanError("within must be an object with column and top.");
  // contradictory combinations the builder can't answer: refused here with the reason (one repair call)
  // (a calculation next to a comparison is settled by the question's own words in calculations.js prepareCalc)
  if (plan.compare && plan.datePoint) throw new PlanError("A first/last date question cannot be combined with a comparison.");
  return { plan, changes };
}

module.exports = { withinAsked, CALC_TYPES, FILTER_OPS, HAVING_OPS, PLAN_KEYS, checkPlanShape, planJsonSchema };
