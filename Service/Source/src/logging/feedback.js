"use strict";
// Thumbs up / down on answers, and the questions that were not answered, for the report's owner to improve
// Ask My Model from (feedback-report.js turns the file into a page). Written to logs/feedback.jsonl, one line
// per event, kept to a size like the bridge log (log-rotate.js).
//   - What is kept: what KIND of answer or failure it was (mode, kind), whether it came back empty, how long
//     it took, the report's title, and a rating's reason chip. The question only as its length and a short
//     fingerprint, so the same question still counts together.
//   - Never kept (Desktop and Service alike, remediation spec 22 Oct 2026): the question's words, the answer
//     or anything said back, numbers or rows, the plan, DAX, measure / column / table names or any other part
//     of the semantic model, or who asked. Nothing in this file is sent to an AI.
//   - A rating names an answer by its requestId, and only the sign-in session that got that answer may rate
//     it (another session's id is refused like an unknown one).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { BRIDGE_DIR, LOG_DIR } = require("../config/config");
const { rotate } = require("./log-rotate");

const OUTCOME_MS = 2 * 60 * 60 * 1000, OUTCOME_MAX = 2000;
const outcomes = new Map();   // requestId -> { owner, at, record, report, example }
const REASONS = new Set(["wrong numbers", "misunderstood", "wrong chart", "too slow", "not useful", "other"]);

// Where the file goes: logs/feedback.jsonl of the running bridge; ASKMYMODEL_STORE_DIR (tests) elsewhere.
// Tests that only load the modules write nothing unless they set it.
function file() {
  if (process.env.ASKMYMODEL_STORE_DIR) return path.join(process.env.ASKMYMODEL_STORE_DIR, "feedback.jsonl");
  if (require.main && require.main.filename === path.join(BRIDGE_DIR, "server.js")) return path.join(LOG_DIR, "feedback.jsonl");
  return null;
}
let writes = 0;
function append(entry) {
  const f = file();
  if (!f) return false;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (writes++ % 200 === 0) rotate(f);
    fs.appendFileSync(f, `${JSON.stringify(entry)}\n`);
    return true;
  } catch { return false; }
}

// The fingerprint is keyed with a random secret kept beside the file (logs\feedback.key, made once), so a short
// common question can't be found again by trying words against it; the same question still gets the same one.
let salt = null;
function key() {
  if (salt) return salt;
  const f = file();
  const k = f ? path.join(path.dirname(f), "feedback.key") : null;
  try { if (k && fs.existsSync(k)) salt = fs.readFileSync(k, "utf8").trim(); } catch { /* make one */ }
  if (!salt || salt.length < 32) {
    salt = crypto.randomBytes(32).toString("hex");
    try { if (k) { fs.mkdirSync(path.dirname(k), { recursive: true }); fs.writeFileSync(k, salt, { flag: "w" }); } } catch { /* this run only */ }
  }
  return salt;
}
const hidden = text => `<${String(text).length} chars #${crypto.createHmac("sha256", key()).update(String(text).toLowerCase().trim()).digest("hex").slice(0, 8)}>`;
const short = (v, n = 300) => String(v ?? "").slice(0, n);

// What the answer was, from the reply the bridge sent: its kind only (no numbers, rows, names or words).
function describeReply(body, extra) {
  return {
    mode: short(body.mode, 30) || "unknown",
    ...(body.kind ? { kind: short(body.kind, 40) } : {}),
    ...(Number.isFinite(body.rowCount) ? { empty: body.rowCount === 0 } : {}),
    ...(Number.isFinite(body.timings?.totalMs) ? { ms: body.timings.totalMs } : {}),
    ...(extra.report ? { report: short(extra.report, 120) } : {}),
    ...(extra.followUp ? { followUp: true } : {})
  };
}
// An answer that did not answer: an error, "I can't answer that", a name not found. (A question back with
// choices is not a failure: the viewer picks one.)
const failed = body => body.mode === "error" || body.mode === "unsupported" || (body.mode === "clarify" && /not found|no [^\n]{1,60} (?:was|matches)|not specific enough/i.test(String(body.answer || "")));

// Called with every reply to a question (server.js). Keeps what a rating needs, and writes a failure down.
// example: what a thumbs up would teach the AI (retrieval.js), held in memory with the answer and never
// written here; server.js passes one only where learning from ratings is switched on (Desktop, by the owner).
function noteReply({ owner, question, body, report, followUp, example = null }) {
  if (!body || typeof body !== "object" || !body.requestId || !question) return;
  const record = { question: hidden(question), ...describeReply(body, { report, followUp }) };
  outcomes.set(body.requestId, { owner: String(owner || ""), at: Date.now(), record, report: String(report || ""), example: example && body.mode === "dynamic-dax" && body.rowCount > 0 ? example : null });
  if (outcomes.size > OUTCOME_MAX) for (const [k, v] of outcomes) if (Date.now() - v.at > OUTCOME_MS || outcomes.size > OUTCOME_MAX) outcomes.delete(k);
  if (failed(body) && body.kind !== "sign_in" && body.kind !== "client_disconnected") append({ at: new Date().toISOString(), type: "unanswered", id: body.requestId, ...record });
}

// A viewer's rating. Returns { ok } or { error, status }.
function rate({ owner, requestId, rating, reason }) {
  const id = typeof requestId === "string" ? requestId : "";
  if (!/^[0-9a-f]{6}$/.test(id)) return { error: "Unknown answer.", status: 400 };
  if (rating !== "up" && rating !== "down") return { error: "Rating must be up or down.", status: 400 };
  const hit = outcomes.get(id);
  if (!hit || hit.owner !== String(owner || "") || Date.now() - hit.at > OUTCOME_MS) return { error: "That answer can't be rated any more.", status: 404 };
  const why = typeof reason === "string" && REASONS.has(String(reason).toLowerCase()) ? String(reason).toLowerCase() : undefined;
  // (one rating per answer: a change of mind replaces it, the report keeps the latest)
  const saved = append({ at: new Date().toISOString(), type: "rating", id, rating, ...(why ? { reason: why } : {}), ...hit.record });
  hit.rating = rating;
  return { ok: true, saved, example: hit.example, report: hit.report };
}

module.exports = { noteReply, rate, _reset: () => { outcomes.clear(); salt = null; } };
