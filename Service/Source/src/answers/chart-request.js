"use strict";
// A chart the question names ("... as a donut", "ribbon chart of monthly sales by area", "show it as a
// waterfall"), read by code, apart from WHAT to analyse. The chart words are taken out of the question
// before it is planned, so the AI never reads "ribbon" or "area chart" as a measure, a column or a
// calculation (a live question "ribon chart month wise area wise sales" was planned as a running total).
//
// readChartRequest(question) -> { type, word, cleaned, only } or null
//   type     one of TYPES (or an UNSUPPORTED name: "scatter", "map" ...)
//   word     the chart words as typed ("ribon chart")
//   cleaned  the question without them ("month wise area wise sales")
//   only     true when nothing else is left ("Donut", "show it as a ribbon"): re-draw the last answer

// The chart types a question can ask for. "area", "line", "bar", "column", "table", "card", "tree" are
// ordinary words too ("sales by area", "line items", "bar code"), so they count only with a chart word
// next to them ("area chart", "as a line", "in a table").
const TYPES = ["donut", "ribbon", "gantt", "waterfall", "gauge", "line", "area", "bar", "column", "tree", "kpi", "table"];
const UNSUPPORTED = ["scatter", "map", "funnel", "treemap", "heatmap", "histogram", "radar", "bubble", "matrix"];

// ("view" is not one: "sales by area view" is a data question)
// (with the usual slips: "pie chat", "bar chrt", "line grpah")
const CHART = "(?:chart|chat|chrt|cahrt|chatr|graph|grpah|graf|plot|visual|visuali[sz]ation|diagram)s?";
// typed with common slips: "ribon", "dougnut", "donught", "gnatt", "waterfal"
const WORDS = [
  // "Donut" and "pie" are also things a bakery sells ("donut sales by month"): a chart only with a chart
  // word ("donut chart", "as a pie"), or when the question is nothing but that word ("Donut").
  ["donut", "(?:do(?:u)?gh?nu(?:gh)?t|donut|donought|dougnut|donught|pie)", true],
  ["ribbon", "(?:ri+b+o+n|ribbn)", false],
  ["gantt", "(?:gant+|gnat+|gnatt)", false],
  ["waterfall", "(?:water\\s?fal+|bridge(?=\\s+" + CHART + "))", false],
  ["gauge", "(?:gauge|guage)", false],
  ["tree", "(?:decomposition(?:\\s+tree)?|decomp\\s+tree|tree)", true],
  ["line", "(?:line|trend\\s?line)", true],
  ["area", "(?:area)", true],
  ["column", "(?:(?:stacked\\s+)?columns?|(?:stacked|vertical)\\s+bars?)", true],
  ["bar", "(?:(?:horizontal\\s+)?bars?)", true],
  ["kpi", "(?:kpi|card|kpi\\s+card|number\\s+card|tiles?)", true],
  ["table", "(?:table|list|grid)", true],
  ...UNSUPPORTED.map(u => [u, u === "map" ? "(?:map)" : `(?:${u})`, true])
];
// "show it as", "convert to", "turn this into", "change it to", "switch to", "what about", "how about"
const OBJ = "(?:\\s+(?:it|this|that|them|these|the\\s+same|the\\s+answer|the\\s+result|the\\s+data|the\\s+chart))?";
const LEAD = "(?:(?:(?:please|can\\s+you|could\\s+you)\\s+)?(?:(?:show|give|draw|display|make|plot|put|present|visuali[sz]e|chart)(?:\\s+(?:me|us))?" + OBJ +
  "|(?:convert|turn|change|switch|redraw|redo)" + OBJ + "(?:\\s+(?:to|into))?|(?:what|how)\\s+about)\\s+)?";
// ("by" is not one: "sales by area chart" is a breakdown by area, not an area chart)
const LINK = "(?:(?:as|in|on|into|to|using|with|via|through)\\s+)?(?:(?:a|an|the)\\s+)?";
// A word right after these is a breakdown or a place ("by area", "in area 5", "per line"), never a chart.
const NOT_AFTER = "(?<!\\b(?:by|per|each|across|for|of|wise|in|on|at|from|with)\\s)";

// ordinary words name the chart only with "as / into / using (a)" before them, "in / on / with a ... chart",
// or a chart word right after them ("area chart"), and never right after "by / in / per ..." ("sales by area
// chart", "top item in the area", "customers with a line of credit" stay data questions). A table is also
// "in a table" / "as a list".
const strictPattern = (w, type) => new RegExp(`(?:^|[\\s,(])(${LEAD}(?:(?:as|into|to|using)\\s+(?:(?:a|an|the)\\s+)?${w}(?:\\s+${CHART})?` +
  `|(?:in|on|with|via)\\s+(?:a|an)\\s+${w}${type === "table" || type === "map" ? `(?:\\s+${CHART})?` : `\\s+${CHART}`}` +
  // "in pie chart", "in the bar chart": no "a" needed when a chart word follows (live: "sales by item in pie chart"
  // was planned by the AI and drawn as bars, while "as pie chart" was a donut)
  `|(?:in|on|with|via)\\s+(?:the\\s+)?${w}\\s+${CHART}` +
  `|${NOT_AFTER}${w}\\s+${CHART}))(?=$|[\\s,.?!)])`, "i");
// distinctive words count alone too ("ribbon of monthly sales", "Donut")
const loosePattern = w => new RegExp(`(?:^|[\\s,(])(${LEAD}${LINK}${w}(?:\\s+${CHART})?)(?=$|[\\s,.?!)])`, "i");

function tidy(s) {
  return s.replace(/\s{2,}/g, " ").replace(/^[\s,.:;-]+|[\s,:;-]+$/g, "").replace(/\s+([?.!,])/g, "$1").trim();
}

// (2.2.66, live 29 Dec 2026: "as coloumn chart" was drawn as a line) a slip in a chart's name, only where a chart is named: right before a chart
// word, or last after "as a". Short names ("line", "bar", "area", "pie") only with letters swapped, doubled or left out as listed.
const NAMES = ["column", "columns", "waterfall", "ribbon", "gauge", "donut", "stacked"], SHORT = { lien: "line", linee: "line", lin: "line", lne: "line", ling: "line", bra: "bar", barr: "bar", baar: "bar", arae: "area", aera: "area", arrea: "area", ara: "area", pei: "pie", pi: "pie", piee: "pie" };
const NAMED = new RegExp(`\\b([a-z]{2,12})(?=\\s+(?:[a-z]{3,8}\\s+)?${CHART}\\b)|(\\bas\\s+(?:an?\\s+)?)([a-z]{4,12})(?=\\s*[.?!]*\\s*$)`, "gi");
function slipsMended(q) {
  const { _distance: distance } = require("../planner/vocabulary");
  const mend = w => { const x = w.toLowerCase(); if (SHORT[x]) return SHORT[x]; if (x.length < 5 || NAMES.includes(x)) return w; const hit = NAMES.find(n => n[0] === x[0] && Math.abs(n.length - x.length) <= 2 && distance(x, n, 2) <= 2); return hit || w; };
  return q.replace(NAMED, (all, w, as, last) => (w ? mend(w) : `${as}${mend(last)}`));
}

function readChartRequest(question) {
  const q = slipsMended(String(question || ""));
  if (!q.trim()) return null;
  for (const [type, w, strict] of WORDS) {
    // the whole question is the chart ("Donut", "as a table", "line chart please"): strict words count too
    const whole = new RegExp(`^\\s*(${LEAD}${LINK}${w}(?:\\s+${CHART})?)(?:\\s+(?:please|instead|now|again))?\\s*[.?!]*\\s*$`, "i").exec(q);
    // ("Area" or "Table" alone is a column or a word, not a chart: those need "chart" or "as a" with them)
    const plainWord = strict && type !== "donut" && !new RegExp(`\\b${CHART}\\b|\\b(?:as|in|into|using|on)\\b`, "i").test(whole?.[1] || "");
    if (whole && !plainWord) return { type, word: whole[1].trim(), cleaned: "", only: true, supported: TYPES.includes(type) };
    const m = (strict ? strictPattern(w, type) : loosePattern(w)).exec(q);
    if (!m) continue;
    const word = m[1].trim();
    const start = m.index + m[0].indexOf(m[1]);
    // ("bar chart of sales by route" -> "sales by route")
    let cleaned = tidy(`${q.slice(0, start)} ${q.slice(start + m[1].length)}`).replace(/^(?:of|for|showing|with)\s+/i, "");
    // "show me ... as a donut" leaves "show me sales by area": the lead words stay, the planner reads them as before
    cleaned = cleaned.replace(/\b(?:chart|graph|plot)\b\s*$/i, "").trim();
    const only = !/[a-z]{3}/i.test(cleaned.replace(/\b(?:show|give|draw|display|make|plot|put|please|me|us|it|this|that|them|these|the|same|answer|result|data|chart|instead|now|again|can|you|could|would|a|an|as|in|to|into|convert|turn|change|switch|redraw|redo|what|how|about|use|try)\b/gi, ""));
    return { type, word, cleaned: only ? "" : cleaned, only, supported: TYPES.includes(type) };
  }
  return null;
}

// How a type is called in an answer ("shown as bars")
const CHART_NAMES = {
  kpi: "number cards", bar: "bars", diverging: "bars", line: "a line chart", area: "an area chart", gauge: "a gauge",
  ribbon: "a ribbon chart", column: "stacked columns", gantt: "a timeline (Gantt chart)", tree: "a decomposition tree",
  waterfall: "a waterfall chart", donut: "a donut chart", table: "a table"
};
const chartName = t => CHART_NAMES[t] || `a ${t} chart`;

module.exports = { readChartRequest, chartName };
