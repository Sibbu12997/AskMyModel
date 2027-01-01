"use strict";
// Asking back instead of guessing, plain-word failure messages, the period line of answers and follow-up suggestions.
const { createExplainer, plural } = require("./explain");
const os = require("os");
const relativePeriods = require("../planner/relative-periods");
const { resolveColumn } = require("../planner/generic-query-planner");
const { MONTHS, NAMED_PERIOD, STOP_WORDS, TIME_WORDS, wordMatch } = require("../planner/words");
const { act, activeGlossaryFile, breakdownColumns, cat, exampleBreakdowns, language, plannerColumns, plannerMeasures, primaryMeasureName, prof, readJson, rng } = require("../powerbi/state");
const { readRelative } = require("../planner/periods");
const { CONFIG } = require("../config/config");
const { formatNumber, isPercentMeasure, parentColumns } = require("./formatting");
const semantic = require("../planner/semantic-index");

// Kinds of breakdown people mean by different words.
const BREAKDOWN_GROUPS = [
  ["area", "region", "zone", "territory", "district", "city", "location", "branch", "depot", "route", "geography", "country", "province", "state", "beat", "town"],
  ["salesman", "salesmen", "rep", "driver", "employee", "staff", "agent", "merchandiser", "seller", "supervisor", "person"],
  ["item", "product", "sku", "brand", "category", "material", "article", "range"],
  ["customer", "outlet", "shop", "store", "account", "client", "buyer", "retailer", "chain"]
];

// "sales by territory" when nothing in the report is called territory: ask, don't guess.
// (the name ends before words that start a condition or a period: "by area excluding WS", "by area where...")
const BREAKDOWN_WORDS = /\b(?:by|per|for each|for every|split by|broken down by|across)\s+([a-z][a-z &-]{1,40}?)(?=\s+(?:in|for|during|on|from|this|last|vs|versus|and|with|within|each|every|per|over|since|between|excluding|except|without|not|where|which|that|whose|above|below|over|under|more|less|greater|higher|lower|than|only|as|using|top|bottom|sorted|ordered|ranked|by|show|list|but|while|whereas|although|though|yet)\b|\s*[?.!,]|\s*$)/i;
function unknownBreakdown(question) {
  // (16 Dec 2026, real-AI test) "revenue and returns side by side for each area": "by side" names no list
  const m = String(question).replace(/\bside[\s-]+by[\s-]+side\b/gi, " ").match(BREAKDOWN_WORDS);
  if (!m) return null;
  // ("for every combination of region and month": the lists are after "combination of")
  const x = m[1].trim().toLowerCase().replace(/^combinations?\s+of\s+/, "");
  if (TIME_WORDS.test(x) || /^(value|values|amount|volume|quantity|units?|sales|revenue|growth|change|total|count|number)$/.test(x)) return null;
  // (2.2.21) "grew by more than 1000", "dropped by 5%", "up by over 10%": "by" an amount, not a list
  if (/^(?:more|less|over|under|above|below|at least|at most|about|around|approximately|nearly|almost|\d)/.test(x)) return null;
  // (17 Dec 2026, variety test: "price per litre change vs previous month" asked back) "per litre", "per kg", "per case":
  // a unit rate, not a list
  if (/^(?:litres?|liters?|ltrs?|kgs?|kilos?|kilograms?|pieces?|pcs|units?|cases?|cartons?|packs?|bottles?|box(?:es)?|crates?|trays?|tons?|tonnes?|cans?)\b/.test(x)) return null;
  // (2.2.63, 29 Dec 2026: "top 5 routes by what ended in the bin", "customers by how much they still owe us" were asked back as
  // lists called "what ended" and "how much they still owe us") "by what ..." / "by how much ..." describes a figure, never a list
  if (/^(?:what|how)\s+\S/.test(x)) return null;
  if (language.nounColumn(x)) return null;
  // "for each area show the top 3 routes", "per area along with sales": the list is the first word, the rest is
  // the question going on (audit 23 Oct 2026: was asked back as "area show the")
  const lead = x.split(/\s+/);
  for (let k = lead.length - 1; k >= 1; k--) if (language.nounColumn(lead.slice(0, k).join(" "))) return null;
  // "by total sales", "by overall sales": these words only say "all of it", they name no list
  const words = x.split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !/^(total|overall|grand|whole|the|all)$/.test(w));
  if (!words.length) return null;
  const known = [...cat().measures.map(m2 => m2.name), ...cat().columns.map(c => `${c.table} ${c.name}`),
    ...((readJson(activeGlossaryFile())?.terms || []).map(t => `${t?.term || ""}`)), ...Object.keys(readJson(activeGlossaryFile())?.nouns || {})]
    .join(" ").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.every(w => known.some(k => wordMatch(w, k)))) return null; // the AI can map it
  return { text: m[1].trim(), words };
}

// The lists that break a figure down, by noun, most useful first (1.26): "Orders by area" uses the orders side's
// area, never a list of the sales side that would come back empty.
function listsFor(measureName, n = 2) {
  let index = null;
  try { index = require("../planner/planning").semanticIndex(); } catch { index = null; }
  const facts = index && measureName ? semantic.factsOfMeasure(index, measureName) : [];
  const nouns = [];
  for (const c of breakdownColumns()) {
    if (nouns.length >= n) break;
    if (nouns.includes(c.noun) || !/^[a-z][a-z ]*$/i.test(c.noun)) continue;
    if (facts.length && semantic.columnFilters(index, c.col.table, facts) === false) continue;
    nouns.push(c.noun);
  }
  return nouns;
}

// A few concrete questions close to what was asked, built from this report's own measures and breakdowns.
function clarifyOptions(question, { replace = null } = {}) {
  const q = String(question).toLowerCase();
  // (3 Dec 2026) a word of a business phrase ("track" in "on track") never picks a figure by itself
  const phraseWords = new Set(require("../planner/verbs").phrasesIn(q).flatMap(p => p.form.split(" ")));
  const tokens = q.split(/[^a-z0-9%]+/).filter(w => w.length >= 3 && !STOP_WORDS.has(w) && !phraseWords.has(w));
  const choices = breakdownColumns();
  const out = [];
  if (replace) {
    // Swap the unknown word for the closest real breakdowns: same words first, then the same kind of
    // thing ("territory" -> area / region / route), then the most common ones.
    const group = w => BREAKDOWN_GROUPS.findIndex(g => g.some(x => wordMatch(w, x)));
    const asked = new Set(replace.words.map(group).filter(i => i >= 0));
    const score = c => replace.words.filter(w => `${c.noun} ${c.col.table} ${c.col.name}`.toLowerCase().split(/[^a-z0-9]+/).some(k => wordMatch(w, k))).length * 10
      + (`${c.noun} ${c.col.table}`.toLowerCase().split(/[^a-z0-9]+/).some(k => asked.has(group(k))) ? 5 : 0);
    const ranked = choices.map(c => ({ c, s: score(c) })).sort((a, b) => b.s - a.s || a.c.n - b.c.n).map(x => x.c);
    for (const c of ranked) { if (out.length >= 4) break; const x = question.replace(new RegExp(replace.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), () => c.noun).replace(/^./, ch => ch.toUpperCase()); if (!out.includes(x)) out.push(x); }
    return out.map(x => ({ label: x, question: x }));
  }
  // (a figure is matched on its shown name too: "orders" is # of Order, whose shown name is Orders)
  const words = m => `${m.name} ${language.measureLabel(m.name)}`.toLowerCase().split(/[^a-z0-9%]+/);
  const picked = plannerMeasures().filter(m => !/[_]/.test(m.name) && tokens.some(t => words(m).some(k => wordMatch(t, k))))
    .sort((a, b) => a.name.length - b.name.length).slice(0, 2);
  const measures = picked.map(m => language.measureLabel(m.name));
  // words that named a figure are not lists ("orders" is the Orders figure, not a column of the order table)
  const figureWords = new Set(tokens.filter(t => picked.some(m => words(m).some(k => wordMatch(t, k)))));
  // a list must break the figure down (Orders by the sales side's Area would come back empty)
  let index = null;
  try { index = require("../planner/planning").semanticIndex(); } catch { index = null; }
  const slices = (c, label) => {
    const m = picked.find(x => language.measureLabel(x.name) === label) || plannerMeasures().find(x => language.measureLabel(x.name) === label);
    if (!index || !m) return true;
    const facts = semantic.factsOfMeasure(index, m.name);
    return !facts.length || semantic.columnFilters(index, c.col.table, facts) !== false;
  };
  // "Top 10 customers by customers with no sales" reads wrong: no list that the figure already names
  const fits = (label, c) => slices(c, label) && !String(label).toLowerCase().includes(String(c.noun).toLowerCase().replace(/s$/, ""));
  // "outlets" -> customer (glossary nouns), "routes" -> route
  const dims = [];
  for (const t of tokens.filter(w => !figureWords.has(w))) {
    const col = language.nounColumn(t);
    const c = col ? choices.find(x => x.col.table === col.table && x.col.name === col.name) || { noun: language.columnNoun(col), col, n: 0 } : choices.find(x => wordMatch(t, x.noun));
    if (c && !dims.some(d => d.noun === c.noun)) dims.push(c);
  }
  dims.splice(2);
  const main = language.measureLabel(primaryMeasureName() || "") || "Sales";
  const ms = measures.length ? measures : [main];
  for (const m of ms) {
    const nouns = new Set();
    const ds = (dims.length ? dims : choices).filter(d => fits(m, d) && !nouns.has(d.noun) && nouns.add(d.noun)).slice(0, 2);
    if (dims.length) for (const d of ds) { out.push(`Top 10 ${plural(d.noun, 2)} by ${m.toLowerCase()}`); out.push(`${m} by ${d.noun}`); }
    else if (!measures.length) for (const d of ds) out.push(`${m} by ${d.noun}`);
    else {
      // ("Total total shelf length", "Total LTA compliance": a % or an already-total figure is named as itself)
      const def = cat().measures.find(x => x.name.toLowerCase() === m.toLowerCase() || language.measureLabel(x.name).toLowerCase() === m.toLowerCase());
      out.push(/^total\b/i.test(m) || (def && isPercentMeasure(def)) ? m : `Total ${m.toLowerCase()}`);
      if (ds[0]) out.push(`${m} by ${ds[0].noun}`);
    }
  }
  if (cat().dateTable) out.push(`${ms[0]} this month vs last month`);
  for (const sq of act().suggestions || []) if (out.length < 4) out.push(sq);
  return [...new Set(out)].slice(0, 4).map(x => ({ label: x.replace(/^./, ch => ch.toUpperCase()), question: x.replace(/^./, ch => ch.toUpperCase()) }));
}

// Data-looking questions the AI could not place get a question back, not a chatty guess.
const DATA_WORDS = /\b(total|top|bottom|how many|how much|which|by|per|trend|compare|vs|versus|highest|lowest|most|least|average|sum|count|growth|declin\w*|best|worst)\b/i;
function looksLikeData(question) {
  if (DATA_WORDS.test(question)) return true;
  const tokens = String(question).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 4);
  const vocab = [...plannerMeasures().map(m => m.name), ...plannerColumns().map(c => `${c.table} ${c.name}`)].join(" ").toLowerCase().split(/[^a-z0-9]+/);
  return tokens.some(t => vocab.some(k => k.length >= 4 && wordMatch(t, k)));
}

// Notes that change what an answer covers (shown with it); other notes go with the explanation.
const IMPORTANT_NOTE = /^Only those .* of their target are shown|isn't linked|not applied|from the raw records|whole total|comparison replaces|shows each one's share|shows [^.]+'s share of|the current balance: the report doesn't date/i;
// "Explain", "why", "in detail": the explanation is opened straight away.
const WANTS_DETAIL = /\b(explain\w*|why|details?|detailed|elaborate|in depth|how (?:was|is|did) (?:this|that|it) (?:calculated|worked out|work))\b/i;

// What a viewer sees when something goes wrong: plain words and something to click, never error codes.
function friendlyFailure(kind, question, message = "") {
  const retry = [{ label: "Try again", question }];
  // Per-user sign-in: signed out / expired, or this viewer's account may not query the model.
  if (kind === "sign_in" || kind === "no_access") return { answer: message, suggestions: kind === "sign_in" ? [] : retry, suggestionsTitle: "" };
  // Service test: the published report could not be queried; the error says why (sign-in, permission, ids).
  if (CONFIG.service && (kind === "powerbi_unavailable" || kind === "powerbi_busy")) return { answer: kind === "powerbi_busy" ? message : `The published report is not reachable. ${message}`.trim(), suggestions: retry, suggestionsTitle: "Then:" };
  if (kind === "name_check_failed") return { answer: message, suggestions: retry, suggestionsTitle: "Then:" };
  if (kind === "powerbi_unavailable") return { answer: "The report is not available. Open it in Power BI Desktop, then try again.", suggestions: retry, suggestionsTitle: "When it's open:" };
  if (kind === "ollama_busy") return { answer: message || "The AI is busy with other questions. Try again in a moment.", suggestions: retry, suggestionsTitle: "In a moment:" };
  if (/^ollama/.test(kind)) {
    const freeGb = os.freemem() / 1024 ** 3;
    // Low free memory makes the local AI page to disk and run many times slower than normal.
    // (the Service bridge runs on a server the viewer can't touch: nothing for them to close or start)
    if (CONFIG.service) return kind === "ollama_timeout"
      ? { answer: "The AI response timed out. Try again, or use a shorter question.", suggestions: retry, suggestionsTitle: "Then:" }
      : { answer: "The AI on the Ask My Model server isn't responding right now. Please try again in a minute. If it keeps happening, let your Ask My Model administrator know.", suggestions: retry, suggestionsTitle: "In a minute:" };
    if (kind === "ollama_timeout" && freeGb < 2.5) return { answer: `This computer is low on free memory right now (about ${freeGb.toFixed(1)} GB free), so the AI assistant is running very slowly. Closing programs or Power BI files you're not using usually fixes it; then try again.`, suggestions: retry, suggestionsTitle: "Then:" };
    return { answer: "The AI assistant on this computer isn't ready yet; it may still be starting up. Please try again in a minute.", suggestions: retry, suggestionsTitle: "In a minute:" };
  }
  // The AI's prompt doesn't fit its memory window (planning.js / ollama.js): the message says what to do.
  if (kind === "prompt_too_large" || kind === "prompt_truncated") return { answer: question.length > 200 ? "That question is too long for me to read reliably. Please ask it in fewer words, for example:" : "The question couldn't be read reliably. Use a simpler wording, for example:", suggestions: clarifyOptions(question), suggestionsTitle: "Try asking:" };
  // (2.2.50) the reason said as found: no target for THIS figure, or a target in other units (calculations.js)
  if (kind === "no_target") return { answer: /^(This report has no target for |.+ is in (litres|pieces|percent|units), and this report has no )/.test(String(message)) ? `${message} Actual values are available, for example:` : "This report has no target or budget figures, so actual and target can't be compared. Actual values are available, for example:", suggestions: clarifyOptions(question), suggestionsTitle: "Try asking:" };
  if (kind === "dax_timeout" || kind === "dax_too_heavy") {
    const hasPeriod = !!readRelative(question) || NAMED_PERIOD.test(question);
    const shorter = hasPeriod ? [] : [`${question.replace(/[?.!\s]+$/, "")} this month`, `${question.replace(/[?.!\s]+$/, "")} last 3 months`];
    return { answer: "The query exceeded the time limit and was stopped. Select a shorter period above, or try:", suggestions: [...shorter.map(x => ({ label: x, question: x })), ...(shorter.length ? [] : retry)], suggestionsTitle: "Try:" };
  }
  // Each kind of failure says what actually happened (not one "couldn't answer" for all of them):
  //   a figure the report doesn't have / one it keeps hidden: named, with figures it does have
  if (kind === "unknown_figure" || kind === "hidden_field") return { answer: message || "That isn't something this report can show.", suggestions: clarifyOptions(question), suggestionsTitle: "Try asking:" };
  //   Power BI refused the query the bridge built (a valid question it could not run): not the viewer's wording
  if (kind === "model_query_error") return { answer: "Power BI couldn't work this question out. This doesn't mean that there is no data. Try asking it more simply, for example:", suggestions: clarifyOptions(question), suggestionsTitle: "Try asking:" };
  //   a query the bridge stopped for safety
  if (kind === "unsafe_query") return { answer: "The query was blocked because it was not a read-only query. Rephrase the question, for example:", suggestions: clarifyOptions(question), suggestionsTitle: "Try asking:" };
  //   the bridge itself failed (a program error, not the question)
  if (kind === "runner_failed" || kind === "unexpected") return { answer: `An error occurred ${CONFIG.service ? "on the Ask My Model server" : "in Ask My Model"}. This doesn't mean that there is no data. Please try again.`, suggestions: retry, suggestionsTitle: "" };
  return { answer: "No matching figure was found in this report. Name a figure and a breakdown, for example:", suggestions: clarifyOptions(question), suggestionsTitle: "Did you mean:" };
}

// First line of the answer: exactly which dates were used, in plain words.
function relativeLine(rel) {
  if (!rel) return "";
  const before = { month: "month before", quarter: "quarter before", year: "year before", week: "week before" };
  // (never the same dates twice: "Last week (11–17 Mar 2024)", not "11–17 Mar 2024 (11–17 Mar 2024)")
  const full = p => {
    const r = relativePeriods.range(p.from, p.to);
    if (p.kind === "span" || p.kind === "day" || p.short === r) return p.name && p.name !== p.short && p.name !== r ? `${p.name} (${p.short})` : p.short;
    return p.partial ? p.short : `${p.short} (${r})`;
  };
  // the report's own calendar: "Mar 2026" isn't 1-31 Mar, so its dates are shown too (was: only the other
  // period's dates, which read as if they were March's)
  const toText = p => (p.own && !p.partial ? full(p) : p.short);
  // What kind of comparison it is, said in so many words (22 Oct 2026): the same span of both periods
  // ("month to date"), a period with data so far against a whole one, or two whole periods.
  const c = rel.compare;
  const unit = c && c.to.kind !== "span" && c.to.kind !== "day" ? c.to.kind : null;
  const basis = !c ? "" : c.basis === "to date"
    ? ` ${unit ? `${unit.charAt(0).toUpperCase()}${unit.slice(1)} to date` : "The same number of days"}, like for like: both periods run to the same point.`
    : c.basis === "partial"
      ? (p => ` ${p.short.replace(/\s*\(.*\)$/, "")} runs only to ${relativePeriods.range(p.to, p.to)}${p === c.to ? " (the latest data)" : ""}, so this compares part of a ${unit || "period"} with a whole one.`)(c.to.partial ? c.to : c.from)
      : unit && c.from.kind === c.to.kind ? ` Whole ${unit}s.` : "";
  const scope = rel.scope ? ` ${rel.scope}` : "";
  if (rel.source === "picker") return `Comparing ${toText(c.to)} with the ${c.basis === "to date" ? "same days of the " : ""}${before[c.to.kind] || "same number of days before it"}, ${full(c.from)}.${basis}${scope}`;
  if (rel.source === "default") return `No period was given, so this compares the latest month, ${toText(c.to)}, with the month before, ${full(c.from)}.${basis}${scope}`;
  if (c) return `Comparing ${toText(c.to)} with ${full(c.from)}.${basis}${scope}`;
  return `Period: ${full(rel.periods[0])}.${scope}`;
}

// "2023 vs 2024" when the latest year is only partly loaded (e.g. data ends 31-Mar-2024) compares 12 months
// with 3. Offer the same months of both years instead ("Jan-2023..Mar-2023" vs "Jan-2024..Mar-2024").
function likeForLikeCompare(plan) {
  const c = plan && plan.compare;
  const dt = cat().dateTable;
  if (!c || !dt || !rng()) return null;
  let col; try { col = resolveColumn(c.column || c.field || "", cat()); } catch { return null; }
  if (col.table !== dt.table || !/^year$/i.test(col.name)) return null;
  const from = String(Array.isArray(c.from) ? c.from[0] : c.from), to = String(Array.isArray(c.to) ? c.to[0] : c.to);
  if ([c.from, c.to].some(v => Array.isArray(v) && v.length !== 1) || !/^\d{4}$/.test(from) || !/^\d{4}$/.test(to)) return null;
  const lastYear = rng().to.slice(0, 4), lastMonth = Number(rng().to.slice(5, 7));
  if (to !== lastYear || lastMonth === 12) return null;
  const monthCol = plannerColumns().find(x => x.table === dt.table && /month/i.test(x.name) && /year/i.test(x.name));
  const sample = String(prof().columns?.[`${monthCol?.table}[${monthCol?.name}]`]?.sample || "").split("|")[0] || "";
  const fmt = sample.match(/^[A-Za-z]{3}([-\s])\d{4}$/);
  if (!monthCol || !fmt) return null;
  const months = MONTHS.slice(0, lastMonth);
  const list = y => months.map(m => `${m}${fmt[1]}${y}`);
  const span = lastMonth === 1 ? "Jan" : `Jan–${months[lastMonth - 1]}`;
  return { label: `Like-for-like: ${span} ${from} vs ${span} ${to}`, compare: { column: `${monthCol.table}[${monthCol.name}]`, from: list(from), to: list(to) } };
}

function followUps(built, plan, totalRows) {
  const lfl = built.compare ? likeForLikeCompare(plan) : null;
  const lflChip = lfl ? [{ label: lfl.label, plan: { ...JSON.parse(JSON.stringify(plan)), intent: "data", compare: lfl.compare, filters: (Array.isArray(built.filters) ? built.filters : []).filter(f => !f.period) } }] : [];
  if (built.measures.some(m => m.kind === "derived")) return [];
  if (built.outputKind !== "table" || built.groupBy.length !== 1 || totalRows <= CONFIG.listRows) return lflChip;
  const col = built.groupBy[0];
  const dt = cat().dateTable;
  if (dt && col.table === dt.table) return [];
  const ref = c => `${c.table}[${c.name}]`;
  const m0 = built.measures[0];
  const measures = (Array.isArray(plan.measures) && plan.measures.length ? plan.measures : built.measures.map(m => m.name));
  // The selected period is re-applied by the visual on every request, so follow-ups never carry it.
  const allFilters = Array.isArray(built.filters) ? built.filters : [];
  const filters = allFilters.filter(f => !f.period);
  if (built.within) return [];
  const many = plural(language.columnNoun(col), 2);
  const Many = many.charAt(0).toUpperCase() + many.slice(1);
  const base = { intent: "data", measures, filters };
  const out = [];
  if (built.compare) {
    out.push(...lflChip);
    const c = plan.compare;
    const down = built.sort?.direction === "ASC";
    const L = language.measureLabel(m0.name);
    // The buttons keep this answer's two periods, so they say which ones.
    const span = ` (${String(built.compare.from).replace(/\s*\(.*\)$/, "")} vs ${String(built.compare.to).replace(/\s*\(.*\)$/, "")})`;
    out.push({ label: `${Many} that ${down ? "grew" : "declined"} most${span}`, plan: { ...base, groupBy: [ref(col)], compare: c, sort: { by: m0.name, direction: down ? "DESC" : "ASC" } } }); // every member, paged
    for (const p of parentColumns(col.table, 2, totalRows)) out.push({ label: `${L} change by ${language.columnNoun(p)}${span}`, plan: { ...base, groupBy: [ref(p)], compare: c, sort: { by: m0.name, direction: down ? "ASC" : "DESC" } } });
    return out.slice(0, 4);
  }
  if (!built.blankInclusive) {
    for (const p of parentColumns(col.table, 2, totalRows)) out.push({ label: `${language.measureLabel(m0.name)} by ${language.columnNoun(p)}`, plan: { ...base, groupBy: [ref(p)] } });
    if (!built.topN && built.sort?.kind === "measure") {
      const asc = built.sort.direction === "ASC";
      out.push({ label: `${asc ? "Top" : "Bottom"} 10 ${many} by ${language.measureLabel(m0.name).toLowerCase()}`, plan: { ...base, groupBy: [ref(col)], sort: { by: m0.name, direction: asc ? "DESC" : "ASC" }, top: 10 } });
    }
  }
  // Recent year, when no time filter is applied yet.
  const yearCol = dt ? plannerColumns().find(c => c.table === dt.table && /^year$/i.test(c.name)) : null;
  const hasTimeFilter = allFilters.some(f => String(f.column || f.field || "").startsWith(dt?.table || "\u0000"));
  const years = yearCol ? String(prof().columns?.[ref(yearCol)]?.sample || "").split("|").filter(v => /^\d{4}$/.test(v.trim())) : [];
  if (yearCol && years.length && !hasTimeFilter) {
    const y = years[years.length - 1].trim();
    const l = language.measureLabel(m0.name).toLowerCase();
    const label = built.blankInclusive ? `${Many} with no ${l} in ${y}` : `${Many} by ${l} in ${y}`;
    out.push({ label, plan: { ...JSON.parse(JSON.stringify(plan)), intent: "data", filters: [...filters, { column: ref(yearCol), op: "=", value: y }] } });
  }
  return out.slice(0, 4);
}

// One explainer per report (it knows that report's date table).
function getExplainer() {
  const st = act();
  if (!st.explainer) st.explainer = createExplainer({ formatNumber, isPercentMeasure, dateTable: cat().dateTable, listRows: CONFIG.listRows,
    measureLabel: n => language.measureLabel(n), columnNoun: c => language.columnNoun(c), friendlyText: t => language.friendlyText(t),
    memberLabel: (c, v) => language.memberLabel(c, v), exampleBreakdowns: n => exampleBreakdowns(n) });
  return st.explainer;
}

module.exports = { IMPORTANT_NOTE, WANTS_DETAIL, clarifyOptions, followUps, friendlyFailure, getExplainer, looksLikeData, relativeLine, unknownBreakdown, listsFor };
