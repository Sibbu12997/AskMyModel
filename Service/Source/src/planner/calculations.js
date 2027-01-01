"use strict";
// Calculations on top of measures (share, YTD, moving average, rank, ratio, vs target, 80/20): read from the question's words.
const { singular } = require("./business-language");
const { resolveColumn } = require("./generic-query-planner");
const { calendar, cat, language, plannerColumns, plannerMeasures, primaryMeasureName } = require("../powerbi/state");
const { detectCalc, measureNamedIn } = require("./words");
const { BridgeError, log } = require("../logging/logger");
const { RATIO_NAME, isPercentMeasure } = require("../answers/formatting");
const { isIllustrativeMeasure } = require("./planning");

const TARGET_MEASURE = /\b(target|budget|quota|goal|plan)\b/i;
// A measure that is already a percentage or a rate
const PERCENT_MEASURE = /%|\b(percent\w*|pct|rate|ratio)\b/i;
// A % / percent / percentage word together with a breakdown ("by area", "area wise", "for each route")
// A measure that is a percentage or a rate by its name or its format ("Call Strike" formatted 0.0%)
// (a share of a rate means nothing: "strike rate % by area" is the rate by area; names like "Call Strike",
// "Coverage", "Productivity" count as rates, as they do for number formatting)
const rateLike = name => {
  const m = cat().measures.find(x => x.name.toLowerCase() === String(name).toLowerCase()) || { name: String(name), formatString: "" };
  return PERCENT_MEASURE.test(m.name) || RATIO_NAME.test(m.name) || isPercentMeasure(m);
};
// ("area sales %": the list is named without "by"; the plan's breakdown, outside the date table, counts too)
const PCT_WORD = /%|\bpercent(?:age)?s?\b|\bpct\b/i;
const percentByBreakdown = (q, plan) => PCT_WORD.test(q) && (/\b(by|wise|per|for each|for every|across)\b/i.test(q)
  || (!/\b(vs|versus|compar\w*|growth|grow\w*|chang\w*|declin\w*|increas\w*|decreas\w*|drop\w*|fell|rose|than|of|on|in)\b/i.test(q)
    && Array.isArray(plan?.groupBy) && plan.groupBy.some(g => { const dt = cat().dateTable; return !dt || !String(g).replace(/'/g, "").toLowerCase().startsWith(`${dt.table.toLowerCase()}[`); })));

// A time breakdown for running totals and moving averages when the question named none: the month.
function monthColumnRef() {
  const dt = cat().dateTable;
  if (!dt) return null;
  // A readable month label ("Aug 2026", "Month Year"), not a sort number ("YearMonthNumber").
  const cols = plannerColumns().filter(c => c.table === dt.table && /text|string/i.test(c.dataType || "") && !/number|\bno\b|sort|key|\bid\b/i.test(c.name));
  const c = cols.find(c => /^month[\s_-]?year$/i.test(c.name)) || cols.find(c => /month/i.test(c.name) && /year/i.test(c.name))
    || cols.find(c => /^month$/i.test(c.name)) || cols.find(c => /month/i.test(c.name));
  return c ? `${c.table}[${c.name}]` : null;
}

// "sales per visit": the measure after "per" when it is a measure, not a breakdown ("sales per route" = by route).
function perMeasure(question, plan) {
  const m = String(question).match(/\bper\s+([a-z][a-z ]{1,30}?)(?:\s+(?:by|for|in|this|last|of)\b|[?.!,]|$)/i);
  if (!m) return null;
  const word = singular(m[1].trim().toLowerCase());
  // (2.2.53, audit: "visits per day" was visits divided by Sales per Day) a period is no figure to divide by: "per day" is
  // the report's own "... per Day" figure, or a split by day (planning.js)
  if (/^(?:working |calendar |active |business )?(?:day|date|week|month|quarter|year|hour)$/.test(word)) return null;
  const mNorm = s => singular(String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").trim());
  const measures = plannerMeasures();
  const already = (plan.measures || []).map(String).find(x => mNorm(x).includes(word));
  if (already) return already;
  let hit = measures.filter(x => mNorm(x.name).split(/\s+/).includes(word) || mNorm(x.name) === word);
  // "per customer" where customer is one of the report's lists: only a plain count of customers divides by it
  // ("Customer Count", "No of Customers"), never a count of a kind of customer (audit 23 Oct 2026: "average
  // sales per customer" was divided by No Sales Customers)
  if (language.nounColumn(word)) hit = hit.filter(x => mNorm(x.name).split(/\s+/).every(t => t === word || /^(count|counts|number|no|nos|num|total|of|#)$/.test(t)));
  return hit.sort((a, b) => a.name.length - b.name.length)[0]?.name || null;
}

// A % figure whose top part is fixed to one member of a list ("Northfield SOS Share %" = Northfield shelf length ÷
// all brands', Northfield being one brand) broken down by that same list: per brand it would read 100% for
// Northfield and 0% (or blank) for the rest. "Share of shelf by brand" asks for each brand's share of the
// bottom part, so the answer is that figure's bottom part (all brands' shelf length) shared across the list.
const exprOf = name => String(cat().measures.find(m => m.name.toLowerCase() === String(name).toLowerCase())?.expression || "");
const refsIn = expr => [...String(expr).matchAll(/(?<![\w'\]])\[([^\]]+)\]/g)].map(m => m[1]);
// The member a figure is fixed to on a list: Actual SOS -> { op: "=", value: "Northfield" } on the brand list,
// Other SOS -> { op: "<>", value: "Northfield" }; null when the figure (or the figures it is made of) is not.
// Read from the model's own DAX, so nothing about the company's brand is written in the bridge or a glossary.
const esc = x => String(x).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function fixedMember(name, col, depth = 0, seen = new Set()) {
  if (depth > 3 || seen.has(String(name).toLowerCase())) return null;
  seen.add(String(name).toLowerCase());
  const e = exprOf(name);
  if (!e) return null;
  const hit = e.match(new RegExp(`'?${esc(col.table)}'?\\s*\\[${esc(col.name)}\\]\\s*(=|<>)\\s*"((?:[^"]|"")*)"`, "i"));
  if (hit) return { op: hit[1], value: hit[2].replace(/""/g, '"') };
  for (const r of refsIn(e)) {
    if (!cat().measures.some(m => m.name.toLowerCase() === r.toLowerCase())) continue;
    const f = fixedMember(r, col, depth + 1, seen);
    if (f) return f;
  }
  return null;
}
const fixesColumn = (name, col) => Boolean(fixedMember(name, col));
const sameText = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
function shareOfFixedColumn(plan, rid) {
  let ms = Array.isArray(plan.measures) ? plan.measures.map(String) : [];
  if (!ms.length || plan.compare) return null;
  const colOf = ref => { try { return resolveColumn(ref, cat()); } catch { return null; } };
  // 1) "northfield share of shelf", "northfield vs competitor share": the member named is the one the figures are
  // fixed to (the company's own brand) — the name says whose figure it is; as a filter it would cut the
  // competitors out of the bottom part (100%) or out of the competitor figure (0).
  if (Array.isArray(plan.filters)) {
    plan.filters = plan.filters.filter(f => {
      if (!f || typeof f !== "object" || !["=", "=="].includes(String(f.op || f.operator || "=")) || Array.isArray(f.value)) return true;
      const col = colOf(f.column || f.field || "");
      if (!col) return true;
      const fixed = ms.map(m => fixedMember(m, col)).filter(Boolean);
      if (!fixed.length || !fixed.every(x => sameText(x.value, f.value))) return true;
      log(rid, "filter_names_own_member", { column: `${col.table}[${col.name}]`, value: f.value });
      return false;
    });
  }
  if (ms.length !== 1 || !rateLike(ms[0])) return null;
  const divide = [...exprOf(ms[0]).matchAll(/DIVIDE\s*\(([\s\S]*?),\s*\[([^\]]+)\]\s*\)/gi)].pop();
  const bottom = divide && cat().measures.find(m => m.name.toLowerCase() === divide[2].toLowerCase() && !m.hidden);
  if (!bottom) return null;
  const note = text => { plan.notes = [...(Array.isArray(plan.notes) ? plan.notes : []), text]; };
  // the top part is fixed to that list (and the bottom part is not)
  const usable = col => col && fixesColumn(ms[0], col) && !fixesColumn(bottom.name, col);
  // 2) "share of shelf by brand": each brand's share of the bottom part (all brands' shelf length)
  for (const g of Array.isArray(plan.groupBy) ? plan.groupBy : []) {
    const col = colOf(g);
    if (!usable(col)) continue;
    log(rid, "share_of_fixed_list", { from: ms[0], to: bottom.name, by: `${col.table}[${col.name}]` });
    plan.measures = [bottom.name];
    note(`${language.measureLabel(ms[0])} is for one ${language.columnNoun(col)} only, so this shows each one's share of ${language.measureLabel(bottom.name).toLowerCase()}.`);
    return { type: "share" };
  }
  // 3) "brandc share of shelf", "brandb sos": another member of that list — its share of the bottom part
  for (const f of Array.isArray(plan.filters) ? plan.filters : []) {
    if (!f || typeof f !== "object" || Array.isArray(f.value) || !["=", "=="].includes(String(f.op || f.operator || "="))) continue;
    const col = colOf(f.column || f.field || "");
    if (!usable(col)) continue;
    log(rid, "share_of_fixed_member", { from: ms[0], to: bottom.name, member: f.value });
    plan.measures = [bottom.name];
    note(`${language.measureLabel(ms[0])} is for one ${language.columnNoun(col)} only, so this shows ${f.value}'s share of ${language.measureLabel(bottom.name).toLowerCase()}.`);
    // (2.2.55: "Ghadeer SOS share % by area" gave each area's part of Ghadeer's own length, under a note saying Ghadeer's share)
    // by a list or over time: its share of that area's or that week's total, all members counted
    return { type: "share", member: `${col.table}[${col.name}]` };
  }
  return null;
}

// A measure the report shows over time through another one (glossary "overTime"): "OOS % by week" is the
// report's OOS% trend, the out-of-stock % on the latest survey day of each week (OOS % Latest Date), so the
// answer matches the report's own chart instead of a whole-week figure that differs from it.
function useTrendMeasure(plan, rid) {
  const map = language.overTime ? language.overTime() : {};
  if (!Object.keys(map).length || !Array.isArray(plan.measures) || !Array.isArray(plan.groupBy) || plan.compare) return;
  const dt = cat().dateTable;
  const unit = plan.groupBy.map(g => { try { return resolveColumn(g, cat()); } catch { return null; } }).find(c => c && dt && c.table === dt.table);
  if (!unit) return;
  plan.measures = plan.measures.map(m => {
    const to = Object.entries(map).find(([k]) => k.toLowerCase() === String(m).toLowerCase())?.[1];
    if (!to) return m;
    log(rid, "trend_measure", { from: m, to });
    plan.notes = [...(Array.isArray(plan.notes) ? plan.notes : []), `As in the report's own trend chart, each ${language.columnNoun(unit)} shows ${String(language.measureLabel(to)).replace(/^O(?=[a-z])/, "o")} in it.`];
    return to;
  });
}

function prepareCalc(plan, question, rid = "-") {
  if (!plan || typeof plan !== "object") return;
  const askedFirst = Array.isArray(plan.measures) ? String(plan.measures[0] || "") : "";
  useTrendMeasure(plan, rid);
  const asked = detectCalc(question);
  // The AI may add a calculation the question does not ask for; only the question's own words decide.
  let calc = asked;
  // "monthly wastage ratio", "wastage percentage by month": the question names a percentage figure of the report
  // by its root word (shapes.js): that figure is the answer, never a share of an amount or a division of two
  // figures made up around it (audit 23 Oct 2026)
  const pctFig = require("./shapes").percentFigureFor(question);
  const isPctFig = (Boolean(pctFig) && (plan.measures || []).map(String).includes(pctFig))
    // (16 Dec 2026) "returns as a percentage of sales": the % figure of the two (plan-checks.js), not a share of the total
    || require("./plan-checks").namesPercentOf(question, askedFirst);
  if (isPctFig && calc && (calc.type === "share" || calc.type === "ratio")) calc = null;
  // (2.2.51, live 22 Dec 2026: "1 of 80 routes make up 2% of wastage % (total 239.3%)") a percentage is never added up
  // across rows: no 80/20 split or running total of figures that are all percentages
  if (calc && (calc.type === "pareto" || calc.type === "running") && Array.isArray(plan.measures) && plan.measures.length
    && plan.measures.every(n => { const m = (cat().measures || []).find(x => x.name === n); return m ? require("../answers/formatting").isPercentMeasure(m) : /%/.test(String(n)); })) calc = null;
  // "order delivery ratio": the word is the name of the report's own ratio figure, already in the plan alone
  // (1.26: was read as "divide two figures" and refused for want of a second one)
  const only = Array.isArray(plan.measures) && plan.measures.length === 1 ? String(plan.measures[0]) : "";
  if (calc && (calc.type === "ratio" || calc.type === "share") && only && rateLike(only) && /ratio|rate|%|percent/i.test(`${only} ${language.measureLabel(only)}`)) calc = null;
  // (a ranking within each group, asked for in so many words, is kept as it is: "top 5 routes for each area",
  // "top 5 routes per month" — never read as sales divided by a "month" figure, or a share; the word "rank" in
  // "for every region, rank the top 5 customers" asks for that same ranking, not a rank of everyone)
  const groupRank = plan.calc && String(plan.calc.type) === "rank" && Number(plan.calc.top) >= 1 && (plan.groupBy || []).length >= 2 && require("./asks").perGroupAsked(question);
  if (groupRank && (!calc || calc.type === "rank" || calc.type === "ratio" || calc.type === "share")) calc = plan.calc;
  // "sales % by area", "area by sales %", "sales percentage by area": each member's share of the total (the
  // total keeps the question's filters, without the breakdown). Not when the question names a measure that is
  // a percentage already ("wastage % on sales by area"): that measure is the answer.
  // ("out of stock % by month": the % word is part of the figure's own business name, "out of stock %" = OOS %,
  // already the plan's figure; never a share of out-of-stock items)
  const firstM = askedFirst;
  const namedWithPct = firstM && rateLike(firstM) && (() => {
    const q = ` ${String(question).toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ")} `;
    const phrases = [firstM, language.measureLabel(firstM), ...language.terms().filter(t => new RegExp(`^\\s*the measure\\s+${firstM.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|\\(|$)`, "i").test(String(t.means || ""))).flatMap(t => String(t.term).split(/\s*\/\s*/))];
    return phrases.some(p => { const n = String(p).toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim(); return /%/.test(n) && n.length > 2 && q.includes(` ${n} `); });
  })();
  // (2.2.56: "out of stock percent by salesman" with OOS % became a share of the out-of-stock items) the words before "percent"
  // are the figure's whole label ("Out-of-stock (OOS) %"), so that figure is asked
  const labelPct = firstM && rateLike(firstM) && (() => {
    const words = t => String(t).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/%|\bper ?cent(?:age)?s?\b|\bpct\b/g, " % ").replace(/[^a-z0-9%]+/g, " ").trim();
    const label = words(language.measureLabel(firstM));
    return /^\S.* %$/.test(label) && ` ${words(question)} `.includes(` ${label} `);
  })();
  // (17 Dec 2026, variety test: "what % of calls were productive for each route" became a share of Planned Calls) "what
  // % of X were / are / that ... Y" asks what part of X is Y: a rate, which the plan's own rate figure answers
  // (2.2.56: "what percent of what we sell ends up thrown away" with Wastage %: the rate of the two figures it names)
  const spokenRate = firstM && rateLike(firstM) && require("./plan-checks").asksRateOfTwo(question);
  const partOf = rateLike(askedFirst) && require("./plan-checks").partOfRate(question, askedFirst);
  // (2.2.51, review round 1: "routes with wastage above 2%" was made each route's share of wastage) a % that is a
  // condition's number ("above 2%") is no "% by" question
  const pctCondition = Boolean(require("./conditions").valueCondition(question)?.pct);
  if (!calc && !groupRank && !isPctFig && !namedWithPct && !labelPct && !spokenRate && !partOf && !pctCondition && percentByBreakdown(question, plan)) {
    const named = measureNamedIn(question);
    const first = Array.isArray(plan.measures) ? plan.measures[0] : null;
    // the measure the % is of: the one the question names in words ("sales"), else the AI's, else the main one
    const base = language.detectMeasure(question.replace(/%|\bpercent(?:age)?s?\b|\bpct\b/gi, " ")) || (first && !rateLike(first) ? String(first) : null) || primaryMeasureName();
    if (!(named && rateLike(named)) && base && !rateLike(base)) {
      calc = { type: "share" };
      if (!first || rateLike(first)) {
        if (first) log(rid, "share_value_measure", { from: first, to: base });
        plan.measures = [base, ...(Array.isArray(plan.measures) ? plan.measures.slice(1).filter(m => String(m) !== base) : [])];
      }
    }
  }
  // ("average sales per customer" broken down by customer is the average per customer, said by the answer:
  // a ratio to a customer count for each customer would be the customer's own sales over 1)
  const perList = (String(question).match(/\bper\s+([a-z]+)/i) || [])[1];
  const perCol = perList ? language.nounColumn(singular(perList.toLowerCase())) : null;
  const byPerList = perCol && (plan.groupBy || []).some(g => String(g).replace(/'/g, "").toLowerCase() === `${perCol.table}[${perCol.name}]`.toLowerCase());
  if (!calc && !groupRank && !isPctFig && /\bper\b/i.test(question) && !byPerList) {
    const extra = perMeasure(question, plan);
    const first = Array.isArray(plan.measures) && plan.measures[0];
    if (extra && first && String(first) !== extra) calc = { type: "ratio" };
  }
  // "what share of orders were cancelled", "% of deliveries that were late": two figures and no list to share
  // across is the first as a percentage of the second (1.26: was the first figure's whole total, "100%")
  if (calc && calc.type === "share" && Array.isArray(plan.measures) && plan.measures.length === 2 && !(plan.groupBy || []).length) calc = { type: "ratio", percent: true };
  // "northfield vs competitor share of shelf": two % figures side by side, never one % divided by the other
  if (calc && calc.type === "ratio" && /\b(vs\.?|versus|against|compared?\s+(?:to|with)|and)\b/i.test(question) && Array.isArray(plan.measures) && plan.measures.length === 2 && plan.measures.every(m => rateLike(m))) {
    log(rid, "calc_dropped", { reason: "two percentages side by side", calc: "ratio" });
    calc = null;
  }
  // (2.2.23) "order vs delivery ratio": with "vs" taken out the words are one ratio figure's own name ("Order-Delivery
  // ratio"), so that figure is the answer, never orders divided by a percentage
  if (calc && calc.type === "ratio" && /\b(vs\.?|versus)\b/i.test(question) && Array.isArray(plan.measures) && plan.measures.length === 2) {
    const sh = require("./shapes");
    const q2 = sh.norm(String(question).replace(/\b(vs\.?|versus)\b/gi, " "));
    const whole = plan.measures.map(String).find(m => rateLike(m) && [m, language.measureLabel(m)].some(p => { const n = sh.norm(p); return n.split(" ").length >= 2 && sh.wordsIn(q2, n); }));
    if (whole) { log(rid, "calc_dropped", { reason: "one figure's own name", calc: "ratio", figure: whole }); plan.measures = [whole]; calc = null; }
  }
  if (!groupRank && (!calc || calc.type === "share")) calc = shareOfFixedColumn(plan, rid) || calc;
  if (!calc) { delete plan.calc; return; }
  if (plan.compare) { log(rid, "calc_dropped", { reason: "comparison", calc: calc.type }); delete plan.calc; return; }
  plan.measures = Array.isArray(plan.measures) ? plan.measures.filter(Boolean) : plan.measure ? [plan.measure] : [];
  if (!plan.measures.length) { const m = measureNamedIn(question) || language.detectMeasure(question) || primaryMeasureName(); if (m) plan.measures = [m]; }

  if (calc.type === "ratio") {
    const extra = perMeasure(question, plan);
    if (extra && !plan.measures.map(String).includes(extra)) plan.measures = [plan.measures[0], extra];
    else if (extra) plan.measures = [plan.measures.find(m => String(m) !== extra) || plan.measures[0], extra];
  }
  if (calc.type === "variance") {
    // (2.2.26) a figure that already IS the comparison with the target ("Sales Target Achievement %", "Sales Target Gap",
    // "Wastage vs Target %") answers "target achievement by route" itself: never actual minus that percentage (live
    // test on the DB model: sales minus the achievement %)
    const already = plan.measures.map(String).find(m => TARGET_MEASURE.test(m) && /achiev|attain|variance|gap|\bvs\b|%/i.test(m));
    if (already) { log(rid, "calc_dropped", { reason: "the figure is already against the target", calc: "variance", figure: already }); delete plan.calc; return; }
    const isTarget = m => TARGET_MEASURE.test(String(m));
    let actual = plan.measures.find(m => !isTarget(m));
    let target = plan.measures.find(isTarget);
    if (!actual) actual = measureNamedIn(question.replace(TARGET_MEASURE, " ")) || primaryMeasureName();
    // Target measures are often hidden helpers; plain target values only (visible ones first).
    // (2.2.50) a fixed target set in the model ("Call Strike Rate Target" = 0.9) is a real target, not a demo figure
    const fixedValue = m => /^\s*-?[\d.]+\s*$/.test(String(m.expression || "").replace(/\/\/.*$/gm, ""));
    const targets = cat().measures.filter(m => TARGET_MEASURE.test(m.name) && (!isIllustrativeMeasure(m) || fixedValue(m)) && !/%|achiev|variance|gap|diff|gauge|axis|colou?r|title|label|note|working\s+days/i.test(m.name))
      .sort((a, b) => Number(Boolean(a.hidden)) - Number(Boolean(b.hidden)));
    // (2.2.50, question audit 22 Dec 2026) the target OF that figure: the one sharing most of its subject words ("Call
    // Strike Rate %" -> "Call Strike Rate Target", "Wastage Value" -> "Wastage Target Qty (Ltr)"), even when the plan
    // already named another (live: strike rate was set against the litres sales target). A figure with no target of its
    // own is said, never measured against another figure's target.
    const GENERIC = /^(value|values|qty|quantity|ltr|ltrs|litre|litres|liter|liters|pcs|amount|amt|total|count|number|target|targets|budget|plan|goal|quota|the|and|per|sar|daily|monthly|month|mtd|ytd|day|today|achieved|actual)$/;
    const subject = n => String(n).toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2 && !GENERIC.test(w)).map(w => w.replace(/(?:age|s)$/, ""));
    const own = subject(actual);
    const score = n => { const s = subject(n); return own.filter(w => s.some(x => x === w || x.startsWith(w) || w.startsWith(x))).length; };
    const best = own.length ? targets.map(m => ({ m, s: score(m.name) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s)[0] : null;
    // (review) a target of no subject of its own ("Target", "Budget", "Monthly Target") is the report's target for its
    // main figure: used when the figure has no target of its own, or the only target there is
    const generic = targets.filter(m => !subject(m.name).length);
    const fallback = generic[0]?.name || (targets.length === 1 ? targets[0].name : null);
    if (best && (!target || score(target) < best.s)) target = best.m.name;
    else if (!best && own.length && (!target || score(target) === 0)) target = fallback;
    if (!target && !own.length) target = targets[0]?.name;   // (a figure with no subject words of its own: the report's target)
    const label = n => String(language.measureLabel(n));
    if (!target && targets.length) {
      throw new BridgeError("no_target", `This report has no target for ${label(actual).toLowerCase()}, so it can't be compared with one. Its targets are for: ${[...new Set(targets.filter(m => !m.hidden).map(m => label(m.name)))].slice(0, 6).join(", ")}.`, 422);
    }
    if (!target) throw new BridgeError("no_target", "This report has no target or budget measure, so actual vs target can't be worked out.", 422);
    // (2.2.50) the same unit on both sides: a target in litres is met by litres, never by the value in SAR (live: "sales
    // vs target" set Sales Value against Sales Target Qty (Ltr), "100% of target"). The figure of the same subject in the
    // target's unit is used ("Sales Achieved Qty (Ltr)" first, else the plainest); none: said.
    const unitOf = n => (/\b(ltrs?|litres?|liters?)\b/i.test(n) ? "ltr" : /\b(pcs|pieces?|units?)\b/i.test(n) ? "pcs" : /\b(qty|quantity|volume)\b/i.test(n) ? "qty" : /%|\brate\b|\bratio\b/i.test(n) ? "pct" : "value");
    // (a fixed target of 1.5 or less is a rate: "Collection Target" = 0.9 is 90%, met by the collection %, not an amount)
    const tdef = cat().measures.find(m => m.name === target);
    const tu = tdef && fixedValue(tdef) && Math.abs(Number(String(tdef.expression).replace(/\/\/.*$/gm, ""))) <= 1.5 ? "pct" : unitOf(target);
    const paired = new Set();
    for (const m of cat().measures) {
      const refs = [...String(m.expression || "").matchAll(/(?<!')\[([^\]]+)\]/g)].map(x => x[1]);
      if (refs.includes(target)) refs.forEach(r => { if (r !== target) paired.add(r); });
    }
    if (tu !== unitOf(actual)) {
      const same = cat().measures.filter(m => !isTarget(m.name) && !isIllustrativeMeasure(m) && unitOf(m.name) === tu && own.length && score(m.name) === own.length && !(tu !== "pct" && /%/.test(m.name)) && !/gap|variance|diff|ly\b|last|prev|ytd|mtd|today|daily|per\b|avg|average/i.test(m.name))
        // (the figure the report's own formulas set against this target first: "FN Collection State" compares
        // [Collection % of Sales] with [Collection Target])
        .sort((a, b) => Number(paired.has(b.name)) - Number(paired.has(a.name)) || Number(/achiev/i.test(b.name)) - Number(/achiev/i.test(a.name)) || Number(Boolean(a.hidden)) - Number(Boolean(b.hidden)) || subject(a.name).length - subject(b.name).length);
      if (same.length) { log(rid, "target_unit_matched", { from: actual, to: same[0].name, target }); actual = same[0].name; }
      else throw new BridgeError("no_target", `${label(target)} is in ${tu === "ltr" ? "litres" : tu === "pcs" ? "pieces" : tu === "pct" ? "percent" : "units"}, and this report has no ${label(actual).toLowerCase()} figure in ${tu === "ltr" ? "litres" : tu === "pcs" ? "pieces" : tu === "pct" ? "percent" : "those units"} to compare with it.`, 422);
    }
    plan.measures = [actual, target];
  }
  if (calc.type === "running" || calc.type === "moving") {
    const dt = cat().dateTable;
    const onDate = g => { try { return resolveColumn(g, cat()).table === dt?.table; } catch { return false; } };
    plan.groupBy = Array.isArray(plan.groupBy) ? plan.groupBy : plan.groupBy ? [plan.groupBy] : [];
    if (!plan.groupBy.some(onDate)) {
      // "YTD sales" with no breakdown is just the year-to-date total: the relative period already gives it.
      if (calc.type === "running" && calc.reset && (plan.filters || []).some(f => f && (f.relative || f.period))) { delete plan.calc; return; }
      const month = monthColumnRef();
      if (month) plan.groupBy.push(month);
    }
    // "rolling 3 month average" is not a filter to the last 3 months: the average needs the months before.
    if (calc.type === "moving" && /\b(rolling|moving)\s+\d+/i.test(question)) plan.filters = (plan.filters || []).filter(f => !(f && f.relative));
    if (plan.top != null && plan.top !== "") delete plan.top;
  }
  if (calc.type === "share" && plan.sort && typeof plan.sort === "object" && !plan.sort.by) delete plan.sort;
  // Year / month to date restarts on the report's own calendar when it has one (a business year starting 4 Jan).
  const own = calc.type === "running" && calc.reset ? calendar()?.[calc.reset] : null;
  if (Array.isArray(own) && own.length) calc.periodStarts = own.map(p => p.from);
  // A monthly moving average checks its window covers whole calendar months (no missing month skipped).
  if (calc.type === "moving") {
    const time = (plan.groupBy || []).map(g => { try { return resolveColumn(g, cat()); } catch { return null; } }).find(c => c && c.table === cat().dateTable?.table);
    if (time && /month/i.test(time.name) && !(Array.isArray(calendar()?.month) && calendar().month.length)) calc.grain = "month";
  }
  plan.calc = calc;
  log(rid, "calc_detected", { calc: JSON.stringify(calc), measures: plan.measures.filter(m => cat().measures.some(x => x.name === m)).join(", ") || `${plan.measures.length} not in the report` });
}

module.exports = { prepareCalc, monthColumnRef, rateLike, fixesColumn: (name, col) => fixesColumn(name, col) };
