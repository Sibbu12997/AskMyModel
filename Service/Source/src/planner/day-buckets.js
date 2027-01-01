"use strict";
// Measures that split one figure into day ranges: "Aging 0-30 Days", "Aging 30-60 Days", ..., "Aging >120 Days"
// (the second report's receivables aging). Questions like "customers with aging > 120 days", "aging over 90 days by route",
// "aging less than 30 days" are read by code:
//   - the report's own range measures are found by their names (a family: the same words before the day
//     ranges, at least 3 ranges that follow on from each other, the last one open: ">120", "120+", "over 120");
//   - a condition on the days is matched to whole ranges: "> 120" is the >120 range; "> 90" is 90-120 plus
//     >120, added up by the query (a figure worked out at query time; nothing is added to the model);
//     "< 60" is 0-30 plus 30-60; "between 30 and 90" is 30-60 plus 60-90;
//   - a number that falls inside a range ("> 100") can't be worked out from whole ranges: the question is
//     asked back with the nearest ones, never rounded silently;
//   - "customers / clients / routes who ..." lists them, those with a balance in that range, largest first.
// The ranges mean what the report's measures mean ("30-60" is the report's own definition, e.g. 30-59 days).
const RANGE = /^(.*?)[\s_:-]*(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})\s*(?:days?|d)?\s*$/i;
const ABOVE = /^(.*?)[\s_:-]*(?:(?:>|>=|≥|over|above|more than|greater than|beyond)\s*(\d{1,4})|(\d{1,4})\s*\+)\s*(?:days?|d)?\s*(?:\+|and above|or more)?\s*$/i;
const BELOW = /^(.*?)[\s_:-]*(?:<|<=|≤|under|below|less than|within)\s*(\d{1,4})\s*(?:days?|d)?\s*$/i;
const AGE_WORD = /\b(ag(?:e)?ing|aged|overdue|past due|dpd|due|outstanding|receivables?|bucket)\b/i;
const norm = s => String(s || "").toLowerCase().replace(/ageing/g, "aging").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

// Families of day-range measures: [{ prefix, words, buckets: [{ name, lo, hi }] }], hi = null when open.
function bucketFamilies(measures) {
  const groups = new Map();
  for (const m of measures || []) {
    const name = String(m.name || "");
    let r = name.match(RANGE), b = null;
    if (r) b = { lo: Number(r[2]), hi: Number(r[3]) };
    else if ((r = name.match(ABOVE))) b = { lo: Number(r[2] || r[3]), hi: null };
    else if ((r = name.match(BELOW))) b = { lo: 0, hi: Number(r[2]) };
    if (!b || !(b.hi === null || b.hi > b.lo)) continue;
    const prefix = norm(r[1]);
    if (!prefix || !(AGE_WORD.test(prefix) || /\bday/i.test(name))) continue;
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push({ name, lo: b.lo, hi: b.hi });
  }
  const out = [];
  for (const [prefix, list] of groups) {
    const buckets = list.sort((a, b) => a.lo - b.lo);
    if (buckets.length < 3) continue;
    // ranges that follow on from each other ("0-30", "30-60" or "0-30", "31-60"); only the last may be open
    let ok = true;
    for (let i = 0; i < buckets.length - 1; i++) {
      const a = buckets[i], b = buckets[i + 1];
      if (a.hi === null || !(b.lo === a.hi || b.lo === a.hi + 1)) { ok = false; break; }
      if (b.lo === a.hi + 1) b.lo = a.hi;   // "31-60" starts where "0-30" ends
    }
    if (ok) out.push({ prefix, words: prefix.split(" "), buckets });
  }
  return out;
}

// (2.2.50, question audit 22 Dec 2026) a number is a number of DAYS when it says so ("90 days", "90+", "older than 90"),
// or, said without a unit, when it is a day count (366 or less) that follows the ageing word: "outstanding > 90".
// "customers with more than 5000 outstanding" is an amount (live: asked back as "over 5000 days").
function isDays(q, m) {
  if (/\bdays?\b|\+/.test(m[0]) || /\bolder\b|\byounger\b/.test(m[0])) return true;
  if (Number(m[1]) > 366) return false;
  const before = q.slice(0, m.index);
  return AGE_WORD.test(before);
}
// The day condition in a question: { op: ">" | "<" | "between", x, y?, text } or null.
// (2.2.59, full review 24 Dec 2026: "outstanding above 3 lakh" was asked back as "over 3 days") the number goes on: "3 lakh", "3,00,000", "5.5k"
const MORE_NUMBER = new RegExp(`^(?:[.,]\\d|[\\d.,]*\\s*(?:${Object.keys(require("./conditions").SCALE).join("|")})\\b)`, "i");
function readDayCondition(question) {
  const q = ` ${String(question).toLowerCase().replace(/ageing/g, "aging")} `;
  // (2.2.50: "the 61-90 bucket", "bucket 31-60" name a range of days too)
  let m = q.match(/\bbetween\s+(\d{1,4})\s*(?:and|-|to)\s*(\d{1,4})\s*(?:days?\b)?/) || q.match(/\b(\d{1,4})\s*(?:-|to)\s*(\d{1,4})\s*(?:days?\b|buckets?\b)/) || q.match(/\bbuckets?\s+(\d{1,4})\s*(?:-|to)\s*(\d{1,4})\b/);
  if (m) return { op: "between", x: Math.min(+m[1], +m[2]), y: Math.max(+m[1], +m[2]), text: m[0].trim() };
  m = q.match(/(?:>\s*=?|≥|\b(?:greater than|more than|over|above|older than|beyond|at least|exceeding|exceeds?|longer than|past)\s+)\s*(\d{1,4})\s*(?:\+\s*)?(?:days?\b)?/)
    || q.match(/\b(\d{1,4})\s*\+\s*(?:days?\b)?/) || q.match(/\b(\d{1,4})\s*days?\s*(?:and|or)\s*(?:above|more|older|over)\b/);
  if (m && MORE_NUMBER.test(q.slice(m.index + m[0].length).trimStart())) return null;
  if (m && isDays(q, m)) return { op: ">", x: +m[1], text: m[0].trim() };
  m = q.match(/(?:<\s*=?|≤|\b(?:less than|under|below|within|younger than|up to|not more than|at most|fewer than)\s+)\s*(\d{1,4})\s*(?:days?\b)?/);
  if (m && MORE_NUMBER.test(q.slice(m.index + m[0].length).trimStart())) return null;
  if (m && isDays(q, m)) return { op: "<", x: +m[1], text: m[0].trim() };
  return null;
}

// Which family the question is about: the one whose words it uses ("aging"), else the only one when the
// question speaks of days.
function familyFor(question, families) {
  const q = ` ${norm(question)} `;
  const named = families.filter(f => f.words.every(w => w.length < 3 || q.includes(` ${w} `) || q.includes(` ${w}s `)));
  if (named.length === 1) return named[0];
  if (!named.length && families.length === 1 && /\bdays?\b/.test(q) && AGE_WORD.test(q)) return families[0];
  return null;
}

// The ranges a condition covers exactly, or { near: [x1, x2] } when the number falls inside a range.
function rangesFor(family, cond) {
  const B = family.buckets, edges = [...new Set(B.flatMap(b => [b.lo, b.hi]).filter(v => v !== null))].sort((a, b) => a - b);
  const near = x => { const below = edges.filter(e => e < x).pop(), above = edges.find(e => e > x); return [below, above].filter(v => v !== undefined); };
  if (cond.op === ">") {
    // "over 120" and "120 or more" both mean the range that starts at 120 (the report's own ">120")
    if (!edges.includes(cond.x)) return { near: near(cond.x) };
    const pick = B.filter(b => b.lo >= cond.x);
    return pick.length ? { buckets: pick } : { near: near(cond.x) };
  }
  if (cond.op === "<") {
    if (!edges.includes(cond.x)) return { near: near(cond.x) };
    const pick = B.filter(b => b.hi !== null && b.hi <= cond.x);
    return pick.length ? { buckets: pick } : { near: near(cond.x) };
  }
  if (!edges.includes(cond.x) || !edges.includes(cond.y)) return { near: [cond.x, cond.y].map(v => (edges.includes(v) ? v : near(v)[0])).filter(v => v !== undefined) };
  const pick = B.filter(b => b.lo >= cond.x && b.hi !== null && b.hi <= cond.y);
  return pick.length ? { buckets: pick } : { near: near(cond.x) };
}

const rangeText = (family, cond) => (cond.op === ">" ? `over ${cond.x} days` : cond.op === "<" ? `under ${cond.x} days` : `${cond.x}–${cond.y} days`);
const daxName = s => `[${String(s).replace(/]/g, "]]")}]`;

// The plan for a day-range question, or { ask } (the number falls inside a range), or null (not one).
//   catalog: the report's catalog; nounColumn(word) -> a column that lists those things (customers, routes...)
function dayBucketRule(question, { catalog, measures, nounColumn, label = n => n }) {
  const families = bucketFamilies(measures);
  if (!families.length) return null;
  const family = familyFor(question, families);
  if (!family) return null;
  const cond = readDayCondition(question);
  if (!cond) return null;
  const r = rangesFor(family, cond);
  const familyLabel = label(family.buckets[0].name).replace(/\s*(\d.*|[<>].*)$/, "").trim() || "Aging";
  if (r.near) {
    const ranges = family.buckets.map(b => (b.hi === null ? `over ${b.lo}` : `${b.lo}–${b.hi}`)).join(", ");
    const options = [...new Set(r.near)].map(v => ({ label: `${familyLabel} ${cond.op === "<" ? "under" : "over"} ${v} days`, question: String(question).replace(cond.text, `${cond.op === "<" ? "<" : ">"} ${v} days`) }));
    return { ask: { answer: `The report splits ${familyLabel.toLowerCase()} into ${ranges} days, so "${rangeText(family, cond)}" can't be worked out exactly from it. Which did you mean?`, suggestions: options } };
  }
  const picked = r.buckets;
  let measure = picked[0].name, derived = null;
  if (picked.length > 1) {
    measure = `${familyLabel} ${rangeText(family, cond)}`;
    derived = { name: measure, expression: picked.map(b => daxName(b.name)).join(" + "), parts: picked.map(b => b.name) };
  }
  // What to list: the first word of the question that names a list ("customers", "clients", "routes")
  const words = String(question).toLowerCase().replace(cond.text, " ").split(/[^a-z]+/).filter(w => w.length >= 3 && !family.words.includes(w.replace(/s$/, "")));
  let col = null;
  for (const w of words) {
    const c = nounColumn(w);
    if (c && !(catalog.dateTable && c.table === catalog.dateTable.table)) { col = c; break; }
  }
  const plan = { intent: "data", measures: [measure] };
  if (col) Object.assign(plan, { groupBy: [`${col.table}[${col.name}]`], having: [{ measure, op: ">", value: 0 }], sort: { by: measure, direction: "DESC" } });
  // the measures count days up to today's date (TODAY() in their formula), not to the last date with data
  const exprs = picked.map(b => String((catalog.measures || []).find(m => m.name === b.name)?.expression || ""));
  const asOfToday = exprs.some(e => /\b(TODAY|NOW|UTCTODAY|UTCNOW)\s*\(/i.test(e));
  const notes = [];
  if (derived) notes.push(`${measure} adds up the report's ${derived.parts.join(", ")} figures.`);
  if (asOfToday) notes.push(`The report's ${familyLabel.toLowerCase()} figures count the days up to today (${require("./relative-periods").todayText()}), not to the last date with sales data.`);
  return { kind: "day-buckets", complete: true, plan, derived, notes, condText: cond.text, familyWords: family.words };
}

module.exports = { bucketFamilies, readDayCondition, dayBucketRule };
