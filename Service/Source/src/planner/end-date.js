"use strict";
// (2.2.66, owner 29 Dec 2026, live: "sales value trend last six months from max date" was answered with the sales of the latest date) Words that
// only say where a period ends: "last 6 months from the max date", "up to the latest date", "as of the last available date", "from today".
// Every period is counted back from the report's latest date with data already (and the answer names its dates), so they are taken out when the
// question has a period or a breakdown over time. A question about the date itself ("sales on the max date", "latest date with sales in the
// last 6 months", "from which date ...") keeps its words.
const NUM = "\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eighteen|twenty[ -]?four|thirty|sixty|ninety";
const UNIT = "days?|weeks?|months?|quarters?|years?";
const DATA = "(?:data|sales|invoices?|transactions?|orders?|report(?:'?s)?|calendar|table|dataset|model|system)";
const THE_DATE = `(?:the\\s+|our\\s+|its\\s+|today'?s\\s+)?(?:(?:max(?:imum)?|last|latest|most\\s+recent|newest|current|final|end|present)\\s*(?:available\\s+|known\\s+|${DATA}\\s+){0,2}(?:date|day)|today'?s\\s+date|today|now)`;
const AFTER = `(?:\\s+(?:available|present|found|recorded|loaded)|\\s+(?:in|of|with|from|on|for)\\s+(?:the\\s+|our\\s+|this\\s+)?${DATA}(?:\\s+(?:data|table))?)*`;
const LEAD = "(?:(?:and|,)\\s+)?(?:(?:counting|counted|calculated|calculating|computed|taken|taking|going|looking|starting|start|ending|ends?|ended|measured|based)\\s+)?(?:back(?:wards?)?\\s+)?";
const WORD = "(?:from|till|til|until|up\\s*to|to|as\\s+of|as\\s+on|as\\s+at|as\\s+per|before|prior\\s+to|w\\.?r\\.?t\\.?|with\\s+respect\\s+to|relative\\s+to|(?<=(?:ending|ends?|ended|based)\\s+)(?:on|at|with|by))";
const END = new RegExp(`(?<![A-Za-z0-9])${LEAD}${WORD}\\s+${THE_DATE}(?![a-z])${AFTER}`, "i");
const FIRST = /\b(?:first|earliest|oldest|min(?:imum)?|start(?:ing)?|begin(?:ning)?)\s+(?:\w+\s+)?(?:date|day)\b|\b(?:which|what)\s+(?:date|day)\b|\bwhen\b/i;
const ROLLING = new RegExp(`\\b(?:last|past|previous|prior|recent|trailing|rolling)\\s+(?:(?:${NUM})\\s+)?(?:${UNIT})\\b`, "i");
const COUNTED = new RegExp(`\\b(?:the\\s+)?(${NUM})\\s+(${UNIT})\\b`, "i");
const OVER_TIME = /\b(?:trend\w*|over time|(?:by|per|each|every)\s+(?:day|date|week|month|quarter|year)|daily|weekly|monthly|quarterly|yearly|(?:day|week|month|quarter|year)\s*wise)\b/i;

// The question without its end-of-period words, or as it is. names: the figures' names and labels ("Availability as on Latest Date" is a figure)
function withoutEndDate(question, names = []) {
  const s = String(question || "");
  const m = s.length <= 1000 && !FIRST.test(s) ? s.match(END) : null;
  if (!m) return s;
  const said = m[0].trim().toLowerCase(), low = s.toLowerCase();
  if (names.some(n => { const x = String(n || "").toLowerCase(); return x.length > 8 && low.includes(x) && (x.includes(said) || /\b(?:latest|last|max|current)\s+(?:date|day)\b/.test(x)); })) return s;
  // ("from january to the latest date", "since May till today", "last month compared to today": a range or a comparison of its own)
  const before = low.slice(0, m.index + (m[0].length - m[0].trimStart().length));
  if (/^(?:up\s*to|to|till|til|until)\b/.test(said) && /\b(?:from|since|between|starting|compared?|comparing|vs|versus|against)\b/.test(before)) return s;
  let rest = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").replace(/\s+([,.?!])/g, "$1").trim();
  if (ROLLING.test(rest)) return rest;
  const time = OVER_TIME.test(rest), n = rest.match(COUNTED);
  // ("six months before the max date", "six month sales trend back from max date": the last six months; "3 days before the latest date" alone
  // may be one day, so it is left as typed)
  if (n && (time || new RegExp(`\\b(?:for|over|in|during)\\s+(?:the\\s+)?${n[1]}\\s`, "i").test(rest))) return rest.replace(n[0], `last ${n[1]} ${n[2].replace(/s$/i, "")}s`);
  return time && !n ? rest : s;
}
module.exports = { withoutEndDate };
