"use strict";
// Runs DAX on the open Power BI Desktop model through query-dax.ps1, and checks every query is read-only.
// Service test mode (ASKMYMODEL_MODE=service in .env): queries go to the published report instead (powerbi-service.js),
// always as the signed-in viewer who asked (never as the PC's az login account, 1.24).
const { spawn } = require("child_process");
const { BRIDGE_DIR, CONFIG, DAX_SCRIPT } = require("../config/config");
const { act, CONTEXT } = require("./state");
const { BridgeError } = require("../logging/logger");
const { runRest } = require("./powerbi-service");
const userAuth = require("../auth/user-auth");

// ---------------------------------------------------------------- DAX runner
// metadata: true only for the bridge's own reads of the model structure (INFO.VIEW.*); every other query
// is checked by validateDaxSafety first, whoever built it.
function executeDax(dax, { signal, timeoutMs = CONFIG.daxTimeoutMs, maxRows = CONFIG.maxRows, port = act().port, metadata = false } = {}) {
  const unsafe = validateDaxSafety(dax, { metadata });
  if (unsafe) return Promise.reject(new BridgeError("unsafe_query", "The bridge stopped a query that was not a plain read.", 400, unsafe));
  if (CONFIG.service) {
    const store = CONTEXT.getStore();
    // Every query runs as the viewer who asked (their own token), on the model their report's Report link
    // resolved to (store.state.target, service-models.js). Nothing runs outside a viewer's request: no
    // background read as the server's account, no default model (1.24).
    const target = store?.state?.target || null;
    if (!store?.question || !store.session) return Promise.reject(new BridgeError("sign_in", "Please sign in with your Microsoft account to ask questions.", 401, "query outside a signed-in viewer's request refused"));
    return userAuth.tokenFor(store.session).then(userToken => runRest(dax, { signal, timeoutMs, maxRows, userToken, session: store.session, target }));
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new BridgeError("cancelled", "Request cancelled before DAX execution.", 499));
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", DAX_SCRIPT],
      { cwd: BRIDGE_DIR, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "", done = false, timedOut = false, tooBig = false;
    const finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", onAbort); fn(value); };
    const kill = () => { try { child.kill(); } catch { /* already exited */ } };
    const onAbort = () => { kill(); finish(reject, new BridgeError("cancelled", "Request cancelled during DAX execution.", 499)); };
    signal?.addEventListener("abort", onAbort, { once: true });
    // Power BI cancels the query itself at timeoutMs (connection Timeout); this is only a safety net.
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs + 10000);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", c => { stdout += c; if (stdout.length > 8 * 1024 * 1024) { tooBig = true; kill(); } });
    child.stderr.on("data", c => { stderr += c; if (stderr.length > 64 * 1024) stderr = stderr.slice(-64 * 1024); });
    child.on("error", e => finish(reject, new BridgeError("runner_failed", `Could not start PowerShell: ${e.message}`, 500)));
    child.on("close", code => {
      if (timedOut) return finish(reject, new BridgeError("dax_timeout", `This calculation took longer than ${Math.round(timeoutMs / 1000)} seconds in the report's model. Try a shorter period with the Period buttons (e.g. the latest month), or narrow it down (e.g. "for one area").`, 504));
      if (tooBig) return finish(reject, new BridgeError("runner_failed", "DAX result exceeded the 8 MB safety limit.", 502));
      if (code !== 0) {
        let info = null;
        try { info = JSON.parse(stderr.trim().split(/\r?\n/).pop()); } catch { /* plain text error */ }
        const message = info?.message || stderr.trim() || stdout.trim() || `PowerShell exited with code ${code}`;
        if (code === 2) return finish(reject, new BridgeError("powerbi_unavailable", "Power BI Desktop is not reachable. Open the report in Power BI Desktop and try again.", 503, message));
        if (code === 3) return finish(reject, new BridgeError("model_query_error", "Power BI could not run the query for this question. Try rephrasing it, or name the measure and breakdown (e.g. \"sales by route\").", 502, message));
        if (code === 4) return finish(reject, new BridgeError("dax_timeout", `This calculation took longer than ${Math.round(timeoutMs / 1000)} seconds in the report's model. Try a shorter period with the Period buttons (e.g. the latest month), or narrow it down (e.g. "for one area").`, 504, message));
        if (code === 5) return finish(reject, new BridgeError("dax_too_heavy", "This calculation needs more memory than Power BI Desktop has available. Try a shorter period with the Period buttons (e.g. the latest month), or narrow it down (e.g. \"for one area\").", 507, message));
        return finish(reject, new BridgeError("runner_failed", "The DAX runner failed.", 502, message));
      }
      try {
        const out = JSON.parse(stdout.trim());
        if (!out.ok || !Array.isArray(out.rows)) throw new Error("unexpected runner output");
        finish(resolve, out);
      } catch (e) { finish(reject, new BridgeError("runner_failed", "The DAX runner returned invalid output.", 502, (stderr || stdout).slice(0, 500))); }
    });
    child.stdin.on("error", () => { /* reported via close */ });
    child.stdin.end(JSON.stringify({ dax, maxRows, timeoutSeconds: Math.max(5, Math.floor(timeoutMs / 1000)), ...(port ? { port } : {}) }));
  });
}

// The query's code with text, quoted table names and [names] blanked out, read left to right in one pass so
// a quote inside a comment (or a comment marker inside a name) cannot hide anything. null = a comment or an
// unclosed quote was found (the bridge never writes either).
function codeOnly(dax) {
  let out = "", i = 0;
  while (i < dax.length) {
    const c = dax[i], two = dax.slice(i, i + 2);
    if (two === "//" || two === "--" || two === "/*") return null;
    if (c === '"' || c === "'") {
      let j = i + 1;
      for (;;) {
        if (j >= dax.length) return null;
        if (dax[j] === c) { if (dax[j + 1] === c) { j += 2; continue; } break; }
        j++;
      }
      out += " "; i = j + 1; continue;
    }
    if (c === "[") {
      let j = i + 1;
      for (;;) {
        if (j >= dax.length) return null;
        if (dax[j] === "]") { if (dax[j + 1] === "]") { j += 2; continue; } break; }
        j++;
      }
      out += " "; i = j + 1; continue;
    }
    out += c; i++;
  }
  return out;
}
// (2.2.53) Every function the bridge's own queries use. A query is built by code from the model's own names, so a function
// outside this list can only have come from somewhere it must not: the query is stopped, whatever put it there. (Before,
// only named bad words were blocked: a new or unusual function would have passed.) A builder that needs another function
// adds it here; the tests run every builder through this check.
const DAX_FUNCTIONS = new Set(("ABS ADDCOLUMNS ALL ALLSELECTED AND AVERAGE AVERAGEX BLANK CALCULATE CALCULATETABLE COALESCE CONCATENATEX CONTAINSSTRING " +
  "COUNT COUNTROWS CROSSJOIN DATE DATEADD DATESBETWEEN DISTINCT DISTINCTCOUNT DIVIDE EDATE EOMONTH EXCEPT FALSE FILTER FIRSTNONBLANK FORMAT IF INT " +
  "INTERSECT ISBLANK KEEPFILTERS LASTNONBLANK LEFT LEN LOWER MAX MAXX MIN MINX MONTH NOT OR QUARTER RANKX REMOVEFILTERS ROUND ROW SELECTCOLUMNS SUM " +
  "SUMMARIZE SUMMARIZECOLUMNS SUMX SWITCH TODAY TOPN TREATAS TRIM TRUE UNION UPPER VALUES WEEKDAY WEEKNUM YEAR").split(" "));
const DAX_WORDS = new Set(["IN", "RETURN", "BY", "VAR", "EVALUATE"]);   // words that may stand before a bracket and are no function
function validateDaxSafety(dax, { metadata = false } = {}) {
  dax = String(dax || "");
  if (!/^EVALUATE\b/i.test(dax)) return "Query must start with EVALUATE.";
  if (dax.length > 200000) return "Query exceeds 200,000 characters.";
  if (dax.includes("\u0000")) return "Query contains a null character.";
  const code = codeOnly(dax);
  if (code === null) return "Comments and unclosed quotes are not allowed.";
  if (code.includes(";")) return "Multiple statements are not allowed.";
  if (/\b(CREATE|ALTER|DROP|DELETE|INSERT|BACKUP|RESTORE|SHUTDOWN|CALL|EXECUTE|DEFINE)\b/i.test(code)) return "Query contains a blocked keyword.";
  // one query, its brackets closed in order (a name that broke out of its quotes would leave them uneven)
  if ((code.match(/\bEVALUATE\b/gi) || []).length !== 1) return "Only one EVALUATE is allowed.";
  // (never a whole table as it is, nor a table and columns by another name: always a function over them)
  if (!/^EVALUATE\s*(?:VAR\b|[A-Za-z_][A-Za-z0-9_.]*\s*\()/i.test(code)) return "The query must start from a function.";
  const open = [];
  for (const ch of code) {
    if (ch === "(" || ch === "{") open.push(ch);
    else if ((ch === ")" && open.pop() !== "(") || (ch === "}" && open.pop() !== "{")) return "The query's brackets do not match.";
  }
  if (open.length) return "The query's brackets do not match.";
  if (!metadata) for (const [, f] of code.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g)) {
    if (!DAX_FUNCTIONS.has(f.toUpperCase()) && !DAX_WORDS.has(f.toUpperCase())) return `The query uses ${f.slice(0, 40)}, which the bridge's own queries never use.`;
  }
  if (!metadata && /\b(INFO\.|COLUMNSTATISTICS\s*\(|SYSTEMRESTRICTED|CUSTOMDATA\s*\()/i.test(code)) return "Query attempts to read restricted metadata.";
  return null;
}

// Whose data a remembered query result is: with per-user sign-in, results read for one viewer (who may see
// fewer rows under row-level security) are never reused for another.
function queryScope() {
  if (!CONFIG.service) return "";
  const store = CONTEXT.getStore();
  const user = store?.question ? userAuth.userOf(store.session) : null;
  // (tenant + account object id: user-auth.js; a request without a signed-in viewer shares nothing with anyone)
  return user ? `${user.key}\u0002` : `nobody-${Math.random()}\u0002`;
}

module.exports = { executeDax, queryScope, validateDaxSafety };
