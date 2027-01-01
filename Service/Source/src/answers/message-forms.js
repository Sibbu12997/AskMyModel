"use strict";
// (2.2.61, owner 24 Dec 2026: "are you sales value hero?", "how to sale an item", "who is seller", "tum hi din chadhe return vaue"
// were answered with a number or looked up as a name) Messages that name a figure or a list of the report but do not ask for it.
// Read by the FORM of the sentence, never by one message's words, before anything is planned. A message in which a name, a period or a
// split may stand is left alone: it is a question about the data (independent review, 24 Dec 2026: "sales of Raju Bhai", "Seller Mart").
//   tidy(question)            chat words that are nobody's name ("bro", "yaar") and the Hindi "X ke baare mein" -> plain question
//   formOf(question, deps)    { kind: "rewrite", question } or { kind: "me" | "doubt" | "advice" | "whoList" | "sellers" | "anyData", ... } or null
//   notAName(text)            words that can't be a customer, route or item: a sentence, not a name
//   isProcedure(question, measureOf)   how something is DONE
// deps: measureOf(text) -> figure name or null; listOf(word) -> the list's noun or null; main: the main figure's label;
//       prev: { figure, narrowed } the answer before in this chat (narrowed: it filters by a name)

const words = s => String(s || "").toLowerCase().replace(/['’]s\b/g, " is").replace(/[^a-z0-9%\u0080-\uffff]+/g, " ").trim();

// At the end of a message, said to a person. Only words that are no part of a name ("bhai", "ji", "boss", "sir" are: they are looked up)
const CHAT_END = /^(.*\S)[\s,]+(?:bro|bruh|yaar|yar|dude|buddy|guys|please|pls|plz|jaldi)\s*[?.!]*\s*$/i;
const BEFORE_NAME = /\b(?:for|of|in|at|to|by|from|with|and|called|named)$|(?<!\b(?:by|per|each|every)\s)\b(?:customer|item|route|area|salesman|supervisor|company|brand)$/i;
function tidy(question) {
  let q = String(question || "");
  if (q.length > 400) return q;
  for (let i = 0; i < 3; i++) { const m = q.match(CHAT_END); if (!m || BEFORE_NAME.test(m[1]) || !/\s/.test(m[1].trim()) && !/^\w{4,}$/.test(m[1].trim())) break; q = m[1]; }
  // "sales ke baare mein batao" = tell me about sales; "sales ke baare me batao total kitna hai" asks its own question
  const about = q.match(/^\s*(?:mujhe\s+|humko\s+|hame\s+|hamein\s+)?(.{2,80}?)\s+ke\s+ba+re?y?\s+(?:me|mein|main|mai|men)\b\s*(.*)$/i);
  if (about) {
    const rest = about[2].replace(/\b(?:kuch|mujhe|hame|hamein|humko|sab|thoda|zara|jara|aur|bhi|please|pls|jaankari|jankari|info|details?)\b/gi, " ").replace(/\b(?:batao|btao|bataiye|batayein|batao\s+na|bata\s+do|bata|bolo|boliye|do|de\s+do|dijiye|dikhao|samjhao|samjhaiye)\b/gi, " ").replace(/\s+/g, " ").trim();
    q = /[a-z\u0900-\u097f]/i.test(rest) ? `${about[1]} ${rest}` : `tell me about ${about[1]}`;
  }
  if (/^\s*(?:(?:tum|aap|tu)\s+(?:kaun|kon)\s+(?:ho|hai|hain)|(?:kaun|kon)\s+(?:ho|hain)\s+(?:tum|aap))\s*[?.!]*\s*$/i.test(q)) return "who are you";
  q = q.replace(/^\s*suggest\s+(?:me\s+)?(?=(?:the\s+|your\s+)?(?:top|best|bottom|worst|\d))/i, "show ");
  return q.trim() || String(question || "");
}

// Words of a sentence: a phrase with one of them is no name of the report's lists (looked up first; this is said when nothing was found)
const SENTENCE = new Set(("tum tu aap main mai mera meri mere tera teri tere hum humko mujhe tumhe tumhara aapka usko isko uska iska ne ke ki ka ko se mein hai hain ho hoon tha thi kya kyu kyun kab kahan kaha kaise kuch sab bahut nahi nahin nhi aur lekin magar agar jab tab yeh ye woh wo baare bare batao btao bhai bhaiya yaar ji boss dost " +
  "i you he she they we am is are was were be been do does did done have has had my your his her their our who what when where why how which if because but so very never always sure think feel want can could will would should must tell say said please").split(" "));
function notAName(text) {
  const w = words(String(text || "").replace(/['’]s\b/gi, "")).split(" ").filter(Boolean);   // ("Ahmed's" is a name)
  if (!w.length) return false;
  if (w.length === 1) return SENTENCE.has(w[0]);
  // (a friendly word is part of many a name, "Raju Bhai": beside another word it says nothing)
  return w.length >= 5 || w.some(x => SENTENCE.has(x) && !/^(?:bhai|bhaiya|ji|boss|dost|yaar)$/.test(x));
}

const PERIOD = /\b(?:today|yesterday|this|last|previous|current|jan(?:uary)?|feb(?:ruary)?|march|april|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|(?:19|20)\d\d|days?|weeks?|months?|quarters?|years?|daily|weekly|monthly|yearly|ytd|mtd)\b/;
const SPLIT = /\b(?:by|per|across|each|every|wise|vs|versus|between|than|top|bottom)\b/;
// a message about a figure in general: nothing in it narrows, splits or dates it
const bare = q => !PERIOD.test(q) && !SPLIT.test(q) && !/\d/.test(q);
// "seller" as the list itself: at the end, or before a word that goes on about the list; never inside a name ("Seller Mart")
const SELLER = /\b(?:sellers?|sales\s?persons?|sales\s?people|sales\s?wom[ae]n|sales\s?girls?|sales\s?boys?)\b(?!\s*['’"])(?=\s*(?:[?.!,]|$|(?:wise|list|by|with|and|in|for|this|last|who|that|which|kaun|today|yesterday|did|do|does|are|is|has|have|sold|sell)\b))/i;
const DATA_WORD = /\b(?:data|info|information|details?|numbers?|figures?|report|dashboard)\b/;
const DATA_ONLY = new Set(("only just show me us the a an all give display get list want need i we to see please now it its from of in this that my our your report reports dashboard data info information detail details number numbers figure figures something anything whatever have you can could would tell").split(" "));
const RAISE = "(?:improve|increase|boost|grow|reduce|decrease|avoid|prevent|minimi[sz]e|maximi[sz]e|lower|optimi[sz]e)";
const ADVICE = new RegExp(`^(?:(?:please|can you|tell me|suggest|suggest me|advise|some|any|give me|tips?|ideas?|ways?)\\s+)*(?:(?:how|what)\\s+(?:to|(?:do|can|could|should|must|shall)\\s+(?:i|we|you|u|they)(?:\\s+(?:need\\s+to|have\\s+to|do\\s+to))?)|(?:what\\s+(?:is|are)\\s+the\\s+)?(?:best\\s+)?ways?\\s+to)\\s+(?:${RAISE}|(?:reach|achieve|hit|meet|beat)(?=\\s+(?:the\\s+|our\\s+|my\\s+)?(?:\\w+\\s+)?targets?\\b))\\s+(.+)$`);

function formOf(question, { measureOf = () => null, listOf = () => null, main = "", prev = null } = {}) {
  const raw = String(question || "").trim();
  if (!raw || raw.length > 200) return null;
  const q = words(raw);
  const nounOf = t => listOf(t) || listOf(t.replace(/men$/, "man")) || listOf(t.replace(/ies$/, "y")) || listOf(t.replace(/s$/, ""));
  let m;
  // --- how a figure is made: "how do you calculate sales", "are you using net sales", "are you counting returns in sales"
  if ((m = q.match(/^(?:(?:please|can you|tell me|explain|explain me)\s+)*how\s+(?:to|(?:do|does|did|can|is|are|should)(?:\s+(?:you|u|we|i|it|they|one|the report))?)\s+(?:calculate|compute|derive|define|work out|figure out)\s+(?:the\s+|our\s+|my\s+)?(.+)$/))) {
    const about = m[1].replace(/\s+(?:by|per|for|in|of|from|here)\b.*$/, "").trim();
    return measureOf(about) ? { kind: "rewrite", question: `how is ${about} calculated`, why: "how_a_figure_is_made" } : null;
  }
  if ((m = q.match(/^(?:are|r)\s+(?:you|u)\s+(showing|using|counting|including|considering|taking)\s+(?:the\s+)?(.+)$/)) && bare(q) && measureOf(m[2])) {
    const inOf = m[2].match(/^(.+?)\s+(?:in|into|for|as)\s+(?:the\s+)?(.+)$/), of = inOf && measureOf(inOf[2]) ? inOf[2] : /^(?:showing|using)$/.test(m[1]) ? m[2] : main;
    return !inOf && /\b(?:or|and|me|of)\b/.test(m[2]) || !of || of.split(" ").length > 3 ? null : { kind: "rewrite", question: `how is ${of.toLowerCase()} calculated`, why: "how_a_figure_is_made" };
  }
  // "how do i check wastage", "how to see sales by area": it is asked for; "about sales": what it is
  if ((m = raw.match(/^\s*how\s+(?:to|(?:do|can|could)\s+(?:i|we))\s+(?:see|view|check|find|get|know|look\s+at)\s+(?:out\s+)?(?:the\s+|our\s+|my\s+)?(.+?)\s*[?.!]*\s*$/i)) && measureOf(m[1]) && !/\bmore\b/i.test(m[1])) return { kind: "rewrite", question: m[1], why: "asked_to_see" };
  if ((m = q.match(/^about\s+(?:the\s+|our\s+)?(.+)$/)) && measureOf(m[1]) && bare(q) && !/\b(?:for|in|of)\b/.test(m[1])) return { kind: "rewrite", question: `tell me about ${m[1]}`, why: "about_a_figure" };
  // "are you able to show sales by area" asks for it
  if ((m = raw.match(/^\s*(?:are|r)\s+(?:you|u)\s+(?:able|going|ready)\s+to\s+(.+)$/i))) return { kind: "rewrite", question: m[1], why: "asked_politely" };
  // --- is it right? (the word of doubt ends the message, or only a name, place or period follows it)
  const figure = measureOf(q);
  if (/^(?:(?:are|r|were)\s+(?:you|u)|(?:you|u)\s+(?:are|r|were))\s+(?:really\s+|very\s+)?(?:sure|certain|serious|kidding|joking|correct|right|wrong|lying)\b/.test(q)
    || /^why\s+(?:are|r|do|did)\s+(?:you|u)\s+(?:always\s+|keep\s+)?(?:show|giv|say|tell)\w*\b/.test(q)
    || (figure || /^(?:is|are|was|were)\s+(?:this|that|these|those|it|(?:the|your)\s+(?:answers?|numbers?|figures?|data|reports?|totals?|values?|results?))\b/.test(q))
      && /^(?:is|are|was|were)\b.*\b(?:correct|right|accurate|true|wrong|incorrect|real|reliable|fake|genuine)(?:\s+(?:for|in|at|on|this|last)\b.*)?$/.test(q)
    || /^(?:you|u)\s+(?:are\s+|r\s+)?(?:show(?:ing|ed)?|giv(?:e|ing)|gave|tell(?:ing)?|told|say(?:ing)?|said)\b.*\b(?:wrong|incorrect|false|fake|rubbish|nonsense)\b/.test(q)
    || !/^(?:what|which|how|when|where|who|if|do|does)\b/.test(q) && (figure || /^(?:this|that|these|those|it|(?:the\s+|your\s+)?(?:answer|number|figure|data|report|total|value|result)s?)\b/.test(q))
      && /\b(?:is|are|looks?|seems?)\s+(?:totally\s+|completely\s+|all\s+)?(?:wrong|incorrect|false|fake|not\s+(?:correct|right|true|accurate))$/.test(q)) return { kind: "doubt", figure };
  // --- advice about a figure ("how to increase sales"): the report has the figures, not what to do. Only when the figure itself is what
  // should change; "it" is the figure of the answer before
  if ((m = q.match(ADVICE))) {
    const what = m[1].replace(/^(?:the|our|my|your)\s+/, "");
    if (/^(?:it|this|that|these|them|those)$/.test(what)) return prev && prev.figure ? { kind: "advice", figure: prev.figure } : null;
    const f = measureOf(what.split(" ").slice(0, 3).join(" "));
    return f && bare(q) ? { kind: "advice", figure: f } : null;
  }
  if (figure && bare(q) && (m = q.match(/^(?:(?:please|can you)\s+)*(?:(?:give|share|tell|show)\s+(?:me\s+|us\s+)?)?(?:some\s+|any\s+|your\s+)*(?:tips?|ideas?|advice|suggestions?|strateg(?:y|ies)|recommendations?)\s+(?:to|for|on)\s+(.+)$/)) && m[1].split(" ").length <= 3) return { kind: "advice", figure };
  // --- the assistant itself, a figure being named: "are you sales value hero", "you are the sales king"
  if (figure && bare(q) && (/^(?:so\s+|hey\s+|but\s+|and\s+)?(?:are|r|were)\s+(?:you|u)\b/.test(q) || /^(?:so\s+|hey\s+|but\s+|and\s+)?(?:you|u)\s+(?:are|r|were)\b/.test(q) || /^(?:tum|tu|aap)\b.*\b(?:ho|hai|hain)$/.test(q))
    && !/\b(?:show(?:ing|n)?|give|giving|display\w*|using|counting|including|considering|taking|kitn\w+|batao|dikhao)\b/.test(q)) return { kind: "me", figure };
  // --- sellers: "best sellers" are items or salesmen; any other seller is a salesman, when the report has them
  if (SELLER.test(raw) && listOf("salesman") && !listOf("seller") && !/["“”]/.test(raw) && !/\b(?:customers?|what\s+is|define|meaning)\b/.test(q)) {
    const said = raw.match(SELLER)[0], rest = words(raw.replace(SELLER, " ")).split(" ").filter(Boolean);
    const ranked = q.match(/\b(best|top|worst|highest|lowest|biggest|hottest|poor|poorest|bottom)\s+(?:(\d{1,3})\s+)?sellers?\b/);
    if (ranked && !/^who\b/.test(q)) {
      const left = q.replace(/^.*?\bsellers?\b/, "").trim();
      if (measureOf(rest.join(" ")) || left && left.split(" ").some((w, i, a) => nounOf(w) && !/^(?:by|per|each|in)$/.test(a[i - 1] || ""))) return null;   // ("best seller item": what sells best is said)
      return { kind: "sellers", low: /^(?:worst|lowest|poor|poorest|bottom)$/.test(ranked[1]), n: Number(ranked[2]) || 10, rest: left.replace(/^(?:by|per|each)\s+(\w+)$/, "in each $1") };
    }
    const many = /(?:s|people|women)$/i.test(said), next = raw.replace(SELLER, many ? "salesmen" : "salesman"), again = formOf(next, { measureOf, listOf, main, prev });
    return again && again.kind !== "rewrite" ? { ...again, read: said } : { kind: "rewrite", question: next, why: "seller_is_salesman", note: `Read "${said}" as ${many ? "salesmen" : "salesman"}.` };
  }
  // --- "who is the salesman", "salesman kaun hai", "all sellers": a whole list, no one named and nothing to rank by. In a chat about one
  // customer or route it asks for that one's
  if (!(prev && prev.narrowed)) {
    m = q.match(/^who\s+(?:is|are|r|was|were|all\s+are)\s+(?:all\s+)?(?:the\s+|our\s+|my\s+|your\s+|a\s+|an\s+)?([a-z][a-z ]{2,30})$/) || q.match(/^(?:(?:please|can you|could you)\s+)*(?:tell\s+me\s+about|about|describe)\s+(?:all\s+)?(?:the\s+|our\s+|my\s+)?([a-z][a-z ]{2,30})$/)
      || q.match(/^(?:the\s+|our\s+|my\s+|all\s+)*([a-z]{4,20})(?:\s+(?:which|who|kaun))?(?:\s+(?:is|are|hai|hain|ho))?$/);
    if (m && !measureOf(m[1])) { const noun = nounOf(m[1].trim()); if (noun && (!prev || /^(?:who|tell|about|describe)\b|\b(?:which|who|kaun)\b/.test(q))) return { kind: "whoList", noun, about: !/^who\b/.test(q) }; }
  }
  // --- "only report data show me", "just the data": which data?
  const ws = q.split(" ");
  if (ws.length >= 2 && ws.length <= 9 && DATA_WORD.test(q) && ws.every(w => DATA_ONLY.has(w)) && !/^(?:what|which|where|who|how|why|when|is|are|do|does|have)\b/.test(q) && !/\b(?:this|that)\s+(?:report|dashboard)$/.test(q) && !figure) return { kind: "anyData" };
  return null;
}

// "how to sell an item", "how do we add a customer": how something is DONE. Never a number (process.js answers it, or says which it knows).
// A figure in it makes it one only for something done with it ("how to collect the payment"), and never with a split, a period or a name
const SEEING = "(?:see|find|get|know|check|view|look|have|show|read|calculate|compute|measure|count|compare|filter|use|ask|export|download|interpret|understand|explain|analy[sz]e|track|monitor|perform|do|stand|rank|fare|sort|list|display|define|derive|work|improve|increase|reduce|decrease|grow|boost|plot|chart|graph|visuali[sz]e|group|break|split|fetch|retrieve|pull|vary|achieve|reach|become|be|earn|avoid)";
const DOING = /^(?:collect|take|make|create|enter|record|add|settle|close|open|start|end|sell|sale|return|deliver|load|unload|transfer|request|register|cancel|approve|reject|print|sync|endorse|verify|assign|raise|submit|issue|receive|process|complete|finish|book|place)$/;
const PROCEDURE = new RegExp(`^(?:(?:please|pls|can you|could you|tell me|explain|explain me|show me)\\s+)*(?:how\\s+(?:to|(?:do|can|should|must|will)\\s+(?:i|we|you|one))|(?:what\\s+(?:is|are)\\s+the\\s+)?(?:steps?|process|procedure|way)\\s+to)\\s+(?!${SEEING}\\b)([a-z]+)\\b(.*)$`);
// (2.2.69: "how do I do a load transfer" was asked "amount or quantity?") "do" with the name of a piece of work; not "how do we do on returns"
const DO_WORK = new RegExp(`^(?:(?:please|pls|can you|could you|tell me|explain|explain me|show me)\\s+)*(?:how\\s+(?:to|(?:do|can|should|must|will)\\s+(?:i|we|you|one))|(?:what\\s+(?:is|are)\\s+the\\s+)?(?:steps?|process|procedure|way)\\s+to)\\s+(?:do|perform)\\s+(?:(?:a|an|the|my|our)\\s+)?(?:(?!(?:on|in|with|by|for|at|against|vs|better|well|this|last)\\b)[a-z]+\\s+){0,2}(?:transfers?|returns?|(?:un)?load(?:ing|s)?|settlements?|collections?|check\\s?(?:in|out)|deliver(?:y|ies)|exchanges?|visits?|orders?|invoices?|registrations?|requests?|endorsements?|surveys?)$`);
function isProcedure(question, measureOf = () => null) {
  const q = words(question), m = q.match(PROCEDURE);
  if (DO_WORK.test(q)) return true;
  if (!m || !bare(m[2]) || /\b(?:how\s+(?:much|many)|more|total|average|highest|lowest|percent\w*|trend)\b/.test(q)) return false;
  return !measureOf(m[2]) || DOING.test(m[1]) && !/\b(?:of|for)\s+\w/.test(m[2]);
}

module.exports = { tidy, formOf, notAName, isProcedure };
