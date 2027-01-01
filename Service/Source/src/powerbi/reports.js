"use strict";
// Finding and reading the report that asked: the open Power BI Desktop instances, reading each model
// live (catalog, value profile, data range, business calendar), noticing model edits, and keeping the
// AI warm for each open report.
const os = require("os");
const relativePeriods = require("../planner/relative-periods");
const { spawn } = require("child_process");
const caller = require("../auth/caller");
const path = require("path");
const { INFO_QUERIES, STRUCTURE_STAMP_DAX, catalogFromInfo, choosePrimaryMeasure, preferredMeasure, useHiddenFrom, pickGlossaryFile, glossaryCandidates, resolveTarget, parseQueryName } = require("./model-catalog");
const fs = require("fs");
const { plural } = require("../answers/explain");
const { act, cat, forReport, language, plannerColumns, primaryMeasureName, prof, rng } = require("./state");
const stateShared = require("./state");  // live values (reassigned at run time)
const { BridgeError, log } = require("../logging/logger");
const { executeDax } = require("./dax-runner");
const { deriveFlagMeasures, detectFlags } = require("./flags");
const { isoOk } = require("../planner/words");
const { BRIDGE_DIR, CONFIG, DATA_DIR, LIST_SCRIPT, MODELS_DIR, PROFILE_FILE } = require("../config/config");
const { askOllama } = require("../planner/ollama");
const { systemPrompt } = require("../planner/planning");

// Keeps the AI's copy of each open report's instructions ready, so a question never has to make the AI
// read them from scratch (minutes when memory is tight) - and one report's cold start never holds up
// another report's question. One report at a time, in the background.
let warmingNow = false, warmAgain = false;
// Service mode (2.2.19): the reports viewers use, each with the instructions its questions get (they differ per
// report from the first line: its own example names). Read by the AI in the background when a report is prepared
// (the visual's status check prepares it before anyone asks) and kept read: measured on this PC, the first AI
// question of a report read them for 45-53 s cold, 0.4-0.6 s warm. Ollama keeps one report's per parallel slot
// (OLLAMA_NUM_PARALLEL), so only that many, most recently used first; never while a question is with the AI.
// Metadata only (names in the instructions), the same for every viewer of a model: nothing of a viewer's.
const SERVICE_WARM = new Map();   // instructions text -> { state, usedAt, warmedAt }
const WARM_SLOTS = Math.max(1, Math.min(4, Number(process.env.OLLAMA_NUM_PARALLEL) || 1));
function serviceReportUsed(state, reason = "question") {
  if (!CONFIG.service || !state?.ready || CONFIG.keepWarmMinutes <= 0) return;
  let text = "";
  try { text = forReport(state, () => (require("../planner/planning").systemPromptFit().ok ? systemPrompt() : "")); } catch { return; }
  if (!text) return;
  const had = SERVICE_WARM.get(text);
  SERVICE_WARM.set(text, { state, usedAt: Date.now(), warmedAt: had?.warmedAt || 0 });
  if (SERVICE_WARM.size > 12) SERVICE_WARM.delete([...SERVICE_WARM.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)[0][0]);
  if (!had?.warmedAt && reason === "prepare") setTimeout(() => { warmOpenReports("report_ready").catch(() => {}); }, 1000).unref?.();
}
async function warmServiceReports(reason) {
  const recent = [...SERVICE_WARM.entries()].sort((a, b) => b[1].usedAt - a[1].usedAt).slice(0, WARM_SLOTS);
  for (const [text, w] of recent.reverse()) {     // (the most recent last: it stays in the cache)
    if (require("../planner/ollama").busy()) return;   // a viewer's question first; the next pass warms it
    const t = Date.now();
    await forReport(w.state, () => warmOllama("keep-warm")).catch(() => {});
    w.warmedAt = Date.now();
    const secs = (Date.now() - t) / 1000;
    if (secs > 5) log(reason, "report_warmed", { title: w.state.title || w.state.key, seconds: secs.toFixed(1), promptChars: text.length });
  }
}
async function warmOpenReports(reason = "keep-warm") {
  if (warmingNow) { warmAgain = true; return; }     // a report became ready meanwhile: one more pass after this one
  if (CONFIG.service) {
    warmingNow = true;
    try { await warmServiceReports(reason); }
    finally { warmingNow = false; if (warmAgain) { warmAgain = false; setTimeout(() => { warmOpenReports(reason).catch(() => {}); }, 1000); } }
    return;
  }
  warmingNow = true;
  try {
    const open = new Set((instancesCache.list || []).map(keyOf));
    const states = [...new Set([stateShared.DEFAULT_STATE, ...MODEL_CACHE.values()])].filter(st => st.ready && (!open.size || open.has(st.key) || st === stateShared.DEFAULT_STATE));
    for (const st of states.slice(0, 4)) {
      const t = Date.now();
      await forReport(st, () => warmOllama("keep-warm")).catch(() => {});
      const secs = (Date.now() - t) / 1000;
      if (secs > 5) log(reason, "report_warmed_slowly", { title: st.title || st.key, seconds: secs.toFixed(1), freeMemoryGb: (os.freemem() / 1024 ** 3).toFixed(1) });
    }
  } finally {
    warmingNow = false;
    if (warmAgain) { warmAgain = false; setTimeout(() => { warmOpenReports(reason).catch(() => {}); }, 1000); }
  }
}

// ---------------------------------------------------------------- startup: live value profile + warm-up
let STARTUP = { profile: "pending", warmup: "pending", warmupSeconds: null };

// The value profile's ROW(...) parts in groups that each make one query under the safety limit (200,000
// characters, dax-runner.js) and the profile's row cap (500): at most 400 parts and 150,000 characters each.
function profileBatches(rows, { maxParts = 400, maxChars = 150000 } = {}) {
  const batches = [];
  for (const r of rows) {
    const last = batches[batches.length - 1];
    if (!last || last.length >= maxParts || last.chars + r.length + 2 > maxChars) batches.push(Object.assign([r], { chars: r.length }));
    else { last.push(r); last.chars += r.length + 2; }
  }
  return batches;
}
// (2.2.52) rangeReady: the data range still being read beside it (Service); waited for only where it is used
async function profileModel({ rangeReady = null } = {}) {
  const cols = plannerColumns().filter(c => /text|string/i.test(c.dataType));
  const q = c => `'${c.table.replace(/'/g, "''")}'[${c.name.replace(/]/g, "]]")}]`;
  const rows = cols.map(c => `ROW("c", "${(c.table + "[" + c.name + "]").replace(/"/g, '""')}", "n", COUNTROWS(ALL(${q(c)})), "v", CONCATENATEX(TOPN(15, ALL(${q(c)}), ${q(c)}, ASC), ${q(c)}, "|", ${q(c)}, ASC))`);
  const profile = { generatedAt: new Date().toISOString(), columns: {}, textMeasures: [] };
  // (2.2.19) in batches: a big model's one query passed the 200,000-character safety limit and the 500-row cap
  // (live: Merchandising, 888 text columns: no profile, so its member names went unrecognised)
  const batches = profileBatches(rows);
  // (2.2.52: on the Service, up to 3 batches and the flags are read at the same time; one PowerShell at a time on a PC)
  const flagsRead = CONFIG.service ? detectFlags() : null;
  flagsRead?.catch(() => {});
  const together = CONFIG.service ? 3 : 1;
  for (let i = 0; i < batches.length; i += together) {
    const read = await Promise.all(batches.slice(i, i + together).map(b => executeDax(`EVALUATE ${b.length === 1 ? b[0] : `UNION(${b.join(", ")})`}`, { timeoutMs: 60000, maxRows: 500 })));
    for (const res of read) for (const r of res.rows) profile.columns[r["[c]"]] = { count: Number(r["[n]"]), sample: r["[v]"] || "" };
  }
  if (batches.length > 1) log("profile", "value_profile_batches", { columns: rows.length, batches: batches.length });
  // Yes/no flag columns on lookup tables ("Active Customer" = 1/0): they become counts such as
  // "Active customers" / "Inactive customers" without adding anything to the model.
  try { profile.flags = await (flagsRead || detectFlags()); }
  catch (e) { profile.flags = []; log("profile", "flag_detection_failed", { error: e.detail || e.message }); }
  // Detect visible measures that return text (titles, colours, "display" strings) so they are not offered
  // as KPIs. Obvious ones by name/formula; the rest are evaluated in small batches for ONE day with data
  // (evaluating 100 measures over all history can take minutes on a big model).
  const visible = cat().measures.filter(m => !m.hidden);
  const obviouslyText = m => /\b(display|title|subtitle|label|caption|colou?r|tooltip|text)\s*$/i.test(m.name) ||
    /"#[0-9a-f]{3,8}"/i.test(m.expression || "") || /^\s*(FORMAT\s*\(|"[^"]*"\s*&)/i.test(String(m.expression || "").replace(/\/\/.*$/gm, "").trim());
  for (const m of visible) if (obviouslyText(m)) profile.textMeasures.push(m.name);
  const rest = visible.filter(m => !obviouslyText(m));
  const dt = cat().dateTable;
  // Big models: a few expensive measures can make even a one-day probe take minutes, so only the
  // name/formula rules above are used there.
  if (rest.length > 40) { log("profile", "measure_type_probe_skipped", { reason: "large model", measures: rest.length }); return profile; }
  if (rangeReady) await rangeReady;
  const day = rng() && dt ? `TREATAS({DATE(${Number(rng().to.slice(0, 4))}, ${Number(rng().to.slice(5, 7))}, ${Number(rng().to.slice(8, 10))})}, '${dt.table.replace(/'/g, "''")}'[${dt.column.replace(/]/g, "]]")}])` : null;
  for (let i = 0; i < rest.length; i += 25) {
    const chunk = rest.slice(i, i + 25);
    const row = `ROW(${chunk.map((m, j) => `"m${j}", [${m.name.replace(/]/g, "]]")}]`).join(", ")})`;
    try {
      const res = await executeDax(`EVALUATE ${day ? `CALCULATETABLE(${row}, ${day})` : row}`, { timeoutMs: 15000 });
      const r = res.rows[0] || {};
      chunk.forEach((m, j) => { if (typeof r[`[m${j}]`] === "string") profile.textMeasures.push(m.name); });
    } catch (e) { log("profile", "measure_type_probe_skipped", { measures: chunk.length, error: (e.detail || e.message || "").slice(0, 200) }); }
  }
  return profile;
}

async function loadDataRange() {
  const dt = cat().dateTable;
  if (!dt) return null;
  const d = `'${dt.table.replace(/'/g, "''")}'[${dt.column.replace(/]/g, "]]")}]`;
  const m = cat().measures.find(x => x.name.toLowerCase() === String(primaryMeasureName()).toLowerCase());
  const days = m ? `FILTER(ALL(${d}), NOT ISBLANK([${m.name.replace(/]/g, "]]")}]))` : `ALL(${d})`;
  // (the date table's own first and last dates too: a range equal to them is the date table, not the data)
  const res = await executeDax(`EVALUATE ROW("__from", FORMAT(MINX(${days}, ${d}), "yyyy-MM-dd"), "__to", FORMAT(MAXX(${days}, ${d}), "yyyy-MM-dd"), "__calfrom", FORMAT(MINX(ALL(${d}), ${d}), "yyyy-MM-dd"), "__calto", FORMAT(MAXX(ALL(${d}), ${d}), "yyyy-MM-dd"))`, { timeoutMs: 30000 });
  const r = res.rows[0] || {};
  const state = act();
  state.dataRangeAt = Date.now();
  // The query ran but no date has the main figure: nothing this account can see has data (under row-level
  // security a viewer may see no rows at all). Kept apart from "the range couldn't be read" (an error).
  if (!isoOk(r["[__from]"]) || !isoOk(r["[__to]"])) { state.dataEmpty = Boolean(m); return null; }
  let from = r["[__from]"], to = r["[__to]"];
  // No main measure, or one with a value on every date of the date table: the range can't be told apart from
  // the date table's, so answers say "this month" may include dates with no data yet (coverage.js).
  let calendarWide = !m || (from === r["[__calfrom]"] && to === r["[__calto]"]);
  // A main figure that is 0 (not blank) where there is no data (the report's Sales Amt = ABS(...) is 0 on every
  // date of its calendar): the dates where it is not 0 are the data's real range. Without this, "what changed"
  // compared the calendar's last month, with nothing in it, against the month before.
  if (calendarWide && m) {
    const nonZero = `FILTER(ALL(${d}), VAR __v = [${m.name.replace(/]/g, "]]")}] RETURN NOT ISBLANK(__v) && __v <> 0)`;
    try {
      const z = (await executeDax(`EVALUATE ROW("__from", FORMAT(MINX(${nonZero}, ${d}), "yyyy-MM-dd"), "__to", FORMAT(MAXX(${nonZero}, ${d}), "yyyy-MM-dd"))`, { timeoutMs: 30000 })).rows[0] || {};
      if (!isoOk(z["[__from]"]) || !isoOk(z["[__to]"])) { state.dataEmpty = true; log("profile", "data_range_all_zero", { measure: m.name }); return null; }
      if (z["[__from]"] !== from || z["[__to]"] !== to) {
        log("profile", "data_range_from_non_zero_days", { measure: m.name, calendar: `${from}..${to}`, range: `${z["[__from]"]}..${z["[__to]"]}` });
        from = z["[__from]"]; to = z["[__to]"]; calendarWide = false;
      }
    } catch (e) { log("profile", "data_range_non_zero_failed", { error: String(e.detail || e.message).slice(0, 200) }); }
  }
  state.dataEmpty = false;
  if (calendarWide) log("profile", "data_range_is_date_table_range", { measure: m ? m.name : "none", range: `${from}..${to}` });
  return { from, to, measure: m ? m.name : null, dateColumn: `${dt.table}[${dt.column}]`, ...(calendarWide ? { calendarWide: true } : {}) };
}

// A report whose date range or calendar couldn't be read when it was got ready (a query failed: Power BI was
// busy, or a viewer's permission was still being applied) tries again, at most once a minute, when a question
// comes (live 22 Oct 2026: a viewer's first attempt failed and "what changed" said for an hour that the report
// had no dates). An empty result (no data this account can see) is an answer, not retried as often.
// (2.2.24, review 26 Nov 2026) The published model's data is refreshed while the bridge runs, and nothing told the
// bridge: the last date with data was read once and kept an hour, so after the morning refresh "this month",
// "yesterday" and the latest day still counted from the old date. Read again every 5 minutes, with the question that
// arrives then (one small query, as the viewer); a new last date also re-reads the calendar. A read that fails keeps
// what was known.
const RANGE_EVERY = 5 * 60 * 1000;
async function refreshDataRange(state, rid = "-") {
  if (!state || !state.catalog?.dateTable || !state.dataRange) return state;   // (never loaded: retryDataRange's job)
  if (Date.now() - (state.rangeCheckedAt || state.loadedAt || 0) < RANGE_EVERY) return state;
  if (state.rangeRefresh) return state.rangeRefresh;
  state.rangeCheckedAt = Date.now();
  state.rangeRefresh = forReport(state, async () => {
    try {
      const now = await loadDataRange();
      if (now && (now.to !== state.dataRange.to || now.from !== state.dataRange.from)) {
        log(rid, "data_range_changed", { report: state.title, was: `${state.dataRange.from}..${state.dataRange.to}`, now: `${now.from}..${now.to}` });
        state.dataRange = now;
        try { state.calendar = await loadCalendar(); } catch { /* keep the last one */ }
      }
    } catch (e) { if (e.kind === "sign_in" || e.kind === "no_access") throw e; log(rid, "data_range_refresh_failed", { error: e.detail || e.message }); }
    return state;
  }).finally(() => { state.rangeRefresh = null; });
  return state.rangeRefresh;
}
async function retryDataRange(state, rid = "-") {
  const dt = state?.catalog?.dateTable;
  // (only a report that was got ready, and whose range or calendar is missing)
  if (!dt || !state.dataRangeAt || (state.dataRange && state.calendarTried !== false)) return state;
  const wait = state.dataEmpty ? 10 * 60 * 1000 : 60 * 1000;
  // one retry at a time per report (questions arriving together share it), counted from when it starts
  if (state.rangeRetry) return state.rangeRetry;
  if (Date.now() - (state.dataRangeAt || 0) < wait) return state;
  state.dataRangeAt = Date.now();
  state.rangeRetry = forReport(state, async () => {
    if (!state.dataRange) {
      try { state.dataRange = await loadDataRange(); log(rid, "data_range_retried", { range: state.dataRange ? `${state.dataRange.from}..${state.dataRange.to}` : state.dataEmpty ? "no data" : "none" }); }
      catch (e) { state.dataRangeAt = Date.now(); log(rid, "data_range_failed", { error: e.detail || e.message }); }
    }
    if (state.calendarTried === false) {
      try { state.calendar = await loadCalendar(); } catch (e) { log(rid, "calendar_failed", { error: e.detail || e.message }); }
      state.calendarTried = true;   // (one more try only: a calendar that keeps failing leaves the standard one)
    }
  }).then(() => state, () => state).finally(() => { state.rangeRetry = null; });
  return state.rangeRetry;
}

// The report's own calendar (business months such as "Aug 26" = 8 Aug - 4 Sep 2026): its month, quarter,
// week and year periods are read from the date table, so "this month" means the report's month. Null when
// the report uses the normal calendar (whole months from the 1st).
async function loadCalendar() {
  const dt = cat().dateTable;
  if (!dt) return null;
  const cols = cat().columns.filter(c => c.table === dt.table && !/^RowNumber-/i.test(c.name));
  const textCol = re => cols.filter(c => /text|string/i.test(c.dataType || "") && re.test(c.name) && /year/i.test(c.name) && !/\b(no|num|number|index|sort|key|id|selection|flag|ly|code)\b/i.test(c.name))
    .sort((a, b) => Number(Boolean(a.hidden)) - Number(Boolean(b.hidden)) || a.name.length - b.name.length)[0];
  const pick = { month: textCol(/month/i), quarter: textCol(/quarter/i), week: textCol(/week/i),
    year: cols.find(c => /^(fiscal |financial |business )?year$/i.test(c.name.trim())) };
  const q = s => `'${s.replace(/'/g, "''")}'`;
  const d = `${q(dt.table)}[${dt.column.replace(/]/g, "]]")}]`;
  const parts = Object.entries(pick).filter(([, c]) => c).map(([unit, c]) => {
    const ref = `${q(c.table)}[${c.name.replace(/]/g, "]]")}]`;
    return `SELECTCOLUMNS(SUMMARIZECOLUMNS(${ref}, "__s", MIN(${d}), "__e", MAX(${d})), "u", "${unit}", "l", "" & ${ref}, "s", FORMAT([__s], "yyyy-MM-dd"), "e", FORMAT([__e], "yyyy-MM-dd"))`;
  });
  const raw = {};
  if (parts.length) {
    const res = await executeDax(`EVALUATE ${parts.length === 1 ? parts[0] : `UNION(${parts.join(", ")})`}`, { timeoutMs: 30000, maxRows: 5000 });
    for (const r of res.rows) (raw[r["[u]"]] = raw[r["[u]"]] || []).push({ label: r["[l]"], from: r["[s]"], to: r["[e]"] });
  }
  // (3 Dec 2026) the week numbers ("Week Number" = WEEKNUM([Date], 2), or any numbering the model has) with the year:
  // each week's first and last date in the date table, so "week 20 2026" is the report's own week 20. A query of its
  // own: if it fails, the rest of the calendar stays (and a week asked for is then said not to be found).
  const weekNo = cols.filter(c => /^(?:iso\s*)?(?:week|wk)\s*(?:no|num|number|nr|of\s*(?:the\s*)?year)?\.?$|^week\s*num(?:ber)?$/i.test(c.name.trim()))
    .sort((a, b) => Number(Boolean(a.hidden)) - Number(Boolean(b.hidden)))[0];
  const calYear = cols.find(c => /^year$/i.test(c.name.trim())) || pick.year;
  if (weekNo && calYear) {
    const w = `${q(weekNo.table)}[${weekNo.name.replace(/]/g, "]]")}]`, y = `${q(calYear.table)}[${calYear.name.replace(/]/g, "]]")}]`;
    try {
      const res = await executeDax(`EVALUATE SELECTCOLUMNS(SUMMARIZECOLUMNS(${y}, ${w}, "__s", MIN(${d}), "__e", MAX(${d})), "l", "" & ${w} & "|" & ${y}, "s", FORMAT([__s], "yyyy-MM-dd"), "e", FORMAT([__e], "yyyy-MM-dd"))`, { timeoutMs: 30000, maxRows: 5000 });
      raw.weekno = res.rows.map(r => ({ label: r["[l]"], from: r["[s]"], to: r["[e]"] }));
    } catch (e) { log("-", "week_numbers_failed", { error: e.detail || e.message }); }
  }
  if (!parts.length && !raw.weekno) return null;
  return relativePeriods.buildCalendar(raw);
}
// For the log: "own (month, quarter)" for a business calendar, "standard", and the weeks by number when read.
const calendarNote = cal => {
  const own = relativePeriods.ownCalendar(cal) ? `own (${Object.keys(cal).filter(k => k !== "weekNames").join(", ")})` : "standard";
  return cal?.weekNames ? `${own}, ${cal.weekNames.length} weeks by number` : own;
};

// ---------------------------------------------------------------- which report is asking
// Every open Power BI Desktop file runs its own model on its own port. The bridge lists them, picks the
// one the question came from (fields bound to the visual, else the window in front), reads that model's
// structure live (INFO.VIEW.*) and keeps it per report, so any report works without setup.
const MODEL_CACHE = new Map();             // key -> model state (catalog, profile, data range, glossary...)
const keyOf = i => `${i.port}|${i.title || ""}`;
let instancesCache = { at: 0, list: null };

function runPowerShell(script, timeoutMs = 20000, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, ...args.map(String)],
      { cwd: BRIDGE_DIR, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } reject(new Error(`${path.basename(script)} timed out`)); }, timeoutMs);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", c => { out += c; }); child.stderr.on("data", c => { err += c; });
    child.on("error", e => { clearTimeout(timer); reject(e); });
    child.on("close", code => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(err.trim() || `${path.basename(script)} exited with ${code}`)); });
  });
}

// Open reports; re-listed every 30 s with one report open, every 4 s with several (the window in front matters).
async function listInstances(force = false, { needForeground = true } = {}) {
  // Several reports: the window in front changes quickly, so re-list often, but only when it is needed
  // (a visual whose fields identify its report never needs it). Listing is slow when memory is tight.
  const ttl = instancesCache.list && instancesCache.list.length > 1 && needForeground ? 4000 : 30000;
  if (!force && instancesCache.list && Date.now() - instancesCache.at < ttl) return instancesCache.list;
  const raw = await runPowerShell(LIST_SCRIPT);
  let list = JSON.parse(raw.trim() || "[]");
  if (!Array.isArray(list)) list = [list];
  instancesCache = { at: Date.now(), list: list.filter(i => i && Number(i.port) > 0) };
  // A report closed in Power BI Desktop is forgotten: reopened it gets a new port (a new key), so its old
  // model state (structure, value profile...) would otherwise stay in memory for as long as the bridge runs.
  const open = new Set(instancesCache.list.map(keyOf));
  for (const k of MODEL_CACHE.keys()) if (!open.has(k)) MODEL_CACHE.delete(k);
  return instancesCache.list;
}

async function structureStamp(port) {
  const r = await executeDax(STRUCTURE_STAMP_DAX, { port, timeoutMs: 20000, metadata: true });
  return JSON.stringify(r.rows[0] || {});
}

// Reads one report's model (tables, columns, measures, relationships) without touching the active one.
async function loadModelState(inst, rid = "-") {
  const t = Date.now();
  const live = {};
  for (const [name, dax] of Object.entries(INFO_QUERIES)) live[name] = (await executeDax(dax, { port: inst.port, timeoutMs: CONFIG.metadataTimeoutMs, maxRows: 50000, metadata: true })).rows;
  const catalog = catalogFromInfo(live, `live model "${inst.title || "Power BI Desktop"}" (port ${inst.port})`);
  const stamp = await structureStamp(inst.port).catch(() => null);
  log(rid, "model_read", { title: inst.title, port: inst.port, tables: catalog.tables.length, columns: catalog.columns.length, measures: catalog.measures.length,
    relationships: catalog.relationships.length, dateTable: catalog.dateTable ? `${catalog.dateTable.table}[${catalog.dateTable.column}]` : "none", seconds: ((Date.now() - t) / 1000).toFixed(1) });
  try {
    const dir = path.join(MODELS_DIR, String(inst.title || `port-${inst.port}`).replace(/[^\w\- ]+/g, "_").slice(0, 80));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "metadata.json"), JSON.stringify({ ExtractedAt: new Date().toISOString(), Server: `localhost:${inst.port}`, Title: inst.title, ...live }, null, 1));
  } catch { /* the copy on disk is only for diagnostics */ }
  return { key: keyOf(inst), port: inst.port, title: inst.title || "", catalog, stamp, checkedAt: Date.now(), profile: null, dataRange: null,
    glossaryFile: null, primaryMeasure: null, suggestions: [] };
}

// The panel's knowledge status (server-admin.js): per report title, where its measures' DAX came from, its glossary
// and dashboard layout files, how many measures it has and how many have DAX. Names of files and counts only.
function noteReportKnowledge(state, withSearch = true) {
  try {
    const md = require("./model-definition");
    let dashboard = null;
    if (state.glossaryFile) {
      try {
        const g = JSON.parse(fs.readFileSync(state.glossaryFile, "utf8").replace(/^﻿/, ""));
        if (typeof g.dashboard === "string" && g.dashboard.trim()) dashboard = path.basename(g.dashboard.trim());
      } catch { /* no dashboard */ }
    }
    const measures = state.catalog?.measures || [];
    let searchFp = null;
    if (withSearch) try { searchFp = require("../planner/semantic-layer").searchFingerprint(require("../planner/planning").semanticIndex()); } catch { searchFp = null; }
    require("../admin/server-admin").noteReport({ report: state.title || state.key || "", definition: md.definitionNote(state.catalog),
      glossary: state.glossaryFile ? path.basename(state.glossaryFile) : null, dashboard, measures: measures.length, withDax: measures.filter(m => m.expression).length, searchFp });
  } catch { /* the status is a convenience: never fails a report */ }
}

// Gets a report ready to answer (value profile, main measure, glossary, date range). Runs inside that
// report's own context, so it never changes what another report's question is using.
// (2.2.68, measured with 30 people opening the report at once: everybody else waited 2.4 s) the heavy part of each opening
// takes its own turn, and questions that are waiting get in between
let lastTurn = Promise.resolve();
const ownTurn = () => (lastTurn = lastTurn.then(() => new Promise(setImmediate)));
async function activate(state, rid = "-", { makeDefault = true } = {}) {
  if (makeDefault) stateShared.DEFAULT_STATE = state;
  await forReport(state, async () => {
    state.explainer = null;
    // (2.2.20) the measures' DAX the Service doesn't give, from models\<model>\definition.json (model-definition.js)
    try {
      const folder = CONFIG.service?.modelsFolder || MODELS_DIR;
      const md = require("./model-definition");
      const filled = md.fillMissingDax(state.catalog, { folder, datasetId: state.target?.datasetId, name: state.title });
      if (filled) log(rid, "measure_dax_filled", { report: state.title, measures: filled, from: md.definitionNote(state.catalog, "\\") });
    } catch (e) { log(rid, "measure_dax_fill_failed", { error: e.message }); }
    state.glossaryFile = pickGlossaryFile(state.catalog, glossaryCandidates(DATA_DIR), state.title, { datasetId: state.target?.datasetId, note: (event, fields) => log(rid, event, fields) });
    const unhidden = useHiddenFrom(state.catalog, state.glossaryFile);
    if (unhidden.length) log(rid, "hidden_fields_used", { report: state.title, by: path.basename(state.glossaryFile), fields: unhidden.length, sample: unhidden.slice(0, 6).join(", ") });
    state.primaryMeasure = choosePrimaryMeasure(state.catalog, preferredMeasure(state.glossaryFile, CONFIG.primaryMeasure), state.profile?.textMeasures || []);
    const readRange = async () => { try { state.dataRange = await loadDataRange(); } catch (e) { state.dataRangeAt = Date.now(); log(rid, "data_range_failed", { error: e.detail || e.message }); } };
    const readCalendar = async () => { try { state.calendar = await loadCalendar(); state.calendarTried = true; } catch (e) { state.calendar = null; state.calendarTried = false; log(rid, "calendar_failed", { error: e.detail || e.message }); } };
    // (2.2.52, live 22 Dec 2026: a first question after a restart waited 7-15 s) on the Service the range, the calendar
    // and the value profile are independent reads as this viewer: asked together. On a PC each starts a PowerShell: one by one
    let profileRead = null;
    if (CONFIG.service) {
      const range = readRange();
      if (!state.profile) { profileRead = profileModel({ rangeReady: range }); profileRead.catch(() => {}); }
      await Promise.all([range, readCalendar()]);
    } else { await readRange(); await readCalendar(); }
    if (!state.profile) {
      const t = Date.now();
      try { state.profile = await (profileRead || profileModel()); STARTUP.profile = "ok"; log(rid, "value_profile_ready", { title: state.title, columns: Object.keys(state.profile.columns).length, textMeasures: state.profile.textMeasures.length, seconds: ((Date.now() - t) / 1000).toFixed(1) }); }
      catch (e) { STARTUP.profile = `failed: ${e.detail || e.message}`; log(rid, "value_profile_failed", { error: e.detail || e.message }); }
      const pm = choosePrimaryMeasure(state.catalog, preferredMeasure(state.glossaryFile, CONFIG.primaryMeasure), state.profile?.textMeasures || []);
      if (pm !== state.primaryMeasure) {
        state.primaryMeasure = pm;
        try { state.dataRange = await loadDataRange(); } catch { /* keep */ }
      }
    }
    if (CONFIG.service) await ownTurn();
    state.catalog.derivedMeasures = deriveFlagMeasures();
    state.suggestions = suggestQuestions();
    // (2.2.26) the questions the visual can suggest, picked per viewer and moment (suggestions.js)
    require("../answers/suggestions").startPool(state, state.suggestions);
    state.ready = true;
    // (3 Dec 2026) the report's figures and lists embedded in the background (metadata only, per model, embeddings.js),
    // so its questions never wait for them; nothing happens when the embedding model is off or not installed
    if (CONFIG.plannerContext === "shortlist") setTimeout(async () => {
      await ownTurn();
      try { const p = forReport(state, () => require("../planner/semantic-layer").warmSearch(require("../planner/planning").semanticIndex(), "warmup")); if (p && p.catch) p.catch(() => {}); if (p && p.then) p.then(() => require("../answers/process").warmProcess("warmup")).catch(() => {}); } catch { /* words only */ }
    }, 3000).unref?.();
    if (CONFIG.service) serviceReportUsed(state, "prepare");
    else if (CONFIG.keepWarmMinutes > 0 && !TEST_PICK && CONFIG.autoModel) setTimeout(() => { warmOpenReports("report_ready").catch(() => {}); }, 2000);
    log(rid, "model_active", { title: state.title, port: state.port, mainMeasure: state.primaryMeasure, flags: (prof().flags || []).map(f => `${f.table}[${f.name}]`).join(", ") || "none", glossary: state.glossaryFile ? path.basename(state.glossaryFile) : "none",
      range: state.dataRange ? `${state.dataRange.from}..${state.dataRange.to}` : "none",
      calendar: calendarNote(state.calendar) });
    // entries of the glossary this report can't use (fields it doesn't have, words with two meanings)
    if (state.glossaryFile) {
      const problems = language.glossaryProblems() || [];
      if (problems.length) log(rid, "glossary_entries_not_used", { count: problems.length, problems: problems.slice(0, 8).join("; ") });
    }
    // (3 Dec 2026) what the bridge knows of this report, for the panel's knowledge status (metadata only)
    noteReportKnowledge(state, !CONFIG.service);
    if (CONFIG.service) setTimeout(() => ownTurn().then(() => noteReportKnowledge(state)), 1000).unref?.();   // (its search part is work: after the first answer, not before it)
  });
  return state;
}

// Re-reads a report's model when its structure was edited (new measure, renamed column...) and its
// date range when the data was refreshed. At most once a minute per report. Returns the state to use.
async function checkForChanges(state, rid) {
  if (!state.port || Date.now() - state.checkedAt < CONFIG.modelCheckMs) return state;
  state.checkedAt = Date.now();
  const stamp = await structureStamp(state.port).catch(() => null);
  if (stamp && state.stamp && stamp !== state.stamp) {
    log(rid, "model_structure_changed", { title: state.title });
    const fresh = await loadModelState({ port: state.port, title: state.title }, rid);
    MODEL_CACHE.set(fresh.key, fresh);
    return activate(fresh, rid, { makeDefault: false });
  }
  try { await forReport(state, async () => { state.dataRange = await loadDataRange(); }); } catch { /* keep the last one */ }
  return state;
}

let modelLock = Promise.resolve();
// Called before every question: find the report that asked and get its model ready. Returns that report's
// state; the question then runs inside it. Only finding/reading models is one-at-a-time (short when the
// model is already read); answering runs in parallel for different reports.
// ---------------------------------------------------------------- which Power BI Desktop is asking
// Each visual runs inside its own Power BI Desktop program. The client end of the request's connection
// belongs to that program's browser process, so: connection -> process -> PBIDesktop.exe ancestor ->
// that window's model. Exact, and needs no fields in the visual. Cached per connection and per process.
// (connection -> process -> PBIDesktop.exe ancestor: caller.js, shared with the security check in local-guard.js)
caller.setOpenCount(() => (instancesCache.list ? instancesCache.list.length : -1));
async function callerDesktopPid(req, rid = "-") {
  if (CONFIG.service || !req?.socket) return 0;   // Service: no Desktop to find
  try { return (await caller.callerInfo(req, rid)).desktopPid || 0; }
  catch (e) { log(rid, "caller_lookup_failed", { error: e.message }); return 0; }
}

// Do the visual's fields point at exactly one of the open reports? (A field missing from every model,
// or present in several, identifies nothing.)
function fieldsIdentify(list, parsed) {
  if (!parsed.length) return false;
  const has = i => {
    const c = MODEL_CACHE.get(keyOf(i))?.catalog || (stateShared.DEFAULT_STATE.key === keyOf(i) ? stateShared.DEFAULT_STATE.catalog : null);
    if (!c) return false;
    const tables = new Set(c.tables.map(t => t.name.toLowerCase()));
    const things = new Set([...c.measures.map(m => m.name.toLowerCase()), ...c.columns.map(x => x.name.toLowerCase())]);
    return parsed.every(p => tables.has(String(p.table).toLowerCase()) && things.has(String(p.name).toLowerCase()));
  };
  return list.filter(has).length === 1;
}

let TEST_PICK = null;   // tests only: choose the report for a question without a real Power BI Desktop
function ensureModel({ fields = [], rid = "-", touch = true, callerPid = 0, info = null } = {}) {
  if (TEST_PICK) return Promise.resolve(TEST_PICK(fields));
  if (!CONFIG.autoModel) return Promise.resolve(act());
  const run = modelLock.then(async () => {
    let list;
    const parsedFields = (Array.isArray(fields) ? fields : []).map(parseQueryName).filter(Boolean);
    try { list = await listInstances(false, { needForeground: !parsedFields.length }); }
    catch (e) { log(rid, "model_listing_failed", { error: e.message }); return stateShared.DEFAULT_STATE; }  // fall back to the last model / auto port
    if (!list.length) throw new BridgeError("powerbi_unavailable", "No Power BI Desktop report is open. Open the report and try again.", 503);
    const parsed = (Array.isArray(fields) ? fields : []).map(parseQueryName).filter(Boolean).slice(0, 6);
    if (list.length > 1 && parsed.length) {
      for (const i of list) if (!MODEL_CACHE.has(keyOf(i))) {
        try { MODEL_CACHE.set(keyOf(i), await loadModelState(i, rid)); } catch (e) { log(rid, "model_read_failed", { title: i.title, port: i.port, error: e.detail || e.message }); }
      }
    }
    const target = resolveTarget(list, { fieldTables: parsed.map(p => p.table), fieldNames: parsed.map(p => p.name),
      catalogs: new Map([...MODEL_CACHE].map(([k, v]) => [k, v.catalog])), lastKey: stateShared.DEFAULT_STATE.key, keyOf, callerDesktopPid: callerPid });
    if (info) info.how = list.length === 1 ? "only report open" : callerPid && list.some(i => Number(i.desktopPid) === callerPid) ? "the window it was asked in"
      : fieldsIdentify(list, parsed) ? "fields in the visual" : "window in front (guess)";
    const key = keyOf(target);
    let state = MODEL_CACHE.get(key) || (stateShared.DEFAULT_STATE.key === key ? stateShared.DEFAULT_STATE : null);
    if (!state) { state = await loadModelState(target, rid); MODEL_CACHE.set(key, state); }
    if (!state.ready) {
      if (stateShared.DEFAULT_STATE.key !== key) log(rid, "model_switched", { from: stateShared.DEFAULT_STATE.title || stateShared.DEFAULT_STATE.key, to: target.title, port: target.port, openReports: list.length });
      state = await activate(state, rid, { makeDefault: false });
    } else state = await checkForChanges(state, rid);
    if (touch) stateShared.DEFAULT_STATE = state;                      // "the report used last" for health and the next guess
    return state;
  });
  modelLock = run.catch(() => {});
  return run;
}

// Sample questions built from this model (used by the visual when its own list is left at the default).
function suggestQuestions() {
  const pm = primaryMeasureName();
  if (!pm || !cat().measures.some(m => m.name === pm)) return [];
  const P = language.measureLabel(pm), p = P.toLowerCase();
  const dt = cat().dateTable;
  const dims = plannerColumns().filter(c => /text|string/i.test(c.dataType) && !(dt && c.table === dt.table))
    .map(c => ({ c, n: Number(prof().columns?.[`${c.table}[${c.name}]`]?.count) || 0 }))
    .filter(x => x.n >= 3 && x.n <= 5000 && (/(name|description)$/i.test(x.c.name) || x.c.name.toLowerCase() === x.c.table.toLowerCase()));
  const big = dims.slice().sort((a, b) => b.n - a.n)[0]?.c, small = dims.slice().sort((a, b) => a.n - b.n)[0]?.c;
  const many = c => plural(language.columnNoun(c), 2);
  // (a % main figure is asked as itself: "Northfield share of shelf", never "Total ... share" or "no ... share")
  const pctMain = require("../answers/formatting").isPercentMeasure(cat().measures.find(m => m.name === pm));
  const out = [pctMain || /^total\b/.test(p) ? P : `Total ${p}`];
  if (big) out.push(`Top 10 ${many(big)} by ${p}`);
  if (small && small !== big) out.push(`${P} by ${language.columnNoun(small)}`);
  if (dt && plannerColumns().some(c => c.table === dt.table && /month/i.test(c.name))) out.push(`Monthly ${p} trend`);
  if (big && !pctMain) out.push(`Which ${many(big)} have no ${p}?`);
  if (dt && !pctMain) out.push(`Latest date with ${p}`);
  if (small && dt) out.push(`Which ${many(small)} declined most this month vs last month?`);
  return out.slice(0, 8);
}

async function warmOllama(rid = "startup") {
  // a model whose instructions don't fit the AI's window is not warmed with them (they would be cut)
  if (!require("../planner/planning").systemPromptFit().ok) { log(rid, "ollama_warmup_skipped", { reason: "prompt does not fit the context window" }); return; }
  try {
    const t = Date.now();
    // Loads the model and caches the shared system-prompt prefix so the first real question is fast.
    await askOllama([{ role: "system", content: systemPrompt() }, { role: "user", content: "TASK: PLAN\nQuestion: hello" }],
      { timeoutMs: CONFIG.warmupTimeoutMs, numPredict: 1, rid, stage: rid === "keep-warm" ? "keep-warm" : "warmup" });
    if (rid === "keep-warm") return;   // quiet: runs every few minutes
    STARTUP.warmup = "ok"; STARTUP.warmupSeconds = (Date.now() - t) / 1000;
    log(rid, "ollama_warm", { seconds: STARTUP.warmupSeconds.toFixed(1), promptChars: systemPrompt().length });
  } catch (e) {
    STARTUP.warmup = `failed: ${e.message}`;
    log(rid, "ollama_warmup_failed", { error: e.message });
  }
}

// Service mode start: the AI model in memory, nothing else (a one-word prompt, one token back).
async function loadOllamaModel(rid = "startup") {
  try {
    const t = Date.now();
    await askOllama([{ role: "user", content: "hello" }], { timeoutMs: CONFIG.warmupTimeoutMs, numPredict: 1, rid, stage: "warmup" });
    STARTUP.warmup = "ok"; STARTUP.warmupSeconds = (Date.now() - t) / 1000;
    log(rid, "ollama_warm", { seconds: STARTUP.warmupSeconds.toFixed(1), loaded: "model only (each report's instructions are read when it is prepared)" });
  } catch (e) {
    STARTUP.warmup = `failed: ${e.message}`;
    log(rid, "ollama_warmup_failed", { error: e.message });
  }
}

async function startup() {
  // Service mode: no model is read until a signed-in viewer's report asks (service-models.js): nothing is read as
  // the server's own account, and there is no default model.
  // (2.2.19) only the AI model is loaded here: no question uses instructions without a report, so reading them
  // cost 30 s of the AI's time and a cache slot for nothing; each report's own are read when it is prepared
  if (CONFIG.service) { await loadOllamaModel(); return; }
  let live = false;
  if (CONFIG.autoModel) {
    try { await ensureModel({ rid: "startup" }); live = act().key !== "saved"; }
    catch (e) { log("startup", "model_discovery_failed", { error: e.detail || e.message }); }
  }
  if (!live) {
    // Saved metadata / single auto-discovered port (ASKMYMODEL_AUTO_MODEL=off or discovery failed).
    try {
      act().dataRange = await loadDataRange();
      log("startup", "data_range", { range: rng() ? `${rng().from}..${rng().to} (${rng().measure || "date table"})` : "none" });
    } catch (e) { log("startup", "data_range_failed", { error: e.detail || e.message }); }
    try {
      const t = Date.now();
      act().profile = await profileModel();
      fs.writeFileSync(PROFILE_FILE, JSON.stringify(prof(), null, 2));
      STARTUP.profile = "ok";
      log("startup", "value_profile_ready", { columns: Object.keys(prof().columns).length, textMeasures: prof().textMeasures.join(", "), seconds: ((Date.now() - t) / 1000).toFixed(1) });
    } catch (e) {
      STARTUP.profile = `failed: ${e.detail || e.message}`;
      log("startup", "value_profile_failed", { error: e.detail || e.message, usingCachedFile: fs.existsSync(PROFILE_FILE) });
    }
    // the report's own calendar (business months), as the live path does
    try { act().calendar = await loadCalendar(); log("startup", "calendar", { calendar: calendarNote(act().calendar) }); }
    catch (e) { act().calendar = null; log("startup", "calendar_failed", { error: e.detail || e.message }); }
    act().primaryMeasure = choosePrimaryMeasure(cat(), preferredMeasure(act().glossaryFile, CONFIG.primaryMeasure), prof().textMeasures || []);
    cat().derivedMeasures = deriveFlagMeasures();
    act().suggestions = suggestQuestions();
    require("../answers/suggestions").startPool(act(), act().suggestions);
  }
  await warmOllama("startup");
}

function forgetWarm(states) { for (const [k, v] of [...SERVICE_WARM]) if (states.has(v.state)) SERVICE_WARM.delete(k); }
module.exports = { forgetWarm, MODEL_CACHE, activate, callerDesktopPid, ensureModel, fieldsIdentify, keyOf, listInstances, profileBatches, refreshDataRange, retryDataRange, runPowerShell, serviceReportUsed, startup, suggestQuestions, warmOpenReports };
Object.defineProperty(module.exports, "STARTUP", { enumerable: true, get: () => STARTUP, set: v => { STARTUP = v; } });
Object.defineProperty(module.exports, "TEST_PICK", { enumerable: true, get: () => TEST_PICK, set: v => { TEST_PICK = v; } });
Object.defineProperty(module.exports, "instancesCache", { enumerable: true, get: () => instancesCache, set: v => { instancesCache = v; } });
