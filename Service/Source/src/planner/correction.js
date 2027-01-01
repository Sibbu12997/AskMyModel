"use strict";
// (2.2.65, owner 29 Dec 2026: "i asked for sales not liter sold" was refused) A message that corrects the last answer: "I asked for sales, not
// litres", "no, I meant by route", "last month not this month", "Jeddah, not Riyadh", "why litres? I want sales". It is written as the change
// it asks for ("sales instead", "by route", "last month instead", "only Jeddah"), which refine.js already reads for every follow-up.
const NO = "(?:(?:no|nope|sorry|wrong|incorrect|not that|not this|that s wrong|this is wrong|that s not right|hey|but|actually|ok|please|bro|sir)\\s*,?\\s+)*";
const ASK = "(?:(?:i|we)\\s+(?:had\\s+|have\\s+|was\\s+|were\\s+|am\\s+|are\\s+|just\\s+|only\\s+)?(?:asked|ask|asking|said|say|saying|meant|mean|wanted|want|need|needed|requested|told|tell)(?:\\s+(?:you|u))?(?:\\s+(?:for|about|to see|to show|to get|it|the))*|(?:show|give)(?:\\s+me)?)";
const norm = s => String(s || "").toLowerCase().replace(/[’']/g, " ").replace(/[^a-z0-9%&.\-, ]+/g, " ").replace(/\s*,\s*/g, " , ").replace(/\s+/g, " ").trim();
const bare = s => String(s || "").replace(/,/g, " ").replace(/\b(?:the|please|pls|instead|only)\b/g, " ").replace(/\s+/g, " ").trim();
const INSTEAD = "(?:and\\s+not|but\\s+not|not|instead\\s+of|rather\\s+than)";

// -> null, or { want, notWant, cue } : what is wanted, what was shown instead ("" when not said)
function readCorrection(question) {
  const q = norm(question).replace(/[.?! ]+$/, "");
  if (!q || q.split(" ").length > 16) return null;
  let m;
  // "why (did you show) litres , i asked for sales" / "this is litres , i want sales"
  if ((m = q.match(new RegExp(`^(?:why|this is|that is|that s|these are|you (?:gave|showed|show|give)(?: me)?)\\s+(?:(?:did|do|are)\\s+(?:you|u)\\s+(?:show|showing|give|giving|gave)(?:\\s+me)?\\s+)?(.+?)\\s*(?:,|\\bbut\\b|\\bwhen\\b|\\s)\\s*${ASK}\\s+(.+)$`)))) return { want: bare(m[2]), notWant: bare(m[1]), cue: true };
  // "(no) i asked for X not Y"
  if ((m = q.match(new RegExp(`^${NO}${ASK}\\s+(.+?)\\s*,?\\s*${INSTEAD}\\s+(?:for\\s+)?(.+)$`)))) return { want: bare(m[1]), notWant: bare(m[2]), cue: true };
  // "not Y , (i want) X" / "not Y but X"
  if ((m = q.match(new RegExp(`^(?:(?:no|sorry|wrong)\\s+)?not\\s+(.+?)\\s*(?:,|\\bbut\\b)\\s*(?:${ASK}\\s+)?(.+)$`)))) return { want: bare(m[2]), notWant: bare(m[1]), cue: true };
  // "no / wrong , i meant X"
  if ((m = q.match(new RegExp(`^${NO}\\s*,?\\s*${ASK}\\s+(.+)$`)))) return { want: bare(m[1]), notWant: "", cue: /^(?:no|nope|wrong|incorrect|sorry|not|that s|this is|actually)\b/.test(q) || /\b(?:asked|said|meant|mean|wanted|told|requested)\b/.test(q) };
  // "no , X"
  if ((m = q.match(/^(?:no|nope|wrong|incorrect)\s*,?\s+(.+)$/)) && m[1].split(" ").length <= 4) return { want: bare(m[1]), notWant: "", cue: true };
  // "X not Y" alone
  if ((m = q.match(new RegExp(`^${NO}(.+?)\\s*,?\\s*${INSTEAD}\\s+(.+)$`)))) return { want: bare(m[1]), notWant: bare(m[2]), cue: false };
  return null;
}

// { question: the correction as the message refine.js reads, notWant: what was shown instead }, or null when it isn't one of the last answer.
// ctx: { figureIn(text, whole) -> bool (whole: every word of it names the figure), listIn(text) -> bool, periodIn(text) -> bool, figures: the last
// plan's figures }
function correctionAsChange(question, ctx) {
  const c = readCorrection(question), as = c && change(c, ctx);
  return as ? { question: as, notWant: c.notWant } : null;
}
function change(c, ctx) {
  if (!c.want) return null;
  const kind = (t, whole) => {
    if (!t) return "";
    const by = t.match(/^(?:by|per)\s+(.+)$/);
    if (ctx.listIn(by ? by[1] : t)) return "list";
    if (ctx.figureIn(t, whole)) return "figure";
    if (ctx.periodIn(t)) return "period";
    return "";
  };
  // ("no, volume" after sales: the same figure in the other unit; "bottom 5, not top 5")
  const twin = ctx.twinIn(c.want); if (twin && (c.cue || !c.notWant || ctx.figureIn(c.notWant, false))) return `${twin} instead`;
  if (/^(?:top|bottom|best|worst|highest|lowest) \d{1,3}$/.test(c.want)) return c.want;
  // (the last answer already showed that figure alone: the figure itself is asked for, "I asked for sales" after "sales by area")
  if (ctx.shown(c.want)) return c.want;
  const k = kind(c.want, true), n = kind(c.notWant, false);
  // without "I asked" both sides must be of one kind: "customers not visited" is a question of its own
  if (!c.cue && (!k || k !== n)) return null;
  if (k === "figure") return `${c.want} instead`;
  if (k === "list") return `by ${c.want.replace(/^(?:by|per)\s+/, "")}`;
  if (k === "period") return `${c.want} instead`;
  if (!c.cue) return null;
  // ("I asked for top 5 customers by sales": the whole question said again; "I meant Jeddah": a name)
  const words = c.want.split(" ");
  if (/^(?:something|anything|other|another|else|it|this|that|help|you|to|a|an)\b/.test(c.want)) return null;
  if (ctx.aboutReport(c.want) && words.length >= 2) return c.want;
  if (words.length <= 4 && c.notWant && ctx.filtered(c.notWant)) return `only ${c.want}`;
  return null;
}
// "I didn't ask for litres", "I don't want this by area": what was not wanted, without what is -> its words, or null
function notWantedOnly(question) {
  const m = norm(question).replace(/\b(did|do|does)n t\b/g, "$1 not").replace(/\b(didnt|dont)\b/g, "did not").replace(/[.?! ]+$/, "").match(/^(?:no\s*,?\s*)?(?:i|we)\s+(?:did|do|does)\s+not\s+(?:ask|want|need|mean|say|request)\s+(?:for\s+|about\s+|to see\s+)?(?:the\s+)?([a-z][a-z %]{2,30})$/);
  return m ? m[1].trim() : null;
}
module.exports = { readCorrection, correctionAsChange, notWantedOnly };
