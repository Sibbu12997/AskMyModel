"use strict";
// (2.2.59, owner 24 Dec 2026: "show me sales table" and "fact_sales table" were answered with the total of all sales; "it should reply
// like what data you want in table ... never show raw table of the database") a message that asks for a table without saying what goes in
// it is asked back, with ready questions; one that says it ("sales table by area") is that question, shown as a table. A table of the
// database is never opened: no query runs here. Only a whole form counts ("sales table", "table of sales", "fact_sales"), never the word
// anywhere ("table salt sales", "table water by area").
//
//   readTableAsk(question, { asTable }) -> null | { about, raw, asked }      about: what is left without the table words
const T = "(?:tables?|tabels?|tabls?|talbes?|grids?|rows|records)";
const LEAD = new RegExp("^(?:(?:please|pls|kindly|ok(?:ay)?|hi|hello|hey|so|and|now)[\\s,]+)*(?:(?:can|could|will|would)\\s+(?:you|u|i|we)\\s+(?:please\\s+)?)?" +
  "(?:(?:i|we)\\s+(?:want|need|wanna|would\\s+like)\\s+(?:to\\s+)?)?(?:(?:show|give|get|open(?=\\s+(?:me|us|up|the|a|an|my|our|this|that|full|whole|\\w+_\\w))|display|see|view|fetch|load|print|bring|list|make|create|draw|have)\\s+(?:to\\s+)?(?:me\\s+|us\\s+)?)?" +
  "(?:(?:the|a|an|my|our|your|this|that|any|some)\\s+)?(?:(?:full|whole|complete|entire|all|raw|big)\\s+)*(?:(?:the|of|my|our)\\s+)*", "i");
const TAIL = /(?:[\s,]+(?:please|pls|now|here|again|only))*[\s.?!]*$/i;
// a table of the data behind the report, by the way such tables are named
const DB_NAME = /\b(?:fact|dim|tbl|stg|vw)_([a-z][a-z0-9_]*)\b/i;
const EMPTY = /^(?:(?:the|a|an|of|for|in|with|my|our|raw|data|database|db|sql|report|reports|dashboard|power\s?bi|model|semantic|full|whole|complete|entire|all|any|some|pivot|summary|excel|source|detail|details|detailed)(?:\s+|$))*$/i;

function readTableAsk(question, { asTable = false } = {}) {
  const q = String(question || "").replace(TAIL, "").replace(/\s+/g, " ").trim();
  if (!q || q.length > 160) return null;
  const db = q.match(DB_NAME);
  const typed = db ? q.replace(DB_NAME, (m, name) => name.replace(/_+/g, " ").trim()) : q;
  const s = typed.replace(LEAD, "").trim();
  const strip = x => x.replace(/\s+(?:raw\s+)?data$/i, "").replace(/^raw\s+/i, "").trim();
  let m, about = null;
  if (new RegExp(`^${T}$`, "i").test(s)) about = "";
  else if ((m = s.match(new RegExp(`^(?:data\\s+)?${T}\\s+(?:of|for|with|showing|from)\\s+(?:the\\s+|all\\s+)?(.+)$`, "i")))) about = m[1];
  else if ((m = s.match(new RegExp(`^(.+?)\\s+(?:in\\s+(?:an?\\s+|the\\s+)?)?${T}(?:\\s+(?:format|form|view|style))?$`, "i")))) about = m[1];
  // ("sales table this month", "sales table by area": what follows the word belongs to what is asked)
  else if ((m = s.match(new RegExp(`^([a-z][\\w %'&/-]*?)\\s+${T}\\s+((?:by|per|for|in|this|last|today|yesterday|previous|of|from|since|with|and)\\b.*)$`, "i")))) about = `${m[1]} ${m[2]}`;
  // ("sales list": a list of a figure; "item list" is the report's list of items, read as before)
  else if ((m = s.match(/^(.+?)\s+(?:list|listing)$/i))) return /^(?:what|which|who|where|when|why|how|is|are|do|does)\b/i.test(m[1]) ? null : { about: strip(m[1]), raw: Boolean(db), named: true, listed: true };
  else if (asTable || db) about = s;
  else if (/^raw\s+data\b/i.test(typed.replace(/^(?:please\s+)?(?:show|give|get|open|display|see|view)?\s*(?:me\s+|us\s+)?(?:the\s+)?/i, "")) && EMPTY.test(s)) about = "";
  if (about === null) return null;
  // (an asking word left in it: a real question that only mentions a table)
  if (/^(?:what|which|who|whose|where|when|why|how|is|are|was|were|do|does|did)\b/i.test(about)) return null;
  about = strip(about);
  if (EMPTY.test(about)) about = "";
  return { about, raw: Boolean(db), named: !asTable };
}

// Lists people ask for first; the report's others follow
const FIRST = ["customer", "item", "salesman", "route", "area", "category", "channel", "depot", "region"];
const SAYS_WHAT = /\b(?:by|per|each|every|wise|top|bottom|highest|lowest|best|worst|daily|weekly|monthly|quarterly|yearly|hourly|trend|vs|versus|compared?|comparison|between|without|no|not|share|ranking|rank|over|under|above|below|more|less|\d+)\b/i;
const HAS_TIME = /\b(?:today|yesterday|day|week|month|quarter|year|ytd|mtd|(?:19|20)\d\d|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

// tools: { measureOf(text) -> name | null, labelOf(name), listOf(word) -> column | null, lists() -> [{ noun, n, col }], breaksDown(name, col), main, dates, plural }
// -> null (not this kind of message) | { question } (it says what is wanted: that question) | { answer, suggestions, suggestionsTitle }
function tableReply(question, tools, opts = {}) {
  const t = readTableAsk(question, opts);
  if (!t) return null;
  const { about } = t, cap = x => x.replace(/^./, c => c.toUpperCase());
  const figure = about ? tools.measureOf(about) : null;
  const single = about.replace(/^(?:list|names?)\s+of\s+/i, "");
  const list = about && !figure && !/\s\S+\s/.test(single) ? tools.listOf(single) : null;
  if (t.listed && (!figure || SAYS_WHAT.test(about) || tools.listOf(about.split(" ").pop()))) return null;
  if (about && !list && SAYS_WHAT.test(about)) return opts.asTable ? null : { question: about };
  if (about && !figure && !list && !t.raw) return null;       // (nothing of the report is named: read the usual way)
  const lists = tools.lists().filter(c => /^[a-z][a-z ]*$/i.test(c.noun));
  const rank = c => { const i = FIRST.indexOf(c.noun.toLowerCase()); return i < 0 ? 99 : i; };
  const ordered = lists.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map(x => x.c);
  const main = tools.labelOf(tools.main) || "Sales", out = [];
  let answer;
  if (list) {
    const many = tools.plural(list.noun, 2), low = main.toLowerCase();
    out.push(`Top 10 ${many} by ${low}`, `Which ${many} have no ${low}?`, `List of ${many}`);
    answer = `What data do you want in the table for ${many}? Select an option, or say it in your own words, for example "top 10 ${many} by ${low} this month".`;
  } else {
    // (what the viewer typed is kept, so a period or a name in it is not lost: "sales this month by area")
    const name = figure || tools.main, when = t.raw && figure ? (about.match(/\b(?:(?:this|last|previous|current|past)\s+(?:\d+\s+)?(?:day|week|month|quarter|year)s?|today|yesterday|(?:in|for|since|from)\s+(?:\d{1,2}\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|(?:19|20)\d\d)\w*.*)$/i) || [""])[0] : "",
      what = figure && !t.raw ? about : [String(tools.labelOf(name) || main), when].filter(Boolean).join(" "), low = /^[A-Z][a-z ]*$/.test(what) ? what.toLowerCase() : what;
    const other = ordered.find(c => !low.toLowerCase().includes(c.noun.toLowerCase()) && tools.breaksDown(name, c.col));
    if (tools.dates && !HAS_TIME.test(what) && tools.breaksDown(name, tools.dates)) out.push(`${cap(what)} by month`);
    for (const c of ordered) {
      if (out.length >= 5) break;
      if (low.toLowerCase().includes(c.noun.toLowerCase()) || !tools.breaksDown(name, c.col)) continue;
      out.push(c.n > 25 ? `Top 10 ${tools.plural(c.noun, 2)} by ${low}` : `${cap(what)} by ${c.noun}`);
    }
    answer = `What data do you want in the table${about && figure ? ` for ${low}` : ""}? Select an option, or say it in your own words, for example "${low} by ${other ? other.noun : "month"}${HAS_TIME.test(what) || !other ? "" : " this month"}".`;
  }
  if (t.raw) answer = `Database tables can't be opened here. Answers use the report's own figures. ${answer}`;
  return { answer, suggestions: [...new Set(out)].map(x => ({ label: x, question: /^(?:which|list)\b/i.test(x) ? x : `${x} as a table` })), suggestionsTitle: "Select one:" };
}

module.exports = { readTableAsk, tableReply };
