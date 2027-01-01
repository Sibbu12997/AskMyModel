#!/usr/bin/env node
"use strict";
// Keeps a report's model knowledge that the Server Panel read from Power BI as an admin ("Update report knowledge",
// 17 Dec 2026): reads ONE payload from standard input ({ datasetId, name, info: { Tables, Columns, Measures,
// Relationships } }, the INFO.VIEW rows; or { datasetId, name, tmdl: { "tables/<t>.tmdl": text, "relationships.tmdl": text } },
// the model's own files without Power Query) and writes models\<dataset id>\definition.json, the same file the PBIP gives.
// Run by askmymodel-admin (receive-definition) as the bridge's own account, never as root:
//   node scripts/receive-definition.js --models <the bridge's models folder>   < payload.json
// Metadata only (names, formulas, descriptions, relationships); no sign-in, token or data ever reaches it.
// Exit 0: kept; 2: refused (shape, size); 3: the account that read it could not see the formulas.
const fs = require("fs");
const path = require("path");
const { definitionFromInfo, definitionFromTmdl } = require("../src/powerbi/model-definition");

const MAX_BYTES = 16 * 1024 * 1024;
const args = process.argv.slice(2);
const at = args.indexOf("--models");
const modelsDir = at >= 0 ? args[at + 1] : null;
const fail = (code, message) => { process.stdout.write(`${message}\n`); process.exit(code); };

if (!modelsDir || !path.isAbsolute(modelsDir)) fail(2, "ERROR: the models folder must be given (--models <absolute folder>)");
let st; try { st = fs.lstatSync(modelsDir); } catch { st = null; }
if (!st || !st.isDirectory()) fail(2, "ERROR: the models folder does not exist");

const chunks = []; let size = 0;
process.stdin.on("data", c => { size += c.length; if (size > MAX_BYTES) fail(2, "ERROR: the report knowledge is too large (16 MB at most)"); chunks.push(c); });
process.stdin.on("end", () => {
  let payload;
  try { payload = JSON.parse(Buffer.concat(chunks).toString("utf8").replace(/^﻿/, "")); } catch { fail(2, "ERROR: the report knowledge is not valid JSON"); }
  let made;
  // (the model's INFO.VIEW lists, or its own TMDL files exported as an admin: model-definition.js)
  try { made = payload && payload.tmdl ? definitionFromTmdl(payload) : definitionFromInfo(payload); } catch (e) { fail(2, `ERROR: ${String(e.message || e).slice(0, 200)}`); }
  const { def, measures, withFormula } = made;
  // the reason for all this: the formulas. An account without Write permission gets them empty (Power BI's rule)
  if (measures > 0 && withFormula < measures * 0.5) fail(3, `NO-FORMULAS: ${withFormula} of ${measures} figures came with their formula: the account that read "${def.model}" needs Write permission on it (Admin, Member or Contributor of its workspace)`);
  const dir = path.join(modelsDir, def.datasetId);
  const file = path.join(dir, "definition.json");
  for (const p of [dir, file]) { let s2; try { s2 = fs.lstatSync(p); } catch { s2 = null; } if (s2 && s2.isSymbolicLink()) fail(2, "ERROR: the model's folder is a link: left as it is"); }
  fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(def, null, 1), { mode: 0o640 });
  fs.renameSync(tmp, file);
  const n = def.tables.reduce((a, t) => ({ c: a.c + t.columns.length }), { c: 0 });
  process.stdout.write(`ok ${def.model}: ${def.tables.length} tables, ${n.c} columns, ${measures} figures (${withFormula} with their formula), ${def.relationships.length} relationships\n`);
});
