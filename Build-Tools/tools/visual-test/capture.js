// Real answers of the service (kit 2.2.60 source) on made-up data, saved for the visual's test page.
const S = process.env.SERVICE || "C:/AskMyModel/Service/Source/";   // (needs a model definition in tests/fixtures)
const fs = require("fs"), path = require("path");
process.env.ASKMYMODEL_USAGE_LOG = "off";
const M = {
  "Or_Region[regionmstname]": ["Region North", "Region South", "Region East", "Region West"],
  "Area[Area Name]": ["Central", "North", "South", "East", "West", "Coast"],
  "Or_Area[areaname]": ["Central", "North", "South", "East", "West", "Coast"],
};
const SHOPS = ["City", "Fresh", "Green", "Sunrise", "Harbour", "Palm", "Family", "Station"].flatMap(a => ["Market", "Grocery", "Corner", "Stores", "Foods"].map(b => `${a} ${b}`)).map((x, i, all) => all[(i * 11) % 40]);
const list = (p, n) => Array.from({ length: n }, (_, i) => `${p} ${String(i + 1).padStart(2, "0")}`);
for (const c of ["Route[Route Name]", "Or_Route[routenameenglish]"]) M[c] = Array.from({ length: 24 }, (_, i) => `Route ${101 + i}`);
for (const c of ["Customer[Customer Name]", "Or_Customer[customername]"]) M[c] = SHOPS;
M["Items[Item Name]"] = ["Milk 1L", "Laban 2L", "Orange Juice 1L", "Yogurt 170g", "Cheese Slices", "Water 330ml", "Cream 250ml", "Butter 200g"];
for (const c of ["Salesman[Salesman Name]", "Or_Salesman[salesmanname1]"]) M[c] = list("Salesman", 12);
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}-01T00:00:00`);
const noise = (i, k) => 0.72 + ((i * 37 + k * 53 + 11) % 61) / 100;
const MY = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
// the made-up numbers of one answer agree with each other: the change is now minus before, first dates lie before last ones
function rows(dax) {
  // a year beside the month's name: two years, the last one up to December's first days
  const yc = (dax.match(/'[^']+'\[Year\]/) || [])[0], mc = (dax.match(/'[^']+'\[Month(?: Name)?\]/) || [])[0];
  if (yc && mc && /SUMMARIZECOLUMNS/.test(dax)) return [2025, 2026].flatMap(y => MY.map((m, i) => ({ [yc.replace(/'/g, "")]: String(y), [mc.replace(/'/g, "")]: m, "[__period]": `${y}-${String(i + 1).padStart(2, "0")}-01T00:00:00`, "[__m1]": Math.round((410000 + i * 6000 + (y - 2025) * 38000) * (0.9 + ((i * 7 + y) % 5) * 0.05) * (y === 2026 && i === 11 ? 0.7 : 1)) })));
  const out = rows0(dax), up = [1.12, 0.94, 1.06, 1.18, 0.89, 1.03, 1.09, 0.97];
  out.forEach((r, i) => {
    for (const k of Object.keys(r)) { const m = k.match(/^\[(__m\d+)p\]$/); if (!m) continue; const now = `[${m[1]}]`; if (!(now in r)) continue;
      const f = (dax.match(/(?:CALCULATE\(|, )\[([^\]]+)\]/) || [])[1] || "", size = /unit|qty|quantity/i.test(f) ? 0.37 : /return/i.test(f) ? 0.021 : /wast/i.test(f) ? 0.034 : 1, grow = /return/i.test(f) ? 1.09 : /unit/i.test(f) ? 1.021 : /wast/i.test(f) ? 0.93 : 1.048; const one = out.length === 1, base = one ? 4627300 * size * [1, 1, 0.37, 0.021, 0.034, 0.12][Number(m[1].slice(3))] : r[k]; r[k] = Math.round(base); r[now] = Math.round(base * (one ? (Number(m[1].slice(3)) > 1 ? up[Number(m[1].slice(3))] : grow) : up[i % 8]));
      for (const x of Object.keys(r)) if (x === `[${m[1]}d]`) r[x] = r[now] - r[k]; else if (x.startsWith(`[${m[1]}`) && x !== k && x !== now) r[x] = (r[now] - r[k]) / r[k]; }
    if ("[__first]" in r) { r["[__first]"] = `2026-0${1 + i}-0${3 + i}`; r["[__last]"] = `2026-12-${String(23 - i * 3).padStart(2, "0")}`; r["[__days]"] = 280 - i * 31; }
  });
  // two figures that move each its own way: the made-up rows keep what the query's filter asks for
  const moved = [...dax.matchAll(/\(\[(__m\d+)\] - \[__m\d+p\]\) ([<>])=? 0/g)].map(m => [m[1], m[2]]);
  if (moved.length > 1) { out.forEach((r, i) => moved.forEach(([m, op], k) => { const p = r[`[${m}p]`]; r[`[${m}]`] = Math.round(p * (op === ">" ? 1.11 - i * 0.012 : 0.97 - ((i * 2 + k) % 4) * 0.012)); r[`[${m}d]`] = r[`[${m}]`] - p; })); }
  return out;
}
function rows0(dax) {
  const head = dax.split(/"__/)[0];
  const cols = [...new Set([...head.matchAll(/'([^']+)'\[([^\]]+)\]/g)].map(m => `${m[1]}[${m[2]}]`))];
  const al = [...new Set([...dax.matchAll(/"(__[a-z0-9_]+)"/gi)].map(m => m[1]))];
  const pct = new Set([...dax.matchAll(/"(__[a-z0-9_]+)",\s*(?:'[^']*')?\[([^\]]*(?:%|ratio|rate|share)[^\]]*)\]/gi)].map(m => m[1]));
  const time = al.some(a => /period/.test(a)), col = cols[0];
  const n = time ? 12 : cols.length ? Math.min(40, (M[col] || []).length || 6) : 1;
  const topn = Number((dax.match(/TOPN\(\s*(\d+)/) || [])[1] || 0);
  const out = [], last = /2025/.test(dax) && !/2026/.test(dax) ? 0.91 : /Nov|2026, ?11/.test(dax) ? 0.94 : 1;
  const mcols = cols.filter(c => M[c]), isP = c => !M[c] && /month|date|year|week|quarter/i.test(c);
  if ((time || cols.some(isP)) && (mcols.length || cols.some(isP))) {
    const mem = mcols.length ? M[mcols[0]].slice(0, 4) : [null], ps = mcols.length ? months.slice(6) : months;
    ps.forEach((p, i) => mem.forEach((m, j) => { const r = {}; for (const c of cols) r[c] = M[c] ? m : /year\]$/i.test(c) ? `${MY[Number(p.slice(5, 7)) - 1]} 2026` : p; for (const a of al) r[`[${a}]`] = /period/.test(a) ? p : Math.round((mcols.length ? 260000 - j * 42000 + i * 5000 : 412000 + i * 9500) * (noise(i, j * 3) + 0.1)); out.push(r); }));
    return out;
  }
  if (cols.length === 2 && !topn) {   // each member of the first list with some of the second
    const A = (M[cols[0]] || list("Group", 4)).slice(0, 4), B = M[cols[1]] || list("Item", 4);
    A.forEach((x, i) => B.slice(i * 3, i * 3 + 3).forEach((y, j) => { const r = { [cols[0]]: x, [cols[1]]: y }; for (const a of al) r[`[${a}]`] = Math.round(320000 / (1 + i * 0.35 + j * 0.5)); out.push(r); }));
    return out;
  }
  for (let i = 0; i < (topn ? Math.min(topn, n) : n); i++) {
    const r = {};
    for (const c of cols) r[c] = /month/i.test(c) ? ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][i % 12] + " 2026" : /year/i.test(c) ? 2026 : /date/i.test(c) ? months[i % 12] : (M[c] || list(c.replace(/\[.*/, ""), 6))[i % n];
    al.forEach((a, k) => { r[`[${a}]`] = a === "__date" ? "2026-12-23" : /period/.test(a) ? months[i % 12]
      : /pct|share|ratio/.test(a) || pct.has(a) ? Math.round(1000 * (n > 1 ? 0.092 / (1 + i * 0.3) : 0.043)) / 1000
      : Math.round((time ? 412000 + i * 9500 : cols.length ? 940000 / (1 + i * 0.32) : 5214380) * (time || !cols.length ? noise(i, k) + 0.1 * last : last * (1 + k * 0.07 * (i % 2 ? 1 : -1)))); });
    out.push(r);
  }
  return out;
}
const Q = JSON.parse(fs.readFileSync(path.join(__dirname, "questions.json"), "utf8"));
const got = {}, real = global.fetch, ALL = ["kpi", "bar", "line", "diverging", "area", "gauge", "ribbon", "gantt", "tree", "column", "waterfall", "donut"];
global.fetch = async (u, i) => { if (/\/api\/query$/.test(String(u))) i = { ...i, body: JSON.stringify({ ...JSON.parse(i.body), chartTypes: ALL }) }; const r = await real(u, i); if (/\/api\/query$/.test(String(u))) { const q = JSON.parse(i.body).question; try { got[q] = { status: r.status, body: await r.clone().json() }; for (const o of [got[q].body, got[q].body.parts || {}]) for (const k of ["answer", "body"]) if (typeof o[k] === "string") o[k] = o[k].split("\n\nIn Ask My Model's data:")[0]; } catch { } } return r; };
const { run } = require(S + "tests/edge-battery.js");
const cases = Q.map(x => { const c = typeof x === "string" ? { q: x } : x; const nn = /customer/.test(c.q) ? 40 : /route/.test(c.q) ? 24 : /salesm/.test(c.q) ? 12 : /item/.test(c.q) ? 8 : 6; const f = y => ({ rows: y.none ? dax => { const m = dax.match(/'([^']+)'\[([^\]]*(?:name|Name)[^\]]*)\]/); return SHOPS.slice(5, 19).map(v => ({ [m ? `${m[1]}[${m[2]}]` : "x"]: v })); } : rows, summary: { "[__n]": y.none ? 14 : nn, "[__daysp]": 23 }, ...y, ...(y.then ? { then: y.then.map(f) } : {}) }); return f({ cat: "v", ...c }); });
run(cases, { members: M, title: "Sales Report", range: { from: "2025-01-01", to: "2026-12-23" }, coverage: { from: "2025-01-01", to: "2026-12-23" }, calendar: true }).then(out => {
  fs.writeFileSync(path.join(__dirname, "answers.json"), JSON.stringify(got, null, 1));
  for (const o of out) console.log(`${JSON.stringify(o.q)} -> ${o.status} ${o.mode} chart=${o.chart || "-"} ai=${o.ai} | ${o.answer.slice(0, 150)}`);
  process.exit(0);
}).catch(e => { console.error(e); process.exit(1); });
