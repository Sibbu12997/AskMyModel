"use strict";
// Relative periods in a question ("this month", "last week", "last 3 months", "this month vs last
// month", "month over month", "YTD") turned into exact date ranges by code, not by the AI.
//
// "This / current / latest / max" counts from the latest date that has data (the anchor), not from
// today's date: if the data ends on 26-Aug-2026, "this month" is 1-26 Aug 2026 and "last month" is
// July 2026. Every answer states the exact dates used.
//
// Reports with their own business calendar (e.g. 4-4-5 months: "Aug 26" = 8 Aug - 4 Sep 2026) are
// followed exactly: buildCalendar() reads the report's own month / quarter / week / year periods, and
// "this month" is then the report's month that contains the latest date. Units that match the normal
// calendar keep the normal calendar.
//
// parse(question, anchor, calendar?) -> null | {
//   periods: [{ text, name, from, to, short, display, partial }],   // in the order they were asked
//   compare: { from: <older period>, to: <newer period> } | null,
//   cleaned: the question with the period words removed (for the AI / rules)
// }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, thirty: 30 };
const UNITS_LIST = ["week", "month", "quarter", "year"];

// ---- date helpers (UTC, ISO yyyy-mm-dd)
const D = iso => new Date(`${iso}T00:00:00Z`);
const iso = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((D(b) - D(a)) / 86400000);
const ymd = s => ({ y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)), d: Number(s.slice(8, 10)) });
const make = (y, m, d) => iso(new Date(Date.UTC(y, m - 1, d)));
const monthStart = s => { const { y, m } = ymd(s); return make(y, m, 1); };
const monthEnd = s => { const { y, m } = ymd(s); return make(y, m + 1, 0); };
const addMonths = (s, n) => { const { y, m } = ymd(s); return make(y, m + n, 1); };      // first day of the month n months away
const quarterStart = s => { const { y, m } = ymd(s); return make(y, Math.floor((m - 1) / 3) * 3 + 1, 1); };
const weekStart = s => { const d = D(s); const dow = (d.getUTCDay() + 6) % 7; return addDays(s, -dow); }; // Monday

const short = s => { const { m, d } = ymd(s); return `${d} ${MONTHS[m - 1]}`; };
function range(from, to) {
  const a = ymd(from), b = ymd(to);
  if (from === to) return `${a.d} ${MONTHS[a.m - 1]} ${a.y}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[a.m - 1]} ${a.y}`;
  if (a.y === b.y) return `${short(from)} – ${short(to)} ${a.y}`;
  return `${short(from)} ${a.y} – ${short(to)} ${b.y}`;
}
const monthName = s => { const { y, m } = ymd(s); return `${MONTHS[m - 1]} ${y}`; };

const displayOf = (name, from, to, short_, partial) =>
  (short_ === range(from, to) ? `${name} (${short_})` : `${name}: ${short_}${partial ? "" : ` (${range(from, to)})`}`);

// A period with its business wording: "This month (Aug 2026, 1–26 Aug 2026)".
function period(name, from, to, kind) {
  let short_, partial = false;
  if (kind === "month") {
    partial = from !== monthStart(from) || to !== monthEnd(from);
    short_ = partial ? `${monthName(from)} (${range(from, to)})` : monthName(from);
  } else if (kind === "year") {
    const y = from.slice(0, 4);
    partial = from !== `${y}-01-01` || to !== `${y}-12-31`;
    short_ = partial ? `${y} (${range(from, to)})` : y;
  } else if (kind === "quarter") {
    const { y, m } = ymd(from);
    const q = `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
    partial = to !== addDays(addMonths(from, 3), -1);
    short_ = partial ? `${q} (${range(from, to)})` : q;
  } else {
    // a week still running (Mon 24 - Wed 26 Aug) is partial too, so it is compared with the same days
    if (kind === "week") partial = D(from).getUTCDay() !== 1 || daysBetween(from, to) !== 6;
    short_ = range(from, to);
  }
  return { name, from, to, kind, short: short_, display: displayOf(name, from, to, short_, partial), partial };
}
const withName = (p, name) => ({ ...p, name, display: displayOf(name, p.from, p.to, p.short, p.partial) });

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const unitWord = u => u.replace(/s$/, "");

// ---------------------------------------------------------------- the report's own calendar
// "Aug 26" -> "Aug 2026", "Q3 26" -> "Q3 2026", "W32 26" -> "Week 32 2026": two-digit years read as dates otherwise.
function niceLabel(label) {
  const s = String(label ?? "").trim();
  const m = s.match(/^([A-Za-z]{1,9}\s?\d{0,2})[\s\-'/]+(\d{2}|\d{4})$/);
  if (!m) return s;
  const year = m[2].length === 2 ? `20${m[2]}` : m[2];
  const head = m[1].replace(/^W(\d+)$/i, "Week $1").replace(/^Q(\d)$/i, "Q$1");
  return `${head.charAt(0).toUpperCase()}${head.slice(1)} ${year}`;
}
// (3 Dec 2026) a week's name, one way: "Week 04 2024", "W04 24", "W4-2024", "2024-W04", "2024 Week 4" -> "Week 4 2024"
function weekKey(label) {
  const s = String(label ?? "").trim();
  const first = s.match(/^((?:19|20)\d{2})\s*[-\s/]?\s*w(?:ee)?k?\s*0*(\d{1,2})$/i);
  if (first) return `Week ${Number(first[2])} ${first[1]}`;
  return niceLabel(s).replace(/^w(?:ee)?k\s*0*(\d{1,2})\b/i, (m, n) => `Week ${Number(n)}`);
}
// The report's week numbers ("Week Number" = WEEKNUM([Date], 2), an ISO week, any numbering the model has) with the
// year, as read from its date table: [{ label: "20|2026", from, to }] -> [{ label: "Week 20 2026", from, to }], each
// week the first and last date the date table gives it. A week the table splits oddly (longer than 7 days, or
// overlapping another) is left out, never guessed: the question then says the week wasn't found.
function weekNumberList(rows) {
  const out = [], seen = new Set();
  for (const r of rows || []) {
    const [w, y] = String(r?.label ?? "").split("|").map(x => x.trim());
    const n = (String(w).match(/^\D*?0*(\d{1,2})(?:\.0+)?$/) || [])[1], yr = (String(y).match(/^((?:19|20)\d{2})(?:\.0+)?$/) || [])[1];
    if (!n || !yr || !/^\d{4}-\d{2}-\d{2}$/.test(r.from) || !/^\d{4}-\d{2}-\d{2}$/.test(r.to) || r.from > r.to || daysBetween(r.from, r.to) > 6) continue;
    const label = `Week ${Number(n)} ${yr}`;
    if (seen.has(label)) { const i = out.findIndex(p => p.label === label); if (i >= 0) out.splice(i, 1); continue; }
    seen.add(label);
    out.push({ label, from: r.from, to: r.to });
  }
  out.sort((a, b) => (a.from < b.from ? -1 : 1));
  return out.filter((p, i) => !(i && p.from <= out[i - 1].to) && !(out[i + 1] && out[i + 1].from <= p.to));
}
const MAX_DAYS = { week: 8, month: 45, quarter: 100, year: 380 };
// The normal calendar's periods: whole months, quarters from Jan/Apr/Jul/Oct, years from 1 Jan, weeks from Monday.
const STANDARD = {
  week: p => D(p.from).getUTCDay() === 1 && daysBetween(p.from, p.to) === 6,
  month: p => p.from === monthStart(p.from) && p.to === monthEnd(p.from),
  quarter: p => p.from === quarterStart(p.from) && p.to === addDays(addMonths(p.from, 3), -1),
  year: p => p.from.slice(5) === "01-01" && p.to.slice(5) === "12-31" && p.from.slice(0, 4) === p.to.slice(0, 4)
};
// A list of periods the calendar can use: named, in order, never overlapping, each a sensible length
// (a "Month" column without the year, which repeats every year, fails here).
function cleanList(rows, unit) {
  const list = (rows || []).filter(r => r && String(r.label ?? "").trim() && /^\d{4}-\d{2}-\d{2}$/.test(r.from) && /^\d{4}-\d{2}-\d{2}$/.test(r.to) && r.from <= r.to)
    .map(r => ({ label: String(r.label).trim(), from: r.from, to: r.to })).sort((a, b) => (a.from < b.from ? -1 : 1));
  if (list.length < 2) return null;
  if (new Set(list.map(p => p.label)).size !== list.length) return null;
  for (let i = 0; i < list.length; i++) {
    if (daysBetween(list[i].from, list[i].to) + 1 > MAX_DAYS[unit]) return null;
    if (i && list[i].from <= list[i - 1].to) return null;
  }
  return list;
}
// The first and last periods of a date table are often cut short; only the inner ones say what kind of calendar it is.
const isStandard = (list, unit) => { const inner = list.length > 2 ? list.slice(1, -1) : list; return inner.every(STANDARD[unit]); };
const fitsIn = (inner, outer) => inner.every(p => outer.some(o => o.from <= p.from && p.to <= o.to));
// Years built from the report's months when its year column does not line up with them: "Dec 25" belongs to 2025.
function yearsFromMonths(months) {
  const groups = new Map();
  for (const p of months) {
    const y = (niceLabel(p.label).match(/\b(19|20)\d{2}\b/) || [String(ymd(addDays(p.from, Math.floor(daysBetween(p.from, p.to) / 2))).y)])[0];
    const g = groups.get(y);
    if (g) g.to = p.to; else groups.set(y, { label: y, from: p.from, to: p.to });
  }
  return [...groups.values()];
}
function quartersFromMonths(months) {
  const groups = new Map();
  for (const p of months) {
    const nice = niceLabel(p.label);
    const mi = MONTHS.findIndex(m => nice.toLowerCase().startsWith(m.toLowerCase()));
    const y = (nice.match(/\b(19|20)\d{2}\b/) || [])[0];
    if (mi < 0 || !y) return null;
    const key = `Q${Math.floor(mi / 3) + 1} ${y}`;
    const g = groups.get(key);
    if (g) g.to = p.to; else groups.set(key, { label: key, from: p.from, to: p.to });
  }
  return [...groups.values()];
}
// raw: { month: [{label, from, to}], quarter: [...], week: [...], year: [...] } read from the report's date table.
// Returns the units whose periods differ from the normal calendar (null when the report uses the normal calendar).
function buildCalendar(raw) {
  if (!raw || typeof raw !== "object") return null;
  const lists = {};
  for (const u of UNITS_LIST) lists[u] = cleanList(raw[u], u);
  const cal = {};
  const months = lists.month;
  if (months && !isStandard(months, "month")) {
    cal.month = months;
    // Quarters and years follow the report's months: its own columns when they line up with them, else built from the months.
    const q = lists.quarter && fitsIn(months, lists.quarter) ? lists.quarter : cleanList(quartersFromMonths(months), "quarter");
    if (q && !isStandard(q, "quarter")) cal.quarter = q;
    const y = lists.year && fitsIn(months, lists.year) ? lists.year : cleanList(yearsFromMonths(months), "year");
    if (y && !isStandard(y, "year")) cal.year = y;
  } else {
    if (lists.quarter && !isStandard(lists.quarter, "quarter")) cal.quarter = lists.quarter;
    if (lists.year && !isStandard(lists.year, "year")) cal.year = lists.year;
  }
  if (lists.week && !isStandard(lists.week, "week")) cal.week = lists.week;
  // (3 Dec 2026) the weeks by number ("week 20 2026"), kept even when the calendar is the normal one: only for
  // reading a week named in a question, so each is the report's own week, whatever its numbering
  const weeks = weekNumberList(raw.weekno);
  if (weeks.length) cal.weekNames = weeks;
  return Object.keys(cal).length ? cal : null;
}
// Whether the report has its own business calendar (months, quarters, weeks or years of its own), not only week names.
const ownCalendar = cal => Boolean(cal && UNITS_LIST.some(u => Array.isArray(cal[u]) && cal[u].length));

// ---------------------------------------------------------------- periods, on either calendar
function engine(cal) {
  const list = unit => (cal && Array.isArray(cal[unit]) && cal[unit].length ? cal[unit] : null);
  const idxOf = (unit, d) => { const L = list(unit); return L ? L.findIndex(p => p.from <= d && d <= p.to) : -1; };
  // A period of the report's own calendar (the whole period, or the part from..to of it).
  // (key: the list it is from when not the unit's own: "weekNames", the weeks by number)
  const own = (name, unit, i, from, to, key = unit) => {
    const P = list(key)[i];
    from = from || P.from; to = to || P.to;
    const label = key === "weekNames" ? P.label : niceLabel(P.label);
    const partial = from !== P.from || to !== P.to;
    const short_ = partial ? `${label} (${range(from, to)})` : label;
    return { name, from, to, kind: unit, short: short_, display: displayOf(name, from, to, short_, partial), partial, idx: i, own: true, ...(key !== unit ? { listKey: key } : {}) };
  };

  function current(unit, A) {
    const i = idxOf(unit, A);
    if (i >= 0) return own(`This ${unit}`, unit, i, null, A);
    if (unit === "month") return period("This month", monthStart(A), A, "month");
    if (unit === "year") return period("This year", `${A.slice(0, 4)}-01-01`, A, "year");
    if (unit === "quarter") return period("This quarter", quarterStart(A), A, "quarter");
    if (unit === "week") return period("This week", weekStart(A), A, "week");
    return period("Latest day", A, A, "day");
  }

  // The same span just before a period: the month before, the year before, the N months before...
  function previousOf(p) {
    const { kind, from } = p;
    if (p.own && p.idx > 0) return own(`Previous ${kind}`, kind, p.idx - 1, null, null, p.listKey || kind);
    // (3 Dec 2026) a range of weeks: the same number of the report's weeks just before it
    if (p.weekRange) { const { key, i, j } = p.weekRange; if (i - (j - i + 1) >= 0) return weekSpan(key, i - (j - i + 1), i - 1, "9999-12-31"); }
    if (p.rolling && p.rolling.startIdx != null && list(p.rolling.unit)) {
      const { n, unit, startIdx } = p.rolling;
      const s = Math.max(0, startIdx - n);
      const q = period(`Previous ${n} ${unit}s`, list(unit)[s].from, addDays(from, -1), "span");
      q.rolling = { n, unit, startIdx: s };
      return q;
    }
    if (kind === "month") { const f = addMonths(from, -1); return period("Previous month", f, monthEnd(f), "month"); }
    if (kind === "year") { const y = Number(from.slice(0, 4)) - 1; return period("Previous year", `${y}-01-01`, `${y}-12-31`, "year"); }
    if (kind === "quarter") { const f = addMonths(from, -3); return period("Previous quarter", f, addDays(addMonths(f, 3), -1), "quarter"); }
    if (kind === "week") { const f = addDays(weekStart(from), -7); return period("Previous week", f, addDays(f, 6), "week"); }
    if (kind === "day") { const f = addDays(from, -1); return period("Previous day", f, f, "day"); }
    if (p.rolling) {
      const { n, unit } = p.rolling;
      let f;
      if (unit === "day") f = addDays(from, -n);
      else if (unit === "week") f = addDays(from, -7 * n);
      else if (unit === "month") f = addMonths(from, -n);
      else if (unit === "quarter") f = addMonths(from, -3 * n);
      else f = `${Number(from.slice(0, 4)) - n}-01-01`;
      const q = period(`Previous ${n} ${unit}s`, f, addDays(from, -1), "span");
      q.rolling = { n, unit };
      return q;
    }
    const len = daysBetween(p.from, p.to);
    return period("Previous period", addDays(p.from, -len - 1), addDays(p.from, -1), "span");
  }

  // The same dates one year earlier ("this month vs same month last year"). On the report's own calendar:
  // the period with the same name a year before ("Aug 25" for "Aug 26"), the same number of days into it.
  function yearEarlier(p) {
    const name = `Same ${p.kind === "span" ? "period" : p.kind} last year`;
    // (3 Dec 2026) a range of weeks: the weeks of the same numbers a year earlier (as many days in, when still running)
    if (p.weekRange) { const s = weeksShifted(p, -1); if (s) return s; }
    if (p.own) {
      const key = p.listKey || p.kind, L = list(key);
      const want = niceLabel(L[p.idx].label).replace(/\b(19|20)(\d{2})\b/, (y) => String(Number(y) - 1));
      let j = L.findIndex(x => niceLabel(x.label) === want);
      if (j < 0 && key === "weekNames") j = -2;   // (a week number the year before doesn't have: the same dates instead)
      if (j === -1) j = p.idx - ({ month: 12, quarter: 4, week: 52, year: 1 }[p.kind] || 0);
      if (j >= 0 && j < L.length) {
        const to = p.partial ? [L[j].to, addDays(L[j].from, daysBetween(p.from, p.to))].sort()[0] : L[j].to;
        return own(name, p.kind, j, L[j].from, to, key);
      }
    }
    const shift = s => { const { y, m, d } = ymd(s); return make(y - 1, m, Math.min(d, ymd(make(y - 1, m + 1, 0)).d)); };
    // A whole month a year back runs to that month's own end (Feb 2025 -> 1-29 Feb 2024, not 1-28 Feb).
    const to = p.kind === "month" && p.to === monthEnd(p.to) ? monthEnd(shift(p.from)) : shift(p.to);
    const was = period(name, shift(p.from), to, p.kind);
    return ["span", "day"].includes(p.kind) ? { ...was, name: was.short, display: was.short } : was;   // (its dates are its name)
  }

  function last(unit, A) { return withName(previousOf(current(unit, A)), `Last ${unit}`); }

  // The same part of an earlier period as a period still running ("1-26 Aug" -> "1-26 Jul"; "1 Jan - 26 Aug
  // 2026" -> "1 Jan - 26 Aug 2025"; "1 Apr - 31 May" -> "1 Jan - 28 Feb"): totals over equal spans, not 26
  // days against 31. Calendar months, quarters and years go the same number of whole months in and the same
  // day of the month (capped at the month's end), as Power BI's own quarter- and year-to-date measures do;
  // weeks and the report's own business periods go the same number of days in. The earlier period is kept
  // whole when it is not longer.
  function sameSpanOf(earlier, running) {
    if (!earlier || !running || earlier.partial) return earlier;
    let end;
    if (["month", "quarter", "year"].includes(earlier.kind) && !earlier.own && !running.own) {
      const a = ymd(running.from), b = ymd(running.to), e = ymd(earlier.from);
      const monthsIn = (b.y - a.y) * 12 + (b.m - a.m);
      const lastDay = ymd(make(e.y, e.m + monthsIn + 1, 0)).d;
      end = make(e.y, e.m + monthsIn, Math.min(b.d, lastDay));
    } else end = addDays(earlier.from, daysBetween(running.from, running.to));
    if (end >= earlier.to || end < earlier.from) return earlier;
    const q = earlier.own ? own(earlier.name, earlier.kind, earlier.idx, null, end, earlier.listKey || earlier.kind) : period(earlier.name, earlier.from, end, earlier.kind);
    return { ...q, sameSpan: true };
  }

  // The period after the one holding the latest data ("next month" for a target): usually no data yet.
  function next(unit, A) {
    const i = idxOf(unit, A), L = list(unit);
    if (i >= 0 && L[i + 1]) return own(`Next ${unit}`, unit, i + 1);
    if (unit === "month") { const f = addMonths(A, 1); return period("Next month", f, monthEnd(f), "month"); }
    if (unit === "quarter") { const f = addMonths(quarterStart(A), 3); return period("Next quarter", f, addDays(addMonths(f, 3), -1), "quarter"); }
    if (unit === "year") { const y = Number(A.slice(0, 4)) + 1; return period("Next year", `${y}-01-01`, `${y}-12-31`, "year"); }
    const f = addDays(weekStart(A), 7);
    return period("Next week", f, addDays(f, 6), "week");
  }

  function rolling(n, unit, A) {
    const i = idxOf(unit, A);
    if (i >= 0) {
      if (n === 1) return own(`Last 1 ${unit}`, unit, i, null, A);
      const s = Math.max(0, i - (n - 1));
      const p = period(`Last ${n} ${unit}s`, list(unit)[s].from, A, "span");
      p.rolling = { n, unit, startIdx: s, ...(list(unit)[i].to > A ? { open: true } : {}) };
      return p;
    }
    let from;
    if (unit === "day") from = addDays(A, -(n - 1));
    else if (unit === "week") from = addDays(weekStart(A), -7 * (n - 1));
    else if (unit === "month") from = addMonths(A, -(n - 1));
    else if (unit === "quarter") from = addMonths(quarterStart(A), -3 * (n - 1));
    else from = `${Number(A.slice(0, 4)) - (n - 1)}-01-01`;
    const p = period(`Last ${n} ${unit}${n === 1 ? "" : "s"}`, from, A, n === 1 && unit !== "day" ? unit : "span");
    if (n > 1) p.rolling = { n, unit, ...(unit !== "day" && current(unit, A).partial ? { open: true } : {}) };
    return p;
  }

  // A picked date range as a period of the report's calendar when it is exactly one of its periods.
  function asPeriod(from, end, to) {
    for (const unit of UNITS_LIST) {
      const L = list(unit);
      const i = L ? L.findIndex(p => p.from === from && p.to === to) : -1;
      if (i >= 0) return own("Selected period", unit, i, from, end);
    }
    return null;
  }

  // A period named in the question ("July 2025", "Q3 2025", "2025"): the report's own period with that name
  // when it has its own calendar (the second report's "Jul 25" = 5 Jul - 1 Aug 2025), else the normal calendar one.
  // Cut at the latest date with data, so a period still running is marked as partial.
  function named(unit, y, n, A) {
    const tidy = p => ({ ...p, display: p.partial ? p.short : `${p.short} (${range(p.from, p.to)})` });
    // (3 Dec 2026) a week by its number: only the report's own week of that name (its business weeks, else its
    // week numbers), never one worked out here: the model's week numbering is its own. Null when it has none.
    if (unit === "week") {
      const label = `Week ${n} ${y}`;
      for (const key of ["week", "weekNames"]) {
        const L = list(key);
        const i = L ? L.findIndex(x => weekKey(x.label).toLowerCase() === label.toLowerCase()) : -1;
        if (i >= 0) { const P = L[i]; return tidy(own(label, unit, i, null, P.from <= A && A < P.to ? A : null, key)); }
      }
      return null;
    }
    const label = unit === "month" ? `${MONTHS[n - 1]} ${y}` : unit === "quarter" ? `Q${n} ${y}` : String(y);
    const L = list(unit);
    const i = L ? L.findIndex(x => niceLabel(x.label).toLowerCase() === label.toLowerCase() || String(x.label).trim() === label) : -1;
    if (i >= 0) { const P = L[i]; return tidy(own(label, unit, i, null, P.from <= A && A < P.to ? A : null)); }
    let from, to;
    if (unit === "month") { from = make(y, n, 1); to = monthEnd(from); }
    else if (unit === "quarter") { from = make(y, (n - 1) * 3 + 1, 1); to = addDays(addMonths(from, 3), -1); }
    else { from = `${y}-01-01`; to = `${y}-12-31`; }
    return tidy(period(label, from, from <= A && A < to ? A : to, unit));
  }

  // (3 Dec 2026) A range of weeks by number ("week 2 to week 12 2026"): from the first date of the first week to the
  // last date of the last, both the report's own weeks of those names (the list single weeks are read from), never
  // weeks worked out here. Cut at the latest date with data. { p } or { missing: "week N of YYYY" }.
  const weekAt = (n, y) => {
    for (const key of ["week", "weekNames"]) {
      const L = list(key);
      const i = L ? L.findIndex(x => weekKey(x.label).toLowerCase() === `week ${n} ${y}`) : -1;
      if (i >= 0) return { key, i };
    }
    return null;
  };
  function weekSpan(key, i, j, A, cutDays = null) {
    const L = list(key), P = L[i], Q = L[j];
    const [, n1, y1] = weekKey(P.label).match(/^Week (\d+) (\d{4})$/i) || [, P.label, ""];
    const [, n2, y2] = weekKey(Q.label).match(/^Week (\d+) (\d{4})$/i) || [, Q.label, ""];
    const label = i === j ? `Week ${n2} ${y2}` : y1 === y2 ? `Week ${n1} – Week ${n2} ${y2}` : `Week ${n1} ${y1} – Week ${n2} ${y2}`;
    let to = P.from <= A && A < Q.to ? A : Q.to;
    if (cutDays != null) to = [to, addDays(P.from, cutDays)].sort()[0];
    const short_ = `${label} (${range(P.from, to)})`;
    return { name: short_, from: P.from, to, kind: "span", short: short_, display: short_, partial: to !== Q.to, weekRange: { key, i, j, year: Number(y2) || Number(Q.to.slice(0, 4)) } };
  }
  // The weeks of the same numbers dy years away (as many days in, when the range is still running), or null.
  function weeksShifted(p, dy) {
    const { key, i, j } = p.weekRange, L = list(key);
    const move = x => { const m = weekKey(x.label).match(/^Week (\d+) (\d{4})$/i); return m ? weekAt(Number(m[1]), Number(m[2]) + dy) : null; };
    const a = move(L[i]), b = move(L[j]);
    return a && b && a.key === b.key && a.i <= b.i ? weekSpan(a.key, a.i, b.i, "9999-12-31", p.partial ? daysBetween(p.from, p.to) : null) : null;
  }
  function weekRange(n1, y1, n2, y2, A) {
    const a = weekAt(n1, y1);
    if (!a) return { missing: `week ${n1} of ${y1}` };
    const b = weekAt(n2, y2);
    if (!b || b.key !== a.key) return { missing: `week ${n2} of ${y2}` };
    if (b.i < a.i) return { reversed: true };
    return { p: weekSpan(a.key, a.i, b.i, A) };
  }

  return { current, previousOf, yearEarlier, last, next, rolling, asPeriod, named, sameSpanOf, weekRange, weeksShifted };
}

// A comparison of a period still running (cut at the latest date with data) with the one before it, where
// code chose the earlier period ("this year vs last year", "sales growth this month", "compared with last
// month"): the same span of the earlier period, so like is compared with like, and the answer says so. When
// the question names both periods ("2026 vs 2025") both are kept as asked; the answer then says one is
// partial and offers the same span. basis: "to date" (same span), "partial" (a running period against a
// whole one, as asked), "full" (two whole periods).
function finishCompare(compare, E, { earlierChosenByCode }) {
  if (!compare) return compare;
  const { from, to } = compare;
  // (2.2.68, audit: 1 Oct - 3 Dec, 64 days, was set against 92 days, and a steady business read as -30%) "last 3 months" whose
  // last month is still running: the 3 months before, up to the same point
  if (earlierChosenByCode && to.rolling?.open && from.rolling && from.to < to.from) {
    const same = E.sameSpanOf({ ...from, kind: to.rolling.startIdx == null && ["month", "quarter", "year"].includes(to.rolling.unit) ? "year" : "span" }, to);
    if (same.to < from.to) return { from: { ...same, kind: from.kind, name: from.name, short: range(same.from, same.to), display: `${from.name} (${range(same.from, same.to)})` }, to, basis: "to date", wholeFrom: from };
  }
  if (earlierChosenByCode && to.partial && !from.partial && to.kind === from.kind && from.to < to.from) {
    const same = E.sameSpanOf(from, to);
    if (same !== from) return { from: same, to, basis: "to date", wholeFrom: from };
  }
  return { ...compare, basis: to.partial && from.partial ? "to date" : to.partial || from.partial ? "partial" : "full" };
}

// Ordered patterns; each match is consumed so later patterns do not see it again.
const NUMS = `(\\d{1,3}|${Object.keys(NUM).join("|")})`;
const UNITS = "(day|week|month|quarter|year)s?";
const PATTERNS = [
  // "max - 1 month", "max-1 month" (before "max month")
  { re: /\bmax(?:imum)?\s*-\s*1\s+(week|month|quarter|year)\b/, kind: "maxMinus1" },
  // "this month vs same month last year"
  { re: /\b(?:same\s+(?:day|week|month|quarter|period)s?\s+(?:of\s+|in\s+)?last\s+year|last\s+year\s+(?:in\s+the\s+|the\s+)?same\s+(?:day|week|month|quarter|period))\b/, kind: "sameLastYear" },
  // "month over month", "MoM", "YoY"
  { re: /\b(day|week|month|quarter|year)\s+(?:over|on|vs)\s+\1\b/, kind: "over" },
  { re: /\b(mom|yoy|wow|qoq)\b/, kind: "overAbbr" },
  // "last 3 months", "past 2 years", "previous 3 months"
  { re: new RegExp(`\\b(last|past|previous|prior|trailing|recent)\\s+${NUMS}\\s+${UNITS}\\b`), kind: "rolling" },
  // "share of shelf 12 weeks", "oos % over 8 weeks": a bare count of whole periods reads as the latest ones
  // (never "3 months ago", "first 2 weeks", "next 3 months", "every 2 weeks")
  // (weeks / months / quarters only: "aging > 120 days", "overdue 30 days" are conditions, not periods)
  // (2.2.24, review: nor after a ranking word: "top 3 months by sales" ranks the months, it is not the last 3)
  { re: /(?<!(?:\b(?:first|next|initial|every|each|within|after|before|than|under|above|below|aging|ageing|aged|overdue|due|top|bottom|best|worst|highest|lowest|biggest|smallest|strongest|weakest)|[<>=+\-])\s*)\b()(\d{1,3})\s+(week|month|quarter)s\b(?!\s+(?:ago|back|before|earlier|later|from|after|of|old|overdue))/, kind: "rolling" },
  // "this month", "current year", "latest week", "max month"
  { re: /\b(this|current|latest|max|maximum|most\s+recent|recent)\s+(week|month|quarter|year)\b/, kind: "current" },
  { re: /\b(mtd|ytd|qtd|wtd|month\s+to\s+date|year\s+to\s+date|quarter\s+to\s+date|week\s+to\s+date)\b/, kind: "toDate" },
  // "last month", "previous year", "prior quarter"
  { re: /\b(last|previous|prior)\s+(week|month|quarter|year)\b/, kind: "last" },
  // "next month" (targets: the period after the latest data)
  { re: /\b(next|coming|upcoming)\s+(week|month|quarter|year)\b/, kind: "next" },
  // "previous period", "the month before" (only meaningful with another period)
  { re: /\b(?:(?:the\s+)?(?:previous|prior|last)\s+period|the\s+(?:day|week|month|quarter|year)\s+before)\b/, kind: "prevPeriod" },
];
// (3 Dec 2026) A week by its number: "week 20", "wk 20 2026", "w20", "week no 20", "2026 week 20", "week 20 of 2026",
// "week 04 24", "week 20 last year", "last week 20" (week 20 of last year). Groups: 1 this/last before, 2 year before,
// 3 the week's number, 4 year after, 5 two-digit year after, 6 this/last year after. Not a count ("week 20 customers").
// (a two-digit year only after a space: "week 20-25" is a range of weeks, said as not read)
// (3 Dec 2026, security review) A "-" right after the week word is kept ("week-20", "wk-20"); a space then "-" and a
// number ("week -1") is a minus sign, never week 1: said as not read (NEG_WEEK), never answered for a period of its own.
const WEEK_NO = /\b(?:(this|current|last|previous|prior)\s+)?(?:((?:19|20)\d{2})\s*[-']?\s*)?(?:(?:week|wk)s?(?:-\s*|\s*)(?:(?:no|num|number|nr)\s*)?|w-?)0*(\d{1,2})(?!\d)(?:\s*(?:(?:of|in)\s+(?:the\s+)?(?:year\s+)?|[-'/]\s*)?((?:19|20)\d{2})(?!\d)|\s+'?(\d{2})(?!\d))?(?:\s+(?:of\s+|in\s+)?(?:the\s+)?(this|current|last|previous|prior)\s+year)?(?![a-z0-9])(?!\s*(?:%|percent|k\b|items?|customers?|routes?|units?|pcs|pieces|kg|records?|rows?|outlets?|shops?|stores?|products?|skus?|areas?|regions?|salesm[ae]n|reps?|vans?|invoices?|orders?|days?|weeks?|months?|years?|times)\b)/;
// (3 Dec 2026) A range of weeks by number: "from week 2 to week 12", "week 2 to 12", "weeks 2-12", "wk 2-12", "w2-w12",
// "between week 2 and week 12", "week 2 through 12", with a year before, after, or after each week ("this year", "last
// year", "2026", "of 2025", "week 50 2025 to week 3 2026"). Groups: 1 from/between, 2 this/last before, 3 year before,
// 4 first number, 5 its year, 6 the joining word, 7 second number, 8 its year (or the whole range's), 9 this/last year
// after. Not a count ("week 2 to 12 customers"). Read before single weeks, "last week" and the years.
const WEEK_RANGE = /\b(?:(from|between)\s+)?(?:(this|current|last|previous|prior)\s+(?:years?\s+(?:s\s+)?)?)?(?:((?:19|20)\d{2})\s*[-']?\s*)?(?:(?:week|wk)s?(?:-\s*|\s*)(?:(?:no|num|number|nr)\s*)?|w-?)0*(\d{1,2})(?!\d)(?:\s+(?:of\s+|in\s+)?((?:19|20)\d{2})(?!\d))?\s*(to|till|until|through|thru|and|-)\s*(?:(?:week|wk)s?(?:-\s*|\s*)(?:(?:no|num|number|nr)\s*)?|w-?)?0*(\d{1,2})(?!\d)(?:(?:\s*(?:(?:of|in)\s+(?:the\s+)?(?:year\s+)?|year\s+|[-'/]\s*)|\s+)((?:19|20)\d{2})(?!\d))?(?:\s+(?:of\s+|in\s+)?(?:the\s+)?(this|current|last|previous|prior)\s+year)?(?![a-z0-9])(?!\s*(?:%|percent|k\b|items?|customers?|routes?|units?|pcs|pieces|kg|records?|rows?|outlets?|shops?|stores?|products?|skus?|areas?|regions?|salesm[ae]n|reps?|vans?|invoices?|orders?|days?|weeks?|months?|years?|times)\b)/;
// (a range of weeks with no year of its own: the one year the question names elsewhere, "this year sales week 2 to 12")
const LONE_YEAR = /\b(?:(?:in|for|during|of)\s+(?:the\s+)?)?(?:(this|current|last|previous|prior)\s+year|(?:fy\s*|year\s+)?((?:19|20)\d{2}))(?![a-z0-9])/g;
const WEEK_RANGE_AFTER =/^\s*(?:to|till|until|through|thru|-)\s*(?:(?:week|wk)s?\s*|w)?\d/;
const NEG_WEEK = /\b(?:week|wk)s?(?:\s+(?:no|num|number|nr))?\s+-\s*\d+/;
const WEEK_CODE_BEFORE = /\b(route|item|customer|code|sku|van|salesman|area|depot|outlet|shop|store|no|number|id|account)\s*$/;
// Periods named in the question: "July 2025", "Jul-26", "Q3 2025", "2025 Q3", "2025" / "FY 2025".
const MONTH_WORDS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const NAMED = [
  { re: new RegExp(`\\b(${MONTH_WORDS})\\.?(?:\\s*[-'/,]\\s*|\\s*)((?:19|20)\\d{2}|\\d{2})\\b`), unit: "month" },   // "Sep 2026", "Sep-26", "September2026"
  { re: /\bq([1-4])(?:\s*[-'/]\s*|\s*)((?:19|20)\d{2}|\d{2})\b/, unit: "quarter" },
  { re: /\b((?:19|20)\d{2})\s*[-']?\s*q([1-4])\b/, unit: "quarterYearFirst" },
  // a quarter with no year ("total sales in q1"): the latest such quarter that has started by the last date with data
  { re: /\b(?:in\s+)?q([1-4])\b(?!\s*[-'/]?\s*\d)/, unit: "quarterLatest" },
  { re: /\b(?:fy\s*|year\s+)?((?:19|20)\d{2})\b/, unit: "year" },
  // a month with no year ("daily January", "sales in March"): the latest such month that has started by the
  // last date with data. "may" only after in / for / during / of / since it is also an ordinary word.
  { re: new RegExp(`\\b(?:(?:in|for|during|of)\\s+(may)|(${MONTH_WORDS.replace("|may|", "|")}))\\b(?!\\s*(?:\\d|to\\b|till\\b|until\\b))`), unit: "monthLatest" },
];
// Ranges and exact dates ("Jan to May 2023", "2023 to 2025", "1 Jan 2024") are read elsewhere: named periods
// are not taken from such questions.
const RANGE_WORDS = new RegExp(`\\b(${MONTH_WORDS})\\b[^a-z0-9]*(?:(?:19|20)?\\d{2}\\s*)?(?:to|till|until|through|thru|-)\\s*(${MONTH_WORDS})\\b|\\b(?:19|20)\\d{2}\\s*(?:to|till|until|through|thru|-)\\s*(?:19|20)\\d{2}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?[\\s\\-/]+(${MONTH_WORDS})\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\bbetween\\b|\\b(?:till|until|through|thru|upto)\\s+(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?(?:${MONTH_WORDS})\\b`);
const monthNo = w => ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(w.slice(0, 3)) + 1;
const fullYear = t => (t.length === 2 ? 2000 + Number(t) : Number(t));

// (3 Dec 2026) Parts of a month or year, read by code (live: "good return value in the first 10 days of November" was
// sent to the period AI, which timed out on a cold model, and was said as not read):
//   "first/last N days of <month> [year]", "first/last N days of this/last month", "first/last N days of the year /
//   this year / last year / 2025"; "first/last [N] weeks of <month|this/last month|year>"; "first/last week of <month>";
//   "first/second half of <month> [year]".
// Decided: a month's first half is days 1-15 and its second half day 16 to the month's end; a month's weeks are 7-day
// blocks from its first day ("first 2 weeks of November" = 1-14 Nov) or back from its last ("last week of November" =
// 24-30 Nov); a year's weeks are the report's own weeks by number (first 4 weeks = week 1 to week 4), 7-day blocks
// from 1 Jan / back from 31 Dec when the report has no week numbers. Months and years are calendar ones. A month with
// no year is the latest such month that has started by the latest date with data (as a month named alone); the year
// another part of the question names ("2025 first 10 days of November") is used for it. N is bounded (days 1-31 in a
// month, 1-366 in a year; weeks 1-5 in a month, 1-53 in a year): outside that, or past the month's end, not read here
// (then said as not read, as before). Cut at the latest date with data, and said. Label "1–10 Nov 2026 (first 10 days)".
const PART_RE = new RegExp(`\\b(first|1st|second|2nd|last|final)\\s+(?:(\\d{1,3}|${Object.keys(NUM).join("|")})\\s+)?(days?|weeks?|half)\\s+(?:of|in)\\s+(?:the\\s+)?`
  + `(?:(${MONTH_WORDS})\\.?(?:(?:\\s+|\\s*[-'/]\\s*)((?:19|20)\\d{2})(?!\\d)|\\s+(?:of\\s+)?(?:the\\s+)?(this|current|last|previous|prior)\\s+year)?`
  + `|(this|current|last|previous|prior)\\s+(month|year)|(year)|((?:19|20)\\d{2})(?!\\d))(?![a-z0-9])`);
function readParts(q, A, E) {
  const out = [], ay = Number(A.slice(0, 4));
  let outside = null;
  const prevWord = w => /^(last|previous|prior)$/.test(w);
  // the days from..to of the part asked, inside the month or year from0..to0 (null when not read)
  const part = (ord, n, unit, from0, to0, yearWeeks) => {
    const len = daysBetween(from0, to0) + 1, inMonth = len <= 31;
    if (unit === "half") {
      if (n != null || !inMonth) return null;
      return ord === "first" ? [from0, addDays(from0, 14)] : [addDays(from0, 15), to0];
    }
    if (ord === "second") return null;
    const k = n ?? 1;
    if (unit === "day") {
      if (k < 1 || k > len) return null;
      return ord === "first" ? [from0, addDays(from0, k - 1)] : [addDays(to0, -(k - 1)), to0];
    }
    if (k < 1 || k > (inMonth ? 5 : 53)) return null;
    if (!inMonth && yearWeeks) { const w = yearWeeks(ord, k); if (w !== undefined) return w; }
    const days = Math.min(7 * k, len);
    return ord === "first" ? [from0, addDays(from0, days - 1)] : [addDays(to0, -(days - 1)), to0];
  };
  // a year's first / last k weeks as the report's own weeks, when it has week numbers
  const yearWeeksOf = y => (ord, k) => {
    const far = "9999-12-31", at = n => E.weekRange(n, y, n, y, far).p;
    if (!at(1)) return undefined;
    let last = 54;
    while (last > 0 && !at(last)) last--;
    if (k > last) return null;
    const r = ord === "first" ? E.weekRange(1, y, k, y, far).p : E.weekRange(last - k + 1, y, last, y, far).p;
    return r ? [r.from, r.to] : null;
  };
  const g = new RegExp(PART_RE.source, "g");
  let m0;
  while ((m0 = g.exec(q))) {
    const m = m0;   // (inYear runs later, after the loop)
    const ord = /^(first|1st)$/.test(m[1]) ? "first" : /^(second|2nd)$/.test(m[1]) ? "second" : "last";
    const n = m[2] == null ? null : /^[0-9]/.test(m[2]) ? Number(m[2]) : NUM[m[2]];
    const unit = m[3].startsWith("half") ? "half" : unitWord(m[3]);
    // ("the last days of march", "first weeks of november": a plural with no number is vague, not read)
    if (n == null && /s$/.test(m[3])) continue;
    let make1 = null, noYear = false;
    if (m[4]) {
      const mo = monthNo(m[4]);
      const at = y => { const f0 = make(y, mo, 1); return { from0: f0, to0: monthEnd(f0) }; };
      if (m[5]) make1 = () => at(Number(m[5]));
      else if (m[6]) make1 = () => at(ay - (prevWord(m[6]) ? 1 : 0));
      else { noYear = true; make1 = Y => at(Y ?? (make(ay, mo, 1) > A ? ay - 1 : ay)); }
    } else if (m[8] === "month") {
      const f0 = prevWord(m[7]) ? addMonths(A, -1) : monthStart(A);
      make1 = () => ({ from0: f0, to0: monthEnd(f0) });
    } else {
      const y = m[10] ? Number(m[10]) : m[8] ? ay - (prevWord(m[7]) ? 1 : 0) : ay;
      make1 = () => ({ from0: `${y}-01-01`, to0: `${y}-12-31`, y });
    }
    const build = Y => {
      const { from0, to0, y } = make1(Y);
      let r = part(ord, n, unit, from0, to0, y ? yearWeeksOf(y) : null);
      // ("the year" with no year said: the latest year whose part has started, as a month named alone)
      if (r && m[9] && r[0] > A) r = part(ord, n, unit, `${y - 1}-01-01`, `${y - 1}-12-31`, yearWeeksOf(y - 1));
      if (!r) return null;
      const [from, to] = r, end = to > A && from <= A ? A : to, cut = end !== to;
      const words = unit === "half" ? `${ord === "first" ? "first" : "second"} half` : `${ord} ${n != null && n !== 1 ? `${n} ` : ""}${unit}${n != null && n !== 1 ? "s" : ""}`;
      const label = `${range(from, end)} (${words}${cut ? `, data to ${range(end, end)}` : ""})`;
      return { name: label, from, to: end, kind: "span", short: label, display: label, partial: cut, part: words, ...(from > A ? { after: true } : {}) };
    };
    const p = build(null);
    if (!p) continue;
    // (security review) a part wholly after the latest date with data ("last 5 days of this month" with data to 20 Nov,
    // "first 10 days of November 2030"): never answered as an empty period; said as having no data (outside)
    if (p.after) outside = outside || { from: p.from, to: p.to, words: `${m[0].trim()}` };
    else out.push({ at: m.index, text: m[0], p, ...(noYear ? { noYear: true, inYear: Y => { const x = build(Y); return x && !x.after ? x : null; } } : {}) });
    q = q.slice(0, m.index) + " ".repeat(m[0].length) + q.slice(m.index + m[0].length);
    g.lastIndex = 0;
  }
  // (security review) a part these rules can't read ("first -5 days of march", "first 1.5 days", "first 1,000 days",
  // "first five hundred days", "second week of november"): said as not read, never the whole month
  const left = q.match(PART_LEFT);
  return { found: out, q, outside, unread: left ? left[0].replace(/\s+/g, " ").trim() : null };
}
const PART_LEFT = new RegExp(`\\b(?:first|1st|second|2nd|last|final)\\s+(?:[-0-9][-0-9 ]*\\s+|(?:[a-z]+\\s+){1,2})?(?:days?|weeks?|half)\\s+(?:of|in)\\s+(?:the\\s+)?`
  + `(?:${MONTH_WORDS}|(?:this|current|last|previous|prior)\\s+(?:month|year)|year|(?:19|20)\\d{2})\\b`);
// "on the second report calendar", "as per the business calendar": the report's own calendar is always used, so these
// words only describe it ("by calendar month" is a breakdown and stays).
const CALENDAR_WORDS = /\b(?:on|in|using|as per|per|by|with|following)?\s*(?:the\s+)?(?:[a-z']+\s+){0,2}calend[ae]r\b(?!\s*(?:month|year|week|quarter|day|date)s?\b)/ig;
const TO_DATE = { mtd: "month", ytd: "year", qtd: "quarter", wtd: "week" };
const OVER = { mom: "month", yoy: "year", wow: "week", qoq: "quarter" };
const AMBIGUOUS_ABBR = /^(wow|mom)$/;
// Words that make a question about figures (for "wow" / "mom" to count as week / month over week / month).
const DATA_CUE = /%|\b(share|shelf|sos|oos|msl|lta|stock|orders?|deliver\w*|visits?|collections?|wastage|returns?|compliance|availability|sales?|revenue|growth|grow\w*|grew|chang\w*|trend\w*|compar\w*|vs|versus|by|%|percent\w*|value|amount|total|count|number|qty|quantity|volume|units?|figures?|performance|kpis?|increas\w*|decreas\w*|declin\w*|drop\w*)\b/;
// "up" / "down" only as a movement ("went up", "down by"): "break down sales this month" is a breakdown.
const CHANGE_WORDS = /\b(growth|grow|grew|growing|declin\w*|drop\w*|fell|fall\w*|increas\w*|decreas\w*|chang\w*|vs|versus|compar\w*|against|difference|gain\w*|(?:went|go|goes|gone|going)\s+(?:up|down)|(?:up|down)\s+by)\b/;
// "sales compared with last year", "sales vs last month", "growth over last year": the period after these
// words is what the latest one is compared WITH (this year vs last year), not the period being looked at.
// (2.2.50, question audit 22 Dec 2026) "vs" whose other side is no period: "sales vs target this month", "target vs actual
// for Riyadh in November", "routes against average" compare a figure with its target / plan / average, never this period
// with the one before (live: "sales vs target this month" was answered as December against November)
const VS_NOT_A_PERIOD = /\b(?:vs\.?|versus|against|compared?\s+(?:to|with)|relative\s+to)\s+(?:the\s+|our\s+|its\s+|their\s+|his\s+|her\s+|my\s+)?(?:(?:monthly|daily|weekly|yearly|annual|sales|volume|mtd|ytd)\s+)?(?:targets?|budgets?|plans?|goals?|quotas?|forecasts?|benchmarks?|averages?|avg|mean|actuals?|achieved|achievement|kpis?|norms?)\b|\b(?:targets?|budgets?|plans?|goals?|quotas?|forecasts?|actuals?|averages?|avg)\s+(?:vs\.?|versus|against|compared?\s+(?:to|with))\b/g;
// (2.2.53, audit: "how much did we load vs sell this month" was this month against the one before, with only one figure) the
// other side of "vs / against / compared to" is a period, or nothing: otherwise two figures, members or a limit are
// compared, and the words that join them stay for the planner
const VS_SOMETHING = new RegExp("\\b(?:vs\\.?|versus|against|compared?\\s+(?:to|with)|relative\\s+to)\\s+(?!(?:the\\s+|that\\s+of\\s+|its\\s+|our\\s+)?(?:same|last|previous|prior|this|current|preceding|past|earlier|before|then|now|today|yesterday|a\\s+(?:day|week|month|quarter|year)|one\\s+(?:day|week|month|quarter|year)|"
  + `(?:day|week|month|quarter|year|period)s?|ly|lm|py|mtd|ytd|qtd|wtd|q[1-4]|h[12]|\\d|${MONTH_WORDS})\\b)(?=[a-z])`, "g");
const BASE_BEFORE = /\b(?:vs|versus|compared?\s+(?:to|with)|comparison\s+(?:to|with)|comparing\s+(?:to|with)|against|than|relative\s+to|(?:growth|grow\w*|grew|change\w*|increase\w*|decrease\w*|declin\w*|up|down|rose|fell|drop\w*)\s+(?:over|on|from|since))\s*$/;

// The viewer's date today, on this PC (Power BI dates are local dates).
// (2.2.59) today as the server's own clock has it (its time zone, TZ in the settings), "2026-12-24": never the UTC date
// (2.2.59, full review 24 Dec 2026: "sales on 2026-09-13" was refused) one date typed the ISO way, where a date stands ("on", "from", "since" ...),
// written as the readers know it, before anything reads the question: a day that does not exist is then refused like "30 feb". Anything
// else ("month of 2026-09-13", "between 2026-09-13 and today", two dates) is left as typed
function isoDateInWords(question) {
  const q = String(question || ""), all = q.match(/\b(?:19|20)\d{2}-\d{1,2}-\d{1,2}\b/g) || [];
  if (all.length !== 1 || /\b(?:between|month\s+of|week\s+of|year\s+of|[ymwq]td)\b|\b(?:last|past|previous|next)\s+\d+\b/i.test(q)) return q;
  return q.replace(/\b(on|from|since|till|until|dated)(\s+)((?:19|20)\d{2})-(\d{1,2})-(\d{1,2})\b/i, (t, w, sp, y, m, d) => (Number(m) >= 1 && Number(m) <= 12 ? `${w}${sp}${Number(d)} ${MONTHS[Number(m) - 1].toLowerCase()} ${y}` : t));
}
const todayText = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const localToday = () => { const d = new Date(); return make(d.getFullYear(), d.getMonth() + 1, d.getDate()); };

// Explicit dates and ranges, read by code (audit 23 Oct 2026: these went to the AI):
//   "1 Jan 2024 to 15 Feb 2024", "from 1 jan to 15 feb 2024", "between 1 and 15 March 2024",
//   "Jan to Mar 2024", "between Jan and Feb 2024", "2023 to 2025", "2024-01-01 to 2024-02-15", "on 5 Mar 2024".
// A day or month with no year is in the latest year with data, or the year before when that is still to come.
// Returns [{ at, text, p }] for found ranges; the matched words are blanked out of q by the caller.
// (2.2.22) noYear: the words give no year ("1 Jan to 30 Jun", "Jan to Mar", "till June"); inYear(Y) is the same
// days in year Y, so "this year 1 Jan to 30 Jun" / "last year Jan to Mar" are those days of the year asked
// (placeInside), never compared with the whole year.
function spanOf(from, to, name, A) {
  if (from > to) return null;
  const end = to > A && from <= A ? A : to;
  const p = period(name, from, end, "span");
  return { ...p, short: range(from, end), display: `${name}${end !== to ? ` (data to ${range(end, end)})` : ""}`, partial: end !== to };
}
function readRanges(q, A) {
  const out = [];
  const MW = MONTH_WORDS;
  const D1 = `(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MW})\\.?(?:\\s+((?:19|20)\\d{2}))?`;
  // Y: the year the question gives elsewhere ("this year", "last year", "2023"); else the latest year with data,
  // or the year before when the day is still to come
  const yearFor = (y, m, d = 1, Y = null) => { if (y) return Number(y); if (Y) return Y; const ay = Number(A.slice(0, 4)); return make(ay, m, d) > A ? ay - 1 : ay; };
  const span = (from, to, name) => spanOf(from, to, name, A);
  // (2.2.68, audit: "on 30 feb" was answered for 2 March) a day that does not exist is not read; as the end of a range ("1 to 31 november")
  // it is the month's last day, which the answer then names
  let unread = null, wrong = false;
  const last = (y, m) => ymd(make(y, m + 1, 0)).d;
  const day = (y, m, d) => { if (d < 1 || d > last(y, m)) wrong = true; return make(y, m, d); };
  const end = (y, m, d) => (d > last(y, m) && d <= 31 ? make(y, m + 1, 0) : day(y, m, d));
  const shapes = [
    // 1 jan 2024 to 15 feb 2024 · from 1 jan to 15 feb 2024 · between 1 jan and 15 feb 2024
    { re: new RegExp(`\\b(?:from\\s+|between\\s+)?${D1}\\s*(?:to|till|until|through|thru|and|-)\\s*${D1}\\b`), noYear: m => !m[3] && !m[6], f: (m, Y) => {
      const m1 = monthNo(m[2]), m2 = monthNo(m[5]);
      const y2 = yearFor(m[6], m2, Number(m[4]), Y), y1 = m[3] ? Number(m[3]) : (m1 > m2 || (m1 === m2 && Number(m[1]) > Number(m[4])) ? y2 - 1 : y2);
      const from = day(y1, m1, Number(m[1])), to = end(y2, m2, Number(m[4]));
      return span(from, to, range(from, to)); } },
    // between 1 and 15 march 2024 · 1 to 15 mar · 1-15 march
    { re: new RegExp(`\\b(?:from\\s+|between\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:to|till|until|through|thru|and|-)\\s*${D1}\\b`), noYear: m => !m[4], f: (m, Y) => {
      const mo = monthNo(m[3]), y = yearFor(m[4], mo, Number(m[2]), Y);
      const from = day(y, mo, Number(m[1])), to = end(y, mo, Number(m[2]));
      return span(from, to, range(from, to)); } },
    // jan to mar 2024 · between jan and feb 2024 · from march 2023 to february 2024 · jan to march
    { re: new RegExp(`\\b(?:from\\s+|between\\s+)?(${MW})\\.?(?:\\s+((?:19|20)\\d{2}))?\\s*(?:to|till|until|through|thru|and|-)\\s*(${MW})\\.?(?:\\s+((?:19|20)\\d{2}))?\\b`), noYear: m => !m[2] && !m[4], f: (m, Y) => {
      // ("may" is an ordinary word too: with no year and no "between/from", a range only when neither end is "may")
      if (!m[2] && !m[4] && !/^(from|between)\b/.test(m[0]) && (/^may$/.test(m[1]) || /^may$/.test(m[3]))) return null;
      // (2.2.24, review) "and" joins a range only after "between": "sales in jul and sep" is those two months, not
      // July to September with August in it
      if (/\band\b/.test(m[0].replace(/^between\b/, "")) && !/^between\b/.test(m[0])) return null;
      const m1 = monthNo(m[1]), m2 = monthNo(m[3]);
      const y2 = m[4] ? Number(m[4]) : m[2] && m1 <= m2 ? Number(m[2]) : yearFor(null, m2, 1, Y), y1 = m[2] ? Number(m[2]) : (m1 > m2 ? y2 - 1 : y2);
      const from = make(y1, m1, 1), to = monthEnd(make(y2, m2, 1));
      return span(from, to, `${MONTHS[m1 - 1]}${y1 !== y2 ? ` ${y1}` : ""} – ${MONTHS[m2 - 1]} ${y2}`); } },
    // (2.2.22) till june · until 15 march · through mar 2024 · up to 30 june: from the start of that year
    { re: new RegExp(`\\b(?:till|until|through|thru|upto)\\s+(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+)?(${MW})\\.?(?:\\s+((?:19|20)\\d{2}))?\\b`), noYear: m => !m[3], f: (m, Y) => {
      if (/^may$/.test(m[2]) && !m[1] && !m[3]) return null;
      const mo = monthNo(m[2]), y = yearFor(m[3], mo, Number(m[1] || 1), Y);
      const from = make(y, 1, 1), to = m[1] ? end(y, mo, Number(m[1])) : monthEnd(make(y, mo, 1));
      return span(from, to, range(from, to)); } },
    // 2023 to 2025 · from 2022 to 2024
    { re: /\b(?:from\s+|between\s+)?((?:19|20)\d{2})\s*(?:to|till|until|through|thru|-)\s*((?:19|20)\d{2})\b/, f: m => span(`${m[1]}-01-01`, `${m[2]}-12-31`, `${m[1]}–${m[2]}`) },
    // 2024-01-01 to 2024-02-15
    { re: /\b(?:from\s+|between\s+)?(\d{4}-\d{2}-\d{2})\s*(?:to|till|until|through|thru|and|-)\s*(\d{4}-\d{2}-\d{2})\b/, f: m => span(m[1], m[2], range(m[1], m[2])) },
    // on 5 mar 2024 · 5th march 2024 (one day)
    { re: new RegExp(`\\b(?:on\\s+)?${D1}\\b`), noYear: m => !m[3], f: (m, Y) => {
      if (!m[3] && !/^on\b/.test(m[0])) return null;
      const mo = monthNo(m[2]), y = yearFor(m[3], mo, Number(m[1]), Y), d = day(y, mo, Number(m[1]));
      return span(d, d, range(d, d)); } }
  ];
  for (const { re, f, noYear } of shapes) {
    const g = new RegExp(re.source, "g");
    let m;
    while ((m = g.exec(q))) {
      wrong = false;
      const p = f(m);
      if (wrong) { unread = unread || m[0].trim(); q = q.slice(0, m.index) + " ".repeat(m[0].length) + q.slice(m.index + m[0].length); g.lastIndex = 0; continue; }
      if (!p) continue;
      const mm = m;
      out.push({ at: m.index, text: m[0], p, ...(noYear && noYear(m) ? { noYear: true, inYear: Y => f(mm, Y) } : {}) });
      q = q.slice(0, m.index) + " ".repeat(m[0].length) + q.slice(m.index + m[0].length);
      g.lastIndex = 0;
    }
  }
  return { found: out, q, unread };
}

// (2.2.22) dates written other ways, as the words the readers know: "01/01 to 30/06" and "5/3/2024" (day first, as
// the business writes dates; a month over 12 means it was written month first), "first quarter" (Q1), "first half" /
// "H1" (Jan to Jun), "up to 30 June" (till). A lone "5/3" with no range or "on/from/since/till" is left alone
// ("24/7", a ratio), and "5.5%" never reads as a date.
const ORD = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4 };
function dateWords(s) {
  const asWords = (a, b, y) => {
    let d = Number(a), m = Number(b);
    if (m > 12 && d <= 12) [d, m] = [m, d];
    if (!d || d > 31 || !m || m > 12) return null;
    return `${d} ${MONTHS[m - 1].toLowerCase()}${y ? ` ${y.length === 2 ? `20${y}` : y}` : ""}`;
  };
  const DM = "(\\d{1,2})[/.](\\d{1,2})";
  return String(s)
    .replace(new RegExp(`\\b(\\d{1,2})[/.\\-](\\d{1,2})[/.\\-]((?:19|20)\\d{2})\\b`, "g"), (all, a, b, y) => asWords(a, b, y) || all)
    .replace(new RegExp(`\\b${DM}\\s*(to|till|until|through|thru|and|-)\\s*${DM}\\b`, "g"), (all, a, b, w, c, d) => { const x = asWords(a, b), z = asWords(c, d); return x && z ? `${x} ${w} ${z}` : all; })
    .replace(new RegExp(`\\b(on|from|since|till|until|between)\\s+${DM}\\b`, "g"), (all, w, a, b) => { const x = asWords(a, b); return x ? `${w} ${x}` : all; })
    .replace(/\b(first|1st|second|2nd|third|3rd|fourth|4th)\s+quarter\b/g, (all, w) => `q${ORD[w]}`)
    // (2.2.24, review: only a half of the year: "first half of september" is not January to June)
    .replace(/(?:\b(?:first|1st)\s+half\b|\bh1\b)(?!\s+of\s+(?!(?:the\s+|this\s+|last\s+|next\s+)?year\b|(?:19|20)\d{2}\b))/g, "from jan to jun")
    .replace(/(?:\b(?:second|2nd)\s+half\b|\bh2\b)(?!\s+of\s+(?!(?:the\s+|this\s+|last\s+|next\s+)?year\b|(?:19|20)\d{2}\b))/g, "from jul to dec")
    // ("jul-sep", "jan - mar 2024": a hyphen between two months is a range)
    .replace(new RegExp(`\\b(${MONTH_WORDS})\\s*[-–]\\s*(${MONTH_WORDS})\\b`, "g"), "$1 to $2")
    // (2.2.59, full review 24 Dec 2026: "first half of 2026" was refused) "from jan to jun of 2026" (with "this year" it is read by
    // period-ai.js, as before; with two years, "jan to mar in 2025 and 2026", the reader for two years has it)
    .replace(new RegExp(`\\b(${MONTH_WORDS})\\s+(to|till|until)\\s+(${MONTH_WORDS})\\s+(?:of|in)\\s+(?=(?:19|20)\\d{2}\\b(?!.*\\b(?:19|20)\\d{2}\\b))`, "g"), "$1 $2 $3 ")
    .replace(new RegExp(`\\bup\\s*to\\s+(?=(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?(?:${MONTH_WORDS})\\b)`, "g"), "till ");
}
// (2.2.22) A period with no year of its own ("1 Jan to 30 Jun", "in March", "till June", "1 to 15" in a month) and
// the year or month the question names: the days of that year / month, ONE period (live 25 Nov 2026: "wastage this
// year 1 Jan to 30 Jun" compared Jan-Jun with the whole year). With two years ("this year vs last year 1 Jan to 31
// Mar", "... compared with last year") the same days of each year. Named with "vs", "and", "or" between them, two
// periods stay two (asked on purpose). found: [{ at, text, p, noYear?, inYear? }] in question order.
const BETWEEN_TWO = /\b(vs|versus|compared?|comparing|comparison|against|than|and|or|with)\b/;
function placeInside(found, q, question, A, E) {
  const dropped = [];
  const yearOfP = f => Number(f.p.from.slice(0, 4));
  const years = found.filter(f => !f.noYear && f.p && !f.p.pending && f.p.kind === "year");
  const loose = found.filter(f => f.noYear && f.inYear);
  // a day range in the month asked: "this month 1 to 15", "last month from 5th to 20th"
  const months = found.filter(f => !f.noYear && f.p && f.p.kind === "month");
  if (months.length === 1 && !loose.length) {
    const m = q.match(/\b(?:from\s+|between\s+)?(\d{1,2})(?:st|nd|rd|th)?\s*(?:to|till|until|through|thru|and|-)\s*(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:%|percent|days?|weeks?|months?|years?|k\b|m\b))/);
    if (m) {
      const { y, m: mo } = ymd(months[0].p.from), d1 = Number(m[1]), d2 = Number(m[2]), last = Number(monthEnd(months[0].p.from).slice(8));
      if (d1 >= 1 && d1 <= d2 && d2 <= last) {
        const from = make(y, mo, d1), to = make(y, mo, d2);
        found.push({ at: m.index, text: m[0], p: spanOf(from, to, range(from, to), A) });
        found.sort((a, b) => a.at - b.at);
      }
    }
  }
  if (loose.length === 1 && years.length) {
    const l = loose[0];
    if (years.length >= 2 || years[0].base) {
      // the same days in each year named: the loose words go, each year becomes those days of it
      for (const yr of years) { const p = l.inYear(yearOfP(yr)); if (p) yr.p = p; }
      if (years.length >= 2) { dropped.push(l); found.splice(found.indexOf(l), 1); }
    } else {
      const p = l.inYear(yearOfP(years[0]));
      if (p) l.p = p;
    }
  }
  // one period inside the other, nothing joining them as two: the inner one is the period
  if (found.length === 2 && !found.some(f => f.base || f.p.pending)) {
    const [a, b] = found;
    const inside = (x, y) => x.p.from >= y.p.from && x.p.to <= y.p.to && !(x.p.from === y.p.from && x.p.to === y.p.to) && ["year", "month", "quarter"].includes(y.p.kind);
    const outer = inside(b, a) ? a : inside(a, b) ? b : null;
    if (outer) {
      const first = found[0], second = found[1];
      const gap = q.slice(first.at + first.text.length, second.at);
      // (the words between them as written: "this year vs 1 Jan to 30 Jun" keeps the comparison)
      const lowered = ` ${String(question).toLowerCase()} `;
      if (!BETWEEN_TWO.test(gap) && !/\b(vs|versus|compared?|comparing|against)\b/.test(lowered)) { dropped.push(outer); found.splice(found.indexOf(outer), 1); }
    }
  }
  return dropped;
}

// (2.2.51, live 22 Dec 2026: "sales on 15 Dec and was it better than the same day last week" compared 15 Dec 2025 with the
// last week of the data) "the same day last week / last month / last year", "the day a week before", "a week earlier"
// next to a day the question names is that day moved back: written as that date, so it is read as the second period
// (review: "the week before 15 Dec", "1-15 Dec vs the year before" are no single days) "the same day last week" says it
// in so many words; "a week before / earlier", "the week before" only right after a comparison word ("than", "vs",
// "compared with"), and only next to ONE day named (no range)
const SAME_DAY = /\b(?:(?:on\s+|than\s+|with\s+|to\s+|vs\.?\s+|versus\s+)?(?:the\s+)?same\s+day\s+(?:of\s+|in\s+)?(?:the\s+)?(?:last|previous|prior|a)\s+(week|month|year)|(?:than|with|to|vs\.?|versus|against)\s+(?:the\s+)?(?:same\s+)?day\s+(?:a|one)\s+(week|month|year)\s+(?:before|earlier|ago)|(?:than|with|to|vs\.?|versus|against)\s+(?:a|one)\s+(week|month|year)\s+(?:before|earlier)|(?:than|with|to|vs\.?|versus|against)\s+(?:the\s+)?(?:same\s+day\s+(?:of\s+)?)?(?:the\s+)?(week|month|year)\s+before)\b(?!\s+last)/i;
// (2.2.51, live 22 Dec 2026: "total sales since 1 Dec" was asked back; "sales from 1 Dec 2025" was read as that one day)
// "since / from / starting / after <a day>" with no end: from that day to the latest date with data. A day named without
// its year is the latest such day on or before that date. Written as a range ("from 1 Dec 2025 to 6 Oct 2026").
function openRange(question, anchor) {
  const text = String(question || "");
  const M = `(${MONTH_WORDS})`;
  // (review: "1 Dec - 5 Dec": a dash is followed by a space, never a word boundary)
  const END = "(?!\\s*(?:[-–]|(?:to|till|until|through|thru|and|up\\s+to)\\b))";
  const re1 = new RegExp(`\\b(since|from|starting(?:\\s+from)?|beginning|after)\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${M}\\b\\.?(?:,?\\s+(\\d{4}))?${END}`, "i");
  const re2 = new RegExp(`\\b(since|from|starting(?:\\s+from)?|beginning|after)\\s+${M}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?${END}`, "i");
  let m = text.match(re1), d, mo, y, word;
  if (m) { word = m[1]; d = Number(m[2]); mo = monthNo(m[3].toLowerCase()); y = m[4]; }
  else { m = text.match(re2); if (!m) return text; word = m[1]; mo = monthNo(m[2].toLowerCase()); d = Number(m[3]); y = m[4]; }
  if (!(d >= 1 && d <= 31 && mo >= 1)) return text;
  // (an end after it, also after a year the match stopped short of: "from 1 Jan 2024 to 15 Feb 2024" is a range of its own;
  // review: another period named after it, "since 1 Dec compared to last year", "from 15 Dec last year": not read here)
  const after = text.slice(m.index + m[0].length);
  if (/^\s*(?:,?\s*\d{4})?\s*(?:[-–]|(?:to|till|until|through|thru|and|up\s+to)\b)/i.test(after) || (!y && /^,?\s*\d{4}\b/.test(after))) return text;
  if (/\b(?:(?:last|previous|prior|this|next|same)\s+(?:year|month|week|quarter|period)|(?:19|20)\d\d|ytd|mtd|yoy|vs\.?|versus|compared|against)\b/i.test(after)) return text;
  const iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  let year = y ? Number(y) : Number(anchor.slice(0, 4));
  if (!y && iso(year, mo, d) > anchor) year -= 1;
  const t = new Date(Date.UTC(year, mo - 1, d));
  if (t.getUTCMonth() !== mo - 1) return text;
  if (/^after$/i.test(word)) t.setUTCDate(t.getUTCDate() + 1);
  const from = t.toISOString().slice(0, 10);
  if (from > anchor) return text;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmt = iso2 => `${Number(iso2.slice(8, 10))} ${MON[Number(iso2.slice(5, 7)) - 1]} ${iso2.slice(0, 4)}`;
  return text.replace(m[0], `from ${fmt(from)} to ${fmt(anchor)}`);
}
// (2.2.55, 130 new questions: "are we selling more than twelve months ago" and "how many selling days are left before the month
// closes" were asked back) everyday ways of saying a period this reader knows, written as it knows them. The answer names the
// period it used, as always.
// (review: a first version read "more than a year ago" as a comparison, dropped "vs now" and found periods in customers' names)
// A question read wrongly is worse than one asked back, so at most ONE rewrite, and only when the words are the question's one
// time ("this month vs a year ago" stays), no part of a name ("Full Year Trading"), and followed by the end of the question or
// a word that goes on after a period. Everything else stays as typed.
const AGO_NUM = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const UNIT = "(week|month|quarter|year)";
const OTHER_TIME = new RegExp(`\\b(?:now|today|yesterday|tomorrow|tonight|(?:this|current|last|past|previous|prior|next|coming|latest|same|recent)\\s+(?:\\w+\\s+)?(?:day|week|month|quarter|year|period)s?|(?:19|20)\\d{2}|q[1-4]|h[12]|(?:week|wk|w)\\s*(?:no\\.?\\s*)?\\d{1,2}|mtd|ytd|qtd|wtd|to\\s+date|ago|days?\\s+of|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|weekdays?|weekends?|mornings?|evenings?|nights?|(?:first|second|third|fourth|final|middle|half|rest|remainder|1st|2nd|3rd|4th)|${MONTH_WORDS})\\b|\\b\\d{1,2}[/.-]\\d{1,2}\\b`, "i");
// (review round 2: "in the month with the highest wastage", "past year and 3 months": no "with", no "and")
const GOES_ON = "(?=\\s*(?:[?.!,;)]|$|(?:by|per|for|in|at|split|so\\s+far|each|on)\\b(?!\\s+(?:which|what|whom|the\\s+(?:most|least|highest|lowest|best|worst|biggest|smallest|top|bottom))\\b)))";
// what is owed or in stock is a state; a flow beside it ("credit sales today", "stock loaded today") is not
const STATE = /\b(?:outstanding|overdue|unpaid|owe[sd]?|owing|receivables?|debts?|stock|inventory)\b/i;
// (review round 2: a list of flow words is never complete ("stock moved today", "debts cleared today")) so every other word of the
// question must be one that asks, counts or names a list
const BESIDE_STATE = new Set(("a an the what whats which who how much many is are was do does did we us our you they them i me my show give list tell get see please total overall amount amounts value values figure "
  + "money sum number count quantity qty level levels position balance balances of in on hand for to from at by per each every wise have has still currently current all open top bottom highest lowest most least biggest largest best "
  + "outstanding overdue unpaid owe owes owed owing receivable receivables debt debts stock stocks inventory invoice invoices bill bills due "
  + "customer customers shop shops outlet outlets store stores item items product products sku skus brand brands category categories route routes salesman salesmen rep reps area areas region regions city cities depot depots branch branches warehouse warehouses van vans vehicle vehicles channel channels").split(" "));
const PLAIN_PERIODS = [
  // a comparison: "vs / compared to a year ago"; "than" only after a comparing word, never an age ("older than a year ago",
  // "stopped buying more than a year ago")
  { re: new RegExp(`\\b(vs\\.?|versus|against|compared\\s+(?:to|with)|(?:better|worse|higher|lower|bigger|smaller|stronger|weaker|fewer)\\s+than)\\s+(?:in\\s+|at\\s+|it\\s+was\\s+|we\\s+(?:did|sold)\\s+)?(?:the\\s+)?(?:(a|one|1)\\s+${UNIT}\\s+(?:ago|back)|(?:twelve|12)\\s+months\\s+(?:ago|back)|(?:this\\s+|same\\s+)time\\s+last\\s+year)${GOES_ON}`, "i"), to: m => `${m[1]} last ${(m[3] || "year").toLowerCase()}` },
  // (review round 2: "do we have customers who stopped buying more than a year ago" is an age) only our own doing stands between
  { re: new RegExp(`(?<=^\\s*(?:are|is|do|does|did|have|has)\\s+(?:we|they|(?:our|the)\\s+\\w+|sales|wastage|returns)(?:\\s+(?:sell|selling|sold|earn|earning|earned|make|making|made|do|doing|done|collect|collecting|collected|visit|visiting|visited|return|returning|returned|waste|wasting|wasted|load|loading|loaded|spend|spending|get|getting|any|much|still|a|lot)){0,3}\\s+)(more|less)\\s+than\\s+(?:in\\s+|at\\s+)?(?:(a|one|1)\\s+${UNIT}\\s+(?:ago|back)|(?:twelve|12)\\s+months\\s+(?:ago|back))${GOES_ON}`, "i"), to: m => `${m[1]} than last ${(m[3] || "year").toLowerCase()}` },
  // "3 months ago" is that month, "two years ago" that year (as "3 days ago" is that day)
  { re: new RegExp(`(?<!\\b(?:than|vs|vs\\.|versus|against|with|since|over|within|until|till|before|after|from|between|to|and|or|not|last|past|every|least|most|about|around|nearly|almost|up|max|maximum|min|minimum|prior|previous|starting|beginning|earlier|older|newer|roughly|approximately|by|as\\s+of|just|only)\\s)(?<![-–.,\\d]\\s?)\\b(\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven)\\s+(months|years)\\s+(?:ago|back)${GOES_ON}`, "i"),
    to: (m, Y, M) => {
      const k = Number(m[1]) || AGO_NUM[m[1].toLowerCase()] || 0;
      if (k < 2 || k > 11) return null;
      if (/^years$/i.test(m[2])) return `in ${Y - k}`;
      const d = new Date(Date.UTC(Y, M - 1 - k, 1));
      return `in ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    } },
  // "over the past year" is the twelve months up to now, never the calendar year before (not where two spans are compared)
  { re: new RegExp(`\\b(?:the\\s+)?past\\s+${UNIT}${GOES_ON}`, "i"), not: /\b(?:growth|grow\w*|grew|change[ds]?|compar\w*|vs|versus|than)\b/i, to: m => ({ week: "last 7 days", month: "last 30 days", quarter: "last 3 months", year: "last 12 months" })[m[1].toLowerCase()] },
  { re: new RegExp(`\\b(?:the\\s+)?(?:last|past|previous)\\s+couple\\s+of\\s+(days|weeks|months|years)${GOES_ON}`, "i"), to: m => `last 2 ${m[1]}` },
  // "over the last few weeks", "in recent months": three of them (the answer says which)
  { re: new RegExp(`\\b(?:the\\s+)?(?:last|past|previous)\\s+(?:few|several)\\s+(days|weeks|months)${GOES_ON}`, "i"), to: m => `last 3 ${m[1]}` },
  { re: new RegExp(`\\b(?:in|over|during)\\s+(?:the\\s+)?recent\\s+(weeks|months)${GOES_ON}`, "i"), to: m => `last 3 ${m[1]}` },
  { re: new RegExp(`\\b(?:the\\s+)?(?:last|past)\\s+half[\\s-](?:a\\s+)?year${GOES_ON}`, "i"), to: () => "last 6 months" },
  // the one that is running: "since the start of the year", "the whole month", "all year", "sales of the month"
  { re: new RegExp(`\\b(?:since|from)\\s+(?:the\\s+)?(?:start|beginning)\\s+of\\s+(?:the\\s+)?${UNIT}${GOES_ON}`, "i"), to: m => `this ${m[1]}` },
  { re: new RegExp(`\\b(?:in|for|over|during|throughout|within)\\s+(?:the\\s+)?(?:whole|full|entire)\\s+${UNIT}${GOES_ON}|\\bthe\\s+(?:whole|entire)\\s+${UNIT}${GOES_ON}`, "i"), not: /\btargets?\b/i, to: m => `this ${m[1] || m[2]}` },
  { re: new RegExp(`\\ball\\s+(week|month|year)(?:\\s+long)?${GOES_ON}`, "i"), not: /\btargets?\b/i, name: true, to: m => `this ${m[1]}` },
  { re: new RegExp(`(?<!\\b(?:days?|dates?|weeks?|months?|quarters?|times?|parts?|start|beginning|end|last|rest)\\s)\\b(?:of|for|in|during|within|throughout)\\s+the\\s+${UNIT}${GOES_ON}`, "i"), name: /^of/i, to: m => `this ${m[1]}` },
  // what is left or needed "before the month closes", "by month end" is about the month that is running
  { re: new RegExp(`\\b(?:before|by|until|till)\\s+(?:the\\s+)?(?:end\\s+of\\s+(?:the\\s+)?${UNIT}|${UNIT}(?:['’]?s)?[\\s-]+end|${UNIT}\\s+(?:closes|ends|finishes|is\\s+over))(?=\\s*(?:[?.!,;)]|$|(?:by|per|for|to\\s+(?:reach|hit|meet|get))\\b))`, "i"),
    only: /\b(?:days?\s+(?:are\s+|is\s+|do\s+we\s+have\s+)?(?:left|remain\w*)|(?:left|remain\w*)\s+days|must|need\w*|have\s+to|has\s+to|required?|to\s+(?:reach|hit|meet))\b/i, to: m => `this ${m[1] || m[2] || m[3]}` }
];
function plainPeriods(question, anchor) {
  const t = String(question || "");
  if (t.length > 1000) return t;
  const Y = Number(anchor.slice(0, 4)), M = Number(anchor.slice(5, 7));
  // a capital letter inside the question is a name's; a question typed all in capitals, or In Title Case, has none to go by: that is
  // read from the words OUTSIDE the period (review round 2: "sales value of Open All Year")
  const isNamed = (from, to) => { const w = `${t.slice(0, from)} ${t.slice(to)}`.trim().split(/\s+/).slice(1).filter(x => /^[a-z]/i.test(x)); return !!w.length && w.filter(x => /^[A-Z]/.test(x)).length <= w.length / 2; };
  // a customer may be called "Fresh All Week" or "Brand of the Year", typed in small letters too: where a name goes, those words are its
  const nameSpot = /\b(?:of|for|from|at|to|only|customer|item|product|brand|route|salesman|outlet|shop|store|called|named)\s+(?:[\w'&-]+\s+){0,4}$/i;
  for (const r of PLAIN_PERIODS) {
    const m = t.match(r.re);
    if (!m) continue;
    const rest = `${t.slice(0, m.index)} | ${t.slice(m.index + m[0].length)}`;
    if (OTHER_TIME.test(rest) || (r.not && r.not.test(rest)) || (r.only && !r.only.test(t))) continue;
    const end = m.index + m[0].length;
    if (m.index > 0 && /(?:^|\s)[A-Z]/.test(m[0]) && isNamed(m.index, end)) continue;
    if (r.name && (r.name === true || r.name.test(m[0])) && nameSpot.test(t.slice(0, m.index))) continue;
    const to = r.to(m, Y, M);
    if (!to) continue;
    return `${t.slice(0, m.index)}${to}${t.slice(m.index + m[0].length)}`.replace(/\b(in|over|during|for)\s+(?=in\s)/i, "");
  }
  // "outstanding as of today", "stock right now": the latest there is, no period; only a state, with no flow beside it
  if (STATE.test(t)) {
    const m = t.match(/\b(?:as\s+(?:of|on|at)\s+(?:today|now)|(?:right|just)\s+now|at\s+the\s+moment|at\s+present|currently|today|now)\b(?=\s*(?:[?.!]*\s*$|(?:by|per)\b))/i);
    if (m && m.index > 0 && !(/^[A-Z]/.test(m[0]) && isNamed(m.index, m.index + m[0].length)) && !(/^(?:today|now)$/i.test(m[0]) && /\bstock\s*$/i.test(t.slice(0, m.index))) && `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`.toLowerCase().split(/[^a-z0-9]+/).every(w => !w || /^\d{1,3}$/.test(w) || BESIDE_STATE.has(w))) return `${t.slice(0, m.index)}${t.slice(m.index + m[0].length)}`.replace(/\s+/g, " ");
  }
  return t;
}
function sameDayBefore(question, anchor) {
  const text = String(question || "");
  const m = text.match(SAME_DAY);
  if (!m) return text;
  const unit = (m[1] || m[2] || m[3] || m[4]).toLowerCase();
  const M = `(${MONTH_WORDS})`;
  // (one day named, no range: "1 Dec to 15 Dec vs the year before" is a range compared with its own year before)
  // (review round 2: "sales TO Panda on 15 Dec" is no range) a range is a day followed by a range word, or "between"
  const rest0 = text.replace(m[0], " ");
  const rangeRe = new RegExp(`(?:\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${M}|\\b${M}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?)\\.?(?:,?\\s+\\d{4})?\\s*(?:[-–]|\\b(?:to|till|until|through|thru)\\b)|\\bbetween\\b|\\b(?:from|since)\\b[^.?!]*\\b(?:to|till|until)\\b`, "i");
  if (rangeRe.test(rest0) || /\d\s*[-–]\s*\d/.test(rest0)) return text;
  const dayRe = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${M}\\b|\\b${M}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, "gi");
  if ((text.match(dayRe) || []).length !== 1) return text;
  const day = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${M}\\b\\.?(?:,?\\s+(\\d{4}))?`, "i"))
    || (() => { const x = text.match(new RegExp(`\\b${M}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, "i")); return x ? [x[0], x[2], x[1], x[3]] : null; })();
  if (!day) return text;
  const d = Number(day[1]), mo = monthNo(String(day[2]).toLowerCase());
  if (!(d >= 1 && d <= 31 && mo >= 1)) return text;
  // the year: as written, else the latest such day on or before the data's last date
  let y = day[3] ? Number(day[3]) : Number(anchor.slice(0, 4));
  const iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  if (!day[3] && iso(y, mo, d) > anchor) y -= 1;
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCMonth() !== mo - 1) return text;
  if (unit === "week") t.setUTCDate(t.getUTCDate() - 7);
  else if (unit === "month") { const want = t.getUTCMonth() - 1; t.setUTCDate(1); t.setUTCMonth(want); t.setUTCDate(Math.min(d, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate())); }
  else t.setUTCFullYear(t.getUTCFullYear() - 1);
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const named = `${d} ${MON[mo - 1]} ${y}`, before = `${t.getUTCDate()} ${MON[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
  // both days written in full (the named day with its year), joined by "vs" where the earlier words compare them
  const lead = /^(?:on|than|with|to|vs\.?|versus|against)\s/i.test(m[0]) ? m[0].match(/^\S+\s+/)[0] : "";
  return text.replace(day[0], named).replace(m[0], `${lead}${before}`);
}

function parse(question, anchor, calendar = null, { today = null, changeText = null } = {}) {
  if (!anchor || !/^\d{4}-\d{2}-\d{2}$/.test(anchor)) return null;
  const A = anchor;
  const E = engine(calendar);
  // (security review 3 Dec 2026) Arabic-Indic, Extended Arabic-Indic and full-width digits are digits here too, whatever
  // path calls this ("first ٣ days of march" was read as the first day: the digit was stripped as a symbol)
  question = String(question ?? "").replace(/[٠-٩۰-۹０-９]/g, d => String((d.charCodeAt(0) - (d >= "０" ? 0xFF10 : d >= "۰" ? 0x06F0 : 0x0660)) % 10));
  // (3 Dec 2026, live: "show me todays sales value" was answered for all dates) a period word with a possessive or a
  // plural "s", with or without the apostrophe, reads as the word itself: "todays", "today's", "todays'", "yesterdays",
  // "this weeks", "this week's", "last months", "last years'". ("last days of march" stays as written: a vague plural)
  question = question.replace(/\b(today|yesterday)(?:['’]\s?s|s['’]?)(?![a-z0-9])/gi, "$1")
    .replace(/\b(this|last|next|current|previous|prior)\s+(week|month|quarter|year)(?:['’]\s?s|s['’]?)(?![a-z0-9])/gi, "$1 $2")
    .replace(/\b(this|last|next|current|previous|prior)\s+day['’]\s?s(?![a-z0-9])/gi, "$1 day");
  question = openRange(plainPeriods(sameDayBefore(question, A), A), A);
  // ("year-to-date", "month-on-month": a hyphen between words is a space; "Jul-26", "max-1" keep theirs)
  let q = ` ${dateWords(dashes(question).toLowerCase()).replace(/[^a-z0-9%\- ]+/g, " ").replace(/([a-z])-(?=[a-z])/g, "$1 ").replace(/\s+/g, " ").trim()} `;
  const q0 = q;   // (as written, before the periods found are blanked out: the words around them are read from it)
  const found = [];
  let overUnit = null, sameLastYear = null, prevPeriod = false;
  // "October this year", "March of last year", "this year's October", "Q1 this year": ONE period, the month or
  // quarter of that year (live 23 Oct 2026: "day wise sales of October this year" was read as two periods and
  // answered as Oct 2024 compared with all of 2024). The year is the calendar year of the latest date with data.
  // (3 Dec 2026) parts of a month or year first ("first 10 days of November", "last week of this month"): "last week"
  // and "this month" inside them are not periods of their own
  let partUnread = null, outside = null;
  { const r = readParts(q, A, E); found.push(...r.found); q = r.q; partUnread = r.unread; outside = r.outside; }
  if (!RANGE_WORDS.test(q)) {
    const yearOf = w => Number(A.slice(0, 4)) - (/^(last|previous|prior)$/.test(w) ? 1 : 0);
    const WHICH = "(this|current|latest|last|previous|prior)";
    const SHAPES = [
      { re: new RegExp(`\\b(?:(?:in|for|during|of)\\s+(may)|(${MONTH_WORDS.replace("|may|", "|")}))(?:\\s+month)?(?:\\s+of)?(?:\\s+the)?\\s+${WHICH}\\s+year\\b`), month: m => m[1] || m[2], which: m => m[3] },
      { re: new RegExp(`\\b${WHICH}\\s+years?\\s*s?\\s+(${MONTH_WORDS.replace("|may|", "|")})\\b`), month: m => m[2], which: m => m[1] },
      { re: new RegExp(`\\bq([1-4])(?:\\s+of)?(?:\\s+the)?\\s+${WHICH}\\s+year\\b`), quarter: m => m[1], which: m => m[2] },
      { re: new RegExp(`\\b${WHICH}\\s+years?\\s*s?\\s+q([1-4])\\b`), quarter: m => m[2], which: m => m[1] }
    ];
    for (const s of SHAPES) {
      const g = new RegExp(s.re.source, "g");
      let m;
      while ((m = g.exec(q))) {
        const y = yearOf(s.which(m));
        const p = s.month ? E.named("month", y, monthNo(s.month(m)), A) : E.named("quarter", y, Number(s.quarter(m)), A);
        // ("in May this year": "in" stays with the question, only the period is taken)
        const lead = (m[0].match(/^(?:in|for|during|of)\s+(?=may\b)/) || [""])[0];
        const at = m.index + lead.length, text = m[0].slice(lead.length);
        if (p) found.push({ at, text, p });
        q = q.slice(0, at) + " ".repeat(text.length) + q.slice(at + text.length);
        g.lastIndex = 0;
      }
    }
  }
  // explicit dates and ranges; "today" / "yesterday" are the viewer's real dates (never the latest date with
  // data, which may be days earlier: then the answer says there is no data for that day yet)
  { const r = readRanges(q, A); found.push(...r.found); q = r.q; partUnread = partUnread || r.unread; }
  // (2.2.21) also "day before yesterday", "N days ago" and "tomorrow" (a future day: said to have no data yet)
  const DAYS = [[/\bday before yesterday\b|\bday before yesterday s\b/, 2, "Day before yesterday"], [/\btoday\b|\btoday s\b/, 0, "Today"],
    [/\byesterday\b|\byesterday s\b/, 1, "Yesterday"], [/\btomorrow\b|\btomorrow s\b/, -1, "Tomorrow"], [/\b(\d{1,3}) days? ago\b/, null, null]];
  for (const [re, back0, name0] of DAYS) {
    const m = q.match(re);
    if (!m) continue;
    const back = back0 === null ? Number(m[1]) : back0;
    const name = name0 || `${back} day${back === 1 ? "" : "s"} ago`;
    const d = addDays(today || localToday(), -back);
    found.push({ at: m.index, text: m[0], p: { ...period(name, d, d, "day"), display: `${name} (${range(d, d)})` } });
    q = q.slice(0, m.index) + " ".repeat(m[0].length) + q.slice(m.index + m[0].length);
  }
  // (3 Dec 2026) weeks by number, before "last week" and the years ("last week 20" is not last week, "week 20 2026"
  // is not all of 2026): the report's own week of that number (named). No year: the latest one that has started
  // by the latest date with data. A week the report's dates don't have is said (missing), never another period.
  let missing = null, weekUnread = null, ask = null, scope = null;
  const missingText = [], alsoRead = [];
  {
    const neg = q.match(NEG_WEEK);
    if (neg) { weekUnread = tidyWords(neg[0]); q = q.slice(0, neg.index) + " ".repeat(neg[0].length) + q.slice(neg.index + neg[0].length); }
    // (3 Dec 2026) ranges of weeks first ("week 2 to week 12 this year"), each from the first date of its first week to
    // the last date of its last, the report's own weeks. The year: each week's own; one year for the whole range (both
    // weeks in it); none: the latest range that has started by the latest date with data, the year being the last
    // week's (a first number greater than the last = the first week is in the year before: "week 50 to week 3").
    // Two years written with the first week after the last ("week 12 2026 to week 2 2026"): read the other way round,
    // and said. One year for both with the first number greater ("week 12 to week 2 2026"): either the year before to
    // that year, or the weeks the other way round; asked with both, never guessed. A week the dates don't have: said.
    const ay = Number(A.slice(0, 4)), yearOfWord = w => ay - (/^(last|previous|prior)$/.test(w) ? 1 : 0);
    const gr = new RegExp(WEEK_RANGE.source, "g");
    let r;
    while ((r = gr.exec(q))) {
      const at = r.index, text = r[0].trim();
      // "route w2-w12": a code (neither week is read as a period); "by area week 2 to 12" is no code
      if (!/week|wk/.test(r[0]) && WEEK_CODE_BEFORE.test(q.slice(Math.max(0, at - 16), at))) { q = q.slice(0, at) + " ".repeat(r[0].length) + q.slice(at + r[0].length); gr.lastIndex = 0; continue; }
      if (r[6] === "and" && r[1] !== "between") continue;                          // "week 2 and week 12": two weeks
      // (3 Dec 2026, security review) another joiner and week number right after a range ("week 2 to week 5 to week 9",
      // "week 2 to week 5 and week 9 to week 12", "week 2-5, 9-12"): not read (it became two ranges compared), unless
      // the question compares
      const more = q.slice(at + r[0].length).match(/^\s*(?:(?:to|till|until|through|thru|and|-|,)\s*(?:(?:week|wk)s?\s*|w)?\d+|(?:(?:week|wk)s?\s*|w)?\d{1,2}\s*(?:to|till|until|through|thru|-)\s*(?:(?:week|wk)s?\s*|w)?\d+)(?:\s*(?:to|till|until|through|thru|and|-)\s*(?:(?:week|wk)s?\s*|w)?\d+)*(?:\s+(?:of\s+|in\s+)?(?:19|20)\d{2}(?!\d))?/);
      if (more && !/\b(vs|versus|compar\w*|against|than)\b/.test(q)) {
        weekUnread = weekUnread || tidyWords(`${r[0]}${more[0]}`);
        q = q.slice(0, at) + " ".repeat(r[0].length + more[0].length) + q.slice(at + r[0].length + more[0].length);
        gr.lastIndex = 0;
        continue;
      }
      const n1 = Number(r[4]), n2 = Number(r[7]);
      const W = r[3] ? Number(r[3]) : r[2] ? yearOfWord(r[2]) : r[9] ? yearOfWord(r[9]) : null;
      let y1 = r[5] ? Number(r[5]) : null, y2 = r[8] ? Number(r[8]) : null, whole = null;
      if (y1 && !y2) y2 = W ?? (n2 >= n1 ? y1 : y1 + 1);
      else if (!y1 && y2 && W) y1 = W;
      else if (!y1) whole = y2 ?? W;
      if (!y1 && whole == null) {
        // no year by the range: the one year the question names elsewhere (never one of two compared)
        const rest = q.slice(0, at) + " ".repeat(r[0].length) + q.slice(at + r[0].length);
        const hits = /\b(vs|versus|compar\w*|against|than|same)\b/.test(rest) ? [] : [...rest.matchAll(LONE_YEAR)];
        const h = hits.length === 1 ? hits[0] : null;
        if (h && !(h[2] && /\b(top|bottom|first|best|worst|route|item|customer|salesman|code|no|number|id|sku|account|above|below|over|under|than|least|most)\s*$/.test(rest.slice(Math.max(0, h.index - 16), h.index)))) {
          whole = h[1] ? yearOfWord(h[1]) : Number(h[2]);
          alsoRead.push(h[0].trim());
          q = q.slice(0, h.index) + " ".repeat(h[0].length) + q.slice(h.index + h[0].length);
        }
      }
      let res;
      if (y1) {
        res = E.weekRange(n1, y1, n2, y2, A);
        if (res.reversed) { res = E.weekRange(n2, y2, n1, y1, A); if (res.p) scope = `(You wrote week ${n1} ${y1} first: read as week ${n2} ${y2} to week ${n1} ${y1}.)`; }
      } else if (whole != null && n1 > n2) {
        const choices = [[n2, whole, n1, whole], [n1, whole - 1, n2, whole]].map(([a, ya, b, yb]) => ({ x: E.weekRange(a, ya, b, yb, A), words: ya === yb ? `week ${a} to week ${b} ${yb}` : `week ${a} ${ya} to week ${b} ${yb}` })).filter(c => c.x.p)
          .sort((a, b) => daysBetween(a.x.p.from, a.x.p.to) - daysBetween(b.x.p.from, b.x.p.to));   // (the shorter one first; both offered)
        res = choices.length ? { ask: { said: tidyWords(text), choices: choices.map(c => ({ label: c.x.p.short, words: c.words })) } } : E.weekRange(n2, whole, n1, whole, A);
      } else if (whole != null) res = E.weekRange(n1, whole, n2, whole, A);
      else {
        res = E.weekRange(n1, n1 > n2 ? ay - 1 : ay, n2, ay, A);
        if (!res.p || res.p.from > A) { const before = E.weekRange(n1, n1 > n2 ? ay - 2 : ay - 1, n2, ay - 1, A); if (before.p) res = before; }
        if (res.missing) res = { missing: res.missing.replace(/ of \d{4}$/, "") };
      }
      if (res.p) found.push({ at, text, p: res.p });
      else if (res.ask) { ask = ask || res.ask; missingText.push(text); }
      else { missing = missing || res.missing || `week ${n1} to week ${n2}`; missingText.push(text); }
      q = q.slice(0, at) + " ".repeat(r[0].length) + q.slice(at + r[0].length);
      gr.lastIndex = 0;
    }
    const g = new RegExp(WEEK_NO.source, "g");
    let m;
    while ((m = g.exec(q))) {
      const text = m[0].trim(), at = m.index;
      if (WEEK_CODE_BEFORE.test(q.slice(Math.max(0, at - 16), at))) continue;   // "route w20": a code
      const rest = q.slice(at + m[0].length);
      // (a range of weeks the range reader couldn't read: said, and its last week is never read as a period of its own,
      // so it is never offered alone; live 3 Dec 2026: "For week 12 this year" was offered for "week 2 to week 12")
      if (WEEK_RANGE_AFTER.test(rest)) {
        const tail = rest.match(/^\s*(?:to|till|until|through|thru|-)\s*(?:(?:weeks?|wks?)\s*|w)?\d+/)[0];
        weekUnread = weekUnread || tidyWords(`${m[0]}${tail}`);
        q = q.slice(0, at) + " ".repeat(m[0].length + tail.length) + q.slice(at + m[0].length + tail.length);
        g.lastIndex = 0;
        continue;
      } else {
        const n = Number(m[3]), which = m[6] || m[1];
        const y = m[4] || m[2] ? Number(m[4] || m[2]) : m[5] ? fullYear(m[5]) : which ? Number(A.slice(0, 4)) - (/^(last|previous|prior)$/.test(which) ? 1 : 0) : null;
        let p = y ? E.named("week", y, n, A) : E.named("week", Number(A.slice(0, 4)), n, A);
        if (!y && (!p || p.from > A)) p = E.named("week", Number(A.slice(0, 4)) - 1, n, A);
        if (p) found.push({ at, text, p });
        else { missing = missing || `week ${n}${y ? ` of ${y}` : ""}`; missingText.push(text); }
      }
      q = q.slice(0, at) + " ".repeat(m[0].length) + q.slice(at + m[0].length);
      g.lastIndex = 0;
    }
  }
  for (const { re, kind } of PATTERNS) {
    let m;
    const g = new RegExp(re.source, "g");
    while ((m = g.exec(q))) {
      const text = m[0];
      const at = m.index;
      if (kind === "sameLastYear") sameLastYear = { at, text };
      // ("month on month trend": a trend by month, read by the shape reader; "month on month change" compares)
      else if (kind === "over") { if (/\btrend/.test(q) && !CHANGE_WORDS.test(` ${String(question).toLowerCase()} `)) continue; overUnit = m[1]; }
      else if (kind === "overAbbr") {
        // "wow" and "mom" are also ordinary words ("wow but I didn't ask this", live 21 Oct 2026, was answered
        // as week over week): only a comparison when written WoW / MoM, or with something to measure or compare
        if (!AMBIGUOUS_ABBR.test(m[1]) || new RegExp(`\\b${m[1] === "wow" ? "WoW" : "MoM"}\\b`).test(String(question)) || DATA_CUE.test(` ${q.slice(0, at)} ${q.slice(at + m[0].length)} `)) overUnit = OVER[m[1]];
        else continue;
      }
      else if (kind === "prevPeriod") prevPeriod = { at, text };
      else if (kind === "rolling") {
        const n = Number(m[2]) || NUM[m[2]];
        const unit = unitWord(m[3]);
        if (!n || n > 366) continue;
        const p = /previous|prior/.test(m[1]) ? { pending: { n, unit } } : E.rolling(n, unit, A);
        found.push({ at, text, p });
      } else if (kind === "current") found.push({ at, text, p: E.current(m[2], A) });
      else if (kind === "toDate") {
        const unit = TO_DATE[m[1]] || m[1].split(/\s+/)[0];
        found.push({ at, text, p: withName(E.current(unit, A), `${cap(unit)} to date`) });
      } else if (kind === "last" || kind === "maxMinus1") {
        const unit = kind === "last" ? m[2] : m[1];
        const before = q.slice(Math.max(0, at - 40), at).replace(/\s+/g, " ");
        const base = BASE_BEFORE.test(before) ? unit : null;
        // ("growth over last year": "over" only joined the two periods; it goes with them)
        const prep = base ? (before.match(/\b(over|on|from|since)\s*$/) || [])[1] : null;
        found.push({ at, text, p: E.last(unit, A), base, prep, byCode: true });
      }
      else if (kind === "next") found.push({ at, text, p: E.next(m[2], A) });
      // blank the match out so "last month" inside "last 3 months" etc. is not read twice
      q = q.slice(0, at) + " ".repeat(text.length) + q.slice(at + text.length);
      g.lastIndex = 0;
    }
  }
  // Named periods ("July 2025 vs July 2026", "sales in Q3 2025"), unless the question gives a range or exact dates
  // (2.2.22: then still a year, "2023 from 1 Jan to 30 Jun", when the range has no year of its own: its days in 2023)
  const rangeAsked = RANGE_WORDS.test(q), looseRange = found.some(f => f.noYear);
  if (!rangeAsked || looseRange) {
    for (const { re, unit } of NAMED) {
      if (rangeAsked && unit !== "year") continue;
      const g = new RegExp(re.source, "g");
      let m;
      while ((m = g.exec(q))) {
        const text = m[0], at = m.index;
        let p = null;
        if (unit === "month") p = E.named("month", fullYear(m[2]), monthNo(m[1]), A);
        else if (unit === "quarter") p = E.named("quarter", fullYear(m[2]), Number(m[1]), A);
        else if (unit === "quarterYearFirst") p = E.named("quarter", Number(m[1]), Number(m[2]), A);
        else if (unit === "quarterLatest") {
          const y = Number(A.slice(0, 4));
          p = E.named("quarter", y, Number(m[1]), A);
          if (!p || p.from > A) p = E.named("quarter", y - 1, Number(m[1]), A);
          const n = Number(m[1]);
          if (p) { found.push({ at, text, p, noYear: true, inYear: Y => E.named("quarter", Y, n, A) }); q = q.slice(0, at) + " ".repeat(text.length) + q.slice(at + text.length); g.lastIndex = 0; continue; }
        }
        else if (unit === "monthLatest") {
          const n = monthNo(m[1] || m[2]), y = Number(A.slice(0, 4));
          p = E.named("month", y, n, A);
          if (!p || p.from > A) p = E.named("month", y - 1, n, A);
          if (p) { found.push({ at, text, p, noYear: true, inYear: Y => E.named("month", Y, n, A) }); q = q.slice(0, at) + " ".repeat(text.length) + q.slice(at + text.length); g.lastIndex = 0; continue; }
        } else {
          // "route 2019", "top 2000 customers", "2000 items": a code or a count, not the year
          const before = q.slice(Math.max(0, at - 16), at), after = q.slice(at + text.length, at + text.length + 14);
          if (/\b(top|bottom|first|best|worst|route|item|customer|salesman|code|no|number|id|sku|account)\s*$/.test(before)
            || /^\s*(items?|customers?|routes?|units?|pcs|pieces|kg|records?|rows?|outlets?|shops?|stores?)\b/.test(after)) continue;
          // (2.2.26) "order value above 2000", "more than 2024 units", "at least 2000": an amount to compare with, never
          // the year (live test 26 Nov 2026: "cancelled order value above 2000 last month" was answered as Aug 2024
          // compared with the year 2000). "over 2023" stays a year when the report could have that year.
          // ("higher in 2024 than 2023" keeps its years: only "more than", "less than" ... directly before the number)
          if (/\b(above|below|under|(?:more|less|greater|fewer|higher|lower|bigger|smaller|larger) than|at least|at most|exceeds?|exceeding|exceeded|equals?|equal to|minimum of|maximum of|atleast|atmost|worth)\s*$/.test(before)) continue;
          if (/\bover\s*$/.test(before) && (Number(m[1]) > Number(A.slice(0, 4)) + 1 || Number(m[1]) < Number(A.slice(0, 4)) - 10)) continue;
          p = E.named("year", Number(m[1]), 0, A);
        }
        if (p) found.push({ at, text, p });
        q = q.slice(0, at) + " ".repeat(text.length) + q.slice(at + text.length);
        g.lastIndex = 0;
      }
    }
  }
  // (2.2.68) "sales same month last year", nothing else named: that part of last year (the month of the last date with data); "vs same month last year": this one with it
  if (!found.length && sameLastYear && !overUnit) {
    const unit = (sameLastYear.text.match(/\b(day|week|month|quarter)\b/) || [])[1] || "year", now = E.current(unit, A), was = E.yearEarlier(now);
    const against = /\b(?:vs|versus|compared?\s+(?:to|with)|against|than|over)\s+(?:the\s+)?$/.test(q0.slice(0, sameLastYear.at));
    if (was) { found.push({ at: sameLastYear.at, text: sameLastYear.text, p: against ? now : was }); if (!against) sameLastYear = null; }
  }
  // (a week asked for that the report's dates don't have, or a range of weeks: said by the caller)
  if (!found.length && !overUnit) {
    if (!missing && !weekUnread && !ask && !partUnread && !outside) return null;
    const cleaned = [...missingText, ...alsoRead, ...(outside ? [outside.words] : [])].reduce((s, t) => s.replace(new RegExp(`(?:\\b(?:in|for|during|of)\\s+(?:the\\s+)?)?\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s\\W]+")}\\b`, "i"), " "), ` ${dashes(question)} `).replace(/\s+/g, " ").trim();
    return { anchor: A, periods: [], compare: null, cleaned, ...(missing ? { missing } : {}), ...(weekUnread || partUnread ? { unread: weekUnread || partUnread } : {}), ...(ask ? { ask } : {}), ...(outside ? { outside } : {}) };
  }
  found.sort((a, b) => a.at - b.at);
  // "last 3 months vs previous 3 months": the window just before the first one.
  for (const f of found) {
    if (!f.p.pending) continue;
    const base = found.find(x => x !== f && x.p.rolling && x.p.rolling.unit === f.p.pending.unit && x.p.rolling.n === f.p.pending.n);
    f.p = base ? E.previousOf(base.p) : E.rolling(f.p.pending.n, f.p.pending.unit, A);
    f.byCode = Boolean(base);
  }
  const unread = weekUnread || partUnread || periodWordsNotRead(found, q0, A, E);
  const dropped = placeInside(found, q, question, A, E);
  // (2.2.68) "oct, nov, dec 2025", "q1 q2 q3 q4 last year": the one year said is the year of them all ("november vs november 2025" is two years)
  {
    const loose = found.filter(f => f.noYear && f.inYear), years = found.filter(f => !f.noYear && f.p.kind === "year" && !f.base), dated = found.filter(f => !f.noYear && ["month", "quarter"].includes(f.p.kind) && /\b(?:(?:19|20)\d{2}|(?:last|previous|this) year)\b/i.test(f.text));
    const of = f => Number(f.p.from.slice(0, 4)), Y = years.length === 1 && !dated.length && loose.length > 1 ? of(years[0]) : !years.length && dated.length === 1 ? of(dated[0]) : null;
    if (Y && found.length === loose.length + 1 && !(dated.length && loose.some(f => f.p.kind === dated[0].p.kind && f.p.from.slice(5) === dated[0].p.from.slice(5)))) {
      for (const f of loose) { const p = f.inYear(Y); if (p) { f.p = p; f.noYear = false; } }
      if (years.length) { dropped.push(years[0]); found.splice(found.indexOf(years[0]), 1); }
    }
  }
  let periods = found.map(f => ({ ...f.p, text: f.text.trim(), ...(f.noYear ? { noYear: true, inYear: f.inYear } : {}) }));
  // (3 Dec 2026) a range of weeks with a whole year ("week 2 to 12 2025 vs 2026"): the same weeks of that year
  if (periods.length === 2) {
    const wi = periods.findIndex(p => p.weekRange), yi = 1 - wi;
    const s = wi >= 0 && periods[yi].kind === "year" && !periods[yi].weekRange ? E.weeksShifted(periods[wi], (Number((String(periods[yi].short).match(/\b(?:19|20)\d{2}\b/) || [])[0]) || Number(periods[yi].from.slice(0, 4))) - periods[wi].weekRange.year) : null;
    if (s) periods[yi] = { ...s, text: periods[yi].text };
  }
  let compare = null, earlierChosenByCode = false, byUnit = null, unreadHere = null, several = null;
  const comparing = new RegExp(CHANGE_WORDS.source).test(q0.replace(VS_NOT_A_PERIOD, " ")) || /\bthan\b/.test(q0);
  // (2.2.68, audit) three periods or more: "sales jan vs feb vs mar" used the first two and said nothing. Side by side in time they are one
  // span, shown by that unit when they are compared; anything else is asked back
  if (periods.length > 2) {
    const alone = periods.filter((p, i) => !periods.some((x, j) => j !== i && (x.from !== p.from || x.to !== p.to) && p.from <= x.from && x.to <= p.to));   // ("this month vs last month in 2026": 2026 only holds the two)
    const each = alone.filter((p, i) => alone.findIndex(x => x.from === p.from && x.to === p.to) === i);
    if (each.length === 2) { found.splice(0, found.length, ...each.map(p => found[periods.indexOf(p)])); periods = each; }
    else if (each.length > 2) {
      const s = [...each].sort((x, y) => (x.from < y.from ? -1 : 1)), kind = s[0].kind;
      const joined = ["day", "week", "month", "quarter", "year"].includes(kind) && s.every((p, i) => p.kind === kind && (!i || addDays(s[i - 1].to, 1) === p.from));
      if (joined) {
        const p = spanOf(s[0].from, s[s.length - 1].to, range(s[0].from, s[s.length - 1].to), A);
        for (const f of found.slice(1)) dropped.push(f);
        found.splice(1); periods = [{ ...p, partial: s[s.length - 1].partial, text: found[0].text.trim() }];
        if (comparing) { byUnit = kind; several = s.map(p => p.short).join(", "); }
      } else unreadHere = found.map(f => f.text.trim()).join(", ");
    }
  }
  if (overUnit && !periods.length) periods = [E.current(overUnit, A)];
  // (2.2.68, audit: "yoy growth december" was December against November, "mom growth this year" 2026 against 2025)
  const RANK = { day: 1, week: 2, month: 3, quarter: 4, year: 5 };
  // (a span by its length: ten days are less than a month, three years more than one)
  const long = p => RANK[p.kind] || (d => (d > 366 ? 5.5 : d > 92 ? 4.5 : d > 31 ? 3.5 : d > 7 ? 2.5 : 1.5))(daysBetween(p.from, p.to) + 1);
  if (overUnit && periods.length === 1 && !byUnit && long(periods[0]) > RANK[overUnit]) byUnit = overUnit;
  if (sameLastYear && comparing && periods.length > 1) unreadHere = [...found.map(f => f.text.trim()), sameLastYear.text.trim()].join(", ");   // (three to compare, not side by side)
  if (overUnit === "month" && periods.length === 1 && !byUnit && ["span", "day"].includes(periods[0].kind) && periods[0].from.slice(0, 7) === periods[0].to.slice(0, 7) && !sameLastYear && !found[0]?.base) {
    // "mom sales 1 to 10 december": the same days of the month before
    const before = d => { const { y, m, d: n } = ymd(d); return make(y, m - 1, Math.min(n, ymd(make(y, m, 0)).d)); }, p = periods[0], was = period("Same days last month", before(p.from), before(p.to), p.kind);
    compare = { from: { ...was, name: was.short, display: was.short }, to: p };
  } else if (byUnit || unreadHere) { /* one span, shown by its months (weeks, years): nothing to compare it with */ }
  else if (overUnit === "year" && periods.length === 1 && periods[0].kind !== "year" && !sameLastYear && !found[0]?.base) {
    compare = { from: E.yearEarlier(periods[0]), to: periods[0] };
  } else if (periods.length === 2 && periods[0].from === periods[1].from && periods[0].to === periods[1].to && comparing && /^last\b/.test(periods[0].text) && /^(?:previous|prior)\b/.test(periods[1].text)) {
    // (2.2.68, audit) "last month vs previous month": both words name the same month alone; here the second is the one before it
    periods = [periods[0]]; compare = { from: E.previousOf(periods[0]), to: periods[0] };
  } else if (sameLastYear && periods.length === 1) {
    compare = { from: E.yearEarlier(periods[0]), to: periods[0] };
  } else if (periods.length === 1 && found[0]?.base) {
    // "sales compared with last year by region": last year is what this year is compared with
    const now = E.current(found[0].base, A);
    compare = { from: periods[0], to: now };
    periods = [now, periods[0]];
    earlierChosenByCode = true;
  } else if (periods.length === 2 && found[1]?.base === "year" && !found[0].base && (["day", "span", "month", "quarter", "week"].includes(periods[0].kind) || periods[0].weekRange)) {
    // "sales this month vs last year": this month against the same month a year earlier (not all of last year)
    compare = { from: E.yearEarlier(periods[0]), to: periods[0] };
  } else if (periods.length === 2 && found[0]?.base === "year" && /^\s*(?:,|for|in|during)?\s*(?:the\s+)?$/.test(q0.slice(found[0].at + found[0].text.length, found[1].at)) && /^last year$/i.test(periods[0].name || "") && ["month", "quarter", "week"].includes(periods[1].kind) && /^(?:this|last|previous) /i.test(periods[1].name || "")) {
    // (2.2.52, question audit) the same said the other way round, "sales vs last year this month": it compared all of
    // last year with this month
    periods = [periods[1], periods[0]];
    compare = { from: E.yearEarlier(periods[0]), to: periods[0] };
  } else if (periods.length >= 2 && !(periods[0].from === periods[1].from && periods[0].to === periods[1].to)) {
    const [x, y] = periods;
    compare = x.to <= y.to ? { from: x, to: y } : { from: y, to: x };
    const earlier = found[compare.from === x ? 0 : 1];
    earlierChosenByCode = Boolean(earlier && earlier.byCode);
  } else if (periods.length >= 2) {
    // "monthly sales this year vs running total this year": the same period twice is one period, not a comparison
    periods = [periods[0]];
  // (changeText: the question without its figures' own names, so "drop size by area this month" is no comparison)
  } else if (periods.length === 1 && (overUnit || prevPeriod || CHANGE_WORDS.test(` ${String(changeText ?? question).toLowerCase().replace(VS_NOT_A_PERIOD, " ").replace(VS_SOMETHING, " ")} `))) {
    compare = { from: E.previousOf(periods[0]), to: periods[0] };
    earlierChosenByCode = true;
  }
  compare = finishCompare(compare, E, { earlierChosenByCode });
  let cleaned = ` ${dateWords(dashes(question))} `;
  // (the preposition that only introduced the period goes with it: "sales in the last 3 months by month" -> "sales by month")
  const strip = t => { cleaned = cleaned.replace(new RegExp(`(?:\\b(?:in|for|during|over|of|from|on)\\s+(?:the\\s+)?)?\\b${t.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s\\W]+")}\\b`, "i"), " "); };
  for (const f of [...found, ...dropped]) { if (f.prep) strip(`${f.prep} ${f.text}`); strip(f.text); }
  for (const t of [...alsoRead, ...missingText, ...(outside ? [outside.words] : [])]) strip(t);
  if (sameLastYear) strip(sameLastYear.text);
  if (prevPeriod) strip(prevPeriod.text);
  cleaned = cleaned.replace(/\b(month|year|week|quarter|day)[\s-]+(over|on|vs)[\s-]+\1\b/ig, " ");
  if (overUnit) cleaned = cleaned.replace(/\b(mom|yoy|wow|qoq)\b/ig, " ");
  // ("month on month change in wastage %": the change is the comparison itself)
  if (compare) cleaned = cleaned.replace(/\b(?:the\s+)?(?:change|changes|difference|movement|variance)\s+(?:in|of)\s+/ig, " ");
  if (compare) cleaned = cleaned.replace(/\b(vs\.?|versus|compared\s+(to|with)|against)\b/ig, " ").replace(/\bfrom\s+(to\b)?/ig, " ").replace(/\s+to\s*(\?|$)/i, "$1");
  cleaned = cleaned.replace(CALENDAR_WORDS, " ");
  // "in month January 2026", "for the month of March", "during the year 2025": the unit word that only
  // introduced the period goes with it (left behind it would read as a breakdown or block the rules)
  cleaned = cleaned.replace(/\b(?:in|for|during|of|over|on)\s+(?:the\s+)?(?:month|year|week|quarter|day)(?:\s+of)?\s*(\?|$)/i, "$1")
    .replace(/\b(?:the\s+)?(?:month|year|week|quarter|day)\s+of\s*(\?|$)/i, "$1");
  cleaned = cleaned.replace(/\b(in|for|during|of|over|and|from|to|the|on)\s*(\?|$)/i, "$2").replace(/\s{2,}/g, " ").trim();
  if (found.length < 2 && dropped.length) cleaned = cleaned.replace(/(?:\s*,|\s+and\b|\s*&)+\s*(?=,|$|\?|by\b|for\b|per\b|in\b)/ig, " ").replace(/\s{2,}/g, " ").trim();
  if (byUnit) {
    cleaned = cleaned.replace(/\b(vs\.?|versus|compared\s+(to|with)|compare|against|than|growth|change)\b/ig, " ").replace(/(?:\s+(?:and|with|to|in|of))+\s*(\?|$)/i, "$1").replace(/\s{2,}/g, " ").trim();
    if (!new RegExp(`\\b(?:by|per|each|every)\\s+${byUnit}\\b|\\b${byUnit}ly\\b`, "i").test(cleaned)) cleaned = `${cleaned.replace(/[?.!\s]+$/, "")} by ${byUnit}`;
  }
  // (3 Dec 2026) a trend over a range of weeks is week by week (the report's week column), not by month
  if (!compare && periods.length === 1 && periods[0].weekRange && !/\b(day|daily|date|week|weekly|month|monthly|quarter|quarterly|year|yearly|annual)\b/i.test(cleaned)) cleaned = cleaned.replace(/\btrend(s|ing)?\b/i, "weekly trend");
  return { anchor: A, periods, compare, cleaned, ...(overUnit ? { overUnit } : {}), ...(several ? { several } : {}), ...(unread || unreadHere ? { unread: unread || unreadHere } : {}), ...(missing ? { missing } : {}), ...(ask ? { ask } : {}), ...(scope ? { scope } : {}), ...(outside ? { outside } : {}) };
}
const tidyWords = s => String(s).replace(/\s+/g, " ").trim();
// (3 Dec 2026) dashes of every kind as "-" ("weeks 2 – 12" is "weeks 2-12"; the en dash was read as a space)
const dashes = s => String(s ?? "").replace(/[‐-―−]/g, "-");

// (2.2.24, review 26 Nov 2026) Words that change a period and were not read: "sales before August", "except August",
// "this month excluding last week", "the first week of September", "end of September", "weekdays in September",
// "the last week of August" were each answered for the whole period named (or as a comparison of two). What can be
// worked out is: "since August" / "after August" run to the latest date with data, "this month last year" is that
// month a year earlier. The rest is returned as the words not read ("before august"), for the caller to say so:
// never answered as if the words were not there.
const MOD_BEFORE = /\b(before|prior to|until|till|up to|upto|except|excluding|exclude|excludes|not in|not for|not during|not|other than|outside|without|beyond|apart from|besides|but)\s+(?:the\s+|in\s+|for\s+|of\s+|during\s+)*$/;
const PART_BEFORE = /\b((?:first|second|third|fourth|last|final|1st|2nd|3rd|4th)\s+(?:\d+\s+)?(?:weeks?|days?|half|fortnight|quarter|months?)|beginning|start|end|middle|mid|rest|remainder|weekdays?|weekends?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\s+(?:of|in|for)\s+(?:the\s+)?$/;
function periodWordsNotRead(found, q0, A, E) {
  const tidy = s => String(s).replace(/\s+/g, " ").trim();
  // "this month last year": the same month a year earlier (one period, not this month against all of last year)
  for (let i = 0; i + 1 < found.length; i++) {
    const a = found[i], b = found[i + 1];
    if (a.p.pending || b.p.pending || q0.slice(a.at + a.text.length, b.at).trim()) continue;
    // (2.2.68: and "last month last year", "5 december last year", "last year this month": each was set against all of last year)
    const ly = [a, b].find(f => f.p.kind === "year" && /^last year$/i.test(f.p.name || "")), other = ly === a ? b : a;
    if (ly && other.p.kind !== "year" && !other.noYear && !other.p.weekRange && !/\b(?:19|20)\d{2}\b/.test(other.text) && !a.base && !b.base) {
      const p = E.yearEarlier(other.p);
      if (p) { a.p = p; a.text = q0.slice(a.at, b.at + b.text.length); a.byCode = false; found.splice(i + 1, 1); }
    } else if (/to date$/i.test(a.p.name || "") !== /to date$/i.test(b.p.name || "") && ["month", "quarter", "week", "year"].includes(a.p.kind) && ["month", "quarter", "week", "year"].includes(b.p.kind)) {
      return tidy(`${a.text} ${b.text}`);   // "ytd this month": which of the two?
    }
  }
  for (const f of found) {
    if (f.p.pending) continue;
    const before = q0.slice(Math.max(0, f.at - 45), f.at);
    const since = before.match(/\b(since|after)\s+(?:the\s+)?(?:start\s+of\s+|end\s+of\s+)?$/);
    if (since && !f.base) {
      const from = since[1] === "since" ? f.p.from : addDays(f.p.to, 1);
      const p = from <= A ? spanOf(from, A, range(from, A), A) : null;
      if (!p) return tidy(`${since[1]} ${f.text}`);
      f.p = p; f.prep = since[1];
      continue;
    }
    const m = before.match(MOD_BEFORE) || before.match(PART_BEFORE);
    if (m && !f.base) return tidy(`${m[0]} ${f.text}`);
  }
  // "the last week of august", "last month of 2023": a period, "of", a period
  for (let i = 0; i + 1 < found.length; i++) {
    const a = found[i], b = found[i + 1];
    const gap = q0.slice(a.at + a.text.length, b.at).trim();
    if (/^(of|of the)$/.test(gap) || (/^(in|in the|for)$/.test(gap) && ["week", "day", "span"].includes(a.p.kind) && !a.noYear)) return tidy(`${a.text} ${gap} ${b.text}`);
    // (3 Dec 2026) two named periods joined as a range ("q1 to q3 2026", "from q2 to q3 2025"): a range these rules
    // don't read (they read it as two periods compared, the first in another year); with a compare or change word
    // ("which routes grew from q1 to q2") it stays a comparison
    if (/^(to|till|until|through|thru|-)$/.test(gap) && !a.base && !b.base && [a, b].every(f => !/^(this|last|previous|latest|next|same|today|yesterday|current|selected)\b/i.test(f.p.name || ""))
      && ["quarter", "year", "month", "week"].includes(a.p.kind) && ["quarter", "year", "month", "week"].includes(b.p.kind) && !CHANGE_WORDS.test(q0) && !/\b(compar\w*|vs|versus|against|than)\b/.test(q0)) return tidy(`${a.text} ${gap} ${b.text}`);
  }
  return null;
}

// The period picked in the visual ("Q3 2026" = 1 Jul-30 Sep) as a period, cut at the latest date with
// data, so it can be compared with the period before it ("which regions grew most" + Q3 2026 picked
// -> Q3 2026 so far vs Q2 2026).
function fromRange(from, to, anchor, calendar = null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return null;
  const end = anchor && to > anchor ? anchor : to;
  if (end < from) return null;
  const mine = engine(calendar).asPeriod(from, end, to);
  if (mine) return mine;
  let kind = "span";
  if (from === monthStart(from) && to === monthEnd(from)) kind = "month";
  else if (from === quarterStart(from) && to === addDays(addMonths(from, 3), -1)) kind = "quarter";
  else if (from.slice(5) === "01-01" && to === `${from.slice(0, 4)}-12-31`) kind = "year";
  const p = period("Selected period", from, end, kind);
  if (kind === "span") { p.rolling = null; p.days = daysBetween(from, end) + 1; }
  return p;
}
// Builds the same shape parse() returns: the given period compared with the one before it.
function compareWithPrevious(p, anchor, calendar = null) {
  const E = engine(calendar);
  return { anchor, periods: [p], compare: finishCompare({ from: E.previousOf(p), to: p }, E, { earlierChosenByCode: true }), cleaned: null, implied: true };
}
// The whole latest month / quarter / year (the one holding the latest date with data), for the period
// buttons in the visual: { from, to, label }.
function latest(unit, anchor, calendar = null) {
  if (!anchor || !/^\d{4}-\d{2}-\d{2}$/.test(anchor)) return null;
  const L = calendar && calendar[unit];
  const p = L ? L.find(x => x.from <= anchor && anchor <= x.to) : null;
  if (p) return { from: p.from, to: p.to, label: niceLabel(p.label) };
  const { y, m } = ymd(anchor);
  if (unit === "month") return { from: monthStart(anchor), to: monthEnd(anchor), label: `${MONTHS[m - 1]} ${y}` };
  if (unit === "quarter") { const f = quarterStart(anchor); return { from: f, to: addDays(addMonths(f, 3), -1), label: `Q${Math.floor((m - 1) / 3) + 1} ${y}` }; }
  if (unit === "year") return { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y) };
  // (2.2.68, audit: two days of week 51 were "down 74%" on the whole of week 50) the report's own week by its number, else Monday to Sunday
  if (unit === "week") { const w = (calendar?.weekNames || []).find(x => x.from <= anchor && anchor <= x.to), f = weekStart(anchor); return w ? { from: w.from, to: w.to, label: w.label } : { from: f, to: addDays(f, 6), label: "This week" }; }
  return null;
}

// (2.2.68) a period kept in a plan as two dates, read again as what it was: "1-15 Dec" up to the last date with data is this month so far,
// seven days from a Monday are a week
function periodOf(from, to, anchor, calendar = null) {
  const E = engine(calendar);
  if (to === anchor) for (const unit of ["month", "quarter", "year", "week"]) { const c = E.current(unit, anchor); if (c.from === from && c.to === to) return c; }
  const p = fromRange(from, to, anchor, calendar);
  return p && p.kind === "span" && weekStart(from) === from && daysBetween(from, to) === 6 ? period("Week", from, to, "week") : p;
}
// (2.2.68, audit and its review) what a period or a comparison typed after an answer means, by that answer's own period (prev: its two dates).
// Returns rel changed, or null: then the message is read by itself, as it was. In the message there is
//   - nothing but "yoy", "month on month": the answer's period against the one before it, or a year earlier;
//   - one period, compared ("vs october", "vs last year", "vs this month"): the answer's period against that one;
//   - one period, not compared ("in december", "jan to mar", "same month last year"): in the answer's year, or a year before the answer's;
//   - two periods ("october vs september"): a comparison of its own.
function afterAnswer(rel, prev, calendar = null) {
  const E = engine(calendar), last = periodOf(prev.from, prev.to, rel.anchor, calendar), typed = rel.periods.filter(p => p.text);
  if (!last) return null;
  const same = (a, b) => a.from === b.from && a.to === b.to, holds = (a, b) => a.from <= b.from && b.to <= a.to;
  // the year of the answer, when the period typed has none ("vs october" after "november 2025")
  const Y = Number(last.from.slice(0, 4)), inIts = p => { const q = p.noYear && p.inYear && Number(p.from.slice(0, 4)) !== Y ? p.inYear(Y) : null; return q ? { ...q, text: p.text } : p; };
  const with_ = (other, byCode) => {
    if (!other || holds(other, last) || holds(last, other)) return null;
    const pair = other.from < last.from ? { from: other, to: last } : { from: last, to: other };
    const compare = finishCompare(pair, E, { earlierChosenByCode: byCode });
    return { ...rel, compare, periods: [compare.to] };
  };
  if (rel.overUnit) {
    if (typed.length) return null;
    return rel.overUnit === last.kind ? with_(E.previousOf(last), true) : rel.overUnit === "year" ? with_(E.yearEarlier(last), true) : null;
  }
  if (typed.length !== 1) return null;
  const p = typed[0], words = p.text.toLowerCase();
  if (rel.compare) {
    if (/\bsame\b/.test(words) || (/^(?:the )?(?:last|previous|prior) year$/.test(words) && last.kind !== "year")) return with_(E.yearEarlier(last), true);
    if (/^(?:the )?(?:last|previous|prior) (?:day|week|month|quarter|year)$/.test(words) && words.split(" ").pop() === last.kind) return with_(E.previousOf(last), true);
    return with_(inIts(p), /^(?:this|current|latest)\b/.test(words));
  }
  if (/\bsame\b/.test(words)) { const was = E.yearEarlier(last); return was ? { ...rel, periods: [{ ...was, text: p.text }] } : null; }
  return last.kind === "year" && !last.partial && inIts(p) !== p ? { ...rel, periods: [inIts(p)] } : null;
}

// The period before / the same period a year earlier, on either calendar (used for targets: "25% growth in Sep 2026").
const previousOf = (p, calendar = null) => engine(calendar).previousOf(p);
const yearEarlier = (p, calendar = null) => engine(calendar).yearEarlier(p);

module.exports = { afterAnswer, periodOf, isoDateInWords, todayText, plainPeriods, parse, range, fromRange, compareWithPrevious, latest, buildCalendar, niceLabel, previousOf, yearEarlier, ownCalendar, weekKey, weekNumberList, engine, localToday };
