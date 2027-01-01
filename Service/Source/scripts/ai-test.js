#!/usr/bin/env node
"use strict";
// askmymodel-admin ai-test (21 Dec 2026): one tiny call to the cloud AI with this server's settings (.env: provider,
// address, model, key), whichever AI is chosen now, so a key can be checked before the cloud is switched on.
// Prints exactly one JSON line { ok, provider, model, ms | why, detail } and never the key. Exit 0 = works, 3 = not.
// (review) settings the bridge can't read (a hand-edited .env) are said as such, in that one line.
let cloud;
try { cloud = require("../src/planner/cloud-ai"); }
catch { process.stdout.write(JSON.stringify({ ok: false, why: "settings not valid" }) + "\n"); process.exit(3); }
cloud.testCloud({ timeoutMs: 15000 }).then(
  r => { process.stdout.write(JSON.stringify(r) + "\n"); process.exit(r.ok ? 0 : 3); },
  () => { process.stdout.write(JSON.stringify({ ok: false, why: "failed" }) + "\n"); process.exit(3); });
