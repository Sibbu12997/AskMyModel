"use strict";
// Which program on this PC sent a request to the desktop bridge (Windows only).
// The client end of the request's TCP connection belongs to a process; walking up its parents finds the
// Power BI Desktop (PBIDesktop.exe) that owns the visual's browser process, if there is one:
//   connection -> netstat (owning process id) -> who-asked.ps1 (parent chain) -> PBIDesktop.exe?
// Used for two things:
//  - security (local-guard.js): a request made by a web page is only accepted from Power BI Desktop's own
//    browser process, never from Chrome, Edge or another app's embedded browser;
//  - routing (reports.js): a question is answered from the report window it was asked in.
const { execFile, spawn } = require("child_process");
const { CONFIG, WHO_SCRIPT, BRIDGE_DIR } = require("../config/config");
const { log } = require("../logging/logger");

// ---------------------------------------------------------------- connection -> process
// One netstat snapshot lists every connection open when it was taken, so concurrent requests share one
// (a page flooding the bridge can't start a netstat per request). A snapshot only answers for a connection
// that was already open when it was taken: a client port number is reused by later connections.
let snap = { at: 0, map: new Map(), ok: false };
let running = null;   // { started, promise }
function takeSnapshot() {
  const started = Date.now();
  const promise = new Promise(resolve => {
    execFile("netstat", ["-ano", "-p", "TCP"], { windowsHide: true, timeout: 6000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      const map = new Map();
      if (!err && stdout) {
        for (const line of stdout.split(/\r?\n/)) {
          const m = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+:(\d+)\s+\S+\s+(\d+)\s*$/i);
          if (m && Number(m[2]) === CONFIG.port) map.set(Number(m[1]), Number(m[3]));
        }
      }
      snap = { at: started, map, ok: !err && Boolean(stdout) };
      running = null;
      resolve(snap);
    });
  });
  running = { started, promise };
  return promise;
}
async function snapshotSince(t) {
  for (let i = 0; i < 3; i++) {
    if (snap.at >= t) return snap;
    if (running && running.started >= t) return running.promise;
    if (running) { await running.promise; continue; }
    return takeSnapshot();
  }
  return running ? running.promise : takeSnapshot();
}
async function clientProcessId(socket) {
  const s = await snapshotSince(socket.__askmymodelSeenAt || Date.now());
  if (!s.ok) throw new Error("netstat failed");
  return s.map.get(socket.remotePort) || 0;
}

// ---------------------------------------------------------------- process -> Power BI Desktop?
function whoAsked(pid) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", WHO_SCRIPT, "-ProcessId", String(pid)],
      { cwd: BRIDGE_DIR, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } reject(new Error("who-asked.ps1 timed out")); }, 10000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", c => { out += c; });
    child.on("error", e => { clearTimeout(timer); reject(e); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`who-asked.ps1 exited with ${code}`));
      try { resolve(JSON.parse(out.trim() || "{}")); } catch (e) { reject(e); }
    });
  });
}
// The chain ends at PBIDesktop.exe (or PBIDesktopRS.exe) only when the process runs inside Power BI Desktop.
const endsInPowerBi = chain => /(^|< )PBIDesktop[\w.]*\(\d+\)$/i.test(String(chain || ""));
// Or: the request comes from a WebView2 browser whose own command line names Power BI Desktop as its host
// (--webview-exe-name=PBIDesktop.exe, else Power BI Desktop's --user-data-dir). The browser process can outlive
// the process that started it; its parent chain then stops at msedgewebview2.exe and never reaches
// PBIDesktop.exe, though it still serves the report's visuals. Another app's WebView2 names that app instead.
const POWER_BI_EXE = /^PBIDesktop(RS)?\.exe$/i;
const POWER_BI_DATA = /[\\/](Power BI Desktop( for Power BI Report Server)?|Microsoft\.MicrosoftPowerBIDesktop_[^\\/]+)[\\/]/i;
function powerBiWebView(chain, exe, data) {
  if (!/^msedgewebview2\.exe\(\d+\)/i.test(String(chain || ""))) return false;
  if (exe) return POWER_BI_EXE.test(String(exe));
  return POWER_BI_DATA.test(String(data || ""));
}

const BY_PID = new Map();    // client process id -> { desktopPid, chain, fromPowerBi, at, open }
let TEST_CALLER = null;      // tests only: (req) => { fromPowerBi, desktopPid, chain }
let openCount = () => -1;    // how many reports are open (reports.js sets it)

// Who sent this request: { pid, desktopPid (0 = not known, e.g. Desktops sharing a browser), chain, fromPowerBi }.
// Kept per connection (a kept-alive connection belongs to one process) and per process for a minute;
// re-checked when the number of open reports changes (a new Desktop could share a browser process).
async function callerInfo(req, rid = "-") {
  if (TEST_CALLER) return TEST_CALLER(req);
  const openReports = openCount();
  const socket = req.socket;
  if (process.platform !== "win32" || !socket) return { pid: 0, desktopPid: 0, chain: "", fromPowerBi: false, unverifiable: true };
  if (socket.__askmymodelCaller && socket.__askmymodelCaller.open === openReports) return socket.__askmymodelCaller;
  const pid = await clientProcessId(socket);
  if (!pid) return { pid: 0, desktopPid: 0, chain: "", fromPowerBi: false };
  let hit = BY_PID.get(pid);
  if (!hit || Date.now() - hit.at > 60 * 1000 || hit.open !== openReports) {
    const out = await whoAsked(pid);
    hit = { pid, desktopPid: out.shared ? 0 : Number(out.desktopPid) || 0, chain: String(out.chain || ""), at: Date.now(), open: openReports };
    hit.webview = out.webviewExe ? String(out.webviewExe) : "";
    hit.fromPowerBi = endsInPowerBi(hit.chain) || powerBiWebView(hit.chain, out.webviewExe, out.webviewData);
    if (BY_PID.size > 200) BY_PID.clear();   // browser processes come and go over days
    BY_PID.set(pid, hit);
    log(rid, "caller_identified", { clientPid: pid, desktopPid: hit.desktopPid, chain: hit.chain, fromPowerBi: hit.fromPowerBi, webview: hit.webview || "-",
      ...(out.webviewData && !hit.webview ? { webviewData: String(out.webviewData).slice(0, 160) } : {}), desktops: out.desktops ?? "-", withOwnBrowser: out.desktopsWithOwnBrowser ?? "-", shared: out.shared ?? "-" });
  }
  socket.__askmymodelCaller = hit;
  return hit;
}

module.exports = { callerInfo, endsInPowerBi, setOpenCount: fn => { openCount = fn; } };
Object.defineProperty(module.exports, "TEST_CALLER", { enumerable: true, get: () => TEST_CALLER, set: v => { TEST_CALLER = v; } });
