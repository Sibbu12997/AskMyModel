"use strict";
// "What changed?" / "Summarize the key takeaways": a short summary built by code from live queries (no AI,
// no numbers made up): the report's key figures now against the period before, the biggest rises and falls
// in its main lists, and how much of the change the biggest mover explains. Asked with the visual's
// "What changed" button or in words; a period in the question ("this quarter", "this year vs last year") or
// picked in the visual is used, otherwise the latest month so far against the same days of the month before.
// Every query runs as the viewer (dax-runner.js), so the summary only covers data they may see.
const { buildDaxFromPlan } = require("../planner/generic-query-planner");
const { executeDax, validateDaxSafety } = require("../powerbi/dax-runner");
const { act, breakdownChoices, calendar, cat, language, plannerMeasures, primaryMeasureName, rng } = require("../powerbi/state");
const relativePeriods = require("../planner/relative-periods");
const { dateBehaviour, measureCoverage } = require("../planner/coverage");
const { formatNumber, isPercentMeasure } = require("./formatting");
const { VARIANT } = require("./understood");
const { plural } = require("./explain");
const { polarityOf } = require("./polarity");
const { isDateMeasure } = require("../powerbi/model-catalog");

const SUMMARY_WORDS = /^\s*(?:(?:please|pls|can you|could you)\s+)?(?:(?:give me|show me|tell me)\s+)?(?:(?:summari[sz]e|summary of|sum up)\s+(?:the\s+)?(?:key\s+)?(?:takeaways|highlights|insights|changes|this dashboard|this report|the dashboard|the report|this page|the data|what changed)(?:\s+(?:from|of|in|for)\s+(?:this|the)\s+(?:dashboard|report|page|data))?|(?:the\s+)?key\s+(?:takeaways|highlights|insights)(?:\s+(?:from|of|in|for)\s+(?:this|the)\s+(?:dashboard|report|page|data))?|what(?:'s| has|s)?\s+changed|what\s+changed|(?:a\s+)?summary(?:\s+of\s+(?:this|the)\s+(?:dashboard|report|page|data))?)(?<rest>[a-z0-9 \-]*?)\s*[?.!]*\s*$/i;
// The question is a request for the summary (and maybe a period: "what changed this quarter"). Returns
// { periodText } or null. "sales summary by area" is not one (a measure and a list: a normal question).
function readSummaryQuestion(question) {
  const q = String(question || "").replace(/[’]/g, "'").trim();
  if (q.length > 160) return null;
  const m = q.match(SUMMARY_WORDS);
  if (!m) return null;
  const rest = String(m.groups?.rest || "").trim();
  // only a period may follow ("this week", "vs last year", "in Q3"): anything else is a different question
  // (a list or a name after it, "what changed in route 7", "for North", is a normal question about that)
  const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  if (rest && !new RegExp(`^(?:(?:for|in|over|during)\\s+)?(?:\\b(?:this|last|the|previous|past|latest|current|q[1-4]|\\d{4}|${MONTH}|month|week|quarter|year|ytd|mtd|qtd|vs|versus|compared|to|with|than|and|so far|to date|\\d{1,3}|days?|weeks?|months?|quarters?|years?)\\b|[\\s,-])+$`, "i").test(rest)) return null;
  return { periodText: rest };
}

const sign = n => (n > 0 ? "+" : n < 0 ? "−" : "±");
function compact(m, v) {
  if (v === null || !Number.isFinite(v)) return "–";
  if (isPercentMeasure(m)) return formatNumber(v, { percent: true });
  const a = Math.abs(v);
  const s = a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1e4 ? `${(a / 1e3).toFixed(1)}K` : formatNumber(Math.round(a * 100) / 100);
  return `${v < 0 ? "−" : ""}${s.replace(/\.0+([KMB])$/, "$1").replace(/(\.\d*?)0+([KMB])$/, "$1$2").replace(/\.([KMB])$/, "$1")}`;
}
// "+95.2K (+8.3%)", or for a % measure "+2.1 pts"
function changeText(m, before, now) {
  if (before === null || now === null) return now === null ? "no data now" : "new (nothing before)";
  const d = now - before;
  if (isPercentMeasure(m)) return `${sign(d)}${Math.abs(d * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} pts`;
  const pct = before !== 0 ? (d / Math.abs(before)) * 100 : null;
  return `${sign(d)}${compact(m, Math.abs(d))}${pct !== null ? ` (${sign(pct)}${Math.abs(pct).toLocaleString("en-US", { maximumFractionDigits: 1 })}%)` : ""}`;
}
const num = v => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

// The report's key figures: its main measure, then up to two more the glossary defines (the business's own
// figures), none that ignore the dates or count to today (they would not change between periods).
function keyMeasures() {
  const all = plannerMeasures();
  const has = n => all.some(m => m.name === n);
  const main = primaryMeasureName();
  // (a % main figure the report's glossary names, "Northfield SOS Share %", leads; it moves in points)
  const pctMain = n => n === main && isPercentMeasure(all.find(m => m.name === n) || { name: n }) && !/\b(ytd|mtd|ly|vs|growth|var|target|rank)\b/i.test(n);
  // (21 Dec 2026) never a date or time figure ("Period End Date", "Route Start Time"): it doesn't "change" as an amount
  const ok = n => has(n) && (!VARIANT.test(n) || pctMain(n)) && !dateBehaviour({ name: n }) && !isDateMeasure(all.find(m => m.name === n));
  const fromGlossary = language.terms().map(t => (String(t.means).match(/^\s*the measure\s+(.+?)(?:\s*\(|\.(?:\s|$)|;|$)/i) || [])[1]).filter(Boolean);
  return [...new Set([main, ...fromGlossary].filter(n => n && ok(n)))].slice(0, 3);
}
// The lists to rank: short ones first (areas before customers), each with at least 3 members.
const keyLists = () => breakdownChoices().filter(c => (!c.n || c.n >= 3) && /^[a-z][a-z ]*$/i.test(c.noun)).slice(0, 2);

// Which two periods: one named in the question, else the one picked in the visual, else this month so far
// against the same days of last month. -> rel (relative-periods.js) with .compare, or null.
function periodsFor(periodText, picked) {
  const anchor = rng()?.to;
  if (!anchor || !cat().dateTable) return null;
  if (periodText) {
    const r = relativePeriods.parse(periodText, anchor, calendar());
    if (r?.missing || r?.ask) return { unread: true };   // (a week the report's dates don't have: never summarised for another period)
    if (r?.compare) return r;
    if (r?.periods?.length === 1) return relativePeriods.compareWithPrevious(r.periods[0], anchor, calendar());
    return { unread: true };   // words that are not a period this report can read: not a summary question after all
  }
  if (picked) {
    const p = relativePeriods.fromRange(picked.from, picked.to, anchor, calendar());
    if (p) return relativePeriods.compareWithPrevious(p, anchor, calendar());
  }
  return relativePeriods.parse("this month vs last month", anchor, calendar());
}

// (2.2.50) the periods of a whole question ("why are sales down this week"): its own period against the one before,
// else the picked one, else this month so far against the same days of last month
function periodsOfQuestion(question, picked) {
  const anchor = rng()?.to;
  if (!anchor || !cat().dateTable) return null;
  const r = relativePeriods.parse(question, anchor, calendar());
  if (r?.missing || r?.ask || r?.unread) return { unread: true };
  if (r?.compare) return r;
  if (r?.periods?.length === 1) return relativePeriods.compareWithPrevious(r.periods[0], anchor, calendar());
  return periodsFor("", picked);
}

// (2.2.50, question audit 22 Dec 2026) "Why did sales drop this week?", "what is the main reason for the sales drop",
// "what caused returns to go up last month": a reason asked for a change in one figure. Answered by code like "What
// changed" (the figure against the period before and what moved most in the report's lists), never a guess. Only when
// the question holds nothing else (a name, a list, a condition: those go the usual way). -> { measure, question } | null
const WHY_START = /^\s*(?:(?:and|so|but|ok|okay|please|pls|hi|hey)[\s,]+)*(?:why\b|how come\b|what(?:'s|\s+is|\s+are|\s+was|\s+were)?\s+(?:the\s+)?(?:main\s+|real\s+|key\s+|biggest\s+|top\s+|actual\s+)?(?:reasons?|causes?|drivers?)\b|(?:the\s+)?(?:main\s+|real\s+|key\s+)?(?:reasons?|causes?|drivers?)\s+(?:for|of|behind)\b|what\s+(?:caused|causes|drove|drives|is\s+driving|is\s+behind|made)\b|explain\s+(?:the\s+|why\b)|tell\s+me\s+why\b)/i;
const CHANGE_WORD = /\b(?:drop(?:ped|ping|s)?|down|declin(?:e|ed|es|ing)|fall(?:ing|en|s)?|fell|lower|less|decreas(?:e|ed|es|ing)|dip(?:ped|s)?|weak(?:er)?|poor(?:er)?|low|increas(?:e|ed|es|ing)|up|ris(?:e|es|ing|en)|rose|grow(?:th|ing|n|s)?|grew|high(?:er)?|more|jump(?:ed|s)?|spike[ds]?|better|worse|chang(?:e|ed|es|ing)|go(?:ne|es|ing)?\s+(?:up|down)|went\s+(?:up|down))\b/i;
const WHY_FILLER = /^(why|how|come|what|whats|is|are|was|were|the|a|an|main|real|key|biggest|top|actual|reason|reasons|cause|causes|caused|driver|drivers|drove|drives|driving|behind|made|explain|tell|me|for|of|in|on|at|this|that|these|our|my|we|did|does|do|has|have|had|so|and|but|ok|okay|please|pls|to|go|goes|gone|going|went|been|be|it|its|they|there|such|very|much|lot|so|compared|vs)$/;
function readWhyChange(question, { measureOf, label = n => n } = {}) {
  const q = String(question || "").replace(/[’]/g, "'").trim();
  if (q.length > 200 || !WHY_START.test(q) || !CHANGE_WORD.test(q)) return null;
  const m = measureOf ? measureOf(q) : null;
  const anchor = rng()?.to;
  const r = anchor ? relativePeriods.parse(q, anchor, calendar()) : null;
  const text = String(r?.cleaned ?? q).toLowerCase().replace(/[^a-z0-9%' ]+/g, " ").replace(/'s\b/g, "");
  const own = m ? new Set(`${m} ${label(m)}`.toLowerCase().split(/[^a-z0-9%]+/).filter(Boolean).flatMap(w => [w, w.replace(/s$/, "")])) : new Set();
  const left = text.split(/\s+/).filter(Boolean).filter(w => !WHY_FILLER.test(w) && !CHANGE_WORD.test(w) && !own.has(w) && !own.has(w.replace(/s$/, "")));
  if (left.length) return null;   // anything else asked: a name, a list, a condition -> the usual way
  return { measure: m || null, question: q };
}

async function run(plan, { signal, timeoutMs }) {
  const built = buildDaxFromPlan(plan, cat());
  const unsafe = validateDaxSafety(built.dax);
  if (unsafe) throw Object.assign(new Error("blocked by the safety policy"), { kind: "unsafe_query" });
  const r = await executeDax(built.dax, { signal, timeoutMs });
  return { built, rows: r.rows || [] };
}

// -> { answer, body, scope, notes, suggestions, periodUsed } or { cannot: text }
// deadline: when the reply must be ready (ms since 1970); each round of queries gets what is left of it.
async function answerSummary({ periodText = "", picked = null, signal, timeoutMs = 30000, deadline = Date.now() + 100000, onQuery = () => {}, measure = null, question = null } = {}) {
  // (2.2.50) "why did returns go up last week": the figure asked about leads, alone
  const measures = measure ? [measure] : keyMeasures();
  if (!measures.length) return { cannot: "This report has no main figure to summarize. Ask about one of its figures instead, by month or by one of its lists." };
  const rel = question ? periodsOfQuestion(question, picked) : periodsFor(periodText, picked);
  if (rel?.unread) return { notSummary: true };
  onQuery();
  // Why there is nothing to compare, said as it is (live 22 Oct 2026, the report: a viewer was told the report had
  // no dates, when the date range had only failed to load): no date table; no data this account can see; the
  // dates couldn't be read just now; or the period asked for can't be compared.
  if (!rel?.compare) {
    if (!cat().dateTable) return { cannot: "This report's model has no usable calendar (date table), so there is no \"what changed\" to show. Ask about its figures instead." };
    if (act().dataEmpty) return { cannot: `There is no ${language.measureLabel(measures[0]).toLowerCase()} in this report that your account can see, so there is nothing to compare. If you expected figures here, ask the report's owner which data your account may see (reports can limit it by row-level security).` };
    if (!rng()) return { cannot: "The dates of this report's data couldn't be read, so periods can't be compared. Try again in a minute." };
    return { cannot: `Can't compare ${periodText ? `"${periodText}"` : "the latest period"} with the one before it in this report's dates. Try "what changed this month" or "what changed this year".` };
  }
  const dt = cat().dateTable;
  const { from, to } = rel.compare;
  // (2.2.52, question audit: "reason for low sales yesterday" compared two days that have no data yet) said, with the
  // latest day offered, like any other question about a day after the data
  // (the figure asked about can have later data than the report's main one: its own last day counts)
  let last = rel.anchor;
  if (last && measure && to.from > last) {
    try { const c = await measureCoverage(cat().measures.find(m => m.name === measure) || { name: measure }, { signal }); if (c && c.to && !c.calendarWide && c.to > last) last = c.to; } catch (e) { if (signal?.aborted) throw e; }
  }
  if (last && to.from > last) {
    const day = relativePeriods.range(last, last);
    return { cannot: `There is no data for ${to.display || to.short} yet; the latest day with data is ${day}, so there is nothing to compare for it.`, suggestions: [`What changed on ${day.toLowerCase()}`] };
  }
  const fromName = String(from.short).replace(/\s*\(.*\)$/, ""), toName = String(to.short).replace(/\s*\(.*\)$/, "");
  const compare = { column: `${dt.table}[${dt.column}]`, from: { between: [from.from, from.to] }, to: { between: [to.from, to.to] }, fromLabel: from.short, toLabel: to.short };
  const main = measures[0];
  const lists = keyLists();
  const left = () => deadline - Date.now() - 1500;
  const opts = () => ({ signal, timeoutMs: Math.max(1000, Math.min(timeoutMs, left())) });
  // the key figures first, then per list the 3 that rose most and the 3 that fell most (two at a time); a
  // round that would not finish in time is left out (and said)
  const jobs = [() => run({ measures, compare }, opts())];
  for (const c of lists) for (const direction of ["DESC", "ASC"]) jobs.push(() => run({ measures: [main], groupBy: [`${c.col.table}[${c.col.name}]`], compare, sort: { by: main, direction }, top: 3 }, opts()));
  const results = [];
  const late = Object.assign(new Error("no time left"), { kind: "skipped" });
  const rounds = [jobs.slice(0, 1)];
  for (let i = 1; i < jobs.length; i += 2) rounds.push(jobs.slice(i, i + 2));
  for (const [n, round] of rounds.entries()) {
    if (n > 0 && left() < 10000) { results.push(...round.map(() => ({ error: late }))); continue; }
    results.push(...await Promise.all(round.map(j => j().catch(e => { if (signal?.aborted) throw e; return { error: e }; }))));
  }
  const head = results[0];
  if (head.error) throw head.error;

  const lines = [], insights = [];
  const label = n => language.measureLabel(n);
  const totals = head.built.measures.map(m => ({ m, before: num(head.rows[0]?.[`[${m.prevAlias}]`]), now: num(head.rows[0]?.[`[${m.alias}]`]) }));
  const t0 = totals[0];
  const span = p => relativePeriods.range(p.from, p.to);
  // (0 in both is "nothing recorded" for a figure that is 0, not blank, where there is no data)
  if ((t0.now === null || t0.now === 0) && (t0.before === null || t0.before === 0)) return { cannot: `There is no ${label(main).toLowerCase()} recorded in either period (${toName}: ${span(to)}; ${fromName}: ${span(from)}), so there is no change to show.` };
  const dir = (a, b) => (a === null || b === null ? "" : b > a ? "up" : b < a ? "down" : "flat");
  const pctOf = (a, b) => (a ? Math.abs(((b - a) / Math.abs(a)) * 100).toLocaleString("en-US", { maximumFractionDigits: 1 }) : "");
  const lead = (() => {
    const d = dir(t0.before, t0.now);
    if (t0.before === null) return `${label(main)} is ${compact(t0.m, t0.now)} in ${toName}; there was none in ${fromName}.`;
    if (t0.now === null) return `There is no ${label(main).toLowerCase()} in ${toName} yet (${compact(t0.m, t0.before)} in ${fromName}).`;
    const by = isPercentMeasure(t0.m) || !t0.before ? changeText(t0.m, t0.before, t0.now).replace(/^[+−]/, "").replace(/\s*\(.*\)$/, "") : `${pctOf(t0.before, t0.now)}%`;
    if (d === "up" || d === "down") return `${label(main)} is ${d} ${by} to ${compact(t0.m, t0.now)} (${fromName}: ${compact(t0.m, t0.before)}).`;
    return `${label(main)} is ${compact(t0.m, t0.now)}, the same as in ${fromName}.`;
  })();
  lines.push(lead, "", "Key figures:");
  for (const t of totals) if (t.now !== null || t.before !== null) lines.push(`• ${label(t.m.name)}: ${compact(t.m, t.now)}, ${changeText(t.m, t.before, t.now)}`);
  const drills = [], everyList = [];
  lists.forEach((c, i) => {
    const up = results[1 + i * 2], down = results[2 + i * 2];
    const key = `${c.col.table}[${c.col.name}]`;
    const rowsOf = r => (r && !r.error ? r.rows.map(row => {
      const m = r.built.measures[0];
      const raw = row[key];
      return { raw, name: raw === null || raw === undefined || raw === "" ? `(no ${c.noun})` : language.memberLabel(c.col, raw) ?? String(raw), before: num(row[`[${m.prevAlias}]`]), now: num(row[`[${m.alias}]`]), m };
    }) : []);
    const risers = rowsOf(up).filter(x => (x.now ?? 0) - (x.before ?? 0) > 0);
    const fallers = rowsOf(down).filter(x => (x.now ?? 0) - (x.before ?? 0) < 0);
    const many = plural(c.noun, 2);
    if (risers.length) { lines.push(`Top risers by ${c.noun}:`); for (const x of risers) lines.push(`• ${x.name}: ${changeText(x.m, x.before, x.now)}`); }
    if (fallers.length) { lines.push(`Top fallers by ${c.noun}:`); for (const x of fallers) lines.push(`• ${x.name}: ${changeText(x.m, x.before, x.now)}`); }
    if (!risers.length && !fallers.length && !(up?.error || down?.error)) insights.push(`No ${many} changed between the two periods.`);
    // how much of the change the biggest mover explains (an additive figure only: shares of a % mean nothing)
    const total = t0.before !== null && t0.now !== null ? t0.now - t0.before : null;
    const top = total > 0 ? risers[0] : total < 0 ? fallers[0] : null;
    const amount = v => `${sign(v)}${compact(t0.m, Math.abs(v))}`;
    const moved = x => (x.now ?? 0) - (x.before ?? 0);
    const word = total > 0 ? "increase" : "drop";
    if (top && i === 0 && !isPercentMeasure(t0.m)) {
      const share = moved(top) / total;
      // ("DIRECT SALE KSA grew by +3.2M, more than the whole increase of +2.1M: the other regions fell by 1.1M together")
      if (share > 1 && share <= 5) insights.push(`${top.name} ${total > 0 ? "grew" : "fell"} by ${amount(moved(top))}, more than the whole ${word} of ${amount(total)}: the other ${many} ${total > 0 ? "fell" : "grew"} by ${compact(t0.m, Math.abs(total - moved(top)))} together.`);
      else if (share >= 0.3 && share <= 1) insights.push(`${top.name} made ${Math.round(share * 100)}% of the ${word} (${amount(moved(top))} of ${amount(total)}).`);
    }
    // the other way: a total up while some fell (or the reverse) is worth a look
    const names = list => list.slice(0, 2).map(x => `${x.name} (${amount(moved(x))})`).join(" and ");
    if (i === 0 && total > 0 && fallers.length) insights.push(`${names(fallers)} went down while total ${label(main).toLowerCase()} went up.`);
    if (i === 0 && total < 0 && risers.length) insights.push(`${names(risers)} went up while total ${label(main).toLowerCase()} went down.`);
    // follow-ups: the biggest mover over the same two periods by the next list, and the list in full
    const next = lists[i + 1] || breakdownChoices().find(o => o.noun !== c.noun && o.n > (c.n || 0) && /^[a-z][a-z ]*$/i.test(o.noun));
    const mover = top || risers[0] || fallers[0];
    if (mover && next && mover.raw !== null && mover.raw !== undefined && mover.raw !== "") {
      drills.push({ label: `Look inside ${mover.name}: by ${next.noun}`, plan: { measures: [main], groupBy: [`${next.col.table}[${next.col.name}]`], filters: [{ column: key, op: "=", value: mover.raw }], compare, sort: { by: main, direction: total < 0 ? "ASC" : "DESC" } } });
    }
    everyList.push({ label: `All ${many}, ${toName} vs ${fromName}`, plan: { measures: [main], groupBy: [key], compare, sort: { by: main, direction: "DESC" } } });
  });
  if (to.partial && rel.compare.basis !== "to date") insights.push(`${toName} is not finished yet, so it is compared with a whole ${to.kind || "period"}.`);
  if (insights.length) lines.push("Worth a look:", ...insights);
  const failedLists = results.slice(1).filter(r => r.error).length;
  const notes = failedLists ? ["Some lists could not be read in time, so their rises and falls are left out."] : [];
  // other periods to summarise
  const periods = [["week", "this week"], ["month", "this month"], ["quarter", "this quarter"], ["year", "this year"]].filter(([u]) => to.kind !== u)
    .map(([, words]) => ({ label: `What changed ${words}`, question: `What changed ${words}` }));
  const suggestions = [...drills.slice(0, 1), ...everyList.slice(0, 1), ...periods].slice(0, 4);
  // which dates, when the model has more than one kind (order date, delivery date...): its main calendar's
  const dateKinds = new Set(cat().relationships.map(r => cat().columns.find(c => c.table === r.toTable && c.name === r.toColumn)).filter(c => c && /date/i.test(c.dataType || "")).map(c => `${c.table}[${c.name}]`));
  if (dateKinds.size > 1) notes.push("This report has more than one kind of date; this summary uses the dates of its main calendar.");
  // what is compared, in one line: "Aug 2026 so far (8–26 Aug 2026) compared with the same days of Jul 2026 (4–22 Jul 2026)."
  // The dates are the ones the queries used (rel.compare), never today's date.
  const scope = rel.compare.basis === "to date"
    ? `${toName} so far (${span(to)}) compared with the same days of ${fromName} (${span(from)}).`
    : `${toName}${toName === span(to) ? "" : ` (${span(to)})`} compared with ${fromName}${fromName === span(from) ? "" : ` (${span(from)})`}.`;   // (never the same dates twice)
  // the answer's period, shown at the top of the card: the actual days ("1–22 Oct 2026 vs 1–22 Sep 2026")
  return { body: lines.join("\n"), notes, suggestions, rel, scope, polarity: polarityOf(head.built.measures.map(m => m.name)), periodUsed: `${span(to)} vs ${span(from)}`, compared: { from: { from: from.from, to: from.to, label: fromName }, to: { from: to.from, to: to.to, label: toName } } };
}

module.exports = { readWhyChange, readSummaryQuestion, answerSummary };
