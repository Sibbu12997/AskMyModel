"use strict";
// What a question asks for, checked against the plan that will answer it (audit 23 Oct 2026).
//
// The planner (a small AI) sometimes answers a different, easier question: "average daily sales" came back as
// sales by day, "customers who did not purchase last month" as total sales, "the 10 customers with the lowest
// sales" sorted highest first. A plausible answer to another question is worse than no answer, so:
//   unmetAsks()    words the question uses that the plan does not honour (an average, a "did not / never").
//                  The answer then says what can't be done instead of showing something else.
//   fixDirection() a ranking asked one way and planned the other way is turned round (lowest = ascending).
//   conflicts()    a question that asks for two things that can't both be true ("only North ... excluding
//                  North", "highest first, oldest first", "top 5 and bottom 5") is asked back with one
//                  ready question per reading, never answered by silently dropping one of them.
// All of it is read from the question's own words and the plan; nothing here names a report's fields.

const norm = s => ` ${String(s || "").toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim()} `;

const AVG = /\b(average|avg|mean)\b/;
const MOVING_AVG = /\b(?:moving|rolling)\s+(?:\d+\s*(?:month|week|day|period)s?\s+)?(?:average|avg|mean)\b|\b\d+\s*(?:month|week|day|period)s?\s+(?:moving|rolling)\s+(?:average|avg|mean)\b/;
// "did not buy", "never ordered", "non moving", "without any sales": the members with nothing recorded
const NOT_DONE = /\b(?:did not|didn t|didnt|do not|don t|dont|have not|haven t|havent|has not|hasn t|hasnt|never|not)\s+(?:buy|bought|purchase\w*|order\w*|sell|sold|visit\w*|transact\w*|mov\w*|bill\w*|invoic\w*)\b|\brefus\w*\s+to\s+(?:buy|order|purchase|pay)\b|\bnon\s?(?:buying|purchasing|moving|ordering|productive|visited|billed)\b|\bwithout\s+(?:any\s+)?(?:sales?|orders?|purchases?|invoices?|visits?|transactions?)\b/;

// The words of the question the plan does not honour: [{ text, why }] (empty when all is kept).
function unmetAsks(question, plan, built) {
  const q = norm(question);
  const out = [];
  const names = (built?.measures || []).map(m => `${m.name} ${m.modelName || ""}`).concat((plan?.measures || []).map(String)).join(" ");
  const calc = String(built?.calc?.type || plan?.calc?.type || "");
  if (AVG.test(q) && !MOVING_AVG.test(q) && !/moving|ratio/.test(calc) && !built?.askAverage
    && !/average|\bavg\b|\bmean\b|\bper\b|\brate\b|%|ratio|percent/i.test(names)) {
    out.push({ text: q.match(AVG)[1], why: "average" });
  }
  // "top 5 routes for each area": a ranking within each group, never one top 5 over the whole report
  if (perGroupAsked(question)) {
    const c = plan?.calc && typeof plan.calc === "object" ? plan.calc : null;
    const gb = Array.isArray(plan?.groupBy) ? plan.groupBy.filter(Boolean) : [];
    if (!(c && String(c.type) === "rank" && Number(c.top) >= 1 && gb.length >= 2)) out.push({ text: (q.match(/\b(?:for each|for every|per|within each|within every|in each|in every|each|every)\s+[a-z]+/) || ["for each group"])[0].trim(), why: "per group" });
  }
  // "monthly trend of wastage %": a percentage asked for, never answered with an amount (audit 23 Oct 2026)
  // The figures that may answer it come from the report's metadata (percent-resolver.js): the plan must use one
  // of them; with none visible (hidden, or only an amount), nothing the AI plans answers it.
  const pct = q.match(/\b([a-z]+)\s*(?:%|percent|percentage|pct|rate|ratio)(?=\s|$)|(?:^|\s)(?:%|percent|percentage|pct|rate|ratio)\s+of\s+([a-z]+)/);
  const choices = pct ? require("./percent-resolver").percentChoices(question) : null;
  if (pct && choices && !/\b(share|contribution|of total|of the total)\b/.test(q) && !/share|ratio/.test(calc)) {
    const used = [...(plan?.measures || []).map(String), ...(built?.measures || []).map(m => String(m.modelName || m.name))];
    // (16 Dec 2026) "returns as a percentage of sales": the plan's % figure made of both is the answer (plan-checks.js)
    const pctOf = used.some(n => require("./plan-checks").namesPercentOf(question, n) || require("./plan-checks").partOfRate(question, n));
    if (pctOf) { /* the % of another figure asked for is in the plan */ }
    else if (choices.names.length ? !used.some(n => choices.names.includes(n)) : (choices.hidden.length || choices.amountOnly)) out.push({ text: pct[0].trim(), why: "percentage" });
    else if (!choices.names.length && !/%|\brate\b|ratio|percent|\bpct\b|share|strike|coverage|productivity|compliance/i.test(names)) out.push({ text: pct[0].trim(), why: "percentage" });
  }
  const notDone = q.match(NOT_DONE);
  if (notDone) {
    const having = Array.isArray(plan?.having) ? plan.having : [];
    const filters = Array.isArray(plan?.filters) ? plan.filters : [];
    const keeps = having.some(h => /zero|blank|<=|<|=/i.test(String(h?.op || h?.operator || "")))
      || filters.some(f => /<>|!=|not/i.test(String(f?.op || f?.operator || "")))
      || /\bno\b|\bnon\b|zero|without|unsold|not\b|inactive|lost|unproductive|unpaid|outstanding|overdue/i.test(names);
    if (!keeps) out.push({ text: notDone[0].trim(), why: "not" });
  }
  return out;
}

// A ranking asked one way and planned the other: turned round. Returns a note for the log, or null.
const LOW = /\b(lowest|least|smallest|worst|fewest|minimum|bottom|weakest|poorest)\b/;
const HIGH = /\b(highest|largest|biggest|best|most|maximum|greatest|strongest)\b/;
function fixDirection(question, plan) {
  if (!plan || typeof plan !== "object" || plan.compare) return null;
  const q = norm(question);
  // (2.2.53, real-model test: "who starts late" listed the earliest first) a time of day: "late" is the highest, "early" the lowest
  const by = plan.sort && typeof plan.sort === "object" && plan.sort.by || (Array.isArray(plan.measures) ? plan.measures[0] : null);
  if (!LOW.test(q) && !HIGH.test(q) && typeof by === "string" && /\btime\b/i.test(by) && /\blate\b/.test(q) !== /\bearly\b/.test(q)) {
    const want = /\blate\b/.test(q) ? "DESC" : "ASC";
    if (String((plan.sort && plan.sort.direction) || "DESC").toUpperCase() === want) return null;
    plan.sort = { ...(plan.sort || {}), by, direction: want };
    return `sort ${want} (the question says "${want === "DESC" ? "late" : "early"}")`;
  }
  if (!plan.top && !(plan.sort && typeof plan.sort === "object")) return null;
  // ("declined most", "grew most": the change's own direction, set where the comparison is made)
  if (/\b(declin\w*|drop\w*|fell|fall\w*|decreas\w*|grew|grow\w*|increas\w*|rose|ris\w*)\b/.test(q)) return null;
  const low = LOW.test(q), high = HIGH.test(q);
  if (low === high) return null;
  const sort = plan.sort && typeof plan.sort === "object" ? plan.sort : {};
  // (17 Dec 2026) "best" / "worst" follow the figure's own good direction ("worst by wastage" = the most wastage)
  const said = (q.match(low ? LOW : HIGH) || [])[1];
  const fig = sort.by || (Array.isArray(plan.measures) ? plan.measures[0] : null);
  const want = require("./rank-words").judgedDirection(said, typeof fig === "string" ? fig : null) || (low ? "ASC" : "DESC");
  if (String(sort.direction || "DESC").toUpperCase() === want) return null;
  plan.sort = { ...sort, direction: want, ...(sort.by ? {} : Array.isArray(plan.measures) && plan.measures[0] ? { by: plan.measures[0] } : {}) };
  return `sort ${want} (the question says "${(q.match(low ? LOW : HIGH) || [])[1]}")`;
}

// Two asks that can't both be true: { answer, options: [{ label, question }] } or null.
const cut = (text, re) => String(text).replace(re, " ").replace(/\s*,\s*,/g, ",").replace(/\s+,/g, ",").replace(/[\s,]+$/g, "").replace(/\s{2,}/g, " ").trim();
function conflicts(question, { rel = null, figure = "" } = {}) {
  const raw = String(question || "");
  const q = norm(raw);
  // "sorted by highest month, oldest first": an order by the figure and an order by date
  const byValue = /\b(?:sort(?:ed)?|order(?:ed)?|arrange[d]?)\s+(?:it\s+|them\s+)?by\s+(?:the\s+)?(?:highest|lowest|largest|smallest|biggest)\b[^,]*|\b(?:highest|lowest|largest|smallest|biggest)\s+first\b/i;
  const byDate = /,?\s*\b(?:(?:oldest|earliest|newest|latest|most recent)\s+first|in\s+(?:date|time|chronological)\s+order|chronologically)\b/i;
  if (byValue.test(raw) && byDate.test(raw)) {
    return { answer: "You asked for two different orders: by the figure and by date. Which one?",
      options: [{ label: "By the figure", question: cut(raw, byDate) }, { label: "By date", question: cut(raw, new RegExp(`,?\\s*${byValue.source}`, "i")) }] };
  }
  // "only North ... excluding North": the same name kept and left out
  const only = q.match(/\b(?:only|just)\s+(?:for\s+|in\s+)?([a-z0-9]+)\b/);
  const ex = q.match(/\b(?:exclud\w*|except(?:\s+for)?|without|not including|leave out|leaving out|other than)\s+([a-z0-9]+)\b/);
  if (only && ex && only[1] === ex[1] && !/^(the|a|an|for|in|one|me)$/.test(only[1])) {
    const name = raw.match(new RegExp(`\\b${only[1]}\\b`, "i"))?.[0] || only[1];
    return { answer: `You asked for only ${name} and also to leave ${name} out. Which one?`,
      options: [{ label: `Only ${name}`, question: cut(raw, /,?\s*\b(?:and\s+|but\s+)?(?:exclud\w*|except(?:\s+for)?|without|not including|leave out|leaving out|other than)\s+[\w-]+/i) },
        { label: `Without ${name}`, question: cut(raw, /,?\s*\b(?:and\s+|but\s+)?(?:only|just)\s+(?:for\s+|in\s+)?[\w-]+/i) }] };
  }
  // "top 5 and bottom 5 routes": two lists; one answer shows one
  const tb = raw.match(/\btop\s+(\d{1,3})\s+and\s+(?:the\s+)?bottom\s+(\d{1,3})\b/i) || raw.match(/\bbottom\s+(\d{1,3})\s+and\s+(?:the\s+)?top\s+(\d{1,3})\b/i);
  if (tb) {
    const topFirst = /^top/i.test(tb[0]);
    const [nTop, nBottom] = topFirst ? [tb[1], tb[2]] : [tb[2], tb[1]];
    return { answer: "An answer shows one ranked list at a time. Which first?",
      options: [{ label: `Top ${nTop}`, question: raw.replace(tb[0], `top ${nTop}`) }, { label: `Bottom ${nBottom}`, question: raw.replace(tb[0], `bottom ${nBottom}`) }] };
  }
  // "bottom 5 routes with the highest sales": a ranking asked both ways
  const bh = raw.match(/\bbottom\s+(\d{1,3})\b/i);
  const hw = raw.match(/,?\s*\b(?:with|having|by|in)?\s*(?:the\s+)?(highest|largest|biggest|best|most)\b/i);
  if (bh && hw) {
    const rest = raw.replace(hw[0], /^,?\s*(?:with|having|by|in)\b/i.test(hw[0].trim()) ? " by " : " ").replace(/\s{2,}/g, " ").trim();
    return { answer: `"Bottom ${bh[1]}" and "${hw[1]}" point opposite ways. Which did you mean?`,
      options: [{ label: `Lowest ${bh[1]}`, question: rest }, { label: `Highest ${bh[1]}`, question: rest.replace(bh[0], `top ${bh[1]}`) }] };
  }
  // "compare this month with last month for the entire year": two periods, and a whole year around them
  const whole = q.match(/\b(?:for|over|across|during|in)\s+(?:the\s+)?(?:entire|whole|full|complete)\s+(year|quarter|month)\b/);
  if (whole && rel?.compare && rel.compare.to?.kind && rel.compare.to.kind !== whole[1]) {
    const unit = rel.compare.to.kind;
    const plain = cut(raw, /,?\s*\b(?:for|over|across|during|in)\s+(?:the\s+)?(?:entire|whole|full|complete)\s+(?:year|quarter|month)\b/i);
    const every = { day: "daily", week: "weekly", month: "monthly", quarter: "quarterly" }[unit] || "monthly";
    const name = p => String(p?.name || p?.short || "").replace(/^./, c => c.toLowerCase());
    return { answer: `You asked to compare two ${unit}s and also for the whole ${whole[1]}. Which did you mean?`,
      options: [{ label: `${name(rel.compare.to)} vs ${name(rel.compare.from)}`.replace(/^./, c => c.toUpperCase()), question: plain },
        { label: `${every.replace(/^./, c => c.toUpperCase())} this ${whole[1]}`, question: `${every} ${figure || "figures"} this ${whole[1]}` }] };
  }
  return null;
}

// "show stock", "what is the amount", "show volume": one word that is part of several of the report's figures
// and names none of them in full (Begin Stock Amt, Closing Stock Amt, Closing Stock Vol). Asked back with
// the figures it may mean, instead of a guess. Only for short, plain questions that no rule read and that
// name no figure; a question with a calculation or comparison in it is the planner's.
// measures: [{ name, label }] visible ones; isList(word): one of the report's lists; main: the main figure.
const SYN = { amt: "amount", amount: "amount", vol: "volume", volume: "volume", qty: "quantity", quantity: "quantity", val: "value", value: "value" };
const PLAIN = new Set(("show me what is was are the our my total overall of all a an please tell give get see how much many " +
  "by for each every in on at this that current latest figure figures number value values data report do we have").split(" "));
const BUSY = /\b(vs|versus|compar\w*|growth|grow\w*|grew|chang\w*|declin\w*|increas\w*|decreas\w*|share|percent\w*|ratio|per|average|avg|mean|target|budget|top|bottom|best|worst|highest|lowest|rank\w*|without|except|exclud\w*|not|no|zero|why|explain|when|date)\b|%/;
function ambiguousFigure(question, { measures = [], isList = () => false, main = null } = {}) {
  const q = norm(question).trim();
  if (!q || BUSY.test(` ${q} `)) return null;
  const tok = w => SYN[w] || w.replace(/ies$/, "y").replace(/([^s])s$/, "$1");
  const words = q.split(" ").filter(w => w && !PLAIN.has(w));
  const figWords = words.filter(w => !isList(w) && !/^\d+$/.test(w));
  if (!figWords.length || figWords.length > 2) return null;
  const toks = m => new Set(norm(`${m.name} ${m.label || ""}`).trim().split(" ").map(tok));
  const fits = measures.filter(m => figWords.every(w => toks(m).has(tok(w))));
  if (fits.length < 2) return null;
  // the main figure first, then shorter names (the plain figure before its variants)
  fits.sort((a, b) => Number(b.name === main) - Number(a.name === main) || a.name.length - b.name.length);
  const shown = fits.slice(0, 4);
  const phrase = figWords.join(" ");
  const re = new RegExp(`\\b${figWords.join("\\s+")}\\b`, "i");
  const label = m => String(m.label || m.name);
  return { answer: `"${phrase}" is part of ${fits.length} figures in this report. Which one did you mean?`,
    options: shown.map(m => ({ label: label(m), question: re.test(String(question)) ? String(question).replace(re, () => label(m).toLowerCase()) : `${label(m).toLowerCase()}` })) };
}

// "top 5 routes for each area", "for every region, the 3 best customers": a ranking asked for within each group
// (shapes.js readGroupedTop reads it; this only says that the question asks for one).
const PER_GROUP = /\b(?:top|bottom|highest|lowest|best|worst|largest|smallest)\s+\d{1,3}\b.*\b(?:for each|for every|per|within each|within every|in each|in every|by each|of each|each|every)\s+[a-z]|\b\d{1,3}\s+(?:highest|lowest|best|worst|top|bottom)\b.*\b(?:for each|for every|per|within each|within every|in each|in every)\s+[a-z]|^\s*(?:for|in|within)\s+(?:each|every)\s+[a-z].*\b(?:top|bottom|highest|lowest|best|worst)\s+\d{1,3}\b/;
// (also in other words: "the three items with the highest sales for every region and month", read by grouped-rank.js)
const perGroupAsked = question => {
  if (PER_GROUP.test(norm(question).trim())) return true;
  const parts = require("./grouped-rank").readRankingParts(question);
  return Boolean(parts && parts.n && parts.entity && parts.groups.length);
};

module.exports = { ambiguousFigure, conflicts, fixDirection, perGroupAsked, unmetAsks };
