"use strict";
// Where everything is in a bridge folder (one place, so a moved file is changed here only). No settings are read
// here: config.js reads .env. Every path is from this file's location, never from the folder a command was
// started in, so the bridge works when started from anywhere.
//
//   <bridge>\server.js, bridge-supervisor.js   the bridge and its keeper
//   <bridge>\.env                              this bridge's settings (the only one it reads)
//   <bridge>\src\                              the bridge's code, by job (config, logging, powerbi, auth, planner, answers)
//   <bridge>\data\                             word lists, business terms, glossaries, the saved sample model,
//                                              and this PC's own saved questions / learned examples / sign-in token
//   <bridge>\scripts\                          settings check, Service check, feedback report, start/stop/restart
//   <bridge>\tests\                            offline tests (tests\fixtures: report structures used only by tests)
//   <bridge>\logs\, models\, backup\           written while it runs
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const SRC_DIR = path.join(ROOT, "src");
const DATA_DIR = path.join(ROOT, "data");
const SCRIPTS_DIR = path.join(ROOT, "scripts");

// The bridge's own code: server.js and every module under src\ (not the keeper, scripts or tests), as paths
// relative to the bridge folder with "/" (the same on every PC). The keeper restarts the bridge when one of them
// changes; server.js logs a fingerprint of them, so two folders on different versions are visible in the log.
function codeFiles() {
  const out = ["server.js"];
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".js")) out.push(path.relative(ROOT, p).split(path.sep).join("/"));
    }
  };
  walk(SRC_DIR);
  return out.sort();
}

module.exports = { ROOT, DATA_DIR, SCRIPTS_DIR, codeFiles };
