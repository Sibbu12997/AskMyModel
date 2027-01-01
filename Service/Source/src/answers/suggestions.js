"use strict";
// Suggested questions that change (2.2.26, the owner's request of 26 Nov 2026): the visual showed the same six
// questions, all about sales, for every viewer and every moment of a chat.
//
//   - the pool: built once per report from its own model, when the report is got ready: its main figures (the main
//     one, then those the glossary names, in its order), each asked the ways code reads for certain (the total, by
//     the lists that really break it down, a top 10, the monthly trend, this month against last month). A question
//     is kept only when the rules read it back as that figure (shapes.simpleRule), so a suggested question is
//     never one that waits for the AI or could be read as something else. Names of figures and lists only: no
//     data, nothing of any viewer.
//   - the pick: six of them for one viewer, different through a chat: after an answer about a figure, three of the
//     six are other ways to look at that figure, the rest are other figures; before any answer, the main figure
//     and a mix of the others. The mix changes with each answer and each day, and stays put in between (the visual
//     asks for it every 30 seconds).
//   - what is remembered: per viewer's sign-in session and report, the figure of their last answer and how many
//     answers they have had. In memory only, never written or logged; gone when idle (as the chat is).
const { cat, language, plannerColumns, plannerMeasures, primaryMeasureName, prof } = require("../powerbi/state");
const { plural } = require("./explain");
const { CONFIG } = require("../config/config");

const SHOWN = 6, FIGURES_MAX = 18, PER_AREA = 3;

// The questions this report can suggest: [{ q, figure, shape }]. base: the report's standing suggestions
// (reports.js suggestQuestions), kept as questions about the main figure.
// candidates(): what could be asked, from names only (quick). A figure's questions are kept when its own label, and
// one whole question with it, are read back by the rules as that figure (shapes.simpleRule): two readings a figure,
// done a figure at a time in the background (startPool), so getting a report ready never waits for them.
function candidates(base = []) {
  const sh = require("../planner/shapes");
  const { listsFor } = require("./clarify");
  const { isPercentMeasure } = require("./formatting");
  const dt = cat().dateTable;
  const hasMonth = Boolean(dt && plannerColumns().some(c => c.table === dt.table && /month/i.test(c.name)));
  const main = primaryMeasureName();
  const usable = new Map(plannerMeasures().map(m => [m.name, m]));
  if (sh.hiddenFiguresUsable()) for (const m of sh.hiddenFigures()) if (!usable.has(m.name)) usable.set(m.name, m);
  const text = new Set(prof().textMeasures || []);
  // (figures of every business area the report has, sales, orders, deliveries, stock, collection ...: up to three of
  // each, in the glossary's order, so the suggestions are not all about the first area it names)
  let index = null;
  try { index = require("../planner/planning").semanticIndex(); } catch { index = null; }
  const all = [...new Set([main, ...language.labelledMeasures()])].filter(n => n && usable.has(n) && !text.has(n));
  const perArea = new Map();
  const names = [];
  for (const n of all) {
    const area = index?.info?.get(n)?.domain || "-";
    const k = perArea.get(area) || 0;
    if (k >= PER_AREA && n !== main) continue;
    perArea.set(area, k + 1);
    names.push(n);
    if (names.length >= FIGURES_MAX) break;
  }
  let balances = new Map();
  try { balances = language.balances() || new Map(); } catch { balances = new Map(); }
  const figures = [];
  for (const name of names) {
    const L = String(language.measureLabel(name) || "").trim();
    if (!L) continue;
    const l = L.toLowerCase();
    const pct = isPercentMeasure(usable.get(name));
    let nouns = [];
    try { nouns = listsFor(name, 5); } catch { nouns = []; }
    const items = [];
    // (a balance, closing or opening stock, is as on a day: never called a "total")
    items.push({ q: pct || balances.has(name.toLowerCase()) || l.startsWith("total ") ? L : `Total ${l}`, shape: "total" });
    for (const n of nouns) items.push({ q: `${L} by ${n}`, shape: "by" });
    if (nouns.length && !pct) items.push({ q: `Top 10 ${plural(nouns[names.indexOf(name) % nouns.length], 2)} by ${l}`, shape: "top" });
    if (hasMonth) items.push({ q: `Monthly ${l} trend`, shape: "trend" });
    if (dt) items.push({ q: `${L} this month vs last month`, shape: "vs" });
    figures.push({ name, label: L, probe: nouns.length ? `${L} by ${nouns[0]}` : null, items });
  }
  // the report's standing questions about its main figure ("Which items have no sales?", "Which routes declined ...")
  const more = main ? (Array.isArray(base) ? base : []).filter(q => typeof q === "string" && q.trim()).map(q => ({ q: q.trim(), figure: main, shape: "more" })) : [];
  return { figures, more };
}
function readsAs(q, name) {
  try { const r = require("../planner/shapes").simpleRule(q); return Boolean(r && r.plan && Array.isArray(r.plan.measures) && r.plan.measures.length === 1 && r.plan.measures[0] === name); } catch { return false; }
}
function keep(pool, seen, f) {
  if (!readsAs(f.label, f.name) || (f.probe && !readsAs(f.probe, f.name))) return;
  for (const it of f.items) { const k = it.q.toLowerCase(); if (!seen.has(k)) { seen.add(k); pool.push({ q: it.q, figure: f.name, shape: it.shape }); } }
}
function finish(pool, seen, more) {
  for (const it of more) { const k = it.q.toLowerCase(); if (!seen.has(k)) { seen.add(k); pool.push(it); } }
  return pool;
}
// in the background, a figure at a time: state.suggestionPool is set when every figure is checked; until then the
// report's standing questions are shown (forViewer). Stops when another report has become the active one here.
function startPool(state, base = []) {
  if (!state) return Promise.resolve([]);
  state.suggestionPool = [];
  let c;
  try { c = candidates(base); } catch { return Promise.resolve([]); }
  const catalog = cat();
  const pool = [], seen = new Set();
  let i = 0;
  return new Promise(resolve => {
    const step = () => {
      try {
        if (cat() !== catalog) return resolve([]);
        const f = c.figures[i++];
        if (!f) { state.suggestionPool = finish(pool, seen, c.more); return resolve(state.suggestionPool); }
        keep(pool, seen, f);
      } catch { /* this figure is left out */ }
      const timer = setTimeout(step, 15);
      if (timer.unref) timer.unref();
    };
    const first = setTimeout(step, 50);
    if (first.unref) first.unref();
  });
}

// A small repeatable random source from a text seed (the same seed gives the same pick).
function prng(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// n questions from the pool: last = the figure of the viewer's last answer (three ways to look at it come first).
function pick(pool, { seed = "", last = null, n = SHOWN } = {}) {
  if (!Array.isArray(pool) || !pool.length) return [];
  const rnd = prng(seed);
  const shuffle = list => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const byFigure = new Map();
  for (const p of pool) byFigure.set(p.figure, [...(byFigure.get(p.figure) || []), p]);
  const out = [];
  const shapeCount = s => out.filter(p => p.shape === s).length;
  // (from one figure, the kinds of question shown least so far: not six "by ..." in a row)
  const take = (figure, k) => {
    for (const p of shuffle(byFigure.get(figure) || []).sort((a, b) => shapeCount(a.shape) - shapeCount(b.shape))) {
      if (k <= 0 || out.length >= n) break;
      if (!out.includes(p)) { out.push(p); k--; }
    }
  };
  const first = last && byFigure.has(last) ? last : pool[0].figure;
  // (17 Dec 2026: the daily shuffle could leave out "Total <main figure>") the figure's total is always shown first;
  // the rest still changes by day
  { const tot = (byFigure.get(first) || []).find(p => p.shape === "total"); if (tot) out.push(tot); }
  take(first, (last && byFigure.has(last) ? 3 : 2) - out.length);
  const others = shuffle([...byFigure.keys()].filter(f => f !== first));
  for (let round = 0; round < 4 && out.length < n; round++) for (const f of others) { if (out.length >= n) break; take(f, 1); }
  if (out.length < n) take(first, n - out.length);
  return out.map(p => p.q);
}

// ---------------------------------------------------------------- one viewer's last answer (memory only)
const LAST = new Map();   // key -> { figure, answers, at }
const MAX = 2000;
const idleMs = () => (CONFIG.chatIdleMinutes || 240) * 60 * 1000;
function noteAnswer(key, plan) {
  if (!key || !plan || typeof plan !== "object" || !Array.isArray(plan.measures) || typeof plan.measures[0] !== "string") return;
  const had = LAST.get(key);
  LAST.delete(key);
  LAST.set(key, { figure: plan.measures[0], answers: (had && Date.now() - had.at <= idleMs() ? had.answers : 0) + 1, at: Date.now() });
  while (LAST.size > MAX) LAST.delete(LAST.keys().next().value);
}
function forget(prefix = "") { for (const k of [...LAST.keys()]) if (!prefix || k.startsWith(prefix)) LAST.delete(k); }

// The questions to show one viewer now. state: the report's state (suggestionPool, suggestions, key).
function forViewer(state, session = "", { today = new Date() } = {}) {
  if (!state) return [];
  const pool = Array.isArray(state.suggestionPool) ? state.suggestionPool : [];
  if (!pool.length) return Array.isArray(state.suggestions) ? state.suggestions : [];
  const key = `${session}|${state.key || ""}`;
  let had = LAST.get(key) || null;
  if (had && Date.now() - had.at > idleMs()) { LAST.delete(key); had = null; }
  const day = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;
  return pick(pool, { seed: `${key}|${day}|${had ? had.answers : 0}`, last: had ? had.figure : null });
}

module.exports = { startPool, pick, noteAnswer, forViewer, forget, _size: () => LAST.size };
