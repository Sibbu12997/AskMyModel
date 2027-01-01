"use strict";
// What Ask My Model's words mean ("what is a load request", "explain the inventory flow", "what does type 3
// mean"), answered by code from the list of business terms (askmymodel-domain.json), never by the AI's guess.
//
// Only questions about meaning are answered here:
//   - "explain / define / describe / meaning of / tell me about X", "what does X mean", "how does X work";
//   - "what is X" when the report has no figure for X ("what is closing stock" with a Closing Stock figure
//     is a question about the number, answered from the data as before);
//   - a flow or structure named on its own ("inventory flow", "organisation hierarchy").
// Anything more in the question (a period, "by route", a name) leaves it to the usual answers.
const fs = require("fs");
const path = require("path");
const { CONFIG } = require("../config/config");
const { language, plannerMeasures } = require("../powerbi/state");

const FILE = path.join(require("../config/paths").DATA_DIR, "askmymodel-domain.json");
let cache = null;
function concepts() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    cache = (Array.isArray(raw.concepts) ? raw.concepts : []).filter(c => c && typeof c.answer === "string" && Array.isArray(c.aliases))
      .map(c => ({ ...c, aliases: c.aliases.map(norm).filter(Boolean) }));
  } catch (e) { require("../logging/logger").log("startup", "json_unreadable", { file: require("path").basename(FILE), error: e.message }); cache = []; }
  return cache;
}

function norm(s) {
  return String(s || "").toLowerCase().replace(/[‘’']/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

const POLITE = /^(?:(?:please|pls|kindly|can you|could you|can u|would you)\s+)+/;
const EXPLICIT = /^(?:(?:what is |whats |what s )?(?:the )?difference between|explain|describe|define|tell me about|tell me what|give me (?:an? )?(?:overview|explanation) of|walk me through|meaning of|definition of|what is the meaning of|whats the meaning of|what is meant by|what do you mean by|how does|how do|how is|how are)\s+/;
const WHAT = /^(?:what\s+(?:is|are|was|were)|whats|what s|what does|what do)\s+/;
const TAIL = /\s+(?:mean|means|meaning|stand for|stands for|work|works|calculated|worked out|in askmymodel|in ask my model|in this report|in the report|in our data|for us)$/;
const STRUCTURE = /\b(flow|structure|hierarchy|types?|process|kpis?|roles|workflows?|approvals?|dashboards?|activities)\b/;
const FILLER = /^(?:(?:the|a|an|our|my|this|that|askmymodel|ask my model|askmymodel|askmymodel s|rp)\s+)+|\s+(?:(?:in|of|for)\s+)?(?:askmymodel|ask my model)$/g;

const PCT = "pctsign";   // (norm drops the sign itself)

// { answer, suggestions, suggestionsTitle, concept } or null
function domainAnswer(question) {
  let q = norm(String(question || "").replace(/%/g, ` ${PCT} `)).replace(POLITE, "");
  let explicit = false, what = false;
  // ("explain me good return", "tell me about": the "me" is the asker, not part of the term; live 23 Oct 2026)
  if (EXPLICIT.test(q)) { explicit = true; q = q.replace(EXPLICIT, "").replace(/^(?:(?:to )?me|us|for me)\s+/, ""); }
  else if (WHAT.test(q)) { what = true; q = q.replace(WHAT, ""); }
  if (TAIL.test(q)) { explicit = explicit || what; q = q.replace(TAIL, ""); }
  q = q.replace(FILLER, "").replace(FILLER, "").trim();
  // (2.2.69: "how is wastage % calculated" got what wastage is) the % figure asked about is explained as itself; a report without one goes on as before
  if (q.includes(PCT)) {
    const def = explicit ? figureDefinition(q.replaceAll(PCT, "percentage")) : null;
    if (def) return def;
    q = norm(q.replaceAll(PCT, " "));
  }
  if (!q) return null;
  // (25 Nov 2026) "what is the outstanding" / "what is the collection amount" on a report showing that figure
  // (named by the report's words or pages, hidden in the field list or not): the number, not a definition
  if (what && !explicit) {
    let named = null;
    try { named = require("../planner/shapes").measureIn(q); } catch { named = null; }
    if (named && !named.column && ` ${q} `.replace(` ${named.phrase} `, " ").trim().split(" ").every(w => !w || /^(?:figure|measure|kpi|number|value|amount|total|now|currently|today)$/.test(w))) return null;
  }
  const c = concepts().find(x => x.aliases.includes(q));
  if (!c) return explicit || what ? nearTerm(q, { explicit }) : null;
  // "what is coverage" in a report with a Coverage figure: the number, as before
  const figures = figuresFor(c);
  if (!explicit && what && c.kind !== "flow" && figures.length) return null;
  // a term named on its own ("load request", "delivery") is a data question; a flow or structure named on
  // its own ("inventory flow", "organisation hierarchy", "askmymodel kpis") is not
  if (!explicit && !what && !(c.kind === "flow" && STRUCTURE.test(q))) return null;
  const tables = !CONFIG.service && typeof c.tables === "string" && c.tables ? `\n\nIn the data: ${c.tables}` : "";
  // "• Good returns: buyback items..." is a sentence, not a name and a figure: older visuals draw any
  // "• name: value" line as a two-column row, so the definition's bullets use a dash instead
  const answer = `${c.answer}${tables}`.replace(/^• ([^:\n]{1,40}): /gm, "• $1 — ");
  const suggestions = figures.slice(0, 3).map(n => {
    const label = language.measureLabel(n);
    return { label: `${label} by month`, question: `${label} by month` };
  });
  return { answer, suggestions, suggestionsTitle: suggestions.length ? "In this report:" : "", concept: c.id };
}

// (16 Dec 2026, owner: friendlier) "what is call strike rate" on a report with that figure is answered with the number (above);
// what the term means is said with it, in one sentence from Ask My Model's documentation. Returns { term, meaning } or null.
function conceptMeaning(question) {
  let q = norm(question).replace(POLITE, "");
  if (EXPLICIT.test(q) || !WHAT.test(q)) return null;
  q = q.replace(WHAT, "").replace(TAIL, "").replace(FILLER, "").replace(FILLER, "").trim();
  // (the term as typed, else with one word less at either end: "call strike rate" = "strike rate")
  const ws = q.split(" ");
  const tries = [q, ws.length > 2 ? ws.slice(1).join(" ") : null, ws.length > 2 ? ws.slice(0, -1).join(" ") : null].filter(Boolean);
  let c = null;
  for (const t of tries) { c = concepts().find(x => x.aliases.includes(t)); if (c) break; }
  if (!c || c.kind === "flow") return null;
  const first = String(c.answer).replace(/\s+/g, " ").split(/(?<=[.!?])\s/)[0].trim();
  return first ? { term: q, meaning: first } : null;
}

// Not one of Ask My Model's terms as written. Three honest answers, never the AI's guess:
//  - a word close to one ("merchandise" for merchandising, "merchandizer"): asked whether that was meant;
//  - "explain good return" for a figure of this report with no Ask My Model term: what the report says it is
//    (its glossary meaning, or its author's description or notes), never its formula;
//  - otherwise null (the usual answers decide; an unknown term is said by server.js, never made up).
const STOP_TERM = /^(?:this|that|it|you|your|today|now|new|here|there|up|the report|this report|report|data|rpa|ai)$/;
function nearTerm(q, { explicit }) {
  const words = q.split(" ").filter(Boolean);
  if (!words.length || words.length > 4 || STOP_TERM.test(q)) return null;
  // a figure of this report, explained from what its author wrote about it
  if (explicit) {
    const def = figureDefinition(q);
    if (def) return def;
  }
  // a word that shares a long start with an Ask My Model term ("merchandis-e" / "merchandis-ing")
  if (words.length <= 2) {
    const stem = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
    let best = null;
    for (const c of concepts()) for (const a of c.aliases) {
      if (a.split(" ").length > 2) continue;
      // (2.2.58: "explain the ageing process" was offered "askmymodel", for its "business process") a word that says only that something
      // is done or how it is built names no term
      const n = Math.max(0, ...words.filter(w => !/^(?:process(?:es)?|procedures?|structures?|hierarch\w+|workflows?|activit\w+|transactions?|business|explain|meaning)$/.test(w)).map(w => Math.max(...a.split(" ").map(x => stem(w, x)))));
      if (n >= 7 && (!best || n > best.n)) best = { c, a, n };
    }
    if (best) {
      const term = best.c.aliases[0];
      return { answer: `"${q}" isn't a known business term. Did you mean ${term}?`,
        suggestions: [{ label: `What is ${term}`, question: `what is ${term}` }], suggestionsTitle: "Did you mean:", concept: null, clarify: true };
    }
  }
  return null;
}

// What the report says a figure is: the glossary's meaning, the measure's description, or the notes its author
// wrote in it (a "// ..." line), in plain words. Never the formula itself.
function figureDefinition(q) {
  const { measureIn } = require("../planner/shapes");
  // (its own name first: "load cut %" is no "load cut", a quantity)
  const own = plannerMeasures().find(x => norm(x.name.replace(/%/g, " percentage ")) === q), named = own ? { name: own.name, phrase: q } : measureIn(q);
  if (!named || named.column) return null;
  const rest = ` ${q} `.replace(` ${named.phrase} `, " ").trim();
  if (rest && !/^(?:figure|measure|kpi|number|value|amount|total)s?$/.test(rest)) return null;
  const m = plannerMeasures().find(x => x.name === named.name);
  if (!m) return null;
  const label = language.measureLabel(m.name);
  const glossary = language.terms().find(t => new RegExp(`^\\s*the measure\\s+["'\\[]?${m.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(String(t?.means || "")));
  const meaning = glossary ? String(glossary.means).replace(/^\s*the measure\s+["'[]?[^"'\]]+["'\]]?\s*/i, "").replace(/^\(|\)$/g, "").trim() : "";
  const notes = String(m.expression || "").split("\n").map(l => l.match(/^\s*(?:\/\/|--)\s?(.*)$/)).filter(Boolean).map(x => x[1].trim()).filter(Boolean).join(" ");
  // (a note about how the formula works, "Simple aggregation over the current filter context", says nothing to a
  // viewer: left out)
  const technical = /filter context|aggregation|iterat|\b(?:sumx|calculate|dax|allexcept|removefilters|treatas|userelationship)\b/i;
  const said = [m.description, notes, meaning].map(x => String(x || "").replace(/\s+/g, " ").trim()).find(x => x.length >= 12 && !technical.test(x));
  const answer = said
    ? `${label}: ${said.replace(/^(?:base measure|measure|calculates?|returns?)\s*:\s*/i, "").replace(/^./, ch => ch.toUpperCase())}${/[.!?]$/.test(said) ? "" : "."}`
    : `${label} is one of this report's figures. The report contains no description for it. Its values are available.`;
  return { answer, suggestions: [{ label: `Total ${label.toLowerCase()}`, question: `total ${label.toLowerCase()}` }, { label: `${label} by month`, question: `${label.toLowerCase()} by month` }], suggestionsTitle: "In this report:", concept: null };
}

// "what is merchandise" / "explain X" when X is nothing in this report or Ask My Model's terms: the term asked about
// (said plainly by server.js instead of an AI guess), else null.
function unknownTerm(question) {
  let q = norm(question).replace(POLITE, "");
  if (EXPLICIT.test(q)) q = q.replace(EXPLICIT, "").replace(/^(?:(?:to )?me|us|for me)\s+/, "");
  else if (WHAT.test(q)) q = q.replace(WHAT, "");
  else return null;
  q = q.replace(TAIL, "").replace(FILLER, "").replace(FILLER, "").trim();
  const words = q.split(" ").filter(Boolean);
  if (!words.length || words.length > 3 || STOP_TERM.test(q) || /\d/.test(q)) return null;
  if (/\b(?:you|your|this|that|it|today|now|report|data|question|help|can|do|how|why|when|which|who)\b/.test(q)) return null;
  return q;
}

// The report's own figures for a concept (visible ones only), for the follow-up buttons.
function figuresFor(c) {
  if (!c.figures) return [];
  let re;
  try { re = new RegExp(`\\b(?:${c.figures})`, "i"); } catch { return []; }
  return plannerMeasures().filter(m => re.test(`${m.name} ${language.measureLabel(m.name)}`)).map(m => m.name);
}

module.exports = { concepts, norm, conceptMeaning, domainAnswer, unknownTerm, _reset: () => { cache = null; } };
