"use strict";
// The words of a question an answer did not use (2.2.25, the owner's decision of 26 Nov 2026: "answer with note").
// A small AI plans the questions code can't read whole; it may leave out a word that changes the meaning ("credit
// sales by area", "sales for new customers only", "sales net of returns" came back as plain sales by area). Code
// checks every content word of the question against what the plan really uses: its figures (name, label, the
// glossary's and the pages' words for them, their kind: value, quantity, count, percent), its lists and filters
// (table, column, the list's noun, the members named), and the business terms for any of those. Words that only ask,
// rank, compare, set a period, pick a chart or are polite never count. What is left is said on the answer card, as
// typed: never dropped quietly, never guessed at.
//   unusedWords(question, plan, { language, resolveColumn, catalog, figurePhrases }) -> ["credit", ...] (at most 4)

const { wordsOf } = require("../planner/retrieval");

// Words that never name a figure, a list or a member: asking, politeness, ranking, comparing, conditions, calculations,
// periods, charts, amounts written out. (A word here can't be reported as unused; nor can it make a plan "use" it.)
const NEUTRAL = new Set(("data report reports dashboard figure figures number numbers detail details breakdown wise " +
  "like look looks looking doing perform performance performing overview summary status info information insight insights " +
  "kindly need want wanted know see check find get let lets tell much many ok okay also just now then here there really " +
  "exact exactly approx approximately about around overall total totals grand sum whole complete full entire every each both " +
  "either top bottom best worst highest lowest high low most least rank ranking ranked first last max min maximum minimum " +
  "average avg mean median share percent percentage pct proportion contribution trend trending trends growth grow grew growing " +
  "change changes changed compare compared comparing comparison vs versus against increase increased decrease decreased " +
  "decline declined drop dropped rise rose fall fell more less above below over under than greater higher lower equal between " +
  "exceed exceeds at least most chart graph table bar bars line lines pie donut column columns plot visual kpi card gauge map " +
  "show showing display give giving me our my we us company business month months monthly week weeks weekly day days daily " +
  "year years yearly annual quarter quarters quarterly date dates period periods time today yesterday tomorrow current recent " +
  "latest previous prior next ago since till until so far mtd ytd qtd wtd k m mn lakh lakhs lac crore crores cr sar riyal riyals " +
  "aed inr rs usd currency none zero nil blank empty no not without except excluding exclude only all any some other others " +
  "rest remaining same different please thank thanks hi hello dear sir madam kind regard regards able possible " +
  "quick quickly fast briefly simple simply wise basis level split splitting group grouped grouping across among within per " +
  // (2.2.61, review: "may i know total sales", "sales update" were asked back) polite, helping and happening words
  "wat whats actual actually generated reported shown presently including may might could would should shall can will send provide share urgent urgently currently happened happen happening happens made make done recorded record " +
  "update updates idea ideas they them their theirs been being was were did does have has had going still already even ever yet " +
  "too must list lists listing name names wise terms term regarding related respect goods stuff things thing left leftover").split(" "));
// The kind of a figure, and the words that ask for that kind
const KIND_WORDS = {
  // (only words for the kind itself: "cash", "credit", "price", "cost" name figures or kinds of sale, never just "a value")
  value: ["value", "values", "amount", "amounts", "worth", "money"],
  quantity: ["quantity", "qty", "volume", "vol", "unit", "units", "piece", "pieces", "pcs", "case", "cases", "carton", "cartons", "kg", "litre", "liter", "litres", "liters"],
  count: ["count", "counts", "number", "numbers", "how", "many"],
  percent: ["percent", "percentage", "pct", "rate", "ratio", "%"]
};

function unusedWords(question, plan, { language, resolveColumn, catalog, figurePhrases, unitOf = null, limit = 4 } = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.measures) || !plan.measures.length) return [];
  const material = [];
  const kinds = new Set();
  const exact = [];   // the plan's own figures and lists, as the glossary writes them ("the measure X", "T[C]")
  const nameOf = m => (m && typeof m === "object" ? String(m.measure || m.name || "") : String(m || ""));
  for (const m of plan.measures.map(nameOf).filter(Boolean)) {
    exact.push(`the measure ${m}`.toLowerCase());
    material.push(m.replace(/([a-z])([A-Z])/g, "$1 $2"));
    try { material.push(language.measureLabel(m)); } catch { /* the name alone */ }
    try { material.push(language.glossaryLabel?.(m) || ""); } catch { /* none */ }
    try { for (const p of figurePhrases(m) || []) material.push(p.phrase); } catch { /* none */ }
    // (a raw sum of a column: "Sum of Qty Sold")
    const agg = m.match(/\[((?:[^\]]|\]\])+)\]/);
    if (agg) material.push(agg[1]);
    try { const u = unitOf ? unitOf(m) : null; if (u) kinds.add(u); } catch { /* none */ }
  }
  const refs = [...(plan.groupBy || []), ...(plan.filters || []).map(f => f && (f.column || f.field)), plan.compare?.column, plan.within?.column, plan.sort?.by]
    .filter(Boolean).map(r => (typeof r === "object" ? `${r.table}[${r.name || r.column}]` : String(r)));
  for (const ref of refs) {
    let c = null;
    try { c = resolveColumn(ref, catalog); } catch { c = null; }
    if (!c) continue;
    exact.push(`${c.table}[${c.name}]`.toLowerCase());
    material.push(String(c.table).replace(/^[a-z]{1,4}_/i, ""), c.name.replace(/([a-z])([A-Z])/g, "$1 $2"));
    try { material.push(language.columnNoun(c)); } catch { /* none */ }
  }
  for (const f of plan.filters || []) for (const v of [].concat(f?.value ?? [])) if (v !== null && v !== undefined) material.push(String(v));
  for (const h of plan.having || []) if (h?.measure) material.push(String(h.measure));
  // the business terms whose meaning IS one of the plan's figures or lists ("damaged goods" -> the measure Wastage
  // Amount, "region" -> Area[Area Name]); never a term that only mentions one of its words
  try {
    for (const t of language.terms() || []) {
      const means = String(t?.means || "").toLowerCase().replace(/'/g, "");
      const hit = means && exact.some(x => {
        const at = means.indexOf(x.replace(/'/g, ""));
        return at >= 0 && !/[a-z0-9]/i.test(means.charAt(at + x.length) || "") && (x.startsWith("the measure ") || at === 0 || !/[a-z0-9_]/i.test(means.charAt(at - 1)));
      });
      // (its words, and the glossary's own explanation of it: "unpaid invoice balance" for Outstanding)
      if (hit) material.push(String(t.term || ""), String(t.means || "").replace(/\buse\b[\s\S]*$/i, " "));
    }
  } catch { /* no glossary */ }
  const known = new Set(wordsOf(material.join(" ")));
  // (2.2.56) "met", "missed" the target: the condition on the achievement figure
  if ((plan.having || []).some(h => h && /achiev|attain/i.test(String(h.measure)) && Number(h.value) === 1)) wordsOf("meet met reach reached achieve achieved hit miss missed below under behind above over beat exceed exceeded pass passed complete completed fail failed made").forEach(w => known.add(w));
  // (2.2.63) "customers who bought nothing": the condition "no sales" is that word
  if ((plan.having || []).some(h => h && /zero|blank/i.test(String(h.op || "")))) known.add(wordsOf("nothing")[0] || "nothing");
  // (2.2.56) words that say what a figure of the plan means ("missing from the shelf" = out of stock): two of them, never one alone
  try { for (const m of plan.measures.map(nameOf)) { const w = require("../planner/semantic-layer").explains(m, question); if (w.length >= 2) w.forEach(x => known.add(x)); } } catch { /* no search words */ }
  for (const k of kinds) for (const w of KIND_WORDS[k] || []) known.add(w);
  // (a rate is also a share of something, a count also "how many")
  if (kinds.has("percent")) ["share", "proportion"].forEach(w => known.add(w));

  // (2.2.53, audit: "van breakdowns by depot" was answered with van sales and no note) "breakdown" asks for a split;
  // "breakdowns" are things that broke down
  // (2.2.53) a business phrase read whole ("haven't paid" = outstanding) whose figure is in the plan: its words, and the
  // words of what it means ("visits without a sale": visits where nothing was sold), are used
  const { phrasesIn } = require("../planner/verbs");
  const said = new Set(phrasesIn(question).filter(p => [p.figure, p.prefer].some(f => f && wordsOf(f).every(w => known.has(w)))).flatMap(p => `${p.form} ${p.about || ""}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)));
  const { isAskingWord } = require("../planner/semantic-layer");
  const out = [];
  const seen = new Set();
  for (const raw of String(question || "").split(/\s+/)) {
    const tok = raw.replace(/^[^\p{L}\p{N}%]+|[^\p{L}\p{N}%]+$/gu, "");
    const low = tok.toLowerCase().replace(/['’]s$/, "");
    if (!low || low.length < 3 || /\d/.test(low) || /[^\u0000-\u007f]/.test(low)) continue;   // (numbers; names in another script are looked up elsewhere)
    if (NEUTRAL.has(low) || isAskingWord(low) || low.split(/[^a-z0-9]+/).every(w => said.has(w))) continue;
    const stems = wordsOf(low);
    if (!stems.length) continue;
    if (low !== "breakdowns" && stems.every(s => known.has(s) || NEUTRAL.has(s))) continue;
    // (the same word in another form: "returns" for a plan that uses "Return")
    if (stems.every(s => [...known].some(k => k.length >= 4 && (k.startsWith(s) || s.startsWith(k))))) continue;
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(tok);
    if (out.length >= limit) break;
  }
  return out;
}

// (2.2.59, owner 24 Dec 2026: "keep me updated" was answered "Wastage 85.9M") an AI plan that uses not one word of the message: the
// message is no question about that figure, and no number is shown for it
// ("which one is the lowest?", "and the others", "the second one": they point at the answer before)
const POINTS = /^(?:one|ones|first|second|third|next|other|others|another|rest|remaining|instead|again|too|also|both|them|those|these|same)$/;
function nothingUsed(question, plan, deps = {}) {
  const { isAskingWord } = require("../planner/semantic-layer");
  const words = [...new Set(String(question || "").toLowerCase().split(/\s+/).map(w => w.replace(/^[^\p{L}\p{N}%]+|[^\p{L}\p{N}%]+$/gu, "").replace(/['’]s$/, "")).filter(w => w.length >= 3 && !NEUTRAL.has(w) && !isAskingWord(w) && !POINTS.test(w)))];
  if (!words.length || words.some(w => /\d|[^\u0000-\u007f]/.test(w))) return false;   // (only asking words, a number, another script: judged elsewhere)
  const left = new Set(unusedWords(question, plan, { ...deps, limit: 99 }).map(w => String(w).toLowerCase().replace(/['’]s$/, "")));
  return words.every(w => left.has(w));
}
// (2.2.61) how many different words of the question the plan does use (not the words for a kind, "value", "quantity"): "cash", "collect" for
// Cash collection % is a figure well named; "sales" alone, in "sales value hero", is not
function usedCount(question, plan, deps = {}) {
  const { isAskingWord } = require("../planner/semantic-layer"), kind = new Set(Object.values(KIND_WORDS).flat());
  const left = new Set(unusedWords(question, plan, { ...deps, limit: 99 }).map(w => String(w).toLowerCase().replace(/['’]s$/, "")));
  return new Set(String(question || "").toLowerCase().split(/\s+/).map(w => w.replace(/^[^\p{L}\p{N}%]+|[^\p{L}\p{N}%]+$/gu, "").replace(/['’]s$/, "")).filter(w => w.length >= 3 && !/\d/.test(w) && !NEUTRAL.has(w) && !isAskingWord(w) && !kind.has(w) && !left.has(w))).size;
}
const notUsedNote = words => (words.length ? `Not used from your question: ${words.map(w => `"${w}"`).join(", ")}. This answer does not take ${words.length > 1 ? "them" : "it"} into account, so check it before you rely on it, or ask again naming what ${words.length > 1 ? "they mean" : "it means"} in the report's words.` : "");

module.exports = { nothingUsed, usedCount, unusedWords, notUsedNote, NEUTRAL };
