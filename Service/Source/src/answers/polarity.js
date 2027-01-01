"use strict";
// Is more of a figure good or bad? Sales up is good (green); returns, wastage, stales, damage, overdue or
// outstanding money up is bad (red). The visual colours increases and decreases; for a "lower is better"
// figure it swaps the two colours (22 Oct 2026: good returns, bad returns, stales and wastage rising were
// shown in green).
//
// Read from the figure's own name and description with common business words, never from one model's
// names. An approved glossary can settle any figure either way:
//   "lowerIsBetter": ["Measure name", ...], "higherIsBetter": ["Measure name", ...]
const { cat, language } = require("../powerbi/state");

const LOWER = /\b(returns?|returned|wastage|waste|wasted|damages?|damaged|stales?|staled|expiry|expired|expiries|bad|loss|losses|lost|overdue|outstanding|ageing|aging|unpaid|arrears?|dues?|debts?|write[ -]?offs?|shrink(age)?|shortages?|short|cancel(led|lations?)?|complaints?|defects?|rejects?|rejected|rejections?|leakage|pilferage|unsold|leftovers?|no[ -]?sales?|zero[ -]?sales?|not[ -]?serviced|non[ -]?serviced|unserviced|missed|out[ -]?of[ -]?stock|oos|load[ -]?cuts?|costs?|expenses?|discounts?|churn(ed)?|lapsed|inactive)\b/i;
// (a figure named for what was achieved stays "higher is better" even with such a word in it:
// "collection of overdue" is money brought in, "returns avoided")
const HIGHER = /\b(collect(ed|ion|ions)?|received|recover(ed|y)|paid|avoided|saved|savings|cleared|resolved)\b/i;

const DONE = /\b(received|collected|recovered|paid|cleared|resolved|avoided|saved)\b/i;
const words = s => String(s || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_%]+/g, " ");

// "lower" when less of the figure is better, else "higher".
function betterFor(measureName) {
  const raw = String(measureName || "");
  // a plan's own aggregate ("SUM('Outstanding'[Outstanding])") is read by its column's name
  const name = raw.replace(/^\s*(?:SUM|AVERAGE|MIN|MAX|COUNT|DISTINCTCOUNT)\s*\(\s*'?(?:''|[^'[])*'?\s*\[((?:\]\]|[^\]])+)\]\s*\)\s*$/i, "$1");
  const g = glossaryLists();
  const low = name.toLowerCase();
  if (g.higher.has(low)) return "higher";
  if (g.lower.has(low)) return "lower";
  const label = language.measureLabel(name);
  const def = cat().measures.find(m => m.name === name);
  const text = `${words(name)} ${words(label)}`;
  // ("Overdue Collection" is overdue money still to collect; "Overdue Collection Received" was brought in)
  if (DONE.test(text) || (HIGHER.test(text) && !/\boverdue\b/i.test(text))) return "higher";
  if (LOWER.test(text)) return "lower";
  // a measure that names none of these words but is described as one ("// value written off as expired")
  // (16 Dec 2026, live: Sales Value, "Net sales = Gross Sales Value - good returns - wastage (expiry + damaged + QC)", was
  // read as lower-is-better and its increases drawn red) what the description SUBTRACTS says nothing of the figure itself
  // (17 Dec 2026, review: "QC Value: QC - goods rejected at quality check" lost its meaning) a dash is a minus only inside a
  // formula, after "="; the words "minus / less / net of / excluding / deducting / without / left out" anywhere
  const desc = def && def.description ? String(def.description) : "";
  const eq = desc.indexOf("=");
  const said = desc ? (eq >= 0 ? desc.slice(0, eq) + desc.slice(eq).replace(/\s[-−–]\s[^.;\n]*/g, " ") : desc)
    .replace(/(?:\bminus\b|\bless\b|\bnet of\b|\bexcluding\b|\bexcludes?\b|\bafter deducting\b|\bdeducting\b|\bwithout\b|\bleft out\b)[^.;\n]*/gi, " ") : "";
  if (said && LOWER.test(said) && !HIGHER.test(said)) return "lower";
  return "higher";
}

function glossaryLists() {
  const g = typeof language.polarity === "function" ? language.polarity() : { lower: [], higher: [] };
  return { lower: new Set((g.lower || []).map(x => String(x).toLowerCase())), higher: new Set((g.higher || []).map(x => String(x).toLowerCase())) };
}

// For a reply: "lower" when the answer's main (first, charted) figure is lower-is-better, and the business
// labels of every lower-is-better figure in it (the visual swaps colours on their lines).
// (both lists hold each figure under its business label and its own name, as answers may say either)
function polarityOf(measureNames) {
  const names = [...new Set((measureNames || []).filter(Boolean))];
  const labelsOf = list => [...new Set(list.flatMap(n => [language.measureLabel(n), n]).filter(Boolean))];
  const lower = names.filter(n => betterFor(n) === "lower");
  const higher = names.filter(n => betterFor(n) !== "lower");
  return { better: names.length && betterFor(names[0]) === "lower" ? "lower" : "higher",
    lowerIsBetter: labelsOf(lower), higherIsBetter: lower.length ? labelsOf(higher) : [] };
}

// A chart's KPI tiles each say which way is better for their own figure (a tile per figure).
function markTiles(chart) {
  if (!chart || chart.type !== "kpi" || !Array.isArray(chart.tiles)) return chart;
  for (const t of chart.tiles) if (t && typeof t.label === "string" && t.delta) t.better = betterFor(t.label);
  return chart;
}

module.exports = { betterFor, polarityOf, markTiles };
