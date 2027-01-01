"use strict";
const { measureRefsIn, notActive, pinMatch } = require("../planner/glossary-check");
// Works out a report's semantic model from live metadata (INFO.VIEW.* rows), so the bridge needs no
// per-report setup: tables, columns, measures, relationships, the date table, the main measure, which
// glossary file applies, and which running Power BI Desktop the question came from.
const fs = require("fs");
const path = require("path");

const truthy = v => v === true || /^true$/i.test(String(v));
const INFO_QUERIES = {
  Tables: "EVALUATE INFO.VIEW.TABLES()",
  Columns: "EVALUATE INFO.VIEW.COLUMNS()",
  Measures: "EVALUATE INFO.VIEW.MEASURES()",
  Relationships: "EVALUATE INFO.VIEW.RELATIONSHIPS()"
};
// A cheap fingerprint of the model's structure: changes when measures/columns/relationships are added,
// renamed or edited, so the catalog is re-read only when needed.
const STRUCTURE_STAMP_DAX = `EVALUATE ROW("m", COUNTROWS(INFO.VIEW.MEASURES()), "ml", SUMX(INFO.VIEW.MEASURES(), LEN([Name]) + LEN([Expression])), "c", COUNTROWS(INFO.VIEW.COLUMNS()), "cl", SUMX(INFO.VIEW.COLUMNS(), LEN([Name]) + LEN([Table])), "r", COUNTROWS(INFO.VIEW.RELATIONSHIPS()))`;

function describeMeasure(m) {
  const expr = String(m.expression || "");
  const comments = expr.split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith("//")).map(l => l.replace(/^\/\/\s*/, ""));
  const body = expr.replace(/\/\/.*$/gm, "").replace(/\s+/g, " ").trim();
  // (2.2.53, security review: this line goes to the AI in "catalog" mode) a text inside a formula may be a member's name
  const formula = body.length <= 80 ? `= ${body.replace(/"(?:[^"]|"")*"/g, '"..."')}` : "";
  let comment = (m.description || comments.join(" ")).replace(/\s+/g, " ").trim().split(/(?<=\.)\s/)[0] || "";
  if (/simple aggregation over the current filter context/i.test(comment)) comment = "";
  if (comment.length > 110) comment = comment.slice(0, 110).replace(/\s+\S*$/, "") + "...";
  return [comment, formula].filter(Boolean).join(" ");
}

// A name with nothing to read in it: report authors use measures named " " or "ㅤ" (a Hangul filler) as
// spacers and blank card titles. Such a measure is never offered or shown (live 22 Oct 2026, the report: "ㅤ" was
// suggested to a viewer as a figure to ask about). Measures in a hidden table are hidden as in Power BI.
const FILLER = /[\s\u00A0\u00AD\u115F\u1160\u180E\u200B-\u200F\u2028-\u202F\u205F-\u2064\u2800\u3000\u3164\uFEFF\uFFA0]/g;
const noName = name => !/[\p{L}\p{N}]/u.test(String(name || "").replace(FILLER, ""));

// INFO.VIEW rows -> catalog. `live` = { Tables, Columns, Measures, Relationships } (arrays of rows).
function catalogFromInfo(live, source) {
  const tables = (live.Tables || []).map(t => ({ name: t["[Name]"], hidden: truthy(t["[IsHidden]"]) }));
  const hiddenTables = new Set(tables.filter(t => t.hidden).map(t => t.name));
  const columns = (live.Columns || []).filter(c => c["[Type]"] !== "RowNumber" && c["[DataCategory]"] !== "RowNumber").map(c => ({
    table: c["[Table]"], name: c["[Name]"], dataType: c["[DataType]"] || "",
    hidden: truthy(c["[IsHidden]"]) || hiddenTables.has(c["[Table]"]), ownHidden: truthy(c["[IsHidden]"]), isKey: truthy(c["[IsKey]"]),
    sortBy: c["[SortByColumn]"] || "", formatString: c["[FormatString]"] || "", description: c["[Description]"] || ""
  }));
  const measures = (live.Measures || []).map(m => ({
    table: m["[Table]"], name: m["[Name]"], hidden: truthy(m["[IsHidden]"]) || hiddenTables.has(m["[Table]"]) || noName(m["[Name]"]), formatString: m["[FormatString]"] || "",
    description: m["[Description]"] || "", expression: m["[Expression]"] || "", folder: m["[DisplayFolder]"] || ""
  }));
  const relationships = (live.Relationships || []).map(r => ({
    fromTable: r["[FromTable]"], fromColumn: r["[FromColumn]"], toTable: r["[ToTable]"], toColumn: r["[ToColumn]"],
    toCardinality: r["[ToCardinality]"], fromCardinality: r["[FromCardinality]"] || "", active: truthy(r["[IsActive]"]), both: /both/i.test(String(r["[CrossFilteringBehavior]"] || ""))
  }));
  return finishCatalog({ source, tables, columns, measures, relationships });
}

function finishCatalog({ source, tables, columns, measures, relationships }) {
  for (const m of measures) m.summary = describeMeasure(m);
  // Date table = the visible date column most often used as the "one" side of a relationship;
  // a table marked/named like a calendar with a date column is the fallback.
  const dateCounts = new Map();
  for (const r of relationships.filter(r => r.active)) {
    const col = columns.find(c => c.table === r.toTable && c.name === r.toColumn);
    if (col && /date/i.test(col.dataType) && !col.hidden) dateCounts.set(`${col.table}|${col.name}`, (dateCounts.get(`${col.table}|${col.name}`) || 0) + 1);
  }
  let bestDate = [...dateCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!bestDate) {
    const c = columns.find(c => /date/i.test(c.dataType) && !c.hidden && /^(calendar|date|dates|dim ?date|time)$/i.test(c.table));
    if (c) bestDate = `${c.table}|${c.name}`;
  }
  const dateTable = bestDate ? { table: bestDate.split("|")[0], column: bestDate.split("|")[1] } : null;
  // Tables reachable through relationships (disconnected helper/parameter tables are useless for grouping).
  const related = new Set();
  for (const r of relationships.filter(r => r.active)) { related.add(r.fromTable); related.add(r.toTable); }
  // A model with no relationships at all (one flat table) still has usable columns.
  if (!related.size) for (const t of tables) if (!t.hidden) related.add(t.name);
  return { source, tables, columns, measures, relationships, dateTable, related, loadedAt: new Date().toISOString() };
}

// The measure that best represents "the" number of this model: the configured one when it exists,
// otherwise the visible base measure other measures build on most (sales, revenue, amount...).
// a measure that gives a date or a time, not an amount: its format is a date / time format ("dd-mmm-yyyy",
// "General Date", "hh:nn"), or its name ends in date / time / day ("Period End Date", "Last Visit Day")
const DATE_FORMAT = /^(general date|long date|short date|medium date|long time|short time|medium time)$|(^|[^a-z#0])(d{1,4}|m{1,4}|y{2,4})[\s\/.,-]+(d{1,4}|m{1,4}|y{2,4})($|[^a-z])|(^|[^a-z])hh?[:.]n{1,2}/i;
function isDateMeasure(m) {
  return DATE_FORMAT.test(String(m?.formatString || "").replace(/"[^"]*"|\\./g, "")) || /\b(date|datetime|timestamp|(?:start|end|first|last|open|close|visit|invoice) time)\s*$/i.test(String(m?.name || ""));
}
// (2.2.53) a calendar date only: a time of day or a duration ("Route Start Time", "Transport Time") is a figure people ask for
function isCalendarDate(m) {
  const f = String(m?.formatString || "").replace(/"[^"]*"|\\./g, "");
  return isDateMeasure(m) && !/^(long|short|medium) time$/i.test(f) && !/^[^dy]*hh?[:.]n/i.test(f) && !(!f && /\btime\s*$/i.test(String(m?.name || "")));
}
function choosePrimaryMeasure(catalog, preferred, textMeasures = []) {
  const text = new Set(textMeasures);
  // (21 Dec 2026, live: "What changed?" was summarised on "Period End Date", which many measures use) a date or a
  // time is never the report's main figure: a measure formatted as a date, or named a date, is left out
  const visible = catalog.measures.filter(m => !m.hidden && !text.has(m.name) && !isDateMeasure(m));
  const exact = catalog.measures.find(m => m.name.toLowerCase() === String(preferred || "").toLowerCase());
  if (exact) return exact.name;
  if (!visible.length) return null;
  const refs = new Map(visible.map(m => [m.name, 0]));
  for (const m of catalog.measures) for (const r of String(m.expression || "").matchAll(/(?<!')\[([^\]]+)\]/g)) if (refs.has(r[1])) refs.set(r[1], refs.get(r[1]) + 1);
  const raw = m => (refs.get(m.name) || 0) * 2
    + (/\b(sales|revenue|turnover|net amount|amount|amt|value|total)\b/i.test(m.name) ? 6 : 0)
    + (/\b(qty|quantity|units|volume|count|orders)\b/i.test(m.name) ? 2 : 0)
    - (/%|percent|ratio|rate|\bvs\b|ly\b|ytd|mtd|qtd|prev|last|growth|var|rank|title|colou?r/i.test(m.name) ? 8 : 0)
    - m.name.length / 40;
  // (3 Dec 2026, live: with no DAX, "sales" was answered with "Sales Qty (Ltr)" over "Sales Value") a quantity or
  // unit figure never outranks the value figure of the same subject: the pair's best score goes to the value figure
  // ("Sales Value", "Sales Amt") and the quantity one ("Sales Qty (Ltr)", "Sales Volume") comes just below it
  const money = new Map(), units = new Map();
  for (const m of visible) {
    const s = measureSubject(m.name), into = UNIT_WORD.test(m.name) ? units : MONEY_WORD.test(m.name) ? money : null;
    if (s && into) into.set(s, Math.max(into.has(s) ? into.get(s) : -Infinity, raw(m)));
  }
  const pair = s => Math.max(money.get(s), units.get(s) + 0.001);
  const score = m => {
    const r = raw(m), s = measureSubject(m.name);
    if (!money.has(s) || !units.has(s)) return r;
    return UNIT_WORD.test(m.name) ? Math.min(r, pair(s) - 0.002) : MONEY_WORD.test(m.name) && r === money.get(s) ? pair(s) : r;
  };
  return visible.slice().sort((a, b) => score(b) - score(a))[0].name;
}
// a quantity / unit word, a money word, and what a figure measures without them ("Sales Qty (Ltr)" -> "sales")
const UNIT_WORD = /\b(qty|quantity|quantities|volume|units?|ltrs?|litres?|liters?|pcs|pieces?|kgs?|cases?|cartons?)\b/i;
const MONEY_WORD = /\b(revenue|turnover|amount|amt|value)\b/i;
// ("Sales Revenue" -> "sales"; "Revenue Units", "Revenue Amount" -> "revenue")
const measureSubject = name => {
  const s = String(name).toLowerCase().replace(new RegExp(UNIT_WORD.source, "gi"), " ").replace(/\b(amount|amt|value)\b/g, " ");
  const tidy = x => x.replace(/[^a-z0-9%]+/g, " ").trim();
  return tidy(s.replace(/\b(revenue|turnover)\b/g, " ")) || tidy(s);
};

// Measures that only drive the report's look (colours, icons, titles, labels, axis and slicer helpers, sparkline
// and tooltip text): never a figure to answer with, hidden or not
const DESIGN_HELPER = /colou?r|icon|symbol|title|subtitle|treemap|label|filter|_is\b|^_|axis|slicer|tooltip|svg|image|url|spark|header|card\s*\d|daycard|column\d|\bbg\b|background|font|border|fill|placeholder|blank|dummy|test\b/i;

// Fields the report's author hid from the field list but the report's own pages show (orders and deliveries
// on the "Order vs Delivery" page of a model whose order tables are hidden): a glossary can name them in
// "useHidden": { "tables": ["order", "Or_*"], "measures": ["FIN Outstanding (Invoice)"] }, and they are then
// used like visible ones for that report only. Hiding is not security: viewers already see these figures in
// the report's visuals, and row-level security still applies to every query (it runs as the viewer).
// (24 Nov 2026: with ASKMYMODEL_HIDDEN_FIELDS=use, the default, every hidden table, column and measure is used
// this way — all = true — except the report's design helpers, below)
function useHiddenFrom(catalog, glossaryFile, { all = false } = {}) {
  if (!catalog || (!glossaryFile && !all)) return [];
  let g = null;
  if (glossaryFile) { try { g = JSON.parse(fs.readFileSync(glossaryFile, "utf8").replace(/^\uFEFF/, "")); } catch { g = null; } }
  const u = all ? { tables: ["*"], measures: [] } : g && typeof g.useHidden === "object" && g.useHidden ? g.useHidden : null;
  if (!u) return [];
  const pat = p => new RegExp(`^${String(p).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");
  const tablePats = (Array.isArray(u.tables) ? u.tables : []).filter(x => typeof x === "string").map(pat);
  const names = new Set((Array.isArray(u.measures) ? u.measures : []).filter(x => typeof x === "string").map(x => x.toLowerCase()));
  const inTable = t => tablePats.some(re => re.test(t));
  const done = [];
  for (const t of catalog.tables || []) if (t.hidden && inTable(t.name)) { t.hidden = false; done.push(t.name); }
  // (a column hidden on its own — a key, a sort-by column, a technical duplicate — stays hidden; only the
  // columns of a table hidden as a whole come back, as they were in that table)
  const reopened = new Set((catalog.tables || []).filter(t => !t.hidden && inTable(t.name)).map(t => t.name));
  for (const c of catalog.columns || []) if (c.hidden && !c.ownHidden && reopened.has(c.table)) c.hidden = false;
  // (2.2.23) a table named here whose columns are ALL hidden was hidden as a whole (Power BI Desktop marks every column
  // when a table is hidden: the published the sales reportmodel's order tables, which its order pages slice by area and
  // route): its columns come back with it, except keys and the report's design helpers
  for (const t of reopened) {
    const cols = (catalog.columns || []).filter(c => c.table === t);
    if (!cols.length || !cols.every(c => c.ownHidden)) continue;
    for (const c of cols) if (c.hidden && !c.isKey && !DESIGN_HELPER.test(c.name)) c.hidden = false;
  }
  for (const m of catalog.measures || []) {
    // (never a measure with no readable name, or a colour / icon / title helper of the report's design)
    if (!m.hidden || !(inTable(m.table) || names.has(m.name.toLowerCase())) || !/[\p{L}\p{N}]/u.test(m.name) || DESIGN_HELPER.test(m.name)) continue;
    m.hidden = false; done.push(m.name);
  }
  return done;
}

// A glossary may name the report's headline figure ("primaryMeasure": "Northfield SOS Share %"), used instead of
// the bridge-wide main measure when the report has it.
function preferredMeasure(glossaryFile, fallback) {
  if (!glossaryFile) return fallback;
  try {
    const g = JSON.parse(fs.readFileSync(glossaryFile, "utf8").replace(/^\uFEFF/, ""));
    if (typeof g.primaryMeasure === "string" && g.primaryMeasure.trim()) return g.primaryMeasure.trim();
  } catch { /* no glossary */ }
  return fallback;
}

// Glossary files say which business words mean which measures/columns. Use the one whose references
// mostly exist in this model (so another report never inherits the wrong business words).
// Pins (glossary-check.js pinMatch): a glossary pinned to the report's exact title or its model id ("datasetId")
// wins over one that matches only by the normalised title; two that match only by the normalised title are
// ambiguous, so neither is used (said through note("glossary_pin_ambiguous", ...)).
function pickGlossaryFile(catalog, candidates, title = "", { datasetId = "", note = () => {} } = {}) {
  const names = new Set([...catalog.measures.map(m => m.name.toLowerCase()), ...catalog.columns.map(c => `${c.table}[${c.name}]`.toLowerCase())]);
  const read = [];
  for (const file of candidates) {
    let g; try { g = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { continue; }
    // a glossary pinned to its report(s) ("model": "SecondModel") is never used for another one
    const how = pinMatch(g, title, datasetId);
    if (!how) continue;
    // a proposed (not approved) glossary is never used, even when copied into the glossaries folder
    if (notActive(g, file)) continue;
    read.push({ file, g, how });
  }
  const strong = read.some(r => r.how === "exact" || r.how === "id");
  const loose = read.filter(r => r.how === "normalised");
  if (!strong && loose.length > 1) note("glossary_pin_ambiguous", { report: title, files: loose.map(r => path.basename(r.file)).join(", ") });
  let best = null;
  for (const { file, g, how } of read) {
    if (how === "normalised" && (strong || loose.length > 1)) continue;
    const refs = new Set();
    for (const t of Array.isArray(g.terms) ? g.terms : []) {
      for (const m of measureRefsIn(t?.means, catalog.measures.map(x => x.name))) refs.add(m.toLowerCase());
      for (const m of String(t?.means || "").matchAll(/the column ([^\s;,.]+\[[^\]]+\])/gi)) refs.add(m[1].trim().toLowerCase());
    }
    for (const k of Object.keys(g.displayNames || {})) if (!k.startsWith("_")) refs.add(k.toLowerCase());
    if (!refs.size) continue;
    const hit = [...refs].filter(r => names.has(r)).length / refs.size;
    if (hit >= 0.5 && (!best || hit > best.hit)) best = { file, hit };
  }
  return best ? best.file : null;
}
// the bridge's data folder: data\glossaries\*.json, then data\business-glossary.json
function glossaryCandidates(dataDir) {
  // the installation's own word lists first: models\glossaries, which an update keeps and a backup holds (data\ comes new with each version)
  const C = require("../config/config").CONFIG, own = C.service?.modelsFolder || C.modelsDir;
  const list = [];
  for (const dir of [own && path.join(own, "glossaries"), path.join(dataDir, "glossaries")]) if (dir)
    try { for (const f of fs.readdirSync(dir)) if (/\.json$/i.test(f)) list.push(path.join(dir, f)); } catch { /* no folder */ }
  list.push(path.join(dataDir, "business-glossary.json"));
  return list;
}

// Which running Power BI Desktop asked? 1) the only one, 2) the Desktop program the request came from,
// 3) the one whose model has the fields bound to the visual, 4) the window the user is working in,
// 5) the one used last, 6) the newest.
function resolveTarget(instances, { fieldTables = [], fieldNames = [], catalogs = new Map(), lastKey = null, keyOf, callerDesktopPid = 0 } = {}) {
  if (!instances.length) return null;
  if (instances.length === 1) return instances[0];
  // Exact: the Power BI Desktop program the request physically came from (no fields or window guessing needed).
  if (callerDesktopPid) { const c = instances.find(i => Number(i.desktopPid) === Number(callerDesktopPid)); if (c) return c; }
  if (fieldNames.length || fieldTables.length) {
    const matching = instances.filter(i => {
      const cat = catalogs.get(keyOf(i));
      if (!cat) return false;
      const tables = new Set(cat.tables.map(t => t.name.toLowerCase()));
      const things = new Set([...cat.measures.map(m => m.name.toLowerCase()), ...cat.columns.map(c => c.name.toLowerCase())]);
      return fieldTables.every(t => tables.has(t.toLowerCase())) && fieldNames.every(n => things.has(n.toLowerCase()));
    });
    if (matching.length === 1) return matching[0];
    if (matching.length > 1) instances = matching;
  }
  const fg = instances.find(i => i.foreground);
  if (fg) return fg;
  const last = instances.find(i => keyOf(i) === lastKey);
  if (last) return last;
  return instances.slice().sort((a, b) => String(b.started).localeCompare(String(a.started)))[0];
}

// "Measures List.Ask My Model User" / "Sum(Sales.Amount)" -> { table, name }
function parseQueryName(q) {
  const s = String(q || "").trim().replace(/^[A-Za-z]+\((.*)\)$/, "$1");
  const i = s.indexOf(".");
  return i > 0 ? { table: s.slice(0, i), name: s.slice(i + 1) } : null;
}

module.exports = { isDateMeasure, isCalendarDate, INFO_QUERIES, STRUCTURE_STAMP_DAX, catalogFromInfo, finishCatalog, choosePrimaryMeasure, preferredMeasure, useHiddenFrom, DESIGN_HELPER,
  pickGlossaryFile, glossaryCandidates, resolveTarget, parseQueryName, measureSubject, UNIT_WORD, MONEY_WORD };
