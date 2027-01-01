"use strict";
// A cloud AI by its API key (21 Dec 2026, owner: "switch the local AI to an API key so it goes faster", "for gemini and
// grok/groq"): the same instructions the local AI gets, sent by plain HTTPS (Node's own fetch; no package installed).
// What leaves the server: the question's words and the report's field names in the instructions; never data, results
// or a Power BI token. The key is read from the settings (.env, written by askmymodel-admin ai-key) and never logged.
//
// Two documented request shapes (each provider's own documentation, read 21 Dec 2026):
//   "chat"      POST <base>/chat/completions, Authorization: Bearer <key> (OpenAI-compatible):
//               Groq  https://api.groq.com/openai/v1               (console.groq.com/docs/openai, /docs/api-reference;
//                     response_format {"type":"json_object"} supported)
//               openai-compatible: any provider with the same shape, at the address the admin gives
//   "gemini"    Google's own API (aistudio.google.com/api-reference, read 21 Dec 2026; its OpenAI layer is "still in beta"):
//               POST <base>/models/<model>:generateContent, header x-goog-api-key (never in the address),
//               { systemInstruction, contents: [{role: user|model, parts: [{text}]}], generationConfig: { maxOutputTokens,
//               temperature, responseMimeType: "application/json" } } -> candidates[].content.parts[].text
//   "responses" POST <base>/responses (xAI Grok: https://api.grok.com/v1, docs.grok.com/docs/api-reference):
//               { model, input: [{role, content}], max_output_tokens, temperature, store: false } ->
//               output[].content[] of type "output_text"
// Every reply is still only a plan: shape-checked and validated by the bridge's code before any query runs.
const { CONFIG } = require("../config/config");
const { BridgeError, log } = require("../logging/logger");

const PROVIDERS = {
  groq: { label: "Groq", base: "https://api.groq.com/openai/v1", kind: "chat", jsonMode: true },
  gemini: { label: "Google Gemini", base: "https://generativelanguage.googleapis.com/v1beta", kind: "gemini", jsonMode: true },
  grok: { label: "xAI Grok", base: "https://api.grok.com/v1", kind: "responses", jsonMode: true },
  "openai-compatible": { label: "OpenAI-compatible", base: "", kind: "chat", jsonMode: true }
};

// https only; plain http only to this machine itself (tests)
function safeBase(u) {
  let x; try { x = new URL(u); } catch { return null; }
  if (x.username || x.password || x.search || x.hash) return null;
  const local = /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(x.hostname);
  if (x.protocol !== "https:" && !(x.protocol === "http:" && local)) return null;
  return x.toString().replace(/\/+$/, "");
}

// "<provider>|<host or default>", as askmymodel-admin writes ASKMYMODEL_AI_KEY_FOR
function keyTarget(provider, address) {
  let h = "";
  if (address) { try { h = new URL(address).host.toLowerCase().replace(/:443$/, ""); } catch { h = "?"; } }
  // (second review) the provider's own documented host is its default (as askmymodel-admin writes it)
  if (PROVIDERS[provider] && PROVIDERS[provider].base && new URL(PROVIDERS[provider].base).host === h) h = "";
  return `${provider}|${h || "default"}`;
}
// the cloud setting as it stands now: ready, or why not (never the key itself)
function cloudSetting(c = CONFIG) {
  const p = PROVIDERS[c.aiProvider] || null;
  const base = safeBase(c.aiBaseUrl || (p ? p.base : ""));
  const why = c.aiEngine !== "api" ? "local AI chosen"
    : !p ? "unknown provider" : !base ? "no valid https address" : !c.aiModel ? "no model named" : !c.aiApiKey ? "no API key"
    // (review) a hand-edited key with a space, tab or control character: refused here, never sent (a bad header
    // value's error message would quote it)
    : !/^[\x21-\x7e]{8,300}$/.test(c.aiApiKey) ? "key has invalid characters"
    // (2.2.46, review) a key saved for another provider or host is never sent here (an admin who changes the address
    // can't make the server send the saved key somewhere else)
    : c.aiKeyFor && c.aiKeyFor !== keyTarget(c.aiProvider, c.aiBaseUrl) ? "the key was saved for another provider or address" : "";
  return { on: c.aiEngine === "api", ready: c.aiEngine === "api" && !why, why, provider: c.aiProvider, label: p ? p.label : c.aiProvider, kind: p ? p.kind : "", base: base || "", model: c.aiModel || "", jsonMode: Boolean(p && p.jsonMode && (!c.aiBaseUrl || c.aiProvider === "openai-compatible")), keySet: Boolean(c.aiApiKey) };
}

// (2.2.53, security review) a plan is a few hundred characters: a reply is read up to 1 MB and no further
const MAX_REPLY_BYTES = 1024 * 1024;
async function limitedText(res) {
  if (!res.body?.getReader) return String(await res.text()).slice(0, MAX_REPLY_BYTES);
  const reader = res.body.getReader(), parts = [];
  for (let n = 0; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAX_REPLY_BYTES) { await reader.cancel().catch(() => {}); return ""; }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

// messages [{role, content}] -> the request for that shape
// ---------------------------------------------------------------- the same plan rules for every AI (21 Dec 2026)
// (owner: "every AI gets the same rules, API or local") the plan's JSON Schema (plan-schema.js: only this question's
// shortlisted names, only valid shapes) in each provider's own form:
//   Groq strict mode (console.groq.com/docs/structured-outputs, read 21 Dec 2026: openai/gpt-oss-20b, openai/gpt-oss-120b,
//   qwen/qwen3.8-27b, meta-models/muse-spark-open): response_format {type:"json_schema", json_schema:{name, strict:true,
//   schema}}, where "All fields must be required and objects must set additionalProperties: false". A field the plan may
//   leave out is required but may be null, and the nulls are taken out of the reply again (dropNulls). Keywords the page
//   doesn't document for strict mode (pattern, lengths, item counts, minimum/maximum) are left out: the bridge checks
//   those itself on every plan (checkPlanShape and the DAX builder).
//   Gemini: generationConfig.responseJsonSchema (aistudio.google.com/api-reference) with the same strict form.
// A provider that refuses the schema itself (HTTP 400 that names the schema) is asked once more without it (JSON only).
const GROQ_STRICT = /^(openai\/gpt-oss-(20b|120b)|qwen\/qwen3\.8-27b|meta-models\/muse-spark-open)$/;
const DROP = new Set(["pattern", "maxLength", "minLength", "maxItems", "minItems", "minimum", "maximum", "format"]);
function toStrict(s) {
  if (Array.isArray(s)) return s.map(toStrict);
  if (!s || typeof s !== "object") return s;
  // (review of the first run: "a name, or text matching a pattern" lost its names when the pattern was dropped, so
  // ANY text was allowed) beside a list of the report's own names, a pattern alternative is taken out: a cloud AI may
  // name only real figures and lists (a raw COUNTROWS(...) stays the local AI's)
  if (Array.isArray(s.anyOf) && s.anyOf.some(a => a && Array.isArray(a.enum)) && s.anyOf.some(a => a && a.pattern)) s = { ...s, anyOf: s.anyOf.filter(a => !(a && a.pattern)) };
  const out = {};
  for (const [k, v] of Object.entries(s)) if (!DROP.has(k)) out[k] = (k === "properties" ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toStrict(pv)])) : toStrict(v));
  if (out.properties && typeof out.properties === "object") {
    const req = new Set(Array.isArray(s.required) ? s.required : []);
    for (const k of Object.keys(out.properties)) if (!req.has(k)) out.properties[k] = nullable(out.properties[k]);
    out.required = Object.keys(out.properties);
    out.additionalProperties = false;
  }
  // (an alternative that only differed by a dropped "pattern" is now a plain string: merged so anyOf stays distinct)
  if (Array.isArray(out.anyOf)) { const seen = new Set(); out.anyOf = out.anyOf.filter(a => { const j = JSON.stringify(a); if (seen.has(j)) return false; seen.add(j); return true; }); if (out.anyOf.length === 1) return out.anyOf[0]; }
  // (2.2.51) lists of names side by side (a sort by a figure or a list): one list, the simplest form for every provider
  if (Array.isArray(out.anyOf) && out.anyOf.length > 1 && out.anyOf.every(a => a && a.type === "string" && Array.isArray(a.enum) && Object.keys(a).length === 2)) return { type: "string", enum: [...new Set(out.anyOf.flatMap(a => a.enum))] };
  return out;
}
const nullable = p => (Array.isArray(p.anyOf) ? { anyOf: [...p.anyOf, { type: "null" }] } : { anyOf: [p, { type: "null" }] });
// the reply without the nulls strict mode asked for (a field "not used")
function dropNulls(v) {
  if (Array.isArray(v)) return v.map(dropNulls);
  if (!v || typeof v !== "object") return v;
  const o = {}; for (const [k, x] of Object.entries(v)) if (x !== null) o[k] = dropNulls(x); return o;
}

// (thinking models count their thinking in the output limit: a cloud call gets room for it, at least CLOUD_MIN_TOKENS;
// the plan itself stays short, and what comes back is checked by the bridge as always)
const CLOUD_MIN_TOKENS = 2048;
// mode (2.2.51, live 22 Dec 2026: Groq refused the strict plan rules on every call and the local AI planned every
// question): "strict" (the schema, strict where the provider has it), "loose" (Groq: the schema as best effort, checked by
// Groq), "json" (JSON only), "plain" (no reply format: the JSON is read from the text; the bridge checks every plan)
function requestFor(s, messages, { json, numPredict, newer = false, schema = null, mode = "strict" }) {
  if (mode === "json" || mode === "plain") schema = null;
  numPredict = Math.max(Number(numPredict) || 0, CLOUD_MIN_TOKENS);
  const auth = { Authorization: `Bearer ${CONFIG.aiApiKey}`, "Content-Type": "application/json" };
  if (s.kind === "gemini") {
    const sys = messages.filter(m => m.role === "system").map(m => String(m.content)).join("\n\n");
    return { url: `${s.base}/models/${encodeURIComponent(s.model)}:generateContent`, headers: { "x-goog-api-key": CONFIG.aiApiKey, "Content-Type": "application/json" },
      body: { ...(sys ? { systemInstruction: { parts: [{ text: sys }] } } : {}),
        contents: messages.filter(m => m.role !== "system").map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content) }] })),
        generationConfig: { maxOutputTokens: numPredict, temperature: 0, ...(json && mode !== "plain" ? { responseMimeType: "application/json" } : {}), ...(json && schema ? { responseJsonSchema: toStrict(schema) } : {}) } }, strict: Boolean(json && schema) };
  }
  if (s.kind === "responses") {
    return { url: `${s.base}/responses`, headers: auth, body: { model: s.model, input: messages.map(m => ({ role: m.role, content: String(m.content) })), max_output_tokens: numPredict, temperature: 0, store: false,
      // (2.2.53) the same plan rules as the others (docs.grok.com structured outputs, read 23 Dec 2026: text.format json_schema)
      ...(json && schema ? { text: { format: { type: "json_schema", name: "plan", strict: true, schema: toStrict(schema) } } } : json && mode !== "plain" ? { text: { format: { type: "json_object" } } } : {}) }, strict: Boolean(json && schema) };
  }
  // (review) "newer": the form some OpenAI-compatible models require (max_completion_tokens, no temperature), tried once
  // when the first form is refused for those fields
  return { url: `${s.base}/chat/completions`, headers: auth, body: { model: s.model, messages: messages.map(m => ({ role: m.role, content: String(m.content) })),
    ...(newer ? { max_completion_tokens: numPredict } : { max_tokens: numPredict, temperature: 0 }), n: 1,
    ...(json && schema && s.provider === "groq" && GROQ_STRICT.test(s.model) ? { response_format: { type: "json_schema", json_schema: { name: "plan", strict: mode === "strict", schema: toStrict(schema) } } }
      : json && s.jsonMode && mode !== "plain" ? { response_format: { type: "json_object" } } : {}) }, strict: Boolean(json && schema && s.provider === "groq" && GROQ_STRICT.test(s.model)) };
}
// (2.2.53, audit) the provider stopped the reply at its length limit: half a plan is no plan
function cutOff(kind, data) {
  if (kind === "gemini") return data?.candidates?.[0]?.finishReason === "MAX_TOKENS";
  if (kind === "responses") return data?.status === "incomplete";
  return data?.choices?.[0]?.finish_reason === "length";
}
// the reply's text, or null
function textOf(kind, data) {
  if (!data || typeof data !== "object") return null;
  if (kind === "gemini") {
    const parts = [];
    for (const c of Array.isArray(data.candidates) ? data.candidates.slice(0, 1) : []) for (const p of Array.isArray(c?.content?.parts) ? c.content.parts : []) if (p && typeof p.text === "string" && !p.thought) parts.push(p.text);
    return parts.length ? parts.join("") : null;
  }
  if (kind === "responses") {
    const parts = [];
    for (const item of Array.isArray(data.output) ? data.output : []) for (const c of Array.isArray(item?.content) ? item.content : []) if (c && c.type === "output_text" && typeof c.text === "string") parts.push(c.text);
    return parts.length ? parts.join("") : null;
  }
  const m = data.choices && data.choices[0] && data.choices[0].message;
  return m && typeof m.content === "string" ? m.content : null;
}
const usageOf = data => {
  const u = data && data.usage || {};
  const g = data && data.usageMetadata || {};
  return { inTokens: u.prompt_tokens ?? u.input_tokens ?? g.promptTokenCount ?? "-", outTokens: u.completion_tokens ?? u.output_tokens ?? g.candidatesTokenCount ?? "-" };
};

// one cloud call -> the reply's text. Throws BridgeError: api_unauthorized, api_rate_limited, api_rejected, api_unavailable,
// api_timeout, api_bad_reply (the caller plans the question with the local AI instead), or cancelled (the viewer left).
// setting: the cloud setting to use (the test call passes one with the cloud switched on: it runs BEFORE the switch,
// while the local AI is still in use; 21 Dec 2026, live: every test failed with api_not_set)
// (2.2.51) the reply formats each provider and model refused (step reached), until the bridge restarts
const FORMAT_DOWN = new Map();
// a provider's error message, safe to log: quoted text taken out (it could echo the request), letters, digits and simple
// punctuation only, at most 160 characters
function safeReason(msg, code) {
  // (a quoted schema word, "anyOf", "properties", is kept: it says what was refused; any other quoted text is taken out)
  const m = String(msg || "").replace(/"([^"]*)"|'([^']*)'|`([^`]*)`/g, (all, a, b, c) => { const w = a ?? b ?? c ?? ""; return /^[A-Za-z_$][A-Za-z0-9_$]{0,24}$/.test(w) ? w : "<q>"; }).replace(/[^A-Za-z0-9 _.,:;()<>\/-]+/g, " ").replace(/\s+/g, " ").trim();
  return `${code ? `${String(code).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40)}: ` : ""}${m}`.slice(0, 160);
}
// the JSON object in a reply's text (a code fence or words around it taken off), or the text as it was
function jsonPart(text) {
  const t = String(text || "").trim();
  if (/^\{[\s\S]*\}$/.test(t)) return t;
  const fenced = t.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  if (fenced) return fenced[1];
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { const inner = t.slice(a, b + 1); try { JSON.parse(inner); return inner; } catch { /* as it was */ } }
  return t;
}

// a short wait before the one retry, only with at least 5 s left; false when the call was stopped meanwhile
const RETRY_MS = 600;
async function pauseBeforeRetry(left, signal) {
  if (left < 5000 || signal.aborted) return false;
  await new Promise(r => setTimeout(r, RETRY_MS));
  return !signal.aborted;
}

async function askCloud(messages, { timeoutMs, signal, json = false, numPredict = 300, rid = "-", stage = "ai", setting = null, cloudSchema = null, again = false }) {
  const s = setting || cloudSetting();
  if (!s.ready) throw new BridgeError("api_not_set", `The cloud AI is not ready: ${s.why}.`, 503, s.why);
  const limit = Math.max(1000, Math.min(timeoutMs || CONFIG.aiApiTimeoutMs, CONFIG.aiApiTimeoutMs));
  const timeout = AbortSignal.timeout(limit);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const stopped = () => {
    if (signal?.aborted) return new BridgeError(signal.reason?.kind || "cancelled", signal.reason?.message || "Request cancelled.", 499);
    if (timeout.aborted) return new BridgeError("api_timeout", `The cloud AI did not answer within ${Math.round(limit / 1000)} s.`, 504);
    return null;
  };
  const started = Date.now();
  let res, data = null, newer = false, roomier = false, schema = cloudSchema, strict = false;
  // (2.2.51) the reply formats this provider and model refused before, remembered until the bridge restarts: a refused
  // format is not sent again with every question
  const fmtKey = `${s.provider}|${s.model}`;
  // (review) a chat provider without schema rules sends the same request for "strict" and "json": asked once
  const groqStrict = s.provider === "groq" && GROQ_STRICT.test(s.model);
  const steps = s.kind === "chat" && !groqStrict ? ["json", "plain"] : ["strict", ...(groqStrict ? ["loose"] : []), "json", "plain"];
  // (2.2.53, audit: one question's refused format turned the strict rules off for every later one until a restart) for an hour
  const down = FORMAT_DOWN.get(fmtKey);
  if (down && Date.now() > down.until) FORMAT_DOWN.delete(fmtKey);
  let step = Math.min(FORMAT_DOWN.get(fmtKey)?.step || 0, steps.length - 1), mode = "", retried = false;
  if (!schema) step = Math.max(step, steps.indexOf("json"));
  if (!json) step = steps.length - 1;
  for (let attempt = 0; attempt < 8; attempt++) {
    mode = steps[step];
    const req = requestFor(s, messages, { json, numPredict, newer, schema: mode === "strict" || mode === "loose" ? schema : null, mode });
    strict = req.strict;
    try { res = await fetch(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body), signal: combined, redirect: "error" }); }
    catch (e) {
      // (review) only a code, never the error's message: a bad header value's message quotes the header (the key)
      // (2.2.53, audit) a dropped connection or a short outage is tried once more when there is time
      const st = stopped();
      if (!st && !retried && await pauseBeforeRetry(limit - (Date.now() - started), combined)) { retried = true; continue; }
      throw st || new BridgeError("api_unavailable", "The cloud AI could not be reached.", 503, String(e?.cause?.code || e?.name || "fetch failed").slice(0, 60));
    }
    // (review) a cancel or timeout while the reply is read is said as such, not as an empty reply
    try { data = JSON.parse(await limitedText(res)); }
    catch { const st = stopped(); if (st) throw st; data = null; }
    if (res.ok) {
      // (a thinking model's thinking may use up the limit: once more with four times the room)
      if (data && cutOff(s.kind, data) && !roomier) { roomier = true; numPredict = Math.max(numPredict, CLOUD_MIN_TOKENS) * 4; log(rid, "cloud_reply_cut", { provider: s.provider, model: s.model, next: "more room" }); continue; }
      break;
    }
    if (res.status >= 500 && !retried && await pauseBeforeRetry(limit - (Date.now() - started), combined)) { retried = true; continue; }
    const msg = String(typeof data?.error === "string" ? data.error : data?.error?.message || "");
    // (review) some OpenAI-compatible models refuse max_tokens / temperature: asked once more in their newer form
    if (!newer && s.kind === "chat" && res.status === 400 && /max_tokens|max_completion_tokens|temperature/i.test(msg)) { newer = true; continue; }
    // a provider that refuses the reply format itself, or a reply that failed it ("json_validate_failed", "Generated JSON
    // does not match the expected schema"): the next simpler format, said in the log with a short safe reason (the
    // provider's words without any quoted text: never the question or the instructions)
    const code = String(data?.error?.code || data?.error?.type || "");
    const refusedFormat = (res.status === 400 || res.status === 422) && /schema|response_format|text\.format|responseJsonSchema|json_schema|json_object|json mode|response_mime/i.test(msg) && !/json_validate_failed|does not match/i.test(msg + code);
    // (review: Gemini's "Invalid JSON payload" is about the request, not the reply's format: not stepped down for it)
    const failedFormat = res.status === 400 && /json_validate_failed|does not match the expected schema|failed to generate json/i.test(msg + code);
    if ((refusedFormat || failedFormat) && step < steps.length - 1) {
      const why = safeReason(msg, code);
      log(rid, refusedFormat ? "cloud_format_refused" : "cloud_reply_not_json", { provider: s.provider, model: s.model, format: mode, next: steps[step + 1], why });
      step++;
      // a format the provider refuses outright is remembered; a reply that only failed it this once is not
      if (refusedFormat) FORMAT_DOWN.set(fmtKey, { step: Math.max(FORMAT_DOWN.get(fmtKey)?.step || 0, step), until: Date.now() + 3600 * 1000 });
      continue;
    }
    break;
  }
  if (!res.ok) {
    // (the provider's own message may echo the request: only its status and a short error code are kept)
    const err = data && typeof data.error === "object" ? data.error : {};
    const msg = String(typeof data?.error === "string" ? data.error : err.message || "");
    const reasons = (Array.isArray(err.details) ? err.details : []).map(d => d && d.reason).filter(Boolean).join(" ");
    const code = String(err.status || (typeof err.code === "string" ? err.code : "") || err.type || reasons || "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60);
    // (review) Gemini says a wrong key with HTTP 400 API_KEY_INVALID, xAI with 400 and a plain message: both a refused key
    const badKey = res.status === 401 || res.status === 403 || (res.status === 400 && (/API_KEY_INVALID/.test(reasons) || /api[ _-]?key/i.test(msg)));
    const kind = badKey ? "api_unauthorized" : res.status === 429 ? "api_rate_limited" : res.status >= 500 ? "api_unavailable" : res.status === 404 || /model_not_found|model.{0,40}(?:does not exist|not found)/i.test(`${code} ${msg}`) ? "api_model_not_found" : "api_rejected";
    const wait = Number(res.headers?.get?.("retry-after"));
    throw Object.assign(new BridgeError(kind, `The cloud AI refused the call (HTTP ${res.status}).`, 502, `${s.provider} HTTP ${res.status}${code ? ` ${code}` : ""}`),
      Number.isFinite(wait) && wait > 0 ? { retryAfterS: Math.min(300, Math.round(wait)) } : {});
  }
  if (cutOff(s.kind, data)) throw new BridgeError("api_bad_reply", "The cloud AI's reply was cut off.", 502, `${s.provider}: reply cut at the length limit`);
  let text = textOf(s.kind, data);
  if (text === null) throw new BridgeError("api_bad_reply", "The cloud AI's reply had no text.", 502, `${s.provider}: no text in the reply`);
  // (2.2.51) a reply in plain text: its JSON object only (a thinking model may write words or a code fence around it)
  if (json) {
    text = jsonPart(text);
    // (unreadable: asked once more when there is time, then the local AI)
    try { JSON.parse(text); } catch {
      const left = limit - (Date.now() - started);
      if (!again && await pauseBeforeRetry(left, combined)) return askCloud(messages, { timeoutMs: left - RETRY_MS, signal, json, numPredict, rid, stage, setting, cloudSchema, again: true });
      throw new BridgeError("api_bad_reply", "The cloud AI's reply was no JSON.", 502, `${s.provider}: the reply could not be read`);   // (2.2.68: the local AI answers then, as after every other failure)
    }
  }
  // (strict mode: a field the plan doesn't use comes back as null: taken out, as if it had been left out)
  if (strict) { try { text = JSON.stringify(dropNulls(JSON.parse(text))); } catch { /* left as it is: parsePlan and the shape check decide */ } }
  const u = usageOf(data);
  // (review) the test call prints one JSON line and nothing else (scripts/ai-test.js)
  if (stage !== "ai_test") log(rid, `${stage}_api_stats`, { provider: s.provider, model: s.model, rules: strict ? "strict" : mode, wallS: ((Date.now() - started) / 1000).toFixed(1), inTokens: u.inTokens, outTokens: u.outTokens });
  return text;
}

// (askmymodel-admin ai-test) one tiny call: works, or why not (never the key)
async function testCloud({ timeoutMs = 15000 } = {}) {
  const s = cloudSetting({ ...CONFIG, aiEngine: "api" });
  if (!s.ready) return { ok: false, why: s.why, provider: s.provider, model: s.model };
  const t0 = Date.now();
  try {
    const text = await askCloud([{ role: "user", content: "Reply with the JSON object {\"ok\": true} and nothing else." }], { timeoutMs, json: true, numPredict: 20, rid: "ai-test", stage: "ai_test", setting: s });
    return { ok: true, provider: s.provider, model: s.model, ms: Date.now() - t0, replied: /ok/i.test(text) };
  } catch (e) { return { ok: false, provider: s.provider, model: s.model, why: e.kind || "failed", detail: e.detail || "" }; }
}

module.exports = { askCloud, cloudSetting, testCloud, keyTarget, _formatDown: FORMAT_DOWN, _safeReason: safeReason, _jsonPart: jsonPart, _toStrict: toStrict, _dropNulls: dropNulls, _requestFor: requestFor, _textOf: textOf, _safeBase: safeBase };
