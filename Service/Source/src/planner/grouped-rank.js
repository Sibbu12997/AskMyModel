"use strict";
// Reads a ranking question into its separate parts, in any of the usual word orders:
//   "Show the top 5 routes for each area along with their sales"
//   "For every area, list the top 3 routes by sales and show their collection"
//   "Show the bottom 5 customers in each region with their outstanding balance"
//   "For each region and month, show the top 3 items ranked by sales value"   (several groups)
//   "For every region and month, show the three items with the highest total sales"
//   "Rank the top 10 products per category by sales"              (the period is taken out before this runs)
// No report names live here: the words are matched against the viewer's own model afterwards (shapes.js).
//
// parseGroupedAsk(question): the STRICT reading used to answer by code. Every word must be placed; a word it
// can't place gives null (nothing is guessed: the AI plans it and the plan is then checked against the parts).
// readRankingParts(question): the LOOSE reading of the same parts, words it can't place left aside
// ("individual items", "within that specific region-month group"), for checking and repairing an AI plan.
// Both return { n, direction, entity, groups, group, metric, extras, member, memberOp ("=" or "<>" for "excluding X"), leftover }:
//   n          how many (in each group when there are groups), 1-100
//   said       the ranking word itself ("worst"): what "best" and "worst" mean depends on the figure (rank-words.js)
//   direction  "DESC" (top / highest / best...) or "ASC" (bottom / lowest / worst...)
//   entity     what is ranked ("items")
//   groups     what it is ranked within, in the question's order (["region", "month"]); group = groups[0]
//   metric     the figure named after "by" / "based on" / "in terms of" / "with the highest" (null when none)
//   extras     figures asked for alongside ("along with their sales", "and show their collection")
//   member     words naming one member the answer is limited to ("in the West region"), else null
//   leftover   words not placed (always empty from parseGroupedAsk)

const UP = "top|highest|best|largest|biggest|most|greatest|strongest";
const DOWN = "bottom|lowest|worst|smallest|least|fewest|weakest|poorest";
const END_RE = new RegExp(`^(?:${UP}|${DOWN})$`);
const DOWN_RE = new RegExp(`^(?:${DOWN})$`);
// words that end a name (a list, a figure): what comes after them is another part of the question
const STOP = new Set(("and with along together including plus show showing display displaying list listing give rank ranked ranking " +
  "for per in within each every by of on top bottom highest lowest best worst largest biggest smallest least most fewest across " +
  "based terms their its the a an from only where which that who what are is were was have has had having compared compare vs versus than combination combinations first excluding exclude except without ,").split(" "));
// words that carry no meaning of their own here
const FILLER = new Set(("show list give get find display rank ranked ranking me us the a an all please their its his her them of " +
  "which what who are is were was do does ,").split(" "));
// "three items", "top ten routes": numbers written as words
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, fifty: 50 };
// (a comma is kept as its own word: "per region, month and route" is three groups, never "region month")
// (2.2.59, full review 24 Dec 2026: "at least 20 productive calls" was read as the least 20) "at least" and "at most" rank nothing
const norm = x => String(x).toLowerCase().replace(/\bat\s+(least|most)\b/g, "at$1").replace(/,/g, " , ").replace(/[^a-z0-9%,]+/g, " ").replace(/\s*%\s*/g, " % ").replace(/\s+/g, " ").trim()
  .replace(/\b(?:performing|selling|seller|sellers|performers?)\b/g, " ").replace(/\s+/g, " ").trim();

// A name of up to `max` words starting at word i: stops at a joining word. ("%" belongs to a figure's name.)
function nameAt(words, i, max, { figure = false } = {}) {
  const out = [];
  for (let k = i; k < words.length && out.length < max; k++) {
    const w = words[k];
    // ("wastage % on sales", "share of total": a figure's own name may hold "on" / "of" when a word follows)
    if (figure && (w === "on" || w === "of") && out.length && words[k + 1] && !STOP.has(words[k + 1])) { out.push(w); continue; }
    if (STOP.has(w) || /^\d+$/.test(w)) break;
    out.push(w);
  }
  return out;
}

function readParts(question, strict) {
  const words = norm(question).split(" ").filter(Boolean).map(w => (NUMBER_WORDS[w] !== undefined ? String(NUMBER_WORDS[w]) : w));
  if (!words.length) return null;
  const used = new Array(words.length).fill(false);
  const take = (a, b) => { for (let k = a; k < b; k++) used[k] = true; };
  const text = words.join(" ");
  const fail = why => { if (process.env.DEBUG_GROUPED) console.error("grouped:", why); return null; };
  // "across all areas", "in all regions": one ranking over everything, never within each group
  const overall = /\b(?:across|in|over|among)\s+all\b|\boverall\b/.test(text);

  // N and the end: "top 5", "5 highest", "top 5 lowest" (the end named last decides)
  let n = null, said = null, direction = null, after = -1, entity = null, metric = null;
  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    const a = words[i], b = words[i + 1], c = words[i + 2];
    let hit = null;
    if (END_RE.test(a) && /^\d{1,3}$/.test(b || "")) {
      const second = c && END_RE.test(c) ? c : null;
      if (second && a !== "top" && DOWN_RE.test(a) !== DOWN_RE.test(second)) return fail("two ends");   // "best 5 worst"
      hit = { said: second || a, n: Number(b), down: DOWN_RE.test(second || a), end: i + (second ? 3 : 2) };
    } else if (/^\d{1,3}$/.test(a) && END_RE.test(b || "")) hit = { said: b, n: Number(a), down: DOWN_RE.test(b), end: i + 2 };
    if (!hit) continue;
    if (n !== null) return fail("two rankings");   // two rankings in one question: not this reader's
    n = hit.n; said = hit.said; direction = hit.down ? "ASC" : "DESC"; after = hit.end; take(i, hit.end);
    if (i > 0 && words[i - 1] === "the") take(i - 1, i);
  }
  // "the 3 items with the highest total sales", "3 routes with the lowest wastage"
  if (n === null) {
    for (let i = 0; i < words.length && n === null; i++) {
      if (!/^\d{1,3}$/.test(words[i]) || used[i]) continue;
      const ent = nameAt(words, i + 1, 2);
      let j = i + 1 + ent.length;
      if (/^(?:that|which|who)$/.test(words[j] || "")) j++;
      if (!ent.length || !/^(?:with|having|by|have|has|had|show|shows|showed|showing)$/.test(words[j] || "")) continue;
      let k = j + 1;
      if (words[k] === "the") k++;
      if (!END_RE.test(words[k] || "")) continue;
      const fig = nameAt(words, k + 1, 5, { figure: true });
      n = Number(words[i]); said = words[k]; direction = DOWN_RE.test(words[k]) ? "ASC" : "DESC"; entity = ent.join(" ");
      if (fig.length) metric = fig.join(" ");
      take(i, k + 1 + fig.length);
      if (i > 0 && words[i - 1] === "the") take(i - 1, i);
    }
  }
  if (n === null || n < 1 || n > 100) return fail("no N");

  // the groups: "for each area", "in every region", "per category", "for each region and month", "for every
  // combination of region and month", "for each region and for each month", "by each route" ...
  const groups = [];
  const intro = i => {
    const w = words.slice(i, i + 4);
    if (/^(?:for|in|within|across|of)$/.test(w[0]) && /^(?:each|every|all)$/.test(w[1]) && /^combinations?$/.test(w[2]) && w[3] === "of") return 4;
    if (/^(?:each|every)$/.test(w[0]) && /^combinations?$/.test(w[1]) && w[2] === "of") return 3;
    if (/^(?:for|within|in|by|of|across)$/.test(w[0]) && /^(?:each|every)$/.test(w[1])) return 2;
    if (w[0] === "per") return 1;
    if (/^(?:each|every)$/.test(w[0]) && !(i > 0 && /^(?:for|within|in|by|of|across)$/.test(words[i - 1]))) return 1;
    return 0;
  };
  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    const len = intro(i);
    if (!len) continue;
    const name = nameAt(words, i + len, 2);
    if (!name.length) continue;
    groups.push(name.join(" ")); take(i, i + len + name.length);
    // "... and month", "... and for each month", "..., month and route"
    let k = i + len + name.length;
    while (words[k] === "and" || words[k] === "&" || (words[k] === "," && nameAt(words, k + 1 + intro(k + 1), 2).length)) {
      const more = intro(k + 1);
      const next = nameAt(words, k + 1 + more, 2);
      if (!next.length) break;
      groups.push(next.join(" ")); take(k, k + 1 + more + next.length);
      k += 1 + more + next.length;
    }
    i = k - 1;
  }
  if (overall && groups.length) return fail("overall and per group");

  // what is ranked: the name right after "top 5"; else "which routes are the top 3 ..."
  if (!entity) {
    const ent = after >= 0 ? nameAt(words, after, 2) : [];
    if (ent.length) { entity = ent.join(" "); take(after, after + ent.length); }
    else if (/^(?:which|what)$/.test(words[0])) {
      const e2 = nameAt(words, 1, 2);
      if (e2.length && /^(?:are|were|is)$/.test(words[1 + e2.length] || "")) { entity = e2.join(" "); take(0, 2 + e2.length); }
    }
  }
  if (!entity) return fail("no entity");

  // the ranking figure: "by sales", "ranked by sales", "based on sales", "in terms of sales value"
  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    let len = 0;
    if (words[i] === "by" && !/^(?:each|every)$/.test(words[i + 1] || "")) len = 1;
    else if (words[i] === "based" && words[i + 1] === "on") len = 2;
    else if (words[i] === "in" && words[i + 1] === "terms" && words[i + 2] === "of") len = 3;
    if (!len) continue;
    let start = i + len;
    if (/^(?:the|their|its|total)$/.test(words[start] || "") && words[start + 1] && !STOP.has(words[start + 1])) start += words[start] === "total" ? 0 : 1;
    const name = nameAt(words, start, 5, { figure: true });
    if (!name.length) { if (strict) return fail("by what"); continue; }
    if (metric && metric !== name.join(" ")) return fail("two figures to rank by");   // which one ranks is not clear
    metric = name.join(" "); take(i, start + name.length);
    if (i > 0 && /^(?:ranked|ranking|sorted|ordered)$/.test(words[i - 1])) take(i - 1, i);
  }
  // "(highest first)", "lowest first", "descending": said again; never the other way round from the N's end
  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    let len = 0, down = null;
    if (END_RE.test(words[i]) && words[i + 1] === "first") { len = 2; down = DOWN_RE.test(words[i]); }
    else if (/^(?:descending|desc)$/.test(words[i])) { len = 1; down = false; }
    else if (/^(?:ascending|asc)$/.test(words[i])) { len = 1; down = true; }
    else if (/^(?:high|low)$/.test(words[i]) && words[i + 1] === "to" && /^(?:high|low)$/.test(words[i + 2] || "")) { len = 3; down = words[i] === "low"; }
    if (!len) continue;
    if ((down ? "ASC" : "DESC") !== direction) return fail("the order contradicts the end");
    take(i, i + len);
  }

  // figures asked for alongside: "along with their sales", "with their outstanding balance", "and show their
  // collection", "including returns and wastage"
  const extras = [];
  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    let len = 0;
    if (words[i] === "along" && words[i + 1] === "with") len = 2;
    else if (words[i] === "together" && words[i + 1] === "with") len = 2;
    else if (words[i] === "and" && /^(?:show|showing|display|displaying|include|including|list|give|add)$/.test(words[i + 1] || "")) len = /^(?:also)$/.test(words[i + 2] || "") ? 3 : 2;
    else if (words[i] === "and" && words[i + 1] === "also" && /^(?:show|display|include|list|give|add)$/.test(words[i + 2] || "")) len = 3;
    else if (/^(?:with|including|plus|showing|displaying)$/.test(words[i]) && i > after) len = 1;
    if (!len) continue;
    let k = i + len;
    const start = k;
    for (;;) {
      if (/^(?:the|their|its|his|her|also)$/.test(words[k] || "")) k++;
      const name = nameAt(words, k, 5, { figure: true });
      if (!name.length) break;
      extras.push(name.join(" ")); k += name.length;
      if (words[k] === "and" && !/^(?:show|showing|display|displaying|include|including|list|give|add|also)$/.test(words[k + 1] || "")) { k++; continue; }
      break;
    }
    if (k > start) take(i, k);
    i = k - 1;
  }

  // one member the answer is limited to, at the end: "... in the West region", "... for category Bread"
  let member = null, memberOp = "=";
  const left = words.map((w, i) => (used[i] ? null : i)).filter(i => i !== null && !FILLER.has(words[i]));
  if (left.length) {
    const first = left[0];
    const run = words.every((w, i) => i < first || !used[i]);
    // ("... excluding route Alpha", "except for West": the member is left out, never shown instead)
    const out = /^(?:excluding|exclude|except|without)$/.test(words[first]);
    if (run && (out || /^(?:in|for|from|only|within)$/.test(words[first]))) {
      const rest = words.slice(first + 1).filter((w, j) => w !== "the" && !(out && j === 0 && w === "for"));
      // (a period left in the question is never a member: "for last month" is the period reader's)
      const PERIOD = /^(?:last|this|previous|current|next|past|month|months|year|years|week|weeks|quarter|quarters|today|yesterday|ytd|mtd|qtd|q[1-4]|h[12]|fy|\d{4}|jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)$/;
      if (rest.some(w => PERIOD.test(w))) { if (strict) return fail("a period word"); }
      else if (rest.length && rest.length <= 4) { member = rest.join(" "); memberOp = out ? "<>" : "="; take(first, words.length); }
    }
  }
  const leftover = words.filter((w, i) => !used[i] && !FILLER.has(w));
  // anything else left over: a part of the question this reader can't place, so nothing is guessed
  if (strict && leftover.length) return fail(`left: ${leftover.join(" ")}`);
  return { n, said, direction, entity, groups, group: groups[0] || null, metric, extras: [...new Set(extras)], member, memberOp, leftover, overall };
}

// The strict reading, for answering by code: a ranking within each group (one group or more), every word placed.
function parseGroupedAsk(question) {
  const parts = readParts(question, true);
  return parts && parts.groups.length ? parts : null;
}
// The loose reading of any ranking (overall or within groups), for checking an AI plan against the question.
const readRankingParts = question => readParts(question, false);

module.exports = { parseGroupedAsk, readRankingParts };
