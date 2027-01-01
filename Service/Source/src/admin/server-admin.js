"use strict";
// What the administrator's Server Panel reads from the server (2.2.27, the owner's request of 26 Nov 2026: "check the
// health, logs and memory of the server from my Windows Server Panel"). Served under /api/admin/..., so only with the
// access key and only from the server itself (server.js adminOnly): the panel reaches them through its SSH connection
// (a forwarded port), never through the public tunnel.
//   - status(): the server (memory, CPU load, disk, uptime), this bridge (version, memory, uptime, sign-ins), what it
//     knows of each report it prepared (knowledge: definition, glossary, dashboard, measure counts) and the AI
//     (Ollama's version, the models it has, the one loaded and its memory);
//   - logTail(): the last lines of the bridge's log (already without viewers' words in Service mode: logger.js);
//   - pull: downloads an AI model through Ollama's own interface, one at a time, with its progress. Switching the bridge
//     to a downloaded model is a server action (askmymodel-admin set-model), not done here.
// Nothing here returns a setting's value, a key or a token.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { CONFIG, LOG_DIR, BRIDGE_DIR, BRIDGE_VERSION } = require("../config/config");

const MODEL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}(?::[a-z0-9][a-z0-9._-]{0,63})?$/i;
const STARTED = Date.now();

async function ollamaJson(p, { timeoutMs = 4000, method = "GET", body } = {}) {
  const r = await fetch(`${CONFIG.ollamaUrl}${p}`, { method, signal: AbortSignal.timeout(timeoutMs), ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  if (!r.ok) throw new Error(`Ollama ${p}: HTTP ${r.status}`);
  return r.json();
}

function disk(dir) {
  try {
    const s = fs.statfsSync(dir);
    const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
    return { path: dir, totalBytes: total, freeBytes: free, usedPct: total ? Math.round(((total - free) / total) * 1000) / 10 : null };
  } catch { return { path: dir, totalBytes: null, freeBytes: null, usedPct: null }; }
}

async function status({ signedIn = 0, people = [] } = {}) {
  const mem = process.memoryUsage();
  const total = os.totalmem(), free = os.freemem();
  const out = {
    at: new Date().toISOString(),
    server: {
      host: os.hostname(), platform: `${os.type()} ${os.release()}`, cpus: os.cpus().length,
      load: os.loadavg().map(x => Math.round(x * 100) / 100),
      memory: { totalBytes: total, freeBytes: free, usedPct: Math.round(((total - free) / total) * 1000) / 10 },
      uptimeSeconds: Math.round(os.uptime()), disk: disk(path.resolve(BRIDGE_DIR, ".."))
    },
    bridge: {
      version: BRIDGE_VERSION, node: process.version, uptimeSeconds: Math.round((Date.now() - STARTED) / 1000),
      memory: { rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, maxBytes: null }, signedIn,
      // (17 Dec 2026) who is signed in now, with today's counts (usage.js: counts and times only, never a question)
      signedInPeople: people,
      publicUrl: CONFIG.service?.publicUrl || CONFIG.publicUrl || null, aiModel: CONFIG.ollamaModel
    },
    // (2.2.53) today's questions in all, and what the AI is doing now (counts and times only, never a question)
    lastHour: require("./pulse").lastHour(),   // (2.2.68) answer times, failures by kind, the longest hold
    today: require("./usage").todayTotals(), activity: require("../planner/ollama").activity(),
    ai: { reachable: false, version: null, installed: [], loaded: [], error: null },
    modelDownload: pullState(),
    knowledge: { embedModel: CONFIG.embedModel, embedInstalled: null, reports: knownReports() }
  };
  try {
    const [v, tags, ps] = await Promise.all([ollamaJson("/api/version"), ollamaJson("/api/tags"), ollamaJson("/api/ps")]);
    out.ai.reachable = true;
    out.ai.version = v?.version || null;
    out.ai.installed = (tags?.models || []).map(m => ({ name: m.name, sizeBytes: m.size ?? null, modified: m.modified_at || null }));
    out.ai.loaded = (ps?.models || []).map(m => ({ name: m.name, sizeBytes: m.size ?? null, memoryBytes: m.size_vram ?? null, until: m.expires_at || null }));
    out.ai.configuredModelInstalled = out.ai.installed.some(m => m.name === CONFIG.ollamaModel);
    // ("nomic-embed-text" is listed by Ollama as "nomic-embed-text:latest")
    const embed = String(CONFIG.embedModel || "");
    out.knowledge.embedInstalled = Boolean(embed) && out.ai.installed.some(m => m.name === embed || (!embed.includes(":") && m.name === `${embed}:latest`));
  } catch (e) { out.ai.error = String(e.message || e).slice(0, 200); }
  return out;
}

// ---------------------------------------------------------------- what the bridge knows of each report (3 Dec 2026)
// One entry per report title prepared since the bridge started (the latest state of each, at most 50): where its
// measures' DAX came from, its glossary and dashboard layout files, its measure counts. Metadata only: no viewer's
// name, question or data (reports.js noteReportKnowledge). Read with the status, look-only key included.
const KNOWN = new Map();   // title -> entry
const MAX_KNOWN = 50;
function noteReport({ report, definition, glossary, dashboard, measures, withDax, searchFp = null } = {}) {
  const title = String(report || "").slice(0, 200);
  if (!title) return;
  KNOWN.delete(title);
  KNOWN.set(title, { report: title, definition: String(definition || "none"), glossary: glossary ? String(glossary) : null, dashboard: dashboard ? String(dashboard) : null,
    measures: Number(measures) || 0, withDax: Number(withDax) || 0, searchFp: searchFp ? String(searchFp) : null });
  while (KNOWN.size > MAX_KNOWN) KNOWN.delete(KNOWN.keys().next().value);
}
// (17 Dec 2026) each report's search ("ready", "pending" = being made, "failed", "none"), read now, not when it was noted
const knownReports = () => [...KNOWN.values()].map(({ searchFp, ...x }) => {
  let search = "none";
  try { search = searchFp ? require("../planner/embeddings").status(searchFp) : "none"; } catch { search = "none"; }
  return { ...x, search };
});

// The last `lines` lines of the bridge's log (at most 1,000, read from the last 2 MB), optionally only errors and
// warnings. The log file itself is the bridge's own (logs/bridge.log).
function logTail({ lines = 200, errorsOnly = false } = {}) {
  const n = Math.max(1, Math.min(1000, Number(lines) || 200));
  const file = path.join(LOG_DIR, "bridge.log");
  let text = "";
  try {
    const size = fs.statSync(file).size;
    const len = Math.min(size, 2 * 1024 * 1024);
    const fd = fs.openSync(file, "r");
    try { const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); text = buf.toString("utf8"); } finally { fs.closeSync(fd); }
  } catch { return { file: "bridge.log", lines: [] }; }
  let all = text.split(/\r?\n/).filter(Boolean);
  if (text.length >= 2 * 1024 * 1024) all = all.slice(1);   // (the first line may be cut)
  if (errorsOnly) all = all.filter(l => /request_failed|_failed\b|error|refused|warn|timeout|unavailable|FIX/i.test(l));
  return { file: "bridge.log", lines: all.slice(-n) };
}

// ---------------------------------------------------------------- AI model download (one at a time)
let PULL = null;   // { model, status, completed, total, startedAt, endedAt, error }
function pullState() { return PULL ? { ...PULL } : null; }
function startPull(model) {
  const name = String(model || "").trim();
  if (!MODEL_NAME.test(name)) return { ok: false, error: `That is not a model name (for example ${CONFIG.ollamaModel}).` };
  // (2.2.38) only a model of the model library (tested by Ask My Model); any other name is refused here and by the server kit
  const ml = require("./model-library");
  if (!ml.library().models.length) return { ok: false, error: "This server's model library is missing: install the server update again (Install update...)." };
  if (!ml.entry(name)) return { ok: false, error: `${name} is not in the model library: only tested models can be downloaded.` };
  if (PULL && !PULL.endedAt) return { ok: false, error: `A download is already running (${PULL.model}).` };
  PULL = { model: name, status: "starting", completed: 0, total: 0, startedAt: new Date().toISOString(), endedAt: null, error: null };
  (async () => {
    try {
      const r = await fetch(`${CONFIG.ollamaUrl}/api/pull`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: name, stream: true }), signal: AbortSignal.timeout(6 * 60 * 60 * 1000) });
      if (!r.ok || !r.body) throw new Error(`Ollama answered HTTP ${r.status}`);
      let rest = "";
      for await (const chunk of r.body) {
        rest += Buffer.from(chunk).toString("utf8");
        const parts = rest.split("\n"); rest = parts.pop();
        for (const p of parts) {
          if (!p.trim()) continue;
          let m; try { m = JSON.parse(p); } catch { continue; }
          if (m.error) throw new Error(String(m.error).slice(0, 200));
          if (m.status) PULL.status = String(m.status).slice(0, 80);
          if (Number.isFinite(m.total)) PULL.total = m.total;
          if (Number.isFinite(m.completed)) PULL.completed = m.completed;
        }
      }
      PULL.status = PULL.status === "success" ? "success" : PULL.status;
    } catch (e) { PULL.error = String(e.message || e).slice(0, 200); PULL.status = "failed"; }
    PULL.endedAt = new Date().toISOString();
  })();
  return { ok: true, download: pullState() };
}

module.exports = { status, logTail, startPull, pullState, noteReport, _reset: () => { PULL = null; } };
