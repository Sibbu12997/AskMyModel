"use strict";
const { checkGlossary, measureRefsIn } = require("./glossary-check");
// Business wording for everything the user sees: measure and column names from the model are
// never shown. Display names and nouns come from business-glossary.json ("displayNames", "nouns");
// anything not listed gets a cleaned-up automatic name.
const fs = require("fs");

const path = require("path");
const { dashboardWords, readDashboard } = require("./dashboard-words");
function readGlossary(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) {
    // a missing file is normal; one that can't be read or parsed (a typo in a hand edit) turns off every
    // business term, so it is said in the console
    if (file && e.code !== "ENOENT") console.warn(`Ask My Model: ${file} could not be read (${e.message}); its business terms are not used.`);
    return {};
  }
}

const ABBREVIATIONS = [[/\bAmt\b/gi, ""], [/\bAmount\b/gi, ""], [/\bVol\b/gi, "units"], [/\bQty\b/gi, "quantity"],
  [/\bLY\b/g, "last year"], [/\bPrD\b/g, "period"], [/\bCmp\b/g, "comparison"], [/\bCurrect\b/gi, "Current"]];

function autoLabel(name) {
  let s = String(name || "").replace(/_/g, " ");
  for (const [re, to] of ABBREVIATIONS) s = s.replace(re, to);
  s = s.replace(/\s{2,}/g, " ").trim();
  // Title Case model names read as sentence case in answers ("Sales Value USD" -> "Sales value USD"); acronyms stay.
  s = s.split(" ").map((w, i) => (i === 0 || /^[A-Z0-9#%&]{2,}$/.test(w) || /\d/.test(w) ? w : w.toLowerCase())).join(" ");
  return s || String(name || "");
}

// (2.2.52: each word's singular is worked out once; asked for every word of every figure's name at each reading)
const SINGULAR = new Map();
const singular = w => {
  const k = String(w || "");
  let s = SINGULAR.get(k);
  if (s === undefined) { s = singularOf(k); if (SINGULAR.size >= 20000) SINGULAR.clear(); if (k.length <= 80) SINGULAR.set(k, s); }
  return s;
};
const singularOf = w => {
  const s = String(w || "").toLowerCase().trim().replace(/\s+/g, " ");
  if (/salesmen$/.test(s)) return s.replace(/salesmen$/, "salesman");
  if (/ies$/.test(s)) return s.replace(/ies$/, "y");
  if (/(ss|us)$/.test(s)) return s;
  if (/(ches|shes|xes|ses)$/.test(s)) return s.replace(/es$/, "");
  return s.replace(/s$/, "");
};

const pluralize = w => (/[^aeiou]y$/.test(w) ? w.replace(/y$/, "ies") : /(s|x|ch|sh)$/.test(w) ? `${w}es` : `${w}s`);

// "Dim Customer" / "fact_sales" / "DimItem" -> "Customer" / "sales" / "Item"
const plainTable = t => String(t || "").replace(/^(dim|fact|d|f|tbl|vw)[\s_-]+/i, "").replace(/^(Dim|Fact)(?=[A-Z])/, "").replace(/_/g, " ").trim() || String(t || "");
const NAME_LIKE = /(^|\s)(name|description|desc|title)$/i;
// The thing a column lists, without any glossary: "Route Name" -> "route", "Item Description" -> "item",
// "Channel" -> "channel", Area[Area] -> "area".
// (1.26) database-style names read as words: "regionmstname" -> region, "salesmanname1" -> salesman,
// "routenameenglish" -> route, "subareaname" -> sub area (were shown as "regionmst", "salesmanname1s")
const JOINED = { subarea: "sub area", itemgroup: "item group", majorcategory: "major category", submajorcategory: "sub major category", subcategory: "sub category" };
function autoNoun(col) {
  const n = String(col.name || "").replace(/_/g, " ").trim().replace(/\s*\d+$/, "").replace(/(?<=[a-z])(english|eng)$/i, "").trim();
  const glued = n.match(/^([a-z]{3,}?)(?:mst|master)?(name|description|desc)$/);
  if (glued && !/\s/.test(n)) { const w = glued[1].replace(/(mst|master)$/, ""); return singular(JOINED[w] || w); }
  const m = n.match(/^(.*?)\s*(name|description|desc|title)$/i);
  if (m && m[1].trim()) return singular(m[1].replace(/[-.]+$/, "").trim());
  if (/^(name|description)$/i.test(n)) return singular(plainTable(col.table));
  return singular(n);
}

function withDashboard(g0, file, catalog, getPlannerColumns) {
  if (!g0 || typeof g0.dashboard !== "string" || !file) return g0;
  const dash = readDashboard(path.resolve(path.dirname(file), g0.dashboard));
  if (!dash) { console.warn(`Ask My Model: the report layout ${g0.dashboard} named in ${path.basename(file)} could not be read; the dashboard's names are not used.`); return g0; }
  const hand = g0.displayNames && typeof g0.displayNames === "object" ? g0.displayNames : {};
  const ignored = new Set((Array.isArray(g0.ignoreMeasures) ? g0.ignoreMeasures : []).map(x => String(x).toLowerCase()));
  const dw = dashboardWords(dash, catalog, { labelOf: n => (typeof hand[n] === "string" ? hand[n] : n), usable: n => !ignored.has(String(n).toLowerCase()) });
  const key = x => String(x).toLowerCase().replace(/#/g, " number ").replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim();
  const claimed = new Set(dw.terms.map(t => t.term));
  const split = term => String(term).split(/\s*[/,;|]\s*|\s+or\s+/).map(w => w.trim()).filter(Boolean);
  const terms = (Array.isArray(g0.terms) ? g0.terms : []).map(t => {
    if (!t || typeof t.term !== "string") return t;
    const keep = split(t.term).filter(w => !claimed.has(key(w)));
    return keep.length ? { ...t, term: keep.join(" / ") } : null;
  }).filter(Boolean);
  // (the glossary's name stays when the page's name is a code-like one: "# of Order", "Drop Size / Customer")
  const names = { ...hand };
  // (a name the pages use only most of the time replaces the glossary's when the glossary's isn't part of it:
  // "Order Net Amount" for "Order value", but "Sales" stays rather than "Sales Amt")
  const k = x => String(x).toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
  for (const [m, l] of Object.entries(dw.displayNames)) {
    if (/[#/]/.test(l) && typeof hand[m] === "string") continue;
    if (dw.mostly && dw.mostly.has(m) && typeof hand[m] === "string" && ` ${k(l)} `.includes(` ${k(hand[m])} `)) continue;
    names[m] = l;
  }
  // a list's name from the pages only fills a gap: a word the glossary or the model's own names already give a list keeps it
  const nouns = { ...(g0.nouns && typeof g0.nouns === "object" ? g0.nouns : {}) };
  let cols = [];
  try { cols = getPlannerColumns() || []; } catch { cols = []; }
  // (nor a word the glossary's terms already give a meaning: "region / area" -> the column Area[Area Name])
  const pageNouns = [];
  const termWords = new Set(terms.flatMap(t => split(t.term).map(w => singular(key(w)))));
  for (const [k, ref] of Object.entries(dw.nouns)) {
    if (Object.keys(nouns).some(n => singular(n.toLowerCase()) === singular(k)) || termWords.has(singular(k))) continue;
    if (cols.some(c => autoNoun(c) === singular(k))) continue;
    nouns[k] = ref; pageNouns.push(k);
  }
  // (page names are marked: the AI is told only those its question uses, in the question's own message, so the
  // instructions it gets for every question stay the same size; planning.js)
  return { ...g0, terms: [...terms, ...dw.terms.map(t => ({ ...t, page: true }))], displayNames: names, glossaryNames: hand, nouns, pageNouns, dashboardProblems: dw.problems, pageVisuals: dw.visuals || [] };
}

function createLanguage({ glossaryFile, getCatalog, getPlannerColumns, primaryMeasure }) {
  // (2.2.52) one entry per model read (each viewer has their own on the Service): with a single entry, two viewers asking
  // at the same time had the whole glossary read and checked again at every turn
  const caches = new WeakMap();
  const NO_CATALOG = {};
  // ...and the file's date is asked of the disk at most once a second (it was asked thousands of times a question, about
  // 40% of the time a question took, with every other viewer waiting); an edited glossary is still picked up, within a second
  const dates = new Map();
  const fileDate = file => {
    const had = dates.get(file), now = Date.now();
    if (had && now - had.at < 1000 && now >= had.at) return had.date;
    let date = null; try { date = fs.statSync(file).mtimeMs; } catch { date = null; }
    if (dates.size > 200) dates.clear();
    dates.set(file, { at: now, date });
    return date;
  };
  const load = () => {
    let stamp = "none";
    // The glossary can differ per report: glossaryFile may be a function returning the file for the active model.
    const file = typeof glossaryFile === "function" ? glossaryFile() : glossaryFile;
    const date = fileDate(file);
    stamp = date === null ? `none|${file}` : `${file}|${date}`;
    const catalog = getCatalog();
    const slot = catalog && typeof catalog === "object" ? catalog : NO_CATALOG;
    let cache = caches.get(slot) || { stamp: null, data: null };
    stamp += `|${catalog?.loadedAt || ""}|${(catalog?.measures || []).length}`;
    if (cache.stamp !== stamp) {
      const g0 = file ? readGlossary(file) : {};
      // (25 Nov 2026) the report's own pages: "dashboard": "../dashboards/<report>.json" (scripts\index-report.js)
      // gives the names the pages use for their figures and lists (dashboard-words.js). A page's name for a figure
      // wins over the glossary's use of the same words, so an answer matches the card or chart asked about.
      const g = withDashboard(g0, file, catalog, getPlannerColumns);
      // entries pointing at fields this report doesn't have, and words given two meanings, are not used
      const { problems, badTerms, badNouns, badMembers } = checkGlossary(g, catalog);
      const clean = o => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([k, v]) => !k.startsWith("_") && typeof v === "string"));
      const nouns = Object.fromEntries(Object.entries(clean(g.nouns)).filter(([k]) => !badNouns.has(k)));
      const terms = (Array.isArray(g.terms) ? g.terms : []).filter((t, i) => !badTerms.has(i));
      // "ask": words with several meanings the business chose to have asked ("category", "calls"): word -> the
      // phrases offered. "memberNames": the names shown for a list's values ("SML" -> "Saudi Arabia (SML)").
      // "ignoreMeasures": measures never offered to the AI or the rules (a test measure).
      const ask = Object.fromEntries(Object.entries(g.ask && typeof g.ask === "object" ? g.ask : {})
        .filter(([k, v]) => !k.startsWith("_") && Array.isArray(v) && v.length >= 2 && v.every(x => typeof x === "string")).map(([k, v]) => [k.toLowerCase(), v]));
      const memberNames = {};
      for (const [col, map] of Object.entries(g.memberNames && typeof g.memberNames === "object" ? g.memberNames : {})) {
        if (col.startsWith("_") || !map || typeof map !== "object" || badMembers.has(col)) continue;
        memberNames[col.replace(/'/g, "").toLowerCase()] = Object.fromEntries(Object.entries(map).filter(([k, v]) => !k.startsWith("_") && typeof v === "string"));
      }
      // "examples": questions the business answered by hand, each with its plan (retrieval.js offers the closest
      // ones to the AI as examples; never as answers)
      const examples = (Array.isArray(g.examples) ? g.examples : []).filter(e => e && typeof e.question === "string" && e.plan && typeof e.plan === "object" && !Array.isArray(e.plan)).slice(0, 200)
        .map(e => ({ question: e.question.slice(0, 300), plan: e.plan }));
      const ignoreMeasures = new Set((Array.isArray(g.ignoreMeasures) ? g.ignoreMeasures : []).filter(x => typeof x === "string").map(x => x.toLowerCase()));
      // "lowerIsBetter" / "higherIsBetter": measures whose rise is bad or good, when their names don't say (polarity.js)
      const names = v => (Array.isArray(v) ? v.filter(x => typeof x === "string") : []);
      const polarity = { lower: names(g.lowerIsBetter), higher: names(g.higherIsBetter) };
      // "overTime": { "OOS %": "OOS % Latest Date" } — the figure the report itself shows when that measure is
      // split by day / week / month (its trend chart), so a trend answer matches the report's trend
      const have = new Set((catalog?.measures || []).map(m => m.name.toLowerCase()));
      const overTime = Object.fromEntries(Object.entries(g.overTime && typeof g.overTime === "object" ? g.overTime : {})
        .filter(([k, v]) => !k.startsWith("_") && typeof v === "string" && have.has(k.toLowerCase()) && have.has(v.toLowerCase())));
      // (2.2.25) "balances": { "last": ["Closing Stock Amt"], "first": ["Begin Stock Amt"] } — figures that are the
      // stock (or any balance) on one day: a closing balance is taken on the last day of the period asked, an opening
      // one on the first, never added up over the days (balances.js). Only measures the report has.
      const balances = new Map();
      for (const side of ["last", "first"]) {
        for (const n of (g.balances && typeof g.balances === "object" && Array.isArray(g.balances[side]) ? g.balances[side] : [])) {
          if (typeof n === "string" && have.has(n.toLowerCase()) && !balances.has(n.toLowerCase())) balances.set(n.toLowerCase(), side);
        }
      }
      // (2.2.26) "unitPairs": [{ "pieces": "Closing Stock Qty (Pcs)", "litres": "Closing Stock Qty (Ltr)" }, ...] — the same
      // quantity in two units: the question's unit word picks one, and the answer offers the other. Only measures the report has.
      const unitPairs = (Array.isArray(g.unitPairs) ? g.unitPairs : []).filter(p => p && typeof p === "object" && typeof p.pieces === "string" && typeof p.litres === "string"
        && have.has(p.pieces.toLowerCase()) && have.has(p.litres.toLowerCase())).map(p => ({ pieces: p.pieces, litres: p.litres }));
      // (2.2.22) glossaryNames: the glossary's own names, kept when a page's name is shown instead: the business's words
      // still name the figure ("cancelled order value" is CancelledOrderNetSalesValue though its page calls it "Cancelled Order Amount")
      // (18 Dec 2026) "companyNames": the business's own names ("Northfield"): said in a question they mean the whole report
      // (company-names.js). Only a report that doesn't have the name in its data lists it.
      const companyNames = (Array.isArray(g.companyNames) ? g.companyNames : []).filter(x => typeof x === "string" && /[a-z]{2}/i.test(x) && x.trim().length <= 60).map(x => x.trim()).slice(0, 10);
      cache = { stamp, data: { displayNames: clean(g.displayNames), glossaryNames: clean(g.glossaryNames || g.displayNames), nouns, pageNouns: new Set(Array.isArray(g.pageNouns) ? g.pageNouns : []), terms, context: typeof g.context === "string" ? g.context : "", problems, ask, memberNames, ignoreMeasures, examples, polarity, overTime, balances, unitPairs, companyNames, pageVisuals: Array.isArray(g.pageVisuals) ? g.pageVisuals : [] } };
      caches.set(slot, cache);
    }
    return cache.data;
  };

  function glossaryLabel(name) {
    const { glossaryNames } = load();
    const hit = Object.keys(glossaryNames).find(k => k.toLowerCase() === String(name).toLowerCase());
    return hit ? glossaryNames[hit] : "";
  }
  function measureLabel(name) {
    const { displayNames } = load();
    const hit = Object.keys(displayNames).find(k => k.toLowerCase() === String(name).toLowerCase());
    if (hit) return displayNames[hit];
    // Raw-table plans (no report measure): "Rows of Dim Customer" -> "Number of customers".
    const rows = String(name).match(/^Rows of (.+)$/);
    if (rows) return /^(fact|f)[\s_]/i.test(rows[1]) ? `Number of ${plainTable(rows[1]).toLowerCase()} records` : `Number of ${pluralize(singular(plainTable(rows[1])))}`;
    // a plan's own aggregate ("SUM('Outstanding'[Outstanding])") reads like the builder's name for it
    const planAgg = String(name).match(/^\s*(SUM|AVERAGE|MIN|MAX|COUNT|DISTINCTCOUNT)\s*\(\s*'?(?:''|[^'[])*'?\s*\[((?:\]\]|[^\]])+)\]\s*\)\s*$/i);
    if (planAgg) return measureLabel(`${planAgg[1].charAt(0).toUpperCase()}${planAgg[1].slice(1).toLowerCase()} of ${planAgg[2].replace(/\]\]/g, "]")}`);
    const agg = String(name).match(/^(Sum|Average|Min|Max|Count|Distinctcount) of (.+)$/i);
    if (agg) {
      const what = String(agg[2]).replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\s{2,}/g, " ").trim().toLowerCase();
      const fn = agg[1].toLowerCase();
      if (fn === "distinctcount") return `Number of different ${pluralize(singular(what.replace(/\s+(code|key|id|no|number|name|description)$/, "")))}`;
      if (fn === "count") return `Number of ${what} entries`;
      return `${{ sum: "Total", average: "Average", min: "Lowest", max: "Highest" }[fn]} ${what}`;
    }
    return autoLabel(name);
  }

  // The thing a column lists, in plain words: Route[Route Name] -> "route".
  function columnNoun(col) {
    const catalog = getCatalog();
    const dt = catalog.dateTable;
    if (dt && col.table === dt.table) {
      const n = col.name.toLowerCase();
      if (/month/.test(n)) return "month";
      if (/quarter/.test(n)) return "quarter";
      if (/week/.test(n) && !/weekend|weekday/.test(n)) return "week";
      if (/weekend|weekday/.test(n)) return "day type";
      if (/year/.test(n)) return "year";
      return "day";
    }
    const { nouns } = load();
    const ref = `${col.table}[${col.name}]`.toLowerCase();
    // (a list's name from the report's pages is a word for it, not its name in answers: "item hierarchy" is a
    // drill-down of item groups, which stay "item groups")
    const { pageNouns } = load();
    const named = Object.entries(nouns).filter(([k, v]) => v.toLowerCase() === ref && !pageNouns.has(k)).map(([k]) => k);
    // Prefer the word that matches the table name ("item" for Items[Item Name], not "sku").
    const tableWord = singular(plainTable(col.table));
    // (2.2.26: first the word that is the column's own name, "ageing bucket" for Fact_Ageing[Ageing Bucket], not "ageing")
    if (named.length) { const own = autoNoun(col); return named.find(n => n === own) || named.find(n => n === tableWord) || named[0]; }
    return autoNoun(col);
  }

  // "route" / "routes" / "products" -> the column that lists them.
  // (a few everyday words for the same list: "clients" are customers)
  const SAME_NOUN = { client: "customer", buyer: "customer", purchaser: "customer" };
  function nounColumn(text) {
    const want = SAME_NOUN[singular(text)] || singular(text);
    if (!want) return null;
    const catalog = getCatalog();
    const { nouns } = load();
    const find = ref => { const m = String(ref).match(/^'?(.+?)'?\[(.+)\]$/); return m ? catalog.columns.find(c => c.table.toLowerCase() === m[1].toLowerCase() && c.name.toLowerCase() === m[2].toLowerCase()) : null; };
    const key = Object.keys(nouns).find(k => singular(k) === want);
    if (key) { const c = find(nouns[key]); if (c) return c; }
    const cols = getPlannerColumns().filter(c => /text|string/i.test(c.dataType || "") && !(catalog.dateTable && c.table === catalog.dateTable.table));
    // "items" -> the column whose own noun is "item" (Item Description, Item Name), then a table called Item(s).
    const byNoun = cols.filter(c => autoNoun(c) === want);
    const pick = list => list.find(c => NAME_LIKE.test(c.name)) || list.find(c => c.name.toLowerCase() === c.table.toLowerCase()) || list[0];
    if (byNoun.length) return pick(byNoun);
    const byTable = cols.filter(c => singular(plainTable(c.table)) === want);
    return byTable.length ? pick(byTable) : qualifiedColumn(want, cols);
  }
  // (2.2.56, "wastage % by product category" was split by item, customer category and major category at once) "<list> <group>":
  // the group that list belongs to, from the model's relationships (a product's category, never the customer's); of several
  // ("Major Category", "Sub Major Category") the plainest name. null when no group above that list is called so.
  function qualifiedColumn(want, cols) {
    const m = String(want).match(/^([a-z]{3,}) ([a-z]{3,})$/);
    if (!m) return null;
    const base = nounColumn(m[1]);
    if (!base || nounColumn(m[1]) === nounColumn(m[2])) return null;
    // (review: "route type" became the salesman's type) the list's own column of that name is asked, or the lists beside it
    const plainly = t => String(t).toLowerCase().replace(/[^a-z]/g, "");
    if (getCatalog().columns.some(c => c.table === base.table && plainly(c.name).endsWith(m[2]))) return null;
    const rels = (getCatalog().relationships || []).filter(r => r && r.active !== false && r.fromTable && r.toTable), above = new Map();   // group table -> how many steps above the list
    for (let edge = [base.table], step = 1; edge.length && above.size < 40; step++) { const next = [...new Set(rels.filter(r => edge.includes(r.fromTable) && !above.has(r.toTable) && r.toTable !== base.table).map(r => r.toTable))]; next.forEach(t => above.set(t, step)); edge = next; }
    const wordsOf = t => String(t).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(singular);
    const has = c => above.has(c.table) && !/code|key|id$/i.test(c.name) && (wordsOf(c.name).includes(m[2]) || wordsOf(plainTable(c.table)).some(w => w === m[2] || (w.length > m[2].length + 2 && w.endsWith(m[2]))));
    // (how much more its name says than "<list> <group>": Area 0, Sub Area 3, Major Category 5)
    const extra = t => { let x = plainly(t); for (const w of [m[2], plainly(base.table).replace(/^(?:dim|fact|dw|or)/, "").replace(/master$/, ""), m[1], "name", "description", "master"]) x = x.replace(w, ""); return x.length; };
    const size = c => Math.min(plainly(c.name).includes(m[2]) ? extra(c.name) : 99, plainly(c.table).includes(m[2]) ? extra(plainTable(c.table)) + 0.5 : 99);
    const hit = cols.filter(has).sort((a, b) => size(a) - size(b) || above.get(a.table) - above.get(b.table));
    return hit[0] || null;
  }

  // Which measure a question is about, from the glossary terms; the primary measure otherwise.
  // (fallback false: null when the question names no figure, instead of the report's main one)
  function detectMeasure(question, { fallback = true } = {}) {
    const catalog = getCatalog();
    const q = ` ${String(question).toLowerCase().replace(/[^a-z0-9% ]+/g, " ")} `;
    const byName = new Map(), allNames = catalog.measures.map(x => x.name);
    for (const m of catalog.measures) { const k = m.name.toLowerCase(); if (!byName.has(k)) byName.set(k, m); }
    const exists = name => byName.get(String(name).toLowerCase().trim());
    const units = /\b(units?|quantity|qty|volume|pieces|pcs|litres?|liters?|ltrs?|kgs?|kilos?|cases?|cartons?)\b/.test(q);
    const candidates = [];
    for (const t of load().terms) {
      if (!t || typeof t.term !== "string" || typeof t.means !== "string") continue;
      const named = measureRefsIn(t.means, allNames)[0];
      const m = named ? [null, named] : null;
      if (!m || !exists(m[1])) continue;
      for (const word of t.term.toLowerCase().split("/").map(s => s.trim()).filter(Boolean)) {
        // ("returns" also matches "return": a term written in the plural names the singular too)
        if (q.includes(` ${word} `) || q.includes(` ${word}s `) || (/[^s]s$/.test(word) && word.length > 4 && q.includes(` ${word.slice(0, -1)} `))) candidates.push({ measure: exists(m[1]).name, len: word.length, means: t.means });
      }
    }
    // a display label, or the measure's own name (visible, two words or more), in the question: the longest phrase wins ("gross sales" is
    // Gross Sales even when "Sales" is Sales Value's label); a label beats a term of the same length
    for (const [name, label] of Object.entries(load().displayNames)) {
      if (exists(name) && q.includes(` ${label.toLowerCase()} `)) candidates.push({ measure: exists(name).name, len: label.length + 0.5, means: "" });
    }
    for (const m of catalog.measures) {
      const n = m.name.toLowerCase().replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim();
      if (!m.hidden && n.includes(" ") && q.includes(` ${n} `)) candidates.push({ measure: m.name, len: n.length + 0.6, means: "" });
    }
    candidates.sort((a, b) => b.len - a.len);
    const best = candidates[0];
    if (best && units) {
      const alt = best.means.match(/Use ([A-Za-z0-9 %()#.\-]+?) only if the user says units/i);
      if (alt && exists(alt[1])) return exists(alt[1]).name;
    }
    if (best) return best.measure;
    if (!fallback) return null;
    return exists(primaryMeasure()) ? exists(primaryMeasure()).name : null;
  }

  // Replace model references that slip into notes ("Calendar[Year]", "Sales Amt") with plain words.
  function friendlyText(text) {
    const catalog = getCatalog();
    // Table names may contain spaces ("Sub Area[Sub Area]"), so try the longest matching tail of the words before "[".
    let s = String(text || "").replace(/(?<![A-Za-z])'?([A-Za-z][\w %&-]*?)'?\[([^\]]+)\]/g, (all, table, name) => {
      const words = table.split(" ");
      for (let i = 0; i < words.length; i++) {
        const t = words.slice(i).join(" ");
        const col = catalog.columns.find(c => c.table.toLowerCase() === t.toLowerCase() && c.name.toLowerCase() === name.toLowerCase());
        if (col) return `${words.slice(0, i).join(" ")}${i ? " " : ""}${columnNoun(col)}`;
      }
      return all;
    });
    const names = catalog.measures.map(m => m.name).filter(n => n.length >= 4).sort((a, b) => b.length - a.length);
    for (const n of names) {
      const re = new RegExp(`(^|[^\\w])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\w])`, "g");
      s = s.replace(re, (all, pre) => `${pre}${measureLabel(n).toLowerCase()}`);
    }
    return s;
  }

  // Words people use for the things a table lists: "Dim Customer" -> customer, plus glossary nouns
  // that point at one of its columns (outlet, shop, store...).
  function nounsForTable(table) {
    const out = new Set([singular(plainTable(table))]);
    for (const [k, v] of Object.entries(load().nouns)) {
      const m = String(v).match(/^'?(.+?)'?\[/);
      if (m && m[1].toLowerCase() === String(table).toLowerCase()) out.add(singular(k));
    }
    return [...out].filter(Boolean);
  }

  // The glossary's terms that are safe to use for this report (see glossary-check.js), and what was left out.
  const terms = () => load().terms;
  // The business name of a list's value, or null: memberLabel({ table, name }, "SML") -> "Saudi Arabia (SML)".
  const memberLabel = (col, value) => {
    const map = col && load().memberNames[`${col.table}[${col.name}]`.toLowerCase()];
    const key = map ? Object.keys(map).find(k => k.toLowerCase() === String(value).toLowerCase()) : undefined;
    return key === undefined ? null : map[key];
  };
  // A name typed in a question that is a business name of a value ("saudi arabia") -> { column, value } or null.
  const memberAlias = text => {
    const t = String(text || "").toLowerCase().trim();
    if (!t) return null;
    for (const [col, map] of Object.entries(load().memberNames)) {
      for (const [value, label] of Object.entries(map)) {
        const names = [label.toLowerCase(), label.toLowerCase().replace(/\s*\([^)]*\)\s*$/, "")];
        if (names.includes(t)) {
          const c = getCatalog().columns.find(x => `${x.table}[${x.name}]`.toLowerCase() === col);
          // a number column ("Type" 1, 2, 3) is filtered by the number
          if (c) return { column: `${c.table}[${c.name}]`, value: /int|double|decimal|number|currency/i.test(c.dataType || "") && Number.isFinite(Number(value)) ? Number(value) : value };
        }
      }
    }
    return null;
  };
  const askChoices = () => load().ask;
  const overTime = () => load().overTime || {};
  const balances = () => load().balances || new Map();
  const unitPairs = () => load().unitPairs || [];
  const companyNames = () => load().companyNames || [];
  // (2.2.26) the report's titled charts: [{ key, title, page, measures, groupBy }] (dashboard-words.js)
  const pageVisuals = () => load().pageVisuals || [];
  const glossaryExamples = () => load().examples || [];
  const nounWords = () => Object.keys(load().nouns);
  const ignoredMeasures = () => load().ignoreMeasures;
  const glossaryProblems = () => load().problems;
  const glossaryContext = () => load().context;
  const polarity = () => load().polarity || { lower: [], higher: [] };

  // the measures the glossary names, in its order (the business's main figures first)
  const labelledMeasures = () => Object.keys(load().displayNames).filter(k => !k.startsWith("_"));

  // (2.2.26) The figure the glossary gives for a value figure when the viewer says units, quantity or volume
  // ("the measure Good Return (a value). Use Good Return Volume only if the user says units, quantity or volume"):
  // the name of that other figure, or null. Read from the glossary's own words, for any plan (code's or the AI's).
  function unitsAlternative(measureName) {
    const catalog = getCatalog();
    const exists = name => catalog.measures.find(m => m.name.toLowerCase() === String(name).toLowerCase().trim());
    const names = catalog.measures.map(x => x.name);
    for (const t of load().terms) {
      if (!t || typeof t.means !== "string") continue;
      const alt = t.means.match(/Use ([A-Za-z0-9 %()#.\-]+?) only if the user says units/i);
      if (!alt || !exists(alt[1])) continue;
      const main = measureRefsIn(t.means, names)[0];
      if (main && String(main).toLowerCase() === String(measureName).toLowerCase()) return exists(alt[1]).name;
    }
    return null;
  }

  return { measureLabel, glossaryLabel, labelledMeasures, columnNoun, nounColumn, detectMeasure, friendlyText, singular, nounsForTable, terms, glossaryProblems, glossaryContext,
    memberLabel, memberAlias, askChoices, glossaryExamples, nounWords, ignoredMeasures, polarity, overTime, balances, unitsAlternative, pageVisuals, unitPairs, companyNames };
}

module.exports = { createLanguage, singular, pluralize, autoNoun, plainTable };
