"use strict";
// SERVICE MODE request checks that come before the access key (server.js):
//  - who is calling: the viewer's network address. The bridge only listens on 127.0.0.1, so on the internet it
//    is reached through a tunnel or proxy on the same machine. Which header to believe depends on that proxy
//    (ASKMYMODEL_SERVICE_TRUSTED_PROXY in .env): "cloudflare" (default, the shipped cloudflared tunnel: Cloudflare
//    sets CF-Connecting-IP itself and a viewer can't), "forwarded" (a proxy such as IIS / nginx that appends to
//    X-Forwarded-For: its LAST entry; earlier entries can be typed by anyone), or "none" (the socket address).
//    A proxy that passes a viewer's own CF-Connecting-IP through unchanged must not be run with "cloudflare".
//  - CORS: only listed browser origins get answers they can read. Default: Power BI's own addresses and "null"
//    (the sandboxed visual's origin, which any sandboxed page can also send: CORS is not access control here;
//    each viewer's own sign-in is). A request from any other origin is refused before any work.
//    Requests without an Origin (scripts, the health checker) are not browsers and go on to the key check.
//  - /health and /ping limits per caller (the visual checks /health every 30 s: 2 a minute per viewer).
const crypto = require("crypto");
const { originAllowed: powerBiOrigin } = require("./local-guard");

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const IP_LIKE = /^[0-9a-f.:]{2,45}$/i;
// (2.2.52) an address as proxies write it, without a port ("1.2.3.4:5678", "[2001:db8::1]:443", IIS): with the port every
// connection was another caller, and the limits per caller did nothing
const noPort = a => { const v = String(a || "").trim(); const m = v.match(/^\[([0-9a-f:.]+)\](?::\d+)?$/i) || v.match(/^(\d+\.\d+\.\d+\.\d+):\d+$/); return m ? m[1] : v; };
function clientOf(req, trusted = "cloudflare") {
  const sock = String(req.socket?.remoteAddress || "");
  if (!LOOPBACK.test(sock) || trusted === "none") return sock || "unknown";
  if (trusted === "cloudflare") {
    const cf = noPort(req.headers["cf-connecting-ip"]);
    return IP_LIKE.test(cf) ? cf : sock;
  }
  const xff = noPort(String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean).pop() || "");
  return IP_LIKE.test(xff) ? xff : sock;
}
// A short fingerprint for logs and session binding: keyed with a secret made when the bridge starts, so a
// logged fingerprint can't be turned back into an address by trying them all.
// (2.2.52) kept with the sign-ins that survive a restart (session-store.js, inside its encrypted file): a sign-in is bound to
// its browser by this fingerprint, so with a new salt at each start no kept sign-in ever matched its browser again
let SALT = crypto.randomBytes(16);
const saltText = () => SALT.toString("base64");
const useSalt = text => { const b = Buffer.from(String(text || ""), "base64"); if (b.length === 16) SALT = b; };
// (2.2.52) who a limit counts: one IPv6 connection has a whole /64 of addresses to choose from, so its first four groups
// are the caller; an IPv4 address (also written ::ffff:1.2.3.4) is itself
function callerOf(req, trusted) {
  const ip = clientOf(req, trusted), v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4) return v4[1];
  if (!ip.includes(":") || LOOPBACK.test(ip)) return ip;
  const [head, tail] = ip.toLowerCase().split("::"), h = head ? head.split(":") : [], t = tail === undefined ? [] : tail ? tail.split(":") : [];
  const all = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return `${all.slice(0, 4).map(x => x.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
// (2.2.59, full review 24 Dec 2026: ten /64s of one /48 used up the sign-ins of everybody) the wider network of a caller: an IPv6 /48, which
// one customer can hold whole, or an IPv4 /24. A looser cap on it stands beside the caller's own limits, so no single network fills a total
function networkOf(req, trusted) {
  const who = callerOf(req, trusted);
  // (review: an office whose own addresses the server sees is one network, and its people are not outsiders: no cap on it)
  if (LOOPBACK.test(who) || /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i.test(who)) return "";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(who)) return `${who.split(".").slice(0, 3).join(".")}.0/24`;
  return who.includes("::/64") ? `${who.replace("::/64", "").split(":").slice(0, 3).join(":")}::/48` : who;
}
// a request of this server itself (the update's and the panel's own checks): no proxy named anyone behind it
const isLocal = req => LOOPBACK.test(String(req.socket?.remoteAddress || "")) && !req.headers["cf-connecting-ip"] && !req.headers["x-forwarded-for"];
const fingerprint = text => crypto.createHmac("sha256", SALT).update(String(text)).digest("hex").slice(0, 12);

// "https://app.powerbi.com" (exact), "*.example.com" (any https sub-domain), "null".
function originMatcher(list) {
  if (!Array.isArray(list) || !list.length) return o => powerBiOrigin(o);
  const rules = list.map(x => String(x).trim().toLowerCase()).filter(Boolean);
  return origin => {
    const o = String(origin || "").toLowerCase();
    return rules.some(r => r === o || (r.startsWith("*.") && /^https:\/\/[a-z0-9.-]+$/.test(o) && o.endsWith(r.slice(1))));
  };
}
function createServiceCors({ allowedOrigins, refused }) {
  const allowed = originMatcher(allowedOrigins);
  return (req, res, next) => {
    res.setHeader("Vary", "Origin");
    const origin = req.headers.origin;
    if (origin !== undefined && !allowed(origin)) {
      refused(req.path, "origin not allowed", { origin: String(origin).slice(0, 120) });
      return res.status(403).json({ mode: "error", kind: "forbidden", answer: "This Ask My Model server only answers the Ask My Model visual in Power BI.", error: "origin not allowed" });
    }
    if (origin !== undefined) res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-AskMyModel-Session");
    res.setHeader("Access-Control-Max-Age", "600");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  };
}

// Requests a minute for one status route: per key (keyOf: e.g. caller + sign-in session, so viewers behind one
// office address each have their own allowance), per caller address, and for everyone. Each route has its own
// limiter, so the open /ping can't use up /health's allowance.
function createStatusLimit({ perKey = 30, perClient = 600, total = 3000, trusted = "cloudflare", keyOf = null, localFree = false, signedIn = null } = {}) {
  const keys = new Map(), clients = new Map(), networks = new Map();   // -> recent times
  let all = [];
  const recent = (map, k, now) => (map.get(k) || []).filter(t => now - t < 60000);
  const tidy = (map, now) => { if (map.size > 5000) for (const [k, v] of map) if (!v.length || now - v[v.length - 1] > 60000) map.delete(k); };
  return (req, res, next) => {
    // (2.2.52) this server's own checks are never refused because outsiders used up the total
    if (localFree && isLocal(req)) return next();
    const now = Date.now(), who = callerOf(req, trusted), key = keyOf ? `${who}|${keyOf(req)}` : who;
    all = all.filter(t => now - t < 60000);
    const mine = recent(keys, key, now), theirs = recent(clients, who, now), net = networkOf(req, trusted), nets = net ? recent(networks, net, now) : [];
    // (2.2.59) a signed-in viewer keeps the limits of their own, but is not refused because outsiders used up the total; and one network
    // of outsiders gets at most half of it
    let known = false; try { known = Boolean(signedIn && signedIn(req)); } catch { known = false; }
    if (mine.length >= perKey || theirs.length >= perClient || (!known && (all.length >= total || (net && nets.length >= Math.max(perClient, Math.floor(total / 2)))))) {
      res.setHeader("Retry-After", "30");
      return res.status(429).json({ status: "busy", error: "Too many status checks. Please wait a moment.", answer: "Ask My Model is very busy just now. Please try again in a minute." });
    }
    mine.push(now); theirs.push(now); keys.set(key, mine); clients.set(who, theirs);
    if (!known) { all.push(now); if (net) { nets.push(now); networks.set(net, nets); } }
    tidy(keys, now); tidy(clients, now); tidy(networks, now);
    next();
  };
}

module.exports = { clientOf, callerOf, networkOf, saltText, useSalt, fingerprint, createServiceCors, createStatusLimit };
