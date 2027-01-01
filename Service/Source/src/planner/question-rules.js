"use strict";
// Question shapes a 3B model gets wrong but code can read reliably:
//   * first / last / range of dates with data ("max transaction date", "sales on the latest date",
//     "minimum sales date", "when did route X last sell", "data from when to when")
//   * ranking inside a ranked scope ("bottom 10 items by sales from the top 10 routes")
//   * yes/no flags on a list ("how many active customers", "inactive customers", "sales of active
//     customers"): counts come from the derived measures (rows of the list with the flag set), and
//     any other question gets the flag as a filter
// ruleFor(question) returns { plan, complete }:
//   complete = true  -> the plan covers the whole question; the AI step is skipped.
//   complete = false -> the AI plans the rest (other filters) and applyRule() then fixes the shape.

const STOP = new Set(("a an the of for on in at to by from what which who whom whose when where is are was were be been " +
  "do does did done we our us i me my you your it its this that these those there their show give tell list find get " +
  "please can could would will shall should may might have has had any all each every per with within among across " +
  "value values amount amounts total totals number data record records happen happened made make sold sell selling sale " +
  "sales transaction transactions transacted entry entries recorded booked figure figures how much many " +
  "and or both time ever till until so far up then than one").split(/\s+/));

const FIRST_WORDS = "min|minimum|earliest|first|oldest|start|starting|begin|beginning|initial";
const LAST_WORDS = "max|maximum|latest|last|most recent|newest|recent|end|ending|final";
const DATE_WORDS = "date|dates|day|days";
const RANK_WORDS = "top|bottom|best|worst|highest|lowest|least|lowest|most";

const { autoNoun } = require("./business-language");
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nounRe = n => (/y$/.test(n) ? `${esc(n.slice(0, -1))}(?:y|ies)` : `${esc(n)}(?:s|es)?`).replace(/ /g, "\\s+");
const COUNT_WORDS = /\b(how many|count|counts|counting|number of|no of|nos|total)\b/;
const LIST_WORDS = /\b(list|names?|which|who|whose|details?)\b/;

const tokens = s => String(s || "").toLowerCase().replace(/[^a-z0-9% ]+/g, " ").split(/\s+/).filter(Boolean);

function createRules({ language, getCatalog, yearColumn, getDerived = () => [] }) {
  const leftoverOk = (question, consumed) => {
    const used = new Set(tokens(consumed.join(" ")));
    return tokens(question).every(t => STOP.has(t) || used.has(t) || /^\d+$/.test(t));
  };
  const measureWords = question => {
    const m = language.detectMeasure(question);
    return m ? { measure: m, words: tokens(`${m} ${language.measureLabel(m)}`) } : null;
  };
  // The figure a question names, never the report's main one by default: a measure's name or label, else ONE
  // word of a visible measure's name ("return" -> Good Return when it is the only plain return figure; a %,
  // volume / quantity or count version only when the question says so). Null when nothing is named.
  const VARIANT = /%|\b(volume|vol|qty|quantity|units?|kg|count|pcs|pieces|percent\w*|ratio|rate|display|colou?r|icon|font|txt|series|spark)\b/i;
  const measureNamed = (question, skip) => {
    const strict = language.detectMeasure(question, { fallback: false });
    if (strict) return { measure: strict, words: tokens(`${strict} ${language.measureLabel(strict)}`) };
    const asked = tokens(question).filter(t => t.length >= 4 && !STOP.has(t) && !skip.has(t));
    const stem = w => w.replace(/(ies)$/, "y").replace(/(es|s)$/, "");
    const wants = VARIANT.test(question);
    for (const w of asked) {
      const hits = getCatalog().measures.filter(x => !x.hidden && tokens(x.name).some(t => stem(t) === stem(w)) && (wants || !VARIANT.test(x.name)));
      if (!hits.length) continue;
      // "return volume": the version named by the extra word, when there is one
      const extra = wants ? hits.filter(x => tokens(x.name).some(t => VARIANT.test(t) && tokens(question).includes(t))) : [];
      if (extra.length) hits.splice(0, hits.length, ...extra);
      const len = n => tokens(n).length;
      const fewest = Math.min(...hits.map(x => len(x.name)));
      const best = hits.filter(x => len(x.name) === fewest);
      // (a tie that includes the report's main figure is the main figure)
      const main = best.length > 1 ? best.find(x => x.name === language.detectMeasure("")) : best[0];
      if (!main) return { ambiguous: true };
      best.splice(0, best.length, main);
      return { measure: best[0].name, words: [w, ...tokens(`${best[0].name} ${language.measureLabel(best[0].name)}`)] };
    }
    return null;
  };
  const yearFilter = question => {
    const y = String(question).match(/\b(19|20)\d{2}\b/g);
    const col = yearColumn();
    if (!y || y.length !== 1 || !col) return null;
    return { column: `${col.table}[${col.name}]`, op: "=", value: y[0] };
  };
  const ref = c => `${c.table}[${c.name}]`;

  function datePointRule(question) {
    let q = ` ${String(question).toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ")} `;
    // a figure whose own name says "latest date" ("Availability on Latest Date") is not a date question
    for (const m of getCatalog()?.measures || []) {
      for (const n of [m.name, language.measureLabel(m.name)]) {
        const w = ` ${String(n || "").toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim()} `;
        if (w.trim().length > 4 && new RegExp(`\\b(${LAST_WORDS}|${FIRST_WORDS})\\b`).test(w) && q.includes(w)) q = q.split(w).join(" ");
      }
    }
    if (new RegExp(`\\b(last|first|past|next|previous)\\s+\\d+`).test(q)) return null;      // "last 7 days" is a period, not a date point
    // (2.2.59: "maximum sales in a day by customer" is an amount, no date)
    if (/\b(?:max|maximum|min|minimum)\b.*\b(?:in|on|for|during)\s+(?:a|any|one)\s+(?:single\s+)?day\b/.test(q) && !/\bdates?\b/.test(q)) return null;
    if (/\b(by|per)\s+(date|day)\b/.test(q)) return null;                                   // "sales by date" is a breakdown
    if (new RegExp(`\\b(${RANK_WORDS})\\s+\\d*\\s*(${DATE_WORDS})\\b`).test(q)) return null; // "top 5 days" is a ranking
    const hasFirst = new RegExp(`\\b(${FIRST_WORDS})\\b`).test(q);
    const hasLast = new RegExp(`\\b(${LAST_WORDS})\\b`).test(q);
    const hasDate = new RegExp(`\\b(${DATE_WORDS})\\b`).test(q);
    const when = /\bwhen\b/.test(q) && (hasFirst || hasLast);
    const range = /\b(date range|range of dates|from when|period covered|data cover|covers?)\b/.test(q) || (hasFirst && hasLast && (hasDate || when));
    if (!range && !((hasFirst || hasLast) && (hasDate || when))) return null;
    if (/\b(month|quarter|week|year)\b/.test(q) && !hasDate) return null;                  // "last month sales" is a period
    const kind = range ? "range" : hasLast ? "last" : "first";
    const consumed = [FIRST_WORDS, LAST_WORDS, DATE_WORDS, "range covered cover covers period when"].map(x => x.replace(/\|/g, " "));
    // live 23 Oct 2026: "max date with return" was answered for Sales (the main figure), the "return" ignored
    const skip = new Set(tokens(consumed.join(" ")));
    let mw = measureNamed(question, skip);
    if (mw?.ambiguous) return null;
    // nothing named: the main figure ("max date", "when did route GB03 last sell"); the rest is planned as usual
    if (!mw) mw = measureWords(question);
    if (!mw) return null;
    consumed.push(mw.words.join(" "));
    const plan = { intent: "data", measures: [mw.measure], datePoint: kind };
    const by = q.match(/\b(?:by|per|for each|for every|each|every)\s+([a-z ]+?)\s*(?:\b(?:in|for|during|on)\b|$)/);
    let complete = true;
    if (by) {
      const col = language.nounColumn(by[1].trim());
      if (col) { plan.groupBy = [ref(col)]; consumed.push(by[1]); } else complete = false;
    }
    const yf = yearFilter(question);
    if (yf) { plan.filters = [yf]; consumed.push(yf.value); }
    return { plan, complete: complete && leftoverOk(question, consumed), kind: "datePoint" };
  }

  function withinRule(question) {
    const q = String(question).toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim();
    const re = new RegExp(`\\b(${RANK_WORDS})\\s*(\\d+)?\\s+([a-z ]+?)(?:\\s+by\\s+([a-z ]+?))?\\s+(?:from|in|of|within|among|across|inside|under)\\s+(?:the\\s+|our\\s+)?(${RANK_WORDS})\\s*(\\d+)?\\s+([a-z ]+?)(?:\\s+by\\s+([a-z ]+?))?(?=\\s+(?:in|for|during)\\s|$)`);
    const m = q.match(re);
    if (!m) return null;
    const [, dir1, n1, noun1, by1, dir2, n2, noun2, by2] = m;
    const col1 = language.nounColumn(noun1), col2 = language.nounColumn(noun2);
    if (!col1 || !col2) return null;
    const down = (w, fig) => (require("./rank-words").judgedDirection(w, fig) || (/^(bottom|worst|lowest|least)$/.test(w) ? "ASC" : "DESC")) === "ASC";
    const measure = language.detectMeasure(by1 || question);
    const scopeMeasure = by2 ? language.detectMeasure(by2) : measure;
    if (!measure) return null;
    // No number: "top 10" for a plural ("top routes"), "top 1" for a singular ("the top route").
    const count = (n, noun) => (n ? Number(n) : language.singular(noun) !== noun.trim() ? 10 : 1);
    const plan = {
      intent: "data", measures: [measure], groupBy: [ref(col1)],
      sort: { by: measure, direction: down(dir1, measure) ? "ASC" : "DESC" }, top: count(n1, noun1),
      within: { column: ref(col2), top: count(n2, noun2), direction: down(dir2, scopeMeasure || measure) ? "ASC" : "DESC", by: scopeMeasure || measure }
    };
    const consumed = [m[0]];
    const yf = yearFilter(question);
    if (yf) { plan.filters = [yf]; consumed.push(yf.value); }
    return { plan, complete: leftoverOk(question, consumed), kind: "within" };
  }

  // "active customers", "inactive outlets", "customers that are not active" -> the derived count for that flag.
  function flagMatch(question) {
    const derived = getDerived();
    if (!derived.length) return null;
    const q = ` ${String(question).toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim()} `;
    for (const pos of derived.filter(d => d.positive)) {
      const neg = derived.find(d => !d.positive && d.flag.column === pos.flag.column);
      const nouns = language.nounsForTable(pos.rowsOf).map(nounRe).join("|");
      const w = esc(pos.word).replace(/ /g, "\\s+");
      const negWord = neg ? `(?:not\\s+|non\\s*|in|un)${w}|${esc(neg.word.replace(/-/g, " ")).replace(/ /g, "\\s+")}` : null;
      const forms = word => [new RegExp(`\\b(?:${word})\\s+(?:${nouns})\\b`), new RegExp(`\\b(?:${nouns})\\s+(?:that\\s+|who\\s+|which\\s+)?(?:are|is|were|was)\\s+(?:${word})\\b`)];
      if (neg) for (const re of forms(negWord)) { const m = q.match(re); if (m) return { measure: neg, text: m[0], q }; }
      for (const re of forms(w)) { const m = q.match(re); if (m) return { measure: pos, text: m[0], q }; }
    }
    return null;
  }
  const flagFilter = fm => ({ column: fm.measure.flag.column, op: "=", value: fm.measure.flag.value, label: fm.measure.name.toLowerCase(), flag: true });

  function flagRule(question, fm) {
    const rest = fm.q.replace(fm.text, " ");
    const consumed = [fm.text, "count counts counting number no nos of total how many are is there do we have currently now"];
    const yf = yearFilter(question);
    if (yf) consumed.push(yf.value);
    let groupBy = null, byOk = true;
    const by = rest.match(/\b(?:by|per|for each|for every|each|every|across)\s+([a-z ]+?)\s*(?:\b(?:in|for|during|on)\b|$)/);
    if (by) {
      const want = language.singular(by[1].trim());
      const own = getCatalog().columns.filter(c => c.table === fm.measure.rowsOf && !/^RowNumber-/i.test(c.name) &&
        (autoNoun(c) === want || language.singular(c.name) === want));
      const col = own.find(c => !c.hidden) || language.nounColumn(by[1].trim());
      if (col) { groupBy = [ref(col)]; consumed.push(by[0]); } else byOk = false;
    }
    const isList = LIST_WORDS.test(rest) && !COUNT_WORDS.test(rest);
    // Words of another measure ("sales value of active customers") make it a filtered question, not a count.
    const generic = new Set(["count", "counts", "number", "total", "measure", ...language.nounsForTable(fm.measure.rowsOf), ...tokens(fm.measure.word)]);
    const measureTokens = new Set(getCatalog().measures.filter(m => !m.hidden).flatMap(m => tokens(m.name)).filter(t => t.length >= 4 && !/^\d+$/.test(t) && !generic.has(language.singular(t)) && !generic.has(t)));
    const otherMeasure = tokens(rest).some(t => measureTokens.has(t) || measureTokens.has(language.singular(t)));
    const onlyCount = !otherMeasure && leftoverOk(question, consumed);
    if (isList || otherMeasure || !(COUNT_WORDS.test(rest) || onlyCount)) {
      // Not a count ("sales of active customers", "list inactive customers"): the AI plans it, with the flag as a filter.
      return { plan: { intent: "data", filters: [flagFilter(fm)] }, complete: false, kind: "flagFilter" };
    }
    const plan = { intent: "data", measures: [fm.measure.name] };
    if (groupBy) plan.groupBy = groupBy;
    if (yf) plan.filters = [yf];
    return { plan, complete: byOk && onlyCount, kind: "flagCount" };
  }

  // "how many routes / number of different invoices" when no report measure is about that thing:
  // count the different values of its column straight from the table (a report measure wins if one exists).
  function rawCountRule(question) {
    const q = String(question).toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim();
    // ("total customers", "show me total customer": a count too, when the words name a list and no figure,
    // live 23 Oct 2026; "total sales" names a figure and is left alone)
    const m = q.match(/\b(?:how many|total number of|number of|no of|count of|count|total)\s+(?:different\s+|distinct\s+|unique\s+)?([a-z ]+?)(?=\s+(?:are|is|do|did|does|we|there|by|per|in|for|during|on|have|has|with|from|of)\b|$)/);
    if (!m) return null;
    const noun = m[1].trim();
    const head = language.singular(noun.split(" ").pop());
    if (!head) return null;
    const catalog = getCatalog();
    // (hidden figures count too when ASKMYMODEL_HIDDEN_FIELDS=use: "# of Order" kept hidden is still the order count)
    const useHid = require("../config/config").CONFIG.hiddenFields !== "hide";
    // (never one named only with everyday words, "Total Customer": a hidden helper, not the report's count)
    const EVERY = /^(amount|total|value|count|number|sum|sale|sales|qty|quantity|volume|customer|customers|item|items|product|products|no|of|nos|num|unique|distinct|different)$/;
    const plainHidden = x => useHid && !require("../powerbi/model-catalog").DESIGN_HELPER.test(x.name) && !tokens(x.name).every(t => EVERY.test(t));
    const visible = catalog.measures.filter(x => !x.hidden || plainHidden(x));
    if (/^total\b/.test(m[0]) && visible.some(x => language.singular(tokens(x.name)[0] || "") === head)) return null;
    // "how many no sales customers", "how many new customers": a kind of customer, never all of them (audit
    // 23 Oct 2026: answered with the report's Customer Count). A measure named for exactly that kind is used;
    // otherwise the question is left to the planner.
    const words = noun.split(" ").filter(Boolean);
    // (2.2.26) another figure named beside the count and joined to it ("order value and number of deliveries by
    // salesman"): a question about two figures, for the figure rules or the AI; this rule answers the count alone
    // (live test 26 Nov 2026: refused as "Deliveries is a count, not a value")
    const before = q.slice(0, m.index).trim(), after = q.slice(m.index + m[0].length).trim();
    const outside = `${before} ${after}`.trim();
    try {
      const named = t => Boolean(t && require("./shapes").namedMeasure(t));
      const JOINS = "and|vs|versus|plus|with|along with|against|compared to|compared with";
      if ((new RegExp(`(?:^| )(?:${JOINS})$`).test(before) && named(before.replace(new RegExp(` ?(?:${JOINS})$`), "")))
        || (new RegExp(`^(?:${JOINS}) `).test(after) && named(after.replace(new RegExp(`^(?:${JOINS}) `), "")))) return null;
    } catch { /* read as before */ }
    // ("total sales value": a figure named with "total", read by the figure rules, not a count)
    if (words.length > 1 && /^total\b/.test(m[0])) return null;
    if (words.length > 1) {
      const kind = visible.find(x => { const ts = tokens(x.name).map(t => language.singular(t)); return words.every(w => ts.includes(language.singular(w))); });
      if (!kind) return null;
      const plan = { intent: "data", measures: [kind.name] };
      const yf = yearFilter(question);
      if (yf) plan.filters = [yf];
      return { plan, complete: leftoverOk(question, [m[0], "are there do we have", ...(yf ? [yf.value] : [])]), kind: "rawCount" };
    }
    // A report measure that is only a count of it ("Customer Count", "No of Routes", "Total Customers") wins.
    // One that counts a kind of it ("No Sales Customers", "Route Discipline") does not: that is another question.
    const COUNT_WORD = /^(count|counts|number|no|nos|num|qty|total|of)$/;
    const counts = x => { const ts = tokens(x.name); return ts.some(t => language.singular(t) === head) && ts.some(w => COUNT_WORD.test(w)) && ts.every(w => language.singular(w) === head || COUNT_WORD.test(w)); };
    const own = visible.find(counts);
    // (17 Dec 2026, variety test: "how many customers have outstanding" answered with Customer Count) a figure named for
    // the thing counted and the question's other words ("Customers with Outstanding"), exactly one: that kind is asked
    {
      const stemOf = w => { try { return require("./retrieval").wordsOf(w)[0] || language.singular(w); } catch { return language.singular(w); } };
      const saidHere = new Set(tokens(outside).filter(t => !STOP.has(t)).map(stemOf));
      const named = visible.filter(x => {
        const ts = tokens(x.name);
        if (ts.length < 2 || language.singular(ts[0]) !== head) return false;
        const extra = ts.slice(1).filter(w => !STOP.has(w) && !COUNT_WORD.test(w) && !/^(with|without|who|that|having)$/.test(w));
        return extra.length > 0 && extra.every(w => saidHere.has(stemOf(w)));
      });
      if (named.length === 1) {
        const plan = { intent: "data", measures: [named[0].name] };
        const yf = yearFilter(question);
        if (yf) plan.filters = [yf];
        return { plan, complete: leftoverOk(question, [m[0], tokens(named[0].name).join(" "), "are there do we have has having that who which with", ...(yf ? [yf.value] : [])]), kind: "rawCount" };
      }
    }
    // (2.2.26) "how many items did Panda order": a count figure of the report named by the thing counted together
    // with another word of the question ("# of Ordered Items": items + order), before the plain count of the list,
    // which no period or customer narrows (live test 26 Nov 2026: failed as "couldn't match"). Exactly one such
    // figure, or it is not read here.
    if (!own) {
      const stem = w => { try { return require("./retrieval").wordsOf(w)[0] || language.singular(w); } catch { return language.singular(w); } };
      const said = new Set(tokens(outside).filter(t => !STOP.has(t)).map(stem));
      const kinds = visible.filter(x => {
        const ts = tokens(x.name);
        if (!ts.some(t => language.singular(t) === head) || !(ts.some(w => COUNT_WORD.test(w)) || /#/.test(x.name))) return false;
        const extra = ts.filter(w => language.singular(w) !== head && !COUNT_WORD.test(w));
        return extra.length > 0 && extra.every(w => said.has(stem(w)));
      });
      if (kinds.length === 1) return { plan: { intent: "data", measures: [kinds[0].name] }, complete: false, kind: "rawCount", counted: head };
    }
    if (own) {
      const plan = { intent: "data", measures: [own.name] };
      const yf = yearFilter(question);
      if (yf) plan.filters = [yf];
      return { plan, complete: leftoverOk(question, [m[0], "are there do we have different distinct unique", ...(yf ? [yf.value] : [])]), kind: "rawCount" };
    }
    const col = language.nounColumn(noun);
    if (!col) return null;
    const plan = { intent: "data", measures: [`DISTINCTCOUNT(${ref(col)})`] };
    const consumed = [m[0], "are there do we have different distinct unique"];
    const by = q.slice(m.index + m[0].length).match(/\b(?:by|per|for each|for every|each|every)\s+([a-z ]+?)\s*(?:\b(?:in|for|during|on)\b|$)/);
    let complete = true;
    if (by) { const g = language.nounColumn(by[1].trim()); if (g) { plan.groupBy = [ref(g)]; consumed.push(by[0]); } else complete = false; }
    const yf = yearFilter(question);
    if (yf) { plan.filters = [yf]; consumed.push(yf.value); }
    return { plan, complete: complete && leftoverOk(question, consumed), kind: "rawCount" };
  }

  // "which routes declined most", "top 5 items that grew most", "routes with the biggest drop", "which areas'
  // wastage rose most": the members of one list ranked by their change between the question's two periods
  // (the periods and the order come from the period reader). Read by code: live 23 Oct 2026 this went to the AI
  // (10 s) and came back with a "top 10" nobody asked for.
  const DOWN_VERBS = "declined|declining|dropped|dropping|fell|fallen|falling|decreased|decreasing|went down|gone down|reduced|lost|worsened";
  const UP_VERBS = "grew|grown|growing|increased|increasing|rose|risen|rising|went up|gone up|improved|gained";
  const DOWN_NOUNS = "decline|drop|fall|decrease|reduction|loss|decliners|fallers";
  const UP_NOUNS = "growth|increase|rise|gain|improvement|growers|risers|gainers";
  const TIME_NOUNS = /^(day|days|date|dates|week|weeks|month|months|quarter|quarters|year|years|period|periods)$/;
  function changeRankRule(question) {
    const q = String(question).toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim();
    const lead = "(?:(?:which|what|show(?: me)?|list|give(?: me)?|tell me)\\s+)?(?:(?:the|all)\\s+)?(?:(?:top|first)\\s+(\\d{1,3})\\s+)?";
    const shapes = [
      // which routes declined most · top 5 items that grew the most · which routes sales fell most · which areas have declined most in wastage
      new RegExp(`^${lead}([a-z][a-z ]*?)\\s+(?:that\\s+|which\\s+|who\\s+)?(?:have\\s+|has\\s+|had\\s+|did\\s+)?(${DOWN_VERBS}|${UP_VERBS})(?:\\s+the)?\\s+(?:most|more|maximum|max|the\\s+most)(?:\\s+in\\s+([a-z][a-z %]*))?$`),
      // routes with the biggest drop · items with the highest growth in sales
      new RegExp(`^${lead}([a-z][a-z ]*?)\\s+with\\s+(?:the\\s+)?(?:biggest|largest|highest|most|maximum|max|greatest|steepest|sharpest)\\s+(${DOWN_NOUNS}|${UP_NOUNS})s?(?:\\s+in\\s+([a-z][a-z %]*))?$`),
      // top 10 declining routes · biggest falling items
      new RegExp(`^(?:(?:which|what|show(?: me)?|list)\\s+)?(?:(?:the|all)\\s+)?(?:(?:top|first|biggest|most)\\s+(\\d{1,3})?\\s*)?(declining|falling|dropping|decreasing|growing|rising|increasing)\\s+([a-z][a-z ]*?)$`)
    ];
    for (let i = 0; i < shapes.length; i++) {
      const m = q.match(shapes[i]);
      if (!m) continue;
      const top = m[1] ? Number(m[1]) : null;
      const [words, verb, inWhat] = i === 2 ? [m[3], m[2], null] : [m[2], m[3], m[4]];
      const down = new RegExp(`^(?:${DOWN_VERBS}|${DOWN_NOUNS}|declining|falling|dropping|decreasing)s?$`).test(verb);
      // the list, and maybe the figure after it ("routes sales", "areas wastage")
      const ws = words.split(" ");
      let col = null, measure = null;
      for (let k = ws.length; k >= 1 && !col; k--) {
        const noun = ws.slice(0, k).join(" ");
        if (TIME_NOUNS.test(noun)) return null;
        const c = language.nounColumn(noun);
        if (!c) continue;
        const rest = [...ws.slice(k), ...(inWhat ? [inWhat] : [])].join(" ").trim();
        if (rest) { const named = measureNamed(rest, new Set()); if (!named || named.ambiguous || tokens(rest).some(t => !STOP.has(t) && !named.words.includes(t))) continue; measure = named.measure; }
        col = c;
      }
      if (!col) return null;
      if (!measure) measure = language.detectMeasure("");
      if (!measure) return null;
      const plan = { intent: "data", measures: [measure], groupBy: [ref(col)] };
      if (top && top > 0 && top <= 100) plan.top = top;
      return { plan, complete: true, kind: "changeRank", direction: down ? "ASC" : "DESC" };
    }
    return null;
  }

  const ruleFor = question => {
    const fm = flagMatch(question);
    if (!fm) return withinRule(question) || datePointRule(question) || changeRankRule(question) || rawCountRule(question);
    // Another shape around the flag ("latest sales date of active customers"): that rule, plus the flag filter.
    const rest = fm.q.replace(fm.text, " ").trim();
    const base = withinRule(rest) || datePointRule(rest);
    if (base) { base.plan.filters = [...(base.plan.filters || []), flagFilter(fm)]; return base; }
    return flagRule(question, fm);
  };

  // Fix the shape of an AI plan with what the rule understood for certain.
  function applyRule(plan, rule) {
    if (!rule || !plan || typeof plan !== "object") return plan;
    const catalog = getCatalog();
    const isMeasure = name => catalog.measures.some(m => m.name.toLowerCase() === String(name).replace(/^\[|\]$/g, "").toLowerCase());
    const aiMeasures = (Array.isArray(plan.measures) ? plan.measures : []).filter(isMeasure);
    const out = { ...plan, intent: "data" };
    if (rule.kind === "flagCount") {
      const flagCol = getDerived().find(d => d.name === rule.plan.measures[0])?.flag.column.toLowerCase();
      out.measures = rule.plan.measures;
      if (rule.plan.groupBy) out.groupBy = rule.plan.groupBy;
      out.filters = (Array.isArray(plan.filters) ? plan.filters : []).filter(f => String(f?.column || f?.field || "").toLowerCase().replace(/'/g, "") !== flagCol);
      for (const f of rule.plan.filters || []) if (!out.filters.some(x => String(x.column) === f.column)) out.filters.push(f);
      if (out.sort && typeof out.sort === "object" && (!out.sort.by || isMeasure(out.sort.by))) out.sort = { ...out.sort, by: rule.plan.measures[0] };
      delete out.having; delete out.compare; delete out.datePoint; delete out.within;
      return out;
    }
    if (rule.kind === "rawCount") {
      out.measures = rule.plan.measures;
      if (rule.plan.groupBy) out.groupBy = rule.plan.groupBy;
      // (2.2.26) a count is never broken down by the thing it counts ("how many items did Panda order" by item)
      else if (rule.counted && Array.isArray(out.groupBy)) {
        out.groupBy = out.groupBy.filter(g => !String(g).toLowerCase().split(/[^a-z0-9]+/).some(w => w && (language.singular(w) === rule.counted || (w.length > rule.counted.length && w.startsWith(rule.counted)))));
        if (!out.groupBy.length) { delete out.groupBy; delete out.top; delete out.sort; }
      }
      if (out.sort && typeof out.sort === "object" && (!out.sort.by || isMeasure(out.sort.by))) out.sort = { ...out.sort, by: rule.plan.measures[0] };
      delete out.having; delete out.compare; delete out.datePoint; delete out.within;
      return out;
    }
    if (rule.kind === "flagFilter") {
      const f0 = rule.plan.filters[0];
      out.filters = (Array.isArray(plan.filters) ? plan.filters : []).filter(f => String(f?.column || f?.field || "").toLowerCase().replace(/'/g, "") !== f0.column.toLowerCase());
      out.filters.push(f0);
      return out;
    }
    if (rule.kind === "within") {
      const scopeCol = String(rule.plan.within.column).toLowerCase();
      out.filters = (Array.isArray(plan.filters) ? plan.filters : []).filter(f => String(f?.column || f?.field || "").toLowerCase().replace(/'/g, "") !== scopeCol);
      Object.assign(out, { groupBy: rule.plan.groupBy, sort: rule.plan.sort, top: rule.plan.top, within: rule.plan.within });
      if (!aiMeasures.length) out.measures = rule.plan.measures;
      else { out.measures = aiMeasures; out.sort = { ...rule.plan.sort, by: aiMeasures[0] }; }
      delete out.having; delete out.compare; delete out.datePoint;
    } else {
      const dt = catalog.dateTable;
      out.datePoint = rule.plan.datePoint;
      out.measures = aiMeasures.length ? aiMeasures : rule.plan.measures;
      const keep = g => !(dt && String(typeof g === "object" ? g.table : g).replace(/^'/, "").startsWith(dt.table));
      out.groupBy = rule.plan.groupBy || (Array.isArray(plan.groupBy) ? plan.groupBy.filter(g => g && keep(g)) : []);
      // Dates the AI invented for "maximum date" (e.g. 2099-12-31) are dropped; years stay.
      out.filters = (Array.isArray(plan.filters) ? plan.filters : []).filter(f => !/\[date\]$/i.test(String(f?.column || f?.field || "")));
      if (rule.plan.filters) for (const f of rule.plan.filters) if (!out.filters.some(x => String(x.column) === f.column)) out.filters.push(f);
      delete out.sort; delete out.top; delete out.having; delete out.compare; delete out.within;
    }
    // A flag that came with the question ("... of active customers") is always kept.
    for (const f of rule.plan.filters || []) {
      if (!f.flag) continue;
      out.filters = Array.isArray(out.filters) ? out.filters : [];
      if (!out.filters.some(x => String(x.column || x.field || "").toLowerCase() === f.column.toLowerCase())) out.filters.push(f);
    }
    return out;
  }

  return { ruleFor, applyRule };
}

module.exports = { createRules };
