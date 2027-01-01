"use strict";
// The chat a viewer was having, so it is still there when they come back to the page.
//
// Power BI destroys the visual when the viewer goes to another report page and makes a new one when they
// come back: the chat on screen was gone ("New chat" every time, 22 Oct 2026). The bridge keeps each
// person's latest chat per report and hands it back to the new visual, which shows it again.
//   - Whose: Desktop, this PC's ("pc"); Service, the signed-in viewer's (their account key, never mixed);
//     Service without per-user sign-in can't tell viewers apart, so nothing is kept there.
//   - In memory only: never written to disk, gone when the bridge restarts; dropped after 4 hours without
//     a question, on "New chat" and when the viewer signs out.
//   - What: the question and the reply as the visual draws it (answer, chart, notes, follow-ups); not the
//     raw rows, plan or DAX. Only the latest 30 turns of the latest chat per report.
const TURNS_MAX = 30, IDLE_MS = 4 * 60 * 60 * 1000, ENTRIES_MAX = 2000, TURN_BYTES = 300 * 1000;
const BYTES_MAX = 256 * 1000 * 1000;   // every kept chat together: the chats left alone longest go first
let bytes = 0;
const CHATS = new Map();   // "<owner>|<report>" -> { conversation, at, turns: [{ question, reply, at }] }
const KEEP = ["requestId", "mode", "kind", "live", "answer", "parts", "more", "chart", "view", "drill", "details", "expand",
  "periodUsed", "compared", "understood", "suggestions", "suggestionsTitle", "title", "timings", "better", "lowerIsBetter", "higherIsBetter"];

const key = (owner, report) => `${owner}|${String(report || "report").slice(0, 120)}`;
const CONVERSATION = /^[A-Za-z0-9_-]{8,64}$/;
const validId = id => typeof id === "string" && CONVERSATION.test(id);
function sweep() {
  const now = Date.now();
  for (const [k, v] of CHATS) if (now - v.at > IDLE_MS) CHATS.delete(k);
  bytes = 0;
  for (const v of CHATS.values()) for (const t of v.turns) bytes += t.reply.length;
  while (CHATS.size > ENTRIES_MAX || (bytes > BYTES_MAX && CHATS.size > 1)) { const k = CHATS.keys().next().value; for (const t of CHATS.get(k).turns) bytes -= t.reply.length; CHATS.delete(k); }
}

// One answered question (server.js, with every reply). A new conversation id for the same report replaces
// the chat kept before (the viewer started a new chat).
function remember({ owner, report, conversation, question, reply }) {
  if (!owner || !validId(conversation) || !question || !reply || typeof reply.answer !== "string") return;
  const kept = {};
  for (const k of KEEP) if (reply[k] !== undefined) kept[k] = reply[k];
  if (Array.isArray(kept.more)) kept.more = kept.more.slice(0, 200);
  if (JSON.stringify(kept).length > TURN_BYTES) { delete kept.more; delete kept.details; if (JSON.stringify(kept).length > TURN_BYTES) delete kept.chart; }
  const k = key(owner, report);
  let chat = CHATS.get(k);
  if (!chat || chat.conversation !== conversation) chat = { conversation, at: Date.now(), turns: [] };
  chat.turns.push({ question: String(question).slice(0, 1000), reply: Buffer.from(JSON.stringify(kept)), at: new Date().toISOString() });
  if (chat.turns.length > TURNS_MAX) chat.turns.splice(0, chat.turns.length - TURNS_MAX);
  chat.at = Date.now();
  CHATS.delete(k); CHATS.set(k, chat);
  sweep();
}

// The latest chat for this person and report: { available, conversation, turns } (turns empty when none).
function latest({ owner, report }) {
  if (!owner) return { available: false, conversation: null, turns: [] };
  sweep();
  const chat = CHATS.get(key(owner, report));
  return chat ? { available: true, conversation: chat.conversation, turns: chat.turns.map(t => ({ ...t, reply: JSON.parse(t.reply) })) } : { available: true, conversation: null, turns: [] };
}

// "New chat": the kept chat is dropped (only that one, when an id is given and it is not the kept one: nothing).
function clear({ owner, report, conversation }) {
  if (!owner) return false;
  const k = key(owner, report), chat = CHATS.get(k);
  if (!chat || (conversation && chat.conversation !== conversation)) return false;
  CHATS.delete(k);
  return true;
}

// Signing out (Service): every chat of that viewer goes.
function forgetOwner(owner) { for (const k of [...CHATS.keys()]) if (k.startsWith(`${owner}|`)) CHATS.delete(k); }

// (the administrator ended every sign-in: every chat kept in memory goes too)
const forgetAll = () => CHATS.clear();

module.exports = { remember, latest, clear, forgetOwner, forgetAll, _reset: () => CHATS.clear() };
