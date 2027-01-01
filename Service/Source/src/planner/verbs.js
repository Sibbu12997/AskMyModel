"use strict";
// Verbs for figures (3 Dec 2026): "which customers buy a lot but return a lot too" names sales and good returns by their
// verbs. The verbs are Ask My Model knowledge, not code: data\askmymodel-domain.json "verbs" (each form -> the figure word,
// which the report's own glossary, labels and pages turn into its figure; "belowZero" words members whose figure is no real
// amount at zero or below, net sales after returns). Read once.
// Used where a verb is clearly a figure: next to an amount word in a ranking (two-rankings.js), the plan check of a
// figure named by a verb, and retrieval of the asker's words. Never a global rewrite of the question: "quantity sold"
// and "selling price" are phrases of their own.
const fs = require("fs");
const path = require("path");

const FILE = path.join(require("../config/paths").DATA_DIR, "askmymodel-domain.json");
let cache = null;
const one = w => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

// form -> { form, figure, belowZero }
function verbs() {
  if (cache) return cache;
  cache = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    for (const v of Array.isArray(raw.verbs) ? raw.verbs : []) {
      if (!v || typeof v.figure !== "string" || !Array.isArray(v.forms)) continue;
      const figure = v.figure.toLowerCase().trim();
      for (const f of v.forms) {
        const form = String(f || "").toLowerCase().trim();
        if (/^[a-z]+$/.test(form) && !cache.has(form)) cache.set(form, { form, figure, belowZero: typeof v.belowZero === "string" ? v.belowZero : null });
      }
    }
  } catch { /* no verbs: nothing is read as a figure by its verb */ }
  return cache;
}
// The verb entry of a word, or null
function verbOf(word) {
  return verbs().get(String(word || "").toLowerCase()) || null;
}
// The figure word for a verb form, for retrieval of the asker's words ("purchased" -> "sales"), or null (also for a form
// that is the figure word itself, "returns")
function figureWord(word) {
  const e = verbOf(word);
  return e && one(e.form) !== one(e.figure) ? e.figure : null;
}

// (3 Dec 2026) Business phrases, same file ("phrases"): "on track", "behind plan", "vs target" are read whole, before
// their single words (live: "are we on track this month" was answered "I couldn't find a figure called Track", with
// "Did you mean" buttons for "track"). Each form -> the figure words ("target achievement"), which the report's
// glossary, labels and pages turn into its figure. Read once.
// (2.2.63) a form may give its choices in braces, "{not|never} {pay|paid} {on time|when due}": every combination is a form
function formsOf(form) {
  const m = /\{([^{}]*)\}/.exec(form);
  return m ? m[1].split("|").flatMap(x => formsOf(form.slice(0, m.index) + x + form.slice(m.index + m[0].length))) : [form];
}
let phraseCache = null;
const normWords = s => String(s || "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
function phraseList() {
  if (phraseCache) return phraseCache;
  phraseCache = [];
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    for (const p of Array.isArray(raw.phrases) ? raw.phrases : []) {
      if (!p || typeof p.figure !== "string" || !Array.isArray(p.forms)) continue;
      for (const f of p.forms.flatMap(x => formsOf(String(x)))) { const form = normWords(f); if (form.includes(" ")) phraseCache.push({ form, figure: normWords(p.figure), prefer: p.prefer ? normWords(p.prefer) : null, about: typeof p.about === "string" ? p.about : null }); }
    }
    // longest first: "behind the target" before "vs target"
    phraseCache.sort((a, b) => b.form.length - a.form.length);
  } catch { phraseCache = []; }
  return phraseCache;
}
// The business phrases in a text (letters/digits words, as semantic-layer's norm gives them), longest first, none
// overlapping: [{ form, figure, about }]
function phrasesIn(text) {
  const q = ` ${normWords(text)} `;
  if (q.length < 4) return [];
  const out = [], taken = [];
  for (const p of phraseList()) {
    let i = q.indexOf(` ${p.form} `);
    while (i >= 0) {
      const s = i + 1, e = s + p.form.length;
      if (!taken.some(([a, b]) => s < b && e > a)) { taken.push([s, e]); if (!out.some(x => x.form === p.form)) out.push(p); }
      i = q.indexOf(` ${p.form} `, i + 1);
    }
  }
  return out;
}

// (2.2.63) a question with its business phrases said as their figures: "shops that refuse to order" asks for unproductive calls, so
// the checks for an area the report lacks ("this report has no order figures") don't stop at "order"
function saidAsFigures(text) {
  let q = String(text || "");
  for (const p of phrasesIn(q)) q = q.replace(new RegExp(`\\b${p.form.split(" ").join("[^a-z0-9%]+")}\\b`, "gi"), () => p.figure);
  return q;
}

// (3 Dec 2026) the verbs whose figure is no real amount at zero or below ("belowZero": net sales after returns):
// [{ figure, belowZero, form }] (the first form of each)
function belowZeroVerbs() {
  const out = [];
  for (const v of verbs().values()) if (v.belowZero && !out.some(x => x.figure === v.figure && x.belowZero === v.belowZero)) out.push(v);
  return out;
}

// (2.2.54) Everyday ways of describing a figure, same file ("ways"): [{ figures: [names or words, the best first], say: [texts] }].
// Only for the search by meaning (semantic-layer.js searchDocs). Read once.
let waysCache = null;
function waysList() {
  if (waysCache) return waysCache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    waysCache = (Array.isArray(raw.ways) ? raw.ways : []).map(w => ({ figures: [].concat(w?.figure || []).map(normWords).filter(Boolean), say: [].concat(w?.say || []).map(normWords).filter(Boolean).slice(0, 8) })).filter(w => w.figures.length && w.say.length);
  } catch { waysCache = []; }
  return waysCache;
}

module.exports = { saidAsFigures, waysList, verbOf, figureWord, phrasesIn, belowZeroVerbs };
