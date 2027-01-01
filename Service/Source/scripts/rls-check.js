"use strict";
// Does every person get their OWN numbers? A check with real people, the real server and the real Power BI service (29 Dec 2026).
//   node scripts/rls-check.js --server https://ai.company.com --report "<Report link>" --client <Application (client) ID> --tenant <Directory (tenant) ID> --people 4 --figure "Sales Value"
// Each person signs in twice with a code (once at Ask My Model, once directly at Power BI), as in the report: this program never sees a
// password. Then the same total is asked both ways AS THAT PERSON and compared. Nothing is written to the server or to Power BI, and no
// number is printed or kept: only "same" or "different", and which people have the same total as each other.
// Choose people with different rights: one who sees everything, one with an area, one with a route; and one without access to the report.
const crypto = require("crypto");
const { CONFIG } = require("../src/config/config");   // (Microsoft's addresses only)
const UA = "Ask-My-Model-rls-check/1", LOGIN = CONFIG.authHost, PBI = CONFIG.pbiApiUrl, SCOPE = CONFIG.pbiResource;
const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(0.005, Math.abs(b) * 1e-9);
async function check({ server, report, client, tenant, people = 2, figures = ["Sales Value"], noAccess = 0, fetch: f = global.fetch, say = console.log, show = console.log, before = () => {}, wait = 5000 }) {
  const rows = [], ok = (name, good, note = "") => { rows.push({ name, good, note }); say(`${good ? "ok  " : "FAIL"}  ${name}${note ? `  (${note})` : ""}`); return good; };
  const m = String(report).match(/groups\/([0-9a-f-]{36})\/reports\/([0-9a-f-]{36})/i); if (!m) throw new Error("the Report link must look like https://app.powerbi.com/groups/.../reports/...");
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const call = async (p, { session = "", body, agent = UA } = {}) => { const r = await f(`${server.replace(/\/+$/, "")}${p}`, { method: body === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json", "User-Agent": agent, ...(session ? { "X-AskMyModel-Session": session } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); let j = {}; try { j = await r.json(); } catch { /* not JSON */ } return { status: r.status, j }; };
  const signIn = async who => {
    before(who, "Ask My Model"); const st = (await call("/api/auth/start", { body: {} })).j; if (!st.session) throw new Error(`the sign-in could not start: ${st.answer || "no answer from the server"}`);
    show(`  ${who}: open ${st.url} and enter ${st.code}   (Ask My Model)`);
    for (;;) { const s = (await call("/api/auth/status", { session: st.session })).j; if (s.status === "ok") return st.session; if (s.status !== "pending") throw new Error(`${who}: ${s.reason || "the sign-in ended"}`); await pause(wait); }
  };
  const direct = async who => {
    before(who, "Power BI"); const form = o => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });
    const d = await (await f(`${LOGIN}/${tenant}/oauth2/v2.0/devicecode`, form({ client_id: client, scope: `${SCOPE}/Dataset.Read.All ${SCOPE}/Report.Read.All openid` }))).json(); if (!d.device_code) throw new Error("Power BI's sign-in could not start: check the two IDs");
    show(`  ${who}: open ${d.verification_uri} and enter ${d.user_code}   (Power BI, the same account)`);
    for (;;) { const t = await (await f(`${LOGIN}/${tenant}/oauth2/v2.0/token`, form({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: client, device_code: d.device_code }))).json(); if (t.access_token) return t.access_token; if (!/authorization_pending|slow_down/.test(t.error || "")) throw new Error(`${who}: ${t.error || "the sign-in ended"}`); await pause(t.error === "slow_down" ? wait * 2 : wait); }
  };
  const ask = (session, figure, more = {}) => call("/api/query", { session, body: { question: `total ${figure.toLowerCase()}`, reportLink: report, conversation: crypto.randomBytes(16).toString("hex"), ...more }, agent: more.agent || UA });
  const number = r => { const d = r.j && Array.isArray(r.j.data) && r.j.data.length === 1 ? Object.values(r.j.data[0]) : []; return d.length === 1 ? Number(d[0]) : NaN; };
  let dataset = ""; const truth = async (token, figure) => {
    const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    if (!dataset) { const r = await f(`${PBI}/groups/${m[1]}/reports/${m[2]}`, { headers: h }); dataset = r.ok ? (await r.json()).datasetId : ""; } if (!dataset) return { refused: true };
    const body = JSON.stringify({ queries: [{ query: `EVALUATE ROW("v", [${figure}])` }], serializerSettings: { includeNulls: true } }); let r = await f(`${PBI}/groups/${m[1]}/datasets/${dataset}/executeQueries`, { method: "POST", headers: h, body }); if (r.status === 401) r = await f(`${PBI}/datasets/${dataset}/executeQueries`, { method: "POST", headers: h, body });
    if (!r.ok) return { refused: true }; const j = await r.json(); return { value: Number(Object.values(j.results[0].tables[0].rows[0])[0]) };
  };
  const P = []; for (let i = 1; i <= people; i++) { const who = `Person ${i}`; P.push({ who, session: await signIn(who), token: await direct(who) }); }
  say("");
  for (const p of P) { p.n = {}; for (const g of figures) { const t = await truth(p.token, g), a = await ask(p.session, g); p.n[g] = { t: t.value, a: number(a) }; if (t.refused) ok(`${p.who}, ${g}: Power BI refuses this person, and so does Ask My Model`, !Number.isFinite(number(a))); else ok(`${p.who}, ${g}: Ask My Model and Power BI give this person the same number`, near(number(a), t.value), Number.isFinite(number(a)) ? "" : `no number: ${String(a.j.kind || a.j.mode || a.status).slice(0, 40)}`); } }
  for (const g of figures) { const groups = new Map(); for (const p of P) if (Number.isFinite(p.n[g].t)) { const k = [...groups.keys()].find(x => near(x, p.n[g].t)); groups.set(k === undefined ? p.n[g].t : k, [...(k === undefined ? [] : groups.get(k)), p.who]); }
    ok(`${g}: these people have different rights`, groups.size > 1, `${groups.size} different totals: ${[...groups.values()].map(x => x.join(" = ")).join(", ")}${groups.size > 1 ? "" : ". Choose people with different rights, or this proves nothing"}`); }
  { const g = figures[0], all = await Promise.all([...P, ...P].map(async p => near(number(await ask(p.session, g)), p.n[g].t) || !Number.isFinite(p.n[g].t))); ok("everyone at the same moment, twice: each still gets their own number", all.every(Boolean)); }
  { const g = figures[0], a = P[0], b = P[P.length - 1], r = await ask(b.session, g, { viewer: a.who, user: a.who, upn: "someone.else@company.com" }); ok("a name sent with the question changes nothing", !Number.isFinite(b.n[g].t) || near(number(r), b.n[g].t)); }
  ok("no sign-in: refused", (await ask("", figures[0])).status === 401); ok("an invented sign-in: refused", (await ask(crypto.randomBytes(24).toString("base64url"), figures[0])).status === 401);
  { const r = await ask(P[0].session, figures[0], { agent: "Another-Browser/9" }); ok("a sign-in copied to another browser: refused", r.status === 401 && !Number.isFinite(number(r))); }
  { const again = P[0].session; await call("/api/auth/signout", { session: again, body: {} }); ok("after signing out: refused", (await ask(again, figures[0])).status === 401); } for (const p of P.slice(1)) await call("/api/auth/signout", { session: p.session, body: {} });
  const bad = rows.filter(r => !r.good).length; say(`\nrights check: ${rows.length - bad} passed, ${bad} failed`); return { rows, bad };
}
module.exports = { check };
if (require.main === module) {
  const a = process.argv.slice(2), v = n => { const i = a.indexOf(`--${n}`); return i >= 0 ? a[i + 1] : ""; }, figures = a.flatMap((x, i) => (x === "--figure" ? [a[i + 1]] : []));
  if (!v("server") || !v("report") || !v("client") || !v("tenant")) { console.log('node scripts/rls-check.js --server https://... --report "<Report link>" --client <ID> --tenant <ID> --people 4 --figure "Sales Value"'); process.exit(2); }
  if (!/^https:\/\//.test(v("server")) && !/^http:\/\/127\.0\.0\.1:/.test(v("server"))) { console.log("the server's address must begin with https://"); process.exit(2); }
  console.log("Each person signs in twice with a code. Use a private browser window for each person.\n");
  check({ server: v("server"), report: v("report"), client: v("client"), tenant: v("tenant"), people: Math.min(10, Math.max(2, Number(v("people")) || 2)), figures: figures.length ? figures : ["Sales Value"] }).then(r => process.exit(r.bad ? 1 : 0)).catch(e => { console.log(`stopped: ${e.message}`); process.exit(1); });
}
