"use strict";
// Checks this bridge's settings and shows them, without showing any secret value.
//   node scripts\check-config.js            every setting, its value and where it came from (.env,
//                                           environment, or default); exit code 1 when a setting is not valid
//   node scripts\check-config.js --live     also: is the AI (Ollama) reachable with the model pulled, is the port free
//   node scripts\check-config.js --get port one plain value for scripts (port, logDir, mode, ...);
//                                           secrets refused
// Run it from any folder: it reads the .env of the bridge folder this script is in, never the current folder's.
const path = require("path");
const { ROOT } = require("../src/config/paths");
const args = process.argv.slice(2);
const getName = args[0] === "--get" ? args[1] : null;

let C;
try { C = require("../src/config/config"); }
catch (e) {
  if (getName) { console.error(e.message); process.exit(1); }
  console.log(`Ask My Model settings check (${ROOT})\n\n  FIX   ${String(e.message).replace(/\n/g, "\n        ")}`);
  process.exit(1);
}
const { CONFIG, ENV, describeConfig } = C;

if (getName) {
  const SECRET = /key|secret|token|password/i;
  if (!Object.prototype.hasOwnProperty.call(CONFIG, getName) || SECRET.test(getName) || getName === "service") { console.error(`unknown or secret setting: ${getName}`); process.exit(2); }
  const v = CONFIG[getName];
  console.log(v === null || v === undefined ? "" : Array.isArray(v) ? v.join(",") : String(v));
  process.exit(0);
}

(async () => {
  console.log(`Ask My Model settings check: ${CONFIG.mode === "service" ? "Service Test" : "Local (Desktop)"} bridge in ${ROOT}\n`);
  if (ENV.skipped) console.log("  NOTE  .env not read (ASKMYMODEL_ENV_FILE=off)");
  else if (!ENV.exists) console.log(`  NOTE  no .env in this folder: defaults and environment variables only (copy ${CONFIG.mode === "service" ? "service.env.example" : ".env.example"} to .env)`);
  else console.log(`  OK    .env read: ${ENV.loaded.length} setting(s) from ${ENV.file}`);
  // (a Windows environment variable wins over .env: worth knowing when a change in .env seems to do nothing)
  if (ENV.shadowed.length) console.log(`  NOTE  set in .env but ALSO in the environment, so the environment's value is used: ${ENV.shadowed.join(", ")}`);
  const rows = describeConfig();
  const w = Math.max(...rows.map(r => r.name.length));
  console.log("\n  Setting".padEnd(w + 4) + "  Value  (from)");
  for (const r of rows) {
    const v = r.value === null || r.value === undefined || r.value === "" ? "(empty)" : Array.isArray(r.value) ? r.value.join(", ") : String(r.value);
    console.log(`  ${r.name.padEnd(w)}  ${v}  (${r.source})`);
  }
  let failed = 0;
  if (args.includes("--live")) {
    console.log("");
    // the AI: reachable, and the model pulled
    try {
      const r = await fetch(`${CONFIG.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
      const names = ((await r.json()).models || []).map(m => m.name);
      if (names.some(n => n === CONFIG.ollamaModel || n === `${CONFIG.ollamaModel}:latest`)) console.log(`  OK    Ollama at ${CONFIG.ollamaUrl} has ${CONFIG.ollamaModel}`);
      else { failed++; console.log(`  FIX   Ollama at ${CONFIG.ollamaUrl} does not have ${CONFIG.ollamaModel}\n        -> run: ollama pull ${CONFIG.ollamaModel}   (or set ASKMYMODEL_OLLAMA_MODEL to one of: ${names.join(", ") || "none pulled"})`); }
    } catch (e) { failed++; console.log(`  FIX   Ollama not reachable at ${CONFIG.ollamaUrl} (${e.cause?.code || e.message})\n        -> start Ollama, or set ASKMYMODEL_OLLAMA_URL`); }
    // the port: free, or used by this bridge already
    await new Promise(resolve => {
      const s = require("net").createServer();
      s.once("error", async () => {
        let mine = false;
        try { const r = await fetch(`http://127.0.0.1:${CONFIG.port}/ping`, { signal: AbortSignal.timeout(3000) }); mine = Boolean((await r.json()).pid); } catch { /* not a bridge */ }
        if (mine) console.log(`  OK    port ${CONFIG.port}: an Ask My Model bridge is already running on it`);
        else { failed++; console.log(`  FIX   port ${CONFIG.port} is used by another program\n        -> set ASKMYMODEL_PORT to a free port`); }
        resolve();
      });
      s.listen(CONFIG.port, "127.0.0.1", () => { console.log(`  OK    port ${CONFIG.port} is free`); s.close(resolve); });
    });
  }
  console.log(`\n${failed ? `${failed} thing(s) to fix.` : "Settings are valid."} Settings are read when the bridge starts: restart it after changing .env (${require("../src/config/hints").hint("restartBridge")}).`);
  console.log(`(Secret values are never shown. Log folder: ${path.relative(ROOT, CONFIG.logDir) || "."})`);
  process.exit(failed ? 1 : 0);
})();
