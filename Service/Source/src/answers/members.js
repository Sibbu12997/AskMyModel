"use strict";
// "list items", "show me all customers", "which routes do we have", "customer list": the members of one of
// the report's lists, by name, straight from the model (live 23 Oct 2026: these went to the AI and came back
// as "I'm not sure what you'd like to see"). No figure is involved, so every member is listed, with or
// without data, A to Z; the viewer's own access rules apply as for any question.
const { executeDax } = require("../powerbi/dax-runner");
const { language, primaryMeasureName } = require("../powerbi/state");
const { plural } = require("./explain");

const SHOWN = 25, MAX_ROWS = 5000;
const TIME = /^(day|days|date|dates|week|weeks|month|months|quarter|quarters|year|years|period|periods)$/;
const COUNTISH = /^(total|number|no|count|how)\b/;

const norm = q => String(q || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const PATTERNS = [
  // list items · show me all customers · give me the list of routes · display the names of all salesmen ·
  // list down all area (live 23 Oct 2026: "down" was read as part of the list's name, so nothing was found)
  /^(?:(?:please|pls|kindly|can you|could you|can u)\s+)*(?:list|show|give|display|get|tell|send|name)(?:\s+(?:down|out|up))?(?:\s+(?:me|us))?(?:\s+(?:the|a))?(?:\s+(?:full|complete|whole))?(?:\s+(?:list|names?))?(?:\s+of)?(?:\s+(?:all|every))?(?:\s+the)?(?:\s+(?:different|distinct|unique))?\s+(?<noun>[a-z][a-z ]*?)(?:\s+(?:list|names|in (?:this|the) report|we have|there are))?(?:\s+please)?$/,
  // customer list · item names
  /^(?:the\s+)?(?:full\s+|complete\s+)?(?<noun>[a-z][a-z ]*?)\s+(?:list|names)$/,
  // which routes do we have · what items are there
  /^(?:what|which)\s+(?:are\s+(?:the|all\s+the)\s+)?(?<noun>[a-z][a-z ]*?)(?:\s+(?:do we have|are there|exist|are in (?:this|the) report|in (?:this|the) report))$/
];

// { col, noun } when the question only asks for the members of a list, else null
function readMembersQuestion(question) {
  const q = norm(question);
  for (const re of PATTERNS) {
    const m = q.match(re);
    if (!m) continue;
    const noun = m.groups.noun.trim();
    if (!noun || TIME.test(noun) || COUNTISH.test(noun)) return null;
    const col = language.nounColumn(noun);
    if (!col || !/text|string/i.test(col.dataType || "string")) return null;
    return { col, noun: language.singular(noun) };
  }
  return null;
}

const quote = c => `'${c.table.replace(/'/g, "''")}'[${c.name.replace(/\]/g, "]]")}]`;

async function answerMembers({ col, noun }, { signal } = {}) {
  const ref = quote(col);
  require("../auth/personal").refusePersonal(ref);   // (2.2.59: this query is not made by the DAX builder, which refuses them)
  const named = `FILTER(VALUES(${ref}), LEN(${ref}) > 0)`;
  const res = await executeDax(`EVALUATE ${named} ORDER BY ${ref} ASC`, { signal, timeoutMs: 30000, maxRows: MAX_ROWS });
  const key = Object.keys(res.rows?.[0] || {})[0];
  const names = (res.rows || []).map(r => r[key]).filter(v => v !== null && v !== undefined && String(v) !== "")
    .map(v => String(language.memberLabel(col, v) ?? v));
  let total = names.length;
  if (res.truncated) {
    const c = await executeDax(`EVALUATE ROW("__n", COUNTROWS(${named}))`, { signal, timeoutMs: 30000, maxRows: 1 });
    total = Number(c.rows?.[0]?.["[__n]"]) || total;
  }
  const many = plural(noun, 2), Many = many[0].toUpperCase() + many.slice(1);
  const lines = names.map((n, i) => `${i + 1}. ${n}`);
  const shown = lines.slice(0, SHOWN);
  const body = !total ? `There are no ${many} in this report that your account can see.`
    : [`${total.toLocaleString("en-US")} ${plural(noun, total)} in this report.`, "", `${Math.min(SHOWN, total) === total ? "All" : "First"} ${shown.length} (A–Z):`, ...shown,
      ...(total > shown.length ? [`…and ${(total - shown.length).toLocaleString("en-US")} more.`] : [])].join("\n");
  const notes = res.truncated ? [`Only the first ${names.length.toLocaleString("en-US")} ${many} (A–Z) can be listed here.`] : [];
  const main = primaryMeasureName();
  const fig = main ? language.measureLabel(main) : "";
  const suggestions = [
    ...(fig ? [{ label: `${fig} by ${noun}`, question: `${fig} by ${noun}` }, { label: `Top 10 ${many} by ${fig.toLowerCase()}`, question: `Top 10 ${many} by ${fig.toLowerCase()}` }] : []),
    ...(fig ? [{ label: `Which ${many} have no ${fig.toLowerCase()}?`, question: `Which ${many} have no ${fig.toLowerCase()}?` }] : [])
  ];
  return {
    mode: "dynamic-dax", live: true, kind: "members", rowCount: names.length, totalRows: total, view: "list",
    answer: [body, ...notes.map(n => `Note: ${n}`)].join("\n\n"),
    parts: { body, scope: "", notes },
    more: lines.slice(SHOWN),
    details: [`${Many} are listed by name from the report's ${noun} list, whether or not they have any figures; ask "${fig ? `${fig.toLowerCase()} by ${noun}` : `by ${noun}`}" for the figures.`],
    chart: null, suggestions, suggestionsTitle: "Related questions:"
  };
}

module.exports = { readMembersQuestion, answerMembers };
