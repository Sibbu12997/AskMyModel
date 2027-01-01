"use strict";
// How the service has done in the last hour (31 Dec 2026): answer times, what failed and how, Power BI's own times, and the longest moment
// it could not answer anybody. Counts, times and kinds only: never a person, a question or a figure. Kept in memory; one log line an hour.
const { monitorEventLoopDelay } = require("perf_hooks");
const { log } = require("../logging/logger");
const HOUR = 3600e3, MAX = 5000;
let answers = [], reads = [], held = monitorEventLoopDelay({ resolution: 20 }), hourTimer = null;
held.enable();
const at = (list, p) => (list.length ? list[Math.min(list.length - 1, Math.ceil(list.length * p) - 1)] : null);
const keep = (list, x) => { list.push(x); if (list.length > MAX) list.shift(); if (!hourTimer) { hourTimer = setInterval(() => { const s = lastHour(); if (s.questions) log("pulse", "last_hour", { ...s, failedKinds: Object.entries(s.failedKinds).map(([k, n]) => `${k} ${n}`).join(", ") || "none" }); held.reset(); }, HOUR); hourTimer.unref?.(); } };
function noteAnswer(ms, failedKind = null) { keep(answers, { at: Date.now(), ms, kind: failedKind }); }
function noteRead(ms, ok) { keep(reads, { at: Date.now(), ms, ok }); }
function lastHour() {
  const from = Date.now() - HOUR; answers = answers.filter(x => x.at >= from); reads = reads.filter(x => x.at >= from);
  const a = answers.map(x => x.ms).sort((x, y) => x - y), r = reads.map(x => x.ms).sort((x, y) => x - y), failedKinds = {};
  for (const x of answers) if (x.kind) failedKinds[x.kind] = (failedKinds[x.kind] || 0) + 1;
  return { questions: a.length, halfWithinMs: at(a, 0.5), most95WithinMs: at(a, 0.95), failed: answers.filter(x => x.kind).length, failedKinds,
    powerbiReads: r.length, powerbi95WithinMs: at(r, 0.95), powerbiFailed: reads.filter(x => !x.ok).length, longestHoldMs: Math.round(held.max / 1e6) || 0 };
}
module.exports = { noteAnswer, noteRead, lastHour, _reset: () => { answers = []; reads = []; held.reset(); } };
