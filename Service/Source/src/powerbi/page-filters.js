"use strict";
// Report, page and visual filters, slicers and selections in other visuals.
//
// Ask My Model answers questions on its own: its queries use the filters the question names ("in Riyadh",
// "excluding WS"), the period picked in the visual or named in the question, and the viewer's own access
// (row-level security, enforced by Power BI as the viewer). They do NOT take the report page's slicers or
// filters, by design (22 Oct 2026), and never guess them. (The visuals API doesn't say which are set anyway:
// a visual's update() gets only its own fields' data, already filtered.)
//
// So an answer can differ from the page around it. That is said, as the answer's scope, when it matters: The visual's "This report" measure comes with its value, worked out by
// Power BI under every filter on the page. The bridge works out the same measure over the whole report, as
// the same viewer (so row-level security is the same on both sides) and compares: if they differ, filters or
// slicers are changing the figures, and the answer says plainly that it doesn't include them.
//
// This is only a note about scope; it never changes a query. The bridge's queries always run as the viewer
// (Power BI Desktop on the author's PC, or the Service bridge as each signed-in viewer, 1.24).
const { act, cat } = require("./state");
const { executeDax, queryScope } = require("./dax-runner");
const { log } = require("../logging/logger");

const TOTALS = new Map();          // viewer + report + model load + measure -> { at, value }
const TOTAL_MS = 10 * 60 * 1000;   // the data only changes with a refresh (which reloads the model) anyway

// { field, value } sent by the visual: the measure's query name ("Sales Measures.Sales Value") and its
// value on the page. Anything else is ignored.
function readContext(body) {
  const c = body && typeof body === "object" ? body.pageValue : null;
  if (!c || typeof c !== "object") return null;
  const field = typeof c.field === "string" ? c.field.slice(0, 300) : "";
  const value = typeof c.value === "number" && Number.isFinite(c.value) ? c.value : null;
  return field && value !== null ? { field, value } : null;
}

// The catalog measure the visual's field is ("Table.Measure", or the name alone when unique).
function measureOf(field) {
  // (2.2.24, security review) never a measure the report hides while hidden fields are not used: its whole-report
  // total was readable by naming it as the visual's field
  const hide = require("../config/config").CONFIG.hiddenFields === "hide";
  const ms = (cat()?.measures || []).filter(m => !(hide && m.hidden));
  const exact = ms.find(m => `${m.table}.${m.name}` === field);
  if (exact) return exact;
  const byName = ms.filter(m => field.endsWith(`.${m.name}`) || field === m.name);
  return byName.length === 1 ? byName[0] : null;
}

// Whether queries here run as the viewer (see above).
function runsAsViewer() {
  return true;
}

const daxName = s => `[${String(s).replace(/]/g, "]]")}]`;
const same = (a, b) => Math.abs(a - b) <= Math.max(1e-9, Math.abs(a) * 1e-6, Math.abs(b) * 1e-6);
const short = v => { const a = Math.abs(v); return a >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : String(Math.round(v * 100) / 100); };

// The note to show with the answer, or "" (no figure from the visual, unknown measure, not the viewer's own
// identity, the whole-report figure not ready in time, or the page shows the whole report).
async function pageFilterNote(body, { rid = "-", signal, waitMs = 4000 } = {}) {
  const ctx = readContext(body);
  if (!ctx) {
    // said in the log, so a missing note can be told apart from "no filters" (live 2026-10-21)
    log(rid, "page_filters_not_checked", { reason: body && body.pageValue ? "the page value sent was not a number" : "the visual sent no page value (a visual older than 1.12.0.0, or nothing in its This report field)" });
    return "";
  }
  if (!runsAsViewer()) { log(rid, "page_filters_not_checked", { reason: "shared service account" }); return ""; }
  const m = measureOf(ctx.field);
  if (!m) { log(rid, "page_filters_not_checked", { reason: "measure not in this model" }); return ""; }
  const key = `${queryScope()}${act().key}\u0001${cat().loadedAt}\u0001${m.table}\u0001${m.name}`;
  let hit = TOTALS.get(key);
  if (!hit || Date.now() - hit.at > TOTAL_MS) {
    const run = executeDax(`EVALUATE ROW("v", ${daxName(m.name)})`, { signal, timeoutMs: 15000, maxRows: 1 })
      .then(r => { const v = Number(r.rows?.[0]?.["[v]"]); const e = { at: Date.now(), value: Number.isFinite(v) ? v : null }; TOTALS.set(key, e); return e; });
    const timeout = new Promise(resolve => { const t = setTimeout(() => resolve(null), waitMs); t.unref?.(); });
    hit = await Promise.race([run, timeout]).catch(e => { log(rid, "page_filters_check_failed", { kind: e.kind || "-", detail: e.detail || e.message }); return null; });
    if (TOTALS.size > 200) TOTALS.delete(TOTALS.keys().next().value);
  }
  if (!hit || hit.value === null) return "";
  if (same(hit.value, ctx.value)) return "";
  log(rid, "page_filters_active", { measure: m.name });
  return `This answer covers the whole report as you can see it, not this page's filters or slicers (${m.name} on this page is ${short(ctx.value)}; for the whole report it is ${short(hit.value)}). `
    + "To narrow an answer, say how in the question (for example \"sales in the North area this month\" or \"sales excluding one channel\"), or pick a period above.";
}

// (a viewer signed out: what was read as them goes; null = everyone)
const forgetScope = scope => { for (const k of [...TOTALS.keys()]) if (scope === null || k.startsWith(scope)) TOTALS.delete(k); };

module.exports = { forgetScope, pageFilterNote, measureOf, _reset: () => TOTALS.clear() };
