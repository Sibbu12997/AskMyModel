"use strict";
// The business's own names (18 Dec 2026, owner: "teach northfield is the company").
// A report's glossary may list the company's own names ("companyNames"). A question that says one ("sales in X",
// "X's sales", "X sales this month") means the whole report: the name and the word that joins it are taken out,
// and the answer says so. Only in a report whose glossary lists the name: a report that has it as a name in its
// data (a brand list, for example) does not list it, so there the name still filters as any name does.
// A name followed by a word the report doesn't know ("X Farm Shop") may be part of a longer name (a customer
// called that): left as it is, for the name checks to look up.

const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// the words that join a place or owner to what is asked ("sales in X", "orders for X", "stock across (the whole of) X")
const JOIN = "(?:in|of|for|at|from|across|within|on|by|throughout)\\s+(?:the\\s+)?(?:(?:whole|entire)\\s+(?:of\\s+)?|all\\s+(?:of\\s+)?)?";
// (review, 21 Dec 2026) words that make the name a contrast, an exclusion or one side of a comparison: "sales excluding X",
// "not in X", "X vs Y", "X or Y", "X and Y", "better than X": then the name is NOT the whole report, so it stays
const GUARD_BEFORE = new Set(["not", "no", "non", "nor", "neither", "never", "outside", "excluding", "exclude", "excl", "ex", "except", "without", "besides", "less",
  "ignoring", "including", "than", "vs", "versus", "against", "compared", "or", "and", "but", "between", "beyond", "minus", "only"]);
const GUARD_BEFORE2 = /\b(other\s+than|apart\s+from|aside\s+from|instead\s+of|rather\s+than|compared\s+(?:to|with))\s*$/i;
const GUARD_AFTER = new Set(["vs", "versus", "or", "and", "than", "against", "compared", "minus", "excluding", "except"]);
// what is left must still ask something: not only joining or follow-up words ("what about X", "and for X?", "same for X")
const FILLER = new Set(["and", "or", "for", "what", "about", "how", "same", "only", "just", "the", "a", "an", "of", "in", "is", "are", "was",
  "show", "me", "give", "tell", "please", "also", "then", "too", "again", "now", "it", "that", "this", "with", "to", "do", "does", "did"]);

// question, names: the glossary's company names; isUnknown(word): true when the report doesn't know the word
// -> { text, found: [the names taken out, as the glossary writes them] }
// Every mention is looked at first; if any one must stay (a contrast, a comparison, a longer name), the question is
// left exactly as typed, for the name checks (never half of it taken out).
function stripCompanyNames(question, names, { isUnknown = () => false } = {}) {
  const text0 = String(question || "");
  const list = (Array.isArray(names) ? names : []).filter(n => typeof n === "string" && /[a-z]{2}/i.test(n)).map(n => n.trim());
  if (!list.length || !text0) return { text: text0, found: [] };
  const keep = { text: text0, found: [] };
  // a comparison anywhere in the question ("is X better than Y", "X compared with Y"): the name is one side of it
  if (/\b(than|vs\.?|versus|compared|against)\b/i.test(text0)) return keep;
  let text = text0;
  const found = [];
  // longest first, so "Northfield Group" is taken before "Northfield"
  for (const name of [...list].sort((a, b) => b.length - a.length)) {
    const core = esc(name).replace(/\s+/g, "\\s+");
    // (review) the name ends only at a space, a , ? ! ; : ) or the end, or a "." that ends the sentence: never inside
    // "X-Fresh" or "X.com"; and starts only after the start, a space or ( " '
    const re = new RegExp(`(^|[\\s("'“‘])(${JOIN})?(${core})(?:'s|’s|s'|’)?(?=$|[\\s,?!;:)]|\\.(?:\\s|$))`, "gi");
    const hits = [...text.matchAll(re)];
    if (!hits.length) continue;
    for (const h of hits) {
      const beforeText = text.slice(0, h.index + h[1].length);
      const prev = (beforeText.match(/([a-z]+)[^a-z]*$/i) || [])[1];
      if (prev && GUARD_BEFORE.has(prev.toLowerCase())) return keep;
      // (second review) a "n't" before it ("aren't from X", "don't count X") is a negation too
      if (/n['’]t\b[^a-z]*(?:[a-z]+[^a-z]+){0,2}$/i.test(beforeText)) return keep;
      // (second review) no joining word and a word right before it the report doesn't know: part of a longer name
      // ("Super X", "Al X Market"), left for the name checks
      if (!h[2] && prev && isUnknown(prev.toLowerCase())) return keep;
      // (the joining word is part of some guards: "apart from X", "instead of X")
      if (GUARD_BEFORE2.test(beforeText) || GUARD_BEFORE2.test(text.slice(0, h.index + h[1].length + (h[2] || "").length))) return keep;
      const after = text.slice(h.index + h[0].length);
      const next = (after.match(/^[\s,]*([a-z][a-z0-9'’-]*)/i) || [])[1];
      if (next && GUARD_AFTER.has(next.toLowerCase())) return keep;
      // a word right after that the report doesn't know: maybe a longer name ("X Farm Shop"), left for the name checks
      if (next && isUnknown(next.toLowerCase())) return keep;
    }
    text = text.replace(re, (m, before) => `${before} `);
    found.push(name);
  }
  if (!found.length) return keep;
  const cleaned = text.replace(/\s+([?.!,])/g, "$1").replace(/\s+/g, " ").replace(/^[\s,]+|[\s,]+$/g, "").trim();
  // nothing left to answer ("Northfield?", "what about Northfield", "and for Northfield?"): the question is kept as it was
  const meaningful = cleaned.toLowerCase().split(/[^a-z0-9%]+/).filter(w => w.length >= 3 && !FILLER.has(w));
  if (!meaningful.length) return keep;
  return { text: cleaned, found };
}

// the note the answer carries
function companyNote(found) {
  if (!found || !found.length) return "";
  const said = found.map(n => `"${n}"`).join(" and ");
  return `${said} ${found.length > 1 ? "are" : "is"} the company itself, so this is for the whole report.`;
}

module.exports = { stripCompanyNames, companyNote };
