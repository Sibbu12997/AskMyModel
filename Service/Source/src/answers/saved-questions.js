"use strict";
// Each viewer's pinned and recent questions, per report, for the visual's "Saved" menu.
//   - Desktop bridge: one person (this PC): both are kept in data\saved-questions.json in the bridge folder.
//   - Service bridge with per-user sign-in: per signed-in viewer (their account, never mixed). Pinned
//     questions are kept in the file (the viewer chose to keep them); recent ones only in memory until the
//     server restarts, like the log's privacy setting for questions the viewer did not choose to keep.
//   - Service bridge without per-user sign-in (one shared key): nobody is known apart, so nothing is kept.
// A saved question may carry the plan it was answered with (a follow-up such as "Sales by route, top 5");
// it is checked again like any follow-up plan when it is asked (server.js), and runs as the viewer.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { BRIDGE_DIR, DATA_DIR } = require("../config/config");

const PINNED_MAX = 12, RECENT_MAX = 5, QUESTION_MAX = 300, PLAN_MAX = 4000, OWNERS_MAX = 2000, REPORTS_PER_OWNER = 20;
let store = null;           // { "<owner>|<report>": { pinned: [...], recent: [...] } } (persisted part: pinned, and recent on Desktop)
const memoryRecent = new Map();   // Service: "<owner>|<report>" -> recent list

function file() {
  if (process.env.ASKMYMODEL_STORE_DIR) return path.join(process.env.ASKMYMODEL_STORE_DIR, "saved-questions.json");
  if (require.main && require.main.filename === path.join(BRIDGE_DIR, "server.js")) return path.join(DATA_DIR, "saved-questions.json");
  return null;
}
function load() {
  if (store) return store;
  store = {};
  const f = file();
  try { if (f && fs.existsSync(f)) { const j = JSON.parse(fs.readFileSync(f, "utf8")); if (j && typeof j === "object" && !Array.isArray(j)) store = j.owners && typeof j.owners === "object" ? j.owners : {}; } }
  catch {
    // (2.2.52) a file that can't be read is put aside, never written over: everyone's pins were lost at the next pin
    store = {};
    try { fs.renameSync(f, `${f}.unreadable-${Date.now()}`); } catch { /* gone, or held: the next save says */ }
    require("../logging/logger").log("-", "saved_questions_unreadable", { kept: "beside it, .unreadable" });
  }
  return store;
}
function save() {
  const f = file();
  if (!f) return;
  try {
    const tmp = `${f}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, owners: store }, null, 1));
    fs.renameSync(tmp, f);
  } catch { /* best effort: the menu still works for this run */ }
}

// The owner key: "pc" on Desktop; a hash of the signed-in account on Service (the file holds no names).
function ownerOf({ service, user }) {
  if (!service) return "pc";
  if (!user || !user.key) return null;
  return crypto.createHash("sha256").update(`askmymodel-saved|${user.key}`).digest("hex").slice(0, 24);
}
const keyOf = (owner, report) => `${owner}|${String(report || "report").slice(0, 120)}`;
const cleanQuestion = q => (typeof q === "string" ? q : "").replace(/\s+/g, " ").trim().slice(0, QUESTION_MAX);
const cleanPlan = p => { if (!p || typeof p !== "object" || Array.isArray(p)) return undefined; const s = JSON.stringify(p); return s.length <= PLAN_MAX ? JSON.parse(s) : undefined; };
const same = (a, b) => a.question.toLowerCase() === b.question.toLowerCase() && JSON.stringify(a.plan || null) === JSON.stringify(b.plan || null);

// The lists for owner + report, made only when something is kept (create). Never makes room by removing
// someone else's: a full store, or an owner with lists for too many reports, gets null (refused).
function entry(key, create = false) {
  const s = load();
  if (!s[key]) {
    if (!create) return null;
    const owner = key.split("|")[0];
    const keys = Object.keys(s);
    if (keys.length >= OWNERS_MAX * 2 || keys.filter(k => k.startsWith(`${owner}|`)).length >= REPORTS_PER_OWNER) return null;
    s[key] = { pinned: [], recent: [] };
  }
  s[key].pinned = Array.isArray(s[key].pinned) ? s[key].pinned : [];
  s[key].recent = Array.isArray(s[key].recent) ? s[key].recent : [];
  return s[key];
}

function list({ owner, report, service }) {
  if (!owner) return { available: false, pinned: [], recent: [] };
  const key = keyOf(owner, report);
  const e = load()[key] || { pinned: [], recent: [] };
  const recent = service ? memoryRecent.get(key) || [] : e.recent || [];
  const pinned = e.pinned || [];
  return { available: true, pinned, recent: recent.filter(r => !pinned.some(p => same(p, r))).slice(0, RECENT_MAX) };
}

// An answered question (server.js, after a data answer).
function noteAsked({ owner, report, service, question, plan }) {
  const q = cleanQuestion(question);
  if (!owner || !q) return;
  const item = { question: q, ...(cleanPlan(plan) ? { plan: cleanPlan(plan) } : {}), at: new Date().toISOString() };
  const key = keyOf(owner, report);
  if (service) {
    const next = [item, ...(memoryRecent.get(key) || []).filter(r => !same(r, item))].slice(0, RECENT_MAX);
    memoryRecent.delete(key); memoryRecent.set(key, next);
    if (memoryRecent.size > OWNERS_MAX) memoryRecent.delete(memoryRecent.keys().next().value);
    return;
  }
  const e = entry(key, true);
  if (!e) return;
  e.recent = [item, ...e.recent.filter(r => !same(r, item))].slice(0, RECENT_MAX);
  save();
}

// pin / unpin / forget (a recent one). Returns the new lists, or { error }.
function change({ owner, report, service, action, question, plan }) {
  if (!owner) return { error: "Saved questions need you to be signed in.", status: 403 };
  const q = cleanQuestion(question);
  if (!q) return { error: "Which question?", status: 400 };
  if (!["pin", "unpin", "forget"].includes(action)) return { error: "Unknown action.", status: 400 };
  const item = { question: q, ...(cleanPlan(plan) ? { plan: cleanPlan(plan) } : {}) };
  const key = keyOf(owner, report);
  const e = entry(key, action === "pin");
  if (action === "pin" && !e) return { error: "Saved questions are full here. Unpin some first.", status: 400 };
  if (!e && !(action === "forget" && service)) return list({ owner, report, service });
  if (action === "pin") {
    if (!e.pinned.some(p => same(p, item))) {
      if (e.pinned.length >= PINNED_MAX) return { error: `You can pin up to ${PINNED_MAX} questions. Unpin one first.`, status: 400 };
      e.pinned.push({ ...item, at: new Date().toISOString() });
    }
  } else if (action === "unpin") {
    e.pinned = e.pinned.filter(p => !same(p, item));
  } else {
    if (service) { if (memoryRecent.has(key)) memoryRecent.set(key, memoryRecent.get(key).filter(r => !same(r, item))); }
    else e.recent = e.recent.filter(r => !same(r, item));
  }
  if (e && !e.pinned.length && !e.recent.length) delete load()[key];   // (nothing kept: no empty lists left behind)
  save();
  return list({ owner, report, service });
}

// Signing out on Service forgets the viewer's recent questions held in memory (pinned ones stay theirs).
function forgetRecent(owner) { for (const k of [...memoryRecent.keys()]) if (k.startsWith(`${owner}|`)) memoryRecent.delete(k); }

// (the administrator ended every sign-in: the recent questions kept in memory go too; pinned ones stay)
const forgetAllRecent = () => memoryRecent.clear();

module.exports = { list, noteAsked, change, ownerOf, forgetRecent, forgetAllRecent, _reset: () => { store = null; memoryRecent.clear(); } };
