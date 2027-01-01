"use strict";
// Embedding search beside BM25 (3 Dec 2026, the owner approved the small "nomic-embed-text" model in Ollama).
//
// What goes to the embedding model: only metadata texts (a figure's or list's name, label, glossary and page words,
// description) with "search_document: ", and the question's own words with "search_query: " (2.2.38: the words the model
// library gives for the search model in use; those are nomic-embed-text's). Never data rows, member values read from
// data, answers or anything a viewer's permissions decide.
// What is kept: one vector per metadata text, in memory and on the server's disk, keyed by the embedding model's exact
// version and the text (so the same for every viewer of that model; nothing per viewer). The question's vector is never kept.
// Never in the way: no model setting (ASKMYMODEL_EMBED_MODEL="" / off), the model not installed, Ollama unreachable,
// an error or a slow reply -> retrieval is BM25 only, said once in the log (embed_unavailable reason=...). The
// documents are embedded in the background (when a report is prepared, or at its first question), a batch at a
// time, giving way for a moment to a viewer's question with the chat AI; a question never waits for them.
// (2.2.54) Looks after itself: what failed is tried again, a missing model is fetched again, another version of the model
// or a changed report makes new vectors (only the texts that changed).
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { CONFIG } = require("../config/config");
const { log } = require("../logging/logger");

const QUERY_TIMEOUT_MS = 3000;     // the question's embedding: longer than this -> BM25 only for this question
                                   // (2.2.54: 1.5 s was less than Ollama needs to load the model again after a restart)
const DOC_TIMEOUT_MS = 60000;      // one batch of documents
const BATCH = 32;                  // documents per call (small calls: the chat AI's calls are never held up long)
const MAX_LAYERS = 20;             // reports' layers kept (least recently used dropped)
const MAX_TEXTS = 20000;           // texts kept, 768 numbers each: at most about 60 MB
let RETRY_MS = [60e3, 2 * 60e3, 5 * 60e3, 15 * 60e3, 30 * 60e3];   // a failed layer is tried again by itself
const GIVE_WAY_MS = 3000;          // a batch waits this long at most for the chat AI
const PULL_AGAIN_MS = 6 * 60 * 60 * 1000;
// embedding calls at once: one background batch + every AI question the bridge takes at once (17 Dec 2026: a fixed 3
// left the 4th and 5th of five people asking together without the search, words only)
const maxInflight = () => Math.max(3, (Number(CONFIG.aiQueue) || 0) + 1);

const UNCHECKED = () => ({ at: 0, ok: false, reason: "unchecked", digest: "" });
const NO_STORE = () => ({ id: null, loaded: null, dirty: false, writing: Promise.resolve() });
let fake = null;                   // tests: async (texts) -> vectors, instead of Ollama
let fakeStrong = Infinity;
let avail = UNCHECKED();
let lastReason = null;             // the reason logged last (each reason once, until embeddings work again)
let inflight = 0;
let building = Promise.resolve();  // one report's vectors made at a time: the next one finds the texts they share
let pulledAt = 0;
let store = NO_STORE();
const LAYERS = new Map();          // fingerprint -> { status: "pending" | "ready" | "failed", vectors, at, usedAt, tries, retryAt, promise }
const VECS = new Map();            // text key -> Float32Array (unit length), in the order of last use

const modelName = () => (fake ? "fake" : String(CONFIG.embedModel || "").trim());
// (2.2.38) the words put before a document and a question, as the search model expects them: from the model library
// (each search model has its own; nomic-embed-text's "search_document: " / "search_query: " when it names none)
function prefixes() {
  let e = null;
  try { e = require("../admin/model-library").entry(modelName()); } catch { e = null; }
  return { doc: typeof e?.docPrefix === "string" ? e.docPrefix : "search_document: ", query: typeof e?.queryPrefix === "string" ? e.queryPrefix : "search_query: " };
}
// (2.2.54) how near a text must be to a question to be taken as another way of saying it, measured for this search model
// (model library "strongMatch"); a model without the measure has none, so nothing is ever a strong match
function strongMatch() {
  if (fake) return fakeStrong;
  try { const x = Number(require("../admin/model-library").entry(modelName())?.strongMatch); return x > 0 && x < 1 ? x : Infinity; } catch { return Infinity; }
}
const sha = t => crypto.createHash("sha256").update(t).digest("hex");
const reasonError = reason => Object.assign(new Error(`embedding ${reason}`), { reason });
function noteUnavailable(reason, rid = "-") {
  if (lastReason !== reason) { lastReason = reason; log(rid, "embed_unavailable", { reason, model: modelName() || "-" }); }
}
function noteWorking() { lastReason = null; }

// ---------------------------------------------------------------- the vectors kept
// (17 Dec 2026: kept on the server too; 2.2.54: one vector per TEXT, not one file per report) A report whose model gained
// one figure makes only that figure's vectors, two reports share the texts they have in common, and a restart or an update
// makes none. In the bridge's models folder, _search\<model version>.vec: one line of JSON, then the numbers; written
// beside and renamed. A file that doesn't fit exactly (count, size, checksum, finite numbers) is ignored and made again.
const savedDir = () => path.join(CONFIG.service?.modelsFolder || CONFIG.modelsDir || "models", "_search");
// the model's exact version: its name, the digest Ollama gives it and the words put before a text
const modelId = () => sha(`${modelName()}|${avail.digest}|${prefixes().doc}`).slice(0, 32);
const textKey = t => sha(t).slice(0, 32);
function keep(key, v) { VECS.delete(key); VECS.set(key, v); while (VECS.size > MAX_TEXTS) VECS.delete(VECS.keys().next().value); }
function readStore(buf) {
  const nl = buf.indexOf(10);
  if (nl < 2 || nl > 4 * 1024 * 1024) return null;
  const h = JSON.parse(buf.toString("utf8", 0, nl)), n = Array.isArray(h.keys) ? h.keys.length : 0, data = buf.subarray(nl + 1);
  if (h.v !== 2 || !(Number.isInteger(h.dims) && h.dims > 0 && h.dims <= 8192) || n < 1 || n > MAX_TEXTS || data.length !== n * h.dims * 4) return null;
  if (!h.keys.every(k => /^[0-9a-f]{32}$/.test(k)) || h.sum !== sha(data)) return null;
  // (the numbers as they are in memory: every server Ask My Model runs on is little-endian, as the file)
  const all = new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
  for (let i = 0; i < all.length; i++) if (!Number.isFinite(all[i])) return null;
  return h.keys.map((k, i) => [k, all.slice(i * h.dims, (i + 1) * h.dims)]);
}
// the saved vectors of the model version in use, read once (any: also with the tests' stand-in)
function openStore(any = false) {
  const id = modelId();
  if (store.id === id && store.loaded) return store.loaded;
  VECS.clear();
  store.id = id; store.dirty = false;
  store.loaded = (async () => {
    if (fake && !any) return 0;
    try {
      const file = path.join(savedDir(), `${id}.vec`), st = await fs.promises.lstat(file);
      if (!st.isFile() || st.size > 256 * 1024 * 1024) return 0;
      const rows = readStore(await fs.promises.readFile(file));
      if (!rows || store.id !== id) return 0;
      for (const [k, v] of rows) if (!VECS.has(k)) VECS.set(k, v);
      return rows.length;
    } catch { return 0; }
  })();
  return store.loaded;
}
function saveStore(any = false) {
  if ((fake && !any) || !store.dirty) return store.writing;
  store.dirty = false;
  const id = store.id, dir = savedDir(), file = path.join(dir, `${id}.vec`), tmp = `${file}.${process.pid}.tmp`;
  store.writing = store.writing.then(async () => {
    try {
      if (!VECS.size || store.id !== id) return;
      const dims = VECS.values().next().value.length, rows = [...VECS].filter(([, v]) => v.length === dims);
      const data = Buffer.concat(rows.map(([, v]) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)));
      const head = JSON.stringify({ v: 2, model: modelName(), dims, sum: sha(data), keys: rows.map(([k]) => k) });
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o750 });
      await fs.promises.writeFile(tmp, Buffer.concat([Buffer.from(`${head}\n`, "utf8"), data]), { mode: 0o640 });
      await fs.promises.rename(tmp, file);
      // our own older files only: the ones per report (until 2.2.53), all but the newest of other model versions, and what a
      // crash left half-written (older than an hour: never another process's write)
      const names = await fs.promises.readdir(dir);
      const other = await Promise.all(names.filter(f => /^[0-9a-f]{32}\.vec$/.test(f) && f !== `${id}.vec`).map(async f => ({ f, t: (await fs.promises.stat(path.join(dir, f))).mtimeMs })));
      const gone = [...names.filter(f => /^[0-9a-f]{32}\.json$/.test(f)), ...other.sort((a, b) => b.t - a.t).slice(1).map(x => x.f)];
      for (const f of names.filter(f => /^[0-9a-f]{32}\.vec\.\d+\.tmp$/.test(f))) if (Date.now() - (await fs.promises.stat(path.join(dir, f))).mtimeMs > 3600e3) gone.push(f);
      for (const f of gone) await fs.promises.rm(path.join(dir, f), { force: true });
    } catch {   // kept in memory; written again with the next change
      if (store.id === id) store.dirty = true;
      await fs.promises.rm(tmp, { force: true }).catch(() => {});
    }
  });
  return store.writing;
}

// ---------------------------------------------------------------- the model
// Is the embedding model there? (Ollama's installed list, read again after 5 min when it was, 1 min when it wasn't)
async function available(rid = "-", { timeoutMs = 1500, now = false } = {}) {
  if (fake) return true;
  if (!modelName()) { avail = { ...UNCHECKED(), at: Date.now(), reason: "off" }; noteUnavailable("off", rid); return false; }
  if (!now && avail.reason !== "unchecked" && Date.now() - avail.at < (avail.ok ? 5 * 60 * 1000 : 60 * 1000)) { if (!avail.ok) noteUnavailable(avail.reason, rid); return avail.ok; }
  const was = avail.digest;
  try {
    const r = await fetch(`${CONFIG.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    const body = await r.json(), want = modelName();
    const m = (Array.isArray(body?.models) ? body.models : []).find(x => { const n = String(x?.name || x?.model || ""); return n === want || (!want.includes(":") && n === `${want}:latest`); });
    avail = { at: Date.now(), ok: Boolean(m), reason: m ? "ok" : "model_missing", digest: m ? String(m.digest || "") : was };
    // (2.2.54) another version of the model under the same name: its numbers don't go with the ones made before
    if (m && was && was !== avail.digest) { log(rid, "embed_model_changed", { model: want }); LAYERS.clear(); }
  } catch { avail = { at: Date.now(), ok: false, reason: "unreachable", digest: was }; }
  if (!avail.ok) noteUnavailable(avail.reason, rid);
  if (avail.reason === "model_missing") pullMissing(rid);
  return avail.ok;
}
// (2.2.54) The configured search model is not on the server (its download failed during an install or update): fetched again
// by itself, at most every 6 hours, only on a server and only the search model of the model library (tested). The panel
// shows the download; the reports' vectors follow by themselves (prepare's retry).
function pullMissing(rid = "-") {
  if (fake || !CONFIG.service || (pulledAt && Date.now() - pulledAt < PULL_AGAIN_MS)) return;
  try {
    const name = modelName(), e = require("../admin/model-library").entry(name);
    if (!e || e.role !== "embed") return;
    const r = require("../admin/server-admin").startPull(name), started = Boolean(r && r.ok);
    if (started) pulledAt = Date.now();   // (refused: another download is running; asked again at the next try)
    log(rid, "embed_model_download", { model: name, started });
  } catch { /* words only, as before */ }
}

// unit length, so cosine similarity is a plain dot product
function unit(v) {
  const out = new Float32Array(v.length);
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}
function dot(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

async function embed(texts, { timeoutMs }) {
  if (fake) {
    let timer;
    const v = await Promise.race([fake(texts), new Promise((_, no) => { timer = setTimeout(() => no(reasonError("timeout")), Math.max(100, timeoutMs)); })]).finally(() => clearTimeout(timer));
    if (!Array.isArray(v) || v.length !== texts.length) throw reasonError("bad_reply");
    return v.map(unit);
  }
  if (inflight >= maxInflight()) throw reasonError("busy");
  inflight++;
  try {
    const r = await fetch(`${CONFIG.ollamaUrl}/api/embed`, { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(Math.max(100, timeoutMs)),
      body: JSON.stringify({ model: modelName(), input: texts, keep_alive: CONFIG.keepAlive, truncate: true }) });
    if (!r.ok) {
      const t = (await r.text().catch(() => "")).slice(0, 200);
      throw reasonError(r.status === 404 || /not found|pull/i.test(t) ? "model_missing" : `http_${r.status}`);
    }
    const j = await r.json();
    const v = j && j.embeddings;
    if (!Array.isArray(v) || v.length !== texts.length || !v.every(x => Array.isArray(x) && x.length && x.every(Number.isFinite))) throw reasonError("bad_reply");
    return v.map(unit);
  } catch (e) {
    if (e.reason) throw e;
    throw reasonError(e && (e.name === "TimeoutError" || e.name === "AbortError") ? "timeout" : "unreachable");
  } finally { inflight--; }
}

// ---------------------------------------------------------------- a report's vectors
const fingerprint = texts => sha(`${modelName()}\n${texts.join("\n")}`).slice(0, 32);
const sleep = ms => new Promise(r => { const t = setTimeout(r, ms); t.unref?.(); });

// The document vectors of one layer (texts in the layer's order), in the background: those kept are used, only the texts
// without one are embedded. Returns the entry's promise (tests and the warm-up may wait for it; questions never do).
function prepare(texts, rid = "warmup") {
  if (!Array.isArray(texts) || !texts.length) return Promise.resolve(null);
  const fp = fingerprint(texts);
  const had = LAYERS.get(fp);
  if (had && (had.status !== "failed" || Date.now() < had.retryAt)) { had.usedAt = Date.now(); return had.promise; }
  const e = { status: "pending", at: Date.now(), usedAt: Date.now(), tries: had ? had.tries : 0, retryAt: 0, vectors: null };
  LAYERS.set(fp, e);
  while (LAYERS.size > MAX_LAYERS) LAYERS.delete([...LAYERS.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)[0][0]);
  const failed = reason => {
    const wait = RETRY_MS[Math.min(e.tries++, RETRY_MS.length - 1)];
    e.status = "failed"; e.at = Date.now(); e.retryAt = e.at + wait;
    noteUnavailable(reason, rid);
    // (2.2.54) tried again by itself (it waited for a question that came more than 5 minutes later)
    if (!fake && reason !== "off") { const t = setTimeout(() => { if (LAYERS.get(fp) === e) prepare(texts, rid); }, wait + 50); t.unref?.(); }
    return e;
  };
  e.promise = building = building.then(async () => {
    const t0 = Date.now(), keys = texts.map(textKey);
    try {
      // (a build may wait for a busy Ollama; the version is read now, never the one of 5 minutes ago)
      if (!(await available(rid, { timeoutMs: 10000, now: true }))) return failed(avail.reason);
      await openStore();
      const id = store.id, got = new Map();   // (this report's own vectors: safe from the cap while others are made)
      for (const k of new Set(keys)) if (VECS.has(k)) { got.set(k, VECS.get(k)); keep(k, VECS.get(k)); }
      const missing = [...new Map(keys.map((k, i) => [k, texts[i]]))].filter(([k]) => !got.has(k));
      // (texts of one length together: a batch takes as long as its longest text)
      missing.sort((a, b) => a[1].length - b[1].length);
      for (let i = 0; i < missing.length; i += BATCH) {
        // a viewer's question with the chat AI first, for a short while (2.2.55: it waited up to 2 minutes for each batch, so with
        // people asking all the time a report's search was never finished; a batch takes about a second)
        for (const t = Date.now(); !fake && Date.now() - t < GIVE_WAY_MS && require("./ollama").busy();) await sleep(250);
        const part = missing.slice(i, i + BATCH), v = await embed(part.map(([, t]) => `${prefixes().doc}${t}`), { timeoutMs: DOC_TIMEOUT_MS });
        part.forEach(([k], n) => { got.set(k, v[n]); keep(k, v[n]); });
        store.dirty = true;
        if ((i / BATCH) % 10 === 9) saveStore();   // (a long build cut off by a restart goes on where it was)
      }
      // (review: the model replaced while these were made: some are the old version's; none is kept)
      if (missing.length && !fake) {
        const ok = await available(rid, { timeoutMs: 10000, now: true });
        if (!ok || modelId() !== id) { VECS.clear(); store = { ...NO_STORE(), writing: store.writing }; return failed(ok ? "model_changed" : avail.reason); }
      }
      const out = keys.map(k => got.get(k));
      if (!out.every(v => v && v.length === out[0].length)) return failed("bad_reply");
      e.vectors = out; e.status = "ready"; e.at = Date.now(); e.tries = 0;
      saveStore(); noteWorking();
      log(rid, missing.length ? "embed_layer_ready" : "embed_layer_loaded", { items: texts.length, made: missing.length, seconds: ((Date.now() - t0) / 1000).toFixed(1) });
    } catch (err) { saveStore(); return failed(err.reason || "error"); }
    return e;
  });
  return e.promise;
}
// the ready vectors for these texts' fingerprint, or null
function ready(fp) {
  const e = fp && LAYERS.get(fp);
  if (!e || e.status !== "ready") return null;
  e.usedAt = Date.now();
  return e.vectors;
}
function status(fp) { const e = fp && LAYERS.get(fp); return e ? e.status : "none"; }

// The question's vectors (one per text, "search_query: "), within timeoutMs; never throws.
// -> { vectors } or { vectors: null, reason }
async function embedQuery(texts, { timeoutMs = QUERY_TIMEOUT_MS, rid = "-" } = {}) {
  const t0 = Date.now();
  try {
    if (!(await available(rid))) return { vectors: null, reason: avail.reason };
    const left = timeoutMs - (Date.now() - t0);
    if (left < 100) { noteUnavailable("timeout", rid); return { vectors: null, reason: "timeout" }; }
    const vectors = await embed(texts.map(t => `${prefixes().query}${t}`), { timeoutMs: left });
    noteWorking();
    return { vectors };
  } catch (e) {
    const reason = e.reason || "error";
    noteUnavailable(reason, rid);
    return { vectors: null, reason };
  }
}

function reset() {
  LAYERS.clear(); VECS.clear(); store = NO_STORE(); building = Promise.resolve(); pulledAt = 0; avail = UNCHECKED(); lastReason = null;
}
module.exports = { QUERY_TIMEOUT_MS, available, dot, embedQuery, fingerprint, modelKey: modelName, prepare, ready, status, strongMatch,
  // (tests)
  _store: { open: () => openStore(true), save: () => { store.dirty = true; return saveStore(true); }, put: (t, v) => keep(textKey(t), unit(v)), get: t => VECS.get(textKey(t)) || null, size: () => VECS.size,
    dir: savedDir, file: () => path.join(savedDir(), `${modelId()}.vec`), written: () => store.writing },
  _setEmbedder: (fn, { strong = Infinity } = {}) => { fake = typeof fn === "function" ? fn : null; fakeStrong = strong; reset(); }, _reset: reset, _retryEvery: ms => { RETRY_MS = ms; } };
