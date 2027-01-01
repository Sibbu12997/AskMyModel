"use strict";
// Numbers and rows for the visual: number format, percentage measures, readable column names.
const { numText } = require("./number-text");
const { resolveColumn } = require("../planner/generic-query-planner");
const { plural } = require("./explain");
const { CONFIG } = require("../config/config");
const { cat, language, plannerColumns, prof } = require("../powerbi/state");
const { executeDax } = require("../powerbi/dax-runner");

// ---------------------------------------------------------------- result formatting
function formatNumber(value, { percent = false, decimals = 2 } = {}) {
  if (value === null || value === undefined || value === "") return "(blank)";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  // (3 Dec 2026, live "Sales -0") a value that rounds to zero is "0", never "-0"
  const noMinusZero = s => s.replace(/^[-−](0(?:[.,]0+)?)(%?)$/, "$1$2");
  if (percent) return noMinusZero(`${numText(n * 100, 2, CONFIG.numberLocale)}%`);
  return noMinusZero(numText(n, Number.isInteger(n) ? 0 : decimals, CONFIG.numberLocale));
}
// A measure is shown as a % when its name or format says so, or when it is a ratio the model left
// unformatted: named like one (Coverage, Strike rate, Share, Achievement...) and ending in DIVIDE(...) or a / b
// without "* 100" (the second report "Coverage" = serviced / planned customers -> 86%, not 0.86).
const RATIO_NAME = /\b(coverage|rate|ratio|share|strike|percent|pct|achiev\w*|compliance|productivity|utili[sz]ation|hit|conversion|penetration|efficiency|pp)\b/i;
function isPercentMeasure(m) {
  if (/%/.test(m.name) || /%/.test(m.formatString || "")) return true;
  if (!RATIO_NAME.test(m.name)) return false;
  const def = cat().measures.find(x => x.name === m.name);
  if (!def || /[0#]/.test(def.formatString || "")) return false;          // an explicit number format wins
  const body = String(def.expression || "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(\/\/|--).*$/gm, "").trim();
  const last = (body.split(/\bRETURN\b/i).pop() || "").trim();
  // DIVIDE(a, b), or a plain "a / b" of two measures or sums (the report's Call Strike = [Planned Visit] / [PlannedCustomer])
  const plainDivision = /^(?:\[[^\]]+\]|[A-Z]+\s*\([^()]*\))\s*\/\s*(?:\[[^\]]+\]|[A-Z]+\s*\([^()]*\))$/i.test(last.replace(/\s+/g, " "));
  return (/^DIVIDE\s*\(/i.test(last) || plainDivision) && !/\*\s*100\b/.test(last);
}

function shapeRows(runner, built) {
  const labelFor = new Map();
  const dupNames = new Set(built.groupBy.map(c => c.name).filter((n, i, a) => a.indexOf(n) !== i));
  const cap = t => String(t).charAt(0).toUpperCase() + String(t).slice(1);
  for (const c of built.groupBy) labelFor.set(`${c.table}[${c.name}]`, dupNames.has(c.name) ? `${c.table} ${c.name}` : cap(language.columnNoun(c)));
  for (const m of built.measures) {
    const L = language.measureLabel(m.name);
    if (built.compare) {
      labelFor.set(`[${m.prevAlias}]`, `${L} (${built.compare.from})`);
      labelFor.set(`[${m.alias}]`, `${L} (${built.compare.to})`);
      labelFor.set(`[${m.deltaAlias}]`, `${L} change`);
    } else labelFor.set(`[${m.alias}]`, built.outputKind === "datepoint" && built.datePoint !== "range" ? `${L} that day` : L);
  }
  labelFor.set("[__date]", "Date"); labelFor.set("[__first]", "First date"); labelFor.set("[__last]", "Last date"); labelFor.set("[__days]", "Days with data");
  if (built.calc) {
    const c = built.calc, m1 = built.measures[1];
    const L0 = language.measureLabel(built.measures[0].name), L1 = m1 ? language.measureLabel(m1.name) : "";
    const names = {
      share: ["% of total", built.outputKind === "scalar" ? `${L0} (all)` : null],
      running: [c.reset === "year" ? "Year to date" : c.reset === "month" ? "Month to date" : "Running total"],
      moving: [`${c.window}-period moving average`],
      rank: ["Rank"],
      ratio: [`${L0} per ${L1}`],
      variance: [`Difference vs ${L1}`, `% vs ${L1}`],
      pareto: ["Running % of total"]
    }[c.type] || [];
    if (names[0]) labelFor.set("[__c1]", names[0]);
    if (names[1]) labelFor.set("[__c2]", names[1]);
  }
  const keep = runner.columns.filter(k => k !== "[__period]" && k !== "[__end]" && k !== "[__start]");
  const label = k => labelFor.get(k) || k.replace(/^.*\[([^\]]+)\]$/, "$1");
  const columns = keep.map(label);
  const rows = runner.rows.map(r => Object.fromEntries(keep.map(k => [label(k), r[k] ?? null])));
  return { columns, rows };
}

// When a result is too long to read, offer one-click ways to see it differently:
// a higher-level grouping (route -> sub area / area, item -> item group), a recent-year filter,
// the other end of the ranking, or the opposite direction of a comparison.
function parentColumns(table, max = 3, totalRows = 0) {
  const result = [];
  const seen = new Set([table]);
  let frontier = [table];
  const visible = plannerColumns();
  for (let depth = 0; depth < 3 && result.length < max; depth++) {
    const next = [];
    for (const t of frontier) {
      for (const r of cat().relationships.filter(r => r.active && r.fromTable === t && /one/i.test(String(r.toCardinality || "One")))) {
        if (seen.has(r.toTable)) continue;
        seen.add(r.toTable);
        next.push(r.toTable);
        const col = visible.find(c => c.table === r.toTable && /text|string/i.test(c.dataType));
        // Only offer a level that really shrinks the list (member counts come from the startup profile).
        const members = Number(prof().columns?.[`${col?.table}[${col?.name}]`]?.count) || 0;
        const shrinks = !members || !totalRows || (members >= 2 && members <= Math.max(25, totalRows / 3));
        if (col && shrinks && result.length < max) result.push(col);
      }
    }
    frontier = next;
  }
  return result;
}
// When a question returns nothing, say which named value does not exist (e.g. a route called "Top 10 Routes").
async function findMissingValues(built, signal) {
  const checks = [];
  for (const f of built.filters || []) {
    if (!f || f.period) continue;
    const op = String(f.op || "=").toLowerCase();
    if (!["=", "==", "in"].includes(op)) continue;
    let col; try { col = resolveColumn(f.column || f.field || "", cat()); } catch { continue; }
    if (!/text|string/i.test(col.dataType || "")) continue;
    const values = (Array.isArray(f.value) ? f.value : [f.value]).filter(v => v !== null && v !== undefined && v !== "").map(String);
    if (!values.length) continue;
    const ref = `'${col.table.replace(/'/g, "''")}'[${col.name.replace(/]/g, "]]")}]`;
    checks.push({ col, values, dax: `COUNTROWS(FILTER(ALL(${ref}), ${ref} IN {${values.map(v => `"${v.replace(/"/g, '""')}"`).join(", ")}}))` });
  }
  if (!checks.length) return [];
  const res = await executeDax(`EVALUATE ROW(${checks.map((c, i) => `"c${i}", ${c.dax}`).join(", ")})`, { signal, timeoutMs: 15000 });
  const row = res.rows[0] || {};
  return checks.filter((c, i) => !Number(row[`[c${i}]`])).map(c => `${plural(language.columnNoun(c.col), c.values.length)} called "${c.values.join('", "')}"`);
}

module.exports = { RATIO_NAME, findMissingValues, formatNumber, isPercentMeasure, parentColumns, shapeRows };
