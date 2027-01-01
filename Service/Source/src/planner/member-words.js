"use strict";
// A word of the question that names no figure, list or period is a member of one of the report's lists (3 Dec 2026,
// owner's rule; live: "catering sales value" was answered as everyone's sales, all dates, with "catering" in a note).
// Never dropped: looked up in the report's lists as the viewer (RLS applies; values never go to the AI), exactly,
// then as whole text inside the members ("customers containing CATERING", a channel "Catering"):
//   - found in one list: filtered by it ("Channel: Catering", "Customer: contains 'catering' (12)")
//   - found in several lists: asked which, one button per list
//   - found nowhere: asked which list it is in (the report's everyday lists, the ones whose values look closest to
//     the word first); each button asks the question again with the list named
//   - a list named ("channel catering") and no member of it matches: the closest members of that list as buttons
// Cheap: one query per step over at most 40 lists, bounded rows, 15 s each. Nothing here names a report's fields.
const { executeDax } = require("../powerbi/dax-runner");
const { breakdownChoices, language, prof } = require("../powerbi/state");

const MAX_LISTS = 40, TIMEOUT = 15000;
const daxText = s => `"${String(s).replace(/"/g, '""')}"`;
// (security review) CONTAINSSTRING treats * ? as wildcards and ~ as their escape: a typed word is matched literally
const daxLike = s => daxText(String(s).replace(/[~*?]/g, "~$&"));
const daxRef = ref => { const m = String(ref).match(/^(.+)\[(.+)\]$/); return `'${m[1].replace(/^'|'$/g, "").replace(/'/g, "''")}'[${m[2].replace(/]/g, "]]")}]`; };
const shapes = () => require("./shapes");

// how alike two words are, 0..1 (edit distance over the longer length)
function similarity(a, b) {
  a = String(a || "").toLowerCase(); b = String(b || "").toLowerCase();
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > Math.max(m, n) * 0.6) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}
// a member's best word against the word asked (also its start: "caterers" for "catering")
function closeness(word, value) {
  const w = String(word).toLowerCase();
  let best = 0;
  for (const t of String(value || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
    const s = Math.max(similarity(w, t), t.length >= 4 && w.length >= 4 && (t.startsWith(w.slice(0, Math.max(4, w.length - 3))) || w.startsWith(t.slice(0, Math.max(4, t.length - 3)))) ? 0.75 : 0);
    if (s > best) best = s;
  }
  return best;
}

// the lists where the text is inside a member's name: [{ column, n, value }] (n members; value: one of them)
async function containsMembers(text, columns, { signal, rid = "-" } = {}) {
  const cols = columns.slice(0, MAX_LISTS);
  if (!cols.length || !String(text).trim()) return [];
  const t = daxLike(text);
  const parts = cols.map(ref => { const r = daxRef(ref); const f = `FILTER(VALUES(${r}), CONTAINSSTRING(${r}, ${t}))`; return `ROW("c", ${daxText(ref)}, "n", COUNTROWS(${f}), "v", MINX(${f}, ${r}), "__cn", 1)`; });
  const res = await executeDax(`EVALUATE ${parts.length === 1 ? parts[0] : `UNION(${parts.join(", ")})`}`, { signal, timeoutMs: TIMEOUT, maxRows: 500 });
  const out = mainColumns((res.rows || []).filter(r => Number(r["[n]"]) > 0).map(r => ({ column: r["[c]"], n: Number(r["[n]"]), value: String(r["[v]"] ?? "") })));
  require("../logging/logger").log(rid, "member_contains", { columns: cols.length, found: out.length });
  return out;
}
// (2.2.51, live 22 Dec 2026: "fresh milk 2L", "laban 1 litre" matched no item: the data writes "FRESH MILK FULL FAT 2 LTR")
// The words of a name, each looked for inside the members, all of them in one member: a size is looked for in the ways
// lists write it ("2L", "2 LTR", "2000 ML"). -> the words' variants ([[...], ...]) or null (fewer than two words)
const UNIT_FORMS = { l: ["L", " L", "LTR", " LTR", "LT", " LT", " LITRE", " LITER"], ml: ["ML", " ML"], g: ["G", " G", "GM", " GM", "GMS", " GMS", " GRAM"], kg: ["KG", " KG"] };
const UNIT_OF = { l: "l", lt: "l", ltr: "l", ltrs: "l", litre: "l", litres: "l", liter: "l", liters: "l", ml: "ml", g: "g", gm: "g", gms: "g", gram: "g", grams: "g", kg: "kg" };
const STOP = new Set(["the", "of", "in", "on", "for", "and", "a", "an", "to", "at", "by", "with", "from"]);
// a size as lists write it: "2", "l" -> ["2L", "2 L", "2LTR", ..., "2000ML"] (null: not a unit)
function sizeForms(num, unit) {
  const u = UNIT_OF[String(unit || "").toLowerCase()];
  if (!u || !/^\d+(?:\.\d+)?$/.test(String(num))) return null;
  const n = Number(num), forms = new Set(UNIT_FORMS[u].map(f => `${num}${f}`));
  if (u === "l") for (const f of UNIT_FORMS.ml) forms.add(`${Math.round(n * 1000)}${f}`);
  if (u === "ml" && n % 1000 === 0) for (const f of UNIT_FORMS.l) forms.add(`${n / 1000}${f}`);
  if (u === "kg") for (const f of UNIT_FORMS.g) forms.add(`${Math.round(n * 1000)}${f}`);
  return [...forms];
}
// a size word of a question ("2l", "200ml") written in a member's name ("... 2 LTR"): true / false
function sizeIn(word, value) {
  const m = String(word || "").toLowerCase().match(/^(\d+(?:\.\d+)?)([a-z]+)$/);
  const forms = m && sizeForms(m[1], m[2]);
  if (!forms) return false;
  const v = String(value || "").toUpperCase().replace(/\s+/g, "");
  return forms.some(f => v.includes(f.replace(/\s+/g, "")));
}
function nameWords(text) {
  const raw = String(text || "").toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim().split(" ").filter(Boolean);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    let w = raw[i];
    let m = w.match(/^(\d+(?:\.\d+)?)([a-z]+)$/);
    if (!m && /^\d+(?:\.\d+)?$/.test(w) && UNIT_OF[raw[i + 1]]) { m = [w + raw[i + 1], w, raw[i + 1]]; i++; }
    if (m && UNIT_OF[m[2]]) { out.push(sizeForms(m[1], m[2])); continue; }
    if (STOP.has(w) || w.length < 2 || (w.length < 3 && !/\d/.test(w))) continue;
    out.push([w]);
  }
  // (2.2.52) more than 8 words is no name (and its query would pass the length limit); never cut: fewer words match more
  return out.length >= 2 && out.length <= 8 ? out : null;
}
// (2.2.51) the same name in two columns of one table ("LABAN 1 LTR" in the item's description and "LABAN 1L" in its short
// description): the table's main name column only (a name or description, not a short, Arabic or other copy)
function mainColumns(found) {
  if (found.length < 2) return found;
  const tableOf = c => String(c.column).replace(/^'?([^'\[]+)'?\[.*$/, "$1").toLowerCase();
  if (new Set(found.map(tableOf)).size !== 1) return found;
  const score = c => { const n = String(c.column).replace(/^.*\[|\]$/g, ""); return (/name|description/i.test(n) ? 2 : 0) - (/short|arb|arabic|alt|alias|code|other/i.test(n) ? 3 : 0); };
  // (review: a customer's name and its group or city are different lists, still asked) only the copies are left out
  const copies = found.filter(c => score(c) < 0);
  const kept = found.filter(c => score(c) >= 0);
  return kept.length && copies.length ? kept : found;
}
// the lists where every word of the name is inside one member: [{ column, n, values: [up to 100] }]
async function wordsMembers(text, columns, { signal, rid = "-" } = {}) {
  const words = nameWords(text);
  const cols = columns.slice(0, MAX_LISTS);
  if (!words || !cols.length) return [];
  const parts = cols.map(ref => {
    const r = daxRef(ref);
    const cond = words.map(forms => `(${forms.map(f => `CONTAINSSTRING(${r}, ${daxLike(f)})`).join(" || ")})`).join(" && ");
    const f = `FILTER(VALUES(${r}), ${cond})`;
    return `ROW("c", ${daxText(ref)}, "n", COUNTROWS(${f}), "v", CONCATENATEX(TOPN(100, ${f}, ${r}, ASC), ${r}, "|", ${r}, ASC), "__wd", 1)`;
  });
  const res = await executeDax(`EVALUATE ${parts.length === 1 ? parts[0] : `UNION(${parts.join(", ")})`}`, { signal, timeoutMs: TIMEOUT, maxRows: 500 });
  const out = mainColumns((res.rows || []).filter(r => Number(r["[n]"]) > 0).map(r => ({ column: r["[c]"], n: Number(r["[n]"]), values: String(r["[v]"] ?? "").split("|").filter(Boolean) })));
  require("../logging/logger").log(rid, "member_words", { words: words.length, columns: cols.length, found: out.length });
  return out;
}
// the members of one list nearest to the word: up to 4 values (read as the viewer)
async function nearValues(text, column, { signal } = {}) {
  const w = String(text).toLowerCase().trim();
  if (!w) return [];
  const r = daxRef(column);
  const stems = [...new Set([w.slice(0, 4), w.slice(-4), w.length > 5 ? w.slice(0, 5) : null].filter(x => x && x.length >= 3))];
  const cond = stems.map(s => `CONTAINSSTRING(${r}, ${daxLike(s)})`).join(" || ");
  let vals = [];
  try {
    const res = await executeDax(`EVALUATE TOPN(200, FILTER(VALUES(${r}), ${cond}), ${r}, ASC)`, { signal, timeoutMs: TIMEOUT, maxRows: 200 });
    vals = (res.rows || []).map(x => String(Object.values(x)[0] ?? "")).filter(Boolean);
  } catch (e) { if (signal?.aborted) throw e; vals = []; }
  // (the report's own sample of the list's values, from when it was got ready, too)
  try { vals.push(...String(prof().columns?.[column]?.sample || "").split("|").map(s => s.trim()).filter(Boolean)); } catch { /* none */ }
  return [...new Set(vals)].map(v => ({ v, s: closeness(w, v) })).filter(x => x.s >= 0.5).sort((a, b) => b.s - a.s || a.v.localeCompare(b.v)).slice(0, 4).map(x => x.v);
}
// the report's everyday lists to ask about, the ones whose sampled values look closest to the word first
function listOptions(text, { measures = null } = {}) {
  let choices = [];
  try { choices = breakdownChoices(); } catch { choices = []; }
  const ref = c => `${c.col.table}[${c.col.name}]`;
  const usable = choices.filter(c => c && c.col && /text|string/i.test(c.col.dataType || "text") && /^[a-z][a-z ]{2,}$/i.test(c.noun));
  // (lists that break down the figures asked only)
  let keep = usable;
  try { const hits = shapes().narrowHits(usable.map(c => ({ column: ref(c), value: c.noun })), measures); if (hits.length) keep = usable.filter(c => hits.some(h => h.column === ref(c))); } catch { keep = usable; }
  const score = c => { let best = 0; try { for (const v of String(prof().columns?.[ref(c)]?.sample || "").split("|")) best = Math.max(best, closeness(text, v)); } catch { /* none */ } return best; };
  return keep.map((c, i) => ({ c, i, s: score(c) })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, 4).map(x => ({ column: ref(x.c), noun: x.c.noun }));
}

// The word looked up: { filter, label } | { ask: [{ column, filter, label }] } | { lists: [{ column, noun }] } |
// { near: { column, values } }. column: the list the question names (searched alone, loosely).
async function lookupWord(text, { signal, rid = "-", measures = null, column = null } = {}) {
  const S = shapes();
  const nounOf = ref => { try { return language.columnNoun(S.resolveColumnSafe ? S.resolveColumnSafe(ref) : ref); } catch { return String(ref); } };
  const columns = column ? [column] : S.memberColumns();
  if (!columns.length) return null;
  let hits = await S.findMember(text, columns, { signal, rid });
  hits = S.narrowHits(hits, measures);
  const exact = h => ({ column: h.column, filter: { column: h.column, op: "=", value: h.value }, label: `${nounOf(h.column)} ${h.value}` });
  if (hits.length === 1) return exact(hits[0]);
  // (2.2.59, owner 24 Dec 2026: two buttons "customer containing great (2)") one list kept in two columns of a table ("Customer" and
  // "customername") finds the same members twice: that is one choice, and one choice is no question
  const settled = opts => { const seen = new Set(), own = opts.filter(o => { const k = `${String(o.column).replace(/'/g, "").replace(/\[.*$/, "")}|${o.label}`.toLowerCase(); return !seen.has(k) && seen.add(k); }); return own.length === 1 ? own[0] : { ask: own.slice(0, 4) }; };
  if (hits.length > 1) return settled(hits.map(exact));
  // as whole text inside the members (at least 3 letters: never a letter or two)
  if (String(text).replace(/[^a-z0-9]/gi, "").length >= 3) {
    let inside = await containsMembers(text, columns, { signal, rid });
    if (inside.length > 1) { const kept = S.narrowHits(inside.map(x => ({ column: x.column, value: x.value })), measures).map(h => h.column); inside = inside.filter(x => kept.includes(x.column)); }
    const one = x => (x.n === 1 ? exact({ column: x.column, value: x.value })
      : { column: x.column, filter: { column: x.column, op: "contains", value: text }, label: `${nounOf(x.column)} containing "${text}" (${x.n.toLocaleString("en-US")})` });
    if (inside.length === 1) return one(inside[0]);
    if (inside.length > 1) return settled(inside.map(one));
  }
  // (2.2.51) word by word inside the members ("laban 1 litre" in "LABAN 1 LTR"): in one list, those members
  if (nameWords(text)) {
    let words = await wordsMembers(text, columns, { signal, rid });
    if (words.length > 1) { const kept = S.narrowHits(words.map(x => ({ column: x.column, value: x.values[0] })), measures).map(h => h.column); words = words.filter(x => kept.includes(x.column)); }
    const many = x => ({ column: x.column, filter: { column: x.column, op: x.values.length > 1 ? "in" : "=", value: x.values.length > 1 ? x.values : x.values[0] },
      label: x.values.length > 1 ? `${nounOf(x.column)} ${x.values.slice(0, 3).join(", ")}${x.values.length > 3 ? ` and ${x.values.length - 3} more` : ""}` : `${nounOf(x.column)} ${x.values[0]}` });
    if (words.length === 1 && words[0].n <= 100) return many(words[0]);
    // (review) only lists with a usable number of members are offered; none: the lists are asked as before
    const usable = words.filter(x => x.n <= 100);
    if (words.length > 1 && usable.length) return settled(usable.map(many));
  }
  if (column) return { near: { column, values: await nearValues(text, column, { signal }) } };
  return { lists: listOptions(text, { measures }) };
}

module.exports = { lookupWord, containsMembers, wordsMembers, nameWords, sizeIn, closeness };
