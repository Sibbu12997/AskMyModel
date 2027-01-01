"use strict";
// A semantic model's DEFINITION, read from its PBIP (TMDL files), for what Power BI won't tell the bridge
// live (Ask My Model 1.25, 23 Nov 2026).
//
// Why: in the Power BI Service, INFO.VIEW.MEASURES gives a viewer every measure's name, table, folder and
// format, but never its DAX (live: 595 of 595 expressions empty for the sales report). Without the DAX the bridge
// can't know what a measure is calculated from (which fact table, which other measures), so it can't tell
// the AI that "OrderNetSalesValue" is an order figure or that Customer[...] doesn't filter it.
//
// What is kept (metadata only, never data): tables (name, description, hidden), columns (name, type, hidden,
// description, key), measures (name, table, DAX, description, folder, format, hidden) and relationships.
// Never kept: Power Query (M) code with its file paths and connection details, row-level security roles,
// translations, partitions, annotations.
//
// How it is used (semantic-index.js): only for the report whose model it was made from (found by dataset id
// or model name in this bridge's own models folder, like the saved structure), only when its measures match
// the live model (so a stale or wrong file is ignored), and only to DESCRIBE fields the live model already
// gives this viewer: the live catalog decides what exists and what is hidden; this file never adds a field.
// The DAX goes to the AI's planning message (server-side) and to code checks; it is never shown in an answer.
//
// Made with: node scripts\index-model.js "<path>\<Model>.SemanticModel" (writes models\<Model>\definition.json)
const fs = require("fs");
const path = require("path");
const { normTitle } = require("../planner/glossary-check");

// ---------------------------------------------------------------- TMDL reading
const unquote = s => { s = String(s || "").trim(); return s.startsWith("'") && s.endsWith("'") && s.length >= 2 ? s.slice(1, -1).replace(/''/g, "'") : s; };
const indentOf = line => { let n = 0; while (n < line.length && line[n] === "\t") n++; return n; };
// TMDL's object header: "<kind> <name> = <expression>" or "<kind> <name>"; a quoted name may hold " = ".
function header(rest) {
  const s = rest.trim();
  if (s.startsWith("'")) {
    let i = 1;
    while (i < s.length) { if (s[i] === "'" && s[i + 1] === "'") { i += 2; continue; } if (s[i] === "'") break; i++; }
    const name = unquote(s.slice(0, i + 1));
    const after = s.slice(i + 1).trim();
    return after.startsWith("=") ? { name, expr: after.slice(1).trim(), hasExpr: true } : { name, expr: "", hasExpr: false };
  }
  const eq = s.indexOf("=");
  return eq === -1 ? { name: s, expr: "", hasExpr: false } : { name: s.slice(0, eq).trim(), expr: s.slice(eq + 1).trim(), hasExpr: true };
}
const PROPERTY = /^(\w+)\s*(?::\s*(.*)|=\s*(.*))?$/;

// One table file -> { name, description, hidden, columns, measures }
function parseTableText(text) {
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/);
  const table = { name: null, description: "", hidden: false, calculationGroup: false, columns: [], measures: [] };
  let doc = [];
  let i = 0;
  // the rest of an object at `level`: its expression continuation lines and its properties (level + 1)
  const readObject = (level, firstExpr) => {
    let expr = firstExpr;
    const props = {};
    if (firstExpr === "```") {
      const body = [];
      i++;
      while (i < lines.length && lines[i].trim() !== "```") { body.push(lines[i]); i++; }
      i++;
      expr = body.map(l => l.replace(/^\t+/, "")).join("\n").trim();
    } else if (firstExpr === "" ) {
      i++;
      const body = [];
      // a multi-line expression: deeper lines up to the first property line
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) { body.push(""); i++; continue; }
        const d = indentOf(l);
        if (d <= level) break;
        if (d === level + 1 && PROPERTY.test(l.trim()) && /^(formatString|displayFolder|lineageTag|annotation|isHidden|description|dataCategory|changedProperty|formatStringDefinition|extendedProperty|dataType|summarizeBy|sourceColumn|isKey|sortByColumn|detailRowsDefinition|kpi)\b/.test(l.trim())) break;
        body.push(l.trim()); i++;
      }
      expr = body.join("\n").trim();
    } else i++;
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) { i++; continue; }
      const d = indentOf(l);
      if (d <= level) break;
      if (d === level + 1) {
        const m = l.trim().match(PROPERTY);
        if (m) props[m[1]] = (m[2] ?? m[3] ?? "true").trim();
      }
      i++;
    }
    return { expr, props };
  };
  while (i < lines.length) {
    const line = lines[i];
    const s = line.trim();
    const d = indentOf(line);
    if (s.startsWith("///")) { doc.push(s.slice(3).trim()); i++; continue; }
    if (d === 0 && s.startsWith("table ")) { table.name = header(s.slice(6)).name; table.description = doc.join(" "); doc = []; i++; continue; }
    if (d === 1 && s === "isHidden") { table.hidden = true; i++; continue; }
    if (d === 1 && s.startsWith("calculationGroup")) { table.calculationGroup = true; i++; continue; }
    if (d === 1 && s.startsWith("measure ")) {
      const h = header(s.slice(8));
      const { expr, props } = readObject(1, h.hasExpr ? h.expr : "");
      table.measures.push({ name: h.name, expression: expr, description: doc.join(" ") || unquote(props.description || ""),
        folder: unquote(props.displayFolder || ""), formatString: unquote(props.formatString || ""), hidden: "isHidden" in props });
      doc = []; continue;
    }
    if (d === 1 && s.startsWith("column ")) {
      const h = header(s.slice(7));
      const { props } = readObject(1, h.hasExpr ? (h.expr || "") : "-");
      table.columns.push({ name: h.name, dataType: props.dataType || "", hidden: "isHidden" in props, description: doc.join(" ") || unquote(props.description || ""),
        isKey: "isKey" in props, calculated: h.hasExpr, formatString: unquote(props.formatString || "") });
      doc = []; continue;
    }
    // partitions (Power Query / DAX source), hierarchies, annotations and the rest: skipped with their bodies
    if (d === 1 && /^(partition|hierarchy|annotation|calculationItem|changedProperty)\b/.test(s)) {
      i++;
      while (i < lines.length && (!lines[i].trim() || indentOf(lines[i]) > 1)) i++;
      doc = []; continue;
    }
    if (!s.startsWith("///")) doc = [];
    i++;
  }
  return table;
}

function splitRef(ref) {
  const s = String(ref).trim();
  if (s.startsWith("'")) { const end = s.lastIndexOf("'."); return { table: unquote(s.slice(0, end + 1)), column: unquote(s.slice(end + 2)) }; }
  const dot = s.indexOf(".");
  return { table: s.slice(0, dot), column: unquote(s.slice(dot + 1)) };
}
function parseRelationshipsText(text) {
  const rels = [];
  let cur = null;
  for (const line of String(text).replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const s = line.trim();
    if (s.startsWith("relationship ")) { cur = { active: true, both: false, fromCardinality: "many", toCardinality: "one" }; rels.push(cur); continue; }
    if (!cur) continue;
    const m = s.match(/^(\w+)\s*:\s*(.*)$/);
    if (!m) continue;
    if (m[1] === "fromColumn") Object.assign(cur, (({ table, column }) => ({ fromTable: table, fromColumn: column }))(splitRef(m[2])));
    else if (m[1] === "toColumn") Object.assign(cur, (({ table, column }) => ({ toTable: table, toColumn: column }))(splitRef(m[2])));
    else if (m[1] === "isActive") cur.active = !/false/i.test(m[2]);
    else if (m[1] === "crossFilteringBehavior") cur.both = /both/i.test(m[2]);
    else if (m[1] === "fromCardinality") cur.fromCardinality = m[2].trim();
    else if (m[1] === "toCardinality") cur.toCardinality = m[2].trim();
  }
  return rels.filter(r => r.fromTable && r.toTable);
}

// "<path>\<Model>.SemanticModel" (or its "definition" folder) -> definition object
function parseSemanticModelFolder(folder) {
  let def = folder;
  if (fs.existsSync(path.join(folder, "definition", "tables"))) def = path.join(folder, "definition");
  const tablesDir = path.join(def, "tables");
  if (!fs.existsSync(tablesDir)) throw new Error(`no TMDL tables folder in ${folder} (expected <Model>.SemanticModel\\definition\\tables)`);
  const tables = fs.readdirSync(tablesDir).filter(f => /\.tmdl$/i.test(f)).sort().map(f => parseTableText(fs.readFileSync(path.join(tablesDir, f), "utf8"))).filter(t => t.name);
  const relFile = path.join(def, "relationships.tmdl");
  const relationships = fs.existsSync(relFile) ? parseRelationshipsText(fs.readFileSync(relFile, "utf8")) : [];
  const base = path.basename(path.resolve(def) === path.resolve(folder) ? path.dirname(def) : folder);
  const model = path.basename(path.resolve(folder)).replace(/\.SemanticModel$/i, "") || base;
  return { version: 1, model, extractedAt: new Date().toISOString(), source: "PBIP (TMDL)", tables, relationships };
}

// A whole model scripted as ONE TMDL text ("createOrReplace" / "model Model" with every table and relationship inside,
// as Power BI Desktop's TMDL view, Tabular Editor or an XMLA script of the PUBLISHED model gives it) -> definition.
// Each table and relationship block is cut out, moved left to the TMDL file layout and read like a table file.
function parseTmdlScript(text, model = "") {
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/);
  const start = lines.findIndex(l => /^\s*table\s/.test(l));
  if (start < 0) throw new Error("no table in this TMDL script");
  const depth = indentOf(lines[start]);
  const tables = [], relationships = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const kind = indentOf(l) === depth ? (l.trim().match(/^(table|relationship)\s/) || [])[1] : null;
    if (!kind) { i++; continue; }
    // the block: this line, the /// lines just above it, and every deeper (or blank) line after it
    let from = i; while (from > 0 && lines[from - 1].trim().startsWith("///") && indentOf(lines[from - 1]) === depth) from--;
    let to = i + 1; while (to < lines.length && (!lines[to].trim() || indentOf(lines[to]) > depth)) to++;
    const block = lines.slice(from, to).map(x => x.slice(Math.min(depth, indentOf(x)))).join("\n");
    if (kind === "table") { const t = parseTableText(block); if (t.name) tables.push(t); }
    else relationships.push(...parseRelationshipsText(block));
    i = to;
  }
  return { version: 1, model, extractedAt: new Date().toISOString(), source: "TMDL script", tables, relationships };
}

// ---------------------------------------------------------------- finding the file for a live model
const CACHE = new Map();   // file -> { mtime, def }
function readDefinition(file) {
  let st; try { st = fs.statSync(file); } catch { return null; }
  const hit = CACHE.get(file);
  if (hit && hit.mtime === st.mtimeMs) return hit.def;
  let def = null;
  try { def = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { def = null; }
  if (!def || !Array.isArray(def.tables)) def = null;
  CACHE.set(file, { mtime: st.mtimeMs, def });
  if (CACHE.size > 50) CACHE.delete(CACHE.keys().next().value);
  return def;
}
const safeFolder = n => String(n).replace(/[^\w\- ]+/g, "_").slice(0, 80);
// How well a definition fits a live catalog: share of the live model's measures it has (same table and name).
function matchShare(def, catalog) {
  const have = new Set();
  for (const t of def.tables || []) for (const m of t.measures || []) have.add(`${t.name}\u0001${m.name}`);
  const live = (catalog.measures || []);
  if (!live.length || !have.size) return 0;
  return live.filter(m => have.has(`${m.table}\u0001${m.name}`)).length / live.length;
}
// How well a live catalog covers a definition: share of the definition's tables (with columns) and of its measures
// that the live model has. A definition made from a BIGGER model (the sales report, with order and delivery tables) holds
// every measure of an older, smaller one (the sales report), so the live measures alone can't tell them apart (live, 23 Nov
// 2026: 100% of the sales report's measures are in the sales report definition; only 55 of its 71 tables are in the sales report).
function coverShare(def, catalog) {
  const liveTables = new Set([...(catalog.tables || []).map(t => t.name), ...(catalog.columns || []).map(c => c.table)]);
  const liveMeasures = new Set((catalog.measures || []).map(m => `${m.table}\u0001${m.name}`));
  const tables = (def.tables || []).filter(t => (t.columns || []).length);
  const measures = (def.tables || []).flatMap(t => (t.measures || []).map(m => `${t.name}\u0001${m.name}`));
  return { tables: tables.length ? tables.filter(t => liveTables.has(t.name)).length / tables.length : 0,
    measures: measures.length ? measures.filter(k => liveMeasures.has(k)).length / measures.length : 0 };
}
// The definition files that may belong to this report's model, in order: models\<dataset id>, models\<model name>,
// then (3 Dec 2026) any models\<folder> whose name is the model's name with case, spaces and punctuation ignored
// ("the sales report" = "the sales report"; glossary-check.js normTitle). Never another model's folder.
function candidateFiles(folder, datasetId, name) {
  const keys = [datasetId, name].filter(Boolean).map(safeFolder);
  const want = normTitle(name);
  if (want) {
    let dirs = [];
    try { dirs = fs.readdirSync(folder, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort(); } catch { dirs = []; }
    for (const d of dirs) if (normTitle(d) === want && !keys.includes(d)) keys.push(d);
  }
  return [...new Set(keys)].map(k => path.join(folder, k, "definition.json"));
}
// (3 Dec 2026, security review) The definition files a PARTIAL (measure by measure) fill may use: only the folder named
// exactly after the dataset id, or exactly after the model's title (the folder's real name, case and punctuation as
// written). Never a close title ("merchandising!" is not models\Merchandising): a close title is only good enough for
// the strict whole-model match above (definitionFor).
function partialCandidates(folder, datasetId, name) {
  let dirs = [];
  try { dirs = fs.readdirSync(folder, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort(); } catch { return []; }
  const id = datasetId ? safeFolder(datasetId).toLowerCase() : "", title = name ? safeFolder(name) : "";
  const keys = [...dirs.filter(d => id && d.toLowerCase() === id), ...dirs.filter(d => title && d === title)];
  return [...new Set(keys)].map(k => path.join(folder, k, "definition.json"));
}
// The least a definition must share with the live model before any of its DAX is filled measure by measure: 60% of its
// tables (those with columns) exist live, and 50% of the live measures are in it (same table and name).
const PARTIAL_FLOOR = { tables: 0.6, measures: 0.5 };
const partialFloorMet = (def, catalog) => coverShare(def, catalog).tables >= PARTIAL_FLOOR.tables && matchShare(def, catalog) >= PARTIAL_FLOOR.measures;
// The definition made for this report's model, or null: the first candidate file (above) that is the same model as
// the live one: at least 80% of the live measures are in it, and at least 90% of its tables and 90% of its measures
// are in the live model.
function definitionFor(catalog, { folder, datasetId, name } = {}) {
  if (!folder || !catalog) return null;
  for (const file of candidateFiles(folder, datasetId, name)) {
    const def = readDefinition(file);
    if (!def) continue;
    const share = matchShare(def, catalog);
    const cover = coverShare(def, catalog);
    if (share >= 0.8 && cover.tables >= 0.9 && cover.measures >= 0.9) return { def, file, share, stamp: `${file}|${CACHE.get(file)?.mtime}` };
  }
  return null;
}

// The fields a measure's DAX names: [Measure] (or a column of the row being iterated), 'Table'[Column] / Table[Column],
// and 'Table' alone. Strings and comments are skipped (in one pass: "http://..." in a string is no comment); a column
// of a table variable (VAR t = ... t[Col]) is not a field of the model. (Metadata only: names.)
// (3 Dec 2026, security review: the regex this replaces took seconds on an unclosed ' or [ in a long text, retried
// from every position.) One pass with a small scanner, read exactly as that regex read it (a fuzz test compares them):
//   strings "..." ("" inside) become "", comments /* */, // and -- become a space; then 'Table' (with '' inside),
//   'Table'[Column], Table[Column] and [Name] (with ]] inside) are picked out.
// A quoted part that isn't closed is plain text, as with the regex; once one kind of quote runs to the end of the text
// unclosed, no later one of that kind can close either, so it isn't looked for again (that keeps it linear).
const NOT_CLOSED = -1, RUNS_OUT = -2;
// Where the quoted part opened at i ends (its closing character), the closing character doubled being part of the text:
// greedy, then backing off to the last doubled one, as /'(?:[^']|'')+'/ (nonEmpty) or /"(?:[^"]|"")*"/ read it.
function closeOf(s, i, close, nonEmpty) {
  let lastPair = NOT_CLOSED;
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] !== close) continue;
    if (s[j + 1] === close) { if (!nonEmpty || j > i + 1) lastPair = j; j++; continue; }
    return !nonEmpty || j > i + 1 ? j : NOT_CLOSED;
  }
  return lastPair >= 0 ? lastPair : RUNS_OUT;
}
const IDENT_START = /[A-Za-z_]/, IDENT = /[A-Za-z0-9_]/;
function daxNames(expr) {
  const src = String(expr || "");
  // strings and comments out
  let s = "";
  {
    let deadString = false, deadBlock = false, i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === "\"" && !deadString) {
        const end = closeOf(src, i, "\"", false);
        if (end >= 0) { s += "\"\""; i = end + 1; continue; }
        if (end === RUNS_OUT) deadString = true;
      } else if (c === "/" && src[i + 1] === "*" && !deadBlock) {
        const end = src.indexOf("*/", i + 2);
        if (end >= 0) { s += " "; i = end + 2; continue; }
        deadBlock = true;
      } else if ((c === "/" && src[i + 1] === "/") || (c === "-" && src[i + 1] === "-")) {
        const end = src.indexOf("\n", i);
        s += " "; i = end < 0 ? src.length : end; continue;
      }
      s += c; i++;
    }
  }
  const vars = new Set([...s.matchAll(/\bVAR\s+([A-Za-z_][A-Za-z0-9_]*)/gi)].map(v => v[1].toLowerCase()));
  const out = { qualified: [], bare: [], tables: [] };
  let deadQuote = false, deadBracket = false;
  // a [...] starting at i: its end, or -1
  const bracketAt = i => {
    if (s[i] !== "[" || deadBracket) return NOT_CLOSED;
    const end = closeOf(s, i, "]", true);
    if (end === RUNS_OUT) deadBracket = true;
    return end;
  };
  const inner = (a, b) => s.slice(a + 1, b).replace(/\]\]/g, "]");
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" && !deadQuote) {
      const end = closeOf(s, i, "'", true);
      if (end >= 0) {
        const t = s.slice(i + 1, end).replace(/''/g, "'");
        const b = bracketAt(end + 1);
        if (b >= 0) { out.qualified.push({ table: t, name: inner(end + 1, b) }); i = b + 1; } else { out.tables.push(t); i = end + 1; }
        continue;
      }
      if (end === RUNS_OUT) deadQuote = true;
      i++; continue;
    }
    if (IDENT_START.test(c)) {
      let j = i + 1;
      while (j < s.length && IDENT.test(s[j])) j++;
      const b = bracketAt(j);
      if (b >= 0) { const t = s.slice(i, j); if (!vars.has(t.toLowerCase())) out.qualified.push({ table: t, name: inner(j, b) }); i = b + 1; }
      else i = j;   // (the regex retried inside the word: no shorter part of it is followed by a closed [ either)
      continue;
    }
    if (c === "[") { const b = bracketAt(i); if (b >= 0) { out.bare.push(inner(i, b)); i = b + 1; continue; } }
    i++;
  }
  return out;
}
// The live catalog's names, as refsLive looks them up (lower case): built once per fill (fillMissingDax), not per measure.
function liveNames(catalog) {
  const low = x => String(x).toLowerCase();
  return {
    tables: new Set([...(catalog.tables || []).map(t => low(t.name)), ...(catalog.columns || []).map(c => low(c.table)), ...(catalog.measures || []).map(m => low(m.table))]),
    fields: new Set([...(catalog.columns || []).map(c => `${low(c.table)}\u0001${low(c.name)}`), ...(catalog.measures || []).map(m => `${low(m.table)}\u0001${low(m.name)}`)]),
    bare: new Set([...(catalog.measures || []).map(m => low(m.name)), ...(catalog.columns || []).map(c => low(c.name))])
  };
}
// Whether every field a DAX expression names is in the live catalog (case aside).
function refsLive(expr, catalog, names = liveNames(catalog)) {
  const low = x => String(x).toLowerCase();
  const { tables, fields, bare } = names;
  const n = daxNames(expr);
  return n.qualified.every(r => fields.has(`${low(r.table)}\u0001${low(r.name)}`) || (tables.has(low(r.table)) && bare.has(low(r.name))))
    && n.bare.every(b => bare.has(low(b))) && n.tables.every(t => tables.has(low(t)));
}

// (2.2.20) The Power BI Service gives a viewer no measure DAX, so in Service mode every part of the bridge that reads
// a measure's DAX from the catalog (which list a figure is fixed to, data coverage, helper measures...) read nothing:
// live, "share of shelf by brand" divided the company's shelf length by each brand's (the tests, with DAX, gave each
// brand's share). The matched definition fills only the DAX the catalog lacks, same table and name; queries never use
// it (they name the measure). Returns how many were filled.
// (3 Dec 2026) When no definition is the same model as a whole (the published model differs a little from the PBIP it
// was made from), the DAX is filled MEASURE BY MEASURE from the best file of this model (partialCandidates: the dataset
// id's or the exact title's folder only, and only above PARTIAL_FLOOR): a measure's DAX is copied only when the
// definition has the same table and name and every field that DAX names is in the live model. What was filled is kept per catalog read (fillInfo), for the log and the
// panel's knowledge status.
const FILLS = new WeakMap();   // catalog.measures (one viewer's read of one model) -> { file, how, share, filled, total, withDax }
const fillInfo = catalog => (catalog && Array.isArray(catalog.measures) ? FILLS.get(catalog.measures) || null : null);
function fillMissingDax(catalog, where = {}) {
  if (!catalog || !Array.isArray(catalog.measures)) return 0;
  const k = (t, n) => `${String(t).toLowerCase()}\u0001${String(n).toLowerCase()}`;
  const daxOf = def => { const dax = new Map(); for (const t of def.tables || []) for (const m of t.measures || []) if (m.expression) dax.set(k(t.name, m.name), m.expression); return dax; };
  const liveDax = catalog.measures.some(m => m.expression) && !FILLS.has(catalog.measures);
  const total = catalog.measures.length;
  const done = (info, n) => { FILLS.set(catalog.measures, { ...info, total, withDax: catalog.measures.filter(m => m.expression).length }); return n; };
  const hit = definitionFor(catalog, where);
  if (hit) {
    const dax = daxOf(hit.def);
    let n = 0;
    for (const m of catalog.measures) {
      if (m.expression) continue;
      const e = dax.get(k(m.table, m.name));
      if (e) { m.expression = e; n++; }
    }
    const before = FILLS.get(catalog.measures);
    return done({ file: hit.file, how: "whole", share: hit.share, filled: n + (before?.file === hit.file ? before.filled : 0) }, n);
  }
  // measure by measure: the candidate that fills the most
  let best = null;
  if (where.folder) {
    const names = liveNames(catalog);   // (once per fill, not per measure)
    for (const file of partialCandidates(where.folder, where.datasetId, where.name)) {
      const def = readDefinition(file);
      if (!def || !partialFloorMet(def, catalog)) continue;
      const dax = daxOf(def);
      const fill = catalog.measures.filter(m => !m.expression && dax.has(k(m.table, m.name)) && refsLive(dax.get(k(m.table, m.name)), catalog, names)).map(m => [m, dax.get(k(m.table, m.name))]);
      if (fill.length && (!best || fill.length > best.fill.length)) best = { file, fill };
    }
  }
  if (!best) {
    const before = FILLS.get(catalog.measures);
    if (before) return 0;   // (filled by an earlier pass over this same read)
    return liveDax ? done({ file: null, how: "live", share: null, filled: 0 }, 0) : done({ file: null, how: "none", share: null, filled: 0 }, 0);
  }
  for (const [m, e] of best.fill) m.expression = e;
  return done({ file: best.file, how: "partial", share: null, filled: best.fill.length }, best.fill.length);
}
// What the knowledge status and the log say about a catalog's DAX: "models/<folder> (98%)", "models/<folder>
// (partial: N of M)", "live" (the live model gave its own DAX) or "none".
function definitionNote(catalog, sep = "/") {
  const f = fillInfo(catalog);
  if (!f) return catalog?.measures?.some(m => m.expression) ? "live" : "none";
  if (f.how === "whole") return `models${sep}${path.basename(path.dirname(f.file))} (${Math.round(f.share * 100)}%)`;
  if (f.how === "partial") return `models${sep}${path.basename(path.dirname(f.file))} (partial: ${f.filled} of ${f.total})`;
  return f.how;
}

// ---------------------------------------------------------------- from the live model, read by an admin (17 Dec 2026)
// The Server Panel's "Update report knowledge": an admin signs in on their own PC, the panel reads the model's
// INFO.VIEW lists (tables, columns, measures, relationships) as that admin, who can see the measures' DAX, and sends
// only those lists here. The sign-in never leaves the PC. Made into the same shape as a definition read from the PBIP,
// kept by the dataset id (models\<dataset id>, the first file definitionFor looks at). Strict: a payload that isn't
// exactly this shape, or is too big, is refused whole; only known fields are kept, every text is capped.
const INFO_LIMITS = { tables: 2000, columns: 50000, measures: 20000, relationships: 10000, name: 300, description: 4000, expression: 65536, format: 300 };
const GUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
function definitionFromInfo(payload, now = new Date()) {
  const bad = why => { throw new Error(why); };
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) bad("not a knowledge payload");
  const datasetId = String(payload.datasetId || "");
  if (!GUID_ONLY.test(datasetId)) bad("the semantic model id is not a Power BI id");
  const model = String(payload.name || "").trim();
  if (!model || model.length > 200 || CONTROL.test(model)) bad("the semantic model name is missing or not plain text");
  const info = payload.info;
  if (!info || typeof info !== "object") bad("the model's lists are missing");
  const list = (k, max) => { const v = info[k]; if (!Array.isArray(v)) bad(`the ${k} list is missing`); if (v.length > max) bad(`the ${k} list is too long`); return v; };
  const rows = { Tables: list("Tables", INFO_LIMITS.tables), Columns: list("Columns", INFO_LIMITS.columns), Measures: list("Measures", INFO_LIMITS.measures), Relationships: list("Relationships", INFO_LIMITS.relationships) };
  const text = (row, key, max) => { const v = row && typeof row === "object" ? row[`[${key}]`] : null; if (v === null || v === undefined) return ""; if (typeof v === "object") bad(`a ${key} is not text`); const t = String(v); if (t.length > max) bad(`a ${key} is too long`); return t; };
  const name = (row, key) => { const t = text(row, key, INFO_LIMITS.name).trim(); if (!t || CONTROL.test(t)) bad(`a ${key} is missing or not plain text`); return t; };
  const flag = (row, key) => /^true$/i.test(text(row, key, 10));
  const tables = new Map();
  const tableOf = n => { if (!tables.has(n)) tables.set(n, { name: n, description: "", hidden: false, calculationGroup: false, columns: [], measures: [] }); return tables.get(n); };
  for (const t of rows.Tables) Object.assign(tableOf(name(t, "Name")), { description: text(t, "Description", INFO_LIMITS.description), hidden: flag(t, "IsHidden") });
  for (const c of rows.Columns) {
    if (/^RowNumber$/i.test(text(c, "Type", 40))) continue;
    tableOf(name(c, "Table")).columns.push({ name: name(c, "Name"), dataType: text(c, "DataType", 40).toLowerCase(), hidden: flag(c, "IsHidden"), description: text(c, "Description", INFO_LIMITS.description),
      isKey: flag(c, "IsKey"), calculated: /calculated/i.test(text(c, "Type", 40)) || Boolean(text(c, "Expression", INFO_LIMITS.expression).trim()), formatString: text(c, "FormatString", INFO_LIMITS.format) });
  }
  let withFormula = 0;
  for (const m of rows.Measures) {
    const expression = text(m, "Expression", INFO_LIMITS.expression);
    if (expression.trim()) withFormula++;
    tableOf(name(m, "Table")).measures.push({ name: name(m, "Name"), expression, description: text(m, "Description", INFO_LIMITS.description), folder: text(m, "DisplayFolder", INFO_LIMITS.name),
      formatString: text(m, "FormatString", INFO_LIMITS.format), hidden: flag(m, "IsHidden") });
  }
  const relationships = rows.Relationships.map(r => ({ active: flag(r, "IsActive"), both: /both/i.test(text(r, "CrossFilteringBehavior", 40)),
    fromCardinality: text(r, "FromCardinality", 20).toLowerCase(), toCardinality: text(r, "ToCardinality", 20).toLowerCase(),
    fromTable: name(r, "FromTable"), fromColumn: name(r, "FromColumn"), toTable: name(r, "ToTable"), toColumn: name(r, "ToColumn") }));
  const def = { version: 1, model, datasetId, extractedAt: now.toISOString(), source: "Power BI Service (INFO.VIEW, read by an admin)", tables: [...tables.values()], relationships };
  return { def, measures: rows.Measures.length, withFormula };
}
// (17 Dec 2026) The same, from the model's own definition (TMDL) that Fabric's "Get Semantic Model Definition" gives an
// admin (Power BI's query endpoint gives the formulas empty even to a workspace Admin). The panel sends only the table
// files and the relationships, with every Power Query (partition) block taken out on the PC; the table reader skips
// partitions anyway. Strict: file names "tables/<name>.tmdl" or "relationships.tmdl" only, sizes capped.
const TMDL_LIMITS = { files: 2000, file: 4 * 1024 * 1024, total: 15 * 1024 * 1024 };
function definitionFromTmdl(payload, now = new Date()) {
  const bad = why => { throw new Error(why); };
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) bad("not a knowledge payload");
  const datasetId = String(payload.datasetId || "");
  if (!GUID_ONLY.test(datasetId)) bad("the semantic model id is not a Power BI id");
  const model = String(payload.name || "").trim();
  if (!model || model.length > 200 || CONTROL.test(model)) bad("the semantic model name is missing or not plain text");
  const files = payload.tmdl;
  if (!files || typeof files !== "object" || Array.isArray(files)) bad("the model's files are missing");
  const names = Object.keys(files);
  if (!names.length || names.length > TMDL_LIMITS.files) bad("too many or no model files");
  let total = 0;
  const tables = [];
  let relationships = [];
  for (const n of names) {
    const text = files[n];
    if (typeof text !== "string") bad("a model file is not text");
    if (text.length > TMDL_LIMITS.file) bad("a model file is too large");
    total += text.length; if (total > TMDL_LIMITS.total) bad("the model's files are too large");
    if (/^tables\/[^/\\]{1,200}\.tmdl$/.test(n) && !/\.\./.test(n)) { const t = parseTableText(text); if (t.name) tables.push(t); }
    else if (n === "relationships.tmdl") relationships = parseRelationshipsText(text);
    else bad(`not a model file the server takes: ${n.slice(0, 80)}`);
  }
  if (!tables.length) bad("no tables in the model's files");
  tables.sort((x, y) => x.name.localeCompare(y.name));
  const measures = tables.reduce((n, t) => n + t.measures.length, 0);
  const withFormula = tables.reduce((n, t) => n + t.measures.filter(m => String(m.expression || "").trim()).length, 0);
  const def = { version: 1, model, datasetId, extractedAt: now.toISOString(), source: "Power BI Service (TMDL export, read by an admin)", tables, relationships };
  return { def, measures, withFormula };
}
module.exports = { definitionFromInfo, definitionFromTmdl, TMDL_LIMITS, INFO_LIMITS, parseTableText, parseRelationshipsText, parseSemanticModelFolder, parseTmdlScript, definitionFor, fillMissingDax, fillInfo, definitionNote, candidateFiles, partialCandidates, daxNames, refsLive, liveNames, matchShare, coverShare, _cache: CACHE };
