"use strict";
// Service mode (always, 1.24): each viewer signs in with their own Microsoft account, so their questions run as
// them and Power BI applies their row-level security and permissions (not the az login account's).
//
// How: the Microsoft "device code" sign-in. The visual shows a short code; the viewer enters it at
// microsoft.com/devicelogin and signs in as usual (MFA included). This server then holds a Power BI token
// for that viewer, in memory only (a restart signs everyone out), and uses it for that viewer's queries.
// The visual only ever holds a random session id, never a token or password.
//
// Needs an app registration in Microsoft Entra ID (client id: ASKMYMODEL_SERVICE_CLIENT_ID in .env, "Allow public client
// flows" on, delegated permission Power BI Service > Dataset.Read.All). See the documentation, topic "Entra".
const crypto = require("crypto");
const { CONFIG } = require("../config/config");
const { BridgeError, log } = require("../logging/logger");

// Least privilege (1.24): read the report in the visual's Report link, to learn which semantic model it uses
// (Report.Read.All), and query that model as the viewer (Dataset.Read.All). No workspace listing any more.
const PBI = CONFIG.pbiResource;   // ASKMYMODEL_PBI_RESOURCE (config.js)
const scope = () => `${PBI}/Dataset.Read.All ${PBI}/Report.Read.All offline_access openid profile`;
const MAX_SESSIONS = 500;
// (2.2.25, security review 26 Nov 2026: with 20 and 10, a handful of outside addresses could keep every real viewer
// from signing in. The limits that stop codes being made in bulk are the per-caller ones below, unchanged; the totals
// are only a ceiling on Microsoft calls, set high enough that outsiders can't fill them from a few addresses.)
const MAX_PENDING = 60;                         // sign-ins waiting for their code to be entered
const STARTS_PER_MINUTE = 30;                   // new sign-ins a minute (each one makes Microsoft calls)
const STARTS_PER_CALLER = 5;                    // ...and from one caller (network address; an office behind one address counts once) a minute
const PENDING_PER_CALLER = 3;                   // codes one caller may have waiting at once
// (2.2.59, full review 24 Dec 2026) ...and from one wider network (service-guard.js networkOf): never all of the totals above
const STARTS_PER_NETWORK = 15, PENDING_PER_NETWORK = 30;
const KNOWN_NETWORKS = new Map();               // network (a keyed fingerprint, in memory only) -> the last completed sign-in from it
const starts = [];                              // [time, caller, network]
const IDLE_MS = 12 * 60 * 60 * 1000;          // signed out after 12 hours without a question
// ...and in any case after this long since signing in (a sign-in, and the refresh token it holds, is not kept
// for ever just because it keeps being used). ASKMYMODEL_SESSION_MAX_HOURS, default 24 (config.js).
const MAX_SESSION_MS = CONFIG.sessionMaxHours * 60 * 60 * 1000;
const MIN_POLL = Number(process.env.ASKMYMODEL_AUTH_MIN_POLL_S ?? 3);   // seconds between checks with Microsoft (tests use 0)
const sessions = new Map();                     // id -> session
// (2.2.25) signed-in sessions are also kept, encrypted, across a bridge restart (session-store.js): the Server Panel
// restarts a bridge that stopped, and viewers are not asked to sign in again because of it
const store = (() => {
  const { createStore, defaultFile } = require("./session-store");
  const { BRIDGE_DIR, DATA_DIR } = require("../config/config");
  const guard = require("./service-guard");
  return createStore({ salt: { text: guard.saltText, use: guard.useSalt }, file: defaultFile({ BRIDGE_DIR, DATA_DIR, service: CONFIG.service, keep: CONFIG.keepSignIns }), home: BRIDGE_DIR, idleMs: IDLE_MS, maxMs: MAX_SESSION_MS, log });
})();
store.load(sessions);

const authority = () => `${CONFIG.authHost}/${encodeURIComponent(CONFIG.service.tenantId || "organizations")}/oauth2/v2.0`;
const form = obj => new URLSearchParams(obj).toString();
async function post(path, body) {
  const res = await fetch(`${authority()}/${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form(body), signal: AbortSignal.timeout(CONFIG.pbiApiTimeoutMs) });
  // (2.2.68, audit: a reply cut off on its way signed people out) a good answer that can't be read is a network failure, not a refusal
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  if (res.ok && (!json || typeof json !== "object" || !Object.keys(json).length)) throw new Error("Microsoft's reply could not be read");
  return { ok: res.ok, status: res.status, json: json || {} };
}
// Who signed in: from the id token (the server got it straight from Microsoft over HTTPS).
function claims(jwt) {
  try { return JSON.parse(Buffer.from(String(jwt).split(".")[1], "base64url").toString("utf8")); } catch { return {}; }
}
function sweep() {
  const now = Date.now();
  let ended = false;
  const gone = new Map();
  for (const [id, s] of sessions) if (!live(s) || (s.status !== "ok" && now > s.expiresAt)) { if (s.status === "ok") { ended = true; if (s.user) gone.set(s.user.key, s.user); } sessions.delete(id); }
  if (ended) store.saveSoon(sessions);
  // (2.2.52) a viewer whose last sign-in ended by its time limit: what was read as them goes too, as when they sign out
  for (const s of sessions.values()) if (s.status === "ok" && s.user) gone.delete(s.user.key);
  for (const user of gone.values()) for (const fn of ENDED) { try { fn(user); } catch { /* a listener never fails a sweep */ } }
}
const ENDED = [];
const onEnded = fn => { if (typeof fn === "function") ENDED.push(fn); };
if (CONFIG.service) setInterval(sweep, 10 * 60 * 1000).unref();   // (also when no visual is open anywhere)
const live = s => s && Date.now() - s.lastUse <= IDLE_MS && (!s.signedInAt || Date.now() - s.signedInAt <= MAX_SESSION_MS);

// Only this organisation's accounts may sign in: without a tenant id the "organizations" endpoint would accept
// a work account from ANY organisation (check-service.js flags it too).
const MULTI_TENANT = /^(|common|organizations|consumers)$/i;

// Start a sign-in: returns the code to show and where to enter it. The server then waits for Microsoft.
//
// Device-code sign-in can be phished: anyone who can reach this server could start a sign-in and send the code to
// a colleague, who would then sign that session in (1.24: starting a sign-in needs no access key; a key inside a
// visual was readable by anyone who could open the report's files anyway). What this server does about it:
//  - a code is waited for only signInCodeMinutes (default 5, Microsoft allows 15), then dropped;
//  - one caller (network address) may start only 5 sign-ins a minute and have 3 codes waiting, so codes can't
//    be produced in bulk to send out;
//  - the session only works from the browser that started it (sessionBinding: by browser program, or also by
//    address), so a session id used from another browser gives nothing; and the server's log says who signed
//    in, from which caller (as a keyed fingerprint, not the address).
// It cannot stop a person from entering a code someone else sent them. The reliable fixes are on the
// Microsoft side: a Conditional Access policy that blocks the device-code flow except for this app (or except
// from your network), and telling viewers to enter a code only one the Ask My Model visual itself showed them.
let refusedStarts = { at: 0, n: 0 };
async function start({ client = "", caller = "", network = "", ownNetwork = false, links = [] } = {}) {
  const svc = CONFIG.service;
  if (!svc.clientId) throw new BridgeError("sign_in_setup", "Sign-in is on, but ASKMYMODEL_SERVICE_CLIENT_ID is not set in .env (the app registration's Application ID).", 503);
  if (MULTI_TENANT.test(svc.tenantId || "")) throw new BridgeError("sign_in_setup", "Sign-in is on, but ASKMYMODEL_SERVICE_TENANT_ID is not set in .env (the app registration's Directory ID), so it can't check that viewers are from your organisation.", 503);
  sweep();
  const now = Date.now();
  while (starts.length && (now - starts[0][0] > 60000 || starts[0][0] > now)) starts.shift();
  const pending = [...sessions.values()].filter(s => s.status === "pending");
  if (caller && (starts.filter(x => x[1] === caller).length >= STARTS_PER_CALLER || pending.filter(s => s.caller === caller).length >= PENDING_PER_CALLER)
    || network && (starts.filter(x => x[2] === network).length >= STARTS_PER_NETWORK || pending.filter(s => s.network === network).length >= PENDING_PER_NETWORK)) {
    // (2.2.52) at most one line in 10 seconds, with a count: a flood of starts pushed everything else out of the log
    refusedStarts.n++;
    if (now - refusedStarts.at > 10000) { log("auth", "sign_in_refused", { reason: "too many sign-ins from one caller", caller, inLast10s: refusedStarts.n }); refusedStarts = { at: now, n: 0 }; }
    throw new BridgeError("busy", "Too many sign-ins were started from here. Please finish the one already shown, or try again in a minute.", 429);
  }
  // (2.2.68, audit: two outside networks could use up both totals and keep every viewer out) a network people have signed in from, and the
  // office's own addresses, have as much again for themselves
  const room = ownNetwork || (network && knownNetwork(network)) ? 2 : 1;
  if (sessions.size >= MAX_SESSIONS || pending.length >= MAX_PENDING * room || starts.length >= STARTS_PER_MINUTE * room) throw new BridgeError("busy", "Too many people are signing in right now. Please try again in a minute.", 429);
  starts.push([now, caller, network]);
  let r;
  try { r = await post("devicecode", { client_id: svc.clientId, scope: scope() }); }
  catch (e) {   // network failure or timeout: the reason stays in this PC's log, the viewer gets plain words
    log("auth", "device_code_failed", { error: e.cause?.code || e.name || "network" });
    throw new BridgeError("sign_in_setup", "Microsoft sign-in could not be reached from the Ask My Model server. Please try again in a minute.", 503);
  }
  if (!r.ok || !r.json.device_code) {
    log("auth", "device_code_failed", { status: r.status, error: r.json.error || "-", detail: String(r.json.error_description || "").slice(0, 300) });
    throw new BridgeError("sign_in_setup", "Microsoft sign-in could not start. Check the app registration (client id, tenant, \"Allow public client flows\").", 503, r.json.error_description);
  }
  const id = crypto.randomBytes(24).toString("base64url");
  const window = Math.min(Number(r.json.expires_in) || 900, (svc.signInCodeMinutes || 5) * 60);
  const s = { status: "pending", deviceCode: r.json.device_code, interval: Math.max(MIN_POLL, r.json.interval == null ? 5 : Number(r.json.interval) || 0), expiresAt: Date.now() + window * 1000, lastUse: Date.now(), client: String(client || ""), caller: String(caller || "") };
  // (3 Dec 2026) the Report link(s) to warm up once this sign-in completes (onSignedIn); in memory only, dropped then
  const warm = (Array.isArray(links) ? links : []).map(l => String(l || "").slice(0, 500)).filter(Boolean).slice(0, 3);
  if (warm.length) Object.defineProperty(s, "warmLinks", { value: warm, enumerable: false, writable: true, configurable: true });
  if (network) Object.defineProperty(s, "network", { value: network, enumerable: false });   // (while the code waits; never stored)
  sessions.set(id, s);
  setTimeout(() => { void poll(id); }, s.interval * 1000).unref?.();
  log("auth", "sign_in_started", { session: id.slice(0, 6), caller: s.caller || "-" });
  return { session: id, code: r.json.user_code, url: r.json.verification_uri || "https://microsoft.com/devicelogin", expiresIn: window };
}

function signedIn(s, json) {
  const c = claims(json.id_token);
  // The account must be from this organisation (when the tenant is set, a missing tenant is refused too).
  const tid = String(c.tid || "").toLowerCase(), want = String(CONFIG.service.tenantId || "").toLowerCase();
  if (!want || tid !== want) { fail(s, "That account is from another organisation."); log("auth", "sign_in_refused", { reason: "other tenant" }); return; }
  // (every cache and limit is keyed by the account's object id: an account without one is not signed in)
  if (!c.oid) { fail(s, "Sign-in did not complete. Please try again."); log("auth", "sign_in_refused", { reason: "no account id in the sign-in" }); return; }
  const upn = String(c.preferred_username || c.upn || c.email || "");
  Object.assign(s, {
    status: "ok", signedInAt: Date.now(), token: json.access_token, refreshToken: json.refresh_token || null,
    tokenExp: Date.now() + (Number(json.expires_in) || 3600) * 1000,
    // key: whose data a remembered result is and whose question limit applies. The account's object id (oid)
    // is unique and never reused; a display name or a preferred_username is not guaranteed to be.
    // (with the tenant: the cache and question-limit key of everything this viewer reads)
    user: { name: String(c.name || c.preferred_username || "you"), upn, tenant: tid, key: `${tid}#${(upn || String(c.name || "")).toLowerCase()}#${String(c.oid || c.sub || "")}` }
  });
  delete s.deviceCode;
  if (s.network) { KNOWN_NETWORKS.delete(s.network); KNOWN_NETWORKS.set(s.network, Date.now()); if (KNOWN_NETWORKS.size > 500) KNOWN_NETWORKS.delete(KNOWN_NETWORKS.keys().next().value); }
  store.saveSoon(sessions);
  // The Power BI permissions this sign-in carries (a missing one explains "not allowed" answers later).
  log("auth", "signed_in", { user: s.user.upn || s.user.name, caller: s.caller || "-", scopes: String(claims(json.access_token).scp || "?") });
  // (2.2.29) usage history: one more sign-in for this name today (usage.js: counts and times only; it never throws)
  require("../admin/usage").noteSignIn(s.user);
}

// (3 Dec 2026) Told when a sign-in completes: (session id, the Report links to warm up). server.js warms them up.
const SIGNED_IN = [];
const onSignedIn = fn => { if (typeof fn === "function") SIGNED_IN.push(fn); };

// A failed sign-in is kept a short while (so the visual can show why), then swept.
function fail(s, reason) { s.status = "failed"; s.reason = reason; delete s.deviceCode; s.expiresAt = Math.min(s.expiresAt, Date.now() + 2 * 60 * 1000); }

async function poll(id) {
  const s = sessions.get(id);
  if (!s || s.status !== "pending") return;
  if (Date.now() > s.expiresAt) { fail(s, "The code expired. Please start the sign-in again."); return; }
  let r;
  try { r = await post("token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: CONFIG.service.clientId, device_code: s.deviceCode }); }
  catch { r = { ok: false, json: { error: "network" } }; }
  if (r.ok && r.json.access_token) {
    signedIn(s, r.json);
    const links = s.warmLinks || [];
    delete s.warmLinks;
    if (s.status === "ok") for (const fn of SIGNED_IN) { try { fn(id, links); } catch { /* a listener never fails a sign-in */ } }
    return;
  }
  const err = r.json.error;
  // (2.2.52) Microsoft busy or failing for a moment (429, 5xx) is no answer to the sign-in: asked again until the code expires
  const busy = err === "temporarily_unavailable" || r.status === 429 || (r.status >= 500 && !err);
  if (err === "authorization_pending" || err === "network" || busy) { setTimeout(() => { void poll(id); }, s.interval * 1000).unref?.(); return; }
  if (err === "slow_down") { s.interval += 5; setTimeout(() => { void poll(id); }, s.interval * 1000).unref?.(); return; }
  fail(s, err === "authorization_declined" ? "Sign-in was cancelled." : err === "expired_token" ? "The code expired. Please start the sign-in again." : "Sign-in did not complete. Please try again.");
  log("auth", "sign_in_failed", { error: err || r.status, detail: String(r.json.error_description || "").slice(0, 300) });
}

function status(id) {
  sweep();   // (every visual checks every 30 s: signed-out tokens don't stay in memory past their expiry)
  const s = id && sessions.get(id);
  if (!s || (s.status === "ok" && !live(s))) { if (s) sessions.delete(id); return { status: "signed_out" }; }
  if (s.status === "ok") return { status: "ok", name: s.user.name, user: s.user.upn };
  if (s.status === "failed") return { status: "failed", reason: s.reason };
  return { status: "pending" };
}

// The viewer's Power BI token for a query (renewed with the refresh token when close to expiry).
async function tokenFor(id) {
  // (2.2.52) questions read several things at once: one renewal serves them all
  const s0 = id && sessions.get(id);
  if (s0?.renewing) return s0.renewing;
  if (!s0 || s0.status !== "ok" || (s0.token && s0.tokenExp - Date.now() > 5 * 60 * 1000)) return freshToken(id);
  const p = freshToken(id).finally(() => { delete s0.renewing; });
  Object.defineProperty(s0, "renewing", { value: p, enumerable: false, writable: true, configurable: true });
  return p;
}
async function freshToken(id) {
  const s = id && sessions.get(id);
  if (!s || s.status !== "ok" || !live(s)) { if (s) { sessions.delete(id); store.saveSoon(sessions); } throw new BridgeError("sign_in", "Please sign in with your Microsoft account to ask questions.", 401); }
  s.lastUse = Date.now();
  store.touched(sessions);
  if (s.token && s.tokenExp - Date.now() > 5 * 60 * 1000) return s.token;
  if (!s.refreshToken) { sessions.delete(id); store.saveSoon(sessions); throw new BridgeError("sign_in", "Your sign-in has expired. Please sign in again.", 401); }
  let r;
  try { r = await post("token", { grant_type: "refresh_token", client_id: CONFIG.service.clientId, refresh_token: s.refreshToken, scope: scope() }); }
  catch (e) { throw new BridgeError("powerbi_unavailable", "Microsoft sign-in could not be reached to renew your sign-in. Please try again in a minute.", 503, e.cause?.code || e.message); }
  if (!r.ok || !r.json.access_token) {
    log("auth", "refresh_failed", { user: s.user.upn, error: r.json.error || r.status });
    // (2.2.24, review) Microsoft busy or failing (429, 5xx) is not an expired sign-in: the viewer stays signed in
    // and tries again; only a refused renewal signs them out
    if ((r.status === 429 || r.status >= 500) && !/invalid_grant|interaction_required|invalid_client|unauthorized_client/i.test(String(r.json?.error || ""))) {
      throw new BridgeError("powerbi_unavailable", "Microsoft sign-in is busy and could not renew your sign-in just now. Please try again in a minute.", 503, `token endpoint ${r.status}`);
    }
    sessions.delete(id);
    store.saveSoon(sessions);
    throw new BridgeError("sign_in", "Your sign-in has expired. Please sign in again.", 401);
  }
  s.token = r.json.access_token;
  // (Microsoft may give a new renewal token with each renewal: the kept copy follows it)
  if (r.json.refresh_token && r.json.refresh_token !== s.refreshToken) { s.refreshToken = r.json.refresh_token; store.saveSoon(sessions); }
  s.tokenExp = Date.now() + (Number(r.json.expires_in) || 3600) * 1000;
  return s.token;
}
const userOf = id => { const s = id && sessions.get(id); return s && s.status === "ok" && live(s) ? s.user : null; };
// Whether a session id is used from the browser that started it (an unknown id: nothing to protect, true).
const sameClient = (id, client) => { const s = id && sessions.get(id); return !s || !s.client || s.client === String(client || ""); };
// Every sign-in ends now (the administrator's revocation: /api/admin/signout-all), waiting ones too.
function signOutAll(reason = "signed out") { for (const id of [...sessions.keys()]) signOut(id, reason); }
function signOut(id, reason = "signed out") { const s = sessions.get(id); if (s) log("auth", "signed_out", { user: s.user?.upn || "-", reason }); sessions.delete(id); if (s && s.status === "ok") store.saveSoon(sessions, 200); }

const knownNetwork = network => Date.now() - (KNOWN_NETWORKS.get(network) || 0) < 14 * 86400000;
module.exports = { knownNetwork, MAX_SESSION_MS, start, status, tokenFor, userOf, sameClient, signOut, signOutAll, onSignedIn, onEnded, saveNow: () => (store.enabled ? store.saveNow(sessions) : Promise.resolve()), _sessions: sessions, _starts: starts };
