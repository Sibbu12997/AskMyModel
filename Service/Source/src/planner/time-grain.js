"use strict";
// (2.2.66, owner 29 Dec 2026, live: "sales value trend last six months as area chart by year" gave one bar) A trend needs points inside its
// period: when the breakdown asked for is as long as the period or longer ("last 6 months by year", "this month by quarter"), it is shown by
// the next grain that has points, and the answer says so. A plain list ("sales by year last 6 months") is no trend and stays as asked.
const SPAN = { year: 366, quarter: 92, month: 31, week: 7 };
const GRAIN = "(?:\\b(?:by|per|each|every)\\s+(year|quarter|month|week)s?\\b|\\b(yearly|annual(?:ly)?|quarterly|monthly|weekly)\\b|\\b(year|quarter|month|week)[- ]?wise\\b)";
const UNIT_OF = { yearly: "year", annual: "year", annually: "year", quarterly: "quarter", monthly: "month", weekly: "week" };
const TREND = /\btrend\w*\b|\bover time\b/i;

// (live: "sales by year and month by area in column chart" had three breakdowns, so no chart) The report's month reads "Oct-2026": with it, a
// breakdown by year says nothing more. units: the grains whose column has its year in it ("month", "quarter").
function withoutYearGrain(question, units) {
  const s = String(question || ""), U = units.join("|");
  if (!U || !/\b(?:by|per|each|every)\b|wise\b|\b(?:monthly|quarterly)\b/i.test(s) || /\b(?:vs|versus|compar\w*|against|year (?:on|over) year)\b/i.test(s)) return s;
  const NOT = "(?<!\\b(?:this|last|previous|current|same|next|past|of|the)\\s+)", AND = "\\s*(?:(?:,|\\/|-|&|\\band\\b|\\bby\\b|\\bper\\b|\\beach\\b)\\s*)*", W = "(?:[- ]?wise)?";
  let out = s.replace(new RegExp(`${NOT}\\byear${W}${AND}\\b((?:${U})${W})\\b`, "i"), "$1").replace(new RegExp(`${NOT}\\b((?:${U})${W})${AND}\\byear${W}\\b(?!\\s*(?:on|over|to)\\b)`, "i"), "$1");
  // ("monthly sales by year and area")
  const ly = units.map(u => `${u}ly`).join("|");
  if (new RegExp(`\\b(?:${ly})\\b`, "i").test(out)) out = out.replace(/\b(by|per)\s+year\s*(?:,|and|&)\s*(?:(?:by|per)\s+)?/i, "$1 ").replace(/\s+(?:by|per)\s+year\b(?!\s*(?:on|over|to)\b)/i, "");
  return out.replace(/\s+/g, " ").trim();
}
// The same on a plan (the AI's, or a ready question's): the year goes when a finer column has it, the month when the days are listed.
// ref(unit) -> the report's column of that grain
function dropCoarser(plan, ref, monthName = null) {
  if (!plan || !Array.isArray(plan.groupBy) || plan.groupBy.length < 2) return [];
  const same = (a, b) => Boolean(a && b) && String(a).replace(/'/g, "").toLowerCase() === String(b).replace(/'/g, "").toLowerCase();
  const has = u => { const r = ref(u); return r ? plan.groupBy.find(g => same(g, r)) : null; }, dated = u => { const g = has(u); return Boolean(g && /year/i.test(String(g).replace(/^.*\[/, ""))); };
  const gone = [];
  // ("Year", "Month" (Jan) and a list: three breakdowns; with the month that has its year they are two)
  const names = monthName && plan.groupBy.find(g => same(g, monthName));
  if (names && has("year") && plan.groupBy.length > 2 && /year/i.test(String(ref("month") || "").replace(/^.*\[/, "")) && !has("month")) {
    const year = has("year"); plan.groupBy = plan.groupBy.filter(g => g !== year).map(g => (g === names ? ref("month") : g)); delete plan.sort;
    return [year];
  }
  if (has("year") && (has("day") || dated("month") || dated("quarter"))) gone.push(has("year"));
  if (has("month") && has("day")) gone.push(has("month"));
  if (gone.length) { plan.groupBy = plan.groupBy.filter(g => !gone.includes(g)); if (plan.sort && gone.some(g => same(plan.sort.by, g))) delete plan.sort; }
  return gone;
}
// -> null, or { unit (asked), by (shown), change(text) }. period: { from, to }; drawn: a line or an area was asked for; has(unit): the report's calendar has it
function finerGrain(question, period, { drawn = false, has = () => true } = {}) {
  const s = String(question || "");
  if (!period?.from || !period?.to || !(drawn || TREND.test(s))) return null;
  const all = [...s.matchAll(new RegExp(GRAIN, "gi"))], units = [...new Set(all.map(m => (m[1] || UNIT_OF[(m[2] || "").toLowerCase()] || m[3]).toLowerCase()))];
  if (units.length !== 1) return null;
  const unit = units[0], days = Math.round((Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86400000) + 1;
  if (!(days > 1) || days > SPAN[unit]) return null;
  const by = days > 62 && unit !== "month" && has("month") ? "month" : has("day") ? "day" : null;
  if (!by) return null;
  let first = true;
  return { unit, by, change: t => { first = true; return String(t).replace(new RegExp(GRAIN, "gi"), () => { const x = first ? `by ${by}` : " "; first = false; return x; }).replace(/\s+/g, " ").trim(); } };
}
module.exports = { dropCoarser, finerGrain, withoutYearGrain };
