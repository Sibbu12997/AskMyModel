"use strict";
// Follow-ups that change the last answer instead of starting again: "by route", "now by area", "and by
// month", "only Riyadh", "Riyadh only", "excluding WS", "top 5", "bottom 10", "last year instead",
// "this month". Read by code from the viewer's last answer in this chat (chat-session.js: per
// viewer, sign-in session and visual), so they are fast and never mix two people's answers.
//   - only when the message is such a change and nothing else (every word is used, or is a filler word like
//     "now", "and", "instead"), and it names no measure ("sales by route" is a new question);
//   - the last answer's measure, breakdowns, filters, period, ranking and calculation are kept, and only what
//     the message changes is changed; a period is read the usual way (relative-periods.js, by the caller).
const FILLER = new Set(["since", "from", "till", "until", "and", "now", "then", "ok", "okay", "also", "but", "same", "show", "me", "it", "instead", "please", "the", "just", "only", "again", "split", "break", "down", "broken", "do", "for", "this", "that", "what", "about", "how", "with", "of", "a", "an", "can", "you", "pls", "in", "during", "over", "on", "at"]);
const norm = s => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9%&.\- ]+/g, " ").replace(/\s+/g, " ").trim();

// The changes a message asks for, or null. periodWords: the words the period reader used ("last year").
function readRefinement(question, { periodText = "" } = {}) {
  // (3 Dec 2026) "by route instead", "only Riyadh please": the closing word changes nothing
  let q = ` ${norm(question).replace(/\s+(?:instead|please|pls)$/, "")} `;
  const used = [];
  const take = (re, fn) => { const m = q.match(re); if (!m) return null; const out = fn(m); if (out === null) return null; q = q.replace(m[0], " "); used.push(m[0].trim()); return out; };
  if (periodText) { const p = norm(periodText); if (p && q.includes(` ${p} `)) { q = q.replace(` ${p} `, " "); used.push(p); } }
  const r = {};
  r.top = take(/\b(top|bottom|best|worst|lowest|highest|largest|biggest|greatest|strongest|smallest|fewest|least|weakest|poorest)\s+(\d{1,4})\b/, m => ({ n: Number(m[2]), said: m[1], bottom: /bottom|worst|lowest|smallest|fewest|least|weakest|poorest/.test(m[1]) }));
  r.exclude = take(/\b(?:excluding|exclude|without|except|not including|apart from)\s+(.+?)\s*$/, m => m[1].trim());
  r.by = take(/\b(and\s+)?(?:by|per|split by|broken down by|break(?: it)? down by|for each|each)\s+([a-z][a-z0-9 &.-]*?)\s*$/, m => ({ text: m[2].trim(), add: Boolean(m[1]) }));
  r.only = take(/\b(?:only|just)\s+(?:for\s+|in\s+)?([a-z0-9][a-z0-9 &.-]*?)\s*$/, m => m[1].trim())
    || take(/^\s*(?:(?:and|now|but|ok)\s+)?(?:for|in)\s+([a-z0-9][a-z0-9 &.-]*?)(?:\s+only)?\s*$/, m => m[1].trim())
    || take(/^\s*([a-z0-9][a-z0-9 &.-]*?)\s+only\s*$/, m => m[1].trim());
  const left = q.split(" ").filter(w => w && !FILLER.has(w));
  if (left.length) return null;
  // (2.2.26) a name is a few words: a whole sentence after "for" / "only" / "excluding" is a new message, not the last
  // answer narrowed to a name (live 26 Nov 2026: "For a linguistics research paper analyzing fruit names in English,
  // provide three example sentences ..." was answered "I couldn't find <the whole sentence> in the report data")
  const sentence = t => Boolean(t) && String(t).split(" ").filter(Boolean).length > 5;
  if (sentence(r.only) || sentence(r.exclude)) return null;
  // (2.2.55: "each salesman how much money came in this month" is a whole question, not "by salesman ..." of the last answer)
  if (r.by && (sentence(r.by.text) || /\b(?:how|what|which|who|when|is|are|was|were|do|does|did|we|us|has|have|total|highest|lowest)\b/.test(r.by.text))) return null;
  if (!r.top && !r.exclude && !r.by && !r.only && !periodText) return null;
  return { ...r, period: Boolean(periodText), used };
}

// (2.2.59, full review 24 Dec 2026: "vs last month" after "collection this month" compared SALES, without a word) the last answer with its
// period compared: the message is the comparison, or the comparison and one of the changes above ("vs last month by area").
// rest: the message without its period words
const COMPARE_WORDS = /\b(?:vs\.?|versus|compare[ds]?|comparing|comparison|against|with|to|than|is|was|on|in|of|over|does|do|did|look|looks|like)\b/g;
function readComparedAgain(rest) {
  const left = norm(rest).replace(COMPARE_WORDS, " ").replace(/\s+/g, " ").trim();
  if (left.split(" ").every(w => !w || FILLER.has(w))) return { period: true, compared: true, used: [] };
  const r = readRefinement(left);
  return r ? { ...r, period: true, compared: true } : null;
}

// ("since 1 sep 2026" after "collection by route" gave Sales: the period reader had written it its own way) nothing but a period is left
const readOnlyPeriod = rest => (norm(rest).split(" ").every(w => !w || FILLER.has(w)) ? { period: true, used: [] } : null);

// "what about wastage", "good return instead", "same for good return", "and wastage?": the last answer with
// another figure, everything else kept (audit 23 Oct 2026: these went to the AI, which kept the old figure
// or lost the breakdown). measureIn(text) -> { name, phrase } | null: the figure the words name in full.
const SWAP_CUE = /^(?:(?:and|now|ok|okay|then|but|so)\s+)?(?:what about|how about|what s about|same for|same with|the same for|do the same for|show the same for|and|also|now show|show)\s+|\s+(?:instead|too|as well)$/;
const SWAP_FILLER = new Set(["and", "now", "ok", "okay", "then", "but", "so", "what", "about", "how", "same", "the", "for", "with", "do", "show", "me", "instead", "too", "as", "well", "also", "please", "pls", "s"]);
function readMeasureSwap(question, { periodText = "", measureIn } = {}) {
  let q = ` ${norm(question).replace(/[.?!]+$/, "")} `;
  if (periodText) { const p = norm(periodText); if (p && q.includes(` ${p} `)) q = q.replace(` ${p} `, " "); }
  q = q.replace(/\s+/g, " ").trim();
  if (!SWAP_CUE.test(q)) return null;
  const words = q.split(" ");
  let a = 0, b = words.length;
  while (a < b && SWAP_FILLER.has(words[a])) a++;
  while (b > a && SWAP_FILLER.has(words[b - 1])) b--;
  const phrase = words.slice(a, b).join(" ");
  if (!phrase) return null;
  const m = measureIn(phrase);
  return m && !m.column && m.phrase === phrase ? { measure: m.name, period: Boolean(periodText) } : null;
}
// from (2.2.65): the figure that was not wanted ("wastage, not litres" after an answer with sales and litres); else the first one
function swapMeasure(prev, measure, from = null) {
  const plan = JSON.parse(JSON.stringify(prev));
  const ms = Array.isArray(plan.measures) ? plan.measures.map(String) : [];
  const old = from && ms.includes(from) ? from : ms[0];
  if (!old || old === measure) return null;
  plan.measures = [...new Set(ms.map(m => (m === old ? measure : m)))];
  // (two figures each with its direction: the new figure takes the place and the direction; one figure alone has none)
  if (plan.compare && Array.isArray(plan.compare.changes)) {
    plan.compare.changes = plan.compare.changes.map(c => (c.measure === old ? { ...c, measure } : c));
    if (plan.measures.length < 2) delete plan.compare.changes;
  }
  if (plan.sort && typeof plan.sort === "object" && String(plan.sort.by || "") === String(old)) plan.sort.by = measure;
  if (Array.isArray(plan.having)) plan.having = plan.having.map(h => (h && String(h.measure) === String(old) ? { ...h, measure } : h));
  return { plan, from: String(old) };
}

const clone = x => JSON.parse(JSON.stringify(x));
const sameCol = (a, b) => String(a || "").replace(/'/g, "").toLowerCase() === String(b || "").replace(/'/g, "").toLowerCase();

// The last plan with the changes made. ctx: { nounColumn(text) -> column | null, memberFilter(text, op) ->
// { filter } | { ask } | { notFound } | null, dateTable }. Returns { plan, changes: [text] } | { ask } |
// { notFound } | { cannot: text } | null (not a change of the last answer after all).
async function refinePlan(r, prev, ctx) {
  if (!r || !prev || typeof prev !== "object") return null;
  const plan = clone(prev);
  const changes = [];
  plan.groupBy = Array.isArray(plan.groupBy) ? plan.groupBy : [];
  plan.filters = Array.isArray(plan.filters) ? plan.filters : [];
  if (r.by) {
    if (/\s(?:and|or)\s/.test(` ${r.by.text} `)) return null;   // (two lists: a question of its own, never half of it)
    const words = r.by.text.split(" ");
    const col = ctx.nounColumn(r.by.text) || ctx.nounColumn(words[words.length - 1]) || ctx.timeColumn?.(r.by.text);
    if (!col) return null;
    const ref = `${col.table}[${col.name}]`;
    if (r.by.add) { if (!plan.groupBy.some(g => sameCol(g, ref))) plan.groupBy.push(ref); }
    else plan.groupBy = [ref];
    // a ranking or share on the old breakdown is kept; a filter on the new breakdown's own list is not a breakdown
    delete plan.datePoint;
    changes.push(`${r.by.add ? "also " : ""}by ${r.by.text}`);
  }
  for (const [text, op] of [[r.only, "="], [r.exclude, "<>"]]) {
    if (!text) continue;
    const found = await ctx.memberFilter(text, op);
    if (!found) return null;
    if (found.ask || found.notFound) return found;
    plan.filters = plan.filters.filter(f => !(f && sameCol(f.column || f.field, found.filter.column) && !f.period && !f.relative));
    plan.filters.push(found.filter);
    changes.push(`${op === "=" ? "only" : "excluding"} ${found.filter.value}`);
  }
  if (r.top) {
    if (!plan.groupBy.length) return { cannot: `A top ${r.top.n} needs a list: ask for example "top ${r.top.n} routes".` };
    const n = Math.min(r.top.n, 100);   // (the most a ranking shows; said, not only done)
    plan.top = n;
    // (2.2.68, audit: "top 3" after "which items declined most" gave the three that grew most) a plain "top" of a comparison keeps its order
    // (never the way round the person asked for with "bottom 3" in between: that one is marked)
    const keeps = r.top.said === "top" && plan.compare && plan.sort?.direction && !plan.sort.asked;
    const direction = (keeps && plan.sort.direction) || require("./rank-words").judgedDirection(r.top.said, plan.measures?.[0]) || (r.top.bottom ? "ASC" : "DESC");
    plan.sort = { by: (keeps && plan.sort.by) || plan.measures?.[0], direction, ...(r.top.said !== "top" ? { asked: true } : {}) };
    changes.push(`${direction === "ASC" && r.top.said !== "top" ? "bottom" : "top"} ${n}${n < r.top.n ? " (the most a ranking shows)" : ""}`);
  }
  if (r.compared) { if (plan.compare?.changes) plan.keepChanges = plan.compare.changes; for (const k of ["compare", "calc", "datePoint", "within"]) delete plan[k]; changes.push("compared with another period"); }
  else if (r.period) changes.push("another period");
  return { plan, changes };
}

module.exports = { readComparedAgain, readOnlyPeriod, readMeasureSwap, readRefinement, refinePlan, swapMeasure };
