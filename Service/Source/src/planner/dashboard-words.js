"use strict";
// The dashboard's own words for its own figures (25 Nov 2026, live: "Cancelled Order Amount" was answered with
// the count of cancelled orders, "Order Net Amount by Customer Category" wasn't understood, "truck stock by sub
// area" summed closing stock over every day while the page shows it as on the latest day).
//
// A report's pages name their figures (a card "Cancelled Order Amount" bound to CancelledOrderNetSalesValue_PrD,
// a chart "Truck Stock by Sub Area" bound to LDInvEndStock(ClosingStock)). Read from the report's layout
// (report-layout.js, data\dashboards\<report>.json), those names become business words of that report:
//   - a name the page gives a figure, or the figure part of a chart's title ("Truck Stock" in "Truck Stock by
//     Sub Area"), means that figure; a name the pages give to two different figures means neither (left to the
//     usual reading, or asked);
//   - a figure that only applies the page's period picker to another figure (X_PrD = CALCULATE([X],
//     DATESBETWEEN(Calendar[Date], [Win Start], [Win End])), or a SWITCH over the picked period of [X]) is that
//     other figure: the question's own period does the picker's job, and a trend by month stays right;
//   - a list named on the page for a figure ("Customer Category" for Or_Customer Category[categoryname]) is a
//     word for that list when the report's own words have none.
// Metadata only: field names and labels; never data.
const fs = require("fs");

const norm = x => String(x).replace(/#/g, " number ").toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim();
// Labels that say nothing about which figure ("Value", "Sales", "%", "Current Month", "Sales Bar"): never words
const GENERIC = new Set(("amount amt value values total sum sales sale qty quantity volume vol count number no of % percent share " +
  "current previous last this month year week day today mtd ytd cy py yago bar bars chart trend card kpi base actual target measure the " +
  "and vs per by a an in on for to with stock stocks hourly daily weekly monthly status").split(" "));
const DESIGN = /colou?r|\btxt\b|\btext\b|icon|symbol|title|subtitle|label|filter|_is\b|^_|axis|slicer|tooltip|svg|image|url|spark|header|\bbg\b|background|font|border|fill|placeholder|blank|dummy|test\b|\bgauge\b|\bt10\b|\bmin\b|\bmax\b|column\d/i;

function readDashboard(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")); } catch { return null; }
}
const refName = ref => { const m = String(ref).match(/^'?(.+?)'?\[(.+)\]$/); return m ? { table: m[1], name: m[2] } : null; };

// X_PrD -> X when the measure only applies the page's period picker to one other measure
function periodBase(name, byName, dateTable, seen = new Set()) {
  const m = byName.get(String(name).toLowerCase());
  if (!m || seen.has(m.name)) return m ? m.name : name;
  seen.add(m.name);
  const e = String(m.expression || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, " ").replace(/\s+/g, " ").trim();
  const dt = dateTable ? dateTable.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "[^\\[\\]']+";
  const win = new RegExp(`^CALCULATE\\s*\\(\\s*\\[([^\\]]+)\\]\\s*,\\s*DATESBETWEEN\\s*\\(\\s*'?${dt}'?\\s*\\[[^\\]]+\\]\\s*,\\s*\\[[^\\]]+\\]\\s*,\\s*\\[[^\\]]+\\]\\s*\\)\\s*\\)$`, "i");
  let x = e.match(win)?.[1];
  if (!x && /\bSELECTEDVALUE\s*\(/i.test(e)) {
    const inner = [...e.matchAll(/CALCULATE\s*\(\s*\[([^\]]+)\]/gi)].map(r => r[1]);
    const plain = e.match(/,\s*\[([^\]]+)\]\s*\)\s*$/)?.[1];   // SWITCH's last (default) branch
    const all = new Set([...inner, ...(plain ? [plain] : [])].map(s => s.toLowerCase()));
    if (inner.length && all.size === 1) x = inner[0];
  }
  return x && byName.has(x.toLowerCase()) ? periodBase(x, byName, dateTable, seen) : m.name;
}

// "Truck Stock by Sub Area" -> { figure: "truck stock", list: "sub area" }; "Top 10 Customer by Order Net Amount"
// -> { figure: "order net amount", list: "customer" }; "Order Net Sales Amount Trend" -> { figure: "order net sales amount" }
function readTitle(title) {
  let t = norm(title).replace(/\b(details?|report|summary|analysis|overview|tracking|profile)\b/g, " ").replace(/\s+/g, " ").trim();
  const fig = f => f.replace(/\s+(trend|over time)$/, "").trim();
  const top = t.match(/^(?:top|bottom)\s+\d+\s+([a-z ]+?)\s+by\s+([a-z %]+)$/);
  if (top) return { figure: fig(top[2]), list: top[1].trim() };
  const by = t.match(/^([a-z %]+?)\s+by\s+([a-z ]+)$/);
  if (by) return { figure: fig(by[1]), list: by[2].trim() };
  return { figure: fig(t), list: null };
}
const meaningful = phrase => {
  const w = norm(phrase).split(" ").filter(Boolean);
  return w.length && w.join(" ").replace(/[^a-z]/g, "").length >= 4 && !w.every(x => GENERIC.has(x));
};

// dash (data\dashboards\<report>.json) + the live catalog -> { terms, displayNames, nouns, figures, problems }
//   labelOf(measureName): how the report's glossary already names a measure (to keep a page's rename from
//   taking a name another shown figure already has: "Opening Stock" for one figure when Opening Stock Amt is
//   shown too)
function dashboardWords(dash, catalog, { labelOf = n => n, usable = () => true } = {}) {
  const out = { terms: [], displayNames: {}, nouns: {}, figures: new Map(), problems: [] };
  if (!dash || !Array.isArray(dash.visuals) || !catalog) return out;
  const byName = new Map((catalog.measures || []).map(m => [m.name.toLowerCase(), m]));
  const cols = new Map((catalog.columns || []).map(c => [`${c.table}[${c.name}]`.toLowerCase(), c]));
  const dt = catalog.dateTable?.table || null;
  const phrases = new Map();   // phrase -> Map(base measure -> { label, pages:Set, n })
  const lists = new Map();     // phrase -> Map(column ref -> n)
  const shown = new Set();     // every base measure shown on a page
  const allLabels = new Map(); // base -> every name the pages give it
  const add = (phrase, base, label, page) => {
    // ("Order Net Amount Trend" on a line chart: "trend" is how the chart shows it, not part of its name)
    const p = norm(phrase).replace(/\s+(trend|over time|chart)$/, "").trim();
    if (!meaningful(p)) return;
    if (!phrases.has(p)) phrases.set(p, new Map());
    const e = phrases.get(p).get(base) || { label, pages: new Set(), n: 0 };
    e.pages.add(page); e.n++; phrases.get(p).set(base, e);
  };
  for (const v of dash.visuals) {
    if (v.hidden) continue;
    const figs = [];
    for (const f of v.figures || []) {
      if (f.aggregate) continue;
      const r = refName(f.measure);
      const m = r && byName.get(r.name.toLowerCase());
      if (!m || DESIGN.test(m.name)) continue;
      // (worked out from the model's DAX when the layout was read: the Service gives a viewer no DAX)
      const base = f.base && byName.has(String(f.base).toLowerCase()) ? byName.get(String(f.base).toLowerCase()).name : periodBase(m.name, byName, dt);
      if (!usable(base)) continue;
      figs.push({ base, label: f.label });
      shown.add(base.toLowerCase());
      if (f.label) { add(f.label, base, f.label, v.page); allLabels.set(base, [...(allLabels.get(base) || []), f.label]); }
    }
    const one = new Set(figs.map(f => f.base));
    const listRefs = (v.lists || []).map(l => ({ ...l, col: cols.get(String(l.column).toLowerCase()) })).filter(l => l.col);
    // (a chart's or table's title; a card's or gauge's title is often a design note: "Card CC", "Card Sales SMC")
    const titled = v.title && !/\bcard\b/i.test(v.title) && !/card|gauge|kpi|textbox|shape|image/i.test(v.visualType || "");
    if (titled && one.size === 1) {
      const base = [...one][0];
      const t = readTitle(v.title);
      if (t.figure) add(t.figure, base, null, v.page);
      // the list the title names is the chart's own list ("by Customer Category" -> Or_Customer Category[categoryname])
      if (t.list && listRefs.length) {
        const own = listRefs.filter(l => l.col.table !== dt && /text|string/i.test(l.col.dataType || ""));
        // (several lists: a drill-down, "by Item Hierarchy" = Item Group > Major > Sub Major; its first level)
        if (own.length) {
          const k = norm(t.list);
          if (!lists.has(k)) lists.set(k, new Map());
          lists.get(k).set(`${own[0].col.table}[${own[0].col.name}]`, (lists.get(k).get(`${own[0].col.table}[${own[0].col.name}]`) || 0) + 1);
        }
      }
    }
    for (const l of listRefs) {
      if (!l.label || l.col.table === dt || !/text|string/i.test(l.col.dataType || "")) continue;
      const k = norm(l.label);
      if (!meaningful(k)) continue;
      if (!lists.has(k)) lists.set(k, new Map());
      lists.get(k).set(`${l.col.table}[${l.col.name}]`, (lists.get(k).get(`${l.col.table}[${l.col.name}]`) || 0) + 1);
    }
  }
  // How each shown figure is already called (its glossary name, its own name): a page's rename that is another
  // shown figure's name is not used ("Opening Stock" renames one figure while Opening Stock Amt is shown as itself)
  const calledBy = new Map();
  for (const b of shown) {
    const m = byName.get(b);
    for (const w of [norm(m.name), norm(labelOf(m.name))]) if (w) calledBy.set(w, [...(calledBy.get(w) || []), m.name]);
  }
  const labelsOf = new Map();  // base -> [labels]
  for (const [p, targets] of phrases) {
    if (targets.size > 1) { out.problems.push(`"${p}" names ${[...targets.keys()].join(" and ")} on the report's pages, so it is left to the usual reading`); continue; }
    const [base, e] = [...targets.entries()][0];
    const other = (calledBy.get(p) || []).filter(n => n.toLowerCase() !== base.toLowerCase());
    if (other.length) { out.problems.push(`"${p}" names ${base} on ${[...e.pages].join(", ")} but is also how ${other[0]} is called, so it is left to the usual reading`); continue; }
    out.terms.push({ term: p, means: `the measure ${base} (shown on the report's ${[...e.pages].slice(0, 2).join(" and ")} page as "${e.label || p}")` });
    out.figures.set(p, base);
    // (a page label that is only the figure's own name, "Cancelled Order", renames nothing)
    if (e.label && norm(e.label) !== norm(base)) labelsOf.set(base, [...(labelsOf.get(base) || []), ...Array(e.n).fill(e.label)]);
  }
  // the page's name for a figure is the name answers use, when the pages call it one thing
  out.mostly = new Set();   // names the pages give a figure most often, not always
  for (const [base, labels] of labelsOf) {
    const every = [...labels, ...(allLabels.get(base) || [])];
    const distinct = [...new Set(every.map(norm))];
    let l = labels[0].trim();
    if (distinct.length !== 1) {
      // the name the pages use most for it, when one is used more than any other ("Order Net Amount": 3 of 6)
      const n = new Map();
      for (const x of every) n.set(norm(x), (n.get(norm(x)) || 0) + 1);
      const ranked = [...n.entries()].sort((a, b) => b[1] - a[1]);
      const named = ranked.filter(([x]) => meaningful(x));
      // (no glossary name for it: the pages' most used meaningful name, even on a tie: "Collection Amount" over "FIN amountpaid")
      if (!named.length || (named[1] && named[0][1] === named[1][1] && labelOf(byName.get(base.toLowerCase())?.name || base) !== base)) continue;
      ranked.splice(0, ranked.length, ...named);
      l = every.find(x => norm(x) === ranked[0][0]).trim();
      out.mostly.add(base);
    }
    if (l === l.toUpperCase()) l = l.toLowerCase();   // "NET SALES" -> "Net sales"
    out.displayNames[base] = l.charAt(0).toUpperCase() + l.slice(1);
  }
  for (const [p, targets] of lists) {
    if (/^(date|day|week|month|quarter|year|hour|time|period)s?$/.test(p) || phrases.has(p)) continue;
    // (17 Dec 2026, the sales report: one new chart calls the sales side's Category "Customer Category", the orders side's
    // list carries that name on three) one list the pages clearly use for the name (at least twice, and twice as often
    // as any other) keeps it; a close call names none, as before
    const ranked = [...targets.entries()].sort((x, y) => y[1] - x[1]);
    if (ranked.length === 1 || (ranked[0][1] >= 2 && ranked[0][1] >= 2 * ranked[1][1])) out.nouns[p] = ranked[0][0];
  }
  // (2.2.26) the report's charts by their titles ("Ageing Analysis", "Collection Trend"): asked by its title, a chart is
  // its own figures by its own lists, as the page shows them (the owner's live test: "Ageing Analysis" was not
  // understood). A figure the page sums from a column ("SUM('Outstanding'[Outstanding])") is that sum. Only visible,
  // titled charts whose figures are all usable; a title two charts share is neither.
  out.visuals = [];
  const titles = new Map();
  for (const v of dash.visuals) {
    if (v.hidden || !v.title || /\bcard\b/i.test(v.title) || /card|gauge|kpi|textbox|shape|image|slicer/i.test(v.visualType || "")) continue;
    const measures = [];
    let ok = true;
    for (const f of v.figures || []) {
      if (f.aggregate) {
        const m = String(f.measure).match(/^(SUM|AVERAGE|MIN|MAX|COUNT|DISTINCTCOUNT)\(\s*'?([^'\[]+?)'?\[([^\]]+)\]\s*\)$/i);
        if (!m || !cols.has(`${m[2]}[${m[3]}]`.toLowerCase())) { ok = false; continue; }
        // (a figure of the report that is exactly that sum, with the dates taken off or not, is the figure itself:
        // "FIN Outstanding (Invoice)" = CALCULATE(SUM('Outstanding'[Outstanding]), REMOVEFILTERS('Calendar')))
        const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const sum = `${m[1]}\\('?${esc(m[2])}'?\\[${esc(m[3])}\\]\\)`;
        const same = new RegExp(`^(?:CALCULATE\\(${sum}(?:,REMOVEFILTERS\\('?${dt ? esc(dt) : "[^)]+"}'?\\))?\\)|${sum})$`, "i");
        const twin = (catalog.measures || []).find(x => same.test(String(x.expression || "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, "")) && usable(x.name) && !DESIGN.test(x.name));
        const name = twin ? twin.name : `${m[1].toUpperCase()}(${m[2]}[${m[3]}])`;
        if (!measures.includes(name)) measures.push(name);
        continue;
      }
      const r = refName(f.measure);
      const m = r && byName.get(r.name.toLowerCase());
      if (!m) { ok = false; continue; }
      if (DESIGN.test(m.name)) continue;
      const base = f.base && byName.has(String(f.base).toLowerCase()) ? byName.get(String(f.base).toLowerCase()).name : periodBase(m.name, byName, dt);
      if (!usable(base)) { ok = false; continue; }
      if (!measures.includes(base)) measures.push(base);
    }
    // (its lists: names (text) and the calendar's own columns; never coordinates or codes kept as numbers)
    const groupBy = [...new Set((v.lists || []).map(l => cols.get(String(l.column).toLowerCase())).filter(c => c && (/text|string/i.test(c.dataType || "") || c.table === dt)).map(c => `${c.table}[${c.name}]`))];
    if ((v.lists || []).length && !groupBy.length) continue;
    if (!ok || !measures.length || measures.length > 3 || groupBy.length > 2) continue;
    const k = norm(v.title);
    if (!meaningful(k)) continue;
    titles.set(k, titles.has(k) ? null : { title: v.title, page: v.page, measures, groupBy });
  }
  for (const [k, v] of titles) if (v) out.visuals.push({ key: k, ...v });
  return out;
}

module.exports = { dashboardWords, readDashboard, periodBase };
