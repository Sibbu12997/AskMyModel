"use strict";
// Balances (2.2.25, the owner's decision of 26 Nov 2026). A closing or opening stock is the stock on ONE day; the
// model's measures add up every day of whatever period is asked ("closing van stock" with no period was two years of
// daily stock summed). The report's glossary names them ("balances": { "last": [...], "first": [...] }): a closing
// balance is taken on the LAST day with data in the period, an opening one on the FIRST, and the answer says which
// day. Nothing here names a report's measures: the glossary does.
//   - One date for the whole answer (like the report's own truck-stock page, "as on" a day): found with one small
//     query as the viewer, under the answer's own filters (so one route asked for gets its own last day), then every
//     member is read on that day. A member with no record that day is not listed.
//   - Split by week / month / quarter / year, or two periods compared: each period's own day (worked out in the query).
//   - Split by day: nothing changes (each row is one day already).
// asOnPlan(...) returns null (no balance in the plan, or nothing to change) or { built, notes }.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const nice = iso => { const [y, m, d] = String(iso).split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

async function asOnPlan({ plan, built, balances, catalog, buildDaxFromPlan, executeDax, label, signal = null, timeoutMs = 15000 }) {
  if (!plan || !built || !balances || !balances.size || !catalog?.dateTable?.table) return null;
  const dt = catalog.dateTable;
  const mine = (built.measures || []).map(m => m.modelName || m.name).filter(n => balances.has(String(n).toLowerCase()));
  if (!mine.length) return null;
  if (plan.datePoint) return null;   // ("the last date with closing stock": a date question, answered as before)
  const groupBy = built.groupBy || [];
  const onDay = groupBy.some(g => g.table === dt.table && String(g.name).toLowerCase() === String(dt.column).toLowerCase());
  if (onDay) return null;
  const timeSplit = groupBy.some(g => g.table === dt.table);
  const overrides = {};
  const notes = [];
  const sideWord = s => (s === "first" ? "first" : "last");
  if (timeSplit || plan.compare) {
    const cols = groupBy.filter(g => g.table !== dt.table).map(g => `${g.table}[${g.name}]`);
    for (const n of mine) overrides[n.toLowerCase()] = { per: true, side: balances.get(n.toLowerCase()), cols };
    for (const side of ["last", "first"]) {
      const names = mine.filter(n => balances.get(n.toLowerCase()) === side).map(label);
      if (names.length) notes.push(`${names.join(" and ")} ${names.length > 1 ? "are balances" : "is a balance"}: each period shows ${names.length > 1 ? "them" : "it"} as on its ${sideWord(side)} day with data, not added up over the days.`);
    }
  } else {
    const byDate = new Map();   // "side|date" -> [labels]
    for (const n of mine.slice(0, 4)) {
      const side = balances.get(n.toLowerCase());
      const helper = { intent: "data", measures: [n], filters: JSON.parse(JSON.stringify(plan.filters || [])), datePoint: side };
      let date = null;
      const hb = buildDaxFromPlan(helper, catalog);
      const res = await executeDax(hb.dax, { signal, timeoutMs, maxRows: 1 });
      const row = (res.rows || [])[0] || {};
      const key = Object.keys(row).find(k => /__date\]?$/i.test(k));
      date = key && typeof row[key] === "string" && /^\d{4}-\d{2}-\d{2}/.test(row[key]) ? row[key].slice(0, 10) : null;
      if (!date) continue;   // (no data in the period: said by the usual "no data" answer)
      overrides[n.toLowerCase()] = { date, side };
      const k = `${side}|${date}`;
      byDate.set(k, [...(byDate.get(k) || []), label(n)]);
    }
    for (const [k, names] of byDate) {
      const [side, date] = k.split("|");
      notes.push(`${names.join(" and ")} ${names.length > 1 ? "are balances" : "is a balance"}: shown as on ${nice(date)}, the ${sideWord(side)} day with data in what you asked for, not added up over the days.`);
    }
  }
  if (!Object.keys(overrides).length) return null;
  let rebuilt;
  catalog.balanceAsOn = overrides;
  try { rebuilt = buildDaxFromPlan(JSON.parse(JSON.stringify(plan)), catalog); }
  finally { delete catalog.balanceAsOn; }
  // (what the first build carried beside the query: its notes, and flags set on it)
  rebuilt.notes = [...new Set([...(built.notes || []), ...(rebuilt.notes || [])])];
  for (const k of Object.keys(built)) if (!(k in rebuilt)) rebuilt[k] = built[k];
  return { built: rebuilt, notes, asOn: overrides };
}

module.exports = { asOnPlan };
