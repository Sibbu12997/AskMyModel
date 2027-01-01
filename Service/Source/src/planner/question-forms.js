"use strict";
// Everyday ways of asking that the rules read as a plain question (2.2.51, live 22 Dec 2026). Each is said in the answer
// ("Read ... as ..."), never silent; each applies only when the report has what it needs. Nothing here names a report's
// fields: the lists come from the report's own words (business-language.js nounColumn).
//   "is expiry higher at the weekends", "weekend vs weekday sales"  -> "expiry by weekday"
//        (live: answered by week number over all dates; days of the week are compared like for like, a weekend's two
//        days against five weekdays never)
//   "is our return % going up or down", "are sales increasing"       -> "return % by month last 6 months"
//        (live: one total for all dates; with a period named, by month for that period)
//   "laban wahda litre" (Arabic number words before a unit)          -> "laban 1 litre"
//        (live: "wahda" was looked up as a name)
const UP_DOWN = "(?:going\\s+up\\s+or\\s+(?:going\\s+)?down|going\\s+down\\s+or\\s+(?:going\\s+)?up|up\\s+or\\s+down|down\\s+or\\s+up|increasing\\s+or\\s+decreasing|decreasing\\s+or\\s+increasing|rising\\s+or\\s+falling|falling\\s+or\\s+rising|improving\\s+or\\s+(?:getting\\s+)?(?:worse|declining)|getting\\s+better\\s+or\\s+worse|trending\\s+(?:up|down)(?:\\s+or\\s+(?:up|down))?|going\\s+up|going\\s+down|increasing|decreasing|rising|falling|improving|declining|getting\\s+(?:better|worse))";
const TREND_RE = new RegExp(`^\\s*(?:(?:is|are|has|have)\\s+)(?:our\\s+|the\\s+|my\\s+)?(.+?)\\s+(?:been\\s+)?${UP_DOWN}(.*?)\\s*\\??\\s*$`, "i");
const PERIOD_WORDS = /\b(today|yesterday|this|last|previous|past|since|from|between|ytd|mtd|qtd|wtd|\d{4}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|week|month|quarter|year|days?)\b/i;
const MORE = "(?:higher|more|lower|less|bigger|smaller|better|worse|greater|stronger|weaker|busier|quieter)";
const WEEKEND_ASK = new RegExp(`^\\s*(?:(?:is|are|do|does|did|was|were)\\s+)(?:our\\s+|the\\s+)?(.+?)\\s+${MORE}\\s+(?:at|on|during|over|in)\\s+(?:the\\s+)?(?:weekends?|weekdays?|week\\s*days?)(.*?)\\s*\\??\\s*$`, "i");
const WEEKEND_VS = /\b(?:on\s+|at\s+)?(?:the\s+)?(?:weekends?|weekdays?|week\s*days?)\s+(?:vs\.?|versus|or|and|compared\s+(?:to|with)|against)\s+(?:the\s+)?(?:weekends?|weekdays?|week\s*days?)\b/i;
const ARABIC_NUMBERS = { wahid: 1, wahed: 1, waahid: 1, wahda: 1, wahdah: 1, wahde: 1, ithnain: 2, ithnayn: 2, itnain: 2, thnain: 2, ithnan: 2, thalatha: 3, talata: 3, thalath: 3, arba: 4, arbaa: 4, khamsa: 5, khamsah: 5, nus: 0.5, nuss: 0.5 };
const UNIT_AFTER = "(?=\\s+(?:l|lt|ltr|ltrs|litre|litres|liter|liters|kg|kilo|kilos|g|gm|gram|grams|ml|pcs|pieces?|cartons?|ctns?)\\b)";

// "how much did we sell", "how many litres did we sell", "how much have we collected": the figure the verb names (said in
// Ask My Model's own words: data\askmymodel-domain.json verbs and the report's glossary turn it into the report's figure)
const VERB_FIGURE = { sell: "sales", sold: "sales", selling: "sales", buy: "sales", bought: "sales", purchase: "sales", purchased: "sales",
  return: "returns", returned: "returns", collect: "collection", collected: "collection", waste: "wastage", wasted: "wastage" };
const HOW_MUCH = new RegExp(`\\bhow\\s+(much|many)\\s+(?:(litres?|liters?|ltrs?|units?|pieces?|pcs|cartons?)\\s+)?(?:did|do|have|has|had|does|were|was)\\s+(?:we|they|you|i|us)\\s+(?:been\\s+)?(${Object.keys(VERB_FIGURE).join("|")})\\b`, "i");

function rewriteForms(question, { nounColumn } = {}) {
  // (review: long runs of spaces made the patterns below slow) one space between words
  let text = String(question || "").replace(/\s+/g, " ").trim();
  const changes = [];
  // how much did we sell
  {
    const m = text.match(HOW_MUCH);
    if (m) {
      const verb = m[3].toLowerCase(), unit = m[2] ? m[2].toLowerCase() : "";
      const out = unit ? (VERB_FIGURE[verb] === "sales" ? `${unit} sold` : null) : VERB_FIGURE[verb];
      if (out) { changes.push([m[0], out]); text = text.replace(m[0], out); }
    }
  }
  // (2.2.59, full review 24 Dec 2026: "maximum sales in a day" was answered with the latest date) the most or least of a figure in one day,
  // week or month: that day, week or month
  {
    const m = text.match(/^\s*(?:(?:what|which)\s+(?:is|was|were|are)\s+|show\s+(?:me\s+)?)?(?:the\s+|our\s+)?(max(?:imum)?|min(?:imum)?)\s+([a-z][a-z %]{2,40}?)\s+(?:in|on|for|of|during)\s+(?:a|any|one|a\s+single)\s+(day|week|month)\b(.*?)\s*\??\s*$/i);
    if (m && !/\b(?:date|by|per|each|every)\b/i.test(`${m[2]} ${m[4]}`)) {
      const out = `${/^max/i.test(m[1]) ? "top" : "bottom"} 1 ${m[3].toLowerCase()} by ${m[2]}${m[4]}`;
      changes.push([m[0].trim(), out]); text = out;
    }
  }
  // (2.2.55) "from month to month", "week after week", "over the months": how it goes over time
  {
    const m = text.match(/\bfrom\s+one\s+(day|week|month|quarter|year)\s+to\s+the\s+(?:next|other)\b|(?<!\b(?:last|this|next|the|previous|current|one|a|every|each)\s)\b(?:from\s+)?(day|week|month|quarter|year)\s+(?:to|after)\s+\2\b(?!\s+(?:end|start|before|after))|\bover\s+the\s+(week|month|quarter|year)s\b(?=\s*(?:[?.!]|$|by\b|for\b|in\b))/i);
    if (m && !/\bby\s+(?:day|week|month|quarter|year)\b/i.test(text)) { const out = `by ${(m[1] || m[2] || m[3]).toLowerCase()}`; changes.push([m[0], out]); text = text.replace(m[0], out).replace(/\s+/g, " ").trim(); }
  }
  const has = w => { try { return Boolean(nounColumn && nounColumn(w)); } catch { return false; } };
  // (review round 1: "wastage above two percent" was read as a share) number words before "percent" or a unit: digits
  {
    const NW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
    const re = new RegExp(`\\b(${Object.keys(NW).join("|")})(?:[\\s-]+(${Object.keys(NW).filter(k => NW[k] < 10).join("|")}))?\\s*(percent|per\\s+cent|pct|%)`, "gi");
    text = text.replace(re, (all, a, b, unit) => { const n = NW[a.toLowerCase()] + (b && NW[a.toLowerCase()] >= 20 ? NW[b.toLowerCase()] : 0); if (b && NW[a.toLowerCase()] < 20) return all; changes.push([all, `${n}%`]); return `${n}%`; });
  }
  // Arabic number words before a unit
  // (2.2.56: "past their best-before date" was ranked, for its "best") a date printed on the goods is their expiry
  // (review: "which salesman is best by sales" became an expiry date) only with "date", a hyphen, or "past" before it
  text = text.replace(/\b(?:past|beyond)\s+(?:(?:its|their|the)\s+)?(?:best|sell|use)[\s-](?:before|by)(?:\s+dates?)?\b(?!\s+(?:\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|last|this))/gi, w => { changes.push([w, "expired"]); return "expired"; })
    .replace(/\b(?:best|sell|use)[\s-](?:before|by)\s+dates?\b|\bbest-before\b/gi, w => { changes.push([w, "expiry date"]); return "expiry date"; });
  // ("sales by product, category": two lists, never the one list "product category")
  text = text.replace(/\b(by|per)\s+([a-z]+)\s*,\s*([a-z]+)\b(?!\s*,)/gi, (all, by, a, b) => { let both = false; try { both = Boolean(nounColumn(a) && nounColumn(b)); } catch { both = false; } if (!both) return all; const to = `${by} ${a} and ${b}`; changes.push([all, to]); return to; });
  text = text.replace(new RegExp(`\\b(${Object.keys(ARABIC_NUMBERS).join("|")})${UNIT_AFTER}`, "gi"), w => { const n = String(ARABIC_NUMBERS[w.toLowerCase()]); changes.push([w, n]); return n; });
  // weekend / weekday
  if (has("weekday")) {
    const m = text.match(WEEKEND_ASK);
    if (m && m[1].trim().split(/\s+/).length <= 5) {
      const out = `${m[1].trim()} by weekday${m[2] ? ` ${m[2].trim()}` : ""}`.replace(/\s+/g, " ").trim();
      changes.push([text.trim(), out]); text = out;
    } else if (WEEKEND_VS.test(text)) {
      const before = text;
      text = text.replace(WEEKEND_VS, " by weekday ").replace(/\s+/g, " ").trim();
      changes.push([before.match(WEEKEND_VS)[0].trim(), "by weekday"]);
    }
  }
  // going up or down
  {
    const m = text.match(TREND_RE);
    if (m && m[1].trim().split(/\s+/).length <= 5 && !/\b(by|per|each|for each)\b/i.test(m[1])) {
      const rest = (m[2] || "").trim();
      const period = PERIOD_WORDS.test(rest) ? rest : "last 6 months";
      if (!rest || PERIOD_WORDS.test(rest)) {
        const out = `${m[1].trim()} by month ${period}`.replace(/\s+/g, " ").trim();
        changes.push([text.trim(), out]); text = out;
      }
    }
  }
  return { text, changes };
}

module.exports = { rewriteForms };
