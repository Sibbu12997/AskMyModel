"use strict";
// What a question is doing right now, for the visual's progress line ("Reading your question → Asking the
// AI (about 20 s) → Querying the report"). The visual sends a random id with its question and asks
// GET /api/progress?id=… while it waits. Only the stage name is kept: no question, plan or data. An entry
// belongs to the sign-in session that asked (another session gets nothing) and is forgotten after 3 minutes.
const STAGES = {
  reading: "Reading your question",
  report: "Opening the report's data",
  understanding: "Understanding your question",
  ai: "Asking the AI to plan it",
  retry: "Asking the AI again",
  query: "Querying the report",
  writing: "Writing the answer",
  done: "Done"
};
const ORDER = ["reading", "report", "understanding", "ai", "retry", "query", "writing", "done"];
const KEEP_MS = 3 * 60 * 1000;
const MAX = 1000;
const entries = new Map();   // id -> { owner, stage, at, started }
const ID = /^[\w-]{16,64}$/;

// How long the AI usually takes to plan here (the median of the last 20 plans), for "about N s".
const planTimes = [];
function notePlanTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return;
  planTimes.push(ms);
  if (planTimes.length > 20) planTimes.shift();
}
const usualPlanSeconds = () => {
  if (!planTimes.length) return 20;
  const s = [...planTimes].sort((a, b) => a - b);
  return Math.max(3, Math.round(s[Math.floor(s.length / 2)] / 1000));
};

function set(key, stage) {
  if (!key || !STAGES[stage]) return;
  const now = Date.now();
  const e = entries.get(key.id);
  if (e && e.owner !== key.owner) return;
  // (stages only move forward; a retry may follow the AI)
  if (e && ORDER.indexOf(stage) < ORDER.indexOf(e.stage) && stage !== "query") return;
  entries.set(key.id, { owner: key.owner, stage, at: now, started: e ? e.started : now });
  if (entries.size > MAX) for (const [k, v] of entries) if (now - v.at > KEEP_MS || entries.size > MAX) entries.delete(k);
}
function get(id, owner) {
  const e = ID.test(String(id || "")) ? entries.get(id) : null;
  if (!e || e.owner !== owner || Date.now() - e.at > KEEP_MS) return null;
  return { stage: e.stage, label: STAGES[e.stage], step: ORDER.indexOf(e.stage), steps: ORDER.length - 1,
    elapsedMs: Date.now() - e.started, ...(e.stage === "ai" || e.stage === "retry" ? { usualSeconds: usualPlanSeconds() } : {}) };
}
// The progress key of a request: the id the visual sent, owned by its sign-in session (or "" on Desktop).
const keyOf = (id, owner) => (ID.test(String(id || "")) ? { id: String(id), owner: String(owner || "") } : null);

module.exports = { set, get, keyOf, notePlanTime, _reset: () => entries.clear() };
