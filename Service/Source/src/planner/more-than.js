"use strict";
// One figure against another for each member of a list (2.2.51, live 22 Dec 2026: "customers who returned more than they
// bought" was planned by the AI as Good Return YAGO > 0, an empty answer):
//   "<list> who / that / which / with <verb or figure A> more / less than they <verb or figure B>"
//   ("customers who returned more than they bought", "routes that loaded more than they sold",
//    "salesmen whose returns are more than their sales")
// The verbs are Ask My Model knowledge (data\askmymodel-domain.json "verbs"): a verb with a "belowZero" wording is read with it
// ("returned more than they bought" = net sales of zero or below, the knowledge's own words); any other pair is figure A
// compared with figure B for each member. Read by code only when every word is accounted for; else null (the AI plans).
// Nothing here names a report's fields.

const FILL = new Set("which who whose that the a an show me list give find all our please of are is was were have has had did do does their its his her them they it we".split(" "));
const HEAD = /^(?:(?:which|show|list|give|find|get|tell|what)\s+)?(?:me\s+)?(?:all\s+)?(?:the\s+|our\s+)?([a-z]+(?:\s[a-z]+)?)\s+(?:who|that|which|whose|with|where)\s+(.+?)\s+(?:(more|less|fewer|higher|lower|greater|bigger|smaller)\s+than|(exceed|exceeds|exceeded|exceeding))\s+(.+)$/;
// (review) the unit a figure is counted in, by its name: litres, pieces, a percentage, a count, else money. Two figures
// are compared only in the same unit (never riyals against litres)
const unitOf = n => (/\(ltr\)|\blitres?\b|\bliters?\b|\bltrs?\b/i.test(n) ? "ltr" : /\(pcs\)|\bpieces?\b|\bpcs\b/i.test(n) ? "pcs" : /%|\brate\b|\bratio\b|\bshare\b/i.test(n) ? "pct"
  : /\b(count|number|calls|visits|invoices|customers|days)\b|\bqty\b|\bquantity\b/i.test(n) ? "count" : "value");

function readMoreThan(question, deps = {}) {
  try { return read(question, deps); } catch { return null; }
}

function read(question, deps) {
  const shapes = deps.shapes || require("./shapes");
  const verbs = deps.verbs || require("./verbs");
  const q = shapes.norm(question);
  const m = q.match(HEAD);
  if (!m) return null;
  const [, noun, left, word0, exceed, right] = m;
  const word = word0 || (exceed ? "more" : "");
  const list = listOf(noun, deps);
  if (!list) return null;
  const a = figureOf(left, shapes, verbs), b = figureOf(right, shapes, verbs);
  if (!a || !b || a.measure === b.measure) return null;
  if (unitOf(a.measure) !== unitOf(b.measure)) return null;
  const more = /^(more|higher|greater|bigger)$/.test(word);
  // the knowledge's own reading (review: the same in every order and wording): returns above sales, sales below returns,
  // "returned more than they bought", "sold less than they returned", "returns higher than their sales" are all net sales
  // of zero or below (the report's sales are net of returns)
  const isReturns = f => /^return/.test(f.word || "") || /return/i.test(f.measure);
  const salesSide = f => (f.verb && f.verb.belowZero ? f : null) || (verbs.verbOf("sold")?.belowZero && shapes.namedMeasure(verbs.verbOf("sold").figure)?.name === f.measure ? { ...f, verb: verbs.verbOf("sold") } : null);
  const zeroOf = (r, sl, rMore) => (isReturns(r) && sl && rMore ? sl : null);
  const zero = zeroOf(a, salesSide(b), more) || zeroOf(b, salesSide(a), !more);
  if (zero) {
    const other = zero === a ? b : a;
    return { kind: "more-than", complete: true,
      plan: { intent: "data", measures: [zero.measure, other.measure], groupBy: [list], having: [{ measure: zero.measure, op: "<=", value: 0 }], sort: { by: zero.measure, direction: "ASC" } },
      notes: [`Read as ${zero.verb.belowZero}.`] };
  }
  return { kind: "more-than", complete: true,
    plan: { intent: "data", measures: [a.measure, b.measure], groupBy: [list], having: [{ measure: a.measure, op: more ? ">" : "<", than: b.measure }], sort: { by: a.measure, direction: more ? "DESC" : "ASC" } } };
}

// "customers" -> the report's customer list
function listOf(noun, deps) {
  const language = deps.language || require("../powerbi/state").language;
  for (const w of [noun, noun.split(" ").pop()]) {
    for (const f of [w, w.replace(/men$/, "man"), w.replace(/ies$/, "y"), w.replace(/(?:es|s)$/, "")]) {
      const c = language.nounColumn(f);
      if (c) return `${c.table}[${c.name}]`;
    }
  }
  return null;
}

// "returned" / "they bought" / "their sales" / "the sales value" -> { measure, verb, word }; every word must be read
function figureOf(text, shapes, verbs) {
  const words = String(text).split(" ").filter(w => w && !FILL.has(w));
  if (!words.length || words.length > 4) return null;
  // a verb: its figure word, which the report's glossary and labels turn into its figure
  if (words.length === 1) {
    const v = verbs.verbOf(words[0]);
    if (v) { const n = shapes.namedMeasure(v.figure); if (n) return { measure: n.name, verb: v, word: words[0] }; }
  }
  // a figure named in words ("their sales", "the returns value")
  const phrase = words.join(" ");
  const n = shapes.namedMeasure(phrase);
  if (n && ` ${phrase} `.includes(` ${n.phrase} `) && phrase.replace(n.phrase, "").trim() === "") {
    const v = verbs.verbOf(words[0]);
    return { measure: n.name, verb: v, word: words[0] };
  }
  return null;
}

module.exports = { readMoreThan, unitOf };
