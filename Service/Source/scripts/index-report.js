#!/usr/bin/env node
"use strict";
// Makes data\dashboards\<report>.json from a report's PBIR folder: which figure each chart, card and table on
// the report's pages shows, the name the page gives it and the lists it is broken down by (report-layout.js).
// The bridge then answers a question asked in the dashboard's words with the dashboard's figure
// (dashboard-words.js): "cancelled order amount" is the "Cancelled Order Amount" card, not the order count.
//
//   node scripts\index-report.js "C:\AskMyModel\Reports\Reference\<Report>.Report" --model "<report title>" [--model "<other title>"]
//   (--model: the report title(s) this layout is for, as the bridge sees them; the file is only ever used for those)
//   (--out <file>: another output file)
//
// Then name the file in the report's glossary: "dashboard": "../dashboards/<report>.json".
// Reads only; the PBIP is never changed. Keeps metadata only (page names, titles, field names, labels).
const fs = require("fs");
const path = require("path");
const { readReportFolder } = require("../src/powerbi/report-layout");

const args = process.argv.slice(2);
const src = args.find((a, i) => !a.startsWith("--") && !["--model", "--out", "--semantic", "--definition"].includes(args[i - 1]));
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const models = args.map((a, i) => (args[i - 1] === "--model" ? a : null)).filter(Boolean);
const outArg = (() => { const i = args.indexOf("--out"); return i >= 0 ? args[i + 1] : null; })();
if (!src || !models.length) { console.error('Usage: node scripts\\index-report.js "<path>\\<Report>.Report" --model "<report title>" [--model "<title>"] [--out <file>]'); process.exit(2); }
const layout = readReportFolder(path.resolve(src));
// The model's measure DAX (the Power BI Service never gives it to a viewer): which figures only apply the page's
// period picker to another figure, worked out here once. From --semantic "<...>.SemanticModel", --definition
// "<models\<Model>\definition.json>", or the .SemanticModel folder next to the report.
const { parseSemanticModelFolder } = require("../src/powerbi/model-definition");
const { periodBase } = require("../src/planner/dashboard-words");
let def = null;
const sib = path.resolve(src).replace(/\.Report$/i, ".SemanticModel");
try {
  if (opt("--definition")) def = JSON.parse(fs.readFileSync(path.resolve(opt("--definition")), "utf8"));
  else if (opt("--semantic")) def = parseSemanticModelFolder(path.resolve(opt("--semantic")));
  else if (sib !== path.resolve(src) && fs.existsSync(sib)) def = parseSemanticModelFolder(sib);
} catch (e) { console.warn(`model not read (${e.message}); period-picker figures are worked out live instead`); }
if (def) {
  const byName = new Map(def.tables.flatMap(t => (t.measures || []).map(m => [m.name.toLowerCase(), { name: m.name, expression: m.expression }])));
  const dateTable = (def.tables.find(t => /^(calendar|date|dates|dim ?date)$/i.test(t.name)) || {}).name || null;
  for (const v of layout.visuals) for (const f of v.figures) {
    const n = (String(f.measure).match(/\[(.+)\]$/) || [])[1];
    if (!n || f.aggregate) continue;
    const b = periodBase(n, byName, dateTable);
    if (b && b.toLowerCase() !== n.toLowerCase()) f.base = b;
  }
}
const out = outArg ? path.resolve(outArg) : path.join(__dirname, "..", "data", "dashboards", `${layout.report.replace(/[^\w\- ]+/g, "_").slice(0, 80)}.json`);
const doc = {
  _readme: "Made by scripts\\index-report.js from the report's pages (metadata only). Run it again after the report's pages change.",
  model: models, report: layout.report, generatedAt: new Date().toISOString(), pages: layout.pages, visuals: layout.visuals
};
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(`${out}.tmp`, JSON.stringify(doc, null, 1));
fs.renameSync(`${out}.tmp`, out);
console.log(`${layout.report}: ${layout.pages.length} pages, ${layout.visuals.length} visuals with figures -> ${out}`);
