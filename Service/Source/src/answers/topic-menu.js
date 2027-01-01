"use strict";
// "What can you show me related to orders?", "what do you have on stock", "what can I ask about collection" (2.2.26,
// the owner's live test of 26 Nov 2026: it was answered with the total number of orders). A question about what the
// report has on a subject: its figures for that business area (from the model's own structure, semantic-index.js),
// the lists that break them down, and ready questions. Said by code, from names only; no query, no AI.
const { language, plannerMeasures, prof } = require("../powerbi/state");
const { plural } = require("./explain");

const ASK = /^\s*(?:(?:please|pls|ok|so|and)[,\s]+)?(?:(?:what|which)\s+(?:(?:all\s+)?(?:can|could)\s+(?:you|u|i|we)|(?:you|u|i|we)\s+(?:can|could)|(?:things|figures|numbers|kpis?|metrics|data|reports?|info(?:rmation)?|questions)\s+(?:can|could)\s+(?:you|u|i|we))\s+(?:show|tell|see|ask|get|find|give|answer|offer|provide|explain|share)(?:\s+(?:me|us))?(?:\s+(?:about|on))?|(?:what|which)\s+(?:do|does)\s+(?:you|u|it|this(?:\s+report)?)\s+(?:have|know|show)|(?:what|which)\s+(?:figures|numbers|kpis?|metrics|data|info(?:rmation)?)\s+(?:are\s+there|do\s+(?:you|we)\s+have|exist|is\s+there)|(?:show|tell|list|give)\s+(?:me\s+)?(?:everything|all|what)(?:\s+(?:you|u)\s+(?:have|know|can\s+show))?)\s+(?:(?:related\s+to|regarding|relating\s+to|about|on|for|in|around|with|of)\s+)(?:the\s+|our\s+|my\s+)?([a-z][a-z &-]{1,40}?)\s*[?.!]*\s*$/i;

// The business area a few words are about, from the model: the area's own name ("orders" -> order), else the area
// of the figures those words name (the short list). null when none, or when they fit several areas about as well.
function areaOf(words, index) {
  const w = String(words || "").toLowerCase().replace(/[^a-z ]+/g, " ").trim();
  if (!w || !index?.info) return null;
  const areas = new Set([...index.info.values()].map(i => i && i.domain).filter(Boolean));
  const one = x => x.replace(/ies$/, "y").replace(/([^s])s$/, "$1");
  for (const a of areas) if (w.split(" ").some(x => one(x) === a || x === a)) return a;
  let sl = null;
  try { sl = require("../planner/semantic-layer").shortlist(w, { index }); } catch { sl = null; }
  if (!sl || !sl.figures.length || sl.confidence === "main" || sl.confidence === "none") return null;
  const votes = new Map();
  for (const f of sl.figures.slice(0, 5)) { const d = index.info.get(f.name)?.domain; if (d) votes.set(d, (votes.get(d) || 0) + (f.score || 1)); }
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || (ranked[1] && ranked[1][1] > ranked[0][1] * 0.8)) return null;
  return ranked[0][0];
}

// question -> null | { answer, suggestions, suggestionsTitle, area }
function topicMenu(question, { pool = [] } = {}) {
  const m = String(question || "").match(ASK);
  if (!m) return null;
  let index = null;
  try { index = require("../planner/planning").semanticIndex(); } catch { index = null; }
  const topic = m[1].trim();
  const area = areaOf(topic, index);
  if (!area) return null;
  const sh = require("../planner/shapes");
  const usable = new Map(plannerMeasures().map(x => [x.name, x]));
  if (sh.hiddenFiguresUsable()) for (const x of sh.hiddenFigures()) if (!usable.has(x.name)) usable.set(x.name, x);
  const text = new Set(prof().textMeasures || []);
  const inArea = n => usable.has(n) && !text.has(n) && index.info.get(n)?.domain === area && !index.info.get(n)?.helper && !index.info.get(n)?.variantOf && !/_prd$|\bprd\b|_svg$|\bcmp\b/i.test(n);
  // the figures the report names for people first (the glossary's, in its order), then the area's others
  const named = language.labelledMeasures().filter(inArea);
  const rest = [...index.info.keys()].filter(n => inArea(n) && !named.includes(n));
  const figures = [...named, ...(named.length >= 4 ? [] : rest)].slice(0, 8);
  if (!figures.length) return null;
  const label = n => String(language.measureLabel(n) || n).replace(/[\s\-–:,.]+$/, "");
  let lists = [];
  try { lists = require("./clarify").listsFor(figures[0], 5); } catch { lists = []; }
  const topicWord = area.charAt(0).toUpperCase() + area.slice(1);
  const answer = `${topicWord} figures in this report: ${figures.map(label).join(", ")}.${lists.length ? ` You can see them by ${lists.map(l => plural(l, 2)).join(", ")}, and by day, week, month or year,` : " You can see them"} for any period you pick. For example:`;
  const fromPool = (Array.isArray(pool) ? pool : []).filter(p => figures.includes(p.figure));
  const seen = new Set();
  const qs = [];
  for (const p of fromPool) if (!seen.has(p.figure) && qs.length < 4) { seen.add(p.figure); qs.push(p.q); }
  for (const n of figures) if (qs.length < 4 && !seen.has(n)) { seen.add(n); qs.push(lists.length ? `${label(n)} by ${lists[qs.length % lists.length]}` : `Monthly ${label(n).toLowerCase()} trend`); }
  return { area, answer, suggestions: qs.map(q => ({ label: q, question: q })), suggestionsTitle: "Try:" };
}

module.exports = { topicMenu, _ASK: ASK };
