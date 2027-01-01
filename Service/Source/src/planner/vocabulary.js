"use strict";
// Misspelt words in a question, read against the report's OWN words: its figures (measure names, number
// columns), its lists (columns, tables), its glossary (terms, labels, nouns) and common question words.
// "outstanding amiut" -> "outstanding amount", "covered custoer" -> "covered customer" (live 22 Oct 2026,
// the report: both failed). Nothing here is about one model: the words come from whichever report asked.
//
// Careful by design: a word is changed only when it is not an English word (english-words.txt, about 63,000
// common words), not a word the report knows, not a name in the report's data (sample values), and exactly
// one of the report's words or common question words is close to it (same first letter; one letter off, or
// two in a long word). "model" and "connected" are English words, so they are never "corrected". The answer
// says what was read differently ("Read “amiut” as “amount”."), so a wrong guess is visible, never silent.
const fs = require("fs");
const path = require("path");
const { cat, language, plannerColumns, prof } = require("../powerbi/state");

let english = null;
function englishWords() {
  if (english) return english;
  try {
    english = new Set(fs.readFileSync(path.join(require("../config/paths").DATA_DIR, "english-words.txt"), "utf8").split(/\r?\n/).filter(w => w && !w.startsWith("#")));
  } catch { english = new Set(); }   // (without the list nothing is corrected: see fixWords)
  return english;
}

// Common question words: never changed, and fine to correct to. (Business words of a report come from it.)
const COMMON = new Set(`
a about above across actual add added after against all also amount amounts an analysis and any april area areas
as at august average avg back balance be before below best between biggest bottom break breakdown brief budget but
by can card cards change changed changes chart charts city collect collected collection collections column compare
compared comparison contribution count counts country covered coverage current customer customers daily data date
dates day days december decline decrease detail details did difference different do does down due each earliest
email end ending every explain fell figure figures first for forecast from gave give grew group growth had has have
high higher highest how in income increase invoice invoiced invoices is it item items its january july june last
latest least less line list lists low lower lowest made make many march margin max maximum may me mean median min
minimum month monthly months more most much my name names net new no not november number october of on only or
order orders other our out outstanding over overall overdue paid payment payments pending per percent percentage
period periods please previous product products profit quantity quarter quarterly rank ranking rate ratio received
receivable receivables region regions report return returns revenue rose route routes running sale sales salesman
same september share show since so sold split status store stores sum summary summarise summarize table take
takeaways target than that the their them then there these this those through to today top total totals trend
trends under unit units unpaid up us value values versus volume vs was we week weekly were what when where which
who why will with within without worst year yearly years yesterday ranked combination combinations
inventory stock load loading request opening closing beginning ending adjustment damage damaged promotion promotions
serviced visit visits moving wastage stale stales expiry compliance must selling hierarchy organisation organization
depot structure flow explain describe meaning merchandiser merchandizer merchandising merchandizing planogram vansales
presales journey strike settlement endorsement buyback beacon beacons posm skus workflow approval delivery deliveries
`.trim().split(/\s+/));

const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ");
const words = s => norm(s).split(/\s+/).filter(w => w.length >= 3 && !/^\d+$/.test(w));

// Damerau-Levenshtein (adjacent swaps count as one), stopping early past max.
function distance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

// The report's words (per catalog and glossary; rebuilt when either changes) and the names in its data.
const CACHE = new WeakMap();
function known() {
  const catalog = cat();
  const stamp = `${language.terms().length}|${language.nounWords().length}|${Object.keys(prof().columns || {}).length}`;
  const hit = CACHE.get(catalog);
  if (hit && hit.stamp === stamp) return hit;
  const report = new Set();
  // (hidden measures too: a viewer who misspells one is told plainly that it is hidden, not "not found")
  for (const m of catalog.measures) for (const w of words(m.name)) report.add(w);
  for (const c of plannerColumns()) for (const w of words(`${c.name} ${c.table}`)) report.add(w);
  for (const t of language.terms()) for (const w of words(t.term)) report.add(w);
  for (const n of language.nounWords()) for (const w of words(n)) report.add(w);
  for (const m of catalog.measures.filter(x => !x.hidden)) for (const w of words(language.measureLabel(m.name))) report.add(w);
  // names in the data (sample values of each list): never changed, never a target
  const data = new Set();
  for (const col of Object.values(prof().columns || {})) for (const v of String(col?.sample || "").split("|")) for (const w of words(v)) data.add(w);
  const targets = [...new Set([...report, ...COMMON])].filter(w => w.length >= 4 && !data.has(w));
  // two-word phrases of the report's figure and list names ("sales value", "item description")
  const phrases = new Set();
  const addPairs = t => { const ws = norm(t).split(/\s+/).filter(Boolean); for (let i = 0; i + 1 < ws.length; i++) phrases.add(`${ws[i]} ${ws[i + 1]}`); };
  for (const m of catalog.measures.filter(x => !x.hidden)) addPairs(m.name);
  for (const c of plannerColumns()) addPairs(c.name);
  // the report's lists by their own words (and their plurals) plus time units, for slips where only a list can stand
  const lists = new Set(TIME_UNITS);
  const addList = t => { for (const w of words(t)) { if (w === "name" || w === "code" || w === "dim" || w === "key") continue; lists.add(w); lists.add(/s$/.test(w) ? w : `${w}s`); } };
  for (const c of plannerColumns()) addList(c.name);
  for (const n of language.nounWords()) addList(n);
  const out = { stamp, report, data, targets, phrases, lists };
  CACHE.set(catalog, out);
  return out;
}

const isKnown = (w, k) => {
  const forms = [w, w.replace(/ies$/, "y"), w.replace(/es$/, ""), w.replace(/s$/, ""), `${w}s`, w.replace(/men$/, "man"), w.replace(/(ing|ed)$/, ""), w.replace(/(ing|ed)$/, "e")];
  const en = englishWords();
  return forms.some(f => COMMON.has(f) || k.report.has(f) || k.data.has(f) || en.has(f));
};

// Words that shape a question and are never anyone's name: a slip in them is corrected even where a name could
// stand ("for eah region"), and they are the only words 3-letter slips are read as ("sho" -> show).
const GROUP_WORDS = ["each", "every"];
const SHORT_TARGETS = ["each", "every", "show", "top", "list", "give", "item", "items", "month", "year", "week", "rank", "with", "from", "sales", "value"];
// "show the tp 3 items", "the to 5 routes": a two-letter slip of "top", only right before a number
// (2.2.59, owner 24 Dec 2026: "who gives the otp" was noted as: Read "otp" as "top") Ask My Model's own short words, the ones its process
// texts write in capitals (OTP, PDC, LPO, HHT ...), are never slips; nor is the Hindi "baad" (later) the English "bad". "otp" is
// "top" only where a ranking can stand: before a number, or as the first word before a list ("otp customers by sales")
let OWN_SHORT = null;
function ownShort() {
  if (OWN_SHORT) return OWN_SHORT;
  OWN_SHORT = new Set(["baad"]);
  for (const f of ["askmymodel-domain.json"]) {
    try { for (const m of require("fs").readFileSync(require("path").join(require("../config/paths").DATA_DIR, f), "utf8").matchAll(/\b[A-Z]{3,5}\b/g)) OWN_SHORT.add(m[0].toLowerCase()); } catch { /* without it: as before */ }
  }
  return OWN_SHORT;
}
const RANKED_NEXT = /^\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
const TOP_SLIP = /\b(the|show|give|list)(\s+)(tp|to|op|tpo|otp)(?=\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b)/gi;
// (2.2.51, live 22 Dec 2026: "retrns by salesman lst week" was read as "list week", a week called "List Week") a slip of
// "last" / "this" / "next" / "previous" right before a time word is that word, never "list" or another
const TIME_WORD = "(?=\\s+(?:\\d+\\s+)?(?:days?|weeks?|months?|quarters?|years?|yr|wk|mon(?:th)?s?|qtr|fortnight|ytd|mtd)\\b)";
const TIME_SLIPS = [
  [new RegExp(`\\b(lst|lsat|lats|lastt|laast|lasst|lat|las|alst|lasr)${TIME_WORD}`, "gi"), "last"],
  [new RegExp(`\\b(ths|tis|thsi|htis|thiss|tihs)${TIME_WORD}`, "gi"), "this"],
  [new RegExp(`\\b(nxt|nex|enxt|nextt)${TIME_WORD}`, "gi"), "next"],
  [new RegExp(`\\b(prev|prv|previos|previus|prevous|pervious)${TIME_WORD}`, "gi"), "previous"],
];

// (2.2.55: "amnt" was looked up as a customer's name) everyday short forms with one meaning, typed in small letters and not a
// word of the report or its data
const ABBREVIATED = { amnt: "amount", amnts: "amounts", qnty: "quantity", qnt: "quantity", cust: "customer", custs: "customers", slsman: "salesman", trgt: "target", outstd: "outstanding", invs: "invoices", rtn: "return", rtns: "returns" };
// -> { text, changes: [[typed, readAs], ...], ambiguous }. Words in quotes are left as typed.
function fixWords(question) {
  const text0 = String(question || "");
  // without the English word list a real word could be taken for a typo: then nothing is changed
  if (!englishWords().size) return { text: text0, changes: [], ambiguous: [] };
  const k = known();
  const changes = [], ambiguous = [];
  let text = text0.replace(TOP_SLIP, (m, lead, sp, slip) => { changes.push([slip, "top"]); return `${lead}${sp}top`; });
  // (review: "sales value of cust co" and "rtn traders" are customers) never where a name goes, nor before another word that isn't one
  // of the question's own
  text = text.replace(/\b[a-z]{3,6}\b/g, (w, at) => {
    const full = Object.hasOwn(ABBREVIATED, w) && !k.data.has(w) && !k.report.has(w) ? ABBREVIATED[w] : null;
    if (!full || /\b(?:of|for|in|from|at|only|customer|item|route|outlet|shop|called|named)\s+$/i.test(text.slice(0, at)) || !/^\s*(?:[?.!,]|$|(?:by|per|for|in|of|and|with|this|last|wise|value|amount|each|every|vs|above|below|over|under|from|today|yesterday)\b)/i.test(text.slice(at + w.length))) return w;
    changes.push([w, full]); return full;
  });
  for (const [re, word] of TIME_SLIPS) text = text.replace(re, slip => { changes.push([slip, word]); return /^[A-Z]/.test(slip) ? word[0].toUpperCase() + word.slice(1) : word; });
  const quoted = [];
  for (const m of text.matchAll(/"[^"]*"|'[^']{2,}'|“[^”]*”/g)) quoted.push([m.index, m.index + m[0].length]);
  const exact = w => COMMON.has(w) || k.report.has(w) || englishWords().has(w);
  const keepCase = (typed, c) => (/^[A-Z]/.test(typed) ? c.charAt(0).toUpperCase() + c.slice(1) : c);
  const out = text.replace(/[A-Za-z]{3,}/g, (typed, at) => {
    if (quoted.some(([a, b]) => at >= a && at < b)) return typed;
    const w = typed.toLowerCase();
    if (k.data.has(w)) return typed;                              // a name in the report's data
    if (ownShort().has(w)) {
      const next = text.slice(at + typed.length), noun = (next.match(/^\s+([a-z]+)/i) || [])[1];
      if (!(w === "otp" && (RANKED_NEXT.test(next) || (!text.slice(0, at).trim() && /[^s]s$|men$/i.test(noun || "") && k.lists.has(noun.toLowerCase()))))) return typed;
    }
    const c = suggest(w, k, exact, ambiguous, typed);
    if (!c) return typed;
    // Names are left as typed: a capitalised word inside the sentence ("sales for Saleh", "in Delhi"), and a
    // word right after "for", "in", "at", "from", "only", "excluding"... (where a member's name usually goes),
    // except a slip of "each" / "every" ("for eah region"), which is never a name
    const before = text.slice(0, at);
    if (!GROUP_WORDS.includes(c)) {
      if (/^[A-Z]/.test(typed) && /[A-Za-z0-9]/.test(before) && !/[.!?]\s*$/.test(before)) return typed;
      // (17 Dec 2026, real-model test: "Ahmed sales this month" read as "ahead") a capitalised FIRST word two letters off
      // a word is a name; a real slip there is one letter off or two swapped ("Slaes by region" is still read as sales)
      if (/^[A-Z]/.test(typed) && !/[A-Za-z0-9]/.test(before) && distance(w, c, 2) > 1 && !isSwap(w, c)) return typed;
      if (/\b(for|in|at|from|only|excluding|exclude|except|without|vs|versus|named|called)\s+$/i.test(before)) return typed;
    }
    changes.push([typed, c]);
    return keepCase(typed, c);
  });
  // a real English word that is a slip in one of the report's own phrases: "sales vale" is the figure Sales Value;
  // or in the place of a list: "top 3 ites", "for each region and moth"
  const fixed = fixInSlots(fixInPhrases(out, k, changes), k, changes).replace(/\braked(\s+by)\b/gi, (m, by) => { changes.push(["raked", "ranked"]); return `ranked${by}`; });
  return { text: fixed, changes, ambiguous };
}

// (2.2.56, owner 23 Dec 2026: "produced by salman" was read as "salesman", "salem" and "saleh" as "sale", "ahmed" as "ahead")
// a slip of the fingers, or a word of its own, a name most likely? Told by how it is typed, never by a list of names:
// - two letters off and still a word one can say ("salman", "tarek"): a real slip that far off has its vowels missing
//   ("slesmn", "custmr"). The words that end a figure's name are let through: no name stands there ("outstanding amiut")
// - only the last letter is another one or one too many, and its key is not beside the right one ("salem", "saleh")
const ENDS_A_FIGURE = /^(?:amounts?|values?|quantity|quantities|percentage|percent|total|average)$/;
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const keyAt = ch => { const r = KEY_ROWS.findIndex(x => x.includes(ch)); return r < 0 ? null : [r, KEY_ROWS[r].indexOf(ch) + r * 0.5]; };
const besideKey = (a, b) => { if (/^(?:iy|yi)$/.test(a + b)) return true; const x = keyAt(a), y = keyAt(b); return !!x && !!y && Math.abs(x[0] - y[0]) <= 1 && Math.abs(x[1] - y[1]) <= 1.1; };
function ownWord(w, c) {
  if (isSwap(w, c) || (/men$/.test(w) && distance(w.replace(/men$/, "man"), c, 2) <= 1)) return false;   // ("salemen")
  if (distance(w, c, 2) > 1) return !ENDS_A_FIGURE.test(c) && !/[^aeiou]{3}/.test(w) && /[aeiou]/.test(w);
  const last = w[w.length - 1], before = w[w.length - 2];
  if (w.length === c.length && w.slice(0, -1) === c.slice(0, -1)) return !besideKey(last, c[c.length - 1]);   // ("salem" for "sales")
  return w.length === c.length + 1 && w.startsWith(c) && last !== "s" && last !== before && !besideKey(last, before);
}
// The word the typed one is a slip of, or null (none, or two equally likely: never a guess).
function suggest(w, k, exact, ambiguous, typed) {
  // a letter typed twice ("itemss", "routees", "eachh", "toop", "saales"): the word without it, when that is a
  // word and the typed one is not (checked before the plural forms, which would take "itemss" for "items")
  if (!exact(w) && /(.)\1/.test(w)) {
    const outs = new Set();
    for (let i = 1; i < w.length; i++) if (w[i] === w[i - 1]) { const d = w.slice(0, i) + w.slice(i + 1); if (d.length >= 3 && (COMMON.has(d) || k.report.has(d))) outs.add(d); }   // (2.2.56: only this report's and a question's own words: "waleed" is no "waled")
    if (outs.size === 1) return [...outs][0];
  }
  if (isKnown(w, k)) return null;
  // 3 letters: only a question word with a letter left out or two swapped ("ech", "sho", "tpo")
  if (w.length === 3) {
    const hits = SHORT_TARGETS.filter(c => (c.length === 4 && c[0] === w[0] && isSubsequence(w, c)) || isSwap(w, c));
    return hits.length === 1 ? hits[0] : null;
  }
  // 4 letters: two letters swapped, or one left out of a 5-letter word ("itms", "vlue", "mnth"), when exactly
  // one of the report's words or question words fits
  if (w.length === 4) {
    const hits = [...new Set(k.targets.filter(c => (c.length === 4 && isSwap(w, c)) || (c.length === 5 && c[0] === w[0] && isSubsequence(w, c))))];
    if (hits.length === 1) return hits[0];
    const swaps = hits.filter(c => isSwap(w, c));
    return swaps.length === 1 ? swaps[0] : null;
  }
  // 5 letters and more: one letter off; two when nearly all the typed letters are in the word ("amiut" for
  // amount), never two for words like "Tabuk"/"table" or "outlier"/"outlet". The first letter must match, unless
  // it is one of two swapped letters ("asles", "ergion", "omnth").
  const close = [];
  for (const c of k.targets) {
    if (Math.abs(c.length - w.length) > 2 || ownWord(w, c)) continue;
    if (c[0] !== w[0] && !isSwap(w, c)) continue;
    const d = distance(w, c, 2);
    const allowed = d <= 1 ? 1 : (c.slice(0, 2) === w.slice(0, 2) && c.length >= w.length && sharedLetters(w, c) >= 0.8 ? 2 : 1);
    if (d <= allowed) close.push({ c, d });
  }
  if (!close.length) return null;
  // the closest; among equally close words: two letters swapped (the commonest slip of all: "slaes" is sales,
  // never "slakes"), then one the typed letters all appear in (a letter left out: "amout" is amount, not about),
  // then one with a typed letter too many ("salees" is sales), then one of the report's own words; else none, and
  // when two of the report's own words are left, the viewer is asked which (never a silent pick between fields)
  const dMin = Math.min(...close.map(x => x.d));
  let pool = close.filter(x => x.d === dMin);
  const rank = [x => isSwap(w, x.c), x => isSubsequence(w, x.c), x => isSubsequence(x.c, w), x => k.report.has(x.c)];
  for (const keep of rank) { if (pool.length > 1 && pool.some(keep)) pool = pool.filter(keep); }
  const names = new Set(pool.map(x => x.c.replace(/s$/, "")));
  if (names.size !== 1) {
    const fields = [...new Set(pool.filter(x => k.report.has(x.c)).map(x => x.c))];
    if (fields.length > 1) ambiguous.push({ typed, options: fields.slice(0, 4) });
    return null;
  }
  return pool.sort((a, b) => a.c.length - b.c.length)[0].c;
}

// A word where only a list can stand (right after "top 3", "each", "every", "per", or "and" in a question that
// asks for each of something) that is one letter off one of the report's lists or a time unit ("ites" -> items,
// "moth" -> month, "routs" -> routes): read as that list even when it is an English word. Exactly one must fit.
const TIME_UNITS = ["day", "days", "week", "weeks", "month", "months", "quarter", "quarters", "year", "years"];
function fixInSlots(text, k, changes) {
  const lists = k.lists;
  const grouped = /\b(each|every|per)\b/i.test(text);
  return text.replace(/\b(\d+|each|every|per|and)(\s+)([A-Za-z]{4,})\b/g, (m, lead, sp, typed) => {
    const w = typed.toLowerCase();
    if (lead.toLowerCase() === "and" && !grouped) return m;
    if (lists.has(w) || k.report.has(w) || k.data.has(w) || COMMON.has(w)) return m;
    let hits = [...lists].filter(c => (c[0] === w[0] || isSwap(w, c)) && Math.abs(c.length - w.length) <= 1 && distance(w, c, 1) <= 1);
    // (one list in its plural and singular: the one that matches how it was typed)
    if (hits.length === 2 && hits[0].replace(/s$/, "") === hits[1].replace(/s$/, "")) hits = hits.filter(c => /s$/.test(c) === /s$/.test(w));
    if (hits.length !== 1) return m;
    changes.push([typed, hits[0]]);
    return `${lead}${sp}${hits[0]}`;
  });
}

// Two words where the report has a phrase one slip away ("sales vale", "sales valeu" -> Sales Value): the slip is
// corrected even when it is an English word, because the phrase says which word was meant. Only the report's own
// figure and list names count, and only when exactly one phrase fits.
function fixInPhrases(text, k, changes) {
  const pairs = k.phrases;
  if (!pairs.size) return text;
  // (2.2.53: "which salesmen start late" was read as "start date") words of an Ask My Model business phrase are meant as typed
  const business = new Set(require("./verbs").phrasesIn(text).flatMap(p => p.form.split(" ").map((w, i, a) => `${w} ${a[i + 1] || ""}`)));
  return text.replace(/\b([A-Za-z]{3,})(\s+)([A-Za-z]{4,})\b/g, (m, a, sp, b) => {
    const pair = `${a.toLowerCase()} ${b.toLowerCase()}`;
    // (2.2.59, owner 24 Dec 2026: "sales data table" was read as "sales date") an everyday question word is no slip of another one
    if (pairs.has(pair) || business.has(pair) || k.data.has(b.toLowerCase()) || COMMON.has(b.toLowerCase())) return m;
    // (a plural or singular of the phrase's word is no slip: "sub areas", "total call strike")
    const one = x => x.replace(/ies$/, "y").replace(/s$/, "");
    const sameWord = (y, t) => one(y) === one(t) || `${y}es` === t || `${t}es` === y;
    if ([...pairs].some(p => { const [x, y] = p.split(" "); return x === a.toLowerCase() && sameWord(y, b.toLowerCase()); })) return m;
    const hits = [...pairs].filter(p => { const [x, y] = p.split(" "); return x === a.toLowerCase() && y !== b.toLowerCase() && y.length >= 4 && distance(b.toLowerCase(), y, 1) <= 1; });
    if (hits.length !== 1) return m;
    const y = hits[0].split(" ")[1];
    changes.push([b, y]);
    return `${a}${sp}${/^[A-Z]/.test(b) ? y.charAt(0).toUpperCase() + y.slice(1) : y}`;
  });
}
// Two neighbouring letters swapped, nothing else ("slaes" / "sales", "eahc" / "each").
function isSwap(a, b) {
  if (a.length !== b.length || a === b) return false;
  const diff = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
  return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
}

// The share of a's letters (each counted once per use) also found in b: "amiut" in amount = 4/5.
function sharedLetters(a, b) {
  const pool = [...b]; let n = 0;
  for (const ch of a) { const i = pool.indexOf(ch); if (i >= 0) { n++; pool.splice(i, 1); } }
  return n / a.length;
}
// Every letter of a, in order, within b ("amout" in "amount").
function isSubsequence(a, b) { let i = 0; for (const ch of b) if (ch === a[i]) i++; return i === a.length; }

// For the answer's note: Read “amiut” as “amount”.
const readAsNote = changes => (changes.length ? `Read ${changes.map(([a, b]) => `“${a}” as “${b}”`).join(", ")}.` : "");

module.exports = { englishWords, fixWords, readAsNote, _distance: distance };
