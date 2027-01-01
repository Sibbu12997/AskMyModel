"use strict";
// Who may use the DESKTOP bridge (http://127.0.0.1:3210). Any web page open in a browser on this PC can
// send requests to 127.0.0.1, so the bridge must not answer pages, only:
//   - the Ask My Model visual inside Power BI Desktop, and
//   - programs on this PC (the keeper's /ping, restart scripts, e2e-test.js). Those are not a new risk:
//     any program on this PC can already query Power BI Desktop's own local model port directly.
// CORS alone is not enough: CORS only stops a page READING the answer, not the request being made (and the
// work behind it), and the visual's origin in Power BI Desktop is "null", which any page can also produce
// (a sandboxed iframe). So, in order:
//  1. Host must be 127.0.0.1 / localhost / [::1] on the bridge's port: blocks DNS rebinding (a site whose
//     name points at 127.0.0.1 sends its own name as Host).
//  2. A browser request's Origin must be "null" (Power BI's sandboxed visual) or a Power BI address;
//     anything else is refused before any work, and only an accepted origin gets CORS headers (never "*").
//  3. A request from a browser (it carries Origin or Sec-Fetch-Site / Sec-Fetch-Dest, which a page cannot
//     remove) must come from Power BI Desktop's own browser process: the TCP connection's owning process
//     must have PBIDesktop.exe as an ancestor (caller.js). Chrome, Edge, or another app's embedded browser
//     is refused. If that can't be checked, the request is refused (fails closed).
// The Service bridge (tunnel) is protected by its access key and per-viewer sign-in instead (server.js).
const POWER_BI_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*(powerbi\.com|fabric\.microsoft\.com|analysis\.windows\.net|pbidedicated\.windows\.net)$/i;
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];

const hostAllowed = (host, port) => LOOPBACK.some(h => String(host || "").toLowerCase() === `${h}:${port}`);
const originAllowed = origin => origin === "null" || POWER_BI_ORIGIN.test(String(origin || ""));
// Browsers always send Origin (cross-origin fetches, every POST) or Sec-Fetch-Site / Sec-Fetch-Dest to
// 127.0.0.1, and a page cannot remove them. Programs (Node, PowerShell, curl) send neither. (Node's fetch
// sends Sec-Fetch-Mode, so that one is not used.)
const fromBrowser = req => req.headers.origin !== undefined || req.headers["sec-fetch-site"] !== undefined || req.headers["sec-fetch-dest"] !== undefined;

function createLocalGuard({ callerInfo, refused }) {
  const deny = (req, res, status, reason, extra = {}) => {
    refused(req.path, reason, extra);
    res.status(status).json({ mode: "error", kind: "forbidden", answer: "This Ask My Model bridge only answers the Ask My Model visual in Power BI Desktop on this PC.", error: reason });
  };
  return (req, res, next) => {
    if (!req.socket.__askmymodelSeenAt) req.socket.__askmymodelSeenAt = Date.now();
    res.setHeader("Vary", "Origin");
    if (!hostAllowed(req.headers.host, req.socket.localPort)) return deny(req, res, 403, "host not allowed", { host: String(req.headers.host || "").slice(0, 80) });
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!originAllowed(origin)) return deny(req, res, 403, "origin not allowed", { origin: String(origin).slice(0, 120) });
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    // (a preflight only gets the CORS answer above; the request that follows is checked in full)
    if (req.method === "OPTIONS") return res.sendStatus(204);
    if (!fromBrowser(req)) return next();
    Promise.resolve(callerInfo(req, "guard")).then(c => {
      if (c && c.fromPowerBi) return next();
      deny(req, res, 403, c?.unverifiable ? "caller not verifiable" : "browser outside Power BI Desktop", { chain: c?.chain || "-", origin: origin ?? "-" });
    }, e => deny(req, res, 503, "caller check failed", { error: String(e?.message || e).slice(0, 120) }));
  };
}

module.exports = { createLocalGuard, hostAllowed, originAllowed };
