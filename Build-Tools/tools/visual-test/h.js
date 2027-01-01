// A made-up Power BI and a made-up server around the REAL visual. Answers: answers.json, written by the real service.
const LINK = "https://app.powerbi.com/groups/11111111-1111-1111-1111-111111111111/reports/22222222-2222-2222-2222-222222222222";
const store = {}, calls = [], launched = [], S = {}, HC = { on: false };
const J = (b, s = 200) => new Response(typeof b === "string" ? b : JSON.stringify(b), { status: s });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const wait = (ms, sig) => new Promise((ok, no) => { const t = setTimeout(ok, ms), stop = () => { clearTimeout(t); no(new DOMException("a", "AbortError")); }; if (sig) { if (sig.aborted) stop(); else sig.addEventListener("abort", stop); } });
const HEALTH = o => ({ ollama: { reachable: true, modelAvailable: true }, powerBi: { reachable: true }, dataRange: { from: "2025-01-01", to: "2026-12-23" },
  periods: { month: { from: "2026-12-01", to: "2026-12-31", label: "Dec 2026" }, quarter: { from: "2026-10-01", to: "2026-12-31", label: "Q4 2026" }, year: { from: "2026-01-01", to: "2026-12-31", label: "2026" } },
  model: { title: "Sales Report", ready: true, familiar: true }, signIn: { required: true, status: S.signed ? "ok" : "none", name: S.name || "Report Viewer", user: S.user || "viewer@company.test" },
  report: { state: S.signed ? "ready" : "sign_in", message: "" }, ...o });
let pins = [], recent = [];
window.fetch = async (u, i = {}) => {
  const p = new URL(u).pathname; calls.push({ p, u, h: i.headers || {}, b: i.body || "" });
  if (S.down) throw new TypeError("network"); if (S.delay?.[p]) await wait(S.delay[p], i.signal);
  if (S[p]) return S[p](i);
  if (p === "/ping") return J({ ok: true, version: "2.2.60-service" });
  if (p === "/health") return J(HEALTH());
  if (p === "/api/query") { const q = JSON.parse(i.body).question, a = ANSWERS[q]; if (!recent.some(r => r.question === q)) recent.unshift({ question: q }); return a ? J(a.body, a.status) : J({ mode: "general", answer: `(no saved answer for: ${q})` }); }
  if (p === "/api/auth/start") return J({ session: "p".repeat(32), code: "H7KD2MXQ4", url: "https://microsoft.com/devicelogin", expiresIn: 900 });
  if (p === "/api/auth/status") return J({ status: "pending" });
  if (p === "/api/saved") { if (i.method === "POST") { const b = JSON.parse(i.body); pins = pins.filter(x => x.question !== b.question); if (b.action === "pin") pins.push({ question: b.question }); } return J({ available: true, pinned: pins, recent }); }
  if (p === "/api/conversation") return J({ available: true, turns: [] });
  if (p === "/api/progress") return J(S.progress || { stage: "unknown" });
  return J({ ok: true });
};
let V, LIB;
function make(o = {}) {
  LIB = window[o.v || "v124"]; document.querySelector("#css").href = `out/${o.v || "v124"}.css`;
  const el = document.getElementById("t"); el.innerHTML = ""; const d = document.createElement("div"); d.style.cssText = "width:100%;height:100%"; el.appendChild(d);
  const pal = { get isHighContrast() { return HC.on; }, foreground: { value: "#ffff00" }, background: { value: "#000000" }, foregroundSelected: { value: "#00ff00" }, n: {}, getColor(k) { this.n[k] ??= Object.keys(this.n).length; return { value: ["#118DFF", "#12239E", "#E66C37", "#6B007B", "#E044A7", "#744EC2", "#D9B300", "#D64550"][this.n[k] % 8] }; } };
  const host = { colorPalette: pal, launchUrl: u => launched.push(u), storageV2Service: { get: async k => { if (!(k in store)) throw 0; return store[k]; }, set: async (k, v) => { store[k] = v; }, remove: k => { delete store[k]; }, status: async () => 0 }, ...(o.host || {}) };
  V = window.V = new LIB.Visual({ element: d, host });
  V.objects = { connection: { reportLink: LINK, serverAddress: "https://ai.example.test", ...o.connection }, ...(o.objects || {}) };
  V.go = () => { const t = document.getElementById("t"); V.update({ viewport: { width: t.clientWidth, height: t.clientHeight }, dataViews: [{ metadata: { columns: [], objects: V.objects }, categorical: { values: o.viewer ? [{ source: { roles: { userName: true } }, values: [o.viewer] }] : [] } }] }); };
  return V;
}
function size(w, h) { const t = document.getElementById("t"); t.style.width = w + "px"; t.style.height = h + "px"; if (V) V.go(); }
async function start(o = {}) { S.signed = o.signed !== false; make(o); const keep = () => V.sessionStore.save(V.sessionConn, "s".repeat(32)); const five = (o.v || window.VER) === "v125"; if (S.signed && !five) keep(); V.go(); if (S.signed && five && V.formatServer) { V.verifiedServer = V.formatServer; keep(); V.verifiedServer = ""; } await sleep(90); if (S.signed && !V.session) { V.session = "s".repeat(32); await V.checkHealth(); } await sleep(60); return V; }
async function ask(q, ms = 90) { V.input.value = q; const r = V.sendQuestion(); if (ms) { await r; await sleep(ms); } }
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const click = async (s, ms = 80) => { const e = typeof s === "string" ? $(s) : s; if (!e) throw new Error("no " + s); e.click(); await sleep(ms); };
const top1 = async () => { $(".am-messages").scrollTop = 0; await sleep(30); };
