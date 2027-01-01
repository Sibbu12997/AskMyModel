"use strict";
// Logging to the console and logs/bridge.log, and the typed error every failure is reported with.
const path = require("path");
const fs = require("fs");
const { BRIDGE_DIR, CONFIG, LOG_DIR } = require("../config/config");

// ---------------------------------------------------------------- logging (console + logs/bridge.log)
const LOG_FILE = path.join(LOG_DIR, "bridge.log");
try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); } catch { /* logging to console only */ }
const { rotate } = require("./log-rotate");

// What a question's log lines may hold. "full": the question, plans and DAX as they are (the default on a
// Desktop bridge, used by its own author). "redacted": the question's words become their length and a short
// fingerprint, and text values inside plans and DAX (member names such as an area or a customer) become <v>;
// the shape of the work, timings and errors stay. The default for the Service bridge, which many viewers use.
// ASKMYMODEL_LOG_CONTENT=full|redacted overrides it (config.js).
const REDACT = CONFIG.logContent === "redacted";
const TEXT_KEYS = new Set(["question", "readAs", "planQuestion", "word", "typed", "text", "phrase"]);
// a raw count or total of the model's own table or column ("COUNTROWS('Fact_Sales')", "SUM(Fact_Sales[litres])")
const rawCount = (x, known) => {
  const m = String(x).match(/^(?:COUNTROWS|DISTINCTCOUNT|SUM|AVERAGE|MIN|MAX|COUNT)\(\s*'?([^'()\[\]]+)'?(\[[^\[\]]+\])?\s*\)$/);
  return Boolean(m) && known.has(`${m[1]}${m[2] || ""}`.toLowerCase());
};
// (2.2.59, full review 24 Dec 2026: a plain hash of a question can be guessed with a word list) keyed with a key made at each start and
// kept nowhere: the same question has the same code until the service restarts
const CODE_KEY = require("crypto").randomBytes(32);
const fingerprint = t => require("crypto").createHmac("sha256", CODE_KEY).update(String(t)).digest("hex").slice(0, 8);
// Plans: (2.2.52, two reviews) written anew from the keys a plan can have, so nothing the AI added of its own is logged:
// names only when the report has them, the plan's fixed words (operators, directions, kinds), the numbers that say how a
// list is cut; every value a question named (texts and numbers) becomes <v> / <n>, the AI's own free text goes.
const PLAN_WORDS = new Set(["data", "general", "unsupported", "=", "in", "<>", "not in", ">", ">=", "<", "<=", "between", "contains", "zeroorblank", "blank",
  "share", "running", "moving", "rank", "ratio", "variance", "pareto", "asc", "desc", "first", "last", "range", "year", "month"]);
const PLAN_NAMES = new Set(["column", "field", "measure", "than", "by"]), PLAN_FIXED = new Set(["op", "direction", "type", "reset"]);
const PLAN_NUMBERS = new Set(["top", "window", "threshold"]), PLAN_VALUES = new Set(["value", "from", "to"]);
function redactPlan(json) {
  let plan;
  try { plan = JSON.parse(json); } catch { return "<plan>"; }
  // (18 Dec 2026) an AI answer cut off at its length cap is read as no plan ("null"): only an object is a plan
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return "<plan>";
  const known = knownNames();
  const hide = v => (Array.isArray(v) ? v.map(hide) : v && typeof v === "object" ? "<v>" : typeof v === "string" ? "<v>" : typeof v === "number" ? "<n>" : v);
  const name = x => (typeof x !== "string" ? "<v>" : !known || known.has(x.toLowerCase().replace(/'/g, "")) || rawCount(x, known) ? x : "<not in the model>");
  const word = x => (typeof x === "string" && PLAN_WORDS.has(x.toLowerCase()) ? x : "<v>");
  const number = x => (typeof x === "number" ? x : hide(x));
  const part = o => (!o || typeof o !== "object" ? word(o) : Object.fromEntries(Object.entries(o).filter(([k]) => PLAN_NAMES.has(k) || PLAN_FIXED.has(k) || PLAN_NUMBERS.has(k) || PLAN_VALUES.has(k))
    .map(([k, v]) => [k, PLAN_NAMES.has(k) ? name(v) : PLAN_FIXED.has(k) ? word(v) : PLAN_NUMBERS.has(k) ? number(v) : hide(v)])));
  const parts = x => (Array.isArray(x) ? x.map(part) : part(x)), names = x => (Array.isArray(x) ? x.map(name) : name(x));
  const out = {};
  for (const [k, v] of Object.entries(plan)) {
    if (v === null || v === undefined) continue;
    if (k === "measures" || k === "groupBy") out[k] = names(v);
    else if (k === "intent") out[k] = word(v);
    else if (k === "top") out[k] = number(v);
    else if (["filters", "having", "sort", "compare", "within", "datePoint", "calc"].includes(k)) out[k] = parts(v);
  }
  return JSON.stringify(out);
}
// DAX: text literals become "<v>" (the bridge's own column names such as "__m1" stay).
// (2.2.68, audit) and a number the question gave ("[__m1] > 7654321")
const redactDax = dax => String(dax).replace(/"(?:[^"]|"")*"/g, m => (/^"__\w*"$/.test(m) ? m : '"<v>"')).replace(/([<>=]\s*)-?\d+(?:\.\d+)?(?![\w(])/g, "$1<n>");
// (review, 21 Dec 2026) a list's member the question named, logged under these keys anywhere (calculations.js, planning.js):
// masked whatever its type (a string, a list of names, a number such as a route code)
// (2.2.52) and the figures an answer was worked out from (goals.js): real numbers of the report
const VALUE_KEYS = new Set(["value", "values", "member", "members", "baseValue", "target", "actual", "gap", "amount"]);
// the names of the report this work is for, lower case (empty when they can't be read: then every name is held back)
let NAMES = new WeakMap();
function knownNames() {
  try {
    const c = require("../powerbi/state").cat();
    let s = NAMES.get(c);
    if (!s) {
      s = new Set([...c.measures.map(m => m.name.toLowerCase()), ...c.columns.map(x => String(x.table).toLowerCase().replace(/'/g, "")), ...c.columns.map(x => `${x.table}[${x.name}]`.toLowerCase().replace(/'/g, "")), ...c.columns.map(x => x.name.toLowerCase())]);
      NAMES.set(c, s);
    }
    return s;
  } catch { return new Set(); }   // (2.2.53, audit: it let every name through) names that can't be read: all held back
}
function redactValue(k, v) {
  if (!REDACT) return v;
  if (VALUE_KEYS.has(k) && v !== null && v !== undefined && v !== "") return "<v>";
  if (typeof v !== "string") return v;
  if (TEXT_KEYS.has(k)) return `<${v.length} chars #${fingerprint(v)}>`;
  if (k === "plan") return redactPlan(v);
  if (k === "dax") return redactDax(v);
  if (k === "condition" || k === "aiReason") return `<${v.length} chars>`;
  if (k === "filters") return `<${v.split("; ").length} filter(s)>`;
  // (2.2.52: "why" a question was not read quotes its words, in quotes or brackets; "changes" names what was changed)
  if (k === "why" || k === "changes") return v.replace(/"[^"]*"/g, '"<v>"').replace(/\((?:[^()]|\([^()]*\))*\)/g, "(<v>)");
  // (2.2.68, audit) what was changed in a plan ("Sales Value, Riyadh -> Sales Value"): the report's own names and plain words of a plan only
  if (k === "change") { const known = knownNames(); return v.split(/(\s*(?:->|,|;|:)\s*)/).map((x, i) => (i % 2 || !x || known.has(x.toLowerCase().replace(/'/g, "")) || rawCount(x, known) || PLAN_WORDS.has(x.toLowerCase()) ? x : "<v>")).join(""); }
  if (k === "dropped") return `<${v.split("; ").length} item(s)>`;
  // error texts may quote what the question named ("Dubai" is not a usable number; Power BI's own messages)
  if (k === "error" || k === "hint" || k === "detail" || k === "reason") return v.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, m => (/^["']__\w*["']$/.test(m) ? m : `${m[0]}<v>${m[0]}`));
  return v;
}
let writes = 0;
// (2.2.53, audit: under load one line in five was written before an older one) one write at a time, in order, all the
// lines waiting at once; what is left is written when the process ends; a file that can't be written is said once
let waiting = [], writing = false, saidUnwritable = false;
function writeNext() {
  if (!waiting.length) { writing = false; return; }
  writing = true;
  const text = `${waiting.join("\n")}\n`; waiting = [];
  fs.appendFile(LOG_FILE, text, e => {
    if (e && !saidUnwritable) { saidUnwritable = true; console.error(`The log file can't be written (${e.code || e.message}).`); }
    writeNext();
  });
}
process.on("exit", () => { if (waiting.length) { try { fs.appendFileSync(LOG_FILE, `${waiting.join("\n")}\n`); } catch { /* nothing more to do */ } } });
function log(rid, stage, extra = {}) {
  // writing a log line never stops a question: a value the masking can't read is left out, not thrown
  const parts = Object.entries(extra).map(([k, raw]) => { let v; try { v = redactValue(k, raw); } catch { v = "<unreadable>"; } return `${k}=${typeof v === "string" ? JSON.stringify(v.length > 600 ? v.slice(0, 600) + "..." : v) : v}`; });
  const line = `${new Date().toISOString()} [${rid}] ${stage} ${parts.join(" ")}`.trim();
  // Under the keeper, the console goes to logs\bridge-console.log: the same lines are not written twice.
  if (!process.env.ASKMYMODEL_SUPERVISED) console.log(line);
  // Only the running bridge writes the log file (tests that load the modules do not).
  if (require.main && require.main.filename === path.join(BRIDGE_DIR, "server.js")) {
    if (writes++ % 500 === 0) rotate(LOG_FILE);
    waiting.push(line);
    if (!writing) writeNext();
  }
}

// Typed failures so the visual gets an honest, specific message.
class BridgeError extends Error {
  constructor(kind, message, status, detail) { super(message); this.kind = kind; this.status = status; this.detail = detail || ""; }
}

module.exports = { BridgeError, LOG_FILE, log, _redactValue: redactValue, _redacting: () => REDACT };
