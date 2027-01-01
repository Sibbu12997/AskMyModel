"use strict";
const { kindOf } = require("./dax-kind");
// What the report's model means, worked out from its own metadata, for each question the AI plans
// (Ask My Model 1.25, 23 Nov 2026). Nothing in here names a report's measures or tables: it reads them.
//
//   - Each measure: what it is calculated from (the other measures it uses, the tables whose columns it reads,
//     followed through every measure it uses), its business area (sales, order, delivery, activity, inventory,
//     collection, target: from the words of its name, folder and tables), its kind (value, quantity, count,
//     percent), whether it is a report helper (a colour, a title, a constant) or a period version of another.
//   - The relationships as a graph: which tables filter which (a filter flows from the "one" side to the "many"
//     side, both ways on a both-directions or one-to-one relationship; an inactive relationship filters nothing
//     unless a measure turns it on, which a plan can't). So the bridge knows that a list (Customer[Customer Name])
//     can't break down a figure whose tables it doesn't reach (order figures in a model where orders have their
//     own customer list), which would show the same total on every row.
//   - For a question: its business areas, the figures that fit (with a short definition and what they use), the
//     lists that can break those figures down, the date they follow, and what not to do. That goes into the
//     question's own planning message (planning.js), never into the stable instructions, and holds metadata only.
//   - After the AI's plan: a list that can't filter a figure is replaced by the same list of the figure's own
//     tables when there is exactly one (Customer[Customer Name] -> Or_Customer[customername]), else the plan is
//     refused with the lists that would work (one AI repair). Figures of different areas broken down by one list
//     that only reaches some of them are refused with a clear reason (never a repeated, misleading total).
//
// Where the DAX comes from: the live model when Power BI gives it (Desktop), else the report's definition file
// made from its PBIP (model-definition.js; the Power BI Service never gives a viewer the DAX). Without either,
// nothing here changes how a question is answered (the figures' names and the relationships still help).
//
// Isolation: an index belongs to one catalog object (one viewer's read of one model), kept in a WeakMap, so it
// can never serve another viewer or another model, and goes away with the catalog. The definition file is found
// for that model only and used only when it matches it (model-definition.js). Never any data, never a question.
const path = require("path");
const fs = require("fs");
const { createIndex } = require("./retrieval");
const { definitionFor } = require("../powerbi/model-definition");

// ---------------------------------------------------------------- business areas (words, not field names)
// "word*" = any word starting with it; "two words" = that phrase; else the word itself (singular or plural).
// First listed wins a tie ("OrderNetSalesValue" is an order figure, not a sales one). A report can replace or add
// areas with data\semantic-domains.json ({ "domains": [{ "id", "label", "about", "words": [] }] }).
const DEFAULT_DOMAINS = [
  { id: "delivery", label: "Delivery", about: "goods delivered against orders", words: ["deliver*", "fulfil*", "shipped", "shipment*", "undelivered", "pod"] },
  { id: "order", label: "Order", about: "orders taken (presales / booking)", words: ["order*", "booking*", "booked", "presale*", "pre sale", "pre sales", "sales order"] },
  { id: "activity", label: "Activity", about: "visits, calls and route days", words: ["visit*", "call*", "strike*", "productiv*", "coverage", "journey*", "beat", "startend*", "start day", "end day", "route day", "planned customer", "unvisited", "unplanned"] },
  { id: "inventory", label: "Inventory", about: "van and depot stock, loads", words: ["stock*", "inventor*", "load*", "unload*", "closing stock", "begin stock", "opening stock"] },
  { id: "collection", label: "Collection", about: "money collected and owed", words: ["collect*", "outstanding", "overdue", "receivab*", "cash*", "cheque*", "payment*", "ageing", "aging"] },
  { id: "target", label: "Target", about: "targets and achievement", words: ["target*", "budget*", "achiev*", "quota*"] },
  // (16 Dec 2026, live: "how many outlets were surveyed" on a sales report was asked "sales, activity or collection?")
  { id: "merchandising", label: "Merchandising", about: "outlet surveys, shelf share, must-sell lists, planograms", words: ["survey*", "shelf", "shelves", "planogram*", "merchandis*", "posm", "sos", "msl"] },
  { id: "sales", label: "Sales", about: "invoiced sales, returns and wastage", words: ["sale", "sales", "sold", "sell", "selling", "invoice*", "revenue", "turnover", "return*", "wastage*", "damage*", "expir*", "stale*", "gross", "net sales"] }
];
let domainsCache = null;
function domains() {
  if (domainsCache) return domainsCache;
  let list = DEFAULT_DOMAINS;
  try {
    const file = path.join(require("../config/config").DATA_DIR, "semantic-domains.json");
    const j = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (Array.isArray(j.domains) && j.domains.every(d => d && d.id && Array.isArray(d.words))) list = j.domains;
  } catch { /* none: the defaults */ }
  domainsCache = list.map(d => ({ ...d, label: d.label || d.id, match: matcher(d.words) }));
  return domainsCache;
}

// ---------------------------------------------------------------- words
// "OrderNetSalesValue" -> order net sales value; "# of Deliveries" -> number of delivery;
// "bi_dw_analysis_bi_dw_invoicedetail" -> bi dw analysis bi dw invoicedetail
const singular = w => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
function tokens(text) {
  return String(text || "").replace(/#/g, " number ").replace(/%/g, " percent ")
    .replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
function matcher(words) {
  const prefixes = [], exact = new Set(), phrases = [];
  for (const w of words.map(x => String(x).toLowerCase().trim()).filter(Boolean)) {
    if (w.includes(" ")) phrases.push(w);
    else if (w.endsWith("*")) prefixes.push(w.slice(0, -1));
    else { exact.add(w); exact.add(singular(w)); }
  }
  return ws => {
    const line = ` ${ws.join(" ")} `;
    return ws.filter(w => exact.has(w) || exact.has(singular(w)) || prefixes.some(p => w.startsWith(p))).length + phrases.filter(p => line.includes(` ${p} `)).length;
  };
}
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const tableKey = s => singular(norm(s));
// (2.2.23) two tables for the same list: the same words once a short technical prefix is dropped ("Or_Customer" ~
// "Customer", "Dim Item" ~ "Items"); never a longer name that only ends the same ("Or_Sub Area" is not "Area",
// "Or_Customer Category" is not the item "Category": live, "by area" was answered by sub area without a word)
const tableWords = s => singular(norm(String(s || "").replace(/^(?:[A-Za-z]{1,4}_|(?:dim|fact|tbl|vw)[\s_]+)/i, "")));
const sameTableName = (a, b) => a !== b && tableWords(a) === tableWords(b);

// ---------------------------------------------------------------- DAX references
// Comments and text literals out, then every 'Table'[Name], Table[Name] and [Name].
function daxRefs(expr) {
  const body = String(expr || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(\/\/|--).*$/gm, " ").replace(/"(?:[^"]|"")*"/g, '""');
  const out = [];
  const re = /('(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_]*)?\[((?:[^\]]|\]\])+)\]/g;
  let m;
  while ((m = re.exec(body))) out.push({ table: m[1] ? m[1].replace(/^'|'$/g, "").replace(/''/g, "'") : null, name: m[2].replace(/\]\]/g, "]") });
  return out;
}
// A short definition for the AI: the description's first sentence, else the DAX on one line.
function compactDax(expr, max = 110) {
  let s = String(expr || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(\/\/|--).*$/gm, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/'([A-Za-z_][A-Za-z0-9_ ]*)'\[/g, (all, t) => (/\s/.test(t) ? all : `${t}[`)).replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\s*,\s*/g, ", ");
  return s.length > max ? `${s.slice(0, max).replace(/\s+\S*$/, "")} ...` : s;
}
const firstSentence = (t, max = 110) => { const s = String(t || "").replace(/\s+/g, " ").trim().split(/(?<=\.)\s/)[0] || ""; return s.length > max ? `${s.slice(0, max).replace(/\s+\S*$/, "")}...` : s; };

const HELPER_NAME = /colou?r|\btitle\b|\btxt\b|\btext\b|label|icon|spark|tooltip|\bfmt\b|\bformat|\bunit\b|dummy|blank|slicer|button|selected|\bdonut\b|\baxis\b|^(min|max|zero|one)$/i;
const NUMBER_ONLY = /^\s*-?\d+(\.\d+)?\s*$/;
function unitOf(name, formatString, expr) {
  const n = String(name);
  if (/%/.test(String(formatString || "")) || /%|\bratio\b|\brate\b|\bstrike rate\b|productivity|\bshare\b|percent|\bpct\b/i.test(n)) return "percent";
  if (/^\s*#|\bcount\b|number of|\bno\.? of\b|\bnos?\b/i.test(n) || /^\s*(CALCULATE\s*\(\s*)?(DISTINCTCOUNT|COUNTROWS|COUNTA?|COUNTX)\s*\(/i.test(String(expr || ""))) return "count";
  if (/qty|quantity|volume|\bvol\b|\bunits?\b|pieces|\bpcs\b|\bkg\b|cases?\b|\bctn\b|\bltr?\b|litre|liter/i.test(n)) return "quantity";
  if (/amt|amount|value|sales|revenue|price|cost|collection|outstanding|overdue|\baed\b|\bsar\b/i.test(n) || /[$€£¥]|\baed\b|\bsar\b/i.test(String(formatString || ""))) return "value";
  return "number";
}
const UNIT_WORDS = { percent: /%|\bpercent|\bratio\b|\brate\b|\bshare\b/i, count: /\bhow many\b|\bcount\b|\bnumber of\b|#|\bno\.? of\b/i,
  quantity: /\bqty\b|quantit|\bvolume\b|\bvol\b|\bunits?\b|\bpieces\b|\bpcs\b|\bkg\b|\bcases?\b/i, value: /\bvalue\b|\bamount\b|\bamt\b|\brevenue\b|\bmoney\b|\baed\b|\bsar\b|\bworth\b/i };
const NAME_STOP = new Set(["of", "on", "the", "number", "total", "by", "per", "and", "vs", "in"]);
const unitsAsked = q => Object.keys(UNIT_WORDS).filter(u => UNIT_WORDS[u].test(q));

// ---------------------------------------------------------------- the index for one catalog
const INDEXES = new WeakMap();   // catalog.measures (one viewer's read of one model) -> { stamp, index }
function indexFor(catalog, where = {}) {
  if (!catalog || !Array.isArray(catalog.measures)) return null;
  // (2.2.53) every step of a question asks for the index, and each time the definition's folder was read from disk: once a
  // second is enough (kept per viewer's read of the model, as the index is)
  const have = INDEXES.get(catalog.measures), now = Date.now(), at = JSON.stringify(where);
  if (have && have.where === at && now - have.checked < 1000) return have.index;
  const hit = definitionFor(catalog, where);
  const stamp = hit ? hit.stamp : "none";
  if (have && have.stamp === stamp) { have.checked = now; have.where = at; return have.index; }
  const index = buildIndex(catalog, hit ? hit.def : null);
  index.definition = hit ? { file: path.basename(path.dirname(hit.file)), share: Math.round(hit.share * 100) } : null;
  INDEXES.set(catalog.measures, { stamp, index, checked: now, where: at });
  return index;
}

function buildIndex(catalog, def) {
  const dateTable = catalog.dateTable?.table || null;
  const k = (t, n) => `${t}\u0001${n}`;
  const defMeasures = new Map(), defColumns = new Map(), defTables = new Map();
  for (const t of def?.tables || []) {
    defTables.set(t.name, t);
    for (const m of t.measures || []) defMeasures.set(k(t.name, m.name), m);
    for (const c of t.columns || []) defColumns.set(k(t.name, c.name), c);
  }
  const measureByName = new Map();
  for (const m of catalog.measures) if (!measureByName.has(m.name.toLowerCase())) measureByName.set(m.name.toLowerCase(), m);
  const columnsOf = new Map();
  for (const c of catalog.columns) { const t = c.table.toLowerCase(); if (!columnsOf.has(t)) columnsOf.set(t, new Map()); columnsOf.get(t).set(c.name.toLowerCase(), c); }
  const tableName = new Map(catalog.columns.map(c => [c.table.toLowerCase(), c.table]));
  const exprOf = m => m.expression || defMeasures.get(k(m.table, m.name))?.expression || "";
  const descOf = m => m.description || defMeasures.get(k(m.table, m.name))?.description || "";
  const hasDax = catalog.measures.some(m => exprOf(m));

  // direct references of each measure
  const direct = new Map();
  for (const m of catalog.measures) {
    const deps = new Set(), cols = new Set();
    for (const r of daxRefs(exprOf(m))) {
      const t = r.table && tableName.get(r.table.toLowerCase());
      const col = t ? columnsOf.get(t.toLowerCase()).get(r.name.toLowerCase()) : null;
      if (col) { cols.add(k(col.table, col.name)); continue; }
      const dep = measureByName.get(r.name.toLowerCase());
      if (dep && dep !== m) deps.add(dep.name);
    }
    direct.set(m.name, { deps, cols });
  }
  // everything a measure uses, through the measures it uses
  const closure = new Map();
  const close = (name, seen = new Set()) => {
    if (closure.has(name)) return closure.get(name);
    if (seen.has(name)) return { deps: new Set(), cols: new Set() };
    seen.add(name);
    const d = direct.get(name) || { deps: new Set(), cols: new Set() };
    const out = { deps: new Set(d.deps), cols: new Set(d.cols) };
    for (const dep of d.deps) { const c = close(dep, seen); c.deps.forEach(x => out.deps.add(x)); c.cols.forEach(x => out.cols.add(x)); }
    closure.set(name, out);
    return out;
  };

  // relationships: which tables a filter on a table reaches (inactive ones filter nothing)
  const edges = new Map();
  const edge = (a, b) => { if (!edges.has(a)) edges.set(a, new Set()); edges.get(a).add(b); };
  for (const r of catalog.relationships || []) {
    if (!r.active) continue;
    const oneToOne = /one/i.test(String(r.toCardinality || "one")) && /one/i.test(String(r.fromCardinality || ""));
    edge(r.toTable, r.fromTable);
    if (r.both || oneToOne) edge(r.fromTable, r.toTable);
  }
  const reachMemo = new Map();
  const reach = table => {
    if (reachMemo.has(table)) return reachMemo.get(table);
    const seen = new Set([table]), todo = [table];
    while (todo.length) for (const n of edges.get(todo.pop()) || []) if (!seen.has(n)) { seen.add(n); todo.push(n); }
    reachMemo.set(table, seen);
    return seen;
  };
  // the date column each table is filtered by the date table through (order[transactiondate] -> Calendar[Date])
  const dateLinks = new Map();
  for (const r of catalog.relationships || []) if (r.active && r.toTable === dateTable) dateLinks.set(r.fromTable, { column: r.fromColumn, to: r.toColumn });

  const related = catalog.related || new Set();
  const domainList = domains();
  const domainScores = parts => {
    const s = new Map();
    for (const [text, w] of parts) { const ws = tokens(text); for (const d of domainList) { const n = d.match(ws); if (n) s.set(d.id, (s.get(d.id) || 0) + n * w); } }
    return domainList.filter(d => s.get(d.id)).sort((a, b) => s.get(b.id) - s.get(a.id) || domainList.indexOf(a) - domainList.indexOf(b)).map(d => d.id);
  };

  // (2.2.24) what each formula gives back, read from the DAX itself (dax-kind.js): text, a yes/no flag, the page's
  // own selection or a rank within it is something a page shows, not a figure to ask about
  const kinds = new Map();
  const kindOfMeasure = name => {
    const key = String(name).toLowerCase();
    if (kinds.has(key)) return kinds.get(key);
    kinds.set(key, "number");   // (a formula that reaches itself is not followed)
    const km = measureByName.get(key);
    const e = km ? exprOf(km) : "";
    const kd = e ? kindOf(e, { measureKind: kindOfMeasure }) : "number";
    kinds.set(key, kd);
    return kd;
  };
  const info = new Map();
  for (const m of catalog.measures) {
    const c = close(m.name);
    const tables = new Set([...c.cols].map(x => x.split("\u0001")[0]));
    // (a list table a measure only reads codes or names of, such as Customer in "customers with no sales", is not one
    // of its facts when it filters another of them; a table it adds up numbers of always is)
    const linked = [...tables].filter(t => t !== dateTable && related.has(t));
    const numeric = t => [...c.cols].some(x => { const [tt, n] = x.split("\u0001"); return tt === t && /int|number|decimal|double|currency/i.test(columnsOf.get(tt.toLowerCase())?.get(n.toLowerCase())?.dataType || ""); });
    const facts = linked.filter(t => numeric(t) || !linked.some(o => o !== t && reach(t).has(o) && !reach(o).has(t)));
    const expr = exprOf(m);
    const raw = String(expr);
    const constant = NUMBER_ONLY.test(raw);
    const kind = kindOfMeasure(m.name);
    const helper = constant || HELPER_NAME.test(m.name) || /"#[0-9a-f]{3,8}"/i.test(raw) || /^\s*(UNICHAR|FORMAT|CONCATENATE|SELECTEDVALUE)\s*\(/i.test(raw) || kind !== "number";
    const base = m.name.match(/^(.+?)[ _-]+([A-Za-z]{1,6})$/);
    const variantOf = base && measureByName.has(base[1].toLowerCase()) && c.deps.has(measureByName.get(base[1].toLowerCase()).name) ? measureByName.get(base[1].toLowerCase()).name : null;
    const doms = domainScores([[m.name, 3], [m.folder || "", 2], ...facts.map(t => [t, 2]), [m.table, 1]]);
    info.set(m.name, { name: m.name, table: m.table, hidden: m.hidden, deps: [...(direct.get(m.name)?.deps || [])], allDeps: [...c.deps], tables: [...tables], facts,
      unit: unitOf(m.name, m.formatString, raw), helper, kind, constant, variantOf, domains: doms, domain: doms[0] || null,
      description: descOf(m), definition: firstSentence(descOf(m)) || (expr ? `= ${compactDax(expr)}` : ""), hasDax: Boolean(expr) });
  }
  // (2.2.24) a formula that itself reads no column and uses only helpers is one too (a colour's red part: "INV Theme R")
  for (let again = true; again;) {
    again = false;
    for (const x of info.values()) {
      if (x.helper || !x.hasDax || !x.deps.length || direct.get(x.name)?.cols?.size) continue;
      if (x.deps.every(d => info.get(d)?.helper)) { x.helper = true; again = true; }
    }
  }
  // a fact table = one a measure aggregates; text columns there that look like numbers or dates are noted
  const factTables = new Set([...info.values()].flatMap(x => x.facts));
  const textNumbers = new Map();
  for (const c of catalog.columns) {
    if (!factTables.has(c.table) || c.hidden || !/text|string/i.test(c.dataType || "")) continue;
    if (/qty|quantity|amount|amt|value|price|date|volume/i.test(c.name)) { if (!textNumbers.has(c.table)) textNumbers.set(c.table, []); textNumbers.get(c.table).push(c.name); }
  }
  // a table related to the date table through a date stored as TEXT: Power BI matches no row of it to a calendar date
  // (live 23 Nov 2026, the sales report: delivery[deliverydate] "01-Aug-24 12:00:00 AM" -> Calendar[Date]; 76,688 delivery rows,
  // none in any date range), so any period filter leaves figures on it empty
  const textDated = new Map();
  for (const [t, l] of dateLinks) {
    const c = catalog.columns.find(x => x.table === t && x.name === l.column);
    if (c && /text|string/i.test(c.dataType || "")) textDated.set(t, l.column);
  }
  return { catalog, dateTable, hasDax, info, reach, dateLinks, textDated, factTables, textNumbers, domainScores, tables: new Set(tableName.values()) };
}

// ---------------------------------------------------------------- what can break down what
// true / false, or null when the bridge can't tell (no DAX for the figure, a raw count of a table...)
function factsOfMeasure(index, m) {
  const s = typeof m === "object" && m ? (m.measure || m.name || "") : String(m || "");
  const raw = s.match(/^\s*(?:COUNTROWS|DISTINCTCOUNT|SUM|AVERAGE|MIN|MAX)\s*\(\s*('(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_ ]*?)\s*[[)]/i);
  if (raw) { const t = raw[1].replace(/^'|'$/g, "").replace(/''/g, "'"); const real = [...index.tables].find(x => x.toLowerCase() === t.toLowerCase()); return real && real !== index.dateTable ? [real] : []; }
  const x = index.info.get(s) || [...index.info.values()].find(v => v.name.toLowerCase() === s.toLowerCase());
  return x ? x.facts : [];
}
function columnFilters(index, columnTable, facts) {
  if (!facts.length) return null;
  const r = index.reach(columnTable);
  return facts.some(f => r.has(f));
}

// (2.2.26, the owner's live test of 26 Nov 2026: the report's Ageing Analysis shows ~235M in each of four age buckets,
// 941M in all, while the total outstanding is 249M) A list that reaches a figure's table only by going UP a
// relationship (from its many side to its one side, which only a both-ways relationship allows) and then down again:
// the bucket of an invoice filters its CUSTOMER, and the customer's whole outstanding is counted in every bucket the
// customer has an invoice in. Such a split overlaps: its values don't add up to the total. Read from the model's
// relationships only. Returns null (the list splits the figure: each row counted once), or { via: "<one-side table>" }.
function overlapVia(catalog, listTable, facts) {
  if (!catalog || !listTable || !Array.isArray(facts) || !facts.length) return null;
  const rels = (catalog.relationships || []).filter(r => r && r.active !== false && r.fromTable && r.toTable);
  const lc = s => String(s).toLowerCase();
  const many = r => !/^one$/i.test(String(r.fromCardinality || "many"));
  const oneToOne = r => /^one$/i.test(String(r.fromCardinality || "")) && /^one$/i.test(String(r.toCardinality || "one"));
  // filter flows from a relationship's one side to its many side; both ways only when the relationship says so
  const down = t => rels.filter(r => lc(r.toTable) === lc(t) || (oneToOne(r) && lc(r.fromTable) === lc(t))).map(r => (lc(r.toTable) === lc(t) ? r.fromTable : r.toTable));
  const up = t => rels.filter(r => r.both && many(r) && !oneToOne(r) && lc(r.fromTable) === lc(t)).map(r => r.toTable);
  const want = new Set(facts.map(lc));
  if (want.has(lc(listTable))) return null;
  // reached going down only: a clean split
  const seen = new Set([lc(listTable)]);
  const queue = [listTable];
  while (queue.length) {
    const t = queue.shift();
    for (const n of down(t)) { if (want.has(lc(n))) return null; if (!seen.has(lc(n))) { seen.add(lc(n)); queue.push(n); } }
  }
  // reached only after going up a both-ways relationship: an overlapping split
  const seen2 = new Set([lc(listTable)]);
  const q2 = [{ t: listTable, via: null }];
  while (q2.length) {
    const { t, via } = q2.shift();
    for (const n of up(t)) if (!seen2.has(lc(n))) { seen2.add(lc(n)); q2.push({ t: n, via: via || n }); }
    for (const n of down(t)) {
      if (want.has(lc(n)) && via) return { via };
      if (!seen2.has(lc(n))) { seen2.add(lc(n)); q2.push({ t: n, via }); }
    }
  }
  return null;
}

// ---------------------------------------------------------------- the question's context (metadata only)
// the tables of the lists code read from the question ("by region" -> Or_Region), not the date table
function hintTablesOf(index, hints) {
  const out = [];
  for (const b of hints?.breakdowns || []) {
    const m = String(b.column || "").match(/^'?(.+?)'?\[/);
    const t = m && [...index.tables].find(x => x.toLowerCase() === m[1].replace(/''/g, "'").toLowerCase());
    if (t && t !== index.dateTable && !out.includes(t)) out.push(t);
  }
  return out;
}
// (word order phrases are not the Order area: "in order of sales", "order by", "descending order")
const NOT_AN_AREA = /\b(in order( of| to)?|order by|sort(ed)? order|(ascending|descending|reverse|alphabetical|same|that|this|what) order|in the order)\b/gi;
function questionDomains(index, question) {
  return index.domainScores([[String(question || "").replace(NOT_AN_AREA, " "), 1]]);
}
// The business areas a question names that this model has NO figure for (live, 23 Nov 2026: "How many deliveries this
// month?" on a report whose model has no delivery data was answered with Load Amt; "Orders vs deliveries by month"
// with Sales Volume). Read from the names of the model's own measures, folders and tables (no DAX needed): an area
// counts as present when a measure the viewer can use, or a visible table, carries its words. [] when all are there.
const GUARDED_AREAS = new Set(["order", "delivery", "merchandising"]);
function missingAreas(index, question, { measures = [], tables = [] } = {}) {
  if (!index) return [];
  const asked = questionDomains(index, question);
  if (!asked.length) return [];
  const present = new Set();
  for (const m of measures) { const x = index.info.get(m.name); if (x && !x.helper) x.domains.forEach(d => present.add(d)); }
  for (const t of tables) index.domainScores([[t, 1]]).forEach(d => present.add(d));   // (visible tables, columns and glossary terms)
  // Only the areas this check was made for (orders, deliveries and (16 Dec 2026) merchandising: their words are distinct, and a model without them
  // was answered with another figure); sales, stock, visits, collections and targets keep the planner's own checks
  // (their words are also column and measure words of many models: "revenue", "outstanding").
  return asked.filter(d => !present.has(d) && GUARDED_AREAS.has(d)).map(d => domains().find(x => x.id === d)).filter(Boolean)
    .map(d => ({ id: d.id, label: d.label, present: domains().filter(x => present.has(x.id)).map(x => x.label) }));
}
// The question's context for the AI: { text, measures: [names], columns: [Table[Column]], domains, ambiguous }
// measures / columns = what the planner may use (visible, as the catalog gives this viewer).
function contextFor(index, question, { measures, columns, hints = null, label = n => n, limitMeasures = 5, limitColumns = 6 } = {}) {
  if (!index || !index.hasDax) return null;
  const q = String(question || "");
  const qWords = tokens(q).map(singular);
  const asked = questionDomains(index, q);
  const usable = (measures || []).filter(m => { const x = index.info.get(m.name); return x && !x.helper && !x.hidden; });
  if (!usable.length) return null;
  // "orders by customer", "deliveries last week": an area's thing in the plural, with no value or quantity word,
  // asks how many (when that area has a count figure)
  const units = unitsAsked(q);
  if (!units.length && tokens(q).some(w => w.endsWith("s") && !w.endsWith("ss") && singular(w) !== w && !/^sales$/.test(w) &&
    domains().some(d => d.match([w]) && usable.some(m => index.info.get(m.name).domain === d.id && index.info.get(m.name).unit === "count")))) units.push("count");
  const hintTables = hintTablesOf(index, hints);
  const domainOf = id => domains().find(d => d.id === id);
  // figures that fit: words of the name, its definition, area and tables, then the area and kind the question asks for
  const docs = usable.map(m => { const x = index.info.get(m.name); return { id: m.name, text: [tokens(m.name).join(" "), label(m.name), m.folder || "", x.description, x.domains.map(d => domainOf(d)?.label).join(" "), x.facts.map(t => tokens(t).join(" ")).join(" ")].join(" ") }; });
  const dk = docs.map(d => d.text).join("\u0001");
  if (index._figureWords?.key !== dk) index._figureWords = { key: dk, bm: createIndex(docs) };
  const bm = new Map(index._figureWords.bm.search(q).map(h => [h.id, h.score]));
  const named = n => { const t = ` ${tokens(n).map(singular).join(" ")} `; return t.trim().length >= 3 && ` ${qWords.join(" ")} `.includes(t); };
  const scored = usable.map(m => {
    const x = index.info.get(m.name);
    const isNamed = named(m.name) || named(label(m.name));
    let s = bm.get(m.name) || 0;
    if (isNamed) s += 8;
    // a question that names its area gets that area's figures only (and any figure it names)
    if (asked.length && !asked.includes(x.domain) && !isNamed) return null;
    if (asked.length) s += 4;
    // a list the question breaks down by that can't filter the figure: it would repeat one total on every row
    if (hintTables.length && x.facts.length && !hintTables.every(t => columnFilters(index, t, x.facts))) s -= 5;
    if (units.length) s += units.includes(x.unit) ? 2 : -1;
    else s += x.unit === "value" ? 1 : x.unit === "percent" ? -1.5 : 0;   // (plain values first, as the instructions say)
    // a period version of another figure (a report card's "_PrD") only when named; the plan's periods do that job
    if (x.variantOf && !isNamed) s -= 6;
    if (!x.facts.length) s -= 2;
    // name words the question doesn't use ("cancelled" in Cancelled Order for "orders by customer") weigh against
    const nw = [...new Set(tokens(m.name).map(singular).filter(w => w.length > 1 && !NAME_STOP.has(w)))];
    const covered = w => qWords.includes(w) || domainOf(x.domain)?.match([w]) || units.some(u => UNIT_WORDS[u].test(w));
    if (nw.length) s -= 2 * nw.filter(w => !covered(w)).length / nw.length;
    return { m, x, s, isNamed };
  }).filter(v => v && v.s > 0).sort((a, b) => b.s - a.s);
  // at least the best figure of each area the question names (ordered vs delivered vs sold)
  const pick = [];
  for (const d of asked) { const best = scored.find(v => v.x.domain === d); if (best && !pick.includes(best)) pick.push(best); }
  for (const v of scored) { if (pick.length >= limitMeasures) break; if (!pick.includes(v)) pick.push(v); }
  if (!pick.length) return null;
  const chosen = pick.slice(0, limitMeasures);
  const facts = [...new Set(chosen.flatMap(v => v.x.facts))];

  // lists that break the chosen figures down: the ones the question's words name first, then each table's name
  // list; for a word naming a list the figures' tables don't reach, the same list of their own tables
  const ref = c => `${c.table}[${c.name}]`;
  const cols = (columns || []).filter(c => c.table !== index.dateTable);
  const reachesAll = c => chosen.every(v => !v.x.facts.length || columnFilters(index, c.table, v.x.facts));
  const reachesSome = c => chosen.some(v => v.x.facts.length && columnFilters(index, c.table, v.x.facts));
  const good = cols.filter(reachesAll);
  const isLabel = c => /text|string/i.test(c.dataType || "") && /name|description/i.test(c.name) && !/^arb|address/i.test(c.name);
  const wantsCode = /\b(code|id|number|no)\b/i.test(q);
  const named1 = c => /text|string/i.test(c.dataType || "") && tokens(c.name).some(w => w.length > 2 && qWords.includes(singular(w)));
  const cdocs = good.filter(c => isLabel(c) || named1(c) || (wantsCode && /(code|id|no)$/i.test(c.name))).map(c => ({ id: ref(c), text: `${tokens(c.table).join(" ")} ${tokens(c.name).join(" ")}`, label: isLabel(c) }));
  const hits = cdocs.length ? createIndex(cdocs).search(q).map(h => ({ ...h, label: cdocs.find(d => d.id === h.id).label })).sort((a, b) => b.score - a.score || b.label - a.label).map(h => h.id) : [];
  const hinted = (hints?.breakdowns || []).map(b => String(b.column).replace(/'/g, "")).filter(h => good.some(c => ref(c) === h));
  const byTable = new Map();
  for (const c of good) if (isLabel(c) && !byTable.has(c.table)) byTable.set(c.table, ref(c));
  const listRefs = [...new Set([...hinted, ...hits.slice(0, 3), ...byTable.values()])].slice(0, limitColumns);
  // words of the question that name a list the figures can't use (Customer, for order figures)
  const wrong = [];
  for (const c of cols.filter(c => !reachesSome(c))) {
    const t = tokens(c.table).map(singular);
    if (t.length && t.every(w => qWords.includes(w)) && !wrong.includes(c.table)) wrong.push(c.table);
  }
  const instead = wrong.map(t => { const same = good.find(c => isLabel(c) && sameTableName(c.table, t)); return same ? `not ${t}[...] but ${ref(same)}` : `not ${t}[...]`; }).slice(0, 3);

  const lines = [`Model context for this question (from this report's model):`];
  const areas = [...new Set([...asked, ...chosen.map(v => v.x.domain).filter(Boolean)])].map(domainOf).filter(Boolean);
  if (areas.length) lines.push(`Area: ${areas.map(d => `${d.label}${d.about ? ` = ${d.about}` : ""}`).join("; ")}.`);
  lines.push("Figures that fit (name [area, kind]: definition):");
  for (const v of chosen) lines.push(`- ${v.m.name} [${domainOf(v.x.domain)?.label || "-"}, ${v.x.unit}]${v.x.definition ? `: ${v.x.definition}` : ""}`);
  if (listRefs.length) lines.push(`Lists for these figures: ${listRefs.join(", ")}.`);
  if (instead.length) lines.push(`For these figures use ${instead.join("; ")} (that list belongs to other figures).`);
  // dates: the date column each fact follows; one stored as text is said (its date filters may not match)
  if (index.dateTable) {
    const links = facts.map(f => ({ f, l: index.dateLinks.get(f) })).filter(x => x.l);
    const textDates = links.filter(x => /text|string/i.test(index.catalog.columns.find(c => c.table === x.f && c.name === x.l.column)?.dataType || ""));
    if (links.length > 1 || textDates.length) lines.push(`Dates: ${index.dateTable} filters ${links.map(x => `${x.f} by ${x.f}[${x.l.column}]${textDates.includes(x) ? " (stored as text)" : ""}`).join(", ")}.`);
    const undated = facts.filter(f => !index.dateLinks.get(f) && !index.reach(index.dateTable).has(f));
    if (undated.length) lines.push(`No dates on ${undated.join(", ")}: no period filter for those figures.`);
  }
  const areasChosen = new Set(chosen.map(v => v.x.domain));
  if (areasChosen.size > 1 && !chosen.every(v => chosen.every(o => o.x.facts.every(f => v.x.facts.includes(f))))) lines.push("Figures of different areas: break them down together only by a list that reaches all of them (dates do); never mix lists of different areas.");
  // number-looking columns stored as text on these figures' tables, when the question names them
  const texty = facts.flatMap(f => (index.textNumbers.get(f) || []).filter(n => !/date/i.test(n) && tokens(n).some(w => qWords.includes(singular(w)) || (units.includes("quantity") && /qty|quantity/i.test(w)))).map(n => `${f}[${n}]`)).slice(0, 3);
  if (texty.length) lines.push(`Stored as text, never SUM them: ${texty.join(", ")}; use the figures above.`);
  const amb = ambiguityFor(index, q, scored, hints);
  if (amb) lines.push(`No area named: it could mean ${amb.map(a => `${a.measure} (${domainOf(a.domain)?.label})`).join(" or ")}.`);
  return { candidates: scored.slice(0, 8).map(v => [v.m.name, Math.round(v.s * 100) / 100]), text: `${lines.join("\n")}\n`, measures: chosen.map(v => v.m.name), columns: [...new Set([...listRefs, ...instead.map(s => s.match(/but (.+)$/)?.[1]).filter(Boolean)])], domains: areas.map(d => d.id), ambiguous: amb };
}

// A figure word with no business area ("total quantity by region") where the best figure of two or more areas
// fits about as well: [{ measure, domain }] (best first), else null.
function ambiguityFor(index, question, scored, hints = null) {
  if (!index || questionDomains(index, question).length) return null;
  const units = unitsAsked(question);
  if (!units.length) return null;
  const hintTables = hintTablesOf(index, hints);
  const best = new Map();
  for (const v of scored) if ((!hintTables.length || hintTables.every(t => columnFilters(index, t, v.x.facts) !== false)) && v.x.domain && units.includes(v.x.unit) && !v.x.variantOf && !best.has(v.x.domain)) best.set(v.x.domain, v);
  const list = [...best.values()].sort((a, b) => b.s - a.s);
  if (list.length < 2 || list[1].s < list[0].s * 0.75) return null;
  return list.filter(v => v.s >= list[0].s * 0.5).slice(0, 3).map(v => ({ measure: v.m.name, domain: v.x.domain, area: domains().find(d => d.id === v.x.domain)?.label || v.x.domain }));
}
// Ready questions for an ambiguous figure word: the word replaced by each figure's name ("total quantity by region"
// -> "ordered quantity by region"), else the figure's name put first.
function clarifyQuestions(question, ambiguous, label = n => n) {
  const q = String(question || "").trim().replace(/[?.!]+$/, "");
  const unit = /\b(?:total\s+)?(?:quantity|qty|volume|units?|pieces|value|amount|amt|count|number of\s+\w+)\b/i;
  return (ambiguous || []).map(a => {
    const name = String(label(a.measure) || a.measure);
    const text = unit.test(q) ? q.replace(unit, () => name.toLowerCase()) : `${name.toLowerCase()} ${q}`;
    return { label: `${name} (${a.area})`, question: text };
  });
}

// The plan's figures that can't be filtered by date (a table they need is tied to the calendar by a text date):
// [{ measure, table, column }]
function notByDate(index, measures) {
  if (!index || !index.textDated?.size) return [];
  const out = [];
  for (const m of measures || []) {
    const name = typeof m === "object" && m ? (m.measure || m.name) : String(m);
    for (const f of factsOfMeasure(index, m)) if (index.textDated.has(f)) { out.push({ measure: name, table: f, column: index.textDated.get(f) }); break; }
  }
  return out;
}

// ---------------------------------------------------------------- checking a plan
// Called before the DAX is built. Each list in groupBy / filters / compare / within must reach the tables of every
// figure (else the figure shows its full total on every row). Returns the changes made; throws
//   { kind: "replace" } as a PlanError-like (fixable by the AI: the hint lists the lists that would work), or
//   { kind: "not_related" } when the plan's figures share no such list (asked one at a time).
function checkPlanSlices(index, plan, catalog, { resolveColumn, visibleColumns }) {
  if (!index || !plan || !Array.isArray(plan.measures) || !plan.measures.length) return { changes: [] };
  const figures = plan.measures.map(m => ({ m: typeof m === "object" && m ? (m.measure || m.name) : String(m), facts: factsOfMeasure(index, m) })).filter(f => f.facts.length);
  if (!figures.length) return { changes: [] };
  const changes = [];
  const visible = (visibleColumns || catalog.columns.filter(c => !c.hidden));
  const slots = [];
  (plan.groupBy || []).forEach((c, i) => slots.push({ get: () => plan.groupBy[i], set: v => { plan.groupBy[i] = v; } }));
  (plan.filters || []).forEach(f => { if (f && (f.column || f.field)) slots.push({ get: () => f.column || f.field, set: v => { if (f.column) f.column = v; else f.field = v; } }); });
  if (plan.compare && plan.compare.column) slots.push({ get: () => plan.compare.column, set: v => { plan.compare.column = v; } });
  if (plan.within && plan.within.column) slots.push({ get: () => plan.within.column, set: v => { plan.within.column = v; } });
  const problems = [];
  for (const slot of slots) {
    let col;
    try { col = resolveColumn(slot.get(), catalog); } catch { continue; }   // the DAX builder says what is wrong
    if (col.table === index.dateTable) {
      const missing = figures.filter(f => !f.facts.some(t => index.reach(col.table).has(t)));
      if (missing.length) problems.push({ col, figures: missing, date: true });
      continue;
    }
    const missing = figures.filter(f => !columnFilters(index, col.table, f.facts));
    if (!missing.length) continue;
    if (missing.length < figures.length) { problems.push({ col, figures: missing, mixed: true }); continue; }
    // none of the figures is reached: the same list on the figures' own tables, when there is exactly one
    const allFacts = figures.map(f => f.facts);
    const fits = visible.filter(c => c.table !== index.dateTable && allFacts.every(fs => columnFilters(index, c.table, fs)));
    const same = sameList(col, fits, (catalog.tables || []).map(t => t.name));
    if (same) {
      const ref = `${same.table}[${same.name}]`;
      changes.push(`${col.table}[${col.name}] -> ${ref} (${col.table} doesn't filter ${figures.map(f => f.m).join(", ")})`);
      slot.set(ref);
    } else problems.push({ col, figures: missing, fits });
  }
  // (a list replaced by one the plan already has is kept once)
  if (Array.isArray(plan.groupBy) && changes.length) plan.groupBy = [...new Set(plan.groupBy.map(String))];
  if (!problems.length) return { changes };
  const p = problems[0];
  const names = p.figures.map(f => f.m).join(", ");
  if (p.mixed) {
    const err = new Error(`${p.col.table}[${p.col.name}] breaks down only some of these figures: ${names} come${p.figures.length === 1 ? "s" : ""} from tables it doesn't filter.`);
    err.kind = "not_related"; err.column = p.col; err.figures = p.figures.map(f => f.m); err.all = figures.map(f => f.m);
    throw err;
  }
  const err = new Error(`${p.col.table}[${p.col.name}] can't break down ${names}: ${p.col.table} doesn't filter ${[...new Set(p.figures.flatMap(f => f.facts))].join(", ")}${p.date ? "" : ""}.`);
  err.kind = p.date ? "no_dates" : "replace";
  // (2.2.23) the lists that do break the figures down, and the one asked: the bridge says so plainly when none fits
  err.column = p.col; err.figures = p.figures.map(f => f.m);
  err.fits = (p.fits || []).filter(c => /text|string/i.test(c.dataType || ""));
  const fit = err.fits.map(c => `${c.table}[${c.name}]`);
  err.hint = fit.length ? `Use a list that does, e.g. ${fit.slice(0, 8).join(", ")}.` : "Use a list of the figure's own tables.";
  throw err;
}
// The lists code read from the question ("by customer" -> Customer[Customer Name]) made to fit the figures the
// question is about: a list their tables don't reach becomes the same list of their own tables (Or_Customer[...]).
// Only for a question of one business area (or a figure code read); else the lists stay as read.
function alignHints(index, hints, { context = null, catalog, resolveColumn, visibleColumns } = {}) {
  if (!index || !hints || !(hints.breakdowns || []).length) return { hints, changes: [] };
  let facts = hints.measure ? factsOfMeasure(index, hints.measure) : [];
  if (!facts.length && context && context.domains.length === 1) facts = [...new Set(context.measures.filter(n => index.info.get(n)?.domain === context.domains[0]).flatMap(n => index.info.get(n).facts))];
  if (!facts.length) return { hints, changes: [] };
  const fits = (visibleColumns || catalog.columns.filter(c => !c.hidden)).filter(c => c.table !== index.dateTable && columnFilters(index, c.table, facts));
  const changes = [];
  const breakdowns = hints.breakdowns.map(b => {
    let col; try { col = resolveColumn(b.column, catalog); } catch { return b; }
    if (col.table === index.dateTable || columnFilters(index, col.table, facts) !== false) return b;
    // the viewer's own word first: "region" is Or_Region when the figures' tables have a list of that name (live
    // 24 Nov 2026: the glossary's "region" -> Area[Area Name] for sales became Or_Area beside the AI's Or_Region)
    const word = singular(norm(b.word || ""));
    // (the table is that word, not a longer name with it: "area" is never Or_Sub Area)
    const named = word && fits.find(c => /text|string/i.test(c.dataType || "") && /name|description/i.test(c.name) && !/^arb|address/i.test(c.name) && tableWords(c.table) === word);
    const same = named || sameList(col, fits, (catalog.tables || []).map(t => t.name));
    if (!same) return b;
    changes.push(`${col.table}[${col.name}] -> ${same.table}[${same.name}]`);
    return { ...b, column: `${same.table}[${same.name}]` };
  });
  return { hints: changes.length ? { ...hints, breakdowns } : hints, changes };
}
// The one list of `fits` that is the same as `col` on another table (Customer[Customer Name] ~ Or_Customer[customername]).
// (its twin by name first, Area ~ Or_Area; a longer name ending the same, Channel ~ Or_Customer Channel, only when the
// model has no twin at all: Or_Area exists, so Or_Sub Area is never "area", even where Or_Area can't be used)
function sameList(col, fits, allTables = []) {
  const tk = tableKey(col.table), nk = norm(col.name);
  const twins = fits.filter(c => sameTableName(c.table, col.table));
  const twinInModel = allTables.some(t => sameTableName(t, col.table));
  const onSameTable = twins.length ? twins : twinInModel ? [] : fits.filter(c => { const ck = tableKey(c.table); return ck !== tk && (ck.endsWith(tk) || tk.endsWith(ck)); });
  if (!onSameTable.length) return null;
  const text = /text|string/i.test(col.dataType || "");
  const scored = onSameTable.filter(c => !text || /text|string/i.test(c.dataType || "")).map(c => {
    const cn = norm(c.name);
    // ("Items Group" ~ "itemgroupname": the same words run together, plural or not, with or without "name")
    const glued = x => String(x).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(singular).join("").replace(/(name|description|desc)$/, "");
    const s = cn === nk ? 3 : cn.startsWith(nk) || nk.startsWith(cn) || (glued(c.name) && glued(c.name) === glued(col.name)) ? 2 : (/name|description/.test(nk) && /name|description/.test(cn)) ? 1 : 0;
    return { c, s, extra: Math.abs(cn.length - nk.length) };
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s || a.extra - b.extra);
  if (!scored.length) return null;
  // (a tie between numbered copies, salesmanname1 / salesmanname2, goes to the first)
  const base = c => norm(c.name).replace(/\d+$/, "");
  if (scored[1] && scored[1].s === scored[0].s && scored[1].extra === scored[0].extra && base(scored[1].c) !== base(scored[0].c)) return null;
  if (scored[1] && base(scored[1].c) === base(scored[0].c)) scored.sort((a, b) => b.s - a.s || a.extra - b.extra || norm(a.c.name).localeCompare(norm(b.c.name)));
  return scored[0].c;
}

module.exports = { overlapVia, indexFor, contextFor, clarifyQuestions, alignHints, missingAreas, notByDate, checkPlanSlices, questionDomains, factsOfMeasure, columnFilters, daxRefs, tokens, unitOf, _reset: () => { domainsCache = null; } };
