"use strict";
// The bridge's settings: ONE place for everything that differs between machines (ports, the AI model and its
// address, folders, timeouts, limits, Power BI addresses, logging, feature switches). See C:\AskMyModel\Ask-My-Model-Documentation.html, the settings.
//
// Where a value comes from, first match wins:
//   1. the process environment (Windows environment variables, or "set NAME=value" before starting)
//   2. this bridge's own .env file (in the bridge folder, two levels up from this file; env-file.js), never another folder's
//   3. the default written below
// Every value is checked when the bridge starts: a wrong port, number, true/false, address or choice stops
// it with the setting's NAME and what is wrong (never its value when it is secret), instead of quietly
// running with something else. An empty value ("NAME=") means "use the default".
//
// Two modes from the same code:
//  - Desktop (default): answers from the report open in Power BI Desktop on this PC.
//  - Service: ASKMYMODEL_MODE=service. Answers from a report published to the Power BI Service.
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { loadEnvFile } = require("./env-file");
const { ROOT, DATA_DIR, SCRIPTS_DIR } = require("./paths");

// the bridge folder (where server.js and .env are), however the bridge was started
const BRIDGE_DIR = ROOT;
const SERVICE_FILE = path.join(BRIDGE_DIR, "service-config.json");

class ConfigError extends Error {}

// The offline tests never read this machine's .env (its values would change their results); config.test.js
// tests the loading itself.
const mainFile = require.main && require.main.filename ? path.basename(require.main.filename) : "";
const ENV = /\.test\.js$/.test(mainFile)
  ? { file: path.join(BRIDGE_DIR, ".env"), exists: false, skipped: true, loaded: [], shadowed: [], problems: [] }
  : loadEnvFile(BRIDGE_DIR);

const problems = ENV.problems.map(p => `.env ${p}`);
const SETTINGS = [];   // [{ name, value, source, secret }] for check-config.js (secrets never shown)
const sourceOf = name => (ENV.loaded.includes(name) ? ".env" : "environment");
const raw = name => { const v = process.env[name]; return v === undefined || String(v).trim() === "" ? undefined : String(v).trim(); };
const note = (name, value, source, secret = false) => { SETTINGS.push({ name, value, source, secret }); return value; };
// (a value set in the Windows / process environment wins over .env: then fixing .env would not help)
const bad = (name, why) => { problems.push(`${name} ${why}${raw(name) !== undefined && !ENV.loaded.includes(name) ? " (this value comes from an environment variable, not from .env)" : ""}`); };

// ---------------------------------------------------------------- typed readers (each records where it came from)
function text(name, def) {
  const v = raw(name);
  return v === undefined ? note(name, def, "default") : note(name, v, sourceOf(name));
}
function int(name, def, min, max) {
  const v = raw(name);
  if (v === undefined) return note(name, def, "default");
  if (!/^-?\d+$/.test(v)) { bad(name, `must be a whole number (from ${min} to ${max})`); return def; }
  const n = Number(v);
  if (n < min || n > max) { bad(name, `must be from ${min} to ${max}`); return def; }
  return note(name, n, sourceOf(name));
}
const port = (name, def) => int(name, def, 1, 65535);
const TRUE = /^(1|true|yes|on)$/i, FALSE = /^(0|false|no|off)$/i;
function bool(name, def) {
  const v = raw(name);
  if (v === undefined) return note(name, def, "default");
  if (TRUE.test(v)) return note(name, true, sourceOf(name));
  if (FALSE.test(v)) return note(name, false, sourceOf(name));
  bad(name, "must be true or false (also accepted: 1/0, yes/no, on/off)");
  return def;
}
function choice(name, def, options) {
  const v = raw(name);
  if (v === undefined) return note(name, def, "default");
  const hit = options.find(o => o.toLowerCase() === v.toLowerCase());
  if (!hit) { bad(name, `must be one of: ${options.join(", ")}`); return def; }
  return note(name, hit, sourceOf(name));
}
// http(s) address without a user name or password in it; "https" = only https (addresses tokens are sent to)
function url(name, def, { https = false } = {}) {
  const v = raw(name);
  if (v === undefined) return note(name, def, "default");
  let u;
  try { u = new URL(v); } catch { bad(name, "must be a full address such as http://127.0.0.1:11434"); return def; }
  if (https ? u.protocol !== "https:" : !/^https?:$/.test(u.protocol)) { bad(name, `must start with ${https ? "https://" : "http:// or https://"}`); return def; }
  if (u.username || u.password) { bad(name, "must not contain a user name or password"); return def; }
  // (used in a command line for az: only plain address characters)
  if (!/^[A-Za-z0-9:/._-]+$/.test(v.replace(/\/+$/, ""))) { bad(name, "may only contain letters, digits and : / . _ -"); return def; }
  return note(name, v.replace(/\/+$/, ""), sourceOf(name));
}
// a folder or file: absolute, or relative to this bridge's folder (never the folder the command was started in)
function dirPath(name, def) {
  const v = raw(name);
  return v === undefined ? note(name, path.resolve(BRIDGE_DIR, def), "default") : note(name, path.resolve(BRIDGE_DIR, v), sourceOf(name));
}
function list(name) {
  const v = raw(name);
  return v === undefined ? note(name, null, "default") : note(name, v.split(",").map(x => x.trim()).filter(Boolean).slice(0, 50), sourceOf(name));
}

// ---------------------------------------------------------------- mode
const IS_SERVICE = choice("ASKMYMODEL_MODE", "desktop", ["desktop", "service"]) === "service";
// service-config.json, where the Service settings were kept before 29 Oct 2026, is no longer read: its settings
// are in .env now. One left in the folder is said at start (never silently ignored or half used).
if (fs.existsSync(SERVICE_FILE)) bad("service-config.json", `is no longer read: its settings belong in .env (ASKMYMODEL_SERVICE_*, see service.env.example). Move it out of ${BRIDGE_DIR}`);

// ---------------------------------------------------------------- Power BI Service settings
// Ask My Model 1.24 (30 Oct 2026): every question runs as the viewer who asked (their own Microsoft sign-in), on
// the semantic model of the report named in the visual's Report link, and on nothing else. There is no default
// model, no model found from a visual's fields, and no server account answering for viewers (that account, the
// one "az login" signed in on this PC, would show every viewer what IT may see: row-level security bypassed).
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Settings of earlier versions that no longer do anything: said at start (never silently half used).
const RETIRED = {
  ASKMYMODEL_SERVICE_WORKSPACE_ID: "there is no default model any more: each visual's Report link names its report",
  ASKMYMODEL_SERVICE_DATASET_ID: "there is no default model any more: each visual's Report link names its report",
  ASKMYMODEL_SERVICE_REPORT_NAME: "the report's name comes from Power BI",
  ASKMYMODEL_SERVICE_AUTO_DETECT_MODEL: "a model is never searched for from a visual's fields any more: the Report link names it",
  ASKMYMODEL_SERVICE_MAX_MODELS: "models are no longer searched",
  ASKMYMODEL_GENERAL_MAX_TOKENS: "general questions are answered without the AI",
  ASKMYMODEL_GENERAL_TIMEOUT_MS: "general questions are answered without the AI"
};
const notices = [];
function readService() {
  for (const [name, why] of Object.entries(RETIRED)) if (raw(name) !== undefined) notices.push(`${name} is no longer used (${why}); it can be removed from .env.`);
  const svc = {
    // (the Service bridge answers no question without a Report link: this saved model only gives the AI's
    // start-up warm-up a prompt; keep it inside this bridge's own folder)
    metadataFile: dirPath("ASKMYMODEL_METADATA_FILE", path.join("data", "semantic-model-metadata.json")),
    accessKey: null,
    port: port("ASKMYMODEL_PORT", 3220),
    // The bridge's public https address (the tunnel's). The Service visual is built with it (stamp-visual.cmd):
    // the visual has no Server address setting. Optional here (a quick tunnel's address is only known after the
    // bridge started); check-service.cmd uses it.
    publicUrl: url("ASKMYMODEL_PUBLIC_URL", "", { https: true }),
    primaryMeasure: text("ASKMYMODEL_PRIMARY_MEASURE", "") || null,
    // Always on (1.24): each viewer signs in with their own Microsoft account and their questions run as them,
    // so Power BI applies their permissions and row-level security (user-auth.js).
    perUserSignIn: true,
    // (this bridge's own models folder: the Service bridge depends on no other bridge's files)
    modelsFolder: dirPath("ASKMYMODEL_SERVICE_MODELS_DIR", "models"),
    // Reports whose semantic model the server's own account (az login) may look up for a viewer who can't read
    // the report's details (a Power BI app or a direct share gives no workspace role). Report ids (GUIDs),
    // comma separated. Empty = never. The data is still read as the viewer, who must pass a query of their own.
    allowedReports: list("ASKMYMODEL_SERVICE_ALLOWED_REPORTS") || [],
    // Reports whose semantic model the administrator names here, for viewers who can't read the report's details
    // (a sharing link, a direct share or an app gives no workspace role, and Power BI then refuses that lookup).
    // No server account is needed: the data is still read only as the viewer, who must pass a query of their
    // own on that model (Read + Build; their row-level security). "<report id>:<model id>[:<model name>]",
    // comma separated; the name is the model's name as in the models folder (definitions, glossary).
    reportModels: list("ASKMYMODEL_SERVICE_REPORT_MODELS") || [],
    clientId: text("ASKMYMODEL_SERVICE_CLIENT_ID", ""),
    tenantId: text("ASKMYMODEL_SERVICE_TENANT_ID", ""),
    requestsPerMinute: int("ASKMYMODEL_SERVICE_REQUESTS_PER_MINUTE", 30, 1, 10000),
    // (2.2.52) questions one viewer may have being answered at the same moment, so one person can't hold every AI place
    questionsAtOnce: int("ASKMYMODEL_SERVICE_QUESTIONS_AT_ONCE", 3, 1, 50),
    // Browser pages (by their Origin) that may call this server. Default: Power BI's own addresses and the
    // sandboxed visual's "null" origin. CORS only decides which pages may READ answers; each viewer's own
    // sign-in is what protects the data.
    allowedOrigins: list("ASKMYMODEL_SERVICE_ALLOWED_ORIGINS"),
    // A sign-in session only works from the browser that started it: "agent" (default: the same browser
    // program, by its User-Agent), "ip+agent" (also the same network address), or "off".
    sessionBinding: choice("ASKMYMODEL_SERVICE_SESSION_BINDING", "agent", ["agent", "ip+agent", "off"]),
    // How long a sign-in code may be entered (Microsoft allows 15 minutes). 2-15, default 5.
    signInCodeMinutes: int("ASKMYMODEL_SERVICE_SIGN_IN_CODE_MINUTES", 5, 2, 15),
    // Which proxy header names the viewer's address (service-guard.js): "cloudflare" (default: the cloudflared
    // tunnel), "forwarded" (a local proxy that appends to X-Forwarded-For), "none".
    trustedProxy: choice("ASKMYMODEL_SERVICE_TRUSTED_PROXY", "cloudflare", ["cloudflare", "forwarded", "none"]),
    // a report address check-service.cmd looks up (optional)
    testReportLink: text("ASKMYMODEL_SERVICE_TEST_REPORT_LINK", "")
  };
  // Per-viewer sign-in can't be turned off any more: refused, not ignored (someone who turned it off expects
  // questions to run as the server's account, which 1.24 never does).
  const perUser = raw("ASKMYMODEL_SERVICE_PER_USER_SIGN_IN");
  if (perUser !== undefined && FALSE.test(perUser)) bad("ASKMYMODEL_SERVICE_PER_USER_SIGN_IN", "can't be false: every question runs as the viewer who asked (their row-level security applies). Remove the line, or set it to true");
  note("ASKMYMODEL_SERVICE_PER_USER_SIGN_IN", true, perUser === undefined ? "default (always on)" : sourceOf("ASKMYMODEL_SERVICE_PER_USER_SIGN_IN"));
  // The app registration viewers sign in through: required at start (not first discovered at the first sign-in).
  if (!svc.clientId) bad("ASKMYMODEL_SERVICE_CLIENT_ID", "is required: the Application (client) ID of the app registration viewers sign in through (Microsoft Entra > App registrations)");
  else if (!GUID_RE.test(svc.clientId)) bad("ASKMYMODEL_SERVICE_CLIENT_ID", "must be the app registration's Application (client) ID, a GUID");
  if (!GUID_RE.test(svc.tenantId || "")) bad("ASKMYMODEL_SERVICE_TENANT_ID", "is required: your organisation's Directory (tenant) ID, a GUID, so only its accounts can sign in");
  for (const id of svc.allowedReports) if (!GUID_RE.test(id)) bad("ASKMYMODEL_SERVICE_ALLOWED_REPORTS", `must list report ids (GUIDs from the report's address .../reports/<id>/...): "${String(id).slice(0, 60)}" is not one`);
  svc.allowedReports = svc.allowedReports.map(x => x.toLowerCase());
  const pinned = {};
  for (const entry of svc.reportModels) {
    const [rep, ds, ...rest] = String(entry).split(":");
    if (!GUID_RE.test((rep || "").trim()) || !GUID_RE.test((ds || "").trim())) { bad("ASKMYMODEL_SERVICE_REPORT_MODELS", `each entry is <report id>:<model id>[:<model name>] (GUIDs from .../reports/<id>/... and the model's settings address .../datasets/<id>/...): "${String(entry).slice(0, 80)}" is not one`); continue; }
    const id = rep.trim().toLowerCase();
    if (pinned[id]) bad("ASKMYMODEL_SERVICE_REPORT_MODELS", `report ${id} is listed twice`);
    pinned[id] = { datasetId: ds.trim().toLowerCase(), name: rest.join(":").trim().slice(0, 200) };
  }
  svc.reportModels = pinned;
  // The access key: for the bridge's own admin requests and check scripts only (1.24: the visual no longer has
  // one; a key inside a visual is readable by anyone who can open the report's files or the browser's tools).
  // Made once when there is none, and added at the end of this bridge's .env (nothing in .env is overwritten).
  const envKey = raw("ASKMYMODEL_SERVICE_ACCESS_KEY");
  if (envKey !== undefined) {
    if (envKey.length < 24) bad("ASKMYMODEL_SERVICE_ACCESS_KEY", "must be at least 24 characters (leave it empty to have one made)");
    svc.accessKey = note("ASKMYMODEL_SERVICE_ACCESS_KEY", envKey, sourceOf("ASKMYMODEL_SERVICE_ACCESS_KEY"), true);
  } else {
    const made = crypto.randomBytes(24).toString("base64url");
    let where = "memory only (not saved)";
    try {
      if (!ENV.skipped) { fs.appendFileSync(ENV.file, `${ENV.exists ? "\n" : ""}# made by the bridge on ${new Date().toISOString().slice(0, 10)}: the admin access key (check scripts)\nASKMYMODEL_SERVICE_ACCESS_KEY=${made}\n`); where = ".env"; }
    } catch { /* kept in memory */ }
    svc.accessKey = note("ASKMYMODEL_SERVICE_ACCESS_KEY", made, `made now, saved in ${where}`, true);
  }
  // (2.2.31) the look-only key: what a VIEWER's Server Panel uses (the server's update makes it; never made here).
  // It opens only the admin pages that show (status, logs, users), never one that changes anything.
  const viewKey = raw("ASKMYMODEL_SERVICE_VIEW_KEY");
  svc.viewKey = null;
  if (viewKey !== undefined && viewKey !== "") {
    if (viewKey.length < 24) bad("ASKMYMODEL_SERVICE_VIEW_KEY", "must be at least 24 characters");
    else if (viewKey === svc.accessKey) bad("ASKMYMODEL_SERVICE_VIEW_KEY", "must differ from the admin access key");
    else svc.viewKey = note("ASKMYMODEL_SERVICE_VIEW_KEY", viewKey, sourceOf("ASKMYMODEL_SERVICE_VIEW_KEY"), true);
  }
  return svc;
}
const SERVICE = IS_SERVICE ? readService() : null;

// ---------------------------------------------------------------- settings for both modes
const CONFIG = {
  mode: SERVICE ? "service" : "desktop",
  // The bridge listens on 127.0.0.1 only (a fixed safety rule, not a setting).
  port: SERVICE ? SERVICE.port : port("ASKMYMODEL_PORT", 3210),
  // ---- the local AI (Ollama)
  ollamaUrl: url("ASKMYMODEL_OLLAMA_URL", "http://127.0.0.1:11434"),
  ollamaModel: text("ASKMYMODEL_OLLAMA_MODEL", "qwen2.5:3b-instruct"),
  // (3 Dec 2026) the small embedding model beside the AI (Ollama): retrieval finds a question's figures by meaning
  // as well as by words (planner/embeddings.js; metadata texts and the question only). Set but empty, or "off" /
  // "none" = words only (BM25); not installed = words only, said once in the log
  embedModel: process.env.ASKMYMODEL_EMBED_MODEL !== undefined && /^\s*(off|none)?\s*$/i.test(process.env.ASKMYMODEL_EMBED_MODEL)
    ? note("ASKMYMODEL_EMBED_MODEL", "", sourceOf("ASKMYMODEL_EMBED_MODEL")) : text("ASKMYMODEL_EMBED_MODEL", "nomic-embed-text"),
  // (21 Dec 2026, owner: "switch the local AI to an API key so it goes faster") which AI plans the questions: "local"
  // (Ollama on this server, the default) or "api" (a cloud AI by its API key: cloud-ai.js). The same instructions go
  // to either; only the question's words and the report's field names leave the server, never data. A cloud call
  // that fails is planned by the local AI instead. Set from the Server Panel (askmymodel-admin ai-engine / ai-key).
  aiEngine: choice("ASKMYMODEL_AI_ENGINE", "local", ["local", "api"]),
  aiProvider: choice("ASKMYMODEL_AI_PROVIDER", "groq", ["groq", "gemini", "grok", "openai-compatible"]),
  // the provider's address: empty = the provider's own documented one (cloud-ai.js PROVIDERS); https only (cloud-ai.js
  // safeBase: plain http only to this machine itself, for tests)
  aiBaseUrl: raw("ASKMYMODEL_AI_BASE_URL") ? url("ASKMYMODEL_AI_BASE_URL", "") : note("ASKMYMODEL_AI_BASE_URL", "", "default"),
  aiModel: text("ASKMYMODEL_AI_MODEL", ""),
  aiApiKey: note("ASKMYMODEL_AI_API_KEY", String(raw("ASKMYMODEL_AI_API_KEY") || ""), sourceOf("ASKMYMODEL_AI_API_KEY"), true),
  // (2.2.46, review) which provider and host the key was saved for ("groq|default", "openai-compatible|api.example.com"),
  // written by askmymodel-admin ai-key set: the key is never sent to another one (empty: a key saved before 2.2.46)
  aiKeyFor: text("ASKMYMODEL_AI_KEY_FOR", ""),
  // the most a cloud call may take before the local AI plans the question instead
  aiApiTimeoutMs: int("ASKMYMODEL_AI_API_TIMEOUT_MS", 20000, 3000, 120000),
  // cloud questions at once (the cloud has no CPU limit of this server's; local fallbacks still queue as before)
  aiApiQueue: int("ASKMYMODEL_AI_API_QUEUE", 24, 2, 200),
  numCtx: int("ASKMYMODEL_NUM_CTX", 4096, 1024, 131072),
  // Most tokens the AI may write for a plan (a JSON plan: median 42, longest 166 live) and a plain answer.
  planMaxTokens: int("ASKMYMODEL_PLAN_MAX_TOKENS", 260, 64, 4096),
  // How tightly the AI's plan is constrained (Ollama structured output, plan-schema.js): "shape" = the plan's
  // keys, types, operators and limits; "strict" = also only the measure and column names it was shown;
  // "off" = any JSON object. Keep identical on every call: a change forces a model reload.
  // (17 Dec 2026, real-model test) "repair": the first plan with JSON only (the model plans as it understands: Qwen3 4B
  // left every breakdown out under any grammar, and wrote it 11 times in 11 without one), and the one repair attempt
  // under the strict grammar (only the report's own names, a valid shape guaranteed). Every plan is still checked by code.
  planSchema: choice("ASKMYMODEL_PLAN_SCHEMA", "repair", ["repair", "shape", "strict", "off"]),
  // What the planning AI is shown (25 Nov 2026, semantic-layer.js): "shortlist" = for each question only the
  // figures and lists retrieved for it from the report's semantic layer, and its reply may name only those
  // (strict schema); "catalog" = the trimmed whole catalog in its instructions (before 2.2.16).
  plannerContext: choice("ASKMYMODEL_PLANNER_CONTEXT", "shortlist", ["shortlist", "catalog"]),
  keepAlive: text("ASKMYMODEL_KEEP_ALIVE", "60m"),
  // how long a chat's session (its earlier questions, for follow-ups) lasts without a question: chat-session.js
  chatIdleMinutes: int("ASKMYMODEL_CHAT_IDLE_MINUTES", 240, 5, 24 * 60),
  // Touch the AI model every few minutes while idle, so Windows does not page it out (0 = off).
  keepWarmMinutes: int("ASKMYMODEL_KEEP_WARM_MIN", 4, 0, 1440),
  // Questions that may wait for the AI at once; the next one is told the AI is busy.
  aiQueue: int("ASKMYMODEL_AI_QUEUE", 6, 1, 100),
  // ---- time limits (ms). The whole request also has a budget below the visual's 120 s limit.
  requestBudgetMs: int("ASKMYMODEL_REQUEST_BUDGET_MS", 115000, 5000, 600000),
  plannerTimeoutMs: int("ASKMYMODEL_PLANNER_TIMEOUT_MS", 75000, 1000, 600000),
  repairTimeoutMs: int("ASKMYMODEL_REPAIR_TIMEOUT_MS", 30000, 1000, 600000),
  daxTimeoutMs: int("ASKMYMODEL_DAX_TIMEOUT_MS", 45000, 1000, 600000),
  // reading a model's structure (Desktop and Service), the AI's first load after a start, Power BI API calls
  metadataTimeoutMs: int("ASKMYMODEL_METADATA_TIMEOUT_MS", 60000, 5000, 600000),
  warmupTimeoutMs: int("ASKMYMODEL_WARMUP_TIMEOUT_MS", 180000, 10000, 1800000),
  pbiApiTimeoutMs: int("ASKMYMODEL_PBI_API_TIMEOUT_MS", 20000, 2000, 300000),
  // ---- answers
  // Rows read for one answer: enough for a month-by-member breakdown (15 months x 200 salesmen = 3,000)
  // to be complete; the Execute Queries API allows up to 100,000.
  maxRows: int("ASKMYMODEL_MAX_ROWS", 5000, 10, 100000),
  listRows: int("ASKMYMODEL_LIST_ROWS", 10, 1, 1000),        // rows listed under the explanation
  planCacheSize: int("ASKMYMODEL_PLAN_CACHE", 300, 0, 100000), // repeated questions skip the AI step (data is still queried live)
  numberLocale: text("ASKMYMODEL_NUMBER_LOCALE", "en-US"),
  // (24 Nov 2026) fields the report's author hid from the field list: "use" (default) answers from them like
  // visible ones (only the relevant ones go to the AI anyway; design helpers such as colours, icons and titles
  // never do), "hide" keeps them out unless the report's glossary names them in "useHidden"
  // (2.2.59, full review 24 Dec 2026: "hidden", "off" and "false" were taken for "use" without a word) the private choice under any plain
  // word for it; a word that says neither stops the start, like every other wrong value
  hiddenFields: /^(?:hide|hidden|off|no|false|0)$/i.test(text("ASKMYMODEL_HIDDEN_FIELDS", "use")) ? "hide" : /^(?:use|used|show|on|yes|true|1)$/i.test(text("ASKMYMODEL_HIDDEN_FIELDS", "use")) ? "use" : choice("ASKMYMODEL_HIDDEN_FIELDS", "hide", ["use", "hide"]),
  // (2.2.25) Service mode: signed-in viewers stay signed in across a bridge restart (kept encrypted with Windows data
  // protection in signins.bin of the folder for saved state, src/auth/session-store.js). "off": a restart signs everyone out, as before.
  keepSignIns: bool("ASKMYMODEL_KEEP_SIGNINS", true),   // ("false", "no" and "0" were taken for "on")
  // The period picker's quick choices end at the last date this measure has data. Empty = worked out from
  // each report's own model (model-catalog.js choosePrimaryMeasure).
  primaryMeasure: SERVICE ? SERVICE.primaryMeasure || "" : text("ASKMYMODEL_PRIMARY_MEASURE", ""),
  // A thumbs up teaching the AI that question's plan (retrieval.js): off unless the PC's owner turns it on;
  // never on the Service bridge.
  learnFromRatings: !SERVICE && bool("ASKMYMODEL_LEARN_FROM_RATINGS", false),
  // ---- Power BI Desktop
  // Find the report the question came from and read its model live (off = use the saved metadata file).
  // A fixed port (ASKMYMODEL_AS_PORT, read by pbi-connection.ps1) also means one fixed model.
  asPort: SERVICE ? null : (raw("ASKMYMODEL_AS_PORT") === undefined ? note("ASKMYMODEL_AS_PORT", null, "default") : port("ASKMYMODEL_AS_PORT", null)),
  autoModel: false,
  modelCheckMs: int("ASKMYMODEL_MODEL_CHECK_MS", 60000, 5000, 3600000),   // how often the active model is checked for edits
  // ---- Power BI Service addresses (change only for a national cloud; tokens are sent to them)
  pbiApiUrl: url("ASKMYMODEL_PBI_API_URL", "https://api.powerbi.com/v1.0/myorg", { https: true }),
  pbiResource: url("ASKMYMODEL_PBI_RESOURCE", "https://analysis.windows.net/powerbi/api", { https: true }),
  authHost: url("ASKMYMODEL_AUTH_HOST", "https://login.microsoftonline.com", { https: true }),
  sessionMaxHours: int("ASKMYMODEL_SESSION_MAX_HOURS", 24, 1, 720),
  // ---- folders
  logDir: dirPath("ASKMYMODEL_LOG_DIR", "logs"),
  modelsDir: dirPath("ASKMYMODEL_MODELS_DIR", "models"),
  // another bridge folder whose feedback feedback-report.js should also read: none unless set (each bridge is
  // self-contained; 3 Nov 2026)
  peerBridgeDir: raw("ASKMYMODEL_PEER_BRIDGE_DIR") ? dirPath("ASKMYMODEL_PEER_BRIDGE_DIR", ".") : note("ASKMYMODEL_PEER_BRIDGE_DIR", null, "default"),
  // ---- logging
  // What a question's log lines may hold: "full" (Desktop default) or "redacted" (Service default).
  logContent: choice("ASKMYMODEL_LOG_CONTENT", SERVICE ? "redacted" : "full", ["full", "redacted"]),
  logMaxMb: int("ASKMYMODEL_LOG_MAX_MB", 10, 1, 1024),
  logKeep: int("ASKMYMODEL_LOG_KEEP", 5, 1, 100),
  debug: bool("ASKMYMODEL_DEBUG", false),
  service: SERVICE
};
CONFIG.autoModel = !SERVICE && bool("ASKMYMODEL_AUTO_MODEL", true) && CONFIG.asPort === null;
if (CONFIG.planMaxTokens >= CONFIG.numCtx / 2) bad("ASKMYMODEL_PLAN_MAX_TOKENS", "must be less than half of ASKMYMODEL_NUM_CTX");
if (!SERVICE && !CONFIG.metadataFile) CONFIG.metadataFile = dirPath("ASKMYMODEL_METADATA_FILE", path.join("data", "semantic-model-metadata.json"));
if (SERVICE) CONFIG.metadataFile = SERVICE.metadataFile;
if (raw("ASKMYMODEL_ADOMD_DLL") !== undefined) note("ASKMYMODEL_ADOMD_DLL", raw("ASKMYMODEL_ADOMD_DLL"), sourceOf("ASKMYMODEL_ADOMD_DLL"));   // read by pbi-connection.ps1

if (problems.length) {
  const err = new ConfigError(`Ask My Model settings are not valid (${IS_SERVICE ? "Service" : "Desktop"} bridge, ${BRIDGE_DIR}):\n  - ${problems.join("\n  - ")}\nFix these in ${ENV.file} (the names and what is allowed: the documentation, "Every setting"), then start the bridge again.`);
  // The bridge itself and its keeper stop here with the reason only (no stack trace); tools that load the
  // settings (check-config.js, check-service.js, tests) get the error to show in their own way.
  if (/^(server|bridge-supervisor)\.js$/.test(mainFile)) { console.error(err.message); process.exit(1); }
  throw err;
}

// the PowerShell helpers the bridge runs (src\paths.js says where everything is)
const DAX_SCRIPT = path.join(ROOT, "src", "powerbi", "query-dax.ps1");
const LIST_SCRIPT = path.join(ROOT, "src", "powerbi", "list-models.ps1");
const WHO_SCRIPT = path.join(ROOT, "src", "auth", "who-asked.ps1");
const STOP_SCRIPT = path.join(SCRIPTS_DIR, "stop-old-bridge.ps1");
// Shown in /health so it is always clear which code is answering (and that only one bridge runs).
const BRIDGE_VERSION = `2.2.70${SERVICE ? "-service" : ""}`;
const STARTED_AT = new Date().toISOString();
const MODELS_DIR = CONFIG.modelsDir;
const LIVE_METADATA_FILE = CONFIG.metadataFile;
const LOG_DIR = CONFIG.logDir;
// this PC's cached value profile (data\model-value-profile.json). The offline tests never read or write it (like
// .env above): they get a file of their own in the temp folder, so this PC's own data never changes a test's result.
const PROFILE_FILE = /\.test\.js$/.test(mainFile) ? path.join(require("os").tmpdir(), `askmymodel-test-profile-${process.pid}.json`)
  : path.join(DATA_DIR, "model-value-profile.json");

// The settings as check-config.js shows them: name, value and where it came from; secret values never shown.
function describeConfig() {
  return SETTINGS.map(s => ({ name: s.name, source: s.source, value: s.secret ? (s.value ? `(set, ${String(s.value).length} characters)` : "(not set)") : s.value }));
}

module.exports = { BRIDGE_DIR, BRIDGE_VERSION, CONFIG, CONFIG_NOTICES: notices, DATA_DIR, DAX_SCRIPT, ENV, LIST_SCRIPT, LIVE_METADATA_FILE, LOG_DIR, MODELS_DIR, PROFILE_FILE,
  STARTED_AT, STOP_SCRIPT, WHO_SCRIPT, describeConfig };
