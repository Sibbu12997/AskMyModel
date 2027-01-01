"use strict";
// Desktop bridge: web pages in a browser on this PC must not be able to use the bridge (local-guard.js,
// caller.js). Run: node local-guard.test.js   (no Power BI, no Ollama, no Windows needed: netstat and the
// process lookup are simulated)
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const { PassThrough } = require("node:stream");
const { EventEmitter } = require("node:events");

// ---- simulated Windows: netstat lists connections to the bridge port; who-asked.ps1 walks the parents
let netstatRuns = 0, whoRuns = 0, netstatFails = false, everyPortIs = 0;
const OWNERS = new Map();           // client port -> pid (what netstat would show right now)
const CHAINS = new Map();           // pid -> chain
let BRIDGE_PORT = 0;
cp.execFile = (cmd, args, opts, cb) => {
  netstatRuns++;
  setTimeout(() => {
    if (netstatFails) return cb(new Error("netstat not found"), "");
    const all = everyPortIs ? Array.from({ length: 64000 }, (_, i) => [1024 + i, everyPortIs]) : [];
    const lines = [...all, ...OWNERS].map(([port, pid]) => `  TCP    127.0.0.1:${port}     127.0.0.1:${BRIDGE_PORT}     ESTABLISHED     ${pid}`);
    cb(null, `Active Connections\n\n  Proto  Local Address  Foreign Address  State  PID\n${lines.join("\n")}\n`);
  }, 20);
};
cp.spawn = (cmd, args) => {
  whoRuns++;
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kill = () => {};
  const pid = Number(args[args.indexOf("-ProcessId") + 1]);
  const entry = CHAINS.get(pid) || `unknown.exe(${pid})`;
  const chain = typeof entry === "string" ? entry : entry.chain;
  const desktop = (chain.match(/PBIDesktop\.exe\((\d+)\)$/) || [])[1];
  setTimeout(() => { child.stdout.end(JSON.stringify({ pid, desktopPid: Number(desktop) || 0, chain, desktops: 1, desktopsWithOwnBrowser: 1, shared: false, webviewExe: entry.exe || "", webviewData: entry.data || "" })); child.emit("close", 0); }, 10);
  return child;
};
Object.defineProperty(process, "platform", { value: "win32" });

const express = require("express");
const { createLocalGuard, hostAllowed, originAllowed } = require("../src/auth/local-guard");
const caller = require("../src/auth/caller");
const { CONFIG } = require("../src/config/config");

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.equal(a, b, msg); checks++; };

async function main() {
  // ---- pure rules
  eq(hostAllowed("127.0.0.1:3210", 3210), true, "127.0.0.1 allowed");
  eq(hostAllowed("localhost:3210", 3210), true, "localhost allowed");
  eq(hostAllowed("[::1]:3210", 3210), true, "::1 allowed");
  eq(hostAllowed("evil.example:3210", 3210), false, "a DNS-rebinding host name is refused");
  eq(hostAllowed("127.0.0.1.nip.io:3210", 3210), false, "a look-alike host is refused");
  eq(hostAllowed("127.0.0.1:80", 3210), false, "another port is refused");
  eq(hostAllowed(undefined, 3210), false, "no Host is refused");
  eq(originAllowed("null"), true, "the sandboxed visual's origin");
  eq(originAllowed("https://app.powerbi.com"), true, "Power BI");
  eq(originAllowed("https://xyz.pbidedicated.windows.net"), true, "Power BI visual host");
  eq(originAllowed("https://evil.example"), false, "any other site");
  eq(originAllowed("https://powerbi.com.evil.example"), false, "look-alike site");
  eq(originAllowed("http://app.powerbi.com"), false, "plain http");
  eq(originAllowed(""), false, "empty origin");
  eq(caller.endsInPowerBi("msedgewebview2.exe(1) < msedgewebview2.exe(2) < PBIDesktop.exe(3)"), true, "visual's browser in Power BI Desktop");
  eq(caller.endsInPowerBi("PBIDesktopRS.exe(3)"), true, "Report Server edition");
  eq(caller.endsInPowerBi("chrome.exe(1) < chrome.exe(2) < explorer.exe(3)"), false, "Chrome");
  eq(caller.endsInPowerBi("msedgewebview2.exe(1) < ms-teams.exe(2)"), false, "another app's embedded browser");
  eq(caller.endsInPowerBi("evil.exe(1) < NotPBIDesktop.exe(2)"), false, "name must be the process, not a suffix");

  // ---- other Windows users' access to the bridge's private files (file-access.js reads Get-Acl by SID)
  const { parseAccess } = require("../src/auth/file-access");
  const open = parseAccess("S-1-5-11|Modify, Synchronize\r\nS-1-5-18|FullControl\r\nS-1-5-21-1-2-3-1001|FullControl\r\nS-1-5-32-545|ReadAndExecute, Synchronize\r\nS-1-1-0|Synchronize");
  eq(open.map(o => o.who).join(), "Authenticated Users,Users", "broad read/modify access is reported (by SID, any Windows language)");
  eq(parseAccess("S-1-5-18|FullControl\nS-1-5-32-544|FullControl\nS-1-5-21-1-2-3-1001|FullControl").length, 0, "you, SYSTEM and Administrators only: nothing reported");
  // (Linux server: the mode bits; .env 600 is private, 644 is readable, code 644 is fine but 666 is writable)
  const { accessFromMode } = require("../src/auth/file-access");
  eq(accessFromMode(0o600).length, 0, ".env 600: private");
  eq(accessFromMode(0o644).map(o => `${o.who}:${o.rights}`).join(), "group:Read,other users:Read", ".env 644: readable by others");
  eq(accessFromMode(0o644, true).length, 0, "code 644: readable is fine");
  eq(accessFromMode(0o666, true).map(o => o.rights).join(), "Write,Write", "code 666: writable by others is reported");
  const { hint } = require("../src/config/hints");
  eq(/systemctl|\.cmd|Start-Service/.test(hint("startBridge")), true, "a start hint for this computer (Linux, the source folder or a Windows server)");
  // (2.2.19) no .cmd is named where there is none; (2.2.64) and no hint names a program or a file that no longer exists
  eq(/Control Panel|stamp-visual|AppData/.test(["startBridge", "startTunnel", "restartBridge", "startOllama", "stampVisual", "lockFolder", "azLogin", "checkService"].map(hint).join(" ")), false, "no hint names something that is gone");
  const H = require("../src/config/hints");
  eq(/\.cmd/.test(hint("startBridge")), !H.INSTALLED && !H.LINUX, "a .cmd only where one exists");
  eq(hint("nope"), "", "an unknown hint is empty");

  // ---- the guard in front of a tiny app, with the real caller lookup (simulated Windows)
  const refusals = [];
  const app = express();
  app.use(createLocalGuard({ callerInfo: caller.callerInfo, refused: (path, reason, extra) => refusals.push({ path, reason, ...extra }) }));
  app.get("/health", (req, res) => res.json({ secret: "model data" }));
  app.post("/api/query", express.json(), (req, res) => res.json({ answer: "data" }));
  const server = await new Promise(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  BRIDGE_PORT = server.address().port;
  CONFIG.port = BRIDGE_PORT;
  const http = require("node:http");
  // A raw request so the test controls every header (and sees its own client port before sending).
  const send = (path, { method = "GET", headers = {}, body = null, owner = null } = {}) => new Promise((resolve, reject) => {
    const agent = new http.Agent({ keepAlive: false });
    const req = http.request({ host: "127.0.0.1", port: BRIDGE_PORT, path, method, agent, setHost: false,
      headers: { Host: `127.0.0.1:${BRIDGE_PORT}`, ...headers } }, res => {
      let data = ""; res.on("data", d => { data += d; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on("socket", s => s.on("connect", () => { if (owner) OWNERS.set(s.localPort, owner); }));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
  const PAGE = { Origin: "null", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty" };
  CHAINS.set(101, "msedgewebview2.exe(101) < msedgewebview2.exe(100) < PBIDesktop.exe(99)");
  CHAINS.set(201, "chrome.exe(201) < chrome.exe(200) < explorer.exe(1)");
  CHAINS.set(301, { chain: "msedgewebview2.exe(301) < ms-teams.exe(300)", exe: "ms-teams.exe" });
  // seen on a real PC: Power BI Desktop's browser process outlived its parent, so the chain stops before PBIDesktop.exe
  CHAINS.set(401, { chain: "msedgewebview2.exe(401) < msedgewebview2.exe(400)", exe: "PBIDesktop.exe", data: "C:\\Users\\u\\AppData\\Local\\Microsoft\\Power BI Desktop\\WebView2" });
  CHAINS.set(402, { chain: "msedgewebview2.exe(402) < msedgewebview2.exe(400)", exe: "", data: "C:\\Users\\u\\AppData\\Local\\Microsoft\\Power BI Desktop\\WebView2" });
  CHAINS.set(501, { chain: "msedgewebview2.exe(501) < msedgewebview2.exe(500)", exe: "ms-teams.exe", data: "C:\\Users\\u\\AppData\\Local\\Microsoft\\Power BI Desktop\\x" });
  CHAINS.set(502, { chain: "msedgewebview2.exe(502) < msedgewebview2.exe(500)", exe: "", data: "" });

  // the visual in Power BI Desktop
  let r = await send("/health", { headers: PAGE, owner: 101 });
  eq(r.status, 200, "the visual in Power BI Desktop is answered");
  eq(r.headers["access-control-allow-origin"], "null", "CORS answers the visual's own origin");
  r = await send("/api/query", { method: "POST", headers: { ...PAGE, "Content-Type": "application/json" }, body: "{}", owner: 101 });
  eq(r.status, 200, "the visual can ask a question");

  // a page in Chrome sending the same headers as the visual (a sandboxed iframe also has origin "null")
  r = await send("/health", { headers: PAGE, owner: 201 });
  eq(r.status, 403, "a page in Chrome with origin null is refused");
  ok(!/model data/.test(r.body), "and gets no data");
  r = await send("/api/query", { method: "POST", headers: { ...PAGE, "Content-Type": "application/json" }, body: "{}", owner: 201 });
  eq(r.status, 403, "a page in Chrome can't ask questions");
  ok(refusals.some(x => x.reason === "browser outside Power BI Desktop" && /chrome\.exe/.test(x.chain)), "the refusal is logged with the process");
  r = await send("/health", { headers: PAGE, owner: 301 });
  eq(r.status, 403, "another app's embedded browser (WebView2 outside Power BI) is refused");
  r = await send("/health", { headers: PAGE, owner: 401 });
  eq(r.status, 200, "Power BI Desktop's browser whose parent has gone (chain stops at msedgewebview2): its --webview-exe-name says PBIDesktop.exe");
  r = await send("/health", { headers: PAGE, owner: 402 });
  eq(r.status, 200, "... or, without that flag, its user data folder is Power BI Desktop's");
  r = await send("/health", { headers: PAGE, owner: 501 });
  eq(r.status, 403, "a WebView2 that names another program is refused (even with a look-alike data folder)");
  r = await send("/health", { headers: PAGE, owner: 502 });
  eq(r.status, 403, "a WebView2 that names no host program is refused");

  // a page with its own origin: refused before any process lookup, no CORS header
  const whoBefore = whoRuns, netBefore = netstatRuns;
  r = await send("/health", { headers: { ...PAGE, Origin: "https://evil.example" }, owner: 101 });
  eq(r.status, 403, "a page from another site is refused");
  eq(r.headers["access-control-allow-origin"], undefined, "no CORS header for it");
  r = await send("/api/query", { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
  eq(r.status, 403, "its preflight is refused");
  eq(r.headers["access-control-allow-origin"], undefined, "preflight gives no CORS header");
  eq(whoRuns, whoBefore, "no process lookup for a refused origin");
  eq(netstatRuns, netBefore, "no netstat for a refused origin");

  // no-cors GET (an <img> tag): no Origin, but Sec-Fetch-* gives the browser away
  r = await send("/health", { headers: { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" }, owner: 201 });
  eq(r.status, 403, "an <img> request from a page is refused");

  // DNS rebinding: the page's own host name pointed at 127.0.0.1
  r = await send("/health", { headers: { Host: `rebind.evil.example:${BRIDGE_PORT}` }, owner: 101 });
  eq(r.status, 403, "a request with a foreign Host is refused (DNS rebinding)");
  ok(refusals.some(x => x.reason === "host not allowed"), "logged as host not allowed");

  // programs on this PC (keeper, scripts, e2e-test): no browser headers
  r = await send("/health", { owner: 999 });
  eq(r.status, 200, "a program on this PC (no browser headers) is answered");
  const nodeFetch = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/health`);   // Node's fetch sends Sec-Fetch-Mode only
  eq(nodeFetch.status, 200, "Node's fetch (the keeper, e2e-test.js) is answered");

  // a preflight from the visual gets CORS headers (the request after it is checked in full)
  r = await send("/api/query", { method: "OPTIONS", headers: { Origin: "null", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } });
  eq(r.status, 204, "visual's preflight answered");
  eq(r.headers["access-control-allow-origin"], "null", "preflight allows the visual's origin");
  ok(!/X-AskMyModel-Key/i.test(r.headers["access-control-allow-headers"] || ""), "desktop CORS doesn't advertise Service headers");
  eq(r.headers["access-control-allow-private-network"], undefined, "never opts in to private-network access for pages");

  // a client port number is reused by later connections: a snapshot taken before a connection opened must
  // not vouch for it. Snapshot 1 says EVERY port belongs to the visual; a page's connection opened after it
  // must be looked up in a new snapshot.
  everyPortIs = 101;
  r = await send("/health", { headers: PAGE, owner: 101 });
  eq(r.status, 200, "(snapshot that maps every port to the visual)");
  everyPortIs = 0;
  r = await send("/health", { headers: PAGE, owner: 201 });
  eq(r.status, 403, "each connection is looked up in a snapshot taken after it opened");

  // a flood of page requests shares netstat runs instead of one each
  const n0 = netstatRuns;
  const flood = await Promise.all(Array.from({ length: 40 }, () => send("/health", { headers: PAGE, owner: 201 })));
  ok(flood.every(x => x.status === 403), "every flooded request is refused");
  ok(netstatRuns - n0 <= 6, `40 requests share netstat snapshots (ran ${netstatRuns - n0})`);

  // the lookup can't run: refused (fails closed), not let through
  netstatFails = true;
  r = await send("/health", { headers: PAGE, owner: 101 });
  eq(r.status, 503, "a browser request is refused when the caller can't be checked");
  netstatFails = false;

  // not Windows (or no socket info): browser requests can't be verified and are refused
  Object.defineProperty(process, "platform", { value: "linux" });
  r = await send("/health", { headers: PAGE, owner: 101 });
  eq(r.status, 403, "unverifiable caller is refused");
  ok(refusals.some(x => x.reason === "caller not verifiable"), "logged as not verifiable");

  server.close();
  console.log(`local-guard.test.js: ${checks} checks passed`);
}
main().catch(e => { console.error(e); process.exit(1); });
