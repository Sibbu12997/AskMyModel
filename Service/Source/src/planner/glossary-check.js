"use strict";
// Checks a report's glossary against that report's model, so a wrong or unclear entry is never used quietly:
//   - an entry naming a measure or column the model doesn't have (a typo, or a glossary made for another
//     report) is reported and left out of what the AI is told;
//   - a word given two different meanings (in "terms" or "nouns") is reported as ambiguous, and left out of
//     what the AI is told, so neither meaning is picked silently;
//   - "model" (optional): the report(s) the glossary was written for. A pinned glossary is only ever used for
//     those reports (by the report's title), so one client's words can't reach another client's report, even
//     when the two models have the same table and column names.
// Nothing here changes the glossary file; the problems are written to the log when the report is made active.

// The measures a "means" text names: "the measure X (what it is)", "the measure X. Use Y only if...".
// A measure's name can hold a full stop ("Avg. Price") or other punctuation, so with the model's measure
// names the longest name written after "the measure" wins (was: cut at the first full stop, "Avg"); a name
// can also be quoted or bracketed ("the measure [Avg. Price]"). Without the names, a name ends at " (", a
// full stop followed by a space or the end, ";" or ", ".
// (2.2.52) every reading of a question asks this of every glossary term: the same text and the same names (compared by
// their content) give the same answer, kept for the last few models
const REFS = new Map();   // the names, joined -> { sorted, of: text -> refs }
const KEYS = new WeakMap();   // a list of names -> its joined text
function measureRefsIn(text, measureNames = null) {
  if (!Array.isArray(measureNames)) return findRefs(String(text || ""), null);
  const s = String(text || "");
  // (the names joined once per list, not on every call; a list that grew is joined again)
  let k = KEYS.get(measureNames);
  if (!k || k.n !== measureNames.length) KEYS.set(measureNames, k = { n: measureNames.length, key: measureNames.join("\u0001") });
  const key = k.key;
  let e = REFS.get(key);
  if (!e) {
    if (REFS.size >= 20) REFS.delete(REFS.keys().next().value);
    REFS.set(key, e = { sorted: measureNames.map(String).sort((a, b) => b.length - a.length), of: new Map() });
  }
  let refs = e.of.get(s);
  if (!refs) { if (e.of.size >= 5000) e.of.clear(); e.of.set(s, refs = findRefs(s, e.sorted)); }
  return [...refs];
}
function findRefs(s, names) {
  const out = [];
  const re = /\bthe measure\s+/gi;
  let m;
  while ((m = re.exec(s))) {
    const rest = s.slice(m.index + m[0].length);
    const quoted = rest.match(/^(?:"([^"]+)"|\[([^\]]+)\]|'([^']+)')/);
    if (quoted) { out.push((quoted[1] || quoted[2] || quoted[3]).trim()); continue; }
    const low = rest.toLowerCase();
    // (a known name only when the name ends there: "the measure Sales Target (...)" is not "Sales" in a model
    // without Sales Target; it is read as "Sales Target" below and reported as missing)
    const known = names && names.find(n => low.startsWith(n.toLowerCase()) && /^(\s*$|\s*\(|\.(\s|$)|;|,\s|\s*-\s)/.test(rest.slice(n.length)));
    if (known) { out.push(known); continue; }
    const plain = rest.match(/^(.+?)(?=\s*\(|\.(?:\s|$)|;|,\s|$)/);
    if (plain && plain[1].trim()) out.push(plain[1].trim());
  }
  return out;
}
// What a term's "means" text points at: "the measure X", "the column T[C]" (as business-glossary.json writes them).
function refsOf(means, measureNames = null) {
  const text = String(means || "");
  return {
    measures: measureRefsIn(text, measureNames),
    columns: [...text.matchAll(/the column ('?[^\s;,.[]+(?: [^\s;,.[]+)*'?\[[^\]]+\])/gi)].map(m => m[1].trim())
  };
}
const words = term => String(term || "").toLowerCase().split(/\s*[/,;|]\s*|\s+or\s+/).map(w => w.trim()).filter(Boolean);
const colKey = ref => { const m = String(ref).match(/^'?(.+?)'?\[(.+)\]$/); return m ? `${m[1].toLowerCase()}[${m[2].toLowerCase()}]` : null; };

// How a glossary's pin fits a report (3 Dec 2026): "unpinned" (no "model" and no "datasetId": any report), "exact"
// (the report's title, case aside), "id" (the report's semantic model id is in its "datasetId": [...]), "normalised"
// (the title with case, spaces and punctuation ignored: "the sales report" = "the sales report" = "sales-report"), or null (not for
// this report). The one rule for every per-report file the bridge picks by title (glossaries; models folders use
// normTitle too). An exact or id match wins over a normalised one where several files compete (pickGlossaryFile).
const normTitle = s => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const listOf = v => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]).map(x => String(x).trim()).filter(Boolean);
function pinMatch(g, title, datasetId = "") {
  const names = listOf(g && g.model), ids = listOf(g && g.datasetId).map(x => x.toLowerCase());
  if (!names.length && !ids.length) return "unpinned";
  const t = String(title ?? "").trim();
  if (t && names.some(n => n.toLowerCase() === t.toLowerCase())) return "exact";
  if (datasetId && ids.includes(String(datasetId).trim().toLowerCase())) return "id";
  if (normTitle(t) && names.some(n => normTitle(n) === normTitle(t))) return "normalised";
  return null;
}
// Whether a glossary may be used for a report: no pin, or the report's title (exactly or normalised) or its model id is pinned.
const pinnedTo = (g, title, datasetId = "") => pinMatch(g, title, datasetId) !== null;

// Returns { problems: [text], badTerms: Set(index of terms not to use), badNouns: Set(noun keys not to use) }.
function checkGlossary(g, catalog) {
  const problems = [], badTerms = new Set(), badNouns = new Set();
  if (!g || typeof g !== "object" || !catalog) return { problems, badTerms, badNouns, badMembers: new Set() };
  const measureNames = (catalog.measures || []).map(m => m.name);
  const measures = new Set(measureNames.map(n => n.toLowerCase()));
  const columns = new Set((catalog.columns || []).map(c => `${c.table}[${c.name}]`.toLowerCase()));
  // "optional": ["customer group", ...] (3 Dec 2026): entries (a noun, or a term by its "term" text) written for a field
  // that not every copy of the report's model has (the PBIP has it, the published model not yet): used where the
  // field exists, left out quietly where it doesn't (not reported as a problem)
  const optional = new Set((Array.isArray(g.optional) ? g.optional : []).filter(x => typeof x === "string").map(x => x.trim().toLowerCase()));
  const meaning = new Map();   // word -> { target, where }
  const claim = (word, target, where, onClash) => {
    const had = meaning.get(word);
    if (had && had.target !== target) { problems.push(`"${word}" means two things: ${had.where} and ${where}`); onClash(); had.onClash(); }
    else if (!had) meaning.set(word, { target, where, onClash });
  };
  (Array.isArray(g.terms) ? g.terms : []).forEach((t, i) => {
    if (!t || typeof t.term !== "string" || typeof t.means !== "string") { badTerms.add(i); problems.push(`term ${i + 1} is not { "term": "...", "means": "..." }`); return; }
    const { measures: ms, columns: cs } = refsOf(t.means, measureNames);
    const missing = [...ms.filter(m => !measures.has(m.toLowerCase())).map(m => `measure "${m}"`), ...cs.filter(c => !columns.has(colKey(c))).map(c => `column ${c}`)];
    if (missing.length) { badTerms.add(i); if (!optional.has(t.term.trim().toLowerCase())) problems.push(`"${t.term}" points at ${missing.join(" and ")}, which this report doesn't have`); return; }
    // the first thing an entry points at is its meaning (later ones are "use X only if...")
    const target = ms[0] ? `measure:${ms[0].toLowerCase()}` : cs[0] ? `column:${colKey(cs[0])}` : `text:${t.means.toLowerCase()}`;
    for (const w of words(t.term)) claim(w, target, `"${t.means}"`, () => badTerms.add(i));
  });
  for (const [k, v] of Object.entries(g.nouns && typeof g.nouns === "object" ? g.nouns : {})) {
    if (k.startsWith("_") || typeof v !== "string") continue;
    if (!columns.has(colKey(v))) { badNouns.add(k); if (!optional.has(k.trim().toLowerCase())) problems.push(`noun "${k}" points at ${v}, which this report doesn't have`); continue; }
    claim(k.toLowerCase(), `column:${colKey(v)}`, v, () => badNouns.add(k));
  }
  const badMembers = new Set();
  for (const col of Object.keys(g.memberNames && typeof g.memberNames === "object" ? g.memberNames : {})) {
    if (!col.startsWith("_") && !columns.has(colKey(col))) { badMembers.add(col); problems.push(`member names for ${col}, which this report doesn't have`); }
  }
  for (const m of Array.isArray(g.ignoreMeasures) ? g.ignoreMeasures : []) {
    // (18 Dec 2026) one marked "optional" (a measure the model will get later): ignored once it comes, not reported before
    if (typeof m === "string" && !measures.has(m.toLowerCase()) && !optional.has(m.trim().toLowerCase())) problems.push(`ignoreMeasures names "${m}", which this report doesn't have`);
  }
  if (typeof g.primaryMeasure === "string" && g.primaryMeasure.trim() && !measures.has(g.primaryMeasure.trim().toLowerCase())) problems.push(`primaryMeasure names "${g.primaryMeasure}", which this report doesn't have`);
  for (const k of Object.keys(g.displayNames && typeof g.displayNames === "object" ? g.displayNames : {})) {
    if (!k.startsWith("_") && !measures.has(k.toLowerCase())) problems.push(`display name for measure "${k}", which this report doesn't have`);
  }
  return { problems, badTerms, badNouns, badMembers };
}

// A glossary written down but not approved yet ("status": "proposed" / "draft" / "inactive", or a file named
// *.proposed.json / *.draft.json): never used, wherever it is put.
const NOT_ACTIVE = /^(proposed|draft|inactive|disabled|pending)$/i;
const notActive = (g, file = "") => NOT_ACTIVE.test(String(g?.status ?? "").trim()) || /\.(proposed|draft|inactive|disabled)\.json$/i.test(String(file));

module.exports = { checkGlossary, pinnedTo, pinMatch, normTitle, measureRefsIn, notActive };
