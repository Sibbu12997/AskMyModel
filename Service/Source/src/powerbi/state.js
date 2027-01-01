"use strict";
// Which report a piece of work is for. Every open report has its own model state (catalog, value
// profile, date range, calendar, glossary...). Each question runs inside its own report's state
// (AsyncLocalStorage), so questions from two reports at the same moment run side by side and can never
// use each other's model. Outside a question (startup, /health without fields) the report used last is
// the default. Also: the business-language helpers and question rules bound to the active report.
const fs = require("fs");
const { catalogFromInfo, finishCatalog, choosePrimaryMeasure, pickGlossaryFile, glossaryCandidates, preferredMeasure, useHiddenFrom } = require("./model-catalog");
const { AsyncLocalStorage } = require("node:async_hooks");
const { createLanguage } = require("../planner/business-language");
const { createRules } = require("../planner/question-rules");
const { CONFIG, DATA_DIR, LIVE_METADATA_FILE, PROFILE_FILE } = require("../config/config");
const { log } = require("../logging/logger");

// ---------------------------------------------------------------- metadata
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (e) {
    // a missing file is normal; one that can't be parsed (a hand edit with a typo) is said in the log
    // (no file named at all, e.g. a report without a glossary, is normal too)
    if (file && e.code !== "ENOENT") log("startup", "json_unreadable", { file: require("path").basename(String(file)), error: e.message });
    return null;
  }
}
// Saved metadata (semantic-model-metadata.json) is only used when live discovery is off or fails (and by
// the offline tests); normally every report's model is read live (see "which report is asking" below).
function loadCatalog(file = LIVE_METADATA_FILE) {
  const live = readJson(file);
  if (live && Array.isArray(live.Columns) && Array.isArray(live.Measures)) {
    return catalogFromInfo(live, `saved metadata (${live.Server || "unknown server"}, ${live.ExtractedAt || "unknown time"})`);
  }
  // No saved copy: start empty; the open report's model is read live on the first question.
  return finishCatalog({ source: "none (read live from the open report)", tables: [], columns: [], measures: [], relationships: [] });
}
const CONTEXT = new AsyncLocalStorage();
const EMPTY_PROFILE = Object.freeze({ columns: Object.freeze({}), textMeasures: Object.freeze([]), flags: Object.freeze([]) });
// key = "<port>|<report title>"; port null = let query-dax.ps1 find Power BI Desktop itself.
const SAVED_CATALOG = loadCatalog();
let DEFAULT_STATE = { key: "saved", port: null, title: "", catalog: SAVED_CATALOG, profile: readJson(PROFILE_FILE) || null, dataRange: null, stamp: null, checkedAt: 0,
  glossaryFile: pickGlossaryFile(SAVED_CATALOG, glossaryCandidates(DATA_DIR), ""), primaryMeasure: null, suggestions: [], explainer: null };
useHiddenFrom(SAVED_CATALOG, DEFAULT_STATE.glossaryFile);
DEFAULT_STATE.primaryMeasure = choosePrimaryMeasure(SAVED_CATALOG, preferredMeasure(DEFAULT_STATE.glossaryFile, CONFIG.primaryMeasure), DEFAULT_STATE.profile?.textMeasures || []);
const act = () => CONTEXT.getStore()?.state || DEFAULT_STATE;   // the report this work is for
// Runs fn for one report: everything inside (and everything it awaits) sees that report's model.
// It keeps who is asking (sign-in session), so reading a report's model runs as that viewer.
const forReport = (state, fn) => CONTEXT.run({ ...(CONTEXT.getStore() || {}), state }, fn);
const cat = () => act().catalog;
const prof = () => act().profile || EMPTY_PROFILE;
const rng = () => act().dataRange;
const activeGlossaryFile = () => act().glossaryFile;
const primaryMeasureName = () => act().primaryMeasure || CONFIG.primaryMeasure;

// (24 Nov 2026, ASKMYMODEL_HIDDEN_FIELDS=use: the columns of a table hidden as a whole — the order and delivery
// lists of a report that hides those tables — are lists like any other; a column hidden on its own is not)
function plannerColumns() {
  const use = CONFIG.hiddenFields !== "hide";
  // (never people's contact details: not offered to the AI, not searched for names)
  const { personalColumn } = require("../auth/personal");
  return cat().columns.filter(c => !personalColumn(c.name) && (!c.hidden || (use && c.ownHidden === false)) && cat().related.has(c.table));
}
function plannerMeasures() {
  const textMeasures = new Set(prof().textMeasures || []);
  // (and none the report's glossary says to ignore, e.g. a test measure)
  const ignored = language.ignoredMeasures();
  return cat().measures.filter(m => !m.hidden && !textMeasures.has(m.name) && !ignored.has(m.name.toLowerCase()));
}

// Number columns people ask about as figures ("outstanding by customer" when Outstanding is a column, not a
// measure): visible, on a table the model relates, holding amounts (not codes, keys or years). A question
// asks for one as SUM(Table[Column]), which the DAX builder accepts like a measure. Never a hidden column.
function figureColumns() {
  const { isAmountColumn } = require("../planner/generic-query-planner");
  const dt = cat().dateTable;
  return plannerColumns().filter(c => isAmountColumn(c) && !(dt && c.table === dt.table));
}
const figureRef = c => `SUM('${String(c.table).replace(/'/g, "''")}'[${String(c.name).replace(/]/g, "]]")}])`;

// Business wording (answers never show model measure/column names) and rule-read question shapes.
const language = createLanguage({ glossaryFile: () => activeGlossaryFile(), getCatalog: () => cat(), getPlannerColumns: () => plannerColumns(), primaryMeasure: () => primaryMeasureName() });
const yearColumn = () => { const dt = cat().dateTable; return dt ? plannerColumns().find(c => c.table === dt.table && /^year$/i.test(c.name)) || null : null; };
const rules = createRules({ language, getCatalog: () => cat(), yearColumn, getDerived: () => cat().derivedMeasures || [] });

// ---------------------------------------------------------------- asking back instead of guessing
// The things answers can be broken down by in this report, as people say them ("route", "area", "item").
// The lists a question can be broken down by: name or description columns. Second-language copies of a name
// ("arbareaname", "Channel Name Local") are never offered (1.26: chips read "Orders by arbarea").
const SECOND_LANGUAGE = /^arb|arabic|\blocal\b|namelocal$|_ar$|\bar\b/i;
function breakdownColumns() {
  const dt = cat().dateTable;
  const out = [];
  for (const c of plannerColumns()) {
    if (!/text|string/i.test(c.dataType || "") || (dt && c.table === dt.table)) continue;
    if (!/(name|description)$/i.test(c.name) && c.name.toLowerCase() !== c.table.toLowerCase()) continue;
    if (SECOND_LANGUAGE.test(c.name.replace(/([a-z])([A-Z])/g, "$1 $2"))) continue;
    const n = Number(prof().columns?.[`${c.table}[${c.name}]`]?.count) || 0;
    if (n && (n < 2 || n > 5000)) continue;
    out.push({ noun: language.columnNoun(c), col: c, n: n || 999999 });
  }
  return out.sort((a, b) => a.n - b.n);
}
// one per noun (the first): for wording and menus
function breakdownChoices() {
  const seen = new Map();
  for (const c of breakdownColumns()) if (!seen.has(c.noun)) seen.set(c.noun, c);
  return [...seen.values()];
}
const calendar = () => act().calendar || null;
// Wording examples from THIS report ("by area, by route or by month"), never another model's lists.
function exampleBreakdowns(n = 2) {
  const nouns = [...new Set(breakdownChoices().map(c => c.noun))].slice(0, n);
  return [...nouns.map(x => `by ${x}`), "by month"].join(nouns.length ? ", " : "").replace(/, (by month)$/, " or $1");
}
const exampleFigure = () => language.measureLabel(primaryMeasureName() || "").toLowerCase() || "a figure";

module.exports = { CONTEXT, act, activeGlossaryFile, breakdownChoices, breakdownColumns, calendar, cat, exampleBreakdowns, exampleFigure, figureColumns, figureRef, forReport, language, loadCatalog, plannerColumns, plannerMeasures, primaryMeasureName, prof, readJson, rng, rules };
Object.defineProperty(module.exports, "DEFAULT_STATE", { enumerable: true, get: () => DEFAULT_STATE, set: v => { DEFAULT_STATE = v; } });
