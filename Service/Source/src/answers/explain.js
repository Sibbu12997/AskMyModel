"use strict";
// (2.2.51) a column of the date table that names a day of the week or a month of any year ("Day Name", "Is Weekend"):
// compared like any list, never read as a time line ("latest day, Tuesday ... on Monday")
const cyclicCol = g => /\b(day\s*name|week\s*day|weekday|day\s*of\s*(the\s*)?week|is\s*weekend|month\s*name|short\s*month)\b/i.test(String((g && (g.name || g.column)) || ""));
// Turns live query rows into a short business answer + a compact list, and an optional explanation
// ("details": the extra figures and how the answer was worked out) that the visual shows on request.
// Everything here is computed from the returned rows and the totals query - no AI sees the data,
// so every number is a real number from the model.
const { numText } = require("./number-text");
const { createChartDecider, memberText } = require("./chart-decider");
const { log } = require("../logging/logger");

// a figure that is an average or a rate already, by its name or by its own formula when the report gives it: never added up
const formulaHas = (m, re) => { try { const cm = require("../powerbi/state").cat().measures.find(x => x.name === (m.modelName || m.name)); return re.test(String(cm?.expression || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(\/\/|--).*$/gm, " ")); } catch { return false; } };
const averaged = m => /average|\bavg\b|ratio|\brate\b|\bper\b/i.test(m.modelName || m.name) || formulaHas(m, /\b(DIVIDE|AVERAGEX?|AVERAGEA|MEDIANX?)\s*\(/i);
function plural(word, n) {
  if (n === 1) return word;
  if (/man$/i.test(word)) return word.replace(/man$/i, "men");
  if (/[^aeiou]y$/i.test(word)) return word.replace(/y$/i, "ies");
  if (/(s|x|ch|sh)$/i.test(word)) return word + "es";
  return word + "s";
}

// "Route[Route Name]" -> "route", "Calendar[Month Year]" -> "month", "Item Group[Items Group]" -> "item group"
function memberNoun(column, dateTable) {
  if (dateTable && column.table === dateTable.table) {
    const n = column.name.toLowerCase();
    if (/month/.test(n)) return "month";
    if (/quarter/.test(n)) return "quarter";
    if (/week/.test(n) && !/weekend|weekday/.test(n)) return "week";
    if (/weekend|weekday/.test(n)) return "day type";
    if (/year/.test(n)) return "year";
    return "day";
  }
  const base = String(column.table).replace(/s$/i, "");
  return base.toLowerCase();
}

function pct(part, whole) {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole === 0) return null;
  return (part / whole) * 100;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function prettyDate(v) {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : String(v ?? "");
}

// measureLabel / columnNoun / friendlyText turn model names into business words; answers never show
// measure or column names from the model.
function createExplainer({ formatNumber, isPercentMeasure, dateTable, listRows = 10, trendRows = 24,
  measureLabel = n => n, columnNoun = c => memberNoun(c, dateTable), friendlyText = t => t, chartDecider = createChartDecider,
  memberLabel = () => null, exampleBreakdowns = () => "by one of the report's lists" }) {
  // A member as shown: its business name from the report's glossary ("SML" -> "Saudi Arabia (SML)"), else
  // the value itself (dates as "3 Jan 2026"). Only the wording changes: filters still use the real value.
  const showMember = (col, v) => memberLabel(col, v) ?? memberText(v);
  // A member with no name: "(no region)"; a period with none is "Without a date" (rows the calendar has no date for).
  const noName = col => (dateTable && col.table === dateTable.table ? "Without a date" : `(no ${columnNoun(col)})`);
  const num = v => (typeof v === "number" && Number.isFinite(v) ? v : (v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null)));
  const fmtVal = (m, v) => formatNumber(v, { percent: isPercentMeasure({ ...m, name: m.modelName || m.name }) });
  // Lower-case a label mid-sentence, but keep acronyms ("SKU count") as they are.
  const lc = m => String(m.name).split(" ").map(w => (/^\(?[A-Z0-9#%&]{2,}\)?[,.]?$/.test(w) ? w : w.toLowerCase())).join(" ");
  const fmtPct = p => (p === null ? "" : `${p >= 0 ? "+" : "−"}${numText(Math.abs(p), 1)}%`);
  const share = p => (p === null ? "" : p > 0 && p < 0.1 ? "<0.1%" : `${numText(p, 1)}%`);
  // ---- comparison wording for business readers
  const cap = t => String(t).charAt(0).toUpperCase() + String(t).slice(1);
  const isRate = m => isPercentMeasure({ ...m, name: m.modelName || m.name });
  const dateOnly = label => String(label).replace(/\s*\(.*\)$/, "");                 // "Aug 2026 (1–26 Aug 2026)" -> "Aug 2026"
  // 53,127,206 -> 53.1M, 44,065 -> 44.1K: a list of before/after pairs stays readable.
  const compact = (m, v) => {
    if (v === null || v === undefined) return "–";
    if (isRate(m)) return fmtVal(m, v);
    const a = Math.abs(v), sign = v < 0 ? "−" : "";
    const f = (x, u) => `${sign}${numText(x, x < 10 ? 2 : 1)}${u}`;
    if (a >= 1e9) return f(a / 1e9, "B");
    if (a >= 1e6) return f(a / 1e6, "M");
    if (a >= 1e4) return f(a / 1e3, "K");
    if (a >= 100) return `${sign}${numText(Math.round(a))}`;
    return fmtVal(m, v);
  };
  // The change in words: "down 5.5M (−10.3%)"; for rates "up 1.9 points" (a % of a % means nothing to readers).
  const changeText = (m, a, d, short = true) => {
    if (d === null || d === undefined) return "no change figure";
    if (d === 0) return "no change";
    const dir = d < 0 ? "down" : "up";
    if (isRate(m)) return `${dir} ${Math.abs(d * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} points`;
    const p = pct(d, a);
    const size = short ? compact(m, Math.abs(d)) : fmtVal(m, Math.abs(d));
    // (2.2.65, live 29 Dec 2026: "up 685 (+0%)") a small change is said as small, never as none
    return `${dir} ${size}${p !== null && a > 0 ? ` (${p !== 0 && Math.abs(p) < 0.05 ? "under 0.1%" : fmtPct(p)})` : ""}`;
  };
  // (2.2.65, live: "2.41M → 2.41M, up 685") the two sides of a change: in full when they would look the same
  const pair = (m, a, b) => { const x = compact(m, a), y = compact(m, b); return x === y && a !== b && a !== null && b !== null && a !== undefined && b !== undefined ? [fmtVal(m, a), fmtVal(m, b)] : [x, y]; };

  function describeContext(built) {
    const parts = [];
    for (const f of built.filters || []) {
      if (f.period) { parts.push(`selected period ${f.label}`); continue; }
      if (f.flag && f.label) { parts.push(f.label); continue; } // "active customers", not "active customer 1"
      if (f.relative && f.label) { parts.push(f.label); continue; } // "This month: Aug 2026 (1–26 Aug 2026)"
      const ref = String(f.column || f.field || "");
      const noun = friendlyText(ref);
      const isDate = /\[date\]$/i.test(ref);
      const show = v => (isDate ? prettyDate(v) : String(v));
      const vals = (Array.isArray(f.value) ? f.value : [f.value]).map(show);
      const op = String(f.op || "=").toLowerCase();
      if (op === "between") parts.push(isDate ? `${vals[0]} to ${vals[1]}` : `${noun} ${vals[0]} to ${vals[1]}`);
      else if (op === "contains") parts.push(`${noun} containing "${vals[0]}"`);
      else if (op === ">=") parts.push(isDate ? `from ${vals[0]}` : `${noun} ${vals[0]} or more`);
      else if (op === ">") parts.push(isDate ? `after ${vals[0]}` : `${noun} over ${vals[0]}`);
      else if (op === "<=") parts.push(isDate ? `up to ${vals[0]}` : `${noun} ${vals[0]} or less`);
      else if (op === "<") parts.push(isDate ? `before ${vals[0]}` : `${noun} under ${vals[0]}`);
      else if (op === "<>" || op === "!=" || op === "not in") parts.push(`${noun} other than ${vals.join(", ")}`);
      else parts.push(`${noun} ${vals.join(", ")}`);
    }
    if (built.within) {
      const w = built.within;
      parts.push(`within the ${w.direction === "ASC" ? "bottom" : "top"} ${w.top} ${plural(columnNoun(w.column), w.top)} by ${measureLabel(w.by.name).toLowerCase()}`);
    }
    return parts;
  }

  function basedOn(built) {
    const measures = built.measures.map(m => m.name).join(", ");
    const by = built.groupBy.length ? ` by ${built.groupBy.map(c => columnNoun(c)).join(" and ")}` : "";
    const cmp = built.compare ? `, ${built.compare.from} vs ${built.compare.to}` : "";
    const calcWords = { share: "share of total", rank: "rank", ratio: "ratio", variance: "actual vs target", pareto: "80/20 split" };
    const calc = built.calc ? ` · ${calcWords[built.calc.type] || calcLabel(built)}` : "";
    const ctx = describeContext(built);
    return `Worked out from: ${measures}${by}${cmp}${calc}${ctx.length ? ` · ${ctx.join(" · ")}` : ""} · live report data`;
  }

  // Totals over different numbers of days are not comparable. (Rates such as % are, so no note for them.)
  function coverageWarning(built, summary) {
    if (!built.compare || !summary || isRate(built.measures[0])) return null;
    const a = num(summary["[__daysp]"]), b = num(summary["[__days]"]);
    if (a === null || b === null || !a || !b) return null;
    if (Math.min(a, b) / Math.max(a, b) >= 0.9) return null;
    const c = built.compare, fewer = b < a;
    return `Note: ${dateOnly(c.to)} has ${b} days of data and ${dateOnly(c.from)} has ${a}, so part of this difference is only because ${dateOnly(fewer ? c.to : c.from)} is shorter. To compare the same number of days, use the Like-for-like button or ask e.g. "this month vs same month last year".`;
  }

  // ---------------- calculations on top of measures (share, running total, moving average, rank, ratio, target, 80/20)
  const pctOf = f => (f === null || f === undefined ? "–" : `${(f * 100).toLocaleString("en-US", { maximumFractionDigits: Math.abs(f) < 0.001 ? 2 : 1 })}%`);
  const ordinal = n => { if (n === null || n === undefined || !Number.isFinite(Number(n))) return "–"; n = Number(n); const s = ["th", "st", "nd", "rd"], v = n % 100; return `${n.toLocaleString("en-US")}${s[(v - 20) % 10] || s[v] || s[0]}`; };
  const ratioText = v => (v === null ? "–" : v.toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 }));
  // (3 Dec 2026, live "Return % -211,616,405,928,280,100%") a ratio figure of the answer whose denominator figure is in
  // the same rows (read from its DAX: DIVIDE(x, y) / x / y, two-rankings.js ratioParts) is "n/a" on a row where that
  // denominator is zero or below (or a tiny rounding rest next to the rows' own sizes): never an absurd percentage, and
  // never ranked. -> (row, measure) => true when n/a
  function ratioGuard(built, rows) {
    let measures = [];
    try { measures = require("../powerbi/state").plannerMeasures() || []; } catch { measures = []; }
    const { ratioParts } = require("../planner/two-rankings");
    const den = new Map();
    for (const m of built.measures) {
      const p = ratioParts(m.modelName || m.name, measures);
      const d = p && built.measures.find(x => x !== m && (x.modelName || x.name) === p.denominator);
      if (!d) continue;
      let big = 0;
      for (const r of rows) { const v = num(r[`[${d.alias}]`]); if (v !== null && Math.abs(v) > big) big = Math.abs(v); }
      den.set(m.alias, { d, eps: Math.max(1e-9, big * 1e-6) });
    }
    return (r, m) => { const x = den.get(m.alias); if (!x) return false; const v = num(r[`[${x.d.alias}]`]); return v === null || v <= x.eps; };
  }
  // (3 Dec 2026) one figure's value in a row of several, compact ("526", "52.3K", "51.5%", "n/a"): the figures are named
  // once in the list's heading, so the visual's name column keeps its width (with "Sales -525.71 | Good returns 270.75 |
  // Return % -51.5%" a long name wrapped one letter per line). A plain "-" (the visual colours a leading "−" as down);
  // never "-0".
  const cell = (m, v, na = false) => {
    if (na) return "n/a";
    if (v === null || v === undefined) return "–";
    if (isRate(m)) { const p = v * 100; return `${(Math.abs(p) < 0.05 ? 0 : p).toLocaleString("en-US", { maximumFractionDigits: Math.abs(p) >= 100 ? 0 : 1 })}%`; }
    const a = Math.abs(v), s = v < 0 && a >= 0.005 ? "-" : "";
    const f = (x, u) => `${s}${x.toLocaleString("en-US", { maximumFractionDigits: x < 100 ? 1 : 0 })}${u}`;
    if (a >= 1e9) return f(a / 1e9, "B");
    if (a >= 1e6) return f(a / 1e6, "M");
    if (a >= 1e4) return f(a / 1e3, "K");
    if (a >= 100) return `${s}${numText(Math.round(a))}`;
    if (a < 0.005) return "0";
    return `${s}${a.toLocaleString("en-US", { maximumFractionDigits: a >= 10 ? 1 : 2 })}`;
  };
  // a ratio asked as a share ("what share of orders were cancelled") reads as a percentage
  const ratioOf = (built, v) => (built?.calc?.percent ? pctOf(v) : ratioText(v));
  function calcLabel(built) {
    const c = built.calc, m0 = built.measures[0], m1 = built.measures[1];
    if (c.type === "running") return c.reset === "year" ? "year to date" : c.reset === "month" ? "month to date" : "running total";
    if (c.type === "moving") {
      const tg = built.groupBy.find(g => dateTable && g.table === dateTable.table);
      const unit = tg ? String(columnNoun(tg)).toLowerCase().split(" ")[0] : "period";
      return `${c.window}-${/^(month|week|day|year|quarter)$/.test(unit) ? unit : "period"} average`;
    }
    if (c.type === "ratio" && c.percent && m1) return `${m0.name} as % of ${lc(m1)}`;
    if (c.type === "ratio") {
      // "Sales per unit sold", "Sales per visit": the divisor's first word in the singular.
      const per = m1 ? lc(m1).replace(/^(number|count|no\.?) of /, "") : "unit";
      return `${m0.name} per ${per.replace(/^([a-z]{3,}[^s])s\b/, (w, a) => (/^sales$/.test(w) ? w : a))}`;
    }
    return c.type;
  }
  function explainCalc(built, rows, summary, truncated) {
    const out = [], det = [];
    let more = [];
    const c = built.calc, m0 = built.measures[0], m1 = built.measures[1];
    const key = alias => `[${alias}]`;
    const dimKeys = built.groupBy.map(g => `${g.table}[${g.name}]`);
    const label = r => dimKeys.map((k, i) => (r[k] === null || r[k] === undefined || r[k] === "" ? noName(built.groupBy[i]) : showMember(built.groupBy[i], r[k]))).join(" / ");
    const noun = built.groupBy.length ? built.groupBy.filter(g => !(dateTable && g.table === dateTable.table)).map(g => columnNoun(g)).join("/") || columnNoun(built.groupBy[0]) : "";
    const total = alias => num(summary?.[key(alias)]);
    const count = num(summary?.["[__n]"]) ?? rows.length;
    const v = (r, alias) => num(r[key(alias)]);
    const finish = () => ({ text: out.join("\n").replace(/\n{3,}/g, "\n\n").trim(), details: [...det, basedOn(built)], more });
    const list = (lineFn, limit = listRows) => {
      const shown = rows.slice(0, built.topN ? Math.min(built.topN, 25) : limit);
      shown.forEach((r, i) => out.push(lineFn(r, i)));
      if (!built.topN && rows.length > shown.length) {
        more = rows.slice(shown.length).map((r, j) => lineFn(r, shown.length + j));
        out.push(`…and ${(count - shown.length).toLocaleString("en-US")} more.`);
      }
    };

    // ---- one value
    if (built.outputKind === "scalar") {
      const r = rows[0];
      if (c.type === "share") {
        const val = v(r, m0.alias), all = v(r, "__c2"), s = v(r, "__c1");
        const of = (built.shareOf || []).map(g => plural(columnNoun(g), 2));
        if (!of.length) out.push(`${m0.name}: ${fmtVal(m0, val)} (this is the whole total).`);
        else {
          // "Brandc's share of total shelf length" (the one member filtered on the list the share is taken across)
          const onShare = (built.filters || []).filter(f => f && !Array.isArray(f.value) && (built.shareOf || []).some(g => String(f.column || "").replace(/'/g, "").toLowerCase() === `${g.table}[${g.name}]`.toLowerCase()));
          const whose = onShare.length === 1 ? `${onShare[0].value}'s share` : "Share";
          const what = /^total\b/i.test(lc(m0)) ? lc(m0) : `total ${lc(m0)}`;
          out.push(`${whose} of ${what}: ${pctOf(s)} — ${fmtVal(m0, val)} out of ${fmtVal(m0, all)} for all ${of.join(" and ")} in the same period.`);
        }
      } else if (c.type === "ratio") {
        out.push(`${cap(calcLabel(built))}: ${ratioOf(built, v(r, "__c1"))} (${m0.name} ${fmtVal(m0, v(r, m0.alias))} ÷ ${m1.name} ${fmtVal(m1, v(r, m1.alias))}).`);
      } else if (c.type === "variance") {
        const a = v(r, m0.alias), b = v(r, m1.alias), d = v(r, "__c1"), p = v(r, "__c2");
        if (b === null || b === 0) out.push(`${m0.name}: ${fmtVal(m0, a)}. There is no ${lc(m1)} for this selection.`);
        else {
          out.push(`${m0.name} ${fmtVal(m0, a)} against ${lc(m1)} ${fmtVal(m1, b)}: ${d >= 0 ? "above" : "below"} by ${fmtVal(m0, Math.abs(d))} (${p >= 0 ? "+" : "−"}${pctOf(Math.abs(p))}).`);
          out.push(`That is ${pctOf(a / b)} of ${lc(m1)}.`);
        }
      }
      return finish();
    }

    // ---- by a breakdown
    if (c.type === "share") {
      const t = total(m0.alias);
      out.push(`Share of ${lc(m0)}${t !== null ? ` (total ${fmtVal(m0, t)})` : ""} by ${noun}:`);
      const desc = built.sort?.direction !== "ASC";
      if (desc && rows.length >= 5 && count >= 6) {
        const top5 = rows.slice(0, 5).reduce((s, r) => s + (v(r, "__c1") || 0), 0);
        det.push(`The top 5 ${plural(noun, 5)} make up ${pctOf(top5)} of the total.`);
      }
      list((r, i) => `${i + 1}. ${label(r)} — ${pctOf(v(r, "__c1"))} (${fmtVal(m0, v(r, m0.alias))})`);
      return finish();
    }
    if (c.type === "running" || c.type === "moving") {
      const name = calcLabel(built);
      const last = [...rows].reverse().find(r => v(r, "__c1") !== null);
      if (c.type === "running" && last) out.push(`${cap(name)} at ${label(last)}: ${fmtVal(m0, v(last, "__c1"))}.${c.reset === "year" ? " It restarts with the first period of each year." : c.reset === "month" ? " It restarts each month." : ""}`);
      if (c.type === "moving") {
        const withAvg = rows.filter(r => v(r, "__c1") !== null);
        if (withAvg.length >= 2) {
          const a = withAvg[withAvg.length - 2], b = withAvg[withAvg.length - 1];
          out.push(`Latest ${name} (${label(b)}): ${fmtVal(m0, v(b, "__c1"))}, ${changeText(m0, v(a, "__c1"), v(b, "__c1") - v(a, "__c1"))} on the one before (${label(a)}).`);
        } else if (withAvg.length === 1) out.push(`${cap(name)} at ${label(withAvg[0])}: ${fmtVal(m0, v(withAvg[0], "__c1"))}.`);
        det.push(`Each ${name} uses the last ${c.window} periods, so the first ${c.window - 1} periods have none.`);
      }
      out.push("", `${m0.name} and ${name}:`);
      const line = r => `• ${label(r)}: ${fmtVal(m0, v(r, m0.alias))} — ${name} ${v(r, "__c1") === null ? "–" : fmtVal(m0, v(r, "__c1"))}`;
      rows.slice(0, trendRows).forEach(r => out.push(line(r)));
      if (rows.length > trendRows) { out.push(`…and ${rows.length - trendRows} more.`); more = rows.slice(trendRows).map(line); }
      return finish();
    }
    // "top 5 routes for each area": each group with its own first N, said as per-group (never "the top 5")
    if (c.type === "rank" && built.perGroup) {
      const pg = built.perGroup, gi = built.groupBy.length - 1;
      const groupOf = r => dimKeys.slice(0, gi).map((k, i) => (r[k] === null || r[k] === undefined || r[k] === "" ? noName(built.groupBy[i]) : showMember(built.groupBy[i], r[k]))).join(" / ");
      const memberOf = r => (r[dimKeys[gi]] === null || r[dimKeys[gi]] === undefined || r[dimKeys[gi]] === "" ? noName(built.groupBy[gi]) : showMember(built.groupBy[gi], r[dimKeys[gi]]));
      const gNoun = built.groupBy.slice(0, gi).map(g => columnNoun(g)).join("/"), rNoun = columnNoun(built.groupBy[gi]);
      const groups = [], byG = new Map();
      for (const r of rows) { const g = groupOf(r); if (!byG.has(g)) { byG.set(g, []); groups.push(g); } byG.get(g).push(r); }
      const end = pg.direction === "ASC" ? "Bottom" : "Top";
      out.push(`${end} ${pg.top} ${plural(rNoun, pg.top)} within each ${gNoun}, ranked by ${lc(m0)} (${pg.direction === "ASC" ? "lowest" : "highest"} first): ${groups.length.toLocaleString("en-US")} ${plural(gNoun, groups.length)}.`);
      const shownG = groups.slice(0, 8);
      // (figures asked for alongside the ranking one: shown on each line, never used to rank)
      const shownAlso = built.measures.slice(1);
      // (the same dates a year earlier, "top 5 routes per month this year vs same period last year": its value and the change)
      const change = (now, was) => (now === null || was === null ? "" : was === 0 ? "" : ` (${now >= was ? "+" : "−"}${Math.abs(((now - was) / Math.abs(was)) * 100).toFixed(1)}%)`);
      const also = r => shownAlso.map(m => (m.previousOf
        ? ` · ${String(m.periodLabel).replace(/\s*\(.*\)$/, "")}: ${v(r, m.alias) === null ? "–" : fmtVal(m, v(r, m.alias))}${change(v(r, m0.alias), v(r, m.alias))}`
        : ` · ${lc(m)} ${v(r, m.alias) === null ? "–" : fmtVal(m, v(r, m.alias))}`)).join("");
      const lines = g => [``, `${g}:`, ...byG.get(g).map(r => `${ordinal(v(r, "__c1"))}. ${memberOf(r)} — ${fmtVal(m0, v(r, m0.alias))}${also(r)}`)];
      for (const g of shownG) out.push(...lines(g));
      if (groups.length > shownG.length) { more = groups.slice(shownG.length).flatMap(lines).filter(Boolean); out.push("", `…and ${(groups.length - shownG.length).toLocaleString("en-US")} more ${plural(gNoun, groups.length - shownG.length)}.`); }
      // ties at the Nth place are all kept: said, with where it happened (never "exactly N" when it isn't)
      const over = groups.filter(g => byG.get(g).length > pg.top);
      if (over.length) det.push(`Equal ${lc(m0)} at the ${ordinal(pg.top)} place are all listed, so ${over.length === 1 ? `${over[0]} shows` : `${over.length} ${plural(gNoun, over.length)} show`} more than ${pg.top} ${plural(rNoun, 2)}.`);
      const under = groups.filter(g => byG.get(g).length < pg.top);
      if (under.length) det.push(`${under.length === 1 ? `${under[0]} has` : `${under.length} ${plural(gNoun, under.length)} have`} fewer than ${pg.top} ${plural(rNoun, 2)} with ${lc(m0)}, so ${under.length === 1 ? "it shows" : "they show"} all ${under.length === 1 ? "it has" : "they have"}.`);
      det.push(`Each ${gNoun}'s ${plural(rNoun, 2)} are ranked among themselves, not against the other ${plural(gNoun, 2)}.`);
      const prev = shownAlso.find(m => m.previousOf), plain = shownAlso.filter(m => !m.previousOf);
      if (prev) det.push(`Ranked by ${lc(m0)} in ${prev.currentLabel}; each ${rNoun}'s ${lc(m0)} for the same dates one period earlier (${prev.periodLabel}) is shown beside it, with the change. ${cap(plural(rNoun, 2))} with no ${lc(m0)} in ${prev.currentLabel} are not ranked.`);
      if (plain.length) det.push(`Ranked by ${lc(m0)} only; ${plain.map(m => lc(m)).join(" and ")} ${plain.length > 1 ? "are" : "is"} shown alongside.${prev ? "" : ` ${cap(plural(rNoun, 2))} with no ${lc(m0)} are not ranked.`}`);
      return finish();
    }
    if (c.type === "rank") {
      const by = lc(m0), word = c.direction === "ASC" ? "lowest" : "highest";
      if (built.postFilters && built.postFilters.length) {
        for (const r of rows) out.push(`${label(r)} ranks ${ordinal(v(r, "__c1"))} of ${count.toLocaleString("en-US")} ${plural(noun, count)} by ${by} (${word} first), with ${fmtVal(m0, v(r, m0.alias))}.`);
        if (!rows.length) out.push(`No ${by} found for that ${noun}.`);
        return finish();
      }
      out.push(`${count.toLocaleString("en-US")} ${plural(noun, count)} ranked by ${by}, ${word} first:`, "");
      list(r => `${ordinal(v(r, "__c1"))}. ${label(r)} — ${fmtVal(m0, v(r, m0.alias))}`);
      return finish();
    }
    if (c.type === "ratio") {
      const name = calcLabel(built);
      const ta = total(m0.alias), tb = total(m1.alias);
      if (ta !== null && tb) out.push(`Overall, ${name.charAt(0).toLowerCase() + name.slice(1)}: ${ratioOf(built, ta / tb)} (${m0.name} ${fmtVal(m0, ta)} ÷ ${m1.name} ${fmtVal(m1, tb)}).`);
      const vals = rows.filter(r => v(r, "__c1") !== null);
      if (vals.length > 1 && !built.topN && !truncated) det.push(`Highest: ${label(vals[0])} (${ratioOf(built, v(vals[0], "__c1"))}). Lowest: ${label(vals[vals.length - 1])} (${ratioOf(built, v(vals[vals.length - 1], "__c1"))}).`);
      out.push("", `${cap(name)} by ${noun}:`);
      list((r, i) => `${i + 1}. ${label(r)} — ${ratioOf(built, v(r, "__c1"))} (${fmtVal(m0, v(r, m0.alias))} ÷ ${fmtVal(m1, v(r, m1.alias))})`);
      return finish();
    }
    if (c.type === "variance") {
      const ta = total(m0.alias), tb = total(m1.alias);
      if (ta !== null && tb) out.push(`Overall: ${m0.name} ${fmtVal(m0, ta)} against ${lc(m1)} ${fmtVal(m1, tb)}, ${ta >= tb ? "above" : "below"} by ${fmtVal(m0, Math.abs(ta - tb))} (${pctOf(ta / tb)} of ${lc(m1)}).`);
      const withTarget = rows.filter(r => v(r, m1.alias));
      if (withTarget.length && !truncated && !built.topN) {
        const below = withTarget.filter(r => (v(r, "__c1") || 0) < 0).length;
        out.push(`${(withTarget.length - below).toLocaleString("en-US")} of ${withTarget.length.toLocaleString("en-US")} ${plural(noun, withTarget.length)} met ${lc(m1)}; ${below.toLocaleString("en-US")} are below it.`);
      }
      const missing = rows.length - withTarget.length;
      out.push("", built.sort?.direction === "DESC" ? `Furthest above ${lc(m1)}:` : `Furthest below ${lc(m1)}:`);
      list((r, i) => {
        const a = v(r, m0.alias), b = v(r, m1.alias), d = v(r, "__c1"), p = v(r, "__c2");
        if (!b) return `${i + 1}. ${label(r)} — ${fmtVal(m0, a)}, no ${lc(m1)}`;
        return `${i + 1}. ${label(r)} — ${fmtVal(m0, a)} vs ${fmtVal(m1, b)}: ${d >= 0 ? "above" : "below"} by ${fmtVal(m0, Math.abs(d))} (${p >= 0 ? "+" : "−"}${pctOf(Math.abs(p))})`;
      });
      if (missing) det.push(`${missing} ${plural(noun, missing)} ${missing === 1 ? "has" : "have"} no ${lc(m1)}.`);
      return finish();
    }
    if (c.type === "pareto") {
      const all = num(summary?.["[__all]"]), t = num(summary?.["[__tot]"]);
      out.push(`${count.toLocaleString("en-US")}${all ? ` of ${all.toLocaleString("en-US")}` : ""} ${plural(noun, all || count)}${all ? ` (${pctOf(count / all)})` : ""} make up ${pctOf(c.threshold)} of ${lc(m0)}${t !== null ? ` (total ${fmtVal(m0, t)})` : ""}.`);
      if (all) det.push(`The other ${(all - count).toLocaleString("en-US")} ${plural(noun, all - count)} share the remaining ${pctOf(1 - c.threshold)}.`);
      out.push("", `Biggest first (running share in brackets):`);
      list((r, i) => `${i + 1}. ${label(r)} — ${fmtVal(m0, v(r, m0.alias))} (${pctOf(v(r, "__c1"))})`);
      det.push("Only positive values are counted; members with returns larger than sales are left out.");
      return finish();
    }
    return null;
  }

  // ---------------- a picture of the answer: chosen by code from the answer's shape (chart-decider.js).
  // A chart that cannot be made is never an error for the viewer (the text answer stands), but it is
  // never silent either: the reason (or the exception) goes to the log and comes back as chartReason.
  const decider = chartDecider({ num, fmtVal, compact, isRate, changeText, pctOf, ratioText, ordinal, calcLabel, dateOnly, lc, cap,
    columnNoun, dateTable, measureLabel, plural, memberLabel });
  function explain(input) {
    const args = { ...input, rows: Array.isArray(input.rows) ? input.rows : [] };
    const res = explainText(args);
    const rid = args.rid || "-";
    try {
      // (3 Dec 2026) two rankings: the answer is the members meeting both, in combined-rank order; a chart of every
      // member by one figure would show another answer
      const d = (args.built?.twoRankings || args.built?.compare?.changes) && !args.requested ? { chart: null, reason: args.built.twoRankings ? "two_rankings_list" : "two_changes_list" } : decider.decide(args);
      res.chart = markRunning(d.chart, args.built, args.rows);
      res.chartReason = d.reason;
      res.chartRequest = d.request || null;
      if (d.reason) log(rid, "chart_none", { reason: d.reason });
      if (d.request) log(rid, d.request.honoured ? "chart_request_drawn" : "chart_request_not_possible", { type: d.request.type, ...(d.request.why ? { why: d.request.why } : {}) });
    } catch (e) {
      res.chart = null;
      res.chartReason = `chart_error: ${e.message}`;
      res.chartRequest = args.requested ? { type: args.requested, honoured: false, why: "the chart could not be drawn" } : null;
      log(rid, "chart_failed", { error: e.message, at: String(e.stack || "").split("\n")[1]?.trim() || "" });
    }
    return res;
  }

  // the period still running, drawn as such (the chart contract's "partial"), so six days don't look like a collapse
  function markRunning(chart, built, rows) {
    const run = built?.running, g = run && (built.groupBy || []).find(c => dateTable && c.table === dateTable.table);
    if (!chart || !g) return chart;
    const labels = new Set(rows.filter(r => String(r["[__period]"] || "").slice(0, 10) >= run.from).map(r => r[`${g.table}[${g.name}]`]).flatMap(v => [v, memberLabel(g, v)]).filter(v => v !== null && v !== undefined).map(String));
    const mark = p => { if (p && labels.has(String(p.label)) && p.value !== null && p.value !== undefined && !p.partial) { p.partial = true; p.display = `${p.display} (up to ${run.end})`; } };
    // (a line per year: the month still running, in its own year's line)
    const g2 = run.monthFrom && (built.groupBy || []).find(c => c !== g && c.table === g.table);
    if (g2 && (chart.type === "line" || chart.type === "area") && (chart.series || []).length > 1) {
      const val = (c, r) => String(r[`${c.table}[${c.name}]`]), open = rows.filter(r => String(r["[__period]"] || "").slice(0, 10) >= run.monthFrom);
      for (const s of chart.series) for (const p of s.points || []) if (p.value !== null && open.some(r => [val(g, r), val(g2, r)].includes(String(s.name)) && [val(g, r), val(g2, r)].includes(String(p.label)))) { p.partial = true; p.display = `${p.display} (up to ${run.end})`; }
      return chart;
    }
    if (chart.type === "line" || chart.type === "area") for (const s of chart.series || []) (s.points || []).forEach(mark);
    else if (chart.type === "bar") (chart.items || []).forEach(mark);
    return chart;
  }

  function explainText({ built: rawBuilt, rows, summary, truncated }) {
    // Business labels for the measures; the model name is kept only for number formatting.
    const built = { ...rawBuilt, measures: rawBuilt.measures.map(m => ({ ...m, modelName: m.modelName || m.name, name: measureLabel(m.modelName || m.name) })) };
    const out = [];      // the short answer
    const det = [];      // the explanation, shown on request
    let more = [];       // formatted lines for rows beyond the ones listed (the visual shows them on demand)
    let saidRunning = false;   // the headline says that the latest period is still running
    let avgLead = null;  // "average daily sales": the average per member, said first
    // (1.26) which members the answer is limited to, said at the top: "sales of Riyadh" reads "For area Riyadh.",
    // never a bare total that looks like the whole report's
    const limits = describeContext({ ...built, within: null, filters: (built.filters || []).filter(f => !f.period && !f.relative && !/\[date\]$/i.test(String(f.column || f.field || ""))) });
    // (2.2.68, audit: 7,000 customers were "5,000 customers" when the count could not be read) the list was cut and nobody counted it
    const uncounted = truncated && num(summary?.["[__n]"]) === null && rows.length > 0, cutAt = rows.length.toLocaleString("en-US");
    const unsure = t => (uncounted ? String(t).replace(new RegExp(`(^|\\n)${cutAt}(?= )`, "g"), `$1More than ${cutAt}`).replace(new RegExp(`(?<![\\d,.])(?<!ore than )${cutAt}(?![\\d,.]\\d)(?= [a-z])`, "g"), `more than ${cutAt}`).replace(/…and [\d,]+ more/g, "…and many more") : t);
    if (uncounted) det.push(`The report sent only the first ${cutAt} and they could not be counted: totals here may be too low. Ask for a shorter list or period for exact numbers.`);
    const done = () => ({ text: unsure([...(avgLead ? [avgLead] : []), ...out].join("\n").replace(/\n{3,}/g, "\n\n").trim()), details: [...det, basedOn(built)], more, saidRunning,
      filtersLine: limits.length ? `For ${limits.join(", ")}.` : "" });
    const m0 = built.measures[0];
    const key = alias => `[${alias}]`;
    const dimKeys = built.groupBy.map(c => `${c.table}[${c.name}]`);
    // A member with no name (rows not assigned to any region...) reads "(no region)", not "(blank)".
    const label = r => dimKeys.map((k, i) => (r[k] === null || r[k] === undefined || r[k] === "" ? noName(built.groupBy[i]) : showMember(built.groupBy[i], r[k]))).join(" / ");
    const noun = built.groupBy.length ? built.groupBy.map(c => columnNoun(c)).join("/") : "";
    const total = alias => num(summary?.[key(alias)]);
    const count = num(summary?.["[__n]"]) ?? rows.length;

    // (2.2.65, owner 29 Dec 2026) two figures that moved each its own way ("items where sales value grew but volume fell"): how many members,
    // the whole for both figures, then each member with both changes. No member is an answer, too.
    if (built.compare && built.compare.changes) {
      const c = built.compare, SAID = require("../planner/two-changes").SAID;
      const asks = c.changes.map(x => ({ op: x.op, m: built.measures.find(m => m.alias === x.m.alias) })).filter(x => x.m);
      const span = `from ${dateOnly(c.from)} to ${dateOnly(c.to)}`, every = num(summary?.["[__every]"]);
      const n = rows.length ? count : 0, conds = asks.map(x => `${lc(x.m)} ${SAID[x.op]}`);
      const said = conds.length === 2 ? `${conds[0]} ${asks[0].op[0] === asks[1].op[0] ? "and" : "but"} ${conds[1]}` : conds.join(", ");
      const move = (r, m) => {
        const a = num(r[key(m.prevAlias)]), b = num(r[key(m.alias)]);
        if (a === null && b === null) return "–";
        if (a === null) return `new, ${compact(m, b)}`;
        // (the change alone: two "before → after" don't fit beside a name in a narrow visual; the whole has them, above)
        const d = (b ?? 0) - a, p = isRate(m) ? null : pct(d, a);
        if (d === 0) return "no change";
        const size = isRate(m) ? `${Math.abs(d * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} points` : compact(m, Math.abs(d));
        return `${d < 0 ? "▼" : "▲"} ${size}${p !== null && a > 0 ? `, ${p !== 0 && Math.abs(p) < 0.05 ? "under 0.1%" : share(Math.abs(p))}` : ""}`;   // (arrows, not + and −: the visual colours a whole row by those)
      };
      const N = every && every >= n ? every : null;
      if (!n) out.push(`There is no ${noun} in which ${said}, ${span}${N ? ` (${N.toLocaleString("en-US")} ${plural(noun, N)} looked at)` : ""}.`);
      else {
        out.push(`${cap(said)} in ${n.toLocaleString("en-US")}${N ? ` of ${N.toLocaleString("en-US")}` : ""} ${plural(noun, N || n)}, ${span}.`);
        const f = rows[0];
        if (n > 1) out.push(`Biggest ${asks[0].op.startsWith(">") ? "rise" : "fall"} in ${lc(asks[0].m)}: ${label(f)}.`);
      }
      const whole = asks.map(x => { const a = total(x.m.prevAlias), b = total(x.m.alias); return a === null || b === null ? null : `${lc(x.m)} ${b > a ? "rose" : b < a ? "fell" : "stayed"}: ${pair(x.m, a, b).join(" → ")}, ${changeText(x.m, a, b - a)}`; }).filter(Boolean);
      if (whole.length) out.push(`Overall, ${whole.join("; ")}.`);
      const daysNote = coverageWarning(built, summary);
      if (daysNote) out.push("", daysNote);
      if (n) {
        const limit = built.topN ? Math.min(built.topN, 25) : listRows, shown = rows.slice(0, limit);
        const line = (r, i) => `${i + 1}. ${label(r)} — ${asks.map(x => move(r, x.m)).join(" · ")}`;
        out.push("", `Change by ${noun} · ${asks.map(x => x.m.name).join(" | ")}:`);
        shown.forEach((r, i) => out.push(line(r, i)));
        if (!built.topN) more = rows.slice(shown.length).map((r, j) => line(r, shown.length + j));
        if (!built.topN && n > shown.length) out.push(`…and ${(n - shown.length).toLocaleString("en-US")} more ${plural(noun, n - shown.length)}.`);
      }
      det.push(`A ${noun} with a figure in only one of the two periods counts as zero in the other.`);
      return done();
    }
    if (!rows.length) {
      const ctx = describeContext(built);
      // (a valid question with no matching rows: said as such, apart from errors and missing figures)
      out.push(`No data was found for this question${ctx.length ? ` (${ctx.join("; ")})` : ""}: the question could be answered, but nothing in the report's data matches it.${ctx.length ? " Try a longer period or fewer filters." : ""}`);
      return done();
    }
    // (3 Dec 2026, owner's rule) two rankings asked together ("which salesman had the highest sales but the lowest
    // wastage", "customers with low sales but high returns", "routes that sell a lot but waste a lot"): the members that
    // meet BOTH at the same time, never one member per figure. "high / a lot / most / top" = above the median of the
    // members with data, "low / little / least" = below it; members whose figure is no real amount at zero or below
    // (net sales after returns: askmymodel-domain.json verbs "belowZero", or the denominator of the report's ratio shown)
    // are never ranked and are counted in a line of their own. The members kept are sorted by combined rank (place on
    // the first figure + place on the second, each in its asked direction; ties by the first). One list, its figures
    // named once in the heading and each row's values compact, so a long name keeps its width in the visual.
    if (rawBuilt.twoRankings && built.groupBy.length === 1 && !built.compare && !built.calc) {
      const tr = rawBuilt.twoRankings;
      const ms = tr.asks.map(a => built.measures.find(m => m.modelName === a.measure));
      if (ms.length >= 2 && ms.every(Boolean)) {
        const val = (r, m) => num(r[key(m.alias)]);
        const na = ratioGuard(built, rows);
        const rm = tr.ratio ? built.measures.find(m => m.modelName === tr.ratio) : null;
        const shownMs = [...ms, ...built.measures.filter(m => !ms.includes(m))];
        const byName = (a, b) => String(label(a)).localeCompare(String(label(b)));
        const dirCmp = (a, x, y) => (a.direction === "ASC" ? x - y : y - x);
        const positive = tr.asks.map(a => Boolean(a.belowZero) || Boolean(rm && tr.ratioOver === a.measure));
        const withData = rows.filter(r => ms.every(m => val(r, m) !== null));
        const below = withData.filter(r => tr.asks.some((a, i) => positive[i] && val(r, ms[i]) <= 0));
        const pool = withData.filter(r => !below.includes(r));
        // (loops, not spreads: safe for any number of rows)
        const stats = ms.map(m => {
          const xs = pool.map(r => val(r, m)).sort((a, b) => a - b);
          if (!xs.length) return null;
          const n = xs.length;
          return { med: n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2, min: xs[0], max: xs[n - 1] };
        });
        // (all tied at the median's end, e.g. many with 0 wastage: those at that end meet "lowest")
        const atEdge = tr.asks.map((a, i) => Boolean(stats[i]) && (a.direction === "ASC" ? stats[i].med === stats[i].min : stats[i].med === stats[i].max));
        const meets = (r, i) => { const v = val(r, ms[i]), s = stats[i]; return tr.asks[i].direction === "ASC" ? v < s.med || (atEdge[i] && v === s.min) : v > s.med || (atEdge[i] && v === s.max); };
        const order = list => {
          const rk = new Map(list.map(r => [r, 0]));
          tr.asks.forEach((a, i) => {
            const s = [...list].sort((x, y) => dirCmp(a, val(x, ms[i]), val(y, ms[i])));
            let place = 0;
            s.forEach((r, j) => { if (j === 0 || val(r, ms[i]) !== val(s[j - 1], ms[i])) place = j + 1; rk.set(r, rk.get(r) + place); });
          });
          return [...list].sort((x, y) => rk.get(x) - rk.get(y) || dirCmp(tr.asks[0], val(x, ms[0]), val(y, ms[0])) || byName(x, y));
        };
        const crit = i => `${tr.asks[i].text} = ${lc(ms[i])} ${tr.asks[i].direction === "ASC" ? (atEdge[i] ? "at the lowest, at or below" : "below") : (atEdge[i] ? "at the highest, at or above" : "above")} the median of ${fmtVal(ms[i], stats[i].med)}`;
        const figuresOf = r => shownMs.map(m => `${lc(m)} ${na(r, m) ? "n/a" : val(r, m) === null ? "–" : fmtVal(m, val(r, m))}`).join(", ");
        const nSaid = Number(tr.nSaid) > 0 ? Number(tr.nSaid) : null;
        let list = [], heading = "";
        if (!pool.length || !stats.every(Boolean)) {
          out.push(`No ${noun} has both ${lc(ms[0])} and ${lc(ms[1])}${below.length ? " above zero" : ""}, so none can be ranked on both.`);
        } else {
          const kept = pool.filter(r => tr.asks.every((a, i) => meets(r, i)));
          const both = `(${tr.asks.map((a, i) => crit(i)).join("; ")})`;
          if (kept.length) {
            list = order(kept);
            out.push(`${kept.length.toLocaleString("en-US")} ${plural(noun, kept.length)} ${kept.length === 1 ? "meets" : "meet"} both ${both}. Strongest on both: ${label(list[0])} (${figuresOf(list[0])}).`);
            heading = `${cap(plural(noun, 2))} meeting both, strongest first`;
          } else {
            list = order(pool).slice(0, 5);
            out.push(`No ${noun} meets both ${both}. The ${list.length} closest by combined rank are listed.`);
            heading = `Closest ${list.length}`;
          }
          if (nSaid) list = list.slice(0, nSaid);
        }
        if (below.length) {
          const i = tr.asks.findIndex((a, k) => positive[k] && a.belowZero);
          const k = i >= 0 ? i : positive.findIndex(Boolean);
          out.push(`${below.length.toLocaleString("en-US")} ${plural(noun, below.length)} ${i >= 0 ? tr.asks[i].belowZero : `${below.length === 1 ? "has" : "have"} ${lc(ms[k])} of zero or below`}; not ranked.`);
        }
        if (list.length) {
          const names = shownMs.map(m => m.name).join(" | ");
          const head = `${heading} · ${names}:`;
          const lineR = (r, i) => `${i + 1}. ${label(r)} — ${shownMs.map(m => cell(m, val(r, m), na(r, m))).join(" · ")}`;
          const shown = list.slice(0, listRows);
          out.push("", head.length < 90 ? head : `${cap(plural(noun, 2))} · ${names}:`);
          shown.forEach((r, i) => out.push(lineR(r, i)));
          if (list.length > shown.length) { more = list.slice(shown.length).map((r, j) => lineR(r, shown.length + j)); out.push(`…and ${(list.length - shown.length).toLocaleString("en-US")} more ${plural(noun, list.length - shown.length)}.`); }
          det.push(`Combined rank: place on ${lc(ms[0])} plus place on ${lc(ms[1])}${ms.length > 2 ? " and the others" : ""}, each the way it was asked, smallest first; ties by ${lc(ms[0])}.`);
        }
        if (count > 1) det.push(`Out of ${count.toLocaleString("en-US")} ${plural(noun, count)}; ${pool.length.toLocaleString("en-US")} with both figures${below.length ? " above zero" : ""}.`);
        if (rm) det.push(`${rm.name} is shown as n/a where ${lc(ms[0])} is zero or below (it is ${lc(ms[1])} divided by ${lc(ms[0])}).`);
        ms.forEach(m => { const missing = rows.filter(r => val(r, m) === null).length; if (missing) det.push(`${missing.toLocaleString("en-US")} ${plural(noun, missing)} with no ${lc(m)} are not counted.`); });
        if (truncated) det.push(`Not every ${noun} came back (the list was cut), so the medians are of those that did.`);
        return done();
      }
    }
    if (built.calc) {
      const res = explainCalc(built, rows, summary, truncated);
      if (res) return res;
    }
    // "average daily sales", "average sales per customer": total ÷ the members that have a figure, with both
    // numbers said, so the reader sees what was averaged (members with nothing recorded are not counted)
    if (built.askAverage && built.groupBy.length === 1 && !built.compare && !averaged(m0) && !isPercentMeasure({ ...m0, name: m0.modelName })) {
      const g = built.groupBy[0], k = dimKeys[0], nn = columnNoun(g);
      // (2.2.68, audit) the month that is still running is no whole month: 100, 100, 100 and 20 for half of December is 100 a month, not 80
      const full = built.running && !truncated ? rows.filter(r => String(r["[__period]"] || "").slice(0, 10) < built.running.from) : rows;
      const vals = (full.length ? full : rows).filter(r => ![null, undefined, ""].includes(r[k])).map(r => num(r[key(m0.alias)])).filter(v => v !== null);
      const sum = truncated ? total(m0.alias) : vals.reduce((a, b) => a + b, 0);
      const n = truncated ? count : vals.length;
      if (n && sum !== null) avgLead = `Average ${lc(m0)} per ${nn}: ${fmtVal(m0, sum / n)} (${fmtVal(m0, sum)} over ${n.toLocaleString("en-US")} ${plural(nn, n)} with ${lc(m0)}).`;
    }

    // ---------------- first / last date with data
    if (built.outputKind === "datepoint") {
      const kind = built.datePoint;
      const word = kind === "first" ? "first" : "latest";
      if (!built.groupBy.length) {
        const r = rows[0];
        if (kind === "range") {
          const a = r["[__first]"], b = r["[__last]"], d = num(r["[__days]"]), t = num(r[key(m0.alias)]);
          if (!a) out.push(`No ${lc(m0)} found for this selection.`);
          else {
            out.push(`${m0.name} data runs from ${prettyDate(a)} to ${prettyDate(b)}.`);
            if (d !== null) det.push(`${cap(lc(m0))} on ${d.toLocaleString("en-US")} ${plural("day", d)}${t !== null ? `; total ${fmtVal(m0, t)}` : ""}.`);
          }
        } else {
          const date = r["[__date]"];
          if (!date) out.push(`No ${lc(m0)} found for this selection.`);
          else {
            // (25 Nov 2026, live: "max date ka sale kitna hai" got only the date; the figure on that day is
            // part of the answer, not only of the details)
            const v0 = num(r[key(m0.alias)]);
            out.push(`The ${word} date with ${lc(m0)} is ${prettyDate(date)}${v0 !== null ? `: ${lc(m0)} that day ${/s$/i.test(lc(m0)) && !/%/.test(lc(m0)) ? "were" : "was"} ${fmtVal(m0, v0)}` : ""}.`);
            for (const m of built.measures.slice(1)) {
              const v = num(r[key(m.alias)]);
              if (v !== null) det.push(`${m.name} on that day: ${fmtVal(m, v)}.`);
            }
          }
        }
        return done();
      }
      const lineD = (r, i) => {
        if (kind === "range") {
          const d = num(r["[__days]"]);
          return `${i + 1}. ${label(r)} — ${prettyDate(r["[__first]"])} to ${prettyDate(r["[__last]"])}${d !== null ? ` (${d.toLocaleString("en-US")} ${plural("day", d)})` : ""}`;
        }
        const v = num(r[key(m0.alias)]);
        return `${i + 1}. ${label(r)} — ${prettyDate(r["[__date]"])}${v !== null ? ` (${lc(m0)} that day: ${fmtVal(m0, v)})` : ""}`;
      };
      if (kind === "last" && !built.topN && rows.length > 1 && !truncated) {
        const newest = rows[0]["[__date]"], oldest = rows[rows.length - 1];
        const onNewest = rows.filter(r => r["[__date]"] === newest).length;
        out.push(`${onNewest.toLocaleString("en-US")} of ${count.toLocaleString("en-US")} ${plural(noun, count)} had ${lc(m0)} on the latest day, ${prettyDate(newest)}.`);
        if (oldest["[__date]"] !== newest) det.push(`Longest without ${lc(m0)}: ${label(oldest)}, last on ${prettyDate(oldest["[__date]"])}.`);
      } else if (kind === "first" && rows.length > 1) {
        out.push(`${count.toLocaleString("en-US")} ${plural(noun, count)} have ${lc(m0)}; the earliest start is ${label(rows[0])} on ${prettyDate(rows[0]["[__date]"])}.`);
      }
      const shownD = rows.slice(0, built.topN ? Math.min(built.topN, 25) : listRows);
      out.push("", kind === "range" ? `Date range for each ${noun}:` : `${cap(word)} date with ${lc(m0)} for each ${noun}:`);
      shownD.forEach((r, i) => out.push(lineD(r, i)));
      if (!built.topN) more = rows.slice(shownD.length).map((r, j) => lineD(r, shownD.length + j));
      if (!built.topN && count > shownD.length) out.push(`…and ${(count - shownD.length).toLocaleString("en-US")} more ${plural(noun, count - shownD.length)}.`);
      return done();
    }

    // ---------------- single value
    if (built.outputKind === "scalar") {
      const r = rows[0];
      if (built.compare) {
        const c = built.compare;
        const warnFirst = coverageWarning(built, summary);
        for (const m of built.measures) {
          const a = num(r[key(m.prevAlias)]), b = num(r[key(m.alias)]), d = num(r[key(m.deltaAlias)]);
          if (a === null && b === null) { out.push(`${m.name}: no data for ${c.from} or ${c.to}.`); continue; }
          const dd = d ?? ((b ?? 0) - (a ?? 0));
          out.push(`${m.name} was ${a === null ? "nothing" : fmtVal(m, a)} in ${c.from} and ${b === null ? "nothing" : fmtVal(m, b)} in ${c.to}: ${changeText(m, a, dd, false)}.`);
        }
        if (warnFirst) out.push("", warnFirst);
        det.push(`To see what drove the change, ask the same question ${exampleBreakdowns(3)}.`);
      } else {
        for (const m of built.measures) {
          const v = num(r[key(m.alias)]);
          // blank (nothing recorded) is said apart from a real 0
          out.push(v === null ? emptyGroupText(m) || `${m.name}: no value for this selection (nothing is recorded for it, which is not the same as 0).` : `${m.name}: ${fmtVal(m, v)}`);
        }
      }
      return done();
    }

    // ---------------- "which X have no / zero Y"
    if (built.blankInclusive) {
      const all = num(summary?.["[__all]"]);
      const p = all ? pct(count, all) : null;
      out.push(`${count.toLocaleString("en-US")}${all ? ` of ${all.toLocaleString("en-US")}` : ""} ${plural(noun, all || count)}${p !== null ? ` (${share(p)})` : ""} ${count === 1 ? "has" : "have"} no or zero ${lc(m0)}.`);
      det.push("Most of these have no transactions at all in the selected period (shown as blank); a few have sales and returns that net to zero.");
      const shownB = rows.slice(0, listRows);
      out.push("", `First ${shownB.length} (A–Z):`);
      const lineB = (r, i) => { const v = num(r[key(m0.alias)]); return `${i + 1}. ${label(r)}${v === null ? "" : ` — ${fmtVal(m0, v)}`}`; };
      shownB.forEach((r, i) => out.push(lineB(r, i)));
      more = rows.slice(shownB.length).map((r, j) => lineB(r, shownB.length + j));
      if (count > shownB.length) out.push(`…and ${(count - shownB.length).toLocaleString("en-US")} more.`);
      return done();
    }

    // ---------------- comparison of two periods / values by a dimension
    if (built.compare) {
      const c = built.compare;
      const rate = isRate(m0);
      const a = total(m0.prevAlias), b = total(m0.alias);
      // A rate with no figure on one side (no sales that month) is not a -100% change: listed apart.
      const both = r => num(r[key(m0.prevAlias)]) !== null && num(r[key(m0.alias)]) !== null;
      const ranked = rate ? rows.filter(both) : rows;
      const missing = rows.length - ranked.length;
      const deltas = ranked.map(r => ({ r, d: num(r[key(m0.deltaAlias)]) })).filter(x => x.d !== null);
      const growthList = built.sort?.direction !== "ASC";
      const many = plural(noun, 2), span = `from ${dateOnly(c.from)} to ${dateOnly(c.to)}`;
      // Only rows that moved the way the question asked are listed under that heading: "grew most"
      // never shows regions that fell. If none moved that way, say so and show the closest ones.
      const wanted = ranked.filter(r => { const d = num(r[key(m0.deltaAlias)]); return d !== null && (growthList ? d > 0 : d < 0); });
      const limit = built.topN ? Math.min(built.topN, 25) : listRows;
      let shownC, heading;
      const moved = growthList ? "grew" : "fell";
      // The first line answers the question asked ("which routes declined most"): who moved that way, and
      // how many; the overall change comes after (live 23 Oct 2026: it opened with "total sales rose 5.3%"
      // and the one route that fell was only in the chart).
      if (!wanted.length) {
        out.push(`No ${noun} ${moved} ${span}; below are the ${many} that ${growthList ? "fell the least" : "grew the least"}.`);
        heading = `${cap(many)} that ${growthList ? "fell the least" : "grew the least"}`;
        shownC = ranked.slice(0, limit);
      } else {
        // (the one that moved most that way, whatever order the rows came in)
        const dOf = r => num(r[key(m0.deltaAlias)]) ?? 0;
        const f = wanted.reduce((x, y) => (growthList ? dOf(y) > dOf(x) : dOf(y) < dOf(x)) ? y : x);
        const fa = num(f[key(m0.prevAlias)]), fb = num(f[key(m0.alias)]), fd = num(f[key(m0.deltaAlias)]);
        const how = fa === null ? `new in ${dateOnly(c.to)}, ${compact(m0, fb)}`
          : fb === null && !rate ? `${compact(m0, fa)} → nothing in ${dateOnly(c.to)}, ${changeText(m0, fa, -fa)}`
          : `${pair(m0, fa, fb).join(" → ")}, ${changeText(m0, fa, fd)}`;
        // Rows come sorted by change, so fewer matches than rows returned means these are all of them
        // (unless the list was cut to a top N, when only the ones shown are known).
        const allKnown = !built.topN && !truncated;
        const n = wanted.length, N = count;
        if (allKnown && N === 1) out.push(`There is only one ${noun} here, ${label(f)}: it ${moved} ${span} (${how}).`);
        else if (allKnown && n === 1 && N > 1) out.push(`Only 1 of ${N.toLocaleString("en-US")} ${plural(noun, N)} ${moved} ${span}: ${label(f)} (${how}).`);
        else if (allKnown && n === N && N > 1) out.push(`All ${N.toLocaleString("en-US")} ${plural(noun, N)} ${moved} ${span}; ${label(f)} ${moved} most (${how}).`);
        else if (allKnown && N > 1) out.push(`${n.toLocaleString("en-US")} of ${N.toLocaleString("en-US")} ${plural(noun, N)} ${moved} ${span}; ${label(f)} ${moved} most (${how}).`);
        else out.push(`${label(f)} ${moved} most ${span} (${how}).`);
        heading = growthList ? `${cap(many)} that grew most` : `${cap(many)} that fell most`;
        shownC = wanted.slice(0, limit);
      }
      if ((a !== null || b !== null) && !(count === 1 && wanted.length && !built.topN && !truncated)) {   // (one member: its line is the whole)
        const d = (b ?? 0) - (a ?? 0);
        const verb = d < 0 ? (rate ? "went down" : "fell") : d > 0 ? (rate ? "went up" : "rose") : "stayed";
        out.push(`Overall, ${rate ? lc(m0) : `total ${lc(m0)}`} ${verb} from ${pair(m0, a, b)[0]} in ${dateOnly(c.from)} to ${pair(m0, a, b)[1]} in ${dateOnly(c.to)}: ${changeText(m0, a, d)}.`);
      }
      // How much of the total change the top few explain (only for amounts, and only when they point the same way).
      const totalChange = a !== null && b !== null ? b - a : null;
      const top3 = shownC.slice(0, 3).map(r => ({ r, d: num(r[key(m0.deltaAlias)]) })).filter(x => x.d !== null && (growthList ? x.d > 0 : x.d < 0));
      if (!rate && top3.length >= 2 && totalChange && Math.sign(totalChange) === Math.sign(top3[0].d)) {
        const p = pct(top3.reduce((t, x) => t + x.d, 0), totalChange);
        if (p !== null && p > 0 && p <= 100) det.push(`${top3.map(x => label(x.r)).join(", ").replace(/, ([^,]*)$/, " and $1")} account for ${share(p)} of the total ${growthList ? "increase" : "drop"}.`);
      }
      const daysNote = coverageWarning(built, summary);
      if (daysNote) out.push("", daysNote);
      out.push("", `${heading}:`);
      const lineC = (r, i) => {
        const pa = num(r[key(m0.prevAlias)]), pb = num(r[key(m0.alias)]), pd = num(r[key(m0.deltaAlias)]);
        if (pa === null && pb !== null) return `${i + 1}. ${label(r)}: new in ${dateOnly(c.to)}, ${compact(m0, pb)}`;
        if (pb === null && pa !== null && !rate) return `${i + 1}. ${label(r)}: ${compact(m0, pa)} → nothing in ${dateOnly(c.to)}, ${changeText(m0, pa, -pa)}`;
        return `${i + 1}. ${label(r)}: ${pair(m0, pa, pb).join(" → ")}, ${changeText(m0, pa, pd)}`;
      };
      shownC.forEach((r, i) => out.push(lineC(r, i)));
      // The next pages go on through every member that moved the asked way ("fell most" never pages
      // into the ones that grew); the visual shows them with Next / Previous.
      const pool = wanted.length ? wanted : ranked;
      if (!built.topN) more = pool.slice(shownC.length).map((r, j) => lineC(r, shownC.length + j));
      if (!built.topN && pool.length > shownC.length) out.push(`…and ${(pool.length - shownC.length).toLocaleString("en-US")} more ${plural(noun, pool.length - shownC.length)}.`);
      if (!truncated && !built.topN && deltas.length > 3) det.push(`${deltas.filter(x => x.d < 0).length} of ${deltas.length} ${plural(noun, deltas.length)} went down, ${deltas.filter(x => x.d > 0).length} went up.`);
      if (missing) det.push(`${missing} ${plural(noun, missing)} ${missing === 1 ? "has" : "have"} no ${lc(m0)} figure for one of the two periods, so they are not ranked.`);
      return done();
    }

    // ---------------- trend over time
    // (2.2.24, review 26 Nov 2026) a time breakdown cut at the row limit: the rows come oldest first, so the newest
    // are the ones missing, and "Latest month", "Highest" and "Lowest" were stated from what was left. Said plainly,
    // with the rows that were read; nothing is called latest, highest or lowest.
    if (built.sort?.kind === "period" && truncated) {
      const tCol0 = built.groupBy.findIndex(g => dateTable && g.table === dateTable.table && !cyclicCol(g));
      out.push(`This breakdown exceeds the row limit, so only the first ${rows.length.toLocaleString("en-US")} (the earliest) are shown and the latest periods are missing. Ask for a shorter period${built.groupBy.length > 1 ? ", or one list at a time," : ""} to see all of it.`);
      const lineC = r => `${dimKeys.map((k, i) => (i === tCol0 ? memberText(r[k]) : memberText(r[k]))).join(" / ")}: ${fmtVal(m0, num(r[key(m0.alias)]))}`;
      try { rows.slice(0, 12).forEach(r => out.push(`• ${lineC(r)}`)); } catch { /* the note alone */ }
      return done();
    }
    if (built.sort?.kind === "period" && !(built.groupBy.length && built.groupBy.every(cyclicCol))) {
      // (a figure with no date in the report's calendar is no point in time: never the latest, highest or
      // lowest month; said once in the explanation instead)
      const t1 = built.groupBy.length === 1 && dateTable && built.groupBy[0].table === dateTable.table && !cyclicCol(built.groupBy[0]) ? dimKeys[0] : null;
      const noDate = t1 ? rows.filter(r => [null, undefined, ""].includes(r[t1])).reduce((s, r) => s + (num(r[key(m0.alias)]) || 0), 0) : 0;
      const vals = rows.filter(r => !t1 || ![null, undefined, ""].includes(r[t1])).map(r => ({ r, v: num(r[key(m0.alias)]) })).filter(x => x.v !== null);
      if (noDate && !isPercentMeasure({ ...m0, name: m0.modelName })) det.push(`${fmtVal(m0, noDate)} of ${lc(m0)} has no date in the report's calendar, so it is not in any ${columnNoun(built.groupBy[0])}.`);
      if (vals.length >= 2) {
        // (2.2.66, live 29 Dec 2026: "Oct-2026: 20.98M, down 79.3% on Sep-2026" was six days against a month) a latest period that is still running is
        // said as such; the change, the lowest and the year-on-year are of whole periods
        const isRunning = x => Boolean(built.running) && String(x.r["[__period]"] || "").slice(0, 10) >= built.running.from;
        const whole = vals.filter(x => !isRunning(x)), runs = isRunning(vals[vals.length - 1]) && whole.length > 0;
        const base = runs ? whole : vals, soFar = runs ? ` (only up to ${built.running.end})` : "";
        if (runs && built.groupBy.length === 1) saidRunning = true;
        const first = vals[0], last = vals[vals.length - 1], prev = vals[vals.length - 2], full = base[base.length - 1], before = base[base.length - 2];
        const hi = vals.reduce((x, y) => (y.v > x.v ? y : x)), lo = base.reduce((x, y) => (y.v < x.v ? y : x));
        const sum = vals.reduce((s, x) => s + x.v, 0);
        // (2.2.24, review 26 Nov 2026) an average, a ratio or a distinct count is never added up across the members
        // of a list or across periods ("avg sales per invoice by month and area" said "315 across 3 areas", the sum of
        // three averages): by its name, or by its own formula when the report gives it
        const notSummed = /distinct|unique|different/i.test(m0.modelName || m0.name) || averaged(m0) || formulaHas(m0, /\b(DISTINCTCOUNT|DISTINCTCOUNTNOBLANK)\s*\(/i);
        const additive = !isPercentMeasure({ ...m0, name: m0.modelName }) && !notSummed;
        // by a time and a list ("monthly sales by area"): the latest period's total and its highest member,
        // never one member compared with another member (was: "Aug 26 / YANBU ... on Aug 26 / WADI")
        const ti = built.groupBy.findIndex(g => dateTable && g.table === dateTable.table && !cyclicCol(g));
        if (built.groupBy.length > 1 && ti >= 0) {
          const tk = dimKeys[ti], tNoun = columnNoun(built.groupBy[ti]);
          const others = built.groupBy.map((g, i) => i).filter(i => i !== ti);
          const memberOf = r => others.map(i => { const x = r[dimKeys[i]]; return x === null || x === undefined || x === "" ? noName(built.groupBy[i]) : showMember(built.groupBy[i], x); }).join(" / ");
          const oNoun = others.map(i => columnNoun(built.groupBy[i])).join("/");
          const periods = [], byP = new Map();
          let undated = 0, undatedRows = 0;
          for (const x of vals) {
            const p = x.r[tk];
            if (p === null || p === undefined || p === "") { undated += x.v; undatedRows++; continue; }
            if (!byP.has(p)) { byP.set(p, []); periods.push(p); }
            byP.get(p).push(x);
          }
          if (periods.length) {
            const lastP = periods[periods.length - 1], prevP = periods.length > 1 ? periods[periods.length - 2] : null;
            const sumP = p => byP.get(p).reduce((a, x) => a + x.v, 0);
            const top = byP.get(lastP).reduce((a, b) => (b.v > a.v ? b : a));
            const n = byP.get(lastP).length;
            // (years by month: a year still running is set against the same months of the year before, never a
            // whole year: "2024: 3 months, down 76% on 2023" said nothing, live 23 Oct 2026)
            const othersAreTime = others.every(i => dateTable && built.groupBy[i].table === dateTable.table);
            const lastMembers = new Set(byP.get(lastP).map(x => memberOf(x.r)));
            const prevSame = prevP !== null && othersAreTime ? byP.get(prevP).filter(x => lastMembers.has(memberOf(x.r))) : null;
            const short = prevSame && prevSame.length < byP.get(prevP).length;
            // (years by month: the month still running is left out of both years)
            const inRunning = x => Boolean(othersAreTime && built.running?.monthFrom) && String(x.r["[__period]"] || "").slice(0, 10) >= built.running.monthFrom;
            const openM = othersAreTime && prevP !== null ? byP.get(lastP).filter(inRunning).map(x => memberOf(x.r)) : [];
            if (openM.length && byP.get(lastP).length > openM.length) {
              const names = new Set([...lastMembers].filter(x => !openM.includes(x))), of = p => byP.get(p).filter(x => names.has(memberOf(x.r))).reduce((a, x) => a + x.v, 0), k = names.size;
              if (additive) {
                out.push(`Latest ${tNoun}, ${memberText(lastP)}: ${fmtVal(m0, sumP(lastP))} so far (up to ${built.running.end}).`);
                out.push(`Its ${k} full ${plural(oNoun, k)}: ${fmtVal(m0, of(lastP))}, ${changeText(m0, of(prevP), of(lastP) - of(prevP), false)} on the same ${k} ${plural(oNoun, k)} of ${memberText(prevP)}.`);
                det.push(`${memberText(prevP)} in full: ${fmtVal(m0, sumP(prevP))}.`); saidRunning = true;
              }
            }
            const prevSum = prevP === null ? null : short ? prevSame.reduce((a, x) => a + x.v, 0) : sumP(prevP);
            const runP = runs && byP.get(lastP).some(isRunning) && !othersAreTime, P2 = periods.length > 2 ? periods[periods.length - 3] : null;
            if (saidRunning && openM.length) { /* said above */ } else if (additive && runP) {
              saidRunning = true;
              out.push(`Latest ${tNoun}, ${memberText(lastP)}${soFar}: ${fmtVal(m0, sumP(lastP))} across ${n} ${plural(oNoun, n)}.`);
              if (prevP !== null) out.push(`Last full ${tNoun}, ${memberText(prevP)}: ${fmtVal(m0, sumP(prevP))}${P2 !== null ? `, ${changeText(m0, sumP(P2), sumP(prevP) - sumP(P2), false)} on ${memberText(P2)}` : ""}.`);
            } else if (additive) out.push(`Latest ${tNoun}, ${memberText(lastP)}: ${fmtVal(m0, sumP(lastP))} across ${n} ${plural(oNoun, n)}${prevP !== null ? `, ${changeText(m0, prevSum, sumP(lastP) - prevSum, false)} on ${short ? `the same ${n} ${plural(oNoun, n)} of ${memberText(prevP)}` : memberText(prevP)}` : ""}.`);
            if (additive && short && !openM.length) det.push(`${memberText(prevP)} in full: ${fmtVal(m0, sumP(prevP))}. ${memberText(lastP)} has data for ${n} ${plural(oNoun, n)} so far; the last of them may not be complete yet.`);
            out.push(`Highest in ${memberText(lastP)}: ${memberOf(top.r)} (${fmtVal(m0, top.v)}).`);
            det.push(`Highest single ${tNoun} and ${oNoun}: ${label(hi.r)} (${fmtVal(m0, hi.v)}).`);
          }
          if (undatedRows && additive && undated) out.push(`${fmtVal(m0, undated)} of ${lc(m0)} has no date in the report's calendar, so it is listed as "Without a date" and isn't in any ${tNoun} or chart.`);
        } else {
          if (runs) {
            out.push(`Latest ${noun}, ${label(last.r)}${soFar}: ${fmtVal(m0, last.v)}.`);
            out.push(`Last full ${noun}, ${label(full.r)}: ${fmtVal(m0, full.v)}${before ? `, ${changeText(m0, before.v, full.v - before.v, false)} on ${label(before.r)}` : ""}.`);
          } else out.push(`Latest ${noun}, ${label(last.r)}: ${fmtVal(m0, last.v)}, ${changeText(m0, prev.v, last.v - prev.v, false)} on ${label(prev.r)}.`);
          if (base.length > 1) out.push(`Highest: ${label(hi.r)} (${fmtVal(m0, hi.v)}). Lowest${runs ? ` full ${noun}` : ""}: ${label(lo.r)} (${fmtVal(m0, lo.v)}).`);
        }
        if (additive && total(m0.alias) !== null) det.push(`${m0.name} across ${vals.length} ${plural(noun, vals.length)} (${label(first.r)} to ${label(last.r)}): total ${fmtVal(m0, total(m0.alias))}, average ${fmtVal(m0, sum / vals.length)} per ${noun}.`);
        // Same period last year, when the period label carries a year (e.g. "May-2024" -> "May-2023").
        const lastLabel = String(label(full.r));
        // The year is the LAST 4-digit year, or a 2-digit year right after a month or quarter ("May-24", "Q1 24").
        // "Week 12" or "Route 45" carry no year, so they get no year-on-year line.
        const yearMatch = lastLabel.match(/^(.*\D)?((?:19|20)\d{2})(?!.*(?:19|20)\d{2})/) || lastLabel.match(/^(.*\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4])[a-z]*[\s'\-/]*)(\d{2})$/i);
        if (yearMatch && built.groupBy.length === 1) {
          const y = yearMatch[2], at = (yearMatch[1] || "").length;
          const lyLabel = lastLabel.slice(0, at) + String(Number(y) - 1).padStart(y.length, "0") + lastLabel.slice(at + y.length);
          const ly = vals.find(x => String(label(x.r)) === lyLabel);
          if (ly) det.push(`Same ${noun} last year, ${lyLabel}: ${fmtVal(m0, ly.v)}, so ${label(full.r)} is ${fmtPct(pct(full.v - ly.v, ly.v))} year on year.`);
        }
        if (base.length >= 3) det.push(`From ${label(first.r)} to ${label(full.r)} the change is ${fmtPct(pct(full.v - first.v, first.v))}.`);
      }
      out.push("", `${m0.name} by ${noun}:`);
      const naT = built.measures.length > 1 ? ratioGuard(built, rows) : () => false;
      const lineT = r => `• ${label(r)}: ${built.measures.map(m => `${built.measures.length > 1 ? `${m.name} ` : ""}${naT(r, m) ? "n/a" : fmtVal(m, num(r[key(m.alias)]))}`).join(" | ")}`;
      // rows with no date in the calendar ("(no month)") come last in the list, not first
      const tCol = built.groupBy.findIndex(g => dateTable && g.table === dateTable.table && !cyclicCol(g));
      const undated = r => tCol >= 0 && [null, undefined, ""].includes(r[dimKeys[tCol]]);
      const listed = tCol >= 0 ? [...rows.filter(r => !undated(r)), ...rows.filter(undated)] : rows;
      listed.slice(0, trendRows).forEach(r => out.push(lineT(r)));
      if (listed.length > trendRows) { out.push(`…and ${listed.length - trendRows} more ${plural(noun, listed.length - trendRows)}.`); more = listed.slice(trendRows).map(lineT); }
      return done();
    }

    // ---------------- ranking / breakdown
    const sortM = built.measures.find(m => m.alias === built.sort?.alias) || m0;
    const t = total(sortM.alias);
    const desc = built.sort?.kind !== "measure" || built.sort.direction !== "ASC";
    // (3 Dec 2026) a ratio whose denominator is zero or below on a row is never its highest or lowest
    const naSort = built.measures.length > 1 ? ratioGuard(built, rows) : () => false;
    const vals = rows.map(r => ({ r, v: naSort(r, sortM) ? null : num(r[key(sortM.alias)]) })).filter(x => x.v !== null);
    const complete = !truncated && !built.topN && vals.length === rows.length;
    // Shares, "top 5 make up", averages and totals only for amounts whose rows add up to the total: a count
    // of different customers (40 per route, 100 in all) would otherwise show "200% of the total".
    // With every row loaded this is checked; with only some rows, the measure's name decides.
    const sumsUp = complete && t ? Math.abs(vals.reduce((s, x) => s + x.v, 0) - t) <= Math.abs(t) * 0.005 : null;
    const additive = !isPercentMeasure({ ...sortM, name: sortM.modelName })
      && (sumsUp !== null ? sumsUp : !/distinct|unique|different|average|\bavg\b|ratio|\brate\b|\bper\b/i.test(sortM.modelName || sortM.name));
    const within = built.within ? ` in the ${built.within.direction === "ASC" ? "bottom" : "top"} ${built.within.top} ${plural(columnNoun(built.within.column), built.within.top)}` : "";
    // (3 Dec 2026) ties at the cut of a top / bottom N (the side query's value at place N, how many have it, how many come
    // before it): said with the answer, never one of 12 equal members named as "the lowest" alone
    const cutN = num(summary?.["[__cutn]"]), cutB = num(summary?.["[__cutb]"]), cutV = num(summary?.["[__cutv]"]);
    const tie = built.topN && built.sort?.kind === "measure" && cutN !== null && cutB !== null && cutV !== null && cutN > 1 && cutB + cutN > built.topN
      ? { n: cutN, before: cutB, v: cutV } : null;

    // "Which salesman sold least on which route?": one answer, no list.
    if (built.topN === 1 && rows.length === 1 && vals.length === 1) {
      const p = additive && t && vals[0].v ? pct(vals[0].v, t) : null;
      out.push(`${desc ? "Highest" : "Lowest"} ${lc(sortM)}${within}: ${label(rows[0])}, with ${fmtVal(sortM, vals[0].v)}${p !== null && !tie ? ` (${share(p)} of the total)` : ""}.${tie ? ` ${tie.n.toLocaleString("en-US")} ${plural(noun, tie.n)} have ${fmtVal(sortM, tie.v)} ${lc(sortM)}; ${label(rows[0])} is the first by name.` : ""}`);
      if (count > 1) det.push(`Out of ${count.toLocaleString("en-US")} ${plural(noun, count)}${additive && t !== null ? ` with ${lc(sortM)} totalling ${fmtVal(sortM, t)}` : ""}.`);
      for (const m of built.measures.filter(m => m !== sortM)) { const v = num(rows[0][key(m.alias)]); if (v !== null) det.push(`${m.name}: ${fmtVal(m, v)}.`); }
      return done();
    }
    let intro = `${count.toLocaleString("en-US")} ${plural(noun, count)}${within}`;
    intro += additive && t !== null ? `, total ${lc(sortM)} ${fmtVal(sortM, t)}.` : ` with ${lc(sortM)}.`;
    if (vals.length) {
      const lead = vals[0];
      const p = additive && t && lead.v ? pct(lead.v, t) : null;
      intro += ` ${desc ? "Highest" : "Lowest"}: ${label(lead.r)}, ${fmtVal(sortM, lead.v)}${p !== null ? ` (${share(p)})` : ""}.`;
      // (2.2.51, live 22 Dec 2026: "how much of our returns come from the top 10 customers" listed them without their share)
      // a top N of an amount: how much of the whole it is
      if (built.topN && built.topN > 1 && desc && additive && t && vals.length > 1 && count > vals.length && !tie) {
        const topSum = vals.reduce((sum, x) => sum + x.v, 0);
        const sp = pct(topSum, t);
        if (sp !== null && sp > 0 && sp <= 100) intro += ` The top ${vals.length} make up ${share(sp)} of the total (${fmtVal(sortM, topSum)} of ${fmtVal(sortM, t)}).`;
      }
      if (additive && t !== null && count > 1) det.push(`Average ${fmtVal(sortM, t / count)} per ${noun}.`);
      if (desc && additive && t && count >= 6 && vals.length >= 5) {
        const top5 = vals.slice(0, 5).reduce((s, x) => s + x.v, 0);
        det.push(`The top 5 ${plural(noun, 5)} make up ${share(pct(top5, t))} of the total.`);
      }
      if (complete && vals.length > 1) {
        const tail = vals[vals.length - 1];
        det.push(`${desc ? "Lowest" : "Highest"}: ${label(tail.r)} with ${fmtVal(sortM, tail.v)}.`);
      }
    }
    out.push(intro);
    for (const m of built.measures.filter(m => m !== sortM)) {
      const tm = total(m.alias);
      if (tm === null) continue;
      const rel = !isPercentMeasure({ ...m, name: m.modelName }) && additive && t ? ` (${share(pct(tm, t))} of ${lc(sortM)})` : "";
      det.push(`Total ${lc(m)}: ${fmtVal(m, tm)}${rel}.`);
    }

    const shown = rows.slice(0, built.topN ? Math.min(built.topN, 25) : listRows);
    out.push("", `${built.topN ? `${desc ? "Top" : "Bottom"} ${Math.min(built.topN, rows.length)}` : `${desc ? "Top" : "Bottom"} ${shown.length}`}${built.measures.length > 1 ? ` · ${built.measures.map(m => m.name).join(" | ")}` : ""}:`);
    // (3 Dec 2026) several figures: named once in the heading above, each row compact, a ratio n/a where its denominator is zero or below
    const naR = built.measures.length > 1 ? ratioGuard(built, rows) : () => false;
    const lineR = (r, i) => {
      if (built.measures.length === 1) {
        const v = num(r[key(sortM.alias)]);
        const p = additive && t && v ? pct(v, t) : null;
        return `${i + 1}. ${label(r)} — ${fmtVal(sortM, v)}${p !== null ? ` (${share(p)})` : ""}`;
      }
      return `${i + 1}. ${label(r)} — ${built.measures.map(m => cell(m, num(r[key(m.alias)]), naR(r, m))).join(" · ")}`;
    };
    shown.forEach((r, i) => out.push(lineR(r, i)));
    if (tie) {
      const first = tie.before + 1, kept = built.topN - tie.before;
      out.push(`${tie.n.toLocaleString("en-US")} ${plural(noun, tie.n)} have ${fmtVal(sortM, tie.v)} ${lc(sortM)} (from place ${first}); only the first ${kept} of them by name ${kept === 1 ? "is" : "are"} listed.`);
    }
    const zeros = shown.filter(r => num(r[key(sortM.alias)]) === 0).length;
    if (!desc && zeros) det.push(`${zeros} of those listed show zero ${lc(sortM)}.`);
    if (!built.topN) more = rows.slice(shown.length).map((r, j) => lineR(r, shown.length + j));
    if (count > shown.length && !built.topN) out.push(`…and ${(count - shown.length).toLocaleString("en-US")} more ${plural(noun, count - shown.length)}.`);
    return done();
  }

  return { explain, basedOn };
}

// (2.2.56, owner 23 Dec 2026: "outstanding 31-60" answered "no value for this selection") a figure that is one group of another
// ("Outstanding 31-60" = Total Outstanding with ageing bucket "31-60", read from the model) and is empty: that group has nothing now
function emptyGroupText(m) {
  try {
    const { cat, language } = require("../powerbi/state"), { resolveColumn } = require("../planner/generic-query-planner");
    const def = cat().measures.find(x => x.name === m.name || language.measureLabel(x.name) === m.name);
    const g = String(def?.expression || "").match(/^\s*CALCULATE\s*\(\s*\[([^\]]+)\]\s*,\s*(?:KEEPFILTERS\s*\(\s*)?('?[^'\[(]+'?\[[^\]]+\])\s*=\s*"([^"]+)"\s*\)?\s*\)\s*$/i);
    if (!g) return null;
    const base = String(language.measureLabel(g[1])).toLowerCase(), noun = language.columnNoun(resolveColumn(g[2], cat()));
    return noun ? `${m.name}: nothing right now. There is no ${base} in the ${noun} "${g[3]}". Ask "${base} by ${noun}" to see where it is.` : null;
  } catch { return null; }
}
module.exports = { emptyGroupText, createExplainer, plural };
