"use strict";
// (2.2.50, question audit 22 Dec 2026) A value condition in the question: "routes with sales below 50000", "customers
// with credit utilization above 100%", "at least 10 visits", "> 5k". Read by code so a plan can be checked for it: live,
// the rules answered "routes with sales below 50000" with every route (the condition left out, said as if answered).
// Not a condition: an age or a period ("over 90 days", "more than 2 weeks"), a ranking ("top 10"), a year or a date.

// (2.2.59, full review 24 Dec 2026: "sales less than 5 lakh" was also held to "less than 5") the words for a size, the same everywhere
const SCALE = { k: 1e3, thousand: 1e3, hundred: 100, m: 1e6, mn: 1e6, million: 1e6, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, crore: 1e7, crores: 1e7, cr: 1e7, bn: 1e9, billion: 1e9 };
const SIZES = Object.keys(SCALE).sort((a, b) => b.length - a.length).join("|");
// (2.2.59, full review: "routes with sales not above 5000" listed those above it: the later steps saw "above" and turned the condition
// round) a comparison said with "not" is the plain opposite one, written so once for every later step. Only before a number
const NEG = "\\b(?:not|no|never|cannot|(?:do|does|did|is|are|was|were|has|have|had|ca|wo)n['’]?t)\\s+(?:(?:be|been|go|goes|gone|went|going|rise|risen|fall|falls|fallen|have|had|got|get)\\s+)?";
const BEFORE_NUMBER = "(?=\\s+(?:than\\s+)?(?:sar|sr|riyals?|rs\\.?|usd|\\$)?\\s*(?:-?\\d|(?:a|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|half)\\b)|\\s+(?:their|the|its|our|his|her)\\s+(?:own\\s+)?(?:credit\\s+)?limits?\\b)";
const NOT_UP = new RegExp(`(?:\\b(?:do|does|did|is|are|was|were|has|have|had|should|must|can|could|will|would)\\s+)?${NEG}(?:above|over|beyond|exceed(?:s|ing|ed)?|(?:more|greater|higher|bigger|larger)\\s+than)${BEFORE_NUMBER}`, "gi");
const NOT_DOWN = new RegExp(`(?:\\b(?:do|does|did|is|are|was|were|has|have|had|should|must|can|could|will|would)\\s+)?${NEG}(?:below|under|(?:less|fewer|lower|smaller)\\s+than)${BEFORE_NUMBER}`, "gi");
const plainComparisons = q => String(q || "").replace(NOT_UP, "at most").replace(NOT_DOWN, "at least");

const OPS = [
  [/(?:>=|≥|=>|\bat\s+least\b|\bnot\s+(?:less|lower|fewer)\s+than\b|\bminimum(?:\s+of)?\b|\bor\s+more\b)/i, ">="],
  [/(?:<=|≤|=<|\bat\s+most\b|\bnot\s+(?:more|higher|greater)\s+than\b|\bup\s*to\b|\bmaximum(?:\s+of)?\b|\bor\s+less\b)/i, "<="],
  [/(?:>|\bmore\s+than\b|\bover\b|\babove\b|\bgreater\s+than\b|\bhigher\s+than\b|\bexceed(?:s|ing|ed)?\b|\bbigger\s+than\b|\bbeyond\b)/i, ">"],
  [/(?:<|\bless\s+than\b|\bfewer\s+than\b|\bbelow\b|\bunder\b|\blower\s+than\b|\bsmaller\s+than\b)/i, "<"],
];
const CMP_WORDS = "(?:>=|<=|=>|=<|≥|≤|>|<|at\\s+least|at\\s+most|not\\s+(?:less|lower|fewer|more|higher|greater)\\s+than|minimum(?:\\s+of)?|maximum(?:\\s+of)?|up\\s*to|more\\s+than|over|above|greater\\s+than|higher\\s+than|exceed(?:s|ing|ed)?|bigger\\s+than|beyond|less\\s+than|fewer\\s+than|below|under|lower\\s+than|smaller\\s+than)";
// comparison, optional currency, a number (1,000 / 5k / 1.5m / 3.5), optional % ; never followed by a time unit
const COND = new RegExp(`(?:^|[\\s(])(${CMP_WORDS})\\s*(?:sar|sr|riyals?|rs\\.?)?\\s*(-?\\d[\\d,]*(?:\\.\\d+)?)\\s*(${SIZES}|%|percent|pct|pts)?(?![\\w%])(?!\\s*(?:days?|d\\b|weeks?|wks?|months?|mths?|years?|yrs?|hours?|hrs?|minutes?|mins?|am|pm|o'?clock))`, "i");

function valueCondition(question) {
  const q = String(question || "").replace(/[’]/g, "'");
  const m = q.match(COND);
  if (!m) return null;
  const word = m[1], raw = m[2].replace(/,/g, ""), unit = String(m[3] || "").toLowerCase();
  let n = Number(raw);
  if (!Number.isFinite(n)) return null;
  // a year ("before 2024" is no condition word here, but "over 2025" can be a year): not read
  if (!unit && /^(19|20)\d{2}$/.test(raw)) return null;
  if (Object.hasOwn(SCALE, unit)) n *= SCALE[unit];
  const op = (OPS.find(([re]) => re.test(word)) || [])[1];
  if (!op) return null;
  // ("or more" / "or less" after the number: "10 or more visits")
  return { op, n, pct: /^(%|percent|pct|pts)$/.test(unit), text: m[0].trim() };
}

// Does the plan already hold this condition (any having / filter with this number, or the number as a top N)?
function planCarries(plan, cond) {
  if (!plan || !cond) return false;
  // the number is the figure's own ("outstanding >90" answered with "Outstanding >91", "Aging 90-120 Days")
  const near = [cond.n - 1, cond.n, cond.n + 1].map(String);
  if ((plan.measures || []).some(m => { const ds = String(m).match(/\d+/g) || []; return ds.some(d => near.includes(d)); })) return true;
  const nums = new Set([cond.n, cond.n / 100, cond.n * 100].map(x => Math.round(x * 1e6) / 1e6));
  const has = v => Number.isFinite(Number(v)) && nums.has(Math.round(Number(v) * 1e6) / 1e6);
  if ((plan.having || []).some(h => h && has(h.value))) return true;
  if ((plan.filters || []).some(f => f && [].concat(f.value).some(has))) return true;
  return false;
}

// The value written into a plan's condition: a % figure is a fraction in the model (55% = 0.55)
function conditionValue(cond, percentFigure) {
  return cond.pct && percentFigure ? cond.n / 100 : cond.n;
}

// (2.2.50, review) a plan's condition on a % figure written in percent points: only when the QUESTION wrote that number
// with a % sign ("wastage above 3%" planned as 3 -> 0.03); a value the question didn't write as a % is left as planned
// (the rules already write fractions: "above 150%" is 1.5, never divided again). -> the changes made, in words
function percentConditions(plan, question, isPercentFigure) {
  const changes = [];
  const pcts = [...String(question || "").matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b|pct\b)/gi)].map(m => Number(m[1]));
  if (!pcts.length || !Array.isArray(plan?.having)) return changes;
  for (const h of plan.having) {
    const v = Number(h?.value);
    if (!h || !Number.isFinite(v) || !pcts.includes(v) || v === 0) continue;
    if (!isPercentFigure(String(h.measure || ""))) continue;
    h.value = v / 100; changes.push(`${h.measure} ${h.op} ${v}% -> ${h.value}`);
  }
  return changes;
}

// (2.2.51, live 22 Dec 2026: "why did sales drop in October 2026, was it one area or everywhere" was planned with "sales at
// most 0" and answered "no data") an AI plan's condition on a number the question never wrote is not the question's:
// taken out. Kept: a number the question writes (as typed, as a %, with k / m), a zero the question says in words ("no
// sales", "zero", "nothing", "negative", "loss", "more than they bought"), blank / zero conditions asked in words, and a
// figure compared with another ("than"). -> the conditions taken out, in words
const ZERO_WORDS = /\b(zero|no|none|nothing|nil|without|negative|minus|loss(?:es)?|didn'?t|did\s+not|not|never|haven'?t|hasn'?t|empty|blank|missing|inactive|dormant|more\s+than\s+they|below\s+zero|in\s+the\s+red)\b/i;
// (review) numbers written in words ("two percent", "five thousand", "half a million", "5 lakh") as digits, for the check
const NUM_WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALE_WORDS = { hundred: 100, thousand: 1000, k: 1000, lakh: 100000, lakhs: 100000, lac: 100000, million: 1e6, mn: 1e6, m: 1e6, crore: 1e7, billion: 1e9, bn: 1e9 };
function numbersInWords(text) {
  const out = [];
  const ws = String(text || "").toLowerCase().replace(/(\d),(\d)/g, "$1$2").split(/[^a-z0-9.]+/).filter(Boolean);
  for (let i = 0; i < ws.length; i++) {
    let n = null, j = i;
    if (/^\d+(?:\.\d+)?$/.test(ws[i])) n = Number(ws[i]);
    else if (ws[i] === "half" || (ws[i] === "a" && ws[i + 1] === "half")) { n = 0.5; if (ws[i] === "a") j++; if (ws[j + 1] === "a") j++; }
    else if (NUM_WORDS[ws[i]] !== undefined) { n = NUM_WORDS[ws[i]]; if (n >= 20 && NUM_WORDS[ws[i + 1]] !== undefined && NUM_WORDS[ws[i + 1]] < 10) { n += NUM_WORDS[ws[i + 1]]; j++; } }
    if (n === null) continue;
    while (SCALE_WORDS[ws[j + 1]]) { n *= SCALE_WORDS[ws[j + 1]]; j++; }
    out.push(n);
  }
  return out;
}
function unaskedConditions(plan, question) {
  const out = [];
  if (!plan || !Array.isArray(plan.having) || !plan.having.length) return out;
  const q = String(question || "");
  const nums = new Set();
  for (const m of q.matchAll(new RegExp(`(-?\\d[\\d,]*(?:\\.\\d+)?)\\s*(?:(${SIZES})(?![a-z]))?`, "gi"))) {
    const n = Number(m[1].replace(/,/g, "")); if (!Number.isFinite(n)) continue;
    const u = String(m[2] || "").toLowerCase();
    for (const x of [n, n / 100, n * 100, n * (SCALE[u] || 1)]) nums.add(Math.round(x * 1e6) / 1e6);
  }
  for (const n of numbersInWords(q)) for (const x of [n, n / 100, n * 100]) nums.add(Math.round(x * 1e6) / 1e6);
  plan.having = plan.having.filter(h => {
    if (!h || typeof h !== "object") return false;
    if (h.than) return true;
    const op = String(h.op || "").toLowerCase();
    if (/blank|zero/.test(op)) { if (ZERO_WORDS.test(q) || nums.has(0)) return true; out.push(`${h.measure} ${op}`); return false; }
    const v = Number(h.value);
    if (!Number.isFinite(v)) return true;
    if (nums.has(Math.round(v * 1e6) / 1e6)) return true;
    if (v === 0 && (ZERO_WORDS.test(q) || nums.has(0))) return true;
    // (2.2.59, full review 24 Dec 2026: "customers over their credit limit" listed everyone) past a limit is more than 100% of it
    // ("not over their limit" is written "at most their limit" by plainComparisons)
    const LIMIT = "\\s+(?:their|the|its|his|her|our)?\\s*(?:own\\s+)?(?:credit\\s+)?limits?\\b", onLimit = (v === 1 || v === 100) && /utili[sz]|\blimit\b.*%/i.test(String(h.measure));
    if (onLimit && /^<=?$/.test(op) && new RegExp(`\\b(?:at\\s+most|within|under|below|up\\s+to)${LIMIT}`, "i").test(q)) { h.value = 1; return true; }   // (a % is stored as a fraction: 100 would be 10,000%)
    if (onLimit && /^>=?$/.test(op) && !new RegExp(`\\b(?:at\\s+most|within|under|below|up\\s+to)${LIMIT}|\\b(?:not|never|no|cannot)\\b|n['’]t\\b`, "i").test(q) && /\b(?:over|above|beyond|past|exceed(?:s|ed|ing)?|cross(?:ed|ing)?|more\s+than)\s+(?:their|the|its|his|her|our)?\s*(?:own\s+)?(?:credit\s+)?limits?\b/i.test(q)) { h.value = 1; return true; }
    out.push(`${h.measure} ${op} ${v}`);
    return false;
  });
  if (!plan.having.length) delete plan.having;
  return out;
}

// (2.2.56, study questions: "which salesmen are below target" listed everyone: the AI's "< 100" was dropped, the question has no
// number) a target is a number everyone knows: below it is under 100% of it, met is 100% or more.
// (review: a first version looked for "below" or "met" anywhere, and read "not below", "never missed", "half of" and "client hit"
// the wrong way round) so the WHOLE question must be one of these plain forms; any other is left as it was:
//   [show me] which|who|<list> [that|who] [are] below | missed | did not meet | met | exceeded [the|their] [sales|monthly] target [period or place]
const T_LEAD = "(?:(?:please\\s+)?(?:show|list|give|tell|find|name)(?:\\s+me)?\\s+)?(?:all\\s+)?(?:the\\s+)?(which|what|who|any)?\\s*((?:[a-z]+\\s+){0,2}?)(?:(?:that|who|which)\\s+)?";
const T_REACH = "(?:meet|met|achieved?|reach(?:ed)?|hit|cross(?:ed)?|ma[dk]e)";
const T_UNDER = `(?:(?:are|is|was|were)\\s+)?(?:(?:still|currently)\\s+)?(?:below|under|behind|short\\s+of)|(?:have\\s+|has\\s+|had\\s+)?(?:missed|miss|missing)|(?:(?:did|do|does|have|has|had)\\s+not|(?:did|do|does|have|has|had)n['’]?t)\\s+(?:yet\\s+)?${T_REACH}|(?:have\\s+|has\\s+)?fail(?:ed)?\\s+to\\s+${T_REACH}`;
const T_ON = "(?:have\\s+|has\\s+|had\\s+)?(?:already\\s+)?(?:met|achieved|reached|hit|crossed|exceeded|beat|beaten|surpassed|passed)|(?:are|is|was|were)\\s+(?:above|over)";
const T_TARGET = "\\s+(?:(?:the|their|his|her|its|our)\\s+)?(?:(?:sales|monthly|month|yearly)\\s+){0,2}targets?";
const T_TAIL = "((?:\\s+(?:this|last|in|for|during|so\\s+far|today|yesterday)\\b[a-z0-9\\s]{0,40})?)\\s*[?.!]*\\s*$";
const TARGET_FORM = new RegExp(`^\\s*${T_LEAD}(?:(${T_UNDER})|(${T_ON}))${T_TARGET}${T_TAIL}`, "i");
function targetCondition(plan, question, isPercentFigure, isList = () => true) {
  if (!plan || !Array.isArray(plan.measures) || !Array.isArray(plan.groupBy) || !plan.groupBy.length || plan.compare || plan.datePoint) return null;
  const f = String(question || "").replace(/\s+/g, " ").match(TARGET_FORM);
  if (!f || /\b(?:and|or|but|not|no|none|never|every|each|any|all|first|only|vs|versus|compared|than|target|by)\b/i.test(f[5] || "")) return null;
  const words = String(f[2] || "").trim();
  if (words ? !isList(words) : !/^(?:who|which)$/i.test(f[1] || "")) return null;
  const m = plan.measures.find(x => typeof x === "string" && /achiev|attain/i.test(x) && isPercentFigure(x)), under = Boolean(f[3]);
  if (!m) return null;
  plan.having = [...(Array.isArray(plan.having) ? plan.having : []).filter(h => h && h.measure !== m), { measure: m, op: under ? "<" : ">=", value: 1 }];
  plan.notes = [...(Array.isArray(plan.notes) ? plan.notes : []).filter(x => !/^A condition your question doesn't state/.test(String(x))), `Only those ${under ? "under 100%" : "at 100% or more"} of their target are shown${under ? "; anyone with no result recorded against a target is not in this list" : ""}.`];
  return `${m} ${under ? "<" : ">="} 100%`;
}
module.exports = { SCALE, plainComparisons, targetCondition, valueCondition, planCarries, conditionValue, percentConditions, unaskedConditions };
