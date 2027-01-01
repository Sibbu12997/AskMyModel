"use strict";
// Calls the local AI model (Ollama). Only questions and the model structure are sent, never results.
const { CONFIG } = require("../config/config");
const { BridgeError, log } = require("../logging/logger");
const { checkPromptCount, estimateMessages } = require("./prompt-budget");

// ---------------------------------------------------------------- Ollama
let lastOllamaUse = 0;
// messages are checked against the context window by their callers (planning.js planMessagesFor); here
// Ollama's own count of the prompt is compared with the estimate after the call (prompt-budget.js).
// schema: a JSON Schema for the reply (Ollama structured output). An Ollama that refuses the schema is asked
// once more with plain JSON, and not given a schema again until the bridge restarts (said in the log).
let schemaRefused = false;
let inFlight = 0;   // AI calls for questions running or waiting now (warm-up calls are not counted)
// (21 Dec 2026) the cloud AI, when chosen (cloud-ai.js): tried first for a question's calls; a call that fails is planned
// by the local AI with the time left. After a refused key or an unreachable cloud, the local AI plans for a minute
// before the cloud is tried again (said once in the log), so a wrong key never slows every question down.
let cloudInFlight = 0, cloudPausedUntil = 0, cloudTimeouts = 0;
// (2.2.53) for the panel: when the cloud last answered and last failed (a time and a kind, nothing of a question)
let cloudOkAt = 0, cloudFail = null;
async function askOllama(messages, opts) {
  const { timeoutMs, signal, rid = "-", stage = "ollama" } = opts;
  const cloud = require("./cloud-ai");
  const s = cloud.cloudSetting();
  if (s.on && stage !== "keep-warm" && stage !== "warmup") {
    if (!s.ready) { if (!askOllama._saidNotReady) { askOllama._saidNotReady = true; log(rid, "ai_api_not_ready", { why: s.why, fallback: "local" }); } }
    else if (Date.now() < cloudPausedUntil && cloudPausedUntil - Date.now() <= 300000) { /* the local AI for now */ }
    else if (cloudInFlight >= CONFIG.aiApiQueue) { log(rid, "ai_api_busy", { stage, inFlight: cloudInFlight, fallback: "local" }); }
    else {
      const t0 = Date.now();
      cloudInFlight++;
      try { const text = await cloud.askCloud(messages, { ...opts, timeoutMs }); cloudOkAt = Date.now(); return text; }
      catch (e) {
        if (signal?.aborted || e.status === 499) throw e;
        // a refused key or an unreachable cloud: the local AI for a minute; too many requests: as long as the provider
        // asks (at most 5 minutes, else a minute); (review) two timeouts in a row: a minute (a slow cloud would make
        // every question wait its full limit first)
        cloudTimeouts = e.kind === "api_timeout" ? cloudTimeouts + 1 : 0;
        // (2.2.53) a model name the provider doesn't have stays wrong until an admin changes it
        const pauseS = /^api_(unauthorized|unavailable|not_set)$/.test(e.kind || "") ? 60 : e.kind === "api_model_not_found" ? 300 : e.kind === "api_rate_limited" ? (e.retryAfterS || 60) : cloudTimeouts >= 2 ? 60 : 0;
        if (pauseS) { cloudPausedUntil = Date.now() + pauseS * 1000; if (e.kind === "api_timeout") cloudTimeouts = 0; }
        cloudFail = { at: Date.now(), kind: String(e.kind || "failed") };
        log(rid, "ai_api_failed", { stage, provider: s.provider, kind: e.kind || "failed", detail: e.detail || "", fallback: "local", ...(pauseS ? { pausedS: pauseS } : {}) });
        const left = (timeoutMs || 0) - (Date.now() - t0);
        if (left < 2000) throw new BridgeError("ollama_timeout", "The cloud AI failed and there was no time left for the local AI.", 504, e.detail || e.kind);
        opts = { ...opts, timeoutMs: left };
      }
      finally { cloudInFlight--; }
    }
  }
  return askLocal(messages, opts);
}
async function askLocal(messages, { timeoutMs, signal, json = false, schema = null, numPredict = 300, rid = "-" , stage = "ollama" }) {
  const estTokens = estimateMessages(messages);
  const useSchema = Boolean(schema) && !schemaRefused;
  const counted = stage !== "keep-warm" && stage !== "warmup";
  if (counted && inFlight >= Math.max(1, CONFIG.aiQueue)) {
    log(rid, "ai_busy", { stage, inFlight, limit: CONFIG.aiQueue });
    throw new BridgeError("ollama_busy", "The AI is busy with other questions. Try again in a moment.", 503);
  }
  if (counted) inFlight++;
  try { return await callOllama(messages, { timeoutMs, signal, json, schema, useSchema, numPredict, rid, stage, estTokens }); }
  finally { if (counted) inFlight--; }
}
async function callOllama(messages, { timeoutMs, signal, json, schema, useSchema, numPredict, rid, stage, estTokens }) {
  const timeout = AbortSignal.timeout(Math.max(1000, timeoutMs));
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const started = Date.now();
  lastOllamaUse = started;
  try {
    const response = await fetch(`${CONFIG.ollamaUrl}/api/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: combined,
      body: JSON.stringify({
        model: CONFIG.ollamaModel, stream: false, keep_alive: CONFIG.keepAlive, messages,
        ...(useSchema ? { format: schema } : json || schema ? { format: "json" } : {}),
        options: { num_ctx: CONFIG.numCtx, num_predict: numPredict, temperature: 0 }
      })
    });
    if (!response.ok) {
      const text = (await response.text()).slice(0, 300);
      if (useSchema && (response.status === 400 || response.status === 500) && /format|schema|grammar/i.test(text)) {
        schemaRefused = true;
        log(rid, "plan_schema_refused", { status: response.status, detail: text, fallback: "format json" });
        return callOllama(messages, { timeoutMs: Math.max(1000, timeoutMs - (Date.now() - started)), signal, json: true, schema: null, useSchema: false, numPredict, rid, stage, estTokens });
      }
      throw new BridgeError("ollama_error", `Ollama returned HTTP ${response.status}.`, 502, text);
    }
    const data = await response.json();
    const ns = v => (Number(v) / 1e9).toFixed(1);
    if (stage !== "keep-warm") log(rid, `${stage}_ollama_stats`, { wallS: ((Date.now() - started) / 1000).toFixed(1), loadS: ns(data.load_duration || 0),
      promptTokens: data.prompt_eval_count ?? "cached", estTokens, promptS: ns(data.prompt_eval_duration || 0), outTokens: data.eval_count, genS: ns(data.eval_duration || 0),
      totalS: ns(data.total_duration || 0), tokPerS: data.eval_count && data.eval_duration ? (data.eval_count / (data.eval_duration / 1e9)).toFixed(1) : "-" });
    // Ollama counted fewer tokens than the prompt can have: it was cut. A plan made from a cut prompt is not
    // used (the instructions may be missing); the estimate being too low is said so it can be corrected.
    const promptCheck = checkPromptCount(data.prompt_eval_count, estTokens);
    if (promptCheck) log(rid, "prompt_size_check", { stage, result: promptCheck, promptTokens: data.prompt_eval_count, estTokens, numCtx: CONFIG.numCtx });
    if (promptCheck === "truncated" && stage !== "keep-warm" && stage !== "warmup") {
      throw new BridgeError("prompt_truncated", "The AI's instructions didn't fit its memory window, so its answer can't be trusted.", 503, `Ollama counted ${data.prompt_eval_count} prompt tokens, estimate ${estTokens}, num_ctx ${CONFIG.numCtx}`);
    }
    return String(data.message?.content || "");
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    if (signal?.aborted) throw new BridgeError(signal.reason?.kind || "cancelled", signal.reason?.message || "Request cancelled.", 499);
    if (timeout.aborted) throw new BridgeError("ollama_timeout", `The local AI model did not respond within ${Math.round(timeoutMs / 1000)} s (${stage}).`, 504);
    throw new BridgeError("ollama_unavailable", "Ollama is not reachable. Start Ollama and try again.", 503, error.cause?.code || error.message);
  }
}

// a viewer's question is with the AI now (background warming waits for it)
const busy = () => inFlight > 0;
// what the AI is doing now, in counts and times (the panel's status)
const activity = () => ({ localNow: inFlight, localLimit: Math.max(1, CONFIG.aiQueue), cloudNow: cloudInFlight, cloudLimit: CONFIG.aiApiQueue,
  cloudOkAt: cloudOkAt ? new Date(cloudOkAt).toISOString() : null, cloudFailedAt: cloudFail ? new Date(cloudFail.at).toISOString() : null, cloudFailedKind: cloudFail?.kind || null,
  cloudPausedUntil: cloudPausedUntil > Date.now() ? new Date(cloudPausedUntil).toISOString() : null });
module.exports = { askOllama, activity, busy, _resetSchemaRefused: () => { schemaRefused = false; }, _resetCloud: () => { cloudPausedUntil = 0; cloudInFlight = 0; cloudTimeouts = 0; cloudOkAt = 0; cloudFail = null; askOllama._saidNotReady = false; require("./cloud-ai")._formatDown.clear(); } };
Object.defineProperty(module.exports, "lastOllamaUse", { enumerable: true, get: () => lastOllamaUse, set: v => { lastOllamaUse = v; } });
