"use strict";
// One chat per person (Ask My Model 1.25, 24 Nov 2026): every question a viewer asks in a visual's chat belongs to
// the same session until they start a new chat, sign out, or leave it unused for the idle time. A question is
// never a fresh, memory-less request on its own: "and last month?", "what about deliveries", "only Riyadh",
// "show it by route" continue the chat's earlier question.
//
//   - Whose: one session per viewer (their sign-in on the Service), sign-in session, visual conversation (the id the
//     visual sends, new with every New chat and kept when Power BI re-makes the visual) and report. Two people, two
//     sign-ins, two visuals or two reports never share one.
//   - What: for each turn, the question and, for an answer with data, the plan that answered it (figures, lists,
//     filters, period). Never rows, totals, DAX or an answer's text. In memory only; never written to disk, never
//     logged, never sent to Power BI.
//   - Used for: the last answer a follow-up changes (refine.js: "by route", "top 5", "as a donut"), and the chat's
//     latest questions given to the AI when a question continues them (planning.js), so it plans the follow-up
//     with the earlier question's figures, lists, filters and period instead of guessing.
//   - Ends: New chat (the visual clears it), sign-out, the administrator's sign-out-all, a reset, idle time
//     (ASKMYMODEL_CHAT_IDLE_MINUTES, 240 by default, as the chat kept on screen: conversations.js).
//
// The AI itself is one shared model kept loaded (ollama.js keep_alive); no question starts a process or instance.
const SESSIONS = new Map();          // key -> { at, turns: [{ question, plan|null, mode, at }] }
const TURNS_MAX = 8, SESSIONS_MAX = 2000, BYTES_MAX = 64 * 1000 * 1000;   // (2.2.68) every kept chat together: the ones left alone longest go first
const sizeOf = s => s.turns.reduce((n, t) => n + t.bytes, 0);
const { CONFIG } = require("../config/config");
const idleMs = () => (CONFIG.chatIdleMinutes || 240) * 60 * 1000;
const copy = x => (x == null ? x : JSON.parse(JSON.stringify(x)));

function sweep() {
  const now = Date.now(), idle = idleMs();
  for (const [k, s] of SESSIONS) if (now - s.at > idle) SESSIONS.delete(k);
  let bytes = 0; for (const s of SESSIONS.values()) bytes += sizeOf(s);
  while (SESSIONS.size > SESSIONS_MAX || (bytes > BYTES_MAX && SESSIONS.size > 1)) { const k = SESSIONS.keys().next().value; bytes -= sizeOf(SESSIONS.get(k)); SESSIONS.delete(k); }
}
function live(key) {
  if (!key) return null;
  const s = SESSIONS.get(key);
  if (!s) return null;
  if (Date.now() - s.at > idleMs()) { SESSIONS.delete(key); return null; }
  return s;
}

// One reply (server.js, with every reply): its question and, for an answer with rows, its plan.
function noteTurn(key, { question, plan = null, mode = "" } = {}) {
  if (!key || typeof question !== "string" || !question.trim()) return;
  let s = live(key);
  if (!s) { s = { at: Date.now(), turns: [] }; }
  SESSIONS.delete(key);                     // (most recently used last, so the oldest go first)
  s.turns.push({ question: question.trim().slice(0, 500), plan: plan ? copy(plan) : null, mode: String(mode || ""), at: Date.now(), bytes: 600 + (plan ? JSON.stringify(plan).length : 0) });
  if (s.turns.length > TURNS_MAX) s.turns.splice(0, s.turns.length - TURNS_MAX);
  s.at = Date.now();
  SESSIONS.set(key, s);
  sweep();
}
// The plan of the chat's LAST reply when it was an answer with data (else null): "as a donut" redraws exactly
// what is on screen, never an older answer.
function lastAnswerPlan(key) {
  const s = live(key);
  const t = s && s.turns[s.turns.length - 1];
  return t && t.plan ? copy(t.plan) : null;
}
// The chat's latest answers with data (newest first), at most n: { question, plan }.
function recentAnswers(key, n = 2) {
  const s = live(key);
  if (!s) return [];
  return s.turns.filter(t => t.plan).slice(-n).reverse().map(t => ({ question: t.question, plan: copy(t.plan) }));
}
function turnCount(key) { const s = live(key); return s ? s.turns.length : 0; }

// A question that continues the chat rather than starting a new one: it starts with a joining word ("and",
// "what about", "only", "by", "now"), points back ("it", "that", "the same"), or is a few words that name no figure
// ("top 3", "last week", "as a table"); "top 10 customers by order value" is a question of its own.
const JOINS = /^(and|also|plus|now|then|but|so|ok(?:ay)?|what about|how about|and what about|same|only|just|instead|vs\.?|versus|compared?(?: to| with)?|for|in|on|at|by|per|with|without|excluding|except|exclude|show (?:it|that|them|those|these|me that|the same)|make it|change it|split (?:it|that)|break (?:it|that) down|drill|as an?)\b/i;
const POINTS_BACK = /\b(it|that|those|these|them|same|previous|above|earlier|this one|that one|which one|which ones|which of them|which is|who is|why)\b/i;
// (words that ask or speak to the assistant and name nothing of a report)
const NAMES_NOTHING = new Set(("what whats which who how is are was were do does did can could would will should shall may might you u your yours " +
  "i me my we us our the a an all else find show see get give tell know ask help have has there here please pls kindly about anything " +
  "everything something answer answers data report dashboard information info questions question things stuff cant able hi hello hey ok okay").split(" "));
function looksLikeFollowUp(question, { namesFigure = false } = {}) {
  const q = String(question || "").trim().replace(/[?.!]+$/, "");
  if (!q) return false;
  // (2.2.24, review 26 Nov 2026) "that" joining a clause and "above" before a number point at nothing said earlier:
  // "customers that have wastage above 500" is a question of its own (it was read as a follow-up, and the earlier
  // answer's area was then accepted as its filter)
  const own = q.replace(/\bthat\s+(?:have|has|had|are|were|is|was|did|do|does|sold|bought|buy|sell)\b/gi, " ").replace(/\babove\s+(?=[\d.]|an?\b|the\b)/gi, " ");
  if (JOINS.test(q) || POINTS_BACK.test(own)) return true;
  // (3 Dec 2026, live: "what you can find" re-ran the last answer) a few words that name nothing at all, only asking or
  // assistant words, are no change to the last answer: a new message, read the usual way
  const words = q.toLowerCase().replace(/[^a-z0-9%\s]+/g, " ").split(/\s+/).filter(Boolean);
  if (words.length && words.every(w => NAMES_NOTHING.has(w))) return false;
  return !namesFigure && words.length <= 4;
}

// Ends sessions: New chat (one conversation of one sign-in), sign-out (a sign-in), everything (reset).
function forgetConversation(session, conversation) {
  if (!conversation) return 0;
  let n = 0;
  for (const k of [...SESSIONS.keys()]) if (k.includes(`${session || ""}|${conversation}|`)) { SESSIONS.delete(k); n++; }
  return n;
}
function forgetSession(session) {
  if (!session) return 0;
  let n = 0;
  for (const k of [...SESSIONS.keys()]) if (k.includes(`${session}|`)) { SESSIONS.delete(k); n++; }
  return n;
}
function forgetAll() { SESSIONS.clear(); }

module.exports = { noteTurn, lastAnswerPlan, recentAnswers, turnCount, looksLikeFollowUp, forgetConversation, forgetSession, forgetAll, _sessions: SESSIONS };
