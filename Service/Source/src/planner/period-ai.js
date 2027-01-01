"use strict";
// (3 Dec 2026, owner approved) The generic period reader. Periods are read by code first (relative-periods.js:
// exact and instant). Only when the question has period words the rules can't read ("first 10 days of November",
// "since 15 March", "the week before last", "q1 to q3 2026") are those words, and nothing else, given to the AI
// with today's date, the report's data range and its week rule. The AI writes a small closed structure (SCHEMA);
// code turns it into dates with the rules' own calendar helpers and checks it against the words before anything
// runs. Only checked dates leave this file: the question's text never becomes code or DAX, no data or member
// values are sent. Anything that doesn't pass is refused (said as "can't read", or asked back with buttons).
//
// The structure: { periods: [{ from: point, to?: point }] (1 or 2), confidence: "sure" | "unsure" }
//   point = { unit: day|week|month|quarter|half|year, year, n }  (day: { unit: "day", date: "YYYY-MM-DD" })
//         | { relative: this|last|before_last, unit, count?, complete? }   (counted from the latest data date)
const relativePeriods = require("./relative-periods");
const { askOllama } = require("./ollama");
const { log } = require("../logging/logger");

const UNITS = ["day", "week", "month", "quarter", "half", "year"];
const POINT = {
  type: "object",
  properties: {
    relative: { type: "string", enum: ["this", "last", "before_last"] },
    unit: { type: "string", enum: UNITS },
    count: { type: "integer", minimum: 1, maximum: 366 },
    complete: { type: "boolean" },
    year: { type: "integer", minimum: 1990, maximum: 2100 },
    n: { type: "integer", minimum: 1, maximum: 53 },
    date: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" }
  },
  required: ["unit"],
  additionalProperties: false
};
const SCHEMA = {
  type: "object",
  properties: {
    periods: { type: "array", minItems: 1, maxItems: 2, items: { type: "object", properties: { from: POINT, to: POINT }, required: ["from"], additionalProperties: false } },
    confidence: { type: "string", enum: ["sure", "unsure"] }
  },
  required: ["periods", "confidence"],
  additionalProperties: false
};
const MIN_LEFT_MS = 8000;        // (as the plan re-ask: no AI call with less than 8 s of the request left)
const TIMEOUT_MS = 30000;

// ---------------------------------------------------------------- the period words in a question
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_TOKEN = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/;
const UNIT_TOKEN = /^(days?|weeks?|wks?|fortnights?|months?|quarters?|qtrs?|half|halves|years?|yrs?|h[12]|q[1-4]|ytd|mtd|qtd|wtd)$/;
const QUAL = new Set(["this", "current", "last", "past", "previous", "prior", "recent", "trailing", "latest", "first", "second", "third", "fourth", "1st", "2nd", "3rd", "4th",
  "final", "complete", "completed", "full", "whole", "entire", "before", "after", "since", "ago", "same", "so", "far", "till", "until", "upto", "up", "through", "thru", "between",
  "from", "beginning", "start", "end", "middle", "mid", "rest", "period", "onwards", "now"]);
const GLUE = new Set(["of", "the", "in", "for", "during", "over", "within", "and", "to", "-", "vs", "versus", "compared", "with", "against", "on", "date", "a", "an", "s"]);
const NUMWORD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 };
const ORDWORD = { first: 1, second: 2, third: 3, fourth: 4 };
// ("by month", "each week", "which day", "month wise": a breakdown, not a period; "route 101", "top 5": a code or a count)
const BREAKDOWN_BEFORE = new Set(["by", "per", "each", "every", "which", "what"]);
const CODE_BEFORE = new Set(["route", "item", "customer", "code", "sku", "van", "salesman", "area", "depot", "outlet", "shop", "store", "no", "number", "id", "account", "top", "bottom", "best", "worst", "than", "above", "below", "under", "over", "least", "most", "aging", "ageing", "aged", "older", "overdue", "due", "within"]);
const LEAD_KEEP = new Set(["from", "since", "between", "before", "after", "till", "until", "upto", "up", "this", "current", "last", "past", "previous", "prior", "recent", "trailing", "latest", "first", "second", "third", "fourth", "1st", "2nd", "3rd", "4th", "final", "complete", "completed", "full", "whole", "entire", "same", "beginning", "start", "end", "middle", "mid", "rest"]);
// Period words the structure can't hold (days of the week, exclusions, times of day, the future), and "before X" /
// "after X" (the day itself in or out, easily read the wrong way): never sent to the AI ("the week before last" is)
const UNSUPPORTED = /\b(except|excluding|exclude[sd]?|without|not|other than|apart from|besides|but|outside|beyond|weekdays?|weekends?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|holidays?|ramadan|eid|mornings?|evenings?|nights?|hours?|shifts?|alternate|every|each|next|coming|upcoming|tomorrow|ago|before(?!\s+(?:the\s+)?(?:last|previous)\b)|after|prior to)\b/;

const dashes = s => String(s ?? "").replace(/[‐-―−]/g, "-");
// (matched on the text as written, each token lowercased by itself: lowercasing the whole text first can change its
// length, "İ" -> "i̇", and every position after it would be off)
function tokens(text) {
  const s = dashes(text);
  const out = [], re = /\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?|[a-z]+\d*|\d+(?:st|nd|rd|th)?|-/gi;
  let m;
  while ((m = re.exec(s))) out.push({ t: m[0].toLowerCase(), raw: m[0], s: m.index, e: m.index + m[0].length });
  return out;
}
function kindOf(tk, i) {
  const t = tk[i].t, prev = tk[i - 1]?.t || "", next = tk[i + 1]?.t || "";
  if (/^\d{4}-\d{2}-\d{2}$|^\d{1,2}[/.]\d{1,2}/.test(t)) return "date";
  if (MONTH_TOKEN.test(t)) return t === "may" && !/^(in|for|since|from|of|till|until|to|through|during|before|after|between|and|-)$/.test(prev) && !/^\d/.test(next) ? null : "month";
  if (UNIT_TOKEN.test(t)) return BREAKDOWN_BEFORE.has(prev) || next === "wise" ? null : "unit";
  if (/^\d+(st|nd|rd|th)?$/.test(t) || Object.hasOwn(NUMWORD, t)) return CODE_BEFORE.has(prev) ? null : "num";
  if (QUAL.has(t)) return "qual";
  if (GLUE.has(t)) return "glue";
  return null;
}
// The runs of period words in a text: [{ s, e, text, toks }] (only runs that name a period: a month or a date, or a
// unit with a word or number before it that places it: "last 3 complete months", "the week before last")
function periodRuns(text) {
  const src = dashes(text);
  const tk = tokens(src);
  const runs = [];
  let cur = [];
  const flush = () => {
    let r = cur; cur = [];
    while (r.length && (r[0].k === "glue" || (r[0].k === "qual" && !LEAD_KEEP.has(r[0].t)))) r = r.slice(1);
    while (r.length && (r[r.length - 1].k === "glue" || /^(from|since|between|till|until|upto|up|through|thru|same|period)$/.test(r[r.length - 1].t))) r = r.slice(0, -1);
    if (!r.length) return;
    const has = k => r.some(x => x.k === k);
    // (a unit placed by a word or number before it, or by "ago" / "before" after it; "q3", "h1", "ytd" place themselves)
    const placed = r.some((x, i) => x.k === "unit" && (/^(q[1-4]|h[12]|ytd|mtd|qtd|wtd)$/.test(x.t) || r.slice(0, i).some(y => y.k === "qual" || y.k === "num") || /^(ago|before|after)$/.test(r[i + 1]?.t || "")));
    // (the phrase is the run's own tokens as written: nothing else of the question goes to the AI)
    if (has("month") || has("date") || placed) runs.push({ s: r[0].s, e: r[r.length - 1].e, text: r.map(x => x.raw).join(" "), toks: r.map(x => x.t) });
  };
  tk.forEach((x, i) => {
    const k = kindOf(tk, i);
    if (!k) { flush(); return; }
    // (anything but spaces and punctuation between two tokens, a name in another script, ends the run: it is never
    // sent with the period words, nor taken out of the question with them)
    if (cur.length && /[^\s,.;:'"()!?]/.test(src.slice(cur[cur.length - 1].e, x.s))) flush();
    cur.push({ ...x, k });
  });
  flush();
  return runs;
}
// Period words the rules left in the question after reading a period: they read only part of it ("from 10 June
// 2025 onwards" read as 10 June alone, "from the 3rd to the 9th of August" as all of August). Not "so far",
// "till date" (the rules' periods already run to the latest data date), unless the period read ends before it.
function leftoverWords(rel, anchor) {
  if (!rel || rel.unread || rel.implied || !Array.isArray(rel.periods) || !rel.periods.length) return false;
  const text = String(rel.cleaned || "");
  // (only words that name a time: a month, a date, a number; "for the entire year" left beside "this month vs last
  // month" is a contradiction the later checks ask about, not a period to read)
  if (periodRuns(text).some(r => r.toks.some(t => MONTH_TOKEN.test(t) || /^\d/.test(t) || Object.hasOwn(NUMWORD, t)))) return true;
  const t = ` ${tokens(text).map(x => x.t).join(" ")} `;
  if (/ (since|onwards|ago) | \d{1,2}(st|nd|rd|th) /.test(t)) return true;
  return Boolean(anchor) && / (until|till|upto|up to) (now|today) /.test(t) && rel.periods.every(p => p.to < anchor);
}
// What to give the AI for a question: null (nothing to read), or { phrase, cleaned, unsupported }.
//   rel: what the rules read (null: nothing); only asked when rel says words weren't read, when the rules read part
//   and left period words (leftoverWords), or when the rules read nothing and the question still has period words.
//   figureFree: the question without its figures' names (a figure named "Days Since Last Visit" is no period).
// a run that is an age ("> 90 days", "over 90 days overdue", "61-90 days bucket"), not a period of the calendar
const AGE_BEFORE = /(?:[<>]=?|≥|≤|\b(?:more|older|greater|longer|less|fewer|younger|shorter)\s+than|\b(?:above|beyond|under|below|at\s+least|at\s+most|upto|up\s+to|exceeding|exceeds?|over)(?:\s+the)?)\s*$/i;
const AGE_WORDS = /\b(?:bucket|buckets|ageing|aging|aged|age|overdue|outstanding|receivables?|debtors?|due|dues|unpaid|old|older|credit)\b/i;
function ageRun(q, r) {
  if (!r || r.s < 0) return false;
  const words = r.toks.filter(t => t !== "-");
  // only a number of days / weeks / months ("90 days", "61-90 days", "3 months"), never a named period ("last 90 days")
  // (2.2.55: "debts older than three months", "unpaid for more than two months": the number in words, "ago" after it)
  // ("than two months ago": the number before the run belongs to it)
  const lead = (q.slice(Math.max(0, r.s - 40), r.s).match(/\b([a-z]+|\d{1,4})\s*$/i) || [])[1] || "", counted = Object.hasOwn(NUMWORD, lead.toLowerCase()) || /^\d+$/.test(lead);
  const front = q.slice(Math.max(0, r.s - 40), r.s).replace(counted ? /\b(?:[a-z]+|\d{1,4})\s*$/i : /$^/, "");
  if (words.length > 1 && words[words.length - 1] === "ago" && AGE_BEFORE.test(front)) words.pop();
  if (!words.length || !/^(?:days?|weeks?|months?|d)$/.test(words[words.length - 1]) || !words.slice(0, -1).every(t => /^\d{1,4}\+?$/.test(t) || Object.hasOwn(NUMWORD, t))) return false;
  const before = front, after = q.slice(r.e, r.e + 30);
  if (/\b(?:last|past|previous|prior|next|recent|trailing|first|final|these|those|this)\s*$/i.test(before)) return false;
  if (AGE_BEFORE.test(before) || /^\s*(?:\+|plus|and\s+(?:above|over|more|older)|or\s+(?:more|older|above|over)|old\b|overdue|past\s+due)/i.test(after)) return true;
  return AGE_WORDS.test(q);
}
function periodWords(question, rel, { figureFree = null, anchor = null } = {}) {
  if (rel && !rel.unread && !leftoverWords(rel, anchor)) return null;
  const q = String(question || "");
  const free = figureFree == null ? null : ` ${String(figureFree).toLowerCase().replace(/[^a-z0-9%]+/g, " ")} `;
  let runs = periodRuns(q).filter(r => !free || free.includes(` ${r.toks.filter(t => t !== "-").join(" ")} `) || r.toks.some(t => /^\d/.test(t)));
  // (22 Dec 2026, live: "customers whose outstanding fall in bucket > 90 days" was refused as a period it couldn't read)
  // an AGE is not a period: "> 90 days", "older than 90 days", "61-90 days" with ageing words (bucket, ageing, overdue,
  // outstanding, due, old) say how long something has been open; the report's own lists (an ageing bucket) answer it
  runs = runs.filter(r => !ageRun(q, r));
  // (2.2.55) a part of the working day is no period: "stock left at the end of the day" is the closing stock
  // ("in one day", "in a single month": how much in each, no period)
  runs = runs.filter(r => !/^(?:one|single) (?:day|week|month|year)$/i.test(r.text.replace(/\s+/g, " ").trim()));
  runs = runs.filter(r => !/^(?:the )?(?:start|beginning|end) of (?:the |each |every |a )?(?:working )?day$/i.test(r.text.replace(/\s+/g, " ").trim()));
  if (!runs.length && !rel?.unread) return null;
  if (!runs.length) runs = [{ s: -1, e: -1, text: rel.unread, toks: tokens(rel.unread).map(x => x.t) }];
  const phrase = runs.map(r => r.text.replace(/\s+/g, " ").trim()).join(" ");
  // the question without them (and the word that only introduced them: "sales in the first 10 days of November by route")
  let cleaned = q;
  for (const r of [...runs].reverse()) {
    if (r.s < 0) continue;
    const before = cleaned.slice(0, r.s).replace(/\b(?:in|for|during|over|of|from|on|at)\s+(?:the\s+)?$/i, "").replace(/\bthe\s+$/i, "");
    cleaned = `${before} ${cleaned.slice(r.e)}`;
  }
  cleaned = cleaned.replace(/\s+/g, " ").replace(/\b(in|for|during|of|over|and|from|to|the|on|vs|versus|compared\s+(?:to|with)|against)\s*([?.!]*)\s*$/i, "$2").replace(/\s+([?.!])/g, "$1").trim();
  if (runs.every(r => r.s < 0)) cleaned = String(rel?.cleaned ?? cleaned);
  // (the two words before each run too: "excluding last week", "not since march")
  const before2 = r => (r.s >= 0 ? q.slice(Math.max(0, r.s - 30), r.s).toLowerCase().split(/[^a-z]+/).filter(Boolean).slice(-2).join(" ") : "");
  const said = ` ${phrase.toLowerCase()} ${String(rel?.unread || "").toLowerCase()} `;
  const unsupported = UNSUPPORTED.test(said) || runs.some(r => UNSUPPORTED.test(` ${before2(r)} `))
    // ("week -1" is a minus sign, never week 1; "week 123" is no week: said as not read, never sent)
    || /\b(?:weeks?|wks?|days?|months?|quarters?|years?|w|last|past|first|previous|prior|recent|trailing|next|final)\s*-\s*\d/.test(dashes(said)) || /\b(?:weeks?|wks?|w)\s*(?:no\s*|number\s*)?0*(?:[6-9]\d|5[4-9]|\d{3,})\b/.test(said)
    // (a number no period has: "first 99999999999999999999999 days of March"; years stay)
    || (said.match(/\d+/g) || []).some(n => n.length > 4 || (Number(n) > 366 && !(Number(n) >= 1990 && Number(n) <= 2100)));
  return { phrase, cleaned, unsupported };
}

// ---------------------------------------------------------------- the prompt (period words, dates, week rule only)
function weekRule(cal) {
  const L = cal && (cal.weekNames || cal.week);
  if (!Array.isArray(L) || !L.length) return null;
  const firsts = L.filter(w => /^week 0*1 \d{4}$/i.test(relativePeriods.weekKey(w.label)));
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const full = L.find((w, i) => i > 0 && i < L.length - 1);
  const start = full ? days[new Date(`${full.from}T00:00:00Z`).getUTCDay()] : null;
  const holds = firsts.length && firsts.every(w => w.from.slice(5) === "01-01") ? "week 1 holds 1 January" : null;
  return [holds, start ? `weeks start on ${start}` : null].filter(Boolean).join(", ") || "the report's own week numbers";
}
function promptFor(phrase, { anchor, first, today, calendar }) {
  const Y = Number(anchor.slice(0, 4));
  const wr = weekRule(calendar);
  const units = wr ? UNITS : UNITS.filter(u => u !== "week");
  const sys = [
    "You turn the words of a time period into JSON. Write only the JSON.",
    `Today is ${today}. The report's data runs from ${first || "?"} to ${anchor} (the latest data date). This year = ${Y}, last year = ${Y - 1}.`,
    wr ? `Weeks are the report's own week numbers: ${wr}.` : "The report has no week numbers.",
    `Units: ${units.join(", ")}. A half is 6 months: half 1 = January to June, half 2 = July to December.`,
    "The JSON: {\"periods\":[{\"from\":POINT,\"to\":POINT}],\"confidence\":\"sure\"}. Leave out \"to\" when the period is one POINT.",
    "POINT is a named period {\"unit\":U,\"year\":Y,\"n\":N} (N = the week, month, quarter or half number; a year has no N), a day {\"unit\":\"day\",\"date\":\"YYYY-MM-DD\"},",
    "or counted back from the latest data date: {\"relative\":\"this\",\"unit\":U} = the U holding the latest data date; {\"relative\":\"last\",\"unit\":U} = the U before it;",
    "{\"relative\":\"last\",\"unit\":U,\"count\":C,\"complete\":true} = the C whole Us before this one (\"complete\":false = the last C Us including this one); {\"relative\":\"before_last\",\"unit\":U} = the U before last.",
    "\"since X\", \"from X onwards\", \"from X till now\": \"to\" is {\"relative\":\"this\",\"unit\":\"day\"}. \"X to Y\": \"from\" X, \"to\" Y.",
    `No year written: ${Y}; ${Y - 1} only when that date in ${Y} comes after ${anchor}. Two items in "periods" only when two periods are compared ("vs").`,
    "\"confidence\":\"unsure\" when the words can mean different periods (then up to two readings, one per item)."
  ].join("\n");
  // (examples as earlier turns: the small model follows them more closely than described rules; a year not written is
  // the latest one started, as the rules read it)
  const P = (from, to) => JSON.stringify({ periods: [to ? { from, to } : { from }], confidence: "sure" });
  const y1 = Y - 1, yr = (m, d = 1) => (`${Y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` <= anchor ? Y : y1);
  const examples = [
    ["Q2 " + y1, P({ unit: "quarter", year: y1, n: 2 })],
    [`from week 5 to week 9 ${y1}`, wr ? P({ unit: "week", year: y1, n: 5 }, { unit: "week", year: y1, n: 9 }) : null],
    ["since 2 Feb", P({ unit: "day", date: `${yr(2, 2)}-02-02` }, { relative: "this", unit: "day" })],
    ["past 2 full quarters", P({ relative: "last", unit: "quarter", count: 2, complete: true })],
    ["the year before last", P({ relative: "before_last", unit: "year" })],
    ["last month", P({ relative: "last", unit: "month" })],
    ["first 5 days of March", P({ unit: "day", date: `${yr(3)}-03-01` }, { unit: "day", date: `${yr(3)}-03-05` })],
    [`second half of ${y1}`, P({ unit: "half", year: y1, n: 2 })],
    ["Feb to Apr", P({ unit: "month", year: yr(4), n: 2 }, { unit: "month", year: yr(4), n: 4 })],
    ["this quarter so far", P({ relative: "this", unit: "quarter" })],
    [`from 3 Jan ${y1} till now`, P({ unit: "day", date: `${y1}-01-03` }, { relative: "this", unit: "day" })],
    [`Q1 ${y1} vs Q1 ${Y}`, JSON.stringify({ periods: [{ from: { unit: "quarter", year: y1, n: 1 } }, { from: { unit: "quarter", year: Y, n: 1 } }], confidence: "sure" })]
  ].filter(([, a]) => a);
  const turns = examples.flatMap(([w, a]) => [{ role: "user", content: `Words: "${w}"` }, { role: "assistant", content: a }]);
  // (words that count back and name no month or year: said, so the small model uses "relative")
  const W = wordFacts(phrase);
  const hint = (W.lastWord || W.beforeLast) && !W.months.length && !W.yearWritten && !W.lastYear ? ` (these words count back from ${anchor}: use "relative")` : "";
  return [{ role: "system", content: sys }, ...turns, { role: "user", content: `Words: "${String(phrase).replace(/["\\]/g, " ").slice(0, 160)}"${hint}` }];
}

// ---------------------------------------------------------------- the check
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const realDate = s => ISO.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const monthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const lastDayOf = s => monthEnd(Number(s.slice(0, 4)), Number(s.slice(5, 7)));
const MAX_N = { week: 53, month: 12, quarter: 4, half: 2 };
const fail = reason => ({ ok: false, reason });

// one point of the structure, as its keys say; null when the keys don't make one point
function pointOf(x) {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const keys = Object.keys(x);
  if (!UNITS.includes(x.unit)) return null;
  if ("relative" in x) {
    if (keys.some(k => !["relative", "unit", "count", "complete"].includes(k))) return null;
    if (!["this", "last", "before_last"].includes(x.relative)) return null;
    const count = x.count == null ? 1 : x.count;
    if (!Number.isInteger(count) || count < 1 || count > 366 || ("complete" in x && typeof x.complete !== "boolean")) return null;
    if (x.relative !== "last" && count !== 1) return null;
    return { rel: x.relative, unit: x.unit, count, complete: x.complete === true };
  }
  if (keys.some(k => !["unit", "year", "n", "date"].includes(k))) return null;
  if (x.unit === "day") return keys.length === 2 && typeof x.date === "string" && realDate(x.date) ? { unit: "day", date: x.date, year: Number(x.date.slice(0, 4)) } : null;
  if (!Number.isInteger(x.year) || x.year < 1990 || x.year > 2100 || "date" in x) return null;
  if (x.unit === "year") return "n" in x ? null : { unit: "year", year: x.year };
  if (!Number.isInteger(x.n) || x.n < 1 || x.n > MAX_N[x.unit]) return null;
  return { unit: x.unit, year: x.year, n: x.n };
}

// A point as dates, with the rules' own calendar (E = relative-periods engine): { from, to } or { missing }
function spanOf(pt, E, A) {
  const half = (y, h) => {
    const a = E.named("month", y, h === 1 ? 1 : 7, "9999-12-31"), b = E.named("month", y, h === 1 ? 6 : 12, "9999-12-31");
    return a && b ? { from: a.from, to: b.to } : null;
  };
  const halfOf = d => (Number(d.slice(5, 7)) <= 6 ? 1 : 2);
  if (pt.rel) {
    const u = pt.unit;
    if (u === "half") {
      const y = Number(A.slice(0, 4)), h = halfOf(A);
      const back = k => { let yy = y, hh = h; for (let i = 0; i < k; i++) { if (hh === 1) { hh = 2; yy--; } else hh = 1; } return half(yy, hh); };
      if (pt.rel === "this") { const s = back(0); return { from: s.from, to: A }; }
      if (pt.rel === "before_last") return back(2);
      if (pt.count === 1) return back(1);
      if (pt.complete) return { from: back(pt.count).from, to: back(1).to };
      return { from: back(pt.count - 1).from, to: A };
    }
    if (u === "day") {
      if (pt.rel === "this") return { from: A, to: A };
      if (pt.rel === "before_last") return { from: addDays(A, -2), to: addDays(A, -2) };
      if (pt.complete || pt.count === 1) return { from: addDays(A, -pt.count), to: addDays(A, -1) };
      return { from: addDays(A, -(pt.count - 1)), to: A };
    }
    const cur = E.current(u, A);
    if (pt.rel === "this") return { from: cur.from, to: cur.to };
    const last = E.previousOf(cur);
    if (pt.rel === "before_last") { const p = E.previousOf(last); return { from: p.from, to: p.to }; }
    if (pt.count === 1) return { from: last.from, to: last.to };
    if (pt.complete) { let p = last; for (let i = 1; i < pt.count; i++) p = E.previousOf(p); return { from: p.from, to: last.to }; }
    const r = E.rolling(pt.count, u, A);
    return { from: r.from, to: r.to };
  }
  const BIG = "9999-12-31";   // (whole periods here; cut at the latest data date afterwards)
  if (pt.unit === "day") return { from: pt.date, to: pt.date };
  if (pt.unit === "half") return half(pt.year, pt.n) || { missing: `half ${pt.n} of ${pt.year}` };
  const p = pt.unit === "year" ? E.named("year", pt.year, 0, BIG) : E.named(pt.unit, pt.year, pt.n, BIG);
  return p ? { from: p.from, to: p.to } : { missing: pt.unit === "week" ? `week ${pt.n} of ${pt.year}` : `${pt.unit} ${pt.n} of ${pt.year}` };
}

// The words of a point and of a period, made from the structure (never copied from the question)
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function pointWords(pt) {
  if (pt.rel === "this") return pt.unit === "day" ? "latest day" : `this ${pt.unit} so far`;
  if (pt.rel === "before_last") return `the ${pt.unit} before last`;
  if (pt.rel === "last") return pt.count === 1 ? `last ${pt.unit}` : `last ${pt.count}${pt.complete ? " complete" : ""} ${pt.unit === "half" ? "halves" : `${pt.unit}s`}`;
  if (pt.unit === "day") return `${Number(pt.date.slice(8))} ${MON[Number(pt.date.slice(5, 7)) - 1]} ${pt.date.slice(0, 4)}`;
  if (pt.unit === "week") return `week ${pt.n} ${pt.year}`;
  if (pt.unit === "month") return `${MON[pt.n - 1]} ${pt.year}`;
  if (pt.unit === "quarter") return `Q${pt.n} ${pt.year}`;
  if (pt.unit === "half") return `${pt.n === 1 ? "first" : "second"} half ${pt.year}`;
  return String(pt.year);
}
function periodWordsOf(from, to) {
  if (!to) return pointWords(from);
  if (to.rel === "this" && to.unit === "day") return `since ${pointWords(from)}`;
  const a = pointWords(from), b = pointWords(to);
  const ya = (a.match(/ (\d{4})$/) || [])[1], yb = (b.match(/ (\d{4})$/) || [])[1];
  return ya && ya === yb ? `${a.replace(/ \d{4}$/, "")} – ${b}` : `${a} – ${b}`;
}

// The numbers the words give ("15th" 15, "three" 3, "first" 1, "q3" 3, "2026"), and what else they say
function wordFacts(phrase) {
  const nums = [], months = [];
  const tk = tokens(phrase).map(x => x.t);
  for (const t of tk) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) nums.push(...t.split("-").map(Number));
    else if (/^\d{1,2}[/.]\d{1,2}/.test(t)) t.split(/[/.]/).forEach(x => nums.push(x.length === 2 && Number(x) > 31 ? 2000 + Number(x) : Number(x)));
    else if (/^\d+(st|nd|rd|th)?$/.test(t)) nums.push(parseInt(t, 10));
    else if (Object.hasOwn(NUMWORD, t)) nums.push(NUMWORD[t]);
    else if (Object.hasOwn(ORDWORD, t)) nums.push(ORDWORD[t]);
    else if (/^[qh][1-4]$/.test(t)) nums.push(Number(t[1]));
    if (MONTH_TOKEN.test(t)) months.push(MONTHS.indexOf(t.slice(0, 3)) + 1);
  }
  const w = ` ${tk.join(" ")} `;
  const has = re => re.test(w);
  const units = new Set();
  if (has(/ (days?|date) /) || tk.some(t => /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[/.]\d{1,2}/.test(t)) || tk.some((t, i) => /^\d{1,2}(st|nd|rd|th)?$/.test(t) && (MONTH_TOKEN.test(tk[i + 1] || "") || MONTH_TOKEN.test(tk[i - 1] || "") || /^of$/.test(tk[i + 1] || "") && MONTH_TOKEN.test(tk[i + 2] || "")))) units.add("day");
  if (has(/ (weeks?|wks?|fortnights?) /)) units.add("week");
  if (has(/ (months?|mtd) /) || months.length) units.add("month");
  if (has(/ (quarters?|qtrs?|q[1-4]|qtd) /)) units.add("quarter");
  if (has(/ (half|halves|h[12]) /)) units.add("half");
  if (has(/ (years?|yrs?|ytd) /) || tk.some(t => /^(19|20)\d{2}$/.test(t))) units.add("year");
  // counts: "3 complete months", "10 days", "two weeks"
  const counts = [];
  tk.forEach((t, i) => {
    const n = /^\d+$/.test(t) ? Number(t) : Object.hasOwn(NUMWORD, t) ? NUMWORD[t] : 0;
    if (!n) return;
    const u = /^(complete|completed|full|whole|entire)$/.test(tk[i + 1] || "") ? tk[i + 2] : tk[i + 1];
    const m = String(u || "").match(/^(day|week|month|quarter|year)s?$|^(half|halves)$/);
    if (m) counts.push({ n, unit: m[1] || "half" });
  });
  // the years written, and the order of what names the start and the end ("15 March to 20 April": days 15, 20;
  // months 3, 4), counts and years left out
  const years = [], seqNums = [];
  tk.forEach((t, i) => {
    if (/^(19|20)\d{2}$/.test(t)) years.push(Number(t));
    else if (/^\d{4}-\d{2}-\d{2}$/.test(t)) years.push(Number(t.slice(0, 4)));
    else if (/^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(t)) { const y = t.split(/[/.]/)[2]; years.push(y.length === 2 ? 2000 + Number(y) : Number(y)); }
    const n = /^\d{1,2}(st|nd|rd|th)?$/.test(t) ? parseInt(t, 10) : Object.hasOwn(ORDWORD, t) ? ORDWORD[t] : /^[qh][1-4]$/.test(t) ? Number(t[1]) : 0;
    const nextWord = /^(complete|completed|full|whole|entire)$/.test(tk[i + 1] || "") ? tk[i + 2] : tk[i + 1];
    if (n && !(/^\d+$/.test(t) && /^(days?|weeks?|months?|quarters?|years?|halves)$/.test(nextWord || ""))) seqNums.push(n);
  });
  return {
    years, seqNums, counts, nums, months, units, yearWritten: tk.some(t => /^(19|20)\d{2}$/.test(t)) || tk.some(t => /^\d{4}-\d{2}-\d{2}$/.test(t)),
    thisYear: has(/ (this|current) (years?|yr) | ytd /), lastYear: has(/ (last|previous|prior) (years?|yr) /),
    thisWord: has(/ (this|current|so far|to date|till date|till now|until now|ytd|mtd|qtd|wtd|latest|now) /),
    lastWord: has(/ (last|past|previous|prior|recent|trailing|ago) /),
    beforeLast: has(/ before (the )?(last|previous) /),
    completeWord: has(/ (complete|completed|full|whole|entire) /),
    openEnd: has(/ (since|onwards|so far|to date|till date|till now|until now|up to now|till today|until today) /) || (has(/ from /) && !has(/ (to|till|until|through|thru|upto|and|-) /)),
    compareWord: has(/ (vs|versus|compar\w*|against|than) | same (period|time|days|dates) /),
    rangeWord: has(/ (to|till|until|through|thru|-) /),
    sameLastYear: has(/ same (period|time|days|dates)( of)? (last|previous|prior) year /)
  };
}

// The AI's reply, checked; { ok: true, readings: [{ periods, compare }] } or { ok: false, reason, swapped? }
function checkReading(raw, { phrase, anchor: A, first, today, calendar }) {
  let obj;
  try { obj = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return fail("malformed"); }
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || Object.keys(obj).some(k => !["periods", "confidence"].includes(k))) return fail("malformed");
  if (!["sure", "unsure"].includes(obj.confidence) || !Array.isArray(obj.periods) || obj.periods.length < 1 || obj.periods.length > 2) return fail("malformed");
  const items = [];
  for (const it of obj.periods) {
    if (!it || typeof it !== "object" || Array.isArray(it) || Object.keys(it).some(k => !["from", "to"].includes(k))) return fail("malformed");
    const from = pointOf(it.from), to = it.to == null ? null : pointOf(it.to);
    if (!from || (it.to != null && !to)) return fail("malformed");
    items.push({ from, to });
  }
  const unsure = obj.confidence === "unsure";
  let askBack = false;
  const W = wordFacts(phrase);
  // (the small model's ways of writing what the words say, taken as the structure it means: "Q1 to Q3" written as two
  // named periods is the range from the first to the second; "since 15 March" ending on today's date, or any day from
  // the latest data date on, ends at the latest data date. Both still go through every check below.)
  if (items.length === 2 && !W.compareWord && W.rangeWord && items.every(x => !x.to && !x.from.rel) && items[0].from.unit === items[1].from.unit) items.splice(0, 2, { from: items[0].from, to: items[1].from });
  for (const x of items) if (W.openEnd && x.to && !x.to.rel && x.to.unit === "day" && x.to.date >= A) x.to = { rel: "this", unit: "day", count: 1, complete: false };
  // ("since 15 March" written as the day alone: since says it runs on to the latest data date)
  if (W.openEnd && items.length === 1 && !items[0].to && !items[0].from.rel) items[0].to = { rel: "this", unit: "day", count: 1, complete: false };
  // two items: two periods compared, or (unsure, nothing compared) two readings to choose from
  const alternatives = items.length === 2 && unsure && !W.compareWord;
  if (items.length === 2 && !W.compareWord && !alternatives) return fail("two_periods_not_compared");
  if (items.length === 1 && W.compareWord) return fail("comparison_left_out");
  const E = relativePeriods.engine(calendar);
  const Y = Number(A.slice(0, 4)), T = Number(String(today).slice(0, 4));
  const groups = alternatives ? items.map(x => [x]) : [items];
  const readings = [];
  for (const group of groups) {
    const r = checkGroup(group, { W, E, A, Y, T, first });
    if (!r.ok) return r;
    readings.push(r.reading); if (r.ask) askBack = true;
  }
  return { ok: true, unsure: unsure || askBack, readings };
}
function checkGroup(items, { W, E, A, Y, T, first }) {
  const pts = items.flatMap(x => [x.from, x.to].filter(Boolean));
  // units: each one the structure uses is in the words; each week / quarter / half / day / month the words name is used
  const openEnd = p => p && p.rel === "this" && p.unit === "day";
  for (const p of pts) if (!W.units.has(p.unit) && !openEnd(p) && !(p.rel && p.unit === "day" && W.units.has("day"))) return fail(`unit_not_in_words:${p.unit}`);
  for (const u of ["week", "quarter", "half"]) if (W.units.has(u) && !pts.some(p => p.unit === u)) return fail(`unit_left_out:${u}`);
  if (W.units.has("day") && !pts.some(p => p.unit === "day" && !openEnd(p))) return fail("unit_left_out:day");
  if (W.units.has("month") && !pts.some(p => p.unit === "month" || (p.unit === "day" && !p.rel) || (p.rel && ["month", "day"].includes(p.unit)))) return fail("unit_left_out:month");
  // each month named is one of the structure's months
  const monthsUsed = new Set(pts.flatMap(p => (p.rel ? [] : p.unit === "month" ? [p.n] : p.unit === "day" ? [Number(p.date.slice(5, 7))] : [])));
  for (const m of W.months) if (!monthsUsed.has(m)) return fail("month_left_out");
  // counted-back points only with the words that say so
  for (const p of pts) {
    if (openEnd(p)) { if (!W.openEnd && !W.thisWord) return fail("open_end_not_in_words"); continue; }
    if (p.rel === "this" && !W.thisWord) return fail("this_not_in_words");
    if (p.rel === "last" && !W.lastWord) return fail("last_not_in_words");
    if (p.rel === "before_last" && !W.beforeLast) return fail("before_last_not_in_words");
    if (p.rel && p.complete && !W.completeWord) return fail("complete_not_in_words");
    if (p.rel === "last" && p.count > 1 && W.completeWord && !p.complete) return fail("complete_left_out");
    if (p.rel === "last" && W.beforeLast) return fail("before_last_left_out");
  }
  // numbers: every number the words give is used; none is used that the words don't give (or imply)
  const implied = new Set([Y, T, Y - 1, T - 1]);
  const used = [];
  const edgeDay = d => d === 1;
  const Ad = Number(A.slice(8)), Am = Number(A.slice(5, 7)), firstDate = String(first || "");
  for (const p of pts) {
    if (p.rel) { if (p.count > 1) { used.push(p.count); if (!W.nums.includes(p.count)) return fail("number_not_in_words"); } continue; }
    used.push(p.year);
    if (!W.nums.includes(p.year) && !implied.has(p.year)) return fail("number_not_in_words");
    if (p.unit === "day") {
      const m = Number(p.date.slice(5, 7)), d = Number(p.date.slice(8));
      used.push(m, d);
      const dataEdge = p.date === firstDate || p.date === A;
      if (!W.months.includes(m) && !W.nums.includes(m) && !dataEdge && !(m === Am) && !((m === 1 && d === 1) || (m === 12 && d === 31))) return fail("number_not_in_words");
      if (!W.nums.includes(d) && !edgeDay(d) && p.date !== lastDayOf(p.date) && !dataEdge && d !== Ad) return fail("number_not_in_words");
    } else if (p.unit !== "year") {
      used.push(p.n);
      if (p.unit === "month" ? !W.months.includes(p.n) && !W.nums.includes(p.n) : !W.nums.includes(p.n)) return fail("number_not_in_words");
    }
  }
  for (const n of W.nums) if (!used.includes(n)) return fail("number_left_out");
  // years: "this year" is the latest data year, "last year" the one before; none written: the latest one started
  const named = pts.filter(p => !p.rel);
  if (W.thisYear && !W.lastYear && named.some(p => p.year !== Y)) return fail("year_not_this_year");
  if (W.lastYear && !W.thisYear && !W.sameLastYear && named.some(p => p.year !== Y - 1)) return fail("year_not_last_year");
  if (W.lastYear && W.thisYear && named.some(p => p.year !== Y && p.year !== Y - 1)) return fail("year_not_asked");
  // A range of one unit ("15 March to 20 April", "Q1 to Q3 2026"): its start is the first thing named and its end the
  // last; with one year (or none) for both, the same year, or the year before for the start only when its number is
  // larger ("Nov to Feb", "week 50 to week 3 2026"), and then asked as buttons, never assumed; with two years written,
  // the first for the start and the last for the end
  const firstLast = arr => (arr.length ? [arr[0], arr[arr.length - 1]] : null);
  const ms = firstLast(W.months), ns = firstLast(W.seqNums), twoYears = new Set(W.years).size >= 2;
  let ask = false;
  const yearBefore = new Set();
  for (const it of items) {
    const f = it.from, t = it.to && !it.to.rel ? it.to : null;
    if (!t || f.rel) continue;
    let larger = false;
    if (f.unit === t.unit) {
      if (f.unit === "day") {
        const [fm, fd, tm, td] = [f.date.slice(5, 7), f.date.slice(8), t.date.slice(5, 7), t.date.slice(8)].map(Number);
        if (W.rangeWord && ((ms && (fm !== ms[0] || tm !== ms[1])) || (ns && (fd !== ns[0] || td !== ns[1])))) return fail("range_order");
        larger = fm * 100 + fd > tm * 100 + td;
      } else if (f.unit !== "year") {
        const seq = f.unit === "month" ? ms || ns : ns;
        if (W.rangeWord && seq && (f.n !== seq[0] || t.n !== seq[1])) return fail("range_order");
        larger = f.n > t.n;
      }
    }
    if (twoYears) { if (f.year !== W.years[0] || t.year !== W.years[W.years.length - 1]) return fail("range_years_order"); continue; }
    if (f.year === t.year) continue;   // (the start after the end in one year: offered the other way round, below)
    if (f.unit === t.unit && larger && f.year === t.year - 1) { ask = true; yearBefore.add(f); continue; }
    return fail("range_years_differ");
  }
  // every named point in a year the words give ("this year", "last year" and "same period last year" give theirs)
  const said = new Set([...W.years, ...(W.thisYear || W.sameLastYear ? [Y] : []), ...(W.lastYear ? [Y - 1] : [])]);
  if (said.size) for (const p of named) if (!said.has(p.year) && !(yearBefore.has(p) && said.has(p.year + 1))) return fail("year_not_written");
  // the dates
  const out = [];
  for (const it of items) {
    const a = spanOf(it.from, E, A);
    if (!a || a.missing) return fail(a ? `not_in_calendar:${a.missing}` : "not_in_calendar");
    let from = a.from, to = a.to;
    if (it.to) {
      const b = spanOf(it.to, E, A);
      if (!b || b.missing) return fail(b ? `not_in_calendar:${b.missing}` : "not_in_calendar");
      to = openEnd(it.to) ? A : b.to;
      if (b.to < a.from) return { ok: false, reason: "from_after_to", swapped: { from: b.from, to: a.to, words: periodWordsOf(it.to, it.from) } };
    }
    out.push({ from, to, words: periodWordsOf(it.from, it.to), it });
  }
  // a number before a unit is a count ("last 3 complete months", "first 10 days"): a counted-back point of that many
  // units, or a period that long (never "month 3")
  for (const { n, unit } of W.counts) {
    const long = o => {
      const days = Math.round((Date.parse(o.to) - Date.parse(o.from)) / 86400000) + 1;
      if (unit === "day") return days;
      if (unit === "week") return days / 7;
      const whole = o.from.slice(8) === "01" && o.to === lastDayOf(o.to);
      const months = (Number(o.to.slice(0, 4)) - Number(o.from.slice(0, 4))) * 12 + Number(o.to.slice(5, 7)) - Number(o.from.slice(5, 7)) + 1;
      return !whole ? -1 : unit === "month" ? months : unit === "quarter" ? months / 3 : unit === "half" ? months / 6 : months / 12;
    };
    if (!pts.some(p => p.rel && p.unit === unit && p.count === n) && !out.some(o => long(o) === n)) return fail("count_not_used");
  }
  // none written: the latest period that has started by the latest data date (a range: its end; its start the
  // same year or the one before)
  if (!W.yearWritten && !W.thisYear && !W.lastYear) {
    for (const o of out) {
      const last = o.it.to && !o.it.to.rel ? o.it.to : !o.it.from.rel ? o.it.from : null;
      if (last && o.it.to && !o.it.to.rel && !o.it.from.rel && (o.it.from.year > last.year || o.it.from.year < last.year - 1)) return fail("year_not_latest");
      if (last && last.unit !== "year") {
        const s = spanOf(last, E, A), next = spanOf({ ...last, ...(last.unit === "day" ? { date: `${last.year + 1}${last.date.slice(4)}` } : { year: last.year + 1 }) }, E, A);
        if (!s || s.missing || s.from > A || (next && !next.missing && next.from <= A)) return fail("year_not_latest");
      }
    }
  }
  if (W.sameLastYear && out.length === 2) {
    const [x, y] = [...out].sort((p, q) => (p.from < q.from ? -1 : 1));
    const back = d => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
    const near = (d, e) => d === e || (d.slice(5) === "02-29" && e.slice(5) === "02-28") || (e.slice(5) === "02-29" && d.slice(5) === "02-28");
    if (!near(x.from, back(y.from)) || !near(x.to, back(y.to))) return fail("same_period_not_a_year_earlier");
  }
  // the latest data date ends every period still running; one entirely outside the data is no period of the data
  const periods = [];
  for (const o of out) {
    if (o.from > A || (first && o.to < first)) return { ok: false, reason: "outside_data", outside: { from: o.from, to: o.to, words: o.words } };
    const end = o.to > A ? A : o.to;
    periods.push({ from: o.from, to: end, cut: end !== o.to, words: o.words });
  }
  // ("since 15 March", "from June", "so far": the newest period runs to the latest data date)
  if (W.openEnd && !periods.some(p => p.to === A)) return fail("open_end_not_to_latest");

  return { ok: true, reading: periods, ask };
}

// A checked reading as the rules' own result (relative-periods.js parse): { anchor, periods, compare, cleaned }
function asRel(reading, { anchor, cleaned, phrase }) {
  const range = relativePeriods.range;
  const periods = reading.map(p => {
    const label = `${range(p.from, p.to)} (${p.words.replace(new RegExp(` ${p.to.slice(0, 4)}$`), "")}${p.cut ? `, data to ${range(p.to, p.to)}` : ""})`;
    return { name: label, from: p.from, to: p.to, kind: "span", short: label, display: label, partial: p.cut, text: phrase, ai: true };
  });
  let compare = null;
  if (periods.length === 2) {
    const [x, y] = periods;
    const c = x.to <= y.to ? { from: x, to: y } : { from: y, to: x };
    compare = { ...c, basis: c.to.partial && c.from.partial ? "to date" : c.to.partial || c.from.partial ? "partial" : "full" };
  }
  return { anchor, periods, compare, cleaned, ai: true };
}
// Words the rules read exactly, for a button: "from 1 jan 2026 to 30 jun 2026", "on 15 mar 2026"
function asWords(p) {
  const w = d => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  return p.from === p.to ? `on ${w(p.from)}` : `from ${w(p.from)} to ${w(p.to)}`;
}

// Reads the period words with the AI and checks the reading. found: periodWords(...); ctx: { anchor, first, today,
// calendar, signal, rid, remainingMs, timeoutMs }. Returns { ok: true, rel } | { ok: false, reason, ask?, outside? }
//   ask: { answer, suggestions } (unsure readings, or a start after the end with the other way round offered)
async function readPeriod(found, ctx) {
  const t0 = Date.now();
  const { rid = "-", anchor, signal } = ctx;
  const done = (ok, reason, extra = {}) => { log(rid, "period_ai", { phrase: found.phrase, ok, reason, ms: Date.now() - t0 }); return { ok, reason, ...extra }; };
  if (!anchor || !ISO.test(anchor)) return done(false, "no_data_range");
  if (found.unsupported) return done(false, "words_not_supported");
  if (ctx.remainingMs != null && ctx.remainingMs < MIN_LEFT_MS) return done(false, "no_time");
  const today = ctx.today || relativePeriods.localToday();
  let raw;
  try {
    const timeoutMs = Math.max(1000, Math.min(ctx.timeoutMs || TIMEOUT_MS, ctx.remainingMs != null ? ctx.remainingMs - 5000 : TIMEOUT_MS));
    raw = await askOllama(promptFor(found.phrase, { anchor, first: ctx.first, today, calendar: ctx.calendar }), { timeoutMs, signal, json: true, schema: SCHEMA, numPredict: 160, rid, stage: "period_ai" });
  } catch (e) {
    if (signal?.aborted) throw e;
    return done(false, e.kind === "ollama_timeout" ? "timeout" : e.kind || "ai_error");
  }
  const r = checkReading(raw, { phrase: found.phrase, anchor, first: ctx.first, today, calendar: ctx.calendar });
  const rest = String(found.cleaned || "").replace(/[?.!\s]+$/, "").trim();
  const button = periods => ({ label: periods.map(p => asRel([p], { anchor, cleaned: "", phrase: "" }).periods[0].short).join(" vs "), question: `${rest} ${periods.map(asWords).join(" vs ")}`.trim() });
  if (!r.ok) {
    if (r.reason === "from_after_to") {
      const s = r.swapped, end = s.to > anchor ? anchor : s.to;
      const p = { from: s.from, to: end, cut: end !== s.to, words: s.words };
      return done(false, r.reason, { ask: { answer: `In "${found.phrase}" the start is after the end. Did you mean this?`, suggestions: s.from <= anchor ? [button([p])] : [] } });
    }
    if (r.reason === "outside_data") return done(false, r.reason, { outside: r.outside });
    return done(false, r.reason);
  }
  if (r.unsure) {
    const suggestions = r.readings.slice(0, 2).map(button);
    return done(false, "unsure", { ask: { answer: `"${found.phrase}" is ambiguous. Which dates did you mean?`, suggestions } });
  }
  return done(true, "checked", { rel: asRel(r.readings[0], { anchor, cleaned: found.cleaned, phrase: found.phrase }) });
}

module.exports = { ageRun, SCHEMA, periodWords, promptFor, checkReading, readPeriod };
