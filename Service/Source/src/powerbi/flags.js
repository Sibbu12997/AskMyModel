"use strict";
// Yes/no columns (e.g. Active Customer = 0/1) turned into counts the AI can use, without changing the model.
const { singular, plainTable } = require("../planner/business-language");
const { plural } = require("../answers/explain");
const { cat, prof } = require("./state");
const { executeDax } = require("./dax-runner");

// ---------------------------------------------------------------- yes/no flags -> derived counts
// A whole-number or true/false column on a lookup table whose only values are 0/1, named like a status
// ("Active Customer", "Is Current"), is a flag. Codes, keys, days, limits, types... are not.
const FLAG_SKIP = /(key|id|code|no|num|number|count|days?|qty|quantity|amount|amt|limit|terms|sort|order|seq|index|year|month|week|level|rank|type|status|version|row)$/i;
const FLAG_FILLER = new Set(["is", "has", "flag", "yn", "ind", "indicator", "bit", "the", "of"]);
function flagWords(col) {
  const tableWords = new Set(plainTable(col.table).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).flatMap(w => [w, singular(w)]));
  return String(col.name).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/)
    .filter(w => w.length >= 3 && !FLAG_FILLER.has(w) && !tableWords.has(w) && !tableWords.has(singular(w)));
}
async function detectFlags(catalog = cat()) {
  const oneSide = new Set(catalog.relationships.filter(r => r.active).map(r => r.toTable));
  const isBool = c => /^(boolean|bool|true\/false)$/i.test(c.dataType || "");
  const cands = catalog.columns.filter(c => oneSide.has(c.table) && !(catalog.dateTable && c.table === catalog.dateTable.table) &&
    (isBool(c) || /^(int64|integer|int|whole number)$/i.test(c.dataType || "")) && !/^RowNumber-/i.test(c.name) && !FLAG_SKIP.test(c.name.trim()) && flagWords(c).length);
  const flags = cands.filter(isBool).map(c => ({ table: c.table, name: c.name, boolean: true }));
  const ints = cands.filter(c => !isBool(c)).slice(0, 60);
  if (ints.length) {
    const q = c => `'${c.table.replace(/'/g, "''")}'[${c.name.replace(/]/g, "]]")}]`;
    const rows = ints.map((c, i) => `ROW("__flagcol", ${i}, "n", COUNTROWS(FILTER(ALL(${q(c)}), NOT ISBLANK(${q(c)}))), "mn", MIN(${q(c)}), "mx", MAX(${q(c)}))`);
    const res = await executeDax(`EVALUATE ${rows.length === 1 ? rows[0] : `UNION(${rows.join(", ")})`}`, { timeoutMs: 30000, maxRows: 200 });
    for (const r of res.rows) {
      const c = ints[Number(r["[__flagcol]"])];
      const n = Number(r["[n]"]), mn = Number(r["[mn]"]), mx = Number(r["[mx]"]);
      if (c && n >= 1 && n <= 2 && mn >= 0 && mx === 1) flags.push({ table: c.table, name: c.name, boolean: false });
    }
  }
  return flags.map(f => ({ ...f, words: flagWords(f) }));
}
const NEGATE = { active: "inactive", valid: "invalid", available: "unavailable", verified: "unverified", approved: "unapproved", enabled: "disabled", open: "closed" };
function deriveFlagMeasures(catalog = cat(), profile = prof()) {
  const out = [];
  for (const f of profile.flags || []) {
    if (!catalog.columns.some(c => c.table === f.table && c.name === f.name) || !f.words?.length) continue;
    const noun = singular(plainTable(f.table)).toLowerCase();
    if (!noun) continue;
    const word = f.words.join(" ");
    const neg = f.words.length === 1 && NEGATE[word] ? NEGATE[word] : `non-${word}`;
    const many = plural(noun, 2);
    const t = `'${f.table.replace(/'/g, "''")}'`;
    for (const [w, on] of [[word, true], [neg, false]]) {
      const label = `${w} ${many}`;
      out.push({ name: label.charAt(0).toUpperCase() + label.slice(1), rowsOf: f.table, noun, word: w, positive: on,
        flag: { column: `${f.table}[${f.name}]`, value: f.boolean ? String(on) : (on ? 1 : 0) },
        expression: `CALCULATE(COUNTROWS(${t}), ${t}[${String(f.name).replace(/]/g, "]]")}] = ${f.boolean ? (on ? "TRUE()" : "FALSE()") : (on ? 1 : 0)})`,
        summary: `number of ${many} in the ${noun} list marked ${w}` });
    }
  }
  return out;
}

module.exports = { deriveFlagMeasures, detectFlags };
