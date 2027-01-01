"use strict";
/* global Response */
// Shared fakes for the Service-mode tests (Ask My Model 1.24): Microsoft sign-in, the Power BI REST API with
// several workspaces, reports, semantic models and viewers, and the local AI. Nothing leaves this machine.
//
// What the fake Power BI does, like the real one (learn.microsoft.com/rest/api/power-bi):
//   - GET /groups/{ws}/reports/{id}: the report and its datasetId, only for a viewer with a role in that
//     workspace (others: 401 PowerBINotAuthorizedException); the server's account (az login) may read all;
//   - POST .../executeQueries: runs as the token's owner. Each viewer gets their OWN numbers from each model
//     (VALUES below): this stands in for row-level security, so a test can tell whose identity and which model
//     produced an answer. A viewer without Build permission gets 403. INFO.VIEW queries are refused (as Power BI
//     documents), so the structure comes from the saved copies (models folder, by dataset id).
// This proves what the BRIDGE sends (which model, whose token); it can't prove Power BI's own RLS engine.
const fs = require("fs");
const os = require("os");
const path = require("path");

const TENANT = "7e7e7e7e-0000-4000-8000-000000000001", CLIENT = "c1c1c1c1-0000-4000-8000-000000000002";
const W1 = "11111111-1111-4111-8111-111111111111", W2 = "22222222-2222-4222-8222-222222222222";
// reports and the semantic model each uses (RA2 is a copy of RA in another workspace, on its own model "Sales")
const RA = "a0a0a0a0-0000-4000-8000-0000000000a1", RB = "b0b0b0b0-0000-4000-8000-0000000000b1", RA2 = "a2a2a2a2-0000-4000-8000-0000000000a2";
// RX: a report someone made on their own model DX, named like a confidential model whose structure the desktop
// bridge saved by NAME ("HR Salaries"); DX itself has none of those names
const RX = "e0e0e0e0-0000-4000-8000-0000000000e1", DX = "dd000000-0000-4000-8000-0000000000dd";
const DA = "da000000-0000-4000-8000-0000000000da", DB = "db000000-0000-4000-8000-0000000000db", DA2 = "da200000-0000-4000-8000-0000000000d2";
const REPORTS = { [RA]: { ws: W1, ds: DA, name: "Sales report" }, [RB]: { ws: W1, ds: DB, name: "Finance report" }, [RA2]: { ws: W2, ds: DA2, name: "Sales report (copy)" }, [RX]: { ws: W1, ds: DX, name: "My report" } };
const DATASETS = { [DA]: { ws: W1, name: "Sales" }, [DB]: { ws: W1, name: "Finance" }, [DA2]: { ws: W2, name: "Sales" }, [DX]: { ws: W1, name: "HR Salaries", foreign: true } };
const link = (report, ws = REPORTS[report].ws) => `https://app.powerbi.com/groups/${ws}/reports/${report}/ReportSection`;
// The viewers. roles: workspaces they have a role in. build: models they may query. VALUES: what each sees.
const USERS = {
  A: { claims: { name: "Alice", preferred_username: "alice@company.example", oid: "oid-a", tid: TENANT }, roles: [W1, W2], build: [DA, DB, DA2, DX] },
  B: { claims: { name: "Bob", preferred_username: "bob@company.example", oid: "oid-b", tid: TENANT }, roles: [W1], build: [DA, DB] },
  C: { claims: { name: "Carol", preferred_username: "carol@company.example", oid: "oid-c", tid: TENANT }, roles: [W1], build: [] },          // opens reports, no Build
  D: { claims: { name: "Dan", preferred_username: "dan@company.example", oid: "oid-d", tid: TENANT }, roles: [], build: [DA] },              // app audience: no workspace role
  E: { claims: { name: "Eve", preferred_username: "eve@other.example", oid: "oid-e", tid: "99999999-0000-4000-8000-000000000009" }, roles: [W1], build: [DA] },   // another organisation
  N: { claims: { name: "No Id", preferred_username: "noid@company.example", tid: TENANT }, roles: [W1], build: [DA] }                          // no account id
};
// "[__m1]" (the total asked for) per model and viewer: under RLS every viewer sees their own figure
const VALUES = { [DA]: { A: 111, B: 222, D: 444 }, [DB]: { A: 555, B: 666 }, [DA2]: { A: 999 } };
const tokenOf = u => `tok-${u}-${"t".repeat(40)}`;
const SERVER_TOKEN = "s".repeat(120);
const ADMIN_KEY = "admin-key-0123456789abcdefghijklmn";
const VIEW_KEY = "view-key-0123456789abcdefghijklmno";   // (2.2.31) a viewer's look-only key
const jwt = claims => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const rowsOut = rows => json({ results: [{ tables: [{ rows }] }] });

// Sets the environment (before the bridge is loaded) and installs the fake fetch. Returns the shared record.
function install({ fixture, allowedReports = "", extraEnv = {} } = {}) {
  const STORE = fs.mkdtempSync(path.join(os.tmpdir(), "askmymodel-store-"));
  const MODELS = fs.mkdtempSync(path.join(os.tmpdir(), "askmymodel-models-"));
  process.on("exit", () => { fs.rmSync(STORE, { recursive: true, force: true }); fs.rmSync(MODELS, { recursive: true, force: true }); });
  // the saved structures, by dataset id (two models share the name "Sales": the id folder is the exact one)
  for (const ds of [DA, DB, DA2]) { fs.mkdirSync(path.join(MODELS, ds)); fs.writeFileSync(path.join(MODELS, ds, "metadata.json"), JSON.stringify(fixture)); }
  // the confidential model's structure, saved by the desktop bridge under its NAME (not DX's: DX has none of it)
  fs.mkdirSync(path.join(MODELS, "HR Salaries")); fs.writeFileSync(path.join(MODELS, "HR Salaries", "metadata.json"), JSON.stringify(fixture));
  fs.writeFileSync(path.join(STORE, "pbi-token.txt"), SERVER_TOKEN);   // the server's own account (az login stand-in)
  // (25 Nov 2026) the real Azure CLI is never used by the tests: on a PC signed in to it, `az` gave the test a
  // real token instead of the stand-in above (the allowlisted lookup then failed). Removed from this test's PATH.
  for (const k of Object.keys(process.env).filter(x => /^path$/i.test(x))) {
    process.env[k] = process.env[k].split(path.delimiter).filter(d => !["az", "az.cmd", "az.exe"].some(f => fs.existsSync(path.join(d, f)))).join(path.delimiter);
  }
  Object.assign(process.env, {
    ASKMYMODEL_ENV_FILE: "off", ASKMYMODEL_STORE_DIR: STORE, ASKMYMODEL_MODE: "service", ASKMYMODEL_SERVICE_CLIENT_ID: CLIENT, ASKMYMODEL_SERVICE_TENANT_ID: TENANT,
    ASKMYMODEL_SERVICE_ACCESS_KEY: ADMIN_KEY, ASKMYMODEL_SERVICE_VIEW_KEY: VIEW_KEY, ASKMYMODEL_SERVICE_MODELS_DIR: MODELS, ASKMYMODEL_SERVICE_REQUESTS_PER_MINUTE: "200", ASKMYMODEL_AUTH_MIN_POLL_S: "0",
    ASKMYMODEL_OLLAMA_URL: "http://127.0.0.1:11434", ASKMYMODEL_PRIMARY_MEASURE: "Sales Value", ASKMYMODEL_SERVICE_ALLOWED_REPORTS: allowedReports, ...extraEnv
  });
  const rec = { STORE, MODELS, fetched: [], api: [], queries: [], devices: new Map(), nextUser: "A", deviceN: 0, refuseRefresh: false, failDeviceCode: false };
  const realFetch = global.fetch;
  rec.realFetch = realFetch;
  const who = auth => (auth === `Bearer ${SERVER_TOKEN}` ? "SERVER" : Object.keys(USERS).find(u => auth === `Bearer ${tokenOf(u)}`) || null);
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.startsWith("http://127.0.0.1:") || /11434/.test(u)) rec.fetched.push(u);
    if (u === `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/devicecode`) {
      if (rec.failDeviceCode) throw new TypeError("fetch failed (secret-internal-detail C:\\AskMyModel\\bridge)");
      const code = `dev-${++rec.deviceN}-${"d".repeat(20)}`;
      rec.devices.set(code, rec.nextUser);
      rec.lastScope = new URLSearchParams(String(opts.body)).get("scope");
      return json({ device_code: code, user_code: `UC${rec.deviceN}`, verification_uri: "https://microsoft.com/devicelogin", expires_in: 900, interval: 0 });
    }
    if (u === `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`) {
      const body = new URLSearchParams(String(opts.body));
      if (body.get("grant_type") === "refresh_token") return rec.refuseRefresh ? json({ error: "invalid_grant" }, 400) : json({ access_token: tokenOf(body.get("refresh_token").match(/^rt-(\w+)-/)[1]), expires_in: 3600 });
      const w = rec.devices.get(body.get("device_code"));
      if (!USERS[w]) return json({ error: "authorization_pending" }, 400);
      return json({ access_token: tokenOf(w), refresh_token: `rt-${w}-${"r".repeat(30)}`, expires_in: 3600, id_token: jwt(USERS[w].claims) });
    }
    if (u.startsWith("https://api.powerbi.com/v1.0/myorg/")) {
      const rest = u.slice("https://api.powerbi.com/v1.0/myorg".length);
      const caller = who(opts.headers?.Authorization);
      rec.api.push({ caller, rest, method: opts.method || "GET" });
      const q = rest.match(/^(?:\/groups\/([0-9a-f-]{36}))?\/datasets\/([0-9a-f-]{36})\/executeQueries$/);
      if (q) {
        const [, ws, ds] = q;
        const dax = JSON.parse(opts.body).queries[0].query;
        rec.queries.push({ caller, ws: ws || null, ds, dax });
        if (!caller) return new Response("", { status: 401 });
        if (caller === "SERVER") return json({ error: { code: "ServerAccountMustNotQuery" } }, 403);   // (asserted never to happen)
        const d = DATASETS[ds], user = USERS[caller];
        if (!d || (ws && ws !== d.ws)) return json({ error: { code: "ItemNotFound" } }, 404);
        if (ws && !user.roles.includes(ws)) return json({ error: { code: "PowerBINotAuthorizedException" } }, 401);   // no workspace role: the model's own address works
        if (!user.build.includes(ds)) return new Response("", { status: 403 });
        if (/INFO\.VIEW/.test(dax)) return json({ error: { code: "DatasetExecuteQueriesError", message: "INFO functions are not supported" } }, 400);
        // DX has none of the saved structure's names: any query naming them fails to compile
        if (d.foreign && /IF\(FALSE\(\)/.test(dax)) return json({ error: { code: "DatasetExecuteQueriesError", message: "Column not found" } }, 400);
        if (/^EVALUATE ROW\("__m1"/.test(dax)) return rowsOut([{ "[__m1]": VALUES[ds][caller] }]);
        if (/"__from"/.test(dax)) return rowsOut([{ "[__from]": "2024-01-01", "[__to]": "2024-03-31" }]);
        if (/^EVALUATE ROW\("AskMyModelAccess", 1\)$/.test(dax)) return rowsOut([{ "[AskMyModelAccess]": 1 }]);
        if (dax === "EVALUATE ROW(\"v\", [Sales Value])") return rowsOut([{ "[v]": VALUES[ds][caller] }]);
        return rowsOut([]);
      }
      const r = rest.match(/^\/groups\/([0-9a-f-]{36})\/reports\/([0-9a-f-]{36})$/);
      if (r) {
        const rep = REPORTS[r[2]];
        if (!rep || rep.ws !== r[1]) return json({ error: { code: "ItemNotFound" } }, 404);
        if (caller !== "SERVER" && !(caller && USERS[caller].roles.includes(r[1]))) return json({ error: { code: "PowerBINotAuthorizedException" } }, 401);
        return json({ id: r[2], name: rep.name, datasetId: rep.ds, datasetWorkspaceId: DATASETS[rep.ds].ws });
      }
      const ds = rest.match(/^\/groups\/([0-9a-f-]{36})\/datasets\/([0-9a-f-]{36})$/);
      if (ds && DATASETS[ds[2]] && caller && caller !== "SERVER" && USERS[caller].roles.includes(ds[1])) return json({ id: ds[2], name: DATASETS[ds[2]].name });
      return json({ error: { code: "ItemNotFound" } }, 404);
    }
    if (/11434/.test(u)) return u.endsWith("/api/tags") ? json({ models: [{ name: "qwen2.5:3b-instruct" }] }) : json({ message: { content: "{}" }, prompt_eval_count: 1, eval_count: 1 });
    return realFetch(url, opts);
  };
  return rec;
}

// Starts the real bridge app on a free port and returns helpers to call it like the visual does.
async function start(rec) {
  const { app } = require("../server");
  const server = await new Promise(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const { _caches } = require("../src/powerbi/service-models");
  const idle = async () => { while ([..._caches.PREPARING.values()].some(x => x.running)) await new Promise(x => setTimeout(x, 10)); };
  const UA = "Mozilla/5.0 test-browser";
  const raw = (p, { method = "GET", session = "", body, headers = {} } = {}) => rec.realFetch(`${base}${p}`, { method,
    headers: { "Content-Type": "application/json", "User-Agent": UA, ...(session ? { "X-AskMyModel-Session": session } : {}), ...headers }, body });
  const call = async (p, opts = {}) => {
    const r = await raw(p, { ...opts, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    if (p.startsWith("/health")) await idle();
    return r;
  };
  let viewerNo = 0;
  const signIn = async w => {
    rec.nextUser = w;
    const st = await (await call("/api/auth/start", { method: "POST", headers: { "CF-Connecting-IP": `10.0.0.${++viewerNo}` } })).json();
    if (!st.session) throw new Error(`sign-in did not start: ${JSON.stringify(st)}`);
    for (let i = 0; i < 200; i++) {
      const s = await (await call("/api/auth/status", { session: st.session })).json();
      if (s.status === "ok") return st.session;
      if (s.status === "failed") return { failed: s.reason };
      await new Promise(x => setTimeout(x, 10));
    }
    throw new Error(`${w} did not sign in`);
  };
  const ask = async (session, question, reportLink, extra = {}) => {
    const r = await call("/api/query", { method: "POST", session, body: { question, reportLink, conversation: `conv-${"c".repeat(20)}`, ...extra } });
    return { status: r.status, body: await r.json() };
  };
  const health = async (session, reportLink) => (await call(`/health${reportLink === undefined ? "" : `?reportLink=${encodeURIComponent(reportLink)}`}`, { session })).json();
  return { server, base, raw, call, signIn, ask, health, idle, close: () => server.close() };
}

module.exports = { install, start, link, tokenOf, TENANT, CLIENT, W1, W2, RA, RB, RA2, RX, DA, DB, DA2, DX, USERS, VALUES, SERVER_TOKEN, ADMIN_KEY, VIEW_KEY, REPORTS, DATASETS };
