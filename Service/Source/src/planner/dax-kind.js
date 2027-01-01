"use strict";
// What a measure's formula gives back, read from the DAX itself (no query is run): a number (a business figure), or
// something a report page only shows: text ("▲ 5%", "vs MTD"), a yes/no flag ([Mode] = "Amt"), the page's own
// selection (a mode switch: SELECTEDVALUE of a slicer table) or a rank within the page's selection.
// (2.2.24, live 25 Nov 2026: about 60 such measures of the sales reportmodel, "ND Sales Delta Chip", "WA Is Pct",
// "SA Ctx Month", "GR Mode", were offered to the AI as figures beside the real ones.) Only what the formula says:
// a formula this reader doesn't follow is a number, as before, so a real figure is never hidden by a guess.
//   kindOf(expr, { measureKind: name => kind }) -> "number" | "text" | "flag" | "state" | "rank" | "blank"

const TEXT_FN = /^(FORMAT|UNICHAR|CONCATENATE|CONCATENATEX|COMBINEVALUES|UPPER|LOWER|LEFT|RIGHT|MID|TRIM|SUBSTITUTE|REPT|REPLACE|FIXED)$/i;
const FLAG_FN = /^(TRUE|FALSE|NOT|ISBLANK|ISEMPTY|ISFILTERED|ISCROSSFILTERED|ISINSCOPE|HASONEVALUE|HASONEFILTER|CONTAINSSTRING|CONTAINSSTRINGEXACT|AND|OR|ISNUMBER|ISTEXT|ISERROR)$/i;
const PASS_FIRST = /^(CALCULATE|KEEPFILTERS|IFERROR|ROUND|ROUNDUP|ROUNDDOWN|INT|ABS)$/i;   // the kind of their first argument

// comments out; text literals -> "S"; 'Table'[Column] -> a column mark; [Measure] -> a numbered measure mark
function mask(expr) {
  const refs = [];
  let s = String(expr || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(\/\/|--).*$/gm, " ").replace(/"(?:[^"]|"")*"/g, '"S"');
  s = s.replace(/('(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_]*)\s*\[(?:[^\]]|\]\])+\]/g, " \u0001C ");
  s = s.replace(/\[((?:[^\]]|\]\])+)\]/g, (all, n) => { refs.push(n.replace(/\]\]/g, "]")); return ` \u0001M${refs.length - 1}\u0001 `; });
  s = s.replace(/'(?:[^']|'')+'/g, " \u0001T ");
  return { s: s.replace(/\s+/g, " ").trim(), refs };
}
// the positions of `re` matches at depth 0 (outside every bracket)
function topLevel(s, re) {
  const out = [];
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(" || ch === "{") depth++;
    else if (ch === ")" || ch === "}") depth--;
    else if (depth === 0) { re.lastIndex = i; const m = re.exec(s); if (m && m.index === i) { out.push({ at: i, text: m[0] }); i += m[0].length - 1; } }
  }
  return out;
}
function splitArgs(s) {
  const cuts = topLevel(s, /,/y).map(c => c.at);
  const out = [];
  let from = 0;
  for (const c of [...cuts, s.length]) { out.push(s.slice(from, c).trim()); from = c + 1; }
  return out;
}
const unwrap = s0 => {
  let s = s0.trim();
  // (one pair of brackets around the whole expression)
  while (s.startsWith("(") && s.endsWith(")")) {
    let depth = 0, whole = true;
    for (let i = 0; i < s.length - 1; i++) { if (s[i] === "(") depth++; else if (s[i] === ")") depth--; if (depth === 0) { whole = false; break; } }
    if (!whole) break;
    s = s.slice(1, -1).trim();
  }
  return s;
};
// several possible results (the branches of IF / SWITCH / COALESCE) as one kind
function combine(kinds) {
  const k = kinds.filter(x => x && x !== "blank");
  if (!k.length) return "blank";
  if (k.includes("text")) return "text";
  if (k.includes("state")) return "state";
  if (k.includes("rank")) return "rank";
  if (k.every(x => x === "flag")) return "flag";
  return "number";
}

function kindOfMasked(s0, ctx, depth = 0) {
  if (depth > 40) return "number";
  const s = unwrap(s0);
  if (!s) return "blank";
  // VAR a = ... VAR b = ... RETURN x: the kind of x, with the variables known
  if (/^VAR\b/i.test(s)) {
    const marks = topLevel(s, /\b(?:VAR|RETURN)\b/iy);
    const ret = marks.filter(m => /^return$/i.test(m.text)).pop();
    if (!ret) return "number";
    const vars = { ...ctx.vars };
    const defs = marks.filter(m => /^var$/i.test(m.text) && m.at < ret.at);
    defs.forEach((d, i) => {
      const end = i + 1 < defs.length ? defs[i + 1].at : ret.at;
      const m = s.slice(d.at + 3, end).match(/^\s*([A-Za-z_][A-Za-z0-9_.]*)\s*=([\s\S]*)$/);
      if (m) vars[m[1].toLowerCase()] = m[2].trim();
    });
    return kindOfMasked(s.slice(ret.at + ret.text.length), { ...ctx, vars }, depth + 1);
  }
  if (s === '"S"') return "text";
  if (/^NOT\b/i.test(s)) return "flag";
  // joined text ("a" & b); "&&" is "and"
  if (topLevel(s.replace(/&&/g, "\u0002\u0002"), /&/y).length) return "text";
  // a comparison or and/or at the top: yes/no
  if (topLevel(s, /\u0002\u0002|&&|\|\||<>|<=|>=|==|=|<|>|\bIN\b/iy).length) return "flag";
  // arithmetic at the top: a number
  if (topLevel(s, /[+\-*/]/y).some(m => m.at > 0)) return "number";
  const ref = s.match(/^\u0001M(\d+)\u0001$/);
  if (ref) return ctx.measureKind ? ctx.measureKind(ctx.refs[Number(ref[1])]) || "number" : "number";
  if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(s)) {
    const v = ctx.vars && ctx.vars[s.toLowerCase()];
    if (v === undefined) return "number";
    // (a variable that names itself, or a loop of them, is not followed)
    const vars = { ...ctx.vars }; delete vars[s.toLowerCase()];
    return kindOfMasked(v, { ...ctx, vars }, depth + 1);
  }
  const call = s.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*\(([\s\S]*)\)$/);
  if (!call) return "number";
  const fn = call[1].toUpperCase();
  // (the bracket after the name must close at the very end: one call around everything, else not followed)
  { let d = 0, ok = true; const open = s.indexOf("("); for (let i = open; i < s.length - 1; i++) { if (s[i] === "(") d++; else if (s[i] === ")") d--; if (d === 0) { ok = false; break; } } if (!ok) return "number"; }
  const args = splitArgs(call[2]);
  const k = a => kindOfMasked(a || "", ctx, depth + 1);
  if (fn === "BLANK") return "blank";
  if (TEXT_FN.test(fn)) return "text";
  if (FLAG_FN.test(fn)) return "flag";
  if (fn === "SELECTEDVALUE") return args[1] && k(args[1]) === "text" ? "text" : "state";
  if (fn === "IF" || fn === "IF.EAGER") return combine([k(args[1]), args.length > 2 ? k(args[2]) : "blank"]);
  if (fn === "SWITCH") {
    const values = [];
    for (let i = 2; i < args.length; i += 2) values.push(args[i]);
    if (args.length % 2 === 0) values.push(args[args.length - 1]);   // the "else" value
    return combine(values.map(k));
  }
  if (fn === "COALESCE") return combine(args.map(k));
  if (fn === "RANKX") return /^ALLSELECTED\b/i.test(unwrap(args[0] || "")) ? "rank" : "number";
  if (PASS_FIRST.test(fn)) return k(args[0]);
  return "number";
}

function kindOf(expr, { measureKind = null } = {}) {
  const { s, refs } = mask(expr);
  if (!s) return "number";
  try { return kindOfMasked(s, { vars: {}, refs, measureKind }); } catch { return "number"; }
}

module.exports = { kindOf };
