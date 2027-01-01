"use strict";
// Service mode: runs DAX on a report published to the Power BI Service, through Power BI's Execute
// Queries REST API, instead of on Power BI Desktop. Same result shape as query-dax.ps1, so the rest of the
// bridge does not change.
//
// Whose identity: a QUERY always runs with the signed-in viewer's own Power BI token (user-auth.js), so Power BI
// applies their permissions and row-level security. runRest refuses to run without one (1.24): there is no
// fallback to the server's account for data, ever.
// The server's own account (an access token from the Azure CLI, "az login" once on this PC; or a token put in
// pbi-token.txt for a quick try) is only used to look up WHICH semantic model a report uses, for report ids
// listed in ASKMYMODEL_SERVICE_ALLOWED_REPORTS (apiGet without userToken), and by check-service.cmd.
//
// Microsoft's rules for this API (learn.microsoft.com/rest/api/power-bi/datasets/execute-queries-in-group):
// the account needs Build permission on the dataset, the tenant setting "Semantic Model Execute Queries REST API"
// must be on, one query per call, at most 100,000 rows / 1,000,000 values / 15 MB, 120 queries a minute per
// user, and "INFO functions are not supported" (some tenants still answer them; service-models.js tries,
// then falls back to the structure the desktop bridge saved).
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");
const { CONFIG } = require("../config/config");
const { BridgeError, log } = require("../logging/logger");

// ASKMYMODEL_PBI_API_URL / ASKMYMODEL_PBI_RESOURCE (config.js; checked there to be plain https addresses, as
// RESOURCE goes into the az command line)
const API = CONFIG.pbiApiUrl;
const RESOURCE = CONFIG.pbiResource;
// this PC's cached server sign-in: data\pbi-token.txt (tests use their own folder, ASKMYMODEL_STORE_DIR, like the
// saved questions, so a test never touches the real one)
const TOKEN_FILE = path.join(process.env.ASKMYMODEL_STORE_DIR || require("../config/paths").DATA_DIR, "pbi-token.txt");
let cached = null;   // { token, expiresAt }

function tokenFromCli() {
  return new Promise((resolve, reject) => {
    exec(`az account get-access-token --resource ${RESOURCE} --output json`, { timeout: 30000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || "").trim().split(/\r?\n/).slice(-2).join(" ")));
      try {
        const j = JSON.parse(stdout);
        const exp = Number(j.expires_on) ? Number(j.expires_on) * 1000 : Date.parse(j.expiresOn) || Date.now() + 50 * 60 * 1000;
        resolve({ token: j.accessToken, expiresAt: exp });
      } catch (e) { reject(new Error(`unexpected Azure CLI output: ${e.message}`)); }
    });
  });
}
async function getToken(force = false) {
  if (!force && cached && cached.expiresAt - Date.now() > 5 * 60 * 1000) return cached.token;
  try {
    cached = await tokenFromCli();
    return cached.token;
  } catch (cliError) {
    // fallback: a token pasted into pbi-token.txt
    try {
      const t = fs.readFileSync(TOKEN_FILE, "utf8").trim().replace(/^Bearer\s+/i, "");
      if (t.length > 100) { cached = { token: t, expiresAt: Date.now() + 10 * 60 * 1000 }; return t; }
    } catch { /* no file */ }
    throw new BridgeError("powerbi_unavailable", "The Ask My Model server can't look up this report right now. Please let your Ask My Model administrator know.", 503, `the server's own account is not signed in to Power BI (run: az login): ${cliError.message}`);
  }
}

// Power BI answers 401 both for an expired token and for "this account may not do that" (missing permission
// or scope, often with an empty body). Only a real expiry may send the viewer round the sign-in again.
// (2.2.68, seen at the real address and in Microsoft's "Troubleshoot Power BI REST APIs") it says so with 403 "TokenExpired", not with 401:
// the person was told to ask for Build permission, which could not help
function looksExpired(res, text) {
  return (res.status === 401 || res.status === 403) && /expired|TokenExpired|invalid_token/i.test(`${res.headers.get("www-authenticate") || ""} ${text}`);
}
const why401 = (res, text) => `${res.status} ${text || ""} ${res.headers.get("www-authenticate") || ""}`.trim().slice(0, 400);

// One DAX query on the published dataset. userToken = the signed-in viewer's own Power BI token (per-user
// sign-in): the query runs as them, and session is their sign-in (signed out if Power BI rejects the token).
// target = { groupId, datasetId } of the model to query (auto-detected per report); default: the configured one.
// groupId null = the signed-in user's own "My workspace".
// A viewer the report was shared with (Build permission on its semantic model, no role in its workspace) may
// not use the workspace's address for the model: Power BI answers 401 / 404 "not found or no permission".
// The model's own address (/datasets/{id}, no workspace) is the one for models shared with someone; it is
// tried once after such a refusal and then used for that viewer and model. The query still runs as the
// viewer with their own token: their row-level security applies the same way.
const DIRECT = new Set();   // "<session>|<datasetId>": this viewer queries this model by its own address
const DIRECT_MAX = 2000;
async function runRest(dax, opts = {}) {
  // (a query never runs as the server's account, and never on a model the caller didn't name)
  if (!opts.userToken) throw new BridgeError("sign_in", "Please sign in with your Microsoft account to ask questions.", 401, "query without the viewer's own token refused");
  const t = opts.target;
  if (!t || !t.datasetId) throw new BridgeError("report_link_missing", "This visual has no Report link yet, so the report can't be determined.", 400, "query without a resolved report model refused");
  const key = `${opts.session || ""}|${t.datasetId}`;
  if (!t.groupId) return runRestAt(dax, opts, t);
  if (DIRECT.has(key)) return runRestAt(dax, opts, { ...t, groupId: null });
  try { return await runRestAt(dax, opts, t); }
  catch (e) {
    if (e.kind !== "no_access") throw e;
    const r = await runRestAt(dax, opts, { ...t, groupId: null });
    DIRECT.add(key);
    if (DIRECT.size > DIRECT_MAX) DIRECT.delete(DIRECT.values().next().value);
    log("service", "query_route", { route: "shared model (no workspace role)" });
    return r;
  }
}
// a question's own read never runs past the time its whole answer has (server.js sets the deadline); other work has none
const leftFor = ms => { const end = require("./state").CONTEXT.getStore()?.deadline; return end ? Math.max(1000, Math.min(ms, end - Date.now())) : ms; };
// (2.2.68, measured with 20 people at once: 5 were told "Power BI didn't respond") a kept connection the other side closed just
// before it was used: a read (every query and lookup here is one) is sent once more, on a new connection, within the same time
const CLOSED = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"]);
async function readOnce(url, init) {
  const t = Date.now(); let ok = false;
  try { const res = await fetch(url, init), text = await res.text(); ok = res.status < 500 && res.status !== 429; return { res, text }; }
  finally { require("../admin/pulse").noteRead(Date.now() - t, ok); }
}
async function read(url, init) {
  try { return await readOnce(url, init); }
  catch (e) { if (init.signal?.aborted || !CLOSED.has(e.cause?.code)) throw e; return readOnce(url, init); }
}
async function runRestAt(dax, { signal, timeoutMs = CONFIG.daxTimeoutMs, maxRows = CONFIG.maxRows, userToken = null, session = null, quiet = false } = {}, t) {
  const url = t.groupId ? `${API}/groups/${encodeURIComponent(t.groupId)}/datasets/${encodeURIComponent(t.datasetId)}/executeQueries`
    : `${API}/datasets/${encodeURIComponent(t.datasetId)}/executeQueries`;
  const body = JSON.stringify({ queries: [{ query: dax }], serializerSettings: { includeNulls: true } });
  const started = Date.now();
  {
    const token = userToken;
    const limit = leftFor(Math.max(5000, timeoutMs)), timeout = AbortSignal.timeout(limit);
    let res, text;
    try {
      ({ res, text } = await read(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }));   // (2.2.52: an answer cut off or timed out while it is read is said as such, like the call itself)
    } catch (e) {
      if (signal?.aborted) throw new BridgeError("cancelled", "Request cancelled during the query.", 499);
      if (timeout.aborted) throw new BridgeError("dax_timeout", `The published report took longer than ${Math.max(1, Math.round(limit / 1000))} seconds. Try a shorter period or narrow it down.`, 504);
      throw new BridgeError("powerbi_unavailable", "Power BI didn't respond. Please try again in a minute.", 503, e.cause?.code || e.message);
    }
    let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
    if (!quiet) log("service", "rest_query", { status: res.status, ms: Date.now() - started, rows: json?.results?.[0]?.tables?.[0]?.rows?.length ?? "-" });
    if (userToken && looksExpired(res, text)) { if (session) require("../auth/user-auth").signOut(session, "token rejected"); throw new BridgeError("sign_in", "Your sign-in has expired. Please sign in again.", 401, why401(res, text)); }
    if (res.status === 401 && userToken) throw new BridgeError("no_access", "Your account can't query this report's data. Ask the report owner for Build permission on its semantic model.", 403, why401(res, text));
    if ((res.status === 403 || res.status === 404) && userToken) throw new BridgeError("no_access", "Your account can't query this report's data. Ask the report owner for Build permission on its semantic model.", 403, text.slice(0, 300));
    if (res.status === 429) throw new BridgeError("powerbi_busy", "Power BI limits how many questions one person can ask per minute, and that limit was reached. Please wait a minute and try again.", 429, text.slice(0, 300));
    // (2.2.68, audit: an outage of Power BI was "try asking it more simply") its own trouble, whatever the reply says
    if (res.status >= 500) throw new BridgeError("powerbi_unavailable", "Power BI couldn't answer just now. Please try again in a minute.", 503, `HTTP ${res.status}: ${text.slice(0, 300)}`);
    if (res.status === 400 || (json?.error && !json?.results)) throw new BridgeError("model_query_error", "Power BI could not run the query for this question. Try rephrasing it, or name the measure and breakdown (e.g. \"sales by route\").", 502, (json?.error?.pbi?.error?.details?.[0]?.detail?.value || json?.error?.message || text).toString().slice(0, 500));
    if (!res.ok) throw new BridgeError("runner_failed", "Power BI couldn't answer just now.", 502, `HTTP ${res.status}: ${text.slice(0, 300)}`);
    const result = json?.results?.[0];
    if (result?.error) throw new BridgeError("model_query_error", "Power BI could not run the query for this question.", 502, JSON.stringify(result.error).slice(0, 500));
    // (2.2.59, full review 24 Dec 2026) a reply with no table in it (a proxy's page, "{}") is a fault, never "no data"
    if (!Array.isArray(result?.tables) || !result.tables[0] || typeof result.tables[0] !== "object") throw new BridgeError("runner_failed", "Power BI's reply couldn't be read. Please try again.", 502, `HTTP ${res.status}, no table in the reply (${text.length} characters)`);
    const table = result.tables[0];
    let rows = Array.isArray(table.rows) ? table.rows : [];
    let truncated = Boolean(table.error);                    // "More than N rows": partial result
    if (rows.length > maxRows) { rows = rows.slice(0, maxRows); truncated = true; }
    return { ok: true, port: null, adomd: "rest", columns: Object.keys(rows[0] || {}), rows, truncated };
  }
}

// GET on the Power BI REST API (lists of workspaces and models), as the viewer or the server's account.
// refused = the error to give when Power BI says the account can't open that one item (looking up the
// report in the visual's Report link); without it, a refusal is about listing workspaces.
// asServer: true = the server's own account, ONLY when the caller means it (an allowlisted report lookup, the
// admin's check); a viewer's lookup without a token is refused, never quietly done as the server.
async function apiGet(pathAndQuery, { userToken = null, asServer = false, timeoutMs = CONFIG.pbiApiTimeoutMs, refused = null } = {}) {
  if (!userToken && !asServer) throw new BridgeError("sign_in", "Please sign in with your Microsoft account to ask questions.", 401, "lookup without the viewer's own token refused");
  const token = userToken || await getToken();
  let res, text;
  try { ({ res, text } = await read(`${API}${pathAndQuery}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(leftFor(timeoutMs)) })); }
  catch (e) { throw new BridgeError("powerbi_unavailable", "Power BI didn't respond. Please try again in a minute.", 503, e.cause?.code || e.message); }
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  if (refused) {
    // Power BI answers 401 "PowerBINotAuthorizedException" for an item in a workspace the account has no
    // access to; that is not an expired sign-in, so it must not send the viewer round the sign-in again.
    // (an empty-bodied 401 is usually a missing permission such as Report.Read.All, not an expiry)
    const noRight = [401, 403, 404].includes(res.status) && !(userToken && looksExpired(res, text));
    if (noRight && (userToken || res.status !== 401)) throw new BridgeError(refused.kind, refused.message, refused.status, why401(res, text));
    if (res.status === 401 && !userToken) throw new BridgeError("powerbi_unavailable", "The Ask My Model server can't look up this report right now. Please let your Ask My Model administrator know.", 503, `Power BI did not accept the server's own sign-in (run: az login): ${text.slice(0, 300)}`);
  }
  if (userToken && looksExpired(res, text)) throw new BridgeError("sign_in", "Your sign-in has expired. Please sign in again.", 401, why401(res, text));
  if (res.status === 401 || res.status === 403) throw new BridgeError("no_access", "Power BI did not allow listing your workspaces. The app registration needs the delegated permission Power BI Service > Workspace.Read.All.", 403, why401(res, text));
  if (!res.ok) throw new BridgeError("powerbi_unavailable", "Power BI couldn't answer just now. Please try again in a minute.", 502, `HTTP ${res.status}: ${text.slice(0, 300)}`);
  return json || {};
}

module.exports = { runRest, getToken, apiGet };
