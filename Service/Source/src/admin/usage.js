"use strict";
// Usage history (2.2.29, the owner's change of 27 Nov 2026): who used the assistant on which day, and how their
// questions ended. One small file a day beside the bridge's log, <log folder>\usage\YYYY-MM-DD.json (the day is the
// UTC day), read by the Server Panel's Users page through /api/admin/usage (admin key, from the server itself).
//
// What a day's file holds, per sign-in name (the name the log already shows: user.upn || user.name):
//   signIns, questions, answered, notAnswered, failed, other, totalMs (answer time, added up), first, last (ISO times).
// COUNTS AND TIMES ONLY. Never a question, an answer, a figure name, a report name or any data: nothing of a reply is
// kept but which of four ways it ended (outcomeOf below), and the file is rebuilt from those numbers alone.
//
// How it is kept:
//   - today's record lives in memory; a change is written a few seconds later (several changes are one write), to a
//     temporary file that then takes the day file's place, so a stop in the middle never leaves half a file;
//   - the day's file is read again at the first use after a start, so a restart keeps the day's counts;
//   - files older than 400 days are removed (looked at once a day);
//   - only the running bridge reads or writes the folder (the same rule as logger.js); tests that load the bridge's
//     modules keep their counts in memory, unless a test names its own folder (_setDir);
//   - nothing here may break a question: every failure is swallowed (and said once a day in the log).
const fs = require("fs");
const path = require("path");
const { BRIDGE_DIR } = require("../config/config");
const { LOG_FILE, log } = require("../logging/logger");

const KEEP_DAYS = 400;          // a day's file is removed after this many days
const MAX_RANGE_DAYS = 400;     // the most days one summary may cover
const DEFAULT_DAYS = 30;        // a summary without dates: the last 30 days, today included
const SAVE_AFTER_MS = 3000;     // a change is written this long after it happened
const OUTCOMES = ["answered", "notAnswered", "failed", "other"];
const COUNTS = ["signIns", "questions", ...OUTCOMES, "totalMs"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DAY_MS = 24 * 60 * 60 * 1000;

let dir = path.join(path.dirname(LOG_FILE), "usage");
let forced = false;             // a test named the folder (_setDir): it is read and written there
let clock = () => Date.now();   // (tests move the day with _setClock)
let today = null;               // { date, users: Map(sign-in name -> record) }
let dirty = false, timer = null, sweptOn = "", warnedOn = "";

const runningBridge = () => Boolean(require.main && require.main.filename === path.join(BRIDGE_DIR, "server.js"));
const onDisk = () => forced || runningBridge();
const fileOf = date => path.join(dir, `${date}.json`);
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);
const shift = (date, days) => dayOf(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS);
// (a real calendar day: "2026-02-30" is not one, though Date would read it as 2 March)
const validDay = v => typeof v === "string" && DAY.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && dayOf(Date.parse(`${v}T00:00:00Z`)) === v;

// Said once a day at most: a folder that can't be written must not fill the log (or stop a question).
function warn(e) {
  try {
    const date = dayOf(clock());
    if (warnedOn === date) return;
    warnedOn = date;
    log("usage", "usage_not_saved", { problem: String((e && (e.code || e.message)) || e).slice(0, 120) });
  } catch { /* nothing more to do */ }
}

// The sign-in name a count belongs to: a viewer ({ upn, name }, as user-auth.js keeps it) or the name itself.
function nameOf(user) {
  const raw = user && typeof user === "object" ? user.upn || user.name : user;
  return String(raw || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || "unknown";
}
const blank = () => ({ signIns: 0, questions: 0, answered: 0, notAnswered: 0, failed: 0, other: 0, totalMs: 0, first: null, last: null });
const whole = v => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const time = v => (typeof v === "string" && ISO_TIME.test(v) ? v : null);
// A record as read from a file: only the documented keys, as whole numbers and ISO times. Anything else a file may
// hold (edited by hand, damaged) is left behind, so it never reaches the summary or the next write.
function clean(r) {
  const out = blank();
  if (r && typeof r === "object") { for (const k of COUNTS) out[k] = whole(r[k]); out.first = time(r.first); out.last = time(r.last); }
  return out;
}

function readDay(date) {
  const users = new Map();
  if (!onDisk()) return users;
  try {
    const saved = JSON.parse(fs.readFileSync(fileOf(date), "utf8"));
    if (saved && saved.users && typeof saved.users === "object" && !Array.isArray(saved.users)) {
      for (const [name, r] of Object.entries(saved.users)) users.set(nameOf(name), clean(r));
    }
  } catch (e) { if (!e || e.code !== "ENOENT") warn(e); }   // (no file: nobody used it that day)
  return users;
}

// Today's record to its file, now: the whole day again each time (a few hundred bytes a user), temporary file first.
// Mode 0600 / 0700 where the system has such modes (Linux; Windows keeps the folder's own permissions).
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!dirty || !today || !onDisk()) return;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = fileOf(today.date), tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, date: today.date, users: Object.fromEntries(today.users) }), { mode: 0o600 });
    fs.renameSync(tmp, file);
    dirty = false;
  } catch (e) { warn(e); }   // (still dirty: the next change tries again)
}
function saveSoon() {
  dirty = true;
  if (timer || !onDisk()) return;
  timer = setTimeout(() => { timer = null; flush(); }, SAVE_AFTER_MS);
  if (timer.unref) timer.unref();   // (a waiting write never keeps the process alive; the exit flush writes it)
}

// Day files older than KEEP_DAYS are removed. Only files named like a day file: nothing else in the folder is touched.
function sweep(date) {
  if (!onDisk()) return;
  try {
    const oldest = shift(date, -KEEP_DAYS);
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(DAY_FILE);
      if (m && m[1] < oldest) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* tried again tomorrow */ } }
    }
  } catch (e) { if (!e || e.code !== "ENOENT") warn(e); }
}

// Today's record (UTC day of `at`). At the first use after a start it is read from its file; when the day changes,
// the day that ended is written first and a new one starts. Old files are looked for here, once a day.
function day(at) {
  const date = dayOf(at);
  if (!today || today.date !== date) {
    flush();
    today = { date, users: readDay(date) };
    dirty = false;
  }
  if (sweptOn !== date) { sweptOn = date; sweep(date); }
  return today;
}
function entry(at, user) {
  const d = day(at), name = nameOf(user);
  let r = d.users.get(name);
  if (!r) { r = blank(); d.users.set(name, r); }
  const iso = new Date(at).toISOString();
  if (!r.first || iso < r.first) r.first = iso;
  if (!r.last || iso > r.last) r.last = iso;
  return r;
}

// A viewer signed in (user-auth.js, where it logs "signed_in").
function noteSignIn(user) {
  try { entry(clock(), user).signIns++; saveSoon(); } catch (e) { warn(e); }
}
// A question's reply was sent: how it ended (one of OUTCOMES; anything else counts as "other") and how long it took.
function noteQuestion(user, outcome, ms) {
  try {
    const r = entry(clock(), user);
    r.questions++;
    r[OUTCOMES.includes(outcome) ? outcome : "other"]++;
    r.totalMs += whole(Math.round(Number(ms)));
    saveSoon();
  } catch (e) { warn(e); }
}

// How a reply ended, from the reply the visual gets (server.js handleQuery; the modes it really sends):
//   failed       mode "error" (any kind: Power BI or the AI unavailable, timeout, too busy, a bad request), a body
//                with only an "error" text, or no body at all (the visual left, the request ended without a reply);
//   answered     mode "summary" (key takeaways), and mode "dynamic-dax" that carries a result: rows (the answer of a
//                query, a list of members, "no data in that period" with its 0 rows) or a worked-out answer with its
//                details / chart (targets in goals.js, month by month);
//   notAnswered  mode "clarify" (asked back), mode "unsupported" (can't be answered here), and a name that is not in
//                the report's data. That last one is sent as mode "dynamic-dax" with nothing but its words (no rows,
//                no details, no chart; the log calls it "not_found"), which is how it is told from an answer here;
//   other        mode "general": greetings, thanks, what the assistant is, a message that is not about the report
//                (kind "off_topic"), and the bridge's own explanations (an Ask My Model term, the figures on a subject,
//                what the report holds). They share one mode and one shape, so they are counted together;
//                any mode not known here is "other" too.
// Only the reply's mode, kind and which parts it has are looked at: never its words or its numbers.
const NOT_ANSWERED = new Set(["clarify", "unsupported", "not_found"]);
const ANSWERED = new Set(["summary", "members", "month_by_month", "goal"]);   // (the last three: names the log uses, should a reply ever carry them)
const carriesResult = b => typeof b.rowCount === "number" || Array.isArray(b.data) || Array.isArray(b.details) || "chart" in b;
function outcomeOf(body) {
  try {
    if (!body || typeof body !== "object") return "failed";
    const mode = typeof body.mode === "string" ? body.mode : "";
    if (mode === "error" || body.kind === "error") return "failed";
    if (!mode) return typeof body.error === "string" ? "failed" : "other";
    if (NOT_ANSWERED.has(mode) || body.kind === "not_found") return "notAnswered";
    if (mode === "dynamic-dax") return carriesResult(body) ? "answered" : "notAnswered";
    if (ANSWERED.has(mode)) return "answered";
    return "other";
  } catch { return "other"; }
}

// Counts one question for `user` when its reply is sent on `res`: once, whatever the question code does afterwards.
// Every reply to a question is sent with res.json (server.js has no other way), so that is what is watched; a
// request that closes before any reply (the visual left, the connection dropped) is counted as failed.
// Called before the question code runs, so the time is the whole wait.
function countReply(res, user) {
  try {
    const started = Date.now(), who = nameOf(user);
    let counted = false;
    const count = (outcome, kind) => { if (counted) return; counted = true; const ms = Date.now() - started; noteQuestion(who, outcome, ms); require("./pulse").noteAnswer(ms, outcome === "failed" ? (/^[a-z_]{1,40}$/.test(kind || "") ? kind : "other") : null); };
    const send = res.json.bind(res);
    res.json = body => { count(outcomeOf(body), body?.kind); return send(body); };
    res.on("close", () => count("failed", "left_before_the_answer"));   // (after a reply this does nothing: it was counted when it was sent)
  } catch (e) { warn(e); }
}

// ---------------------------------------------------------------- the summary the Users page shows
const sum = rows => {
  const t = { users: rows.length };
  for (const k of COUNTS) t[k] = rows.reduce((n, r) => n + r[k], 0);
  return t;
};
const byUse = (a, b) => b.questions - a.questions || b.signIns - a.signIns || (a.user < b.user ? -1 : a.user > b.user ? 1 : 0);

// { from, to } as YYYY-MM-DD (both optional: the last 30 days), at most 400 days. Returns { error } for dates that
// can't be used, else { from, to, days: [{ date, users, totals }], users (all days together, most questions first),
// totals }. Days nobody used the assistant are left out.
function summary({ from, to } = {}) {
  const given = v => v !== undefined && v !== null && v !== "";
  for (const v of [from, to]) if (given(v) && !validDay(v)) return { error: "Give the dates as YYYY-MM-DD, for example 2026-11-27." };
  const now = clock();
  const end = given(to) ? to : dayOf(now);
  const start = given(from) ? from : shift(end, -(DEFAULT_DAYS - 1));
  if (start > end) return { error: "The first date is after the last one." };
  if ((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS + 1 > MAX_RANGE_DAYS) return { error: `At most ${MAX_RANGE_DAYS} days at a time.` };

  const current = day(now);   // (today's counts are the ones in memory: its file may be a few seconds behind)
  const dates = new Set();
  if (onDisk()) {
    try { for (const f of fs.readdirSync(dir)) { const m = f.match(DAY_FILE); if (m && m[1] >= start && m[1] <= end) dates.add(m[1]); } }
    catch (e) { if (!e || e.code !== "ENOENT") warn(e); }
  }
  if (current.date >= start && current.date <= end) dates.add(current.date);

  const days = [], all = new Map();
  for (const date of [...dates].sort()) {
    const users = date === current.date ? current.users : readDay(date);
    if (!users.size) continue;
    const rows = [...users].map(([user, r]) => ({ user, ...r })).sort(byUse);
    days.push({ date, users: rows, totals: sum(rows) });
    for (const r of rows) {
      let a = all.get(r.user);
      if (!a) { a = { user: r.user, ...blank(), activeDays: 0 }; all.set(r.user, a); }
      for (const k of COUNTS) a[k] += r[k];
      if (r.first && (!a.first || r.first < a.first)) a.first = r.first;
      if (r.last && (!a.last || r.last > a.last)) a.last = r.last;
      a.activeDays++;
    }
  }
  const users = [...all.values()].sort(byUse);
  return { from: start, to: end, days, users, totals: sum(users) };
}

// (17 Dec 2026) one person's counts today (the panel's "Signed in now": what each signed-in person did today). The same
// counts and times as the day's file, nothing more; null when they asked nothing today.
// (2.2.53) everyone's counts for today together, for the panel's Home page: numbers only
function todayTotals() {
  const t = { people: 0, questions: 0, answered: 0, notAnswered: 0, failed: 0 };
  try { for (const r of day(clock()).users.values()) { if (r.questions) t.people++; for (const k of ["questions", "answered", "notAnswered", "failed"]) t[k] += r[k] || 0; } return t; }
  catch (e) { warn(e); return null; }
}
function todayOf(user) {
  try {
    const r = day(clock()).users.get(nameOf(user));
    return r ? { questions: r.questions, answered: r.answered, notAnswered: r.notAnswered, failed: r.failed, last: r.last || null } : null;
  } catch (e) { warn(e); return null; }
}
module.exports = {
  KEEP_DAYS, MAX_RANGE_DAYS, OUTCOMES, noteSignIn, noteQuestion, todayOf, todayTotals, outcomeOf, countReply, summary, flush,
  // for tests: write now; use this folder (what is in memory is dropped, as a restart would); set the clock
  _flush: flush,
  _setDir: d => { if (timer) { clearTimeout(timer); timer = null; } dir = String(d); forced = true; today = null; dirty = false; sweptOn = ""; warnedOn = ""; },
  _setClock: fn => { clock = typeof fn === "function" ? fn : () => Date.now(); },
  _dir: () => dir
};
