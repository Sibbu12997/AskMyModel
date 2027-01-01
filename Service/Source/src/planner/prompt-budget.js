"use strict";
// The AI model's context window (num_ctx) holds the whole prompt AND the reply. When the prompt is longer,
// Ollama cuts it without failing the call: live on 21 Oct 2026 a 4,197-token planner prompt was cut to 2,050
// tokens (Ollama's log: "truncating input prompt limit=2050 prompt=4197 keep=4"), so the AI planned from
// half its instructions. This module estimates a prompt's size BEFORE the call, so the bridge can fit the
// prompt (planning.js trims catalog detail, never the instructions) or refuse with a clear error, and checks
// Ollama's own count AFTER the call, so a wrong estimate shows in the log instead of in the answers.
//
// There is no tokenizer for the model in this project, so the estimate is deliberately pessimistic. Measured
// on the live the second report prompts (system + user text, characters per token as Ollama counted them):
//   12,001 chars -> 3,483 tokens (3.45 chars/token)    15,216 chars -> 4,197 tokens (3.63 chars/token)
// 3.2 chars/token over-estimates both (by 8% and 13%). Each message also costs a few template tokens
// (role markers), and the chat template adds a few more around the whole conversation.
const { CONFIG } = require("../config/config");

const CHARS_PER_TOKEN = 3.2;
const TOKENS_PER_MESSAGE = 8;
const TOKENS_PER_CONVERSATION = 16;
// Room kept free beyond the reply's own tokens (num_predict): rounding, a longer-than-measured tokenization.
const SAFETY_TOKENS = 64;
// Replies the planner may write (JSON plan). Live replies: median 42 tokens, longest 166 (bridge.log, 14-21 Oct).
// Settings: ASKMYMODEL_PLAN_MAX_TOKENS (260).
const PLAN_PREDICT = CONFIG.planMaxTokens;

// Text outside plain ASCII (Arabic names in sample values, accented letters) takes about a token per
// character or more, so it is counted one token each.
function estimateTokens(text) {
  const s = String(text || "");
  const other = (s.match(/[^\x00-\x7f]/g) || []).length;
  return Math.ceil((s.length - other) / CHARS_PER_TOKEN) + other;
}
function estimateMessages(messages) {
  return TOKENS_PER_CONVERSATION + (messages || []).reduce((n, m) => n + TOKENS_PER_MESSAGE + estimateTokens(m && m.content), 0);
}
// Tokens the prompt may use when the reply may be `predict` tokens long.
function inputBudget(predict = PLAN_PREDICT, numCtx = CONFIG.numCtx) { return numCtx - predict - SAFETY_TOKENS; }
function fits(messages, predict = PLAN_PREDICT, numCtx = CONFIG.numCtx) { return estimateMessages(messages) <= inputBudget(predict, numCtx); }

// After a call: Ollama's own prompt token count against the estimate. A count far below the estimate means the
// prompt was cut (Ollama keeps a few tokens and the end of the prompt); one above it means the estimate is too
// low for this model's text. Returns "" or the reason, for the log.
function checkPromptCount(promptTokens, estimated, numCtx = CONFIG.numCtx) {
  const n = Number(promptTokens);
  if (!Number.isFinite(n) || n <= 0 || !estimated) return "";
  if (n >= numCtx - 16) return "truncated";                       // a prompt filling the whole window was cut to fit it
  if (n > estimated) return "estimate_low";                       // the estimate must stay pessimistic
  // Ollama cuts an over-long prompt to half the window plus a little ("limit=2050" for num_ctx 4096) and then
  // counts that. A count right at that size for a prompt estimated well above it is a cut prompt. (A small
  // count is not: some Ollama versions count only the tokens not already in their prompt cache.)
  const half = Math.floor(numCtx / 2) + 2;
  if (estimated > numCtx * 0.75 && Math.abs(n - half) <= 16) return "truncated";
  return "";
}

module.exports = { PLAN_PREDICT, SAFETY_TOKENS, checkPromptCount, estimateMessages, estimateTokens, fits, inputBudget };
