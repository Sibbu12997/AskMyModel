"use strict";
// Edge-case battery (24 Nov 2026): many kinds of question through the real bridge code on the sales reportmodel,
// with a fake Power BI that answers every query with plausible rows (from the DAX's own columns) and a fake AI
// that returns nothing usable unless a case gives it a plan. Prints, per question: the reply's kind, chart, the
// first line of the answer, and the ready questions: a report to read (node edge-battery.js). replies.test.js
// runs it with assertions.
process.env.ASKMYMODEL_AUTO_MODEL = "off";
process.env.ASKMYMODEL_MODE = process.env.BATTERY_MODE || "desktop";
const fs = require("fs");
const path = require("path");
const http = require("http");
const { PassThrough } = require("node:stream");
const { EventEmitter } = require("node:events");
const cp = require("node:child_process");

const MEMBERS = { "Regions[Region Name]": ["North", "South", "East", "West", "Central"], "Customers[Customer Name]": ["Customer 1", "Customer 2", "Customer 3", "Customer 4", "Customer 5"] };
let current = null, queries = 0, daxLog = [];
const ok = rows => ({ code: 0, out: { ok: true, port: 1, adomd: "x", columns: Object.keys(rows[0] || {}), rows, truncated: false } });
function rowsFor(dax) {
  if (current?.rows) return typeof current.rows === "function" ? current.rows(dax) : current.rows;
  const head = dax.split(/"__/)[0];
  const cols = [...new Set([...head.matchAll(/'([^']+)'\[([^\]]+)\]/g)].map(m => `${m[1]}[${m[2]}]`))];
  const aliases = [...new Set([...dax.matchAll(/"(__[a-z0-9_]+)"/gi)].map(m => m[1]))];
  // measures shown as a % (name says so) come back as fractions, like Power BI returns them
  const pctAlias = new Set([...dax.matchAll(/"(__[a-z0-9_]+)",\s*(?:'[^']*')?\[([^\]]*(?:%|ratio|rate|share)[^\]]*)\]/gi)].map(m => m[1]));
  const n = cols.length ? 5 : 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = {};
    for (const c of cols) {
      if (/date|Date\]/.test(c)) r[c] = `2024-0${7 + (i % 3)}-${String(1 + i).padStart(2, "0")}T00:00:00`;
      else if (/Month|month/.test(c)) r[c] = ["Jul 2024", "Aug 2024", "Sep 2024", "Jul 2024", "Aug 2024"][i];
      else if (/Year/.test(c)) r[c] = 2024;
      else r[c] = (MEMBERS[c] || [`${c.replace(/\[.*/, "")} ${i + 1}`])[i % 5];
    }
    // (__date: the first / last date with data, as Power BI returns it for a date question; MINX = the first)
    for (const a of aliases) r[`[${a}]`] = a === "__date" ? (/"__date", VAR __x = MINX\(/.test(dax) ? "2024-09-02" : "2024-09-24")
      : /period/.test(a) ? `2024-0${7 + (i % 3)}-01T00:00:00` : (/pct|share|ratio|^__c1$/.test(a) || pctAlias.has(a)) ? 0.11 * (n - i) : 1000 * (n - i) + 37;
    out.push(r);
  }
  return out;
}
// (3 Dec 2026, opts.calendar) the report's date table as a normal calendar, Jan of the first year to Dec of the last,
// with week numbers as Dim_Calendar[Week Number] = WEEKNUM([Date], 2) gives them (Monday start, week 1 holds 1 Jan):
// the bridge's calendar query (reports.js loadCalendar) gets each week's first and last date, "N|YYYY"
let fakeCalendar = null;
// (3 Dec 2026, opts.coverage) the figure's own first/last date with data (default: Jul-Sep 2024)
let fakeCoverage = null;
// (3 Dec 2026) names looked up in the lists (a case's "lookups": a time word must never be one)
let lookups = 0;
function weekNumberRows({ from, to }) {
  const rows = [];
  for (let y = Number(from); y <= Number(to); y++) {
    const jan1 = Date.UTC(y, 0, 1), off = (new Date(jan1).getUTCDay() + 6) % 7;
    let cur = null;
    for (let t = jan1; new Date(t).getUTCFullYear() === y; t += 86400000) {
      const n = Math.floor(((t - jan1) / 86400000 + off) / 7) + 1, day = new Date(t).toISOString().slice(0, 10);
      if (!cur || cur.n !== n) { cur = { n, "[l]": `${n}|${y}`, "[s]": day, "[e]": day }; rows.push(cur); } else cur["[e]"] = day;
    }
  }
  return rows.map(({ n, ...r }) => r);
}
cp.spawn = () => {
  const c = new EventEmitter(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.stdin = new PassThrough(); c.kill = () => {};
  let input = ""; c.stdin.on("data", d => input += d);
  c.stdin.on("finish", () => {
    const req = JSON.parse(input);
    let b;
    if (fakeCalendar && /"__s", MIN\(/.test(req.dax)) b = ok(/& "\|" &/.test(req.dax) ? weekNumberRows(fakeCalendar) : []);
    else if (/"__covfrom"/.test(req.dax)) b = ok([{ "[__covfrom]": fakeCoverage?.from || "2024-07-01", "[__covto]": fakeCoverage?.to || "2024-09-30", "[__calfrom]": "2022-01-01", "[__calto]": "2024-12-31" }]);
    else if (/"__flagcol"/.test(req.dax)) b = ok([]);
    // (3 Dec 2026) a word looked for inside the members' names, per list (member-words.js containsMembers), and the
    // members of one list near a word (nearValues): from the case's members
    else if (/"__cn", 1\)/.test(req.dax) && ++lookups) {
      const text = ((req.dax.match(/CONTAINSSTRING\([^,]+, "((?:[^"]|"")*)"\)/) || [])[1] || "").replace(/""/g, '"').toLowerCase();
      b = ok([...req.dax.matchAll(/ROW\("c", "((?:[^"]|"")+)"/g)].map(m => {
        const col = m[1].replace(/""/g, '"'), hits = (MEMBERS[col] || []).filter(v => v.toLowerCase().includes(text)).sort();
        return { "[c]": col, "[n]": hits.length || null, "[v]": hits[0] || null, "[__cn]": 1 };
      }));
    }
    // (2.2.51) a name looked for word by word inside the members (member-words.js wordsMembers)
    else if (/"__wd", 1\)/.test(req.dax) && ++lookups) {
      b = ok(req.dax.split(/ROW\("c", /).slice(1).map(part => {
        const col = (part.match(/^"((?:[^"]|"")+)"/) || [])[1].replace(/""/g, '"');
        const groups = [...new Set([...part.matchAll(/\((CONTAINSSTRING\([^()]*\)(?: \|\| CONTAINSSTRING\([^()]*\))*)\)/g)].map(g => g[1]))]
          .map(g => [...g.matchAll(/CONTAINSSTRING\([^,]+, "((?:[^"]|"")*)"\)/g)].map(x => x[1].replace(/""/g, '"').toLowerCase()));
        const hits = (MEMBERS[col] || []).filter(v => groups.every(fs => fs.some(f => v.toLowerCase().includes(f)))).sort();
        return { "[c]": col, "[n]": hits.length || null, "[v]": hits.join("|") || null, "[__wd]": 1 };
      }));
    }
    else if (/^EVALUATE TOPN\(200, FILTER\(VALUES\(/.test(req.dax) && ++lookups) {
      const m = req.dax.match(/VALUES\('((?:[^']|'')+)'\[([^\]]+)\]\)/), col = m ? `${m[1].replace(/''/g, "'")}[${m[2]}]` : "";
      const stems = [...req.dax.matchAll(/CONTAINSSTRING\([^,]+, "((?:[^"]|"")*)"\)/g)].map(x => x[1].toLowerCase());
      b = ok((MEMBERS[col] || []).filter(v => stems.some(s => v.toLowerCase().includes(s))).map(v => ({ [`${col}`]: v })));
    }
    else if (/FIRSTNONBLANK/.test(req.dax) && ++lookups) b = ok([...req.dax.matchAll(/ROW\("c", "((?:[^"]|"")+)", "v", [^=]+= (?:"((?:[^"]|"")*)"|(-?\d+(?:\.\d+)?))\)/g)].map(m => {
      // (2.2.50: a number code is looked up as a number: "customercode = 100245")
      const col = m[1].replace(/""/g, '"'), text = m[2] !== undefined ? m[2].replace(/""/g, '"') : m[3];
      const hit = (MEMBERS[col] || []).find(v => v.toLowerCase() === text.toLowerCase());
      return { "[c]": col, "[v]": hit || null };
    }));
    // (3 Dec 2026: a case's "summary" is the side query's reply, e.g. the ties at the cut of a top N)
    else if (/^EVALUATE ROW\("__(n|daysp)"|RETURN ROW\("__n"/.test(req.dax)) b = ok([current?.summary || { "[__n]": 5, "[__daysp]": 92 }]);
    else {
      queries++; daxLog.push(req.dax); if (process.env.BATTERY_DAX) process.stderr.write(`\n--DAX--\n${req.dax}\n`);
      if (current?.fail) b = { code: 3, err: { ok: false, stage: "execute", message: current.fail } };
      else b = ok(current?.empty ? rowsFor(req.dax).slice(0, 1).map(x => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, /^\[__m/.test(k) ? null : v]))) : rowsFor(req.dax));   // (empty: Power BI has no value)
    }
    setTimeout(() => { if (b.out) c.stdout.end(JSON.stringify(b.out)); else c.stdout.end(); if (b.err) c.stderr.end(JSON.stringify(b.err)); else c.stderr.end(); c.emit("close", b.code); }, 1);
  });
  return c;
};
let aiCalls = 0, caseCalls = 0, casePrompts = [];   // (3 Dec 2026) a case's "ai" may be a list: one reply per AI call, the last repeated
const ollama = http.createServer((q, r) => { let body = ""; q.on("data", d => body += d); q.on("end", () => {
  if (q.url === "/api/tags") return r.end(JSON.stringify({ models: [{ name: "qwen2.5:3b-instruct" }] }));
  aiCalls++;
  if (current?.aiDown) { r.statusCode = 500; return r.end("boom"); }
  try { const m = JSON.parse(body).messages; casePrompts.push(String(m[m.length - 1].content || "")); } catch { /* not a chat call */ }
  const reply = Array.isArray(current?.ai) ? current.ai[Math.min(caseCalls++, current.ai.length - 1)] : current?.ai;
  r.end(JSON.stringify({ message: { content: typeof reply === "string" ? reply : JSON.stringify(reply || {}) }, prompt_eval_count: 10, eval_count: 2 }));
}); });

async function run(CASES, opts = {}) {
  if (opts.members) Object.assign(MEMBERS, opts.members);
  fakeCoverage = opts.coverage || null;
  await new Promise(r => ollama.listen(0, "127.0.0.1", r));
  require("../src/config/config").CONFIG.ollamaUrl = `http://127.0.0.1:${ollama.address().port}`;
  const warn = console.warn, log = console.log; console.warn = () => {}; console.log = () => {};
  const server = require("../server");
  const { catalogFromInfo } = require("../src/powerbi/model-catalog");
  const { infoFromDefinition } = require("./semantic-fixture");
  const def = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", opts.fixture || "synthetic-finance-model.json"), "utf8"));
  if (opts.calendar) fakeCalendar = typeof opts.calendar === "object" ? opts.calendar : { from: (opts.range?.from || "2024-07-01").slice(0, 4), to: (opts.range?.to || "2024-09-30").slice(0, 4) };
  // (opts.info: a model as the Service gives it, INFO rows { Tables, Columns, Measures, Relationships })
  await server._test.useCatalog(catalogFromInfo(opts.info || infoFromDefinition(def, { withDax: opts.withDax !== false }), "fixture"), opts.title || "Sales Dashboard");
  server._test.setDataRange(opts.range || { from: "2024-07-01", to: "2024-09-30" });   // (withDax: false = as the Service gives a model: no measure DAX)
  const srv = server.app.listen(0, "127.0.0.1");
  await new Promise(r => srv.once("listening", r));
  console.warn = warn; console.log = log;
  const port = srv.address().port;
  const out = [];
  for (const c0 of CASES) {
    const conv = `edge-${Math.random().toString(36).slice(2, 10)}-00000000`;
    for (const c of [c0, ...(c0.then || [])]) {
      current = c; daxLog = []; caseCalls = 0; casePrompts = [];
      const a0 = aiCalls, q0 = queries, l0 = lookups;
      const r = await fetch(`http://127.0.0.1:${port}/api/query`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: c.q, conversation: c.noChat ? undefined : conv, chartTypes: ["kpi", "bar", "line", "column", "donut", "table", "diverging", "waterfall"] }) });
      let body = {}; try { body = await r.json(); } catch { body = { mode: `http ${r.status}` }; }
      const ans = String(body.answer || body.error || "").replace(/\s+/g, " ");
      const p = body.plan || {};
      out.push({ cat: c0.cat, q: c.q, status: r.status, mode: body.mode, kind: body.kind || "", chart: body.chart?.type || body.chartType || body.visual?.type || "", ai: aiCalls - a0, queries: queries - q0, lookups: lookups - l0,
        plan: body.plan ? `${(p.measures || []).join("+")}${p.groupBy?.length ? ` by ${p.groupBy.join(",")}` : ""}${p.top ? ` top${p.top}` : ""}${(p.filters || []).length ? ` where ${p.filters.map(f => `${f.column}${f.operator}${f.value ?? ""}`).join(",")}` : ""}` : "",
        full: ans, raw: String(body.answer || body.error || ""), dax: daxLog.slice(), answer: ans.slice(0, 220), sugg: (body.suggestions || []).map(s => s.label || s).slice(0, 4).join(" | "),
        // (2.2.21) the plan answered and the "Understood as" parts ("kind:text[number of choices]")
        prompts: casePrompts.slice(), suggestions: body.suggestions || [], suggestionsTitle: body.suggestionsTitle || "",
        planObj: body.plan || null, view: body.view, understood: (body.understood?.parts || []).map(p => `${p.kind}:${p.text}[${(p.options || []).length}]`) });
    }
  }
  srv.close(); ollama.close();
  return out;
}
module.exports = { run };
if (require.main === module) {
  const cases = require(process.env.BATTERY_CASES || "./edge-battery-cases.js");
  run(cases, cases.options || {}).then(out => {
    if (process.env.BATTERY_JSON) fs.writeFileSync(process.env.BATTERY_JSON, JSON.stringify(out, null, 1));
    for (const o of out) console.log(`\n[${o.cat}] ${JSON.stringify(o.q)}\n  -> ${o.status} ${o.mode}${o.kind ? `/${o.kind}` : ""} chart=${o.chart || "-"} ai=${o.ai} q=${o.queries} ${o.plan}\n  "${o.answer}"${o.sugg ? `\n  chips: ${o.sugg}` : ""}`);
    process.exit(0);
  }).catch(e => { console.error(e); process.exit(1); });
}
