"use strict";
// Log files are kept to a size: when one passes maxBytes it becomes <name>.1 (the older ones move up to
// <name>.<keep>, and the oldest is deleted). Used by the bridge's own log (logger.js) and by the keeper for
// both logs it writes (bridge-supervisor.js). Logs hold questions and query structure, so they are not kept
// for ever (before 21 Oct 2026 nothing was ever removed).
const fs = require("fs");

const { CONFIG } = require("../config/config");
// (ASKMYMODEL_LOG_MAX_MB, default 10; ASKMYMODEL_LOG_KEEP, default 5)
const MAX_BYTES = CONFIG.logMaxMb * 1024 * 1024;
const KEEP = CONFIG.logKeep;

function rotate(file, { maxBytes = MAX_BYTES, keep = KEEP } = {}) {
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return false; }
  if (size < maxBytes) return false;
  try {
    try { fs.unlinkSync(`${file}.${keep}`); } catch { /* not there */ }
    for (let i = keep - 1; i >= 1; i--) { try { fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`); } catch { /* not there */ } }
    fs.renameSync(file, `${file}.1`);
    return true;
  } catch { return false; }   // (a file held open elsewhere on Windows, e.g. by show-bridge-log.cmd, is tried again later)
}

module.exports = { rotate, MAX_BYTES, KEEP };
