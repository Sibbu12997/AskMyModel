"use strict";
// (2.2.21) Figures that answer for one day: the report's "Today" cards are of the form
//   VAR M = MAXX(ALLSELECTED(Calendar[Date]), Calendar[Date]) RETURN CALCULATE([X], Calendar[Date] = M)
// (or are made of such figures: DIVIDE([SA Today Wastage Amt], [SA Today Sales Amt])). Asked without a day, the
// answer said nothing about which day it was (live: "today wastage % on sales by item group" looked unfiltered).
// The day is read from the model as the viewer (the same selection the figure sees) and said with the answer;
// a day with no data is said to have none. Read from the model's DAX (definition.json in Service mode).
const { cat, language, rng } = require("../powerbi/state");
const relativePeriods = require("../planner/relative-periods");

// the date column the figure takes its latest day of, or null
function latestDayFigure(name, depth = 0, seen = new Set()) {
  if (depth > 3 || seen.has(String(name).toLowerCase())) return null;
  seen.add(String(name).toLowerCase());
  const m = (cat().measures || []).find(x => x.name.toLowerCase() === String(name).toLowerCase());
  const e = String(m?.expression || "");
  const hit = e.match(/MAXX\s*\(\s*ALLSELECTED\s*\(\s*('?[^'[\]()]+'?\s*\[[^\]]+\])\s*\)/i);
  if (hit && /CALCULATE\s*\(/i.test(e)) return hit[1];
  for (const r of e.matchAll(/(?<![\w'\]])\[([^\]]+)\]/g)) {
    const d = latestDayFigure(r[1], depth + 1, seen);
    if (d) return d;
  }
  return null;
}

const daxDate = iso => `DATE(${Number(iso.slice(0, 4))}, ${Number(iso.slice(5, 7))}, ${Number(iso.slice(8, 10))})`;

// The note for an answer built from such a figure ("" when none is): run(dax) runs one query as the viewer.
async function latestDayNote(built, run) {
  const ms = (built?.measures || []).filter(m => m && m.kind === "measure");
  const fig = ms.find(m => latestDayFigure(m.name));
  if (!fig) return "";
  const col = latestDayFigure(fig.name);
  // the plan's own dates (a period asked for), else every date: what ALLSELECTED sees in the answer's query
  const range = (built.filters || []).map(f => (f && f.op === "between" && Array.isArray(f.value) && f.value.length === 2 ? f.value : null)).find(Boolean);
  const dates = range && /^\d{4}-\d{2}-\d{2}$/.test(range[0]) && /^\d{4}-\d{2}-\d{2}$/.test(range[1])
    ? `FILTER(ALL(${col}), ${col} >= ${daxDate(range[0])} && ${col} <= ${daxDate(range[1])})`
    : `ALL(${col})`;
  const r = await run(`EVALUATE ROW("d", FORMAT(MAXX(${dates}, ${col}), "yyyy-MM-dd"))`);
  const day = String(r?.rows?.[0]?.["[d]"] || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const label = language.measureLabel(fig.name);
  const shown = relativePeriods.range(day, day);
  const end = rng()?.to;
  return end && day > end
    ? `${label} is for one day: the last date in the selection, ${shown}. The report's data ends on ${relativePeriods.range(end, end)}, so that day has no data yet.`
    : `${label} is for one day: the last date in the selection, ${shown}.`;
}

module.exports = { latestDayFigure, latestDayNote };
