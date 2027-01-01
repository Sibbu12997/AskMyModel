"use strict";
// (16 Dec 2026) Checks on an AI plan against the question's own words, after the usual grounding (planning.js) and
// direction fix (asks.js). Found by the real-AI test of 16 Dec 2026 (30 plain questions, the local model): the plan
// named the right things but read them the wrong way. Each check is about the kind of question, never a phrase,
// and only changes what the question itself settles; anything else is left as it was. Nothing names a report's fields.
//   1. a percentage asked of another figure ("returns as a percentage of sales", "share of sales lost to wastage"):
//      the report's % figure made of both (Good Return % on Sales), not the amount or each one's share of the total
//   2. the units twin when no units were asked ("which customers send back the most goods"): the value figure, as the
//      glossary says ("Use X only if the user says units, quantity or volume"); the other way is server.js unitsFigures
//   3. "which <one thing> ... the most": the single one (top 1); "most / least" with no order: ranked that way
//   4. two figures asked side by side ("units sold versus units wasted"): both, when the second one is named plainly
// Returns what changed, for the log.
const { HIGH_RE, LOW_RE, notRanking } = require("./rank-words");

const norm = s => ` ${String(s || "").toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim()} `;
const stem = w => w.replace(/(ies)$/, "y").replace(/([^s])s$/, "$1");
const wordsOf = s => norm(s).trim().split(" ").filter(w => w.length >= 3).map(stem);
const PERCENT_ASKED = /\b(percent|percentage|pct|share|rate|ratio|proportion)\b|%/;
const PERCENT_NAME = /%|\b(percent|percentage|pct|rate|ratio)\b/i;
const UNITS_ASKED = /\b(packs?|bottles?|boxes|box|crates?|trays?|tons?|tonnes?|cans?|units?|quantity|quantities|qty|volume|volumes|pieces|pcs|litres?|liters?|ltrs?|kgs?|kilos?|cases?|cartons?|how many)\b/;
const TIME_NOUN = /^(day|date|week|month|quarter|year)$/;
// words of a figure's name that say how it is measured, not what it is
const PLAIN = new Set(["amt", "amount", "value", "val", "total", "sum", "count", "number", "volume", "vol", "qty", "quantity", "unit", "the", "and"]);

function measuresOf(catalog) {
  try { return require("../powerbi/state").plannerMeasures(); } catch { return (catalog?.measures || []).filter(m => !m.isHidden); }
}
function rename(plan, from, to) {
  plan.measures = plan.measures.map(m => (m === from ? to : m));
  if (plan.sort && plan.sort.by === from) plan.sort.by = to;
  for (const h of Array.isArray(plan.having) ? plan.having : []) if (h && h.measure === from) h.measure = to;
}

// 1. "X as a percentage of Y", "share of Y lost to X": the % figure whose name holds both X and Y
function percentOfFigure(plan, q, catalog) {
  if (!PERCENT_ASKED.test(q) || !/\b(of|on|to|against)\b/.test(q)) return null;
  // (17 Dec 2026, review) a % inside a condition ("where wastage is above 5% of sales") or figures joined ("sales and
  // wastage as % of sales") is no "percentage of another figure" asked for the plan's figure
  if (/\b(above|below|over|under|more than|less than|greater than|higher than|lower than|at least|at most|exceed\w*|where|whose|with)\b/.test(q) && /\d\s*%|\d+\s*(percent|percentage)/.test(q)) return null;
  if (plan.measures.length > 1 || /\band\b|,/.test(q)) return null;
  const qw = new Set(wordsOf(q));
  const pct = measuresOf(catalog).filter(m => PERCENT_NAME.test(m.name));
  for (const used of plan.measures) {
    if (typeof used !== "string" || PERCENT_NAME.test(used)) continue;
    const usedWords = wordsOf(used).filter(w => !PLAIN.has(w));
    if (!usedWords.length) continue;
    // a % figure made of this figure: it has the figure's own words, and every other word of its name is in the
    // question ("Wastage % on Sales" for "share of sales lost to wastage"); at least one such other word ("sales")
    const fits = pct.filter(m => {
      const mw = wordsOf(m.name).filter(w => !PLAIN.has(w) && !/^(percent|percentage|pct|on|of|to)$/.test(w));
      const own = usedWords.every(w => mw.includes(w));
      const others = mw.filter(w => !usedWords.includes(w));
      return own && others.length >= 1 && others.every(w => qw.has(w));
    }).sort((a, b) => a.name.length - b.name.length);
    if (!fits.length || plan.measures.includes(fits[0].name)) continue;
    rename(plan, used, fits[0].name);
    const out = `${used} -> ${fits[0].name} (a percentage of another figure was asked)`;
    if (plan.calc && /share/i.test(String(plan.calc.type || ""))) delete plan.calc;
    return out;
  }
  return null;
}

// 1a. (2.2.56, "what percent of what we sell ends up thrown away" with Wastage and Sales became each item's share of the
// wastage) "what % of A is B", both said with the question's own verbs: the report's one rate made of B
function asksRateOfTwo(question) {
  if (!/\b(?:what|which|how\s+much)\s+(?:%|per\s?cent(?:age)?|share|part|proportion)\s+of\b|^\s*(?:%|percentage)\s+of\b/i.test(String(question))) return null;
  let spoken = [];
  try { spoken = require("./semantic-layer").spokenFigures(question); } catch { return null; }
  // (2.2.59, full review 24 Dec 2026: "what percentage of sales was wasted" came out as sales in % of the wastage) the first one may be said
  // with its own name, right after "of"
  if (new Set(spoken.map(s => s.name)).size === 1) {
    const { namedMeasure } = require("./shapes"), after = norm(String(question).replace(/^.*?\b(?:%|per\s?cent(?:age)?|share|part|proportion)\s+of\s+(?:the\s+|our\s+|my\s+|all\s+)?/i, ""));
    for (const k of [3, 2, 1]) {
      const words = after.split(" ").slice(0, k).join(" ");
      let f = null; try { f = namedMeasure(words); } catch { f = null; }
      if (f && !f.column && f.name && f.name !== spoken[0].name && !after.startsWith(norm(spoken[0].said))) { spoken = [{ ...spoken[0], name: f.name, said: words, figure: words }, ...spoken]; break; }
    }
  }
  return new Set(spoken.map(s => s.name)).size >= 2 ? spoken : null;
}
function percentOfSpoken(plan, question) {
  const spoken = plan.measures.some(m => PERCENT_NAME.test(String(m))) ? null : asksRateOfTwo(question);
  // (2.2.59, review: "what percentage of outstanding is overdue") both by their names: what stands after "of", up to the verb, is the whole
  if (!spoken) {
    const of = String(question).match(/\b(?:what|which|how\s+much)\s+(?:%|per\s?cent(?:age)?|share|part|proportion)\s+of\s+(?:the\s+|our\s+|my\s+|all\s+|total\s+)*(.+?)\s+(?:is|are|was|were|has|have|got|goes|went|comes?)\b/i);
    if (!of || plan.measures.length !== 2 || plan.measures.some(m => PERCENT_NAME.test(String(m))) || (plan.calc && plan.calc.type !== "ratio")) return null;
    let whole = null; try { const f = require("./shapes").namedMeasure(norm(of[1])); whole = f && !f.column ? f.name : null; } catch { whole = null; }
    if (!whole || plan.measures[0] !== whole) return null;
    plan.measures = [plan.measures[1], whole]; plan.calc = { type: "ratio" };
    return `${plan.measures[0]} in % of ${whole} (the question asks for the part in the whole)`;
  }
  const { resolvePercent } = require("./percent-resolver");
  // (review: "what percent of what we throw away was sold") the figure lost is the one said last
  const at = s => norm(question).lastIndexOf(norm(s.said)), last = [...spoken].sort((a, b) => at(b) - at(a))[0];
  const rates = new Set([last].filter(s => plan.measures.includes(s.name)).map(s => { try { return resolvePercent(`${s.figure} %`)?.measure || null; } catch { return null; } }).filter(Boolean));
  if (rates.size !== 1) {
    // (2.2.59: no such rate in the report) worked out from the two: what was said last, in % of the other, never the other way round
    const whole = spoken.find(s => s.name !== last.name);
    if (rates.size || plan.measures.length !== 2 || !whole || plan.measures[0] !== whole.name || plan.measures[1] !== last.name || (plan.calc && plan.calc.type !== "ratio")) return null;
    plan.measures = [last.name, whole.name]; plan.calc = { type: "ratio" };
    return `${last.name} in % of ${whole.name} (the question asks for the part in the whole)`;
  }
  const from = plan.measures.join(" and "), rate = [...rates][0];
  plan.measures = [rate]; delete plan.calc;
  if (plan.sort && !(plan.groupBy || []).includes(plan.sort.by)) plan.sort = { ...plan.sort, by: rate };
  return `${from} -> ${rate} (a percentage of one figure lost to the other was asked)`;
}

// 1b. (16 Dec 2026, 58-question test) a % figure the question names word for word ("sales growth vs previous period" =
// Growth vs Previous Period %, "what share of sales was collected" = Collection % of Sales, "good returns as a
// percentage of sales" = Return %) while the plan has another figure: the named one. Words are read as the figure
// search reads them (retrieval.js: "collected" = collection, "percentage" = %). Only a % figure all of whose words are
// in the question (two or more, or one with a % word asked), and only when the plan's figure isn't such a figure.
function namedPercent(plan, question) {
  // (16 Dec 2026, second model: "what share of sales was collected" planned as Sales Value + Cash Collection %) two
  // figures, one the amount the % is of: read as the one % figure the question names
  if (plan.measures.length === 2 && !plan.compare && !/\band\b|,|\bvs\b|\bversus\b|\bwith\b/i.test(String(question))) {
    let w2; try { w2 = require("./retrieval").wordsOf; } catch { w2 = null; }
    const pctOf = plan.measures.filter(m => typeof m === "string" && PERCENT_NAME.test(m));
    const amounts = plan.measures.filter(m => typeof m === "string" && !PERCENT_NAME.test(m));
    if (w2 && pctOf.length === 1 && amounts.length === 1 && PERCENT_ASKED.test(norm(question))) {
      const q2 = new Set(w2(question)), own2 = n => w2(n).filter(w => w !== "percent" && w !== "%");
      const best2 = measuresOf().filter(m => PERCENT_NAME.test(m.name) && own2(m.name).length >= 2 && own2(m.name).every(w => q2.has(w))
        && own2(amounts[0]).some(w => own2(m.name).includes(w))).sort((a, b) => own2(b.name).length - own2(a.name).length)[0];
      if (best2 && best2.name !== pctOf[0] && !own2(pctOf[0]).every(w => q2.has(w))) {
        const was = plan.measures.join(", ");
        plan.measures = [best2.name];
        if (plan.sort && typeof plan.sort === "object") plan.sort.by = best2.name;
        if (plan.calc && /share|ratio/i.test(String(plan.calc.type || ""))) delete plan.calc;
        return `${was} -> ${best2.name} (the question names that % figure)`;
      }
    }
    return null;
  }
  if (plan.measures.length !== 1) return null;
  let words;
  try { words = require("./retrieval").wordsOf; } catch { return null; }
  const q = new Set(words(question));
  const nq = norm(question);
  // (a % or a rate must be asked: "how many outlets were surveyed" is the count, never % Surveyed Outlet)
  if (!/\b(percent|percentage|pct|share|rate|ratio|proportion|growth|change)\b|%/.test(nq) || /\b(how many|number of|count of)\b/.test(nq)) return null;
  const pctAsked = PERCENT_ASKED.test(nq);
  const own = n => words(n).filter(w => w !== "percent" && w !== "%");
  const covered = n => own(n).filter(w => q.has(w)).length;
  const used = String(plan.measures[0]);
  if (PERCENT_NAME.test(used) && own(used).every(w => q.has(w))) return null;
  const best = measuresOf().filter(m => PERCENT_NAME.test(m.name) && m.name !== used && own(m.name).length >= 1 && own(m.name).every(w => q.has(w))
    && (own(m.name).length >= 2 || pctAsked))
    .sort((a, b) => covered(b.name) - covered(a.name) || a.name.length - b.name.length)[0];
  if (!best) return null;
  // (the plan's own % figure covering more of the question stays; an amount gives way when a % was asked, or when the
  // named % figure covers more of the question: "sales growth vs previous period" over Sales Value)
  if (PERCENT_NAME.test(used) ? covered(best.name) < covered(used) : !(pctAsked && own(best.name).some(w => own(used).includes(w))) && covered(best.name) <= covered(used)) return null;
  rename(plan, used, best.name);
  if (plan.calc && /share|ratio/i.test(String(plan.calc.type || ""))) delete plan.calc;
  // (a comparison the AI made up for "growth vs previous period": the named figure is that comparison already)
  if (plan.compare) delete plan.compare;
  return `${used} -> ${best.name} (the question names that % figure)`;
}

// 2. the units twin with no units asked: the value figure (the glossary's rule read the other way)
function valueNotUnits(plan, q, language) {
  if (UNITS_ASKED.test(q) || typeof language?.unitsAlternative !== "function") return [];
  const out = [];
  for (const m of measuresOf()) {
    const alt = language.unitsAlternative(m.name);
    if (alt && plan.measures.includes(alt) && !plan.measures.includes(m.name)) { rename(plan, alt, m.name); out.push(`${alt} -> ${m.name} (no units were asked)`); }
  }
  // (17 Dec 2026, real-model run: "how much was loaded on each route" answered with Total Load Qty (Pcs); the glossary pairs
  // none of the load figures) the report's own value figure of the same name: "Total Load Qty (Pcs)" -> "Total Load Value"
  const names = new Set(measuresOf().map(x => x.name));
  for (const m of [...plan.measures]) {
    if (typeof m !== "string") continue;
    const v = m.replace(/\s*\b(Qty|Quantity|Volume|Vol)\b(\s*\((Ltr|Pcs|Kg|Cases?)\))?\s*/i, " Value ").replace(/\s+/g, " ").trim();
    if (v !== m && names.has(v) && !plan.measures.includes(v)) { rename(plan, m, v); out.push(`${m} -> ${v} (no units were asked)`); }
  }
  return out;
}

// 2b. (16 Dec 2026, 58-question test) the same figure twice, once in units ("which depot wasted the most" -> Wastage Value
// AND Wastage Actual Qty (Ltr)) when no units were asked: the units one goes; a figure's period variant the question
// doesn't ask for ("SA MTD Wastage Vol" beside Wastage Volume, or alone where the plain one exists): the plain figure
const UNIT_WORD = /^(qty|quantity|volume|vol|unit|units|ltr|ltrs|litre|litres|liter|liters|pcs|piece|pieces|kg|kgs|case|cases)$/;
const SCOPE_WORD = /^(mtd|ytd|wtd|qtd|12w|13w|4w|l12w|lm|pm|ly|py|prev|previous|current|currect|cm|prd|cmp)$/;
// (17 Dec 2026, review: "sales vs LY by route" lost Sales Amt LY) any period or comparison said keeps every period version
const SCOPE_ASKED = /\b(mtd|ytd|wtd|qtd|ly|py|lm|pm|to date|so far|weeks?|months?|years?|quarters?|days?|today|yesterday|last|previous|prior|ago|same period|current|this|since|between|jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|q[1-4]|(19|20)\d\d)\b/;
const ABBR = { vol: "volume", amt: "amount", qty: "quantity", pct: "percent", val: "value" };
const canon = name => String(name).toLowerCase().replace(/[()%#]/g, m => (m === "%" ? " percent " : " ")).split(/[^a-z0-9]+/).filter(Boolean).map(w => ABBR[w] || w);
function sameFigureTwice(plan, q) {
  const out = [];
  const all = measuresOf();
  const unitsAsked = UNITS_ASKED.test(q);
  // a period variant: its words without the leading short code ("SA", "ND") and the period words name another figure
  if (!SCOPE_ASKED.test(q)) {
    plan.measures = plan.measures.map(m => {
      if (typeof m !== "string") return m;
      let w = canon(m);
      if (!w.some(x => SCOPE_WORD.test(x))) return m;
      w = w.filter(x => !SCOPE_WORD.test(x));
      if (/^[A-Z]{2}\s/.test(m)) w = w.slice(1);
      const plain = all.find(x => x.name !== m && JSON.stringify(canon(x.name)) === JSON.stringify(w));
      if (!plain) return m;
      out.push(`${m} -> ${plain.name} (a period version the question doesn't ask for)`);
      if (plan.sort && plan.sort.by === m) plan.sort.by = plain.name;
      return plain.name;
    });
  }
  // the units twin beside its value figure
  if (!unitsAsked && plan.measures.length >= 2) {
    const base = n => canon(n).filter(x => !UNIT_WORD.test(x) && !PLAIN.has(x) && x !== "actual");
    const isUnits = n => canon(n).some(x => UNIT_WORD.test(x));
    const drop = plan.measures.filter(u => typeof u === "string" && isUnits(u) && plan.measures.some(v => v !== u && typeof v === "string" && !isUnits(v)
      && base(v).length && base(v).every(x => base(u).includes(x)) && base(u).every(x => base(v).includes(x))));
    for (const u of drop) out.push(`${u} dropped (the same figure in units; no units were asked)`);
    if (drop.length) {
      plan.measures = plan.measures.filter(m => !drop.includes(m));
      if (plan.sort && drop.includes(plan.sort.by)) plan.sort.by = plan.measures[0];
    }
  }
  const once = [...new Set(plan.measures)];
  if (once.length < plan.measures.length) plan.measures = once;
  return out;
}

// 2c. (16 Dec 2026, second model) "how many orders were cancelled" answered with CancelledOrderNetSalesValue (the value of
// them) when the report has the count, Cancelled Order: a count asked is the count figure whose words are all in the
// planned figure's name and in the question. Only when the planned figure is not a count already.
function countNotValue(plan, question) {
  const q = norm(question);
  if (!/\b(how many|number of|count of)\b/.test(q) || plan.measures.length !== 1) return null;
  const used = String(plan.measures[0]);
  let idx = null;
  try { idx = require("./planning").semanticIndex(); } catch { idx = null; }
  const unit = n => (idx && idx.info && idx.info.get(n) && idx.info.get(n).unit) || null;
  if (unit(used) === "count") return null;
  const words = n => canon(String(n).replace(/([a-z])([A-Z])/g, "$1 $2")).map(stem).filter(w => !PLAIN.has(w) && w !== "of" && w !== "no");
  const have = new Set(words(used)), asked = new Set(q.trim().split(" ").map(stem));
  const best = measuresOf().filter(m => m.name !== used && unit(m.name) === "count")
    .map(m => ({ m, w: words(m.name) })).filter(x => x.w.length >= 2 && x.w.every(w => have.has(w) && asked.has(w)))
    .sort((a, b) => b.w.length - a.w.length)[0];
  if (!best) return null;
  rename(plan, used, best.m.name);
  return `${used} -> ${best.m.name} (a count was asked: how many)`;
}

// 2e. (2.2.53, live 23 Dec 2026: "which customers owe us money" listed 763 customers, each with the count 1) a figure that
// COUNTS the members of a list, broken down by that very list, is 1 on every row. The members themselves were asked: the
// amount the count is about, from the same facts (the figure the count's own words name, else the report's main figure).
// Read from the formula (DISTINCTCOUNT of the key a relationship joins to the list) or, without one, from the name.
// (review) only the members themselves: a column holding their key, code or name; "customers by customer GROUP" is a real count
const nounOfTable = table => stem(String(table).toLowerCase().replace(/^[a-z]{1,4}_/, "").replace(/master$/, ""));
function namesTheMember(table, column, catalog) {
  if ((catalog?.relationships || []).some(r => r.toTable === table && r.toColumn === column)) return true;
  const c = String(column).toLowerCase().replace(/[^a-z]+/g, ""), noun = nounOfTable(table).replace(/[^a-z]+/g, "");
  const rest = noun && c.startsWith(noun) ? c.slice(noun.length) : c;
  return (rest !== c && /^[a-z]{0,2}$/.test(rest)) || /^[a-z]?(?:short|long|full|eng(?:lish)?)?(?:name|code|no|num|number|id|key|desc|description)$/.test(rest);
}
function countsList(name, table, idx, catalog) {
  const x = idx && idx.info && idx.info.get(name);
  if (!x || x.unit !== "count") return false;
  const m = (catalog?.measures || []).find(y => y.name === name), dax = String((m && (m.expression || m.dax)) || "");
  // (only a plain count, or one of the rows where a number is not zero: any other condition, "serviced = 1", is not in the
  // amount, so the amount would list members the count leaves out)
  const COL = "'?([^'\\[(]+?)'?\\s*\\[([^\\]]+)\\]";
  const counted = dax.trim().match(new RegExp(`^DISTINCTCOUNT(?:NOBLANK)?\\s*\\(\\s*${COL}\\s*\\)$`, "i"))
    || dax.trim().match(new RegExp(`^CALCULATE\\s*\\(\\s*DISTINCTCOUNT(?:NOBLANK)?\\s*\\(\\s*${COL}\\s*\\)\\s*,\\s*'?[^'\\[(,]+?'?\\s*\\[[^\\]]+\\]\\s*(?:<>|>)\\s*0\\s*\\)$`, "i"));
  if (dax) return Boolean(counted) && (counted[1] === table || (catalog.relationships || []).some(r => r.active && r.fromTable === counted[1] && r.fromColumn === counted[2] && r.toTable === table));
  // (review) no formula: only a name that says no more than the count ("Customer Count", "Customers with Outstanding");
  // "Route Trip Count" counts trips
  const [first, ...more] = norm(String(name).replace(/([a-z])([A-Z])/g, "$1 $2")).trim().split(" ");
  return stem(first) === nounOfTable(table) && (more[0] === "with" || more.every(w => /^(count|counts|no|num|number|total)$/.test(w)));
}
function countOfItsOwnList(plan, { catalog, say } = {}) {
  const groups = Array.isArray(plan.groupBy) ? plan.groupBy.filter(Boolean) : plan.groupBy ? [plan.groupBy] : [];
  if (groups.length !== 1 || plan.within || typeof groups[0] !== "string") return null;
  const table = groups[0].replace(/^'?([^'[]+)'?\[.*$/, "$1"), column = (groups[0].match(/\[(.+)\]$/) || [])[1] || "";
  if (!namesTheMember(table, column, catalog)) return null;
  let idx = null, shapes = null, main = null;
  try { idx = require("./planning").semanticIndex(); shapes = require("./shapes"); main = require("../powerbi/state").primaryMeasureName(); } catch { return null; }
  const used = plan.measures.find(n => typeof n === "string" && countsList(n, table, idx, catalog));
  if (!used || (Array.isArray(plan.having) ? plan.having : []).some(h => h && h.measure === used && Number(h.value) > 1)) return null;
  if (plan.measures.length > 1) {
    const other = plan.measures.find(n => n !== used);
    rename(plan, used, other); plan.measures = [...new Set(plan.measures)];
    if (Array.isArray(say)) say.push({ from: used, to: other });
    return `${used} left out (it counts the ${table} members the answer lists)`;
  }
  const facts = new Set(idx.info.get(used).facts || []);
  const fits = n => { const y = n && n !== used && idx.info.get(n); return Boolean(y && !y.helper && y.unit !== "count" && (y.facts || []).some(f => facts.has(f))); };
  const about = norm(used).trim().split(" ").filter(w => !PLAIN.has(w) && !/^(with|of|by|for|no)$/.test(w) && !norm(table).includes(` ${stem(w)}`) && !stem(table.toLowerCase()).endsWith(stem(w))).join(" ");
  let to = null;
  if (about) { try { const m = shapes.namedMeasure(about); to = m && m.name; } catch { to = null; } }
  if (!fits(to)) to = about ? null : main;
  if (!fits(to)) return null;
  rename(plan, used, to);
  if (!plan.sort) plan.sort = { by: to, direction: "DESC" };
  // (the members the count leaves out, a customer who owes nothing, are not listed)
  plan.having = [...(Array.isArray(plan.having) ? plan.having : []).filter(h => !(h && h.measure === to && Number(h.value) <= 1)), { measure: to, op: "<>", value: 0 }];
  if (Array.isArray(say)) say.push({ from: used, to });
  return `${used} -> ${to} (a count of the ${table} members, listed by the same members)`;
}
// (2.2.53) the same question read by the rules as one number: "list the customers with outstanding" was "1,037". Asked to
// list or name them ("list", "which", "who", "show the customers who ..."), never when a count is asked.
function listTheCounted(plan, question, { language, catalog, say } = {}) {
  const q = norm(question).trim();
  if (!plan || !Array.isArray(plan.measures) || plan.measures.length !== 1 || plan.compare || plan.calc || (Array.isArray(plan.groupBy) ? plan.groupBy.length : plan.groupBy)) return null;
  if (/\b(how many|number of|count|total|no of)\b/.test(q) || !(/^(please )?(list|which|who|name)\b|\bnames of\b/.test(q) || (/^(please )?(show|give|display|see|get)\b/.test(q) && /\b(who|that|with|whose)\b/.test(q)))) return null;
  let col = null;
  for (const w of q.split(" ").map(stem)) { try { col = language.nounColumn(w); } catch { col = null; } if (col) break; }
  if (!col) return null;
  const next = { ...plan, groupBy: [`${col.table}[${col.name}]`], measures: [...plan.measures] };
  const change = countOfItsOwnList(next, { catalog, say });
  if (!change) return null;
  Object.assign(plan, next);
  return change;
}

// 2d. (16 Dec 2026, live: "which depot wasted the most" answered with Wastage %, Wastage, Wastage % vs LY, ...) one
// figure word asked, several figures planned: the figure the word names (the verb read as Ask My Model's knowledge says,
// "wasted" = wastage), when it is in the plan or every planned figure is a form of it. Never when the question joins
// figures ("and", "vs", "with", a comma) or asks units (the units check above decides those).
function oneFigure(plan, question) {
  if (plan.measures.length < 2) return null;
  const raw = String(question || "").toLowerCase();
  if (/,|\b(and|vs|versus|with|along|alongside|plus|both|compare|compared|against|side by side|as well as|but|while|whereas|yet|though|although|too|also)\b/.test(raw) || UNITS_ASKED.test(norm(raw))) return null;
  // (a share, rate or ratio is two figures, one over the other: "what share of orders got cancelled")
  if (plan.calc || PERCENT_ASKED.test(norm(raw)) || /\b(per|ratio|rate|out of)\b/.test(raw)) return null;
  let named, figureWord;
  try { named = require("./shapes").namedMeasure; figureWord = require("./verbs").figureWord; } catch { return null; }
  const mapped = norm(raw).trim().split(" ").map(w => (typeof figureWord === "function" && figureWord(w)) || w).join(" ");
  let m = null;
  try { m = named(mapped); } catch { m = null; }
  if (!m || !m.name) return null;
  // (only when the question names that one figure: none other is named in what is left of it)
  if (m.phrase) { let other = null; try { other = named(` ${mapped} `.replace(` ${m.phrase} `, " ").trim()); } catch { other = null; } if (other && other.name && other.name !== m.name) return null; }
  const base = canon(m.name).filter(w => !PLAIN.has(w))[0];
  const all = plan.measures.every(x => typeof x === "string" && canon(x).includes(base));
  if (!plan.measures.includes(m.name) && !all) return null;
  const was = plan.measures.join(", ");
  plan.measures = [m.name];
  if (plan.sort && typeof plan.sort === "object") plan.sort.by = m.name;
  if (Array.isArray(plan.having)) plan.having = plan.having.filter(h => !h || h.measure === m.name);
  return `${was} -> ${m.name} (one figure was asked)`;
}

// 3. "which area ... the most": one; "most / least" and no order: ranked that way
function singleOrRanked(plan, q, language, catalog) {
  const out = [];
  const groups = Array.isArray(plan.groupBy) ? plan.groupBy : [];
  if (groups.length !== 1 || plan.compare || plan.calc) return out;
  // (17 Dec 2026, review: "the most recent good returns" was ranked) words that only look like a ranking
  q = notRanking(q);
  const high = HIGH_RE.test(q), low = LOW_RE.test(q);
  if (high === low) return out;
  const said = (q.match(low ? LOW_RE : HIGH_RE) || [])[1];
  const dir = require("./rank-words").judgedDirection(said, plan.measures[0]) || (low ? "ASC" : "DESC");
  const by = plan.measures[0];
  const named = q.match(/\b(?:which|what)\s+([a-z]+)\b/);
  const word = named && named[1];
  const dateTable = catalog?.dateTable?.table;
  const g = String(groups[0]);
  const isGroup = w => {
    if (!w || /s$/.test(w)) return false;                       // "which customers": several, ranked
    if (TIME_NOUN.test(w)) return Boolean(dateTable) && g.replace(/^'/, "").startsWith(dateTable);
    try { const c = language.nounColumn(w); return Boolean(c) && `${c.table}[${c.name}]`.toLowerCase() === g.toLowerCase(); } catch { return false; }
  };
  if ((plan.top == null || plan.top === "") && isGroup(word) && !/\b\d+\b/.test(q.replace(/\b(19|20)\d{2}\b/g, " "))) {
    plan.top = 1;
    out.push(`top 1 (the question asks which ${word})`);
  }
  if (!plan.sort || typeof plan.sort !== "object" || !plan.sort.by) {
    plan.sort = { by, direction: dir };
    out.push(`sorted ${dir} (the question says ${(q.match(low ? LOW_RE : HIGH_RE) || [])[1]})`);
  }
  return out;
}

// 4. "units sold versus units wasted", "sales and returns side by side": the figure named on the other side
const SIDES = /\s(?:versus|vs|against|compared (?:with|to)|alongside|next to)\s/;
function bothFigures(plan, q) {
  const parts = q.replace(/\bside by side\b/g, " versus ").split(SIDES).map(s => s.trim()).filter(Boolean);
  if (parts.length !== 2) return null;
  // (17 Dec 2026, variety test: "sales qty and value by category") a side that is only a measuring word ("value", "qty")
  // shares the other side's thing: "sales qty and value" = sales qty and sales value
  const MEASURING = /^(value|values|amount|qty|quantity|volume|units?|litres?|liters?|ltrs?|pieces?|pcs|count|number)$/;
  const headOf = p => p.replace(/\s+(?:by|per|for|in|each|every)\s.*$/, "").trim().split(" ");
  for (const [i, j] of [[1, 0], [0, 1]]) {
    const mine = headOf(parts[i]), other = headOf(parts[j]);
    if (mine.length === 1 && MEASURING.test(mine[0]) && other.length >= 2 && MEASURING.test(other[other.length - 1]))
      parts[i] = `${other.slice(0, -1).join(" ")} ${parts[i]}`;
  }
  let named, figureWord, language;
  try { named = require("./shapes").namedMeasure; figureWord = require("./verbs").figureWord; language = require("../powerbi/state").language; } catch { return null; }
  // each side's figure: its verb read as the figure ("wasted" = wastage, Ask My Model's knowledge), the units twin when
  // the side says units ("units wasted" = wastage in units)
  const sideFigure = p => {
    const side = p.replace(/\s+(?:by|per|for|in|each|every)\s.*$/, "").trim();
    const units = UNITS_ASKED.test(` ${side} `);
    const plain = side.split(" ").map(w => (typeof figureWord === "function" && figureWord(w)) || w)
      .filter(w => !/^(units?|quantity|qty|volume|pieces|pcs|how|many|much)$/.test(w)).join(" ").trim();
    let m = null;
    try { m = plain ? named(plain) : null; } catch { m = null; }
    const asTyped = () => { try { return named(side); } catch { return null; } };
    if (!m) m = asTyped();
    if (!m) return null;
    if (!units) return { name: m.name };
    // (in units: the figure's units twin, else the figure the words name as typed, "units sold" = Sales Volume)
    let alt = null;
    try { alt = language.unitsAlternative(m.name); } catch { alt = null; }
    return { name: alt || (asTyped() || m).name };
  };
  const found = parts.map(sideFigure);
  if (!found[0] || !found[1] || found[0].name === found[1].name) return null;
  const missing = found.map(f => f.name).filter(n => !plan.measures.includes(n));
  if (missing.length !== 1) return null;
  plan.measures.push(missing[0]);
  return `${missing[0]} added (two figures were asked side by side)`;
}

// (2.2.53, audit: "sales, returns and wastage by route" planned without returns, and not said) figures listed together
// ("A, B and C ..."), every one of them a figure of this report by its whole name: all in the answer, in that order.
// Only when each part of the list is a figure and nothing else, so a list of names or a half-read one changes nothing.
function figuresListed(question, have = []) {
  const head = String(question || "").toLowerCase().replace(/[?.!]+\s*$/, "").split(/\b(?:by|per|for|in|on|at|of|each|every|where|above|below|over|under|last|this|previous|from|during|since|until|today|yesterday|vs|versus|against|compared|across|within|with)\b/)[0]
    .replace(/^\s*(?:please\s+)?(?:(?:show|give|tell|get)(?:\s+me)?|what(?:\s+(?:is|are|was|were))?|list|compare|how\s+much)\s+/, "").replace(/\b(?:the|our|my|total)\s+/g, "").trim();
  const parts = head.split(/\s*(?:,|&|\band\b|\bplus\b|\bas well as\b|\balong\b)\s*/).map(s => norm(s).trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  let named, language;
  try { named = require("./shapes").namedMeasure; language = require("../powerbi/state").language; } catch { return null; }
  const found = [];
  for (const p of parts) {
    let m = null;
    try { m = named(p); } catch { m = null; }
    // (a list's own word, "invoices and customers": its plain count, "Customer Count")
    if (!m || !m.name || stem(norm(m.phrase).trim()) !== stem(p)) {
      let col = null, idx = null;
      try { col = language.nounColumn(stem(p)); idx = require("./planning").semanticIndex(); } catch { col = null; }
      const counts = col ? measuresOf().filter(x => /\b(count|number|no)\b/i.test(x.name) && countsList(x.name, col.table, idx, require("../powerbi/state").cat())).sort((a, b) => a.name.length - b.name.length) : [];
      if (!counts.length) return null;
      m = { name: counts[0].name };
    }
    let alt = null;
    try { alt = language.unitsAlternative(m.name); } catch { alt = null; }
    const used = have.find(x => x === m.name || (alt && x === alt));
    if (!found.includes(used || m.name)) found.push(used || m.name);
  }
  return found;
}
function listedFigures(plan, question) {
  if (plan.calc || plan.datePoint || !Array.isArray(plan.measures)) return null;
  const found = figuresListed(question, plan.measures);
  if (!found) return null;
  const missing = found.filter(n => !plan.measures.includes(n));
  if (!missing.length || !found.some(n => plan.measures.includes(n)) || new Set([...found, ...plan.measures]).size > 4) return null;
  plan.measures = [...found, ...plan.measures.filter(m => !found.includes(m))];
  return `${missing.join(", ")} added (the question lists ${found.length} figures)`;
}

// a % figure the question asks for as "a percentage of" another one: two or more words of its name are in the question
// (used by calculations.js so such a figure is never turned into each member's share of the total)
function namesPercentOf(question, name) {
  const q = norm(question);
  if (!PERCENT_NAME.test(String(name)) || !PERCENT_ASKED.test(q) || !/\b(of|on|to|against)\b/.test(q)) return false;
  const qw = new Set(wordsOf(q));
  const own = wordsOf(name).filter(w => !PLAIN.has(w) && !/^(percent|percentage|pct|on|of|to)$/.test(w));
  // (two of its words in the question, or all of them: "good returns as a percentage of sales" = Return %)
  return own.filter(w => qw.has(w)).length >= 2 || (own.length >= 1 && own.every(w => qw.has(w)));
}

// Does the question name this list? Its words ("route", "routes", "sub areas", "week"), read as the list's own noun
// ("salesman" for Salesman[Salesman Name] and for Or_Salesman[salesmanname1] alike: the orders side has its own lists)
const one = x => x.replace(/men$/, "man").replace(/ies$/, "y").replace(/([^s])s$/, "$1");
function listNamed(col, ws, { language, catalog, isDate }) {
  const ref = String(col).replace(/'/g, "").toLowerCase();
  const c = (catalog?.columns || []).find(x => `${x.table}[${x.name}]`.toLowerCase() === ref);
  let nouns = [];
  try { if (c) nouns = [language.columnNoun(c), ...(language.nounsForTable ? language.nounsForTable(c.table) : [])].filter(Boolean).map(n => one(String(n).toLowerCase())); } catch { nouns = []; }
  return [...ws, ...ws.slice(1).map((x, i) => `${ws[i]} ${x}`)].some(x => {
    const w = one(x);
    if (isDate) return TIME_NOUN.test(w) || /^(daily|weekly|monthly|quarterly|yearly|annual)$/.test(x);
    if (nouns.includes(w)) return true;
    try { const n = language.nounColumn(w) || language.nounColumn(x); return Boolean(n) && `${n.table}[${n.name}]`.toLowerCase() === ref; } catch { return false; }
  });
}

// (16 Dec 2026, 58-question test) "which channel brings the most revenue" planned with no breakdown and no "within": the
// list after "which" is the breakdown (a ranking of it). Only when the plan has no breakdown at all (today's model's
// plans always name one when the question does), and only a list of the report ("which month" is left to the period
// readers).
function whichList(plan, question, { language } = {}) {
  const groups = Array.isArray(plan.groupBy) ? plan.groupBy.filter(Boolean) : plan.groupBy ? [plan.groupBy] : [];
  if (groups.length || plan.within || plan.compare || plan.datePoint) return [];
  // ("which" only: "what customer count..." / "what route wastage in total" ask for a total, review 17 Dec 2026)
  if (/\b(in total|overall|total|altogether|all together)\b/.test(norm(question))) return [];
  const m = norm(question).match(/\bwhich\s+([a-z]+)(?:\s+([a-z]+))?/);
  if (m && /^(count|number|total|amount|value|sum)$/.test(String(m[2] || ""))) return [];
  if (!m) return [];
  let col = null;
  for (const t of [m[2] ? `${m[1]} ${m[2]}` : null, m[1]].filter(Boolean)) {
    if (TIME_NOUN.test(one(t))) return [];
    try { col = language.nounColumn(one(t)) || language.nounColumn(t); } catch { col = null; }
    if (col) break;
  }
  if (!col) return [];
  plan.groupBy = [`${col.table}[${col.name}]`];
  return [`${plan.groupBy[0]} is the breakdown (the question asks which ${m[1]})`];
}

// (16 Dec 2026, second model test) Before grounding: a plan whose only list is in "within" (a ranking INSIDE the top N
// of another list, "bottom 10 items from the top 10 routes") while the question just names that list as the
// breakdown ("loaded onto the vans for each route"): the list is the breakdown, and "within" with its made-up top 10
// goes. Qwen3 4B did this in 13 of 30 questions; Qwen2.5 3B never did (its plans always have groupBy), so its
// answers can't change: this runs only when the plan has no breakdown at all. A nested ranking said in so many words
// ("from the top 10 routes", "among the best 5 areas") keeps its "within". Also: a figure named twice, once.
const NESTED = /\b(?:from|among|of|in|within|inside)\s+(?:the\s+|our\s+)?(?:top|bottom|best|worst|highest|lowest|biggest|largest|smallest)\b/;
function repairFields(plan, question, { language, catalog } = {}) {
  const out = [];
  if (!plan || typeof plan !== "object") return out;
  if (Array.isArray(plan.measures)) {
    const once = [...new Set(plan.measures.map(m => (typeof m === "string" ? m : JSON.stringify(m))))];
    if (once.length < plan.measures.length) { plan.measures = plan.measures.filter((m, i) => plan.measures.findIndex(x => JSON.stringify(x) === JSON.stringify(m)) === i); out.push("a figure named twice, kept once"); }
  }
  const w = plan.within;
  const groups = Array.isArray(plan.groupBy) ? plan.groupBy.filter(Boolean) : plan.groupBy ? [plan.groupBy] : [];
  if (!w || typeof w !== "object" || !(w.column || w.field) || groups.length) return out;
  const q = norm(question);
  if (NESTED.test(q)) return out;
  const col = String(w.column || w.field);
  // the question names that list ("route", "routes", "salesman", "week") as the thing to show
  const dateTable = catalog?.dateTable?.table;
  const isDate = Boolean(dateTable) && col.replace(/^'/, "").startsWith(dateTable);
  const ws = q.trim().split(" ");
  if (!listNamed(col, ws, { language, catalog, isDate })) return out;
  plan.groupBy = [col];
  delete plan.within;
  out.push(`${col} is the breakdown (it was in "within", a ranking inside another list's top N, with nothing to break down)`);
  return out;
}
function repairPlanFields(plan, question, deps = {}) {
  const out = repairFields(plan, question, deps);
  if (plan && typeof plan === "object" && Array.isArray(plan.measures) && plan.measures.length) out.push(...whichList(plan, question, deps));
  return out;
}

function checkPlan(plan, question, { language, catalog, say } = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.measures) || !plan.measures.length) return [];
  const q = norm(question);
  const out = [];
  const two = bothFigures(plan, q); if (two) out.push(two);
  const all = listedFigures(plan, question); if (all) out.push(all);
  const pct = percentOfFigure(plan, q, catalog) || percentOfSpoken(plan, question); if (pct) out.push(pct);
  else { const named = namedPercent(plan, question); if (named) out.push(named); }
  out.push(...valueNotUnits(plan, q, language));
  out.push(...sameFigureTwice(plan, q));
  const counted = countNotValue(plan, question); if (counted) out.push(counted);
  const one = oneFigure(plan, question); if (one) out.push(one);
  const own = countOfItsOwnList(plan, { catalog, say }); if (own) out.push(own);
  out.push(...singleOrRanked(plan, q, language, catalog));
  return out;
}

// (17 Dec 2026, variety test) "what % of calls were productive": what part of X is Y, a rate. True when the question
// asks that and the figure is a rate sharing a word with the question (Productivity % - "productive"), never any rate.
const PART_OF = /(?:%|\bpercent(?:age)?s?\b|\bshare\b|\bproportion\b)\s+of\s+(?:the\s+|our\s+|all\s+)?[a-z ]+?\s+(?:were|are|was|is|that|which|who|got|get|had|have|has)\b/i;
function partOfRate(question, figure) {
  if (!PART_OF.test(String(question || "")) || !/%|\brate\b|ratio|percent/i.test(String(figure || ""))) return false;
  try {
    const { wordsOf } = require("./retrieval");
    const asked = new Set(wordsOf(question));
    return wordsOf(figure).some(w => w !== "%" && w !== "rate" && asked.has(w));
  } catch { return false; }
}
module.exports = { asksRateOfTwo, figuresListed, checkPlan, listTheCounted, namesPercentOf, partOfRate, repairFields: repairPlanFields, _test: { percentOfFigure, bothFigures } };
