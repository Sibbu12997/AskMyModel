#!/usr/bin/env node
"use strict";
// Makes models\<Model>\definition.json from a report's PBIP semantic model folder (TMDL), for the AI's
// question context (src\powerbi\model-definition.js says what it holds and how it is used).
//
//   node scripts\index-model.js "C:\AskMyModel\Reports\Reference\<Model>.SemanticModel"            -> models\<Model>\definition.json
//   node scripts\index-model.js "<...>.SemanticModel" --id <dataset id>                 -> models\<dataset id>\definition.json
//   node scripts\index-model.js "<...>.SemanticModel" --out <file>                      -> that file
//   node scripts\index-model.js "<model script>.tmdl" --name "<semantic model name>"     -> models\<name>\definition.json
//   (models = this bridge's models folder; another one with --models <folder>, e.g. the one ASKMYMODEL_SERVICE_MODELS_DIR names)
//
// Reads only; the PBIP is never changed. Keeps metadata only (names, types, DAX of measures, descriptions,
// folders, relationships); never Power Query code, connection details, security roles or data.
// Run it again after the model changes (the bridge picks the new file up by itself; a file that no longer
// matches the live model is ignored).
const fs = require("fs");
const path = require("path");
const { parseSemanticModelFolder, parseTmdlScript } = require("../src/powerbi/model-definition");

const args = process.argv.slice(2);
const src = args.find((a, i) => !a.startsWith("--") && !["--id", "--out", "--models", "--name"].includes(args[i - 1]));
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
if (!src) { console.error('Usage: node scripts\\index-model.js "<path>\\<Model>.SemanticModel" [--id <dataset id>] [--models <folder>] [--out <file>]'); process.exit(2); }
// a folder (<Model>.SemanticModel) or one TMDL script file of the whole model (Desktop's TMDL view, Tabular Editor,
// an XMLA script of the published model): then --name <semantic model name> (or --id) says which model it is
const def = fs.statSync(path.resolve(src)).isDirectory() ? parseSemanticModelFolder(path.resolve(src))
  : parseTmdlScript(fs.readFileSync(path.resolve(src), "utf8"), opt("--name") || opt("--id") || path.basename(src).replace(/\.[^.]+$/, ""));
const modelsDir = opt("--models") ? path.resolve(opt("--models")) : path.join(__dirname, "..", "models");
const key = String(opt("--id") || def.model).replace(/[^\w\- ]+/g, "_").slice(0, 80);
const out = opt("--out") ? path.resolve(opt("--out")) : path.join(modelsDir, key, "definition.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(`${out}.tmp`, JSON.stringify(def, null, 1));
fs.renameSync(`${out}.tmp`, out);
const n = def.tables.reduce((a, t) => ({ m: a.m + t.measures.length, c: a.c + t.columns.length }), { m: 0, c: 0 });
console.log(`${def.model}: ${def.tables.length} tables, ${n.c} columns, ${n.m} measures, ${def.relationships.length} relationships -> ${out}`);
