"use strict";
// What the report's own pages show: for each chart, card and table, the figure (measure) it is bound to, the
// name the page gives that figure ("Cancelled Order Amount" for CancelledOrderNetSalesValue_PrD), the visual's
// title ("Truck Stock by Sub Area") and the lists it breaks the figure down by. Read from the report's PBIR
// folder (<Report>.Report\definition\pages\*\visuals\*\visual.json) by scripts\index-report.js, which writes
// data\dashboards\<report>.json. The bridge then uses the page's words for the page's figures
// (dashboard-words.js), so a question asked in the dashboard's own words gets the dashboard's own figure.
//
// Reads only; the PBIP is never changed. Keeps metadata only: page names, visual titles, field names and the
// labels written on the page. Never data, filters' values, bookmarks' states, connection details or images.
const fs = require("fs");
const path = require("path");

const literal = v => {
  const s = v?.expr?.Literal?.Value;
  return typeof s === "string" ? s.replace(/^'(.*)'$/s, "$1").replace(/''/g, "'") : null;
};
// A field in a visual's query: { kind: "measure" | "column" | "aggregate", table, name, fn? }
function fieldOf(f) {
  if (!f || typeof f !== "object") return null;
  if (f.Measure) return { kind: "measure", table: f.Measure.Expression?.SourceRef?.Entity, name: f.Measure.Property };
  if (f.Column) return { kind: "column", table: f.Column.Expression?.SourceRef?.Entity, name: f.Column.Property };
  if (f.Aggregation) {
    const c = f.Aggregation.Expression?.Column;
    const FN = ["SUM", "AVERAGE", "DISTINCTCOUNT", "MIN", "MAX", "COUNT", "MEDIAN"];
    return c ? { kind: "aggregate", table: c.Expression?.SourceRef?.Entity, name: c.Property, fn: FN[f.Aggregation.Function] || "SUM" } : null;
  }
  if (f.HierarchyLevel) {
    const h = f.HierarchyLevel.Expression?.Hierarchy;
    const t = h?.Expression?.PropertyVariationSource?.Expression?.SourceRef?.Entity || h?.Expression?.SourceRef?.Entity;
    return t ? { kind: "level", table: t, name: f.HierarchyLevel.Level } : null;
  }
  return null;
}

// One visual.json -> { page, visualType, title, hidden, figures: [{ measure, label }], lists: [{ column, label }] }
function readVisual(v, page) {
  const vis = v?.visual || {};
  const qs = vis.query?.queryState || {};
  const titleProp = (vis.visualContainerObjects?.title || []).map(t => t?.properties?.text).find(Boolean);
  const title = titleProp ? literal(titleProp) : null;   // a title worked out by a measure is not a fixed name
  const figures = [], lists = [];
  // (a new card's own label for each value: objects.label[].properties.text, selected by the field's queryRef;
  // "Unplanned Invoiced" for Unplanned Invoiced LatestDay, live 25 Nov 2026)
  const cardLabel = new Map();
  for (const o of vis.objects?.label || []) {
    const t = o?.properties?.text ? literal(o.properties.text) : null;
    const ref = o?.selector?.metadata;
    if (t && t.trim() && typeof ref === "string") cardLabel.set(ref, t.trim());
  }
  for (const role of Object.values(qs)) {
    for (const p of role?.projections || []) {
      const f = fieldOf(p.field);
      if (!f || !f.table || !f.name) continue;
      const label = typeof p.displayName === "string" && p.displayName.trim() ? p.displayName.trim() : (cardLabel.get(p.queryRef) || null);
      if (f.kind === "measure") figures.push({ measure: `${f.table}[${f.name}]`, label });
      else if (f.kind === "aggregate") figures.push({ measure: `${f.fn}('${f.table}'[${f.name}])`, label, aggregate: true });
      else if (f.kind === "column") lists.push({ column: `${f.table}[${f.name}]`, label });
    }
  }
  return { page, visualType: vis.visualType || "", title: title && title.trim() ? title.trim() : null, hidden: Boolean(v?.isHidden), figures, lists };
}

// "<...>.Report" or its "definition" folder -> { report, pages: [names], visuals: [...] } (visuals with a figure only)
function readReportFolder(folder) {
  let def = folder;
  if (fs.existsSync(path.join(folder, "definition", "pages"))) def = path.join(folder, "definition");
  const pagesDir = path.join(def, "pages");
  if (!fs.existsSync(pagesDir)) throw new Error(`no PBIR pages folder in ${folder} (expected <Report>.Report\\definition\\pages; save the report in the PBIR format)`);
  const read = f => JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));
  const pages = [], visuals = [];
  for (const id of fs.readdirSync(pagesDir)) {
    const pf = path.join(pagesDir, id, "page.json");
    if (!fs.existsSync(pf)) continue;
    let page; try { page = read(pf); } catch { continue; }
    const name = String(page.displayName || id);
    if (String(page.visibility || "").toLowerCase() === "hiddeninviewmode") continue;   // a tooltip or drill page
    pages.push(name);
    const vd = path.join(pagesDir, id, "visuals");
    if (!fs.existsSync(vd)) continue;
    for (const vid of fs.readdirSync(vd)) {
      const vf = path.join(vd, vid, "visual.json");
      if (!fs.existsSync(vf)) continue;
      let v; try { v = read(vf); } catch { continue; }
      const r = readVisual(v, name);
      if (r.figures.length) visuals.push(r);
    }
  }
  return { report: path.basename(folder).replace(/\.Report$/i, ""), pages, visuals };
}

module.exports = { readReportFolder };
