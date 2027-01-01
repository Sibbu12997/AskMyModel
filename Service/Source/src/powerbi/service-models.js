"use strict";
// Service mode: which semantic model a question runs on (Ask My Model 1.24, 30 Oct 2026).
//
// ONE rule: the report named in the visual's own Report link (Format > Report link), and that report's own
// semantic model. Nothing else is ever used:
//   - no default model, no model found from a visual's fields, no "which one?" pick, no model remembered from
//     another visual, page, report or browser, no link handed over from another visual;
//   - no Report link, or one that isn't a Power BI report address: no query at all, a clear message instead.
// (Power BI tells a custom visual nothing about the report it sits in, so each visual carries its report's link.)
//
// For each viewer and link, in this order (reportContextFor):
//   1. the link is parsed strictly: https://app.powerbi.com/groups/<workspace id | me>/reports/<report id>/...;
//   2. the viewer is signed in (user-auth.js): tenant, account id;
//   3. Power BI is asked, AS THE VIEWER, for that report: it says which semantic model (and workspace) it uses.
//      A viewer who can't read the report's details (a Power BI app or a direct share gives no workspace role)
//      gets the model the administrator named for that report in ASKMYMODEL_SERVICE_REPORT_MODELS (no server
//      account involved), else that lookup from the server's own account when the report id is listed in
//      ASKMYMODEL_SERVICE_ALLOWED_REPORTS (the administrator's list); otherwise access is denied;
//   4. the viewer runs a query of their own on that model: Power BI says whether they may read it (Build and
//      read permission), under their own row-level security. Refused: access denied.
// The result, the report context { tenant, user, report, workspace, semantic model }, is kept per viewer and
// link for CONTEXT_TTL (so a revoked permission is seen within minutes), and every query of the question then
// runs on exactly that model (state.target), as that viewer (dax-runner.js). The client never names a model:
// a model or dataset id in a request is ignored.
//
// The model's structure (tables, columns, measures) is read as the viewer through the API (INFO.VIEW queries)
// when Power BI allows it, else from a saved copy in this bridge's own models folder (modelsFolder\<dataset id
// or model name>\metadata.json; never another bridge's folder), and only after the viewer's own query on that model succeeded.
const fs = require("fs");
const path = require("path");
const { CONFIG } = require("../config/config");
const { BridgeError, log } = require("../logging/logger");
const { CONTEXT, forReport } = require("./state");
const { INFO_QUERIES, STRUCTURE_STAMP_DAX, catalogFromInfo } = require("./model-catalog");
const { apiGet, runRest } = require("./powerbi-service");
const { executeDax } = require("./dax-runner");
const userAuth = require("../auth/user-auth");
const { activate, refreshDataRange, serviceReportUsed } = require("./reports");

const CONTEXT_TTL = 10 * 60 * 1000;       // a viewer's report context is checked with Power BI again after 10 minutes
const STRUCTURE_TTL = 60 * 60 * 1000;     // a model's structure is re-read after an hour
// ...and sooner when it changed: every 5 minutes a cheap fingerprint of it (how many measures, columns and
// relationships, and the length of their names) is read as the viewer; a different one re-reads it (1.25). A
// measure's changed DAX is not in the Service's fingerprint (it gives no DAX); a re-made definition file is seen
// by its own date (semantic-index.js).
const STAMP_EVERY = 5 * 60 * 1000;
// Everything a model's data decides (date range, business calendar, value counts, sample questions) is read
// as the viewer and kept per viewer and model; so is the structure (object-level security can hide tables).
const CONTEXTS = new Map();               // viewer|report -> { at, ctx } (the validated report context)
const MODELS = new Map();                 // viewer|datasetId -> model state (structure, data range, calendar...)
const LOADING = new Map();                // viewer|datasetId -> promise (one read per viewer and model at a time)
const STRUCTURES = new Map();             // viewer|datasetId -> { at, catalog } (tables, columns, measures: no data)
const FAILED = new Map();                 // viewer|link -> { at, failure } (the last failure, for /health)
// Each map holds at most this many entries (the oldest go first).
const MAX_ENTRIES = 500;
function remember(map, key, value) {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_ENTRIES) map.delete(map.keys().next().value);
}

// The signed-in viewer (tenant + account id): no viewer, nothing is resolved or read.
function viewerOf(session) {
  const u = userAuth.userOf(session);
  if (!u) throw new BridgeError("sign_in", "Please sign in with your Microsoft account to ask questions.", 401);
  return u;
}

// The structure of a model: through the API when Power BI allows it, else a saved copy in this bridge's models
// folder: first under the model's id (exact), then under its name (copies made by Power BI Desktop are named; a test and
// a live copy with the same name share it: their structure, never their data, as every query runs on the id).
function savedStructure(name, datasetId) {
  const folder = n => path.join(CONFIG.service.modelsFolder, String(n).replace(/[^\w\- ]+/g, "_").slice(0, 80), "metadata.json");
  for (const file of [folder(datasetId), folder(name)]) {
    try {
      const j = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
      if (Array.isArray(j.Columns) && Array.isArray(j.Measures)) return { live: j, file, mtime: fs.statSync(file).mtimeMs };
    } catch { /* not there */ }
  }
  return null;
}

// After Power BI answered the structure queries: keep a copy in this bridge's own models folder
// (models\<dataset id>\metadata.json), so a later moment when Power BI won't answer them is covered without any
// other bridge (3 Nov 2026). Written only when it changed; never fails the question.
function saveStructure(m, live, rid) {
  try {
    const dir = path.join(CONFIG.service.modelsFolder, String(m.datasetId).replace(/[^\w\- ]+/g, "_").slice(0, 80));
    const file = path.join(dir, "metadata.json");
    const body = { Tables: live.Tables || [], Columns: live.Columns, Measures: live.Measures, Relationships: live.Relationships || [] };
    let old = null;
    try { old = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { /* none yet */ }
    if (old && JSON.stringify({ Tables: old.Tables || [], Columns: old.Columns, Measures: old.Measures, Relationships: old.Relationships || [] }) === JSON.stringify(body)) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ExtractedAt: new Date().toISOString(), Server: `Power BI Service: ${m.name}`, ...body }));
    fs.renameSync(`${file}.tmp`, file);
    log(rid, "model_structure_saved", { model: m.name });
  } catch (e) { log(rid, "model_structure_not_saved", { model: m.name, error: e.message }); }
}

// "" when the viewer can query every column and measure of a saved structure on the report's model (a query that
// computes nothing: IF(FALSE(), ...) fails to compile when any name is missing or hidden from this viewer), else
// why not. In batches of 60 names; a model of a few hundred names takes a few queries, once an hour per viewer.
const daxName = s => `'${String(s).replace(/'/g, "''")}'`;
const colName = s => `[${String(s).replace(/]/g, "]]")}]`;
async function savedCopyMismatch(catalog) {
  const refs = [...(catalog.columns || []).map(c => `COUNTROWS(VALUES(${daxName(c.table)}${colName(c.name)}))`),
    ...(catalog.measures || []).map(x => `${daxName(x.table)}${colName(x.name)}`)];
  if (!refs.length) return "the saved copy lists nothing";
  for (let i = 0; i < refs.length; i += 60) {
    const dax = `EVALUATE ROW(${refs.slice(i, i + 60).map((r, j) => `"f${j}", IF(FALSE(), ${r})`).join(", ")})`;
    try { await executeDax(dax, { timeoutMs: CONFIG.pbiApiTimeoutMs, maxRows: 1 }); }
    catch (e) {
      if (e.kind === "sign_in") throw e;
      return `names ${i + 1}-${Math.min(i + 60, refs.length)} of ${refs.length} are not all in this model for this viewer (${e.kind || "error"})`;
    }
  }
  return "";
}

async function readStructure(m, rid) {
  try {
    const live = {};
    // (2.2.52, live 22 Dec 2026: 4.2 s one after the other) the four lists are independent reads: asked together
    const keys = Object.keys(INFO_QUERIES);
    const read = await Promise.all(keys.map(k => executeDax(INFO_QUERIES[k], { timeoutMs: CONFIG.metadataTimeoutMs, maxRows: 50000, metadata: true })));
    keys.forEach((k, i) => { live[k] = read[i].rows; });
    if (!live.Columns.length || !live.Measures.length) throw new Error("empty answer");
    log(rid, "model_structure", { model: m.name, from: "Power BI API" });
    saveStructure(m, live, rid);
    return catalogFromInfo(live, `semantic model "${m.name}" (${m.workspace})`);
  } catch (e) {
    // Power BI refused this viewer (no Build permission, not their model): no structure from the saved copy
    // either, so a viewer who may not query a model never learns its tables, measures or sample questions.
    if (e.kind === "sign_in" || e.kind === "no_access") throw e;
    const saved = savedStructure(m.name, m.datasetId);
    log(rid, "model_structure", { model: m.name, from: saved ? saved.file : "none", apiError: String(e.detail || e.message).slice(0, 200) });
    if (saved) {
      const catalog = catalogFromInfo(saved.live, `semantic model "${m.name}" (${m.workspace}), saved structure`);
      // A saved copy (found by dataset id, else by the model's NAME: another model can have the same name) may
      // list more than this viewer may see (it was read as another viewer, or copied in by hand).
      // So it is used only when this viewer can query EVERY column and measure it lists, on THIS model.
      const missing = await savedCopyMismatch(catalog);
      if (missing) {
        log(rid, "model_structure_refused", { model: m.name, file: saved.file, why: missing });
        throw new BridgeError("structure_unavailable", `Power BI doesn't return the list of tables and measures of this report's semantic model ("${m.name}"), and the copy saved on the Ask My Model PC doesn't match it for your account. Ask your Ask My Model administrator.`, 503, missing);
      }
      return Object.assign(catalog, { savedFile: saved.file, savedMtime: saved.mtime });
    }
    throw new BridgeError("structure_unavailable", `This report's semantic model was found ("${m.name}" in ${m.workspace}), but Power BI doesn't return its tables and measures at the moment. Please try again in a few minutes, or ask your Ask My Model administrator.`, 503, String(e.detail || e.message).slice(0, 300));
  }
}

// The model's structure for one viewer: read as them (their INFO queries, or the saved copy after a query of
// their own succeeded), kept an hour, and read again when the saved copy changed (the model was edited).
const savedChanged = c => { if (!c?.savedFile) return false; try { return fs.statSync(c.savedFile).mtimeMs !== c.savedMtime; } catch { return true; } };
async function structureFor(m, rid, whoKey) {
  const key = `${whoKey}|${m.datasetId}`;
  const hit = STRUCTURES.get(key);
  if (hit && Date.now() - hit.at < STRUCTURE_TTL && !savedChanged(hit.catalog)) {
    await executeDax('EVALUATE ROW("AskMyModelAccess", 1)', { timeoutMs: CONFIG.pbiApiTimeoutMs, maxRows: 1 });
    return { ...hit.catalog };   // (each question's copy gets its own derived measures)
  }
  const catalog = await readStructure(m, rid);
  remember(STRUCTURES, key, { at: Date.now(), catalog });
  return { ...catalog };
}

// The model's structure fingerprint as this viewer (null when Power BI won't give it: then only the hour applies).
async function structureStamp() {
  try { return JSON.stringify((await executeDax(STRUCTURE_STAMP_DAX, { timeoutMs: CONFIG.metadataTimeoutMs, maxRows: 1, metadata: true })).rows?.[0] ?? null); }
  catch (e) { if (e.kind === "sign_in" || e.kind === "no_access") throw e; return null; }
}
// false when the fingerprint read now differs from the one read with the structure (checked every STAMP_EVERY)
async function structureUnchanged(state, rid, read = structureStamp) {
  if (!state.structureStamp || Date.now() - (state.stampAt || 0) < STAMP_EVERY) return true;
  state.stampAt = Date.now();
  const now = await forReport(state, () => read());
  if (!now || now === state.structureStamp) return true;
  log(rid, "model_structure_changed", { model: state.title });
  return false;
}
// (17 Dec 2026) the report's definition files as they are now (path and date of each): a new one (the Server Panel's
// "Update report knowledge", or a server update) makes the report be prepared again on its next question, no restart
function definitionStamp(m) {
  try {
    const md = require("./model-definition");
    const folder = CONFIG.service?.modelsFolder || require("../config/config").MODELS_DIR;
    const files = [...new Set([...md.candidateFiles(folder, m.datasetId, m.name), ...md.partialCandidates(folder, m.datasetId, m.name)])];
    return files.map(f => { try { return `${f}:${fs.statSync(f).mtimeMs}`; } catch { return `${f}:-`; } }).join("|");
  } catch { return ""; }
}
async function stateFor(m, rid, whoKey) {
  const key = `${whoKey}|${m.datasetId}`;
  const have = MODELS.get(key);
  const defNow = definitionStamp(m);
  if (have && have.definitionStamp !== defNow) { log(rid, "model_knowledge_changed", { model: m.name }); MODELS.delete(key); }
  else if (have && Date.now() - have.loadedAt < STRUCTURE_TTL && !savedChanged(have.catalog)) {
    // (2.2.52, live 22 Dec 2026: 1.7-2.1 s before a question asked after a pause) the two checks are independent reads as
    // this viewer: asked together, both still answered before the question goes on
    const [same] = await Promise.all([structureUnchanged(have, rid), refreshDataRange(have, rid)]);
    if (same) return have;
    MODELS.delete(key); STRUCTURES.delete(key);
  }
  if (LOADING.has(key)) return LOADING.get(key);
  const state = { key: `svc|${m.datasetId}`, port: null, title: m.name, workspace: m.workspace, target: { groupId: m.groupId, datasetId: m.datasetId },
    catalog: null, profile: null, dataRange: null, stamp: null, checkedAt: Date.now(), glossaryFile: null, primaryMeasure: null, suggestions: [] };
  const run = forReport(state, async () => {
    // (2.2.52) the fingerprint is read with the structure, not after it: an edit made between the two reads is seen at the
    // next check (read after it, the edit was taken for the structure read)
    const stampAt = Date.now(), stamp = structureStamp();
    stamp.catch(() => {});
    state.catalog = await structureFor(m, rid, whoKey);
    // (a structure read from Power BI gets its fingerprint; a saved copy is followed by its file date)
    if (!state.catalog.savedFile) { state.structureStamp = await stamp; state.stampAt = stampAt; }
    state.definitionStamp = defNow;
    await activate(state, rid, { makeDefault: false });
    state.loadedAt = Date.now();
    remember(MODELS, key, state);
    return state;
  }).finally(() => LOADING.delete(key));
  LOADING.set(key, run);
  return run;
}

// ---------------------------------------------------------------- the Report link (Format > Report link)
const LINK_HOSTS = new Set(["app.powerbi.com", "app.fabric.microsoft.com"]);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_BAD = "The Report link isn't a Power BI report address. Open the report in app.powerbi.com from its workspace and copy the address from the browser (it looks like https://app.powerbi.com/groups/…/reports/…), then paste it into Format > Report link.";
const LINK_APP = "The Report link is the address of a report inside a Power BI app. Open the report from its workspace (not from the app) and copy that address from the browser (it looks like https://app.powerbi.com/groups/…/reports/…).";
const LINK_MISSING = "This visual has no Report link yet. In Format > Report link, paste this report's address from app.powerbi.com (https://app.powerbi.com/groups/…/reports/…). Each Ask My Model visual needs it.";
const DENIED_REPORT = "Your account can't open the report in this visual's Report link. Ask the report owner for access, or check the link.";
const DENIED_MODEL = "Your account can't read this report's semantic model. Ask the report owner for Build permission on it.";

// The report a browser address points to: { groupId, id }. groupId null = the viewer's own My workspace.
// Strict: only report addresses (ids are only ever GUIDs, so nothing else reaches a Power BI URL).
function parseReportLink(link) {
  const bad = (message = LINK_BAD) => new BridgeError("report_link_invalid", message, 400);
  const text = String(link ?? "").trim();
  if (!text) throw new BridgeError("report_link_missing", LINK_MISSING, 400);
  if (text.length > 500) throw bad();
  let u; try { u = new URL(text); } catch { throw bad(); }
  if (u.protocol !== "https:" || !LINK_HOSTS.has(u.hostname) || u.username || u.password || u.port) throw bad();
  const parts = u.pathname.split("/").filter(Boolean).map(p => p.toLowerCase());
  // A report opened inside an app has the app's id, not the report's workspace: the workspace link is needed.
  if (parts[0] === "apps" || (parts[0] === "groups" && parts[2] === "apps")) throw bad(LINK_APP);
  const [groups, ws, page, id] = parts;
  if (groups !== "groups" || !(ws === "me" || GUID.test(ws || "")) || page !== "reports" || !GUID.test(id || "")) throw bad();
  return { groupId: ws === "me" ? null : ws, id };
}
const inGroup = g => (g ? `/groups/${encodeURIComponent(g)}` : "");
const bestEffort = p => p.catch(e => { if (e.kind === "sign_in") throw e; return null; });

// Steps 3 and 4 above: the validated report context for this viewer and link (see the top of this file).
async function resolveContext(link, viewer, session, rid) {
  const userToken = await userAuth.tokenFor(session);
  const path = `${inGroup(link.groupId)}/reports/${encodeURIComponent(link.id)}`;
  const refused = { kind: "report_access_denied", status: 403, message: DENIED_REPORT };
  let r, how = "viewer";
  try { r = await apiGet(path, { userToken, refused }); }
  catch (e) {
    if (e.kind !== "report_access_denied") throw e;
    // (the administrator's lists only: nothing is looked up or assumed for any other report)
    const pinned = (CONFIG.service.reportModels || {})[link.id];
    if (pinned) { r = { datasetId: pinned.datasetId, name: pinned.name, datasetWorkspaceId: null }; how = "pinned model"; }
    else if (!CONFIG.service.allowedReports.includes(link.id)) { log(rid, "report_access_denied", { user: viewer.upn, report: link.id, why: String(e.detail || "").slice(0, 200) }); throw e; }
    else {
      try { r = await apiGet(path, { refused, asServer: true }); how = "allowlisted lookup"; }
      catch (e2) { log(rid, "report_lookup_failed", { report: link.id, why: String(e2.detail || e2.message).slice(0, 200) }); throw e; }
    }
  }
  if (!r || !r.datasetId || !GUID.test(String(r.datasetId))) throw new BridgeError("model_not_found", "The report in this visual's Report link has no supported semantic model. Use the address of a Power BI report (not a paginated report).", 404);
  const datasetId = String(r.datasetId).toLowerCase();
  const datasetGroup = r.datasetWorkspaceId && GUID.test(String(r.datasetWorkspaceId)) ? String(r.datasetWorkspaceId).toLowerCase() : link.groupId;
  const target = { groupId: datasetGroup, datasetId };
  // (names only, as the viewer; a failure doesn't fail the question; 2.2.52: read while the access check below runs)
  const named = bestEffort(apiGet(`${inGroup(datasetGroup)}/datasets/${encodeURIComponent(datasetId)}`, { userToken }));
  named.catch(() => {});
  // Step 4: the viewer's own query on that model (their permissions; their row-level security).
  try { await runRest('EVALUATE ROW("AskMyModelAccess", 1)', { userToken, session, target, timeoutMs: CONFIG.pbiApiTimeoutMs, maxRows: 1, quiet: true }); }
  catch (e) {
    if (e.kind === "no_access") { log(rid, "model_access_denied", { user: viewer.upn, report: link.id, dataset: datasetId }); throw new BridgeError("report_access_denied", DENIED_MODEL, 403, e.detail); }
    throw e;
  }
  const ds = await named;
  const ctx = { tenant: viewer.tenant, user: viewer.key, reportId: link.id, reportGroupId: link.groupId, groupId: datasetGroup, datasetId,
    reportName: String(r.name || ""), name: String(ds?.name || r.name || datasetId), workspace: datasetGroup ? "workspace" : "My workspace", how };
  log(rid, "report_context", { user: viewer.upn, report: link.id, dataset: datasetId, how });
  return ctx;
}

// The validated report context of this viewer's Report link (kept CONTEXT_TTL, per viewer and report).
async function reportContextFor({ reportLink, session, rid = "-" }) {
  const link = parseReportLink(reportLink);
  const viewer = viewerOf(session);
  const key = `${viewer.key}|${link.groupId || "me"}/${link.id}`;
  const hit = CONTEXTS.get(key);
  if (hit && Date.now() - hit.at < CONTEXT_TTL) return hit.ctx;
  const ctx = await resolveContext(link, viewer, session, rid);
  remember(CONTEXTS, key, { at: Date.now(), ctx });
  return ctx;
}

// The asking report's model state: its validated context, then that model's structure and data facts (as the
// viewer). info (optional) is told how the report was resolved.
async function serviceModelFor({ reportLink = "", session = CONTEXT.getStore()?.session, rid = "-", info = {} }) {
  const viewer = userAuth.userOf(session);
  const fkey = viewer ? `${viewer.key}|${String(reportLink).trim()}` : null;
  try {
    const ctx = await reportContextFor({ reportLink, session, rid });
    info.how = ctx.how === "viewer" ? "report link" : `report link (${ctx.how})`;
    info.context = ctx;
    const state = await stateFor(ctx, rid, ctx.user);
    if (rid !== "prepare") serviceReportUsed(state, "question");   // (2.2.19) most recently used reports stay warm
    if (fkey) FAILED.delete(fkey);
    return state;
  } catch (e) {
    // (kept 2 minutes for /health's report status: only the bridge's own messages, never a raw fault's text)
    if (fkey) remember(FAILED, fkey, { at: Date.now(), failure: e instanceof BridgeError ? { kind: e.kind, message: e.message } : { kind: "failed", message: "This report could not be prepared. Please try again in a minute." } });
    throw e;
  }
}

// For /health: this viewer's model for this link, when a question or preparation already resolved it.
function knownModelFor({ reportLink = "", session }) {
  const viewer = userAuth.userOf(session);
  if (!viewer) return null;
  let link; try { link = parseReportLink(reportLink); } catch { return null; }
  const hit = CONTEXTS.get(`${viewer.key}|${link.groupId || "me"}/${link.id}`);
  if (!hit || Date.now() - hit.at >= CONTEXT_TTL) return null;
  return MODELS.get(`${viewer.key}|${hit.ctx.datasetId}`) || null;
}

// For check-service.js (the administrator's own check, as the server's account): which model a link's report uses.
async function modelForLink(reportLink) {
  const link = parseReportLink(reportLink);
  const r = await apiGet(`${inGroup(link.groupId)}/reports/${encodeURIComponent(link.id)}`, { asServer: true, refused: { kind: "report_access_denied", status: 403, message: DENIED_REPORT } });
  return { groupId: r.datasetWorkspaceId || link.groupId, datasetId: r.datasetId, name: String(r.name || r.datasetId), workspace: "workspace" };
}

// The visual checks /health every 30 s. When this report's model isn't ready yet, health starts getting it
// ready in the background (as that viewer, for that viewer's own link). One attempt per viewer and link at a
// time; after a failure, wait 2 minutes (the error itself is shown when the viewer asks).
// (3 Dec 2026) The same warm-up starts when a viewer's sign-in completes, for the Report link their visual sent with
// that sign-in (/api/auth/start; never links seen from the same address before it: security review) (warmAfterSignIn), so a first question asked right after signing in doesn't wait 14-25 s for the model's structure,
// the definition fill, the value profile and the calendar. Everything is read AS THAT VIEWER into that viewer's own
// caches (reportContextFor, stateFor), exactly as their first question would; nothing new is shared. A report already
// warm for this viewer is skipped; never blocks or fails the sign-in or the request. Logged: warmup report=... ms=...
const PREPARING = new Map();   // key -> { at, running, who }
const MAX_PREPARING = 4;
function prepareInBackground({ reportLink = "", session, reason = "status" }) {
  const viewer = userAuth.userOf(session);
  if (!viewer) return false;
  try { parseReportLink(reportLink); } catch { return false; }
  const link = String(reportLink).trim();
  const key = `${viewer.key}|${link}`;
  if (knownModelFor({ reportLink: link, session })?.ready) return false;   // warm already
  const p = PREPARING.get(key);
  if (p && (p.running || Date.now() - p.at < 2 * 60 * 1000)) return p.running;
  const running = [...PREPARING.values()].filter(x => x.running);
  if (running.length >= MAX_PREPARING || running.some(x => x.who === viewer.key)) return false;
  const entry = { at: Date.now(), running: true, who: viewer.key };
  remember(PREPARING, key, entry);
  const t = Date.now();
  const run = CONTEXT.run({ state: null, session, question: true }, async () => {
    const state = await serviceModelFor({ reportLink: link, session, rid: "prepare" });
    // (the report's semantic index for this viewer's read of the model: per catalog, as the first question builds it)
    try { forReport(state, () => require("../planner/planning").semanticIndex()); } catch { /* the question builds it */ }
    return state;
  });
  entry.done = run.then(state => { PREPARING.delete(key); log("prepare", "warmup", { report: state.title, ms: Date.now() - t, reason }); },
    e => { remember(PREPARING, key, { at: Date.now(), running: false, who: viewer.key }); log("prepare", "model_not_ready", { user: viewer.upn, kind: e.kind || "-", error: String(e.message).slice(0, 200) }); });
  return true;
}
// After a viewer's sign-in completes: warm the report(s) their visual named (at most 3 Report links, one after the
// other: one warm-up per viewer at a time). Returns at once; the work runs in the background.
function warmAfterSignIn(session, links = []) {
  const viewer = userAuth.userOf(session);
  if (!viewer) return false;
  const list = [...new Set((Array.isArray(links) ? links : []).map(l => String(l || "").trim()).filter(l => { try { parseReportLink(l); return true; } catch { return false; } }))].slice(0, 3);
  if (!list.length) return false;
  (async () => {
    for (const link of list) {
      // (this viewer's warm-up already running, from their visual's status check: wait for it first)
      for (const p of [...PREPARING.values()].filter(x => x.running && x.who === viewer.key && x.done)) await p.done;
      if (!userAuth.userOf(session)) return;   // signed out meanwhile
      if (prepareInBackground({ reportLink: link, session, reason: "sign_in" })) await PREPARING.get(`${viewer.key}|${link}`)?.done;
    }
  })().catch(() => {});
  return true;
}

// For /health: where this visual's report stands, for this viewer. state: "missing" (no Report link),
// "invalid" (not a report address), "sign_in" (no signed-in viewer), "preparing", "ready" (the semantic model
// is resolved and read), "denied" (no access to the report or its model), "failed" (anything else; message
// says what). view = the model state when ready. Nothing here sends a query without a link and a viewer.
function reportStatus({ reportLink = "", session }) {
  try { parseReportLink(reportLink); }
  catch (e) { return { state: e.kind === "report_link_missing" ? "missing" : "invalid", message: e.message, view: null }; }
  const viewer = userAuth.userOf(session);
  if (!viewer) return { state: "sign_in", message: "Please sign in with your Microsoft account.", view: null };
  const view = knownModelFor({ reportLink, session });
  if (view) return { state: "ready", message: "", view, context: CONTEXTS.get(`${viewer.key}|${(() => { const l = parseReportLink(reportLink); return `${l.groupId || "me"}/${l.id}`; })()}`)?.ctx || null };
  const f = FAILED.get(`${viewer.key}|${String(reportLink).trim()}`);
  if (f && Date.now() - f.at < 2 * 60 * 1000) {
    const denied = ["report_access_denied", "no_access", "model_not_found"].includes(f.failure.kind);
    return { state: denied ? "denied" : f.failure.kind === "sign_in" ? "sign_in" : "failed", message: f.failure.message, view: null };
  }
  prepareInBackground({ reportLink, session });
  return { state: "preparing", message: "", view: null };
}

// A viewer signed out (key: tenant#account#id), or every sign-in ended (null): what was read as them goes.
function forgetViewer(key) {
  // (2.2.68, audit) and the report's instructions kept warm for them, which hold the report as they saw it
  require("./reports").forgetWarm(new Set([...MODELS].filter(([k]) => key === null || k.startsWith(`${key}|`)).map(([, state]) => state)));
  for (const map of [CONTEXTS, MODELS, STRUCTURES, FAILED, PREPARING, LOADING]) {
    for (const k of [...map.keys()]) if (key === null || k.startsWith(`${key}|`)) map.delete(k);
  }
}

module.exports = { forgetViewer, serviceModelFor, reportStatus, warmAfterSignIn, modelForLink, parseReportLink, _caches: { CONTEXTS, MODELS, STRUCTURES, PREPARING, FAILED }, _saveStructure: saveStructure, _savedStructure: savedStructure, _structureUnchanged: structureUnchanged };
