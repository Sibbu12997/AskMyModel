"use strict";
// Fields the report's author hid stay hidden from viewers (decision 22 Oct 2026): a hidden measure or column
// is never shown in an answer (a figure, a list, a ranking) and can't be asked for, by name or by a
// suggestion sent back from the visual. The report's own machinery may still use them where nothing of them
// is shown: the calendar's helper columns for periods, yes/no flag columns as conditions ("active
// customers"), and a hidden target measure as the target of "actual vs target".
// Returns "" when the plan is fine, else what it uses that is hidden (for the log and the AI's repair note).
const { resolveColumn, resolveMeasure } = require("../planner/generic-query-planner");
const { cat, prof } = require("../powerbi/state");

// (24 Nov 2026, ASKMYMODEL_HIDDEN_FIELDS=use, the default: hiding a field only tidies the field list — the report's
// pages still show it and every query runs as the viewer, under row-level security — so a hidden figure the
// question is about may be used. Never a design helper (colours, icons, titles...), and never a column hidden on
// its own in a visible table (keys, sort-by columns, technical duplicates). "hide" keeps the old rule.)
const usable = () => require("../config/config").CONFIG.hiddenFields !== "hide";
const helperName = n => require("../powerbi/model-catalog").DESIGN_HELPER.test(String(n || "")) || !/[\p{L}\p{N}]/u.test(String(n || ""));
function hiddenUse(plan, catalog = cat()) {
  if (!plan || typeof plan !== "object") return "";
  const dt = catalog.dateTable;
  const flags = new Set((prof().flags || []).map(f => `${f.table}[${f.name}]`.toLowerCase()));
  const col = ref => { try { return ref ? resolveColumn(ref, catalog) : null; } catch { return null; } };
  const onCalendar = c => Boolean(dt && c.table === dt.table);
  const isFlag = c => flags.has(`${c.table}[${c.name}]`.toLowerCase());
  // (a column of a table hidden as a whole is usable; one hidden on its own is not)
  const hiddenCol = c => Boolean(c.hidden) && !(usable() && c.ownHidden === false);
  const hiddenMeasure = ref => {
    let m;
    try { m = resolveMeasure(ref, catalog); } catch { return false; }   // (an unknown name is the DAX builder's to refuse)
    if (m.kind === "measure") { const x = catalog.measures.find(x => x.name === m.name); return Boolean(x?.hidden) && !(usable() && !helperName(x.name) && !(prof().textMeasures || []).includes(x.name)); }
    // (2.2.24) a count of a table's rows: a table the report hides is not counted either (was: only columns checked)
    if (m.kind === "aggregate" && m.rowsOf && /^COUNTROWS\(/i.test(String(m.expression || ""))) { const t = (catalog.tables || []).find(x => x.name === m.rowsOf); return Boolean(t?.hidden) && !usable(); }
    if (m.kind === "aggregate") { // (2.2.68, audit: SUM(Customer[Limit (SAR)]) was cut at its first ")", not found, and let through) up to the last one
      const c = col(String(nameOf(ref)).match(/^[^(\[]*\((.*)\)\s*$/)?.[1] || nameOf(ref)); return Boolean(c && hiddenCol(c)); }
    return false;   // counts the bridge makes itself (flags, day ranges)
  };
  // (2.2.24, security review) a measure given as an object ({ table, name }, a follow-up plan sent back by the
  // visual) is checked by its name like any other: it was read as "[object Object]" and never found hidden
  const nameOf = m => (m && typeof m === "object" ? String(m.measure || m.name || "") : String(m ?? ""));
  const measures = (plan.measures || []).map(nameOf);
  // (actual vs target: the second measure is only the target the actual is measured against)
  // (2.2.68, audit) a target, never any other hidden figure sent in its place
  const isTarget = n => { if (/target|budget|plan|goal|quota|forecast/i.test(n)) return true; try { return require("../powerbi/state").language.terms().some(t => /target|budget|goal|quota|forecast/i.test(String(t.term)) && String(t.means || "").includes(n)); } catch { return false; } };
  const shown = plan.calc?.type === "variance" ? measures.filter((n, i) => !i || !isTarget(n)) : measures;
  for (const m of shown) if (hiddenMeasure(m)) return `the measure ${m}`;
  for (const h of plan.having || []) for (const n of [h?.measure, h?.than]) if (n && hiddenMeasure(n)) return `the measure ${nameOf(n)}`;
  for (const g of plan.groupBy || []) { const c = col(g); if (c && hiddenCol(c)) return `the column ${c.table}[${c.name}]`; }
  for (const f of plan.filters || []) {
    const c = f && col(f.column || f.field);
    if (c && hiddenCol(c) && !onCalendar(c) && !isFlag(c)) return `the column ${c.table}[${c.name}]`;
    // (2.2.53, security review) a figure written as a filter's column becomes a condition and is shown with the answer
    const name = f && !c ? nameOf(f.column || f.field || f.measure) : "";
    if (name && hiddenMeasure(name)) return `the measure ${name}`;
  }
  // (2.2.53: "field" is read as "column" by the query builder, here too)
  for (const ref of [plan.compare?.column, plan.compare?.field, plan.within?.column, plan.within?.field]) { const c = col(ref); if (c && hiddenCol(c) && !onCalendar(c)) return `the column ${c.table}[${c.name}]`; }
  if (plan.within?.by && hiddenMeasure(plan.within.by)) return `the measure ${plan.within.by}`;
  if (plan.sort?.by) {
    const c = col(plan.sort.by);
    if (c ? hiddenCol(c) && !onCalendar(c) : hiddenMeasure(plan.sort.by)) return c ? `the column ${c.table}[${c.name}]` : `the measure ${plan.sort.by}`;
  }
  return "";
}

// A figure the question names that only exists hidden in the report ("collection by area" when the model's
// Collection measure is hidden, the report 22 Oct 2026). Said plainly, with the visible figures that share its
// words, instead of an answer about another figure or "I couldn't work out how to answer that".
// Only when no visible figure (measure, number column, glossary word, the main figure) is named instead.
// Returns { name, related: [measure names] } or null.
const GENERIC = new Set(("amount total value count number sum sale sales qty quantity volume customer item product user date time " +
  "rate price cost average avg min max all base unit mode label title name type status level target actual").split(" "));
function hiddenFigureNamed(question, catalog = cat()) {
  if (usable()) return null;   // (hidden figures are answered now; nothing to refuse)
  const norm = s => ` ${String(s || "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim()} `;
  const q = norm(question);
  const { questionHints } = require("../planner/shapes");
  if (questionHints(question).measure) return null;
  // ("monthly trend of stales %": a visible percentage figure named by its root, Stales % of Sales, is what
  // is asked, not the hidden amount Stales whose name is in it; a % with several such figures is asked which)
  if (/%|\b(percent|percentage|pct|rate|ratio)\b/i.test(question) && require("../planner/shapes").percentAsked(question)) return null;
  const text = new Set(prof().textMeasures || []);
  // (a hidden measure named only with everyday words, "Amount" or "Total Customer", is not taken as named:
  // "top customers by amount" is about the report's main figure, not that hidden measure)
  const everyday = n => norm(n).trim().split(" ").every(w => GENERIC.has(w) || GENERIC.has(w.replace(/s$/, "")));
  // (in the singular or the plural: "collections" names hidden "Collection" as "collection" does)
  const { singular, pluralize } = require("../planner/business-language");
  const forms = n => { const t = norm(n).trim(); const m = t.match(/^(.*?)([a-z]{4,})$/); if (!m) return [` ${t} `]; const one = singular(m[2]); return [...new Set([t, `${m[1]}${one}`, `${m[1]}${/s$/.test(one) ? one : pluralize(one)}`])].map(x => ` ${x} `); };
  const hits = catalog.measures.filter(m => m.hidden && !text.has(m.name) && norm(m.name).trim().length >= 4 && !everyday(m.name) && forms(m.name).some(f => q.includes(f)))
    .sort((a, b) => b.name.length - a.name.length);
  if (!hits.length) return null;
  const m = hits[0];
  // (singular and plural alike: hidden "Returns" is related to visible "Good Return")
  const one = w => w.replace(/ies$/, "y").replace(/([^s])s$/, "$1");
  const own = new Set(norm(m.name).trim().split(" ").filter(w => w.length >= 4).map(one));
  const related = catalog.measures.filter(x => !x.hidden && !text.has(x.name) && norm(x.name).trim().split(" ").some(w => own.has(one(w)))).map(x => x.name).slice(0, 4);
  return { name: m.name, related };
}

module.exports = { hiddenUse, hiddenFigureNamed };
