"use strict";
// The questions Ask My Model did not answer well, for the report's owner: reads logs/feedback.jsonl of this
// bridge (and of another bridge folder only when ASKMYMODEL_PEER_BRIDGE_DIR names one; none by default) and writes feedback-report.html in this bridge's log folder (ASKMYMODEL_LOG_DIR). Run with feedback-report.cmd (it opens the page). Reads only; changes nothing.
//   - Thumbs down: each answer someone said was wrong, with why (when they said).
//   - Not answered: questions that ended in an error or "I can't answer that", most frequent first.
//   - Thumbs up: answers people confirmed.
// Questions appear only as their length and fingerprint (the same question shows the same fingerprint): the
// file keeps no words (feedback.js), and lines written by older versions that still hold words are shown the
// same way, never as text. No answer, figure, field name or reading of the question is shown.
const fs = require("fs");
const path = require("path");
const { CONFIG, LOG_DIR } = require("../src/config/config");

// (the other bridge's own log folder is its logs\ folder; its .env is never read from here)
const sources = [
  { name: CONFIG.service ? "Service test" : "Desktop", file: path.join(LOG_DIR, "feedback.jsonl") },
  ...(CONFIG.peerBridgeDir ? [{ name: CONFIG.service ? "Desktop" : "Service test", file: path.join(CONFIG.peerBridgeDir, "logs", "feedback.jsonl") }] : [])
];
const OUT = path.join(LOG_DIR, "feedback-report.html");
const DAYS = Number(process.argv[2]) > 0 ? Number(process.argv[2]) : 90;
const since = Date.now() - DAYS * 86400000;

function readLines(file) {
  const out = [];
  for (const f of [5, 4, 3, 2, 1].map(n => `${file}.${n}`).concat(file)) {
    let text = "";
    try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
    for (const line of text.split("\n")) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch { /* a cut line */ } }
  }
  return out;
}
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 16).replace("T", " "); };
const crypto = require("crypto");
const fingerprint = q => (/^<\d+ chars #[0-9a-f]{8}>$/.test(String(q)) ? String(q) : `<${String(q ?? "").length} chars #${crypto.createHash("sha256").update(String(q ?? "").toLowerCase().trim()).digest("hex").slice(0, 8)}>`);
const outcome = e => [e.mode, e.kind, e.empty === true || e.rows === 0 ? "empty" : "", Number.isFinite(e.ms) ? `${Math.round(e.ms / 1000)} s` : ""].filter(Boolean).join(" · ");

const all = [];
for (const s of sources) for (const e of readLines(s.file)) if (e && typeof e === "object" && Date.parse(e.at) >= since) all.push({ at: e.at, type: e.type, id: e.id, rating: e.rating, reason: e.reason, mode: e.mode, kind: e.kind, empty: e.empty, rows: e.rows, ms: e.ms, report: e.report, question: fingerprint(e.question), source: s.name });
// one rating per answer: the latest
const ratings = new Map();
for (const e of all.filter(x => x.type === "rating")) ratings.set(`${e.source}|${e.id}`, e);
const down = [...ratings.values()].filter(e => e.rating === "down").sort((a, b) => String(b.at).localeCompare(String(a.at)));
const up = [...ratings.values()].filter(e => e.rating === "up").sort((a, b) => String(b.at).localeCompare(String(a.at)));
const unanswered = new Map();
for (const e of all.filter(x => x.type === "unanswered")) {
  const k = `${String(e.question).toLowerCase().trim()}|${e.kind || e.mode}`;
  const g = unanswered.get(k) || { question: e.question, kind: e.kind || e.mode, count: 0, last: e.at, sources: new Set() };
  g.count++; if (String(e.at) > String(g.last)) g.last = e.at; g.sources.add(e.source);
  unanswered.set(k, g);
}
const groups = [...unanswered.values()].sort((a, b) => b.count - a.count || String(b.last).localeCompare(String(a.last)));
const reasons = {};
for (const e of down) reasons[e.reason || "no reason given"] = (reasons[e.reason || "no reason given"] || 0) + 1;

const table = (head, rows) => rows.length ? `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>` : `<p class="none">Nothing yet.</p>`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ask My Model feedback</title><style>
:root{--bg:#f7f8fa;--card:#fff;--ink:#1d2433;--muted:#5d6678;--line:#e3e6ec;--down:#b42318;--up:#067647;--accent:#4c3fd6}
@media (prefers-color-scheme:dark){:root{--bg:#14171c;--card:#1d2128;--ink:#e8eaee;--muted:#9aa3b2;--line:#2d333d;--down:#f97066;--up:#47cd89;--accent:#6aa7f0}}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 "Segoe UI",system-ui,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px 48px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 10px}
.sub{color:var(--muted);margin:0 0 18px}.tiles{display:flex;gap:12px;flex-wrap:wrap}.tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 16px;min-width:150px}
.tile b{display:block;font-size:24px}.tile span{color:var(--muted)}.down b{color:var(--down)}.up b{color:var(--up)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{font-weight:600;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.03em}
td.q{font-weight:600;max-width:360px}.muted{color:var(--muted)}.none{color:var(--muted)}.pill{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:1px 8px;font-size:12px;margin:2px 4px 2px 0}
</style></head><body><main>
<h1>Ask My Model: questions to improve</h1>
<p class="sub">Last ${DAYS} days · made ${esc(when(new Date().toISOString()))} UTC · from ${sources.filter(s => fs.existsSync(s.file)).map(s => s.name).join(" and ") || "no feedback files yet"}.
Questions show only as a length and fingerprint: no question's words, answers or report data are kept in feedback.</p>
<div class="tiles"><div class="tile down"><b>${down.length}</b><span>thumbs down</span></div><div class="tile up"><b>${up.length}</b><span>thumbs up</span></div>
<div class="tile"><b>${groups.reduce((n, g) => n + g.count, 0)}</b><span>not answered</span></div></div>
${Object.keys(reasons).length ? `<p>${Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => `<span class="pill">${esc(r)}: ${n}</span>`).join("")}</p>` : ""}
<h2>Thumbs down</h2>
${table(["When", "Question", "Why", "Answer", "Where"], down.map(e => `<tr><td class="muted">${esc(when(e.at))}</td><td class="q">${esc(e.question)}</td><td>${esc(e.reason || "")}</td><td class="muted">${esc(outcome(e))}</td><td class="muted">${esc([e.source, e.report].filter(Boolean).join(" · "))}</td></tr>`))}
<h2>Not answered</h2>
${table(["Times", "Question", "What happened", "Last", "Where"], groups.map(g => `<tr><td>${g.count}</td><td class="q">${esc(g.question)}</td><td>${esc(g.kind)}</td><td class="muted">${esc(when(g.last))}</td><td class="muted">${esc([...g.sources].join(", "))}</td></tr>`))}
<h2>Thumbs up</h2>
${table(["When", "Question", "Answer", "Where"], up.slice(0, 100).map(e => `<tr><td class="muted">${esc(when(e.at))}</td><td class="q">${esc(e.question)}</td><td class="muted">${esc(outcome(e))}</td><td class="muted">${esc([e.source, e.report].filter(Boolean).join(" · "))}</td></tr>`))}
</main></body></html>`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html);
console.log(`Wrote ${OUT}: ${down.length} thumbs down, ${up.length} thumbs up, ${groups.length} unanswered question(s).`);
