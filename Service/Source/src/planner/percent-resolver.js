"use strict";
// Which of the report's figures a percentage question names ("wastage %", "serviced %", "on-time rate",
// "% of returns"), worked out from the viewer's own model metadata only. In order:
//   1. exact     a visible percentage figure's own model name is in the question ("total serviced %")
//   2. alias     a phrase the report's glossary approves for a visible percentage figure ("spoilage rate")
//   3. metadata  a visible percentage figure for that concept: its words before %/percent/rate/ratio are the
//                concept itself ("wastage %" = Wastage % on Sales), else end with it and add one describing word
//                ("serviced %": Total Serviced % AND Unplanned Serviced % -> asked which, neither preferred),
//                else its description names the concept as a share / rate
//   4. clarify   several figures fit equally: the question is asked back, with each figure as a choice
// A figure counts as a percentage when its name says so (%, percent, rate, ratio) or its format string does
// (formatting.js isPercentMeasure); an amount never answers a percentage question, a hidden figure is never
// used (said instead), and a formatting helper ("Sales % color", "Stales % Font Color") is no figure at all.
// Returns { measure, level, phrase } | { clarify: [names], phrase } | { hidden: [names], phrase } |
// { amountOnly: name, phrase } | { none: true, phrase } | null (the question names no percentage).
const { cat, language, plannerMeasures } = require("../powerbi/state");
const { measureRefsIn } = require("./glossary-check");

const PCT_WORD = /^(?:%|percent|percentage|percentages|pct|rate|rates|ratio|ratios)$/;
// ("No Sales %" is no answer to "sales %"; "Unplanned Serviced %" is one answer to "serviced %")
const NEG = /^(?:no|non|not|zero|without|never)$/;
const HELPER = /\b(?:colou?r|chip|bg|icon|font|led|display|format|label|title|tooltip|arrow|indicator|sort|order)\b/i;
// words around a percentage that say how it is shown, never which figure it is
const IGNORE = new Set(("what is was are were did does do the our my show me give tell get see a an please of in by for to trend trends " +
  "monthly weekly daily yearly quarterly annual month week day year quarter wise over plot draw display list how has have " +
  "changed change growth this last current previous each every total overall").split(" "));
const norm = x => String(x || "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\s*%\s*/g, " % ").replace(/\s+/g, " ").trim();
const one = w => String(w).replace(/ies$/, "y").replace(/([^s])s$/, "$1");
const isRate = m => {
  const { rateLike } = require("./calculations");
  return rateLike(m.name);
};
const helper = m => HELPER.test(String(m.name).replace(/_/g, " "));

// The concept the % is of, as the question's own words: "monthly trend of wastage %" -> ["wastage"];
// "% of good returns" -> ["good", "returns"]; null when no % word.
function conceptOf(question) {
  const w = norm(question).split(" ").filter(Boolean);
  for (let i = 0; i < w.length; i++) {
    if (!PCT_WORD.test(w[i])) continue;
    // ("80% of sales", "above 5 %": a number, not a percentage figure)
    if (/^\d/.test(w[i - 1] || "")) continue;
    const before = [];
    // (16 Dec 2026, live: "good returns as a % of sales" was read as a sales %) "X as a % of Y" is X's percentage
    const from = w[i - 1] === "a" && w[i - 2] === "as" ? i - 3 : w[i - 1] === "as" ? i - 2 : i - 1;
    for (let k = from; k >= 0 && before.length < 3; k--) { if (IGNORE.has(w[k]) || PCT_WORD.test(w[k]) || /^\d/.test(w[k])) break; before.unshift(w[k]); }
    // ("sales as a % of target": X and Y, a figure carrying both is looked for first; X alone otherwise)
    if (before.length && from !== i - 1 && w[i + 1] === "of") {
      const of = [];
      for (let k = i + 2; k < w.length && of.length < 3; k++) { if (IGNORE.has(w[k]) || PCT_WORD.test(w[k])) break; of.push(w[k]); }
      if (of.length) return { words: before, pctWord: w[i], ofWords: of };
    }
    if (before.length) return { words: before, pctWord: w[i] };
    // "% of returns", "percentage of wastage", "rate of return"
    if (w[i + 1] === "of") {
      const after = [];
      for (let k = i + 2; k < w.length && after.length < 3; k++) { if (IGNORE.has(w[k]) || PCT_WORD.test(w[k])) break; after.push(w[k]); }
      if (after.length) return { words: after, pctWord: w[i], of: true };
    }
  }
  return null;
}

// a figure's own words before its first %/percent/rate/ratio word (its whole name when only its format says %).
// Its model name only: a display label may drop a word ("Total Serviced %" shown as "Serviced %"), and a dropped
// word must not make one of two figures look like the plain one (brief 23 Oct 2026, "serviced %")
const heads = m => {
  return [m.name].map(t => {
    const ws = norm(t).split(" ").filter(Boolean);
    const i = ws.findIndex(x => PCT_WORD.test(x));
    return (i > 0 ? ws.slice(0, i) : i === 0 ? [] : ws).map(one);
  }).filter(h => h.length);
};
const tiersFor = (list, concept, withDescription = true) => {
  const c = concept.map(one);
  const exactHead = list.filter(m => heads(m).some(h => h.length === c.length && h.every((x, i) => x === c[i])));
  const qualified = list.filter(m => heads(m).some(h => h.length > c.length && !NEG.test(h[0]) && c.every((x, i) => h[h.length - c.length + i] === x)));
  // (a description names the concept as what the share IS, "Wastage as a share of sales" / "percentage of
  // orders delivered on time", never merely a word in it: "share of net sales value" is no sales %)
  const cp = c.map(w => `${w.replace(/[^a-z0-9]/g, "")}s?`).join(" ");
  const said = d => ` ${norm(d)} `;
  const described = withDescription ? list.filter(m => m.description && (new RegExp(` ${cp} (?:as a |as an |as |a )?(?:share|percent|percentage|proportion|rate|ratio|%) `).test(said(m.description))
    || new RegExp(` (?:share|percentage|proportion|rate|%) of (?:the )?${cp} `).test(said(m.description)))) : [];
  return [exactHead, qualified, described];
};

// several names that are one figure in different units ("Load Cut %", "Load Cut % (Pcs)"): the one without a unit, else null
const UNIT_TAIL = /\s*\((?:pcs|pieces|ltr|ltrs|litres?|liters?|kgs?|units?|cases?|cartons?)\)\s*$/i;
function plainOfUnitVariants(names) {
  if (!Array.isArray(names) || names.length < 2) return null;
  const base = new Set(names.map(n => String(n).replace(UNIT_TAIL, "").trim()));
  return base.size === 1 ? names.find(n => !UNIT_TAIL.test(n)) || null : null;
}
// (2.2.55: "competitor share of shelf %" asked Competitor SOS % or Northfield SOS Share %) of several, the one whose own name holds
// a word the question says beside the percentage; none or more than one: asked, as before
function byOtherWords(names, q, phrase) {
  const said = new Set(q.trim().split(" ").map(one)), skip = new Set([...phrase.split(" ").map(one), "share", "of", "the", "by", "vs", "total", "all", "our"]);
  const hit = names.filter(n => norm(n).split(" ").map(one).some(w => w.length >= 3 && !PCT_WORD.test(w) && !skip.has(w) && said.has(w)));
  return hit.length === 1 ? hit[0] : null;
}
function resolvePercent(question) {
  const q = ` ${norm(question)} `;
  const concept = conceptOf(question);
  const visible = plannerMeasures().filter(m => isRate(m) && !helper(m));
  // 1. a visible percentage figure named in full (its model name), the longest one
  const full = visible.filter(m => norm(m.name).length >= 3 && q.includes(` ${norm(m.name)} `)).sort((a, b) => norm(b.name).length - norm(a.name).length);
  if (full.length && (full.length === 1 || norm(full[0].name).length > norm(full[1].name).length)) return { measure: full[0].name, level: "exact", phrase: norm(full[0].name) };
  if (!concept) return null;
  const phrase = concept.words.join(" ");
  // 2. an approved glossary phrase for a visible percentage figure ("spoilage rate" -> Wastage % on Sales)
  const aliasHits = new Map(), allNames = cat().measures.map(x => x.name);
  for (const t of language.terms()) {
    if (!/^\s*the measure\b/i.test(String(t?.means || ""))) continue;
    const name = measureRefsIn(t.means, allNames)[0];
    const m = name && visible.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!m) continue;
    for (const alt of String(t.term).toLowerCase().split(/\s*[/,;|]\s*|\s+or\s+/).map(norm).filter(a => a.length >= 3)) {
      // (the longest approved phrase found is the one the question uses: "first time fix rate", not "fix rate")
      if (q.includes(` ${alt} `) && (alt.split(" ").some(x => PCT_WORD.test(x)) || alt.split(" ").map(one).join(" ").includes(concept.words.map(one).join(" ")))
        && alt.length > (aliasHits.get(m.name) || "").length) aliasHits.set(m.name, alt);
    }
  }
  if (aliasHits.size === 1) { const [[name, alt]] = [...aliasHits]; return { measure: name, level: "alias", phrase: alt }; }
  if (aliasHits.size > 1) {
    const own = byOtherWords([...aliasHits.keys()], q, phrase);
    return own ? { measure: own, level: "alias", phrase: aliasHits.get(own) } : { clarify: [...aliasHits.keys()], phrase };
  }
  // 3. the figures for that concept, the closest kind of match first; 4. several equally close: asked which
  if (concept.ofWords) {
    const both = tiersFor(visible, [...concept.words, ...concept.ofWords]).find(t => t.length);
    if (both && both.length === 1) return { measure: both[0].name, level: "metadata", phrase };
  }
  for (const tier of tiersFor(visible, concept.words)) {
    if (tier.length === 1) return { measure: tier[0].name, level: "metadata", phrase };
    // (16 Dec 2026, 58-question test: "load cut percentage" asked Load Cut % or Load Cut % (Pcs)) the same figure in
    // another unit only: the plain one, as the report shows it; a unit asked in words names the other ("in pieces")
    const plain = plainOfUnitVariants(tier.map(m => m.name));
    if (plain) return { measure: plain, level: "metadata", phrase };
    if (tier.length > 1) {
      const own = byOtherWords(tier.map(m => m.name), q, phrase);
      return own ? { measure: own, level: "metadata", phrase } : { clarify: tier.map(m => m.name), phrase };
    }
  }
  // none visible: one kept hidden is said so (never used); an amount is never shown as a percentage
  const hidden = cat().measures.filter(m => m.hidden && isRate(m) && !helper(m));
  const hiddenHit = tiersFor(hidden, concept.words, false).find(t => t.length);
  // (24 Nov 2026, ASKMYMODEL_HIDDEN_FIELDS=use: a hidden percentage figure is the answer, as a visible one would be)
  if (hiddenHit && require("../config/config").CONFIG.hiddenFields !== "hide") {
    if (hiddenHit.length === 1) return { measure: hiddenHit[0].name, level: "metadata", phrase };
    return { clarify: hiddenHit.map(m => m.name), phrase };
  }
  if (hiddenHit) return { hidden: hiddenHit.map(m => m.name), phrase };
  const c = concept.words.map(one);
  const amounts = plannerMeasures().filter(m => !isRate(m) && c.every((x, i) => one(norm(m.name).split(" ")[i] || "") === x));
  const amount = amounts.sort((a, b) => a.name.length - b.name.length)[0];
  if (amount) return { amountOnly: amount.name, phrase };
  return { none: true, phrase };
}

// Every visible figure that could answer the question's percentage (for checking an AI plan): the resolved one,
// or the choices it would be asked between. Empty when the question names no percentage or no figure fits.
function percentChoices(question) {
  const r = resolvePercent(question);
  if (!r) return null;
  return { phrase: r.phrase, names: r.measure ? [r.measure] : r.clarify || [], hidden: r.hidden || [], amountOnly: r.amountOnly || null };
}

module.exports = { percentChoices, resolvePercent };
