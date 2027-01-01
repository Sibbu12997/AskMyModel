"use strict";
// Service mode: checks everything it needs, one line each, before trying it in the Service.
// Run: check-service.cmd on Windows (or: node scripts\check-service.js); on the Linux server, as the bridge's account:
//      sudo -u askmymodel node scripts/check-service.js
const fs = require("fs");
let CONFIG;
// (settings the bridge refuses to start with: the reason, without a stack trace)
try { ({ CONFIG } = require("../src/config/config")); }
catch (e) { console.log(`Ask My Model - Power BI Service test: checking the setup\n\n  FIX   ${e.message}`); process.exit(1); }

const ok = (msg) => console.log(`  OK    ${msg}`);
const bad = (msg, fix) => { console.log(`  FIX   ${msg}${fix ? `\n        -> ${fix}` : ""}`); failed++; };
let failed = 0;
const { hint, LINUX } = require("../src/config/hints");

(async () => {
  console.log("Ask My Model - Power BI Service test: checking the setup\n");
  const svc = CONFIG.service;
  if (!svc) { bad("this folder is not set up for Service mode", `copy service.env.example to .env and fill it in (Ask My Model documentation, "Settings")`); return done(); }
  ok(`settings read; test server port ${CONFIG.port}`);
  ok("each visual answers from the report in its own Report link, as the signed-in viewer (no default model)");
  for (const n of require("../src/config/config").CONFIG_NOTICES) console.log(`  NOTE  ${n}`);
  if (svc.publicUrl) ok(`public address the visual is built with: ${svc.publicUrl} (ASKMYMODEL_PUBLIC_URL)`);
  else console.log(`  NOTE  ASKMYMODEL_PUBLIC_URL is not set: start the tunnel (${hint("startTunnel")}), put its https address there, ${hint("restartBridge")}, then ${hint("stampVisual")}.`);

  // per-viewer sign-in (always on): the app registration answers
  try {
    const scope = `${CONFIG.pbiResource}/Dataset.Read.All ${CONFIG.pbiResource}/Report.Read.All offline_access openid profile`;
    const r = await fetch(`${CONFIG.authHost}/${encodeURIComponent(svc.tenantId)}/oauth2/v2.0/devicecode`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: svc.clientId, scope }).toString(), signal: AbortSignal.timeout(CONFIG.pbiApiTimeoutMs) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.device_code) ok("viewer sign-in ready (each viewer's questions run as them; permissions Dataset.Read.All and Report.Read.All)");
    else bad(`viewer sign-in can't start: ${j.error_description ? String(j.error_description).split(/\r?\n/)[0] : r.status}`, "check the app registration: client id, tenant id, Authentication > Allow public client flows = Yes, delegated permissions Power BI Service > Dataset.Read.All and Report.Read.All");
  } catch (e) { bad(`viewer sign-in check failed: ${e.message}`); }

  // the server's own account: only for the reports in ASKMYMODEL_SERVICE_ALLOWED_REPORTS (and this check)
  if (svc.allowedReports.length || svc.testReportLink) {
    const { getToken } = require("../src/powerbi/powerbi-service");
    let signedIn = false;
    try { await getToken(true); signedIn = true; ok(`server account signed in (Azure CLI): used only to look up the ${svc.allowedReports.length} allowlisted report(s), never for data`); }
    catch (e) { bad(`not signed in to Power BI: ${e.detail || e.message}`, hint("azLogin")); }
    if (signedIn && svc.testReportLink) {
      try {
        const m = await require("../src/powerbi/service-models").modelForLink(svc.testReportLink);
        ok(`the test Report link's report uses semantic model ${m.datasetId} ("${m.name}")`);
      } catch (e) { bad(`ASKMYMODEL_SERVICE_TEST_REPORT_LINK could not be looked up: ${e.message}`, e.detail ? `Power BI said: ${String(e.detail).replace(/\s+/g, " ").slice(0, 200)}` : ""); }
    }
  } else ok("server account not used at all (no ASKMYMODEL_SERVICE_ALLOWED_REPORTS)");
  const pinnedN = Object.keys(svc.reportModels || {}).length;
  if (pinnedN) ok(`${pinnedN} report(s) with a named model (ASKMYMODEL_SERVICE_REPORT_MODELS): viewers with a sharing link or an app (no workspace role) can ask there, as themselves, with Read + Build on the model`);
  else if (!svc.allowedReports.length) console.log("  NOTE  viewers without a workspace role (sharing link, app) are refused: name the report's model in ASKMYMODEL_SERVICE_REPORT_MODELS to let them ask");

  // the running bridge, through its admin check (this PC only, with the access key)
  try {
    const r = await fetch(`http://127.0.0.1:${CONFIG.port}/api/admin/check`, { headers: { "X-AskMyModel-Key": svc.accessKey }, signal: AbortSignal.timeout(5000) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) ok(`the bridge is running (${j.version}), ${j.signedIn} viewer(s) signed in`);
    else console.log("  NOTE  the bridge on this port did not answer the admin check (an older version, or not started yet).");
  } catch { console.log(`  NOTE  the bridge is not running yet: ${hint("startBridge")}`); }
  if (svc.publicUrl) {
    try {
      const r = await fetch(`${svc.publicUrl}/ping`, { signal: AbortSignal.timeout(10000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) ok(`the public address answers (${svc.publicUrl})`);
      else bad(`the public address did not answer as an Ask My Model bridge (${r.status})`, `${hint("startTunnel")}; if its address changed, put the new one in ASKMYMODEL_PUBLIC_URL, ${hint("restartBridge")}, then ${hint("stampVisual")}`);
    } catch { bad(`the public address does not answer: ${svc.publicUrl}`, `the tunnel is not running or its address changed: ${hint("startTunnel")}; update ASKMYMODEL_PUBLIC_URL, ${hint("restartBridge")}, then ${hint("stampVisual")}`); }
  }

  // the local AI
  try {
    const r = await fetch(`${CONFIG.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
    const tags = await r.json();
    const has = (tags.models || []).some(m => String(m.name).startsWith(CONFIG.ollamaModel));
    if (has) ok(`local AI ready (${CONFIG.ollamaModel})`); else bad(`Ollama is running but ${CONFIG.ollamaModel} is not installed`, `ollama pull ${CONFIG.ollamaModel}`);
  } catch { bad("Ollama is not running", hint("startOllama")); }

  // other users on this computer (Windows: Get-Acl; Linux: the file's mode): the access key, a saved token and the bridge's code must be yours only
  const { broadAccess } = require("../src/auth/file-access");
  const path = require("path");
  const { ROOT, DATA_DIR } = require("../src/config/paths");
  for (const f of [path.join(ROOT, ".env"), path.join(DATA_DIR, "pbi-token.txt"), path.join(ROOT, "server.js")].filter(f => fs.existsSync(f))) {
    const open = await broadAccess(f);
    if (open === null) continue;   // couldn't check
    if (open.length) bad(`${path.basename(f)} can be ${/Modify|Write|FullControl/i.test(open.map(o => o.rights).join()) ? "changed" : "read"} by ${[...new Set(open.map(o => o.who))].join(", ")} on this computer`, hint("lockFolder"));
    else ok(`${path.basename(f)} is private to ${LINUX ? "the bridge's account" : "you (and SYSTEM / Administrators)"}`);
  }

  done();
})();
function done() {
  console.log(failed ? `\n${failed} thing(s) to fix before testing in the Service.` : `\nAll set. Next: ${hint("startBridge")}, then ${hint("startTunnel")}.`);
  process.exit(failed ? 1 : 0);
}
