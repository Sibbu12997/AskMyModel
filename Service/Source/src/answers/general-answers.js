"use strict";
// Greetings and questions about the report itself ("which report is this", "what data do you have"), answered by code.
const relativePeriods = require("../planner/relative-periods");
const { plural } = require("./explain");
const { isoOk } = require("../planner/words");
const { CONFIG } = require("../config/config");
const { act, breakdownChoices, calendar, language, primaryMeasureName, rng } = require("../powerbi/state");
const { friendlyMeasureList } = require("../planner/planning");

// Small talk never needs the planner.
// (2.2.21: also "what is your name", "what are you", "who made you", "are you a bot": live, asked back with figures)
const SMALL_TALK = /^\s*(hi|hello|hey|hai|salam|salaam|assalamu? ?alaikum|good (morning|afternoon|evening)|thanks?( you)?|thank you|ok(ay)?|who are you|what can you do|what do you do|help|how are you|what(?:'s| is) your name|your name|what are you|who (?:made|built|created) you|are you (?:a |an )?(?:bot|robot|human|person|ai|real))\b[\s\w,!?.']{0,40}$/i;
function isSmallTalk(question) {
  return SMALL_TALK.test(question) && !/\b(sales?|return|wastage|stock|load|route|item|area|customer|salesman|month|year|total|top|by)\b/i.test(question);
}

// Questions about the assistant and the report itself ("which model are we connected to?", "what can you
// do?", "what data do you have?", "how recent is the data?") are answered from what the bridge knows,
// straight away and exactly, instead of letting the AI guess.
const META = {
  greeting: /^\s*(hi+|hello|hey|hai|salam|salaam|assalamu? ?alaikum|good (morning|afternoon|evening))\b[\s!.,]*(there|team|ai|routepro( ai)?)?[\s!.,]*$/i,
  // (1.26) "hello, how are you?": answered here, not by the AI (a second of CPU and a chance of odd words)
  howAreYou: /^\s*(?:(?:hi+|hello|hey|hai|salam|salaam)[\s,!.]+)?(?:how are you|how r u|how are u|how('s| is) it going|how do you do|kaise ho|kya haal hai)[\s\w,!?.]{0,20}$/i,
  thanks: /^\s*(thanks?( you)?( so much| a lot)?|thank you( so much| very much)?|thx|ty|shukriya|ok(ay)? thanks?)[\s!.,]*$/i,
  ack: /^\s*(ok(ay)?|k|great|perfect|cool|nice|good|got it|fine|alright|sure|noted|done)[\s!.,]*$/i,
  bye: /^\s*(?:(?:ok(?:ay)?|thanks?|thank you)[\s,!.]+)?(bye|bye bye|goodbye|good bye|see you|see ya|cya|take care|good night)[\s!.,]*$/i,
  connection: /\b(which|what)\b[^?]{0,40}\b(report|model|data ?set|database|data source|source|file|ai|llm)\b[^?]{0,40}\b(connect\w*|using|use|used|linked|reading|attached|running|powered|behind|answering)\b|\b(are|is|am) (you|we|it|this|i) (connected|linked)\b|\b(you|we)('re| are) (connected|linked)\b|\b(which|what) (report|model|data ?set|dashboard) (is this|are we (on|in|using)|am i (on|in|using)|do you use)\b|\bwhich (ai|llm|model) (are you|is this|do you use)\b|\b(who|what) are you\b/i,
  capabilities: /^\s*(?:(?:hi|hello|hey)[\s,!.]+)?(help|what can (you|i) (do|ask)|what do you do|how (do|can|should) i (use|ask)( (this|you))?|what (questions|things|kind of questions) can i ask( you)?|what do you know)\b[\s\w?!.]{0,30}$/i,
  // (3 Dec 2026, live: "what you can find" mid-chat re-ran the last answer) the family of "what can you do" wordings,
  // with or without "do" and in either word order; only a few closing words may follow (a figure or list after it is a
  // data question: "what can you show me about sales by route")
  aboutMe: /^\s*(?:(?:hi|hello|hey|ok(?:ay)?|so|and)[\s,!.]+)?(?:please\s+)?(?:what(?:\s+all|\s+else)?\s+(?:(?:can|could|do|should|would)\s+(?:you|u|i|we|this|it)|(?:you|u|i|we)\s+(?:can|could))\s+(?:do|ask|find|show|see|get|tell|answer|know|help(?:\s+with)?)|what\s+(?:do|does)\s+(?:you|u|this|it)\s+(?:know|have|do|cover|contain)|what(?:\s+all)?\s+(?:is|'s)\s+(?:in|inside)\s+(?:this|the)\s+(?:report|data|dashboard)|what\s+(?:data|information|figures|numbers|questions)\s+(?:do|can|could)\s+(?:you|u|i|we)\s+(?:have|ask|see|get|show)|help(?:\s+me)?)(?:\s+(?:me|for me|here|now|with this|in this report|from this report|about this report|in here|on this report|to me|for me here))?\s*[?.!]*\s*$/i,
  // (2.2.59, owner 24 Dec 2026: "keep me updated" was answered with a figure) being told later: it can't. The whole message only ("keep me
  // updated on sales by area" names a figure, and is a question about it)
  notify: /^\s*(?:(?:ok(?:ay)?|please|pls|and|so)[\s,!.]+)*(?:(?:can|could|will|would)\s+you\s+)?(?:please\s+)?(?:keep\s+(?:me|us)\s+(?:updated|posted|informed|in\s+the\s+loop)|(?:notify|alert|remind|inform|update|ping|call|message)\s+(?:me|us)|let\s+(?:me|us)\s+know|send\s+(?:me|us)\s+(?:an?\s+|the\s+|some\s+|daily\s+|weekly\s+|regular\s+)*(?:updates?|alerts?|notifications?|reminders?|reports?|e-?mails?))(?:\s+(?:please|pls|later|tomorrow|daily|weekly|monthly|every\s+(?:day|week|month|morning)|regularly|always|about\s+(?:it|this|that)|on\s+(?:it|this|that)|when\s+(?:it|something|anything)\s+changes?|if\s+(?:something|anything|it)\s+changes?|by\s+e?-?mail|thanks?|thank\s+you))*\s*[!.?]*\s*$/i,
  // ("never mind", "good job team", "i will check later": nothing is asked)
  nothingAsked: /^\s*(?:(?:ok(?:ay)?|no|oh|hmm|well)[\s,!.]+)*(?:never\s*mind|forget\s+(?:it|that)|leave\s+it|no\s+(?:problem|worries|need|thanks?|thank\s+you)|(?:very\s+|really\s+)?(?:good|great|nice|excellent|amazing|well)\s+(?:job|work|done|one)|well\s+done|you\s+are\s+(?:the\s+best|great|good|amazing|awesome|very\s+(?:good|helpful|smart))|(?:this|that|it)\s+is\s+(?:nice|great|good|cool|awesome|perfect|amazing|fine|helpful|very\s+(?:nice|good|helpful))|(?:i\s+(?:will|ll)|i['’]ll|let\s+me|will)\s+(?:check|see|come\s+back|do\s+it|ask|look)(?:\s+(?:it|this|that|you|again|later|tomorrow))*|(?:talk|see\s+you)\s+(?:later|soon|tomorrow)|later)(?:\s+(?:team|bro|man|sir|buddy|friend|now|then|please|thanks?|today))*\s*[!.]*\s*$/i,
  // (2.2.56, owner 23 Dec 2026: "how much you can answer" was offered Outstanding 31-60) how much, how well or whether everything
  // it can answer: only words about the assistant, to the end of the question ("how much can you show of sales" is about sales)
  howMuch: /^\s*(?:(?:hi|hello|hey|ok(?:ay)?|so|and|but)[\s,!.]+)?(?:(?:how\s+(?:much|many(?:\s+(?:questions?|things?))?|well|good|smart|intelligent|accurate|reliable|correct|useful)|what\s+(?:kind|type|sort)s?\s+of\s+(?:questions?|things?|answers?)|which\s+(?:questions?|things?|type\s+of\s+questions?))\s+(?:(?:can|could|do|are|will|is)\s+)?(?:you|u|ur|your|this\s+(?:ai|tool|bot|chat|assistant))|(?:can|could|do|will|are)\s+(?:you|u)(?=[\s\S]*\b(?:everything|anything|any|all)\b)|tell\s+me\s+about\s+(?:yourself|you)|introduce\s+yourself|(?:your|ur)\s+(?:capabilit|abilit|limit)\w*)(?:\s+(?:can|could|will|are|is|do|be|able|to|answers?|answering|know|understand|help|tell|show|give|handle|solve|me|us|with|about|my|the|this|report|data|questions?|everything|anything|any|all|of|it|for|now|right|correctly|accurately|here|really|actually|limits?|answer(?:ed)?))*\s*[?.!]*\s*$/i,
  dataList: /\bwhat (data|measures|kpis?|metrics|fields|information|numbers|figures)\b[^?]{0,30}\b(have|available|there|can|do you|does)\b|\bwhat('s| is) in (this|the) (report|data)\b|\b(which|what) (figures|measures|kpis?|metrics|numbers|data|things|questions)\b[^?]{0,20}\b(can|could|do|should) (i|we) (ask|see|get|use)\b|\blist (the |all )?(figures|measures|kpis?|metrics)\b/i,
  freshness: /\b(how (recent|old|fresh|up to date|current)( is)?( the| this)? data|up to (what|which) date|data (till|until|up to) when|till when|until when|last refresh\w*|when was (the |this )?(data|report) (last )?(refreshed|updated)|data (range|coverage)|which dates (are|does))\b/i
};
// (2.2.57, owner 24 Dec 2026: "what data is in this report" was refused as off topic; 28 of 64 such questions were asked back or
// guessed) a question about the report itself: EVERY word of it is one of these, so no figure, list, name or period is ever lost.
// Kinds, by the word that says what is wanted: when (its dates), how (what to ask), source (where the numbers come from), what
const REPORT_WORDS = {
  plain: "what whats which where who how why is are was am be do does did can could should would will may might has have had i we you u me my our us your it its this that these those the a an of in on at to for from with about and or any all some there here now please pls tell show give get got list see find know explain describe summary summarize overview "
    + "report reports dashboard dashboards app tool page pages visual data information info content contents details detail main kind kinds type types sort inside available included include includes contain contains cover covers covered offer offers offering provide provides providing service services support supports hold holds exist exists mean means more else exactly really actually full complete "
    + "power bi powerbi pbi ai bot chat assistant screen chart charts graph answer answers reply replies tum aap tumhara aapka kar karte karta sakte sakta sakti ho "
    + "yeh ye yah isme ismein iss kya hai hain kis baare bare mein me ka ke ki batao bataiye dikhao kaunsa kaunsi kaunse konsa "
    // (2.2.61, owner 24 Dec 2026: "tum kya jaante ho" was refused)
    + "jaante jante jaanta janta jaanti janti aata aati aate ata ati maloom pata tumhe tumhein aapko aap ko kuch kaise madad bata",
  what: "figure figures kpi kpis measure measures metric metrics number numbers field fields column columns table tables dimension dimensions breakdown breakdowns filter filters list lists category categories group split",
  when: "when date dates period periods year years month months day days week weeks time old recent fresh latest live current updated update refreshed refresh till until upto up start starts end ends range history historical long far back",
  how: "example examples sample samples suggest suggestion suggestions question questions ask asking use using start begin work works help guide need",
  self: "purpose purposes role roles job jobs duty duties goal goals aim benefit benefits advantage advantages useful helpful capable capability capabilities ability abilities skill skills limit limits limitation limitations feature features function functions kaam madad made built created designed meant intended for",
  // (2.2.57, owner 24 Dec 2026: "why the power bi is slow" in a chat was answered with Outstanding 31-60) the tool itself misbehaves
  trouble: "slow slowly slower lag lags lagging laggy hang hangs hanging hung freeze freezes frozen freezing stuck crash crashes crashed crashing error errors broken loading respond responding response taking takes took long longer much so very too not opening today always every everytime",
  source: "source sources come comes coming safe secure security private privacy confidential shared leave leaves stored store saved trust reliable real true correct accurate"
};
const WORD_KIND = new Map(Object.entries(REPORT_WORDS).flatMap(([k, t]) => t.split(" ").map(w => [w, k])).reverse());
const TROUBLE = /\b(?:slow\w*|lag\w*|hang\w*|hung|fre?ez\w*|froze\w*|stuck|crash\w*|errors?|broken|(?:not|taking|takes|took)\s+(?:so\s+|too\s+|very\s+)?(?:long|much time|time|loading|responding|opening|working))\b/;
const TOOL = /\b(?:power\s?bi|pbi|reports?|dashboards?|pages?|app|tool|visual|screen|chat|ai|bot|assistant|charts?|graphs?|you|answers?|repl(?:y|ies))\b/;
const SUBJECT = /\b(?:reports?|dashboards?|app|tool|page|data|information|info|figures?|kpis?|measures?|metrics?|numbers?|fields?|columns?|tables?|dimensions?|breakdowns?|filters?|questions?|examples?|help|years|dates|isme|ismein)\b/;
function aboutReport(question) {
  const q = String(question || "").toLowerCase().replace(/['’]s\b/g, " is").replace(/[^a-z0-9]+/g, " ").trim(), words = q.split(" ").filter(Boolean);
  if (words.length < 2 || words.length > 14 || !words.every(w => WORD_KIND.has(w))) return null;
  if (TROUBLE.test(q) && TOOL.test(q)) return "trouble";
  if (words.some(w => WORD_KIND.get(w) === "trouble") && !/\b(?:long|not|today|every|always|much|so)\b/.test(q)) return null;
  // ("what figures are up this month": a question about the numbers of a period)
  if (/\b(?:this|last|current|previous)\s+(?:day|week|month|year|quarter)s?\b/.test(q)) return null;
  if (/^(?:from\s+)?where\b.*\b(?:get|got|come|comes|coming|from)\b|\b(?:who|anyone|someone)\s+(?:else\s+)?(?:can|could)\s+see\b|^(?:can|do|does)\s+(?:you|u|ai)\s+(?:have\s+)?(?:see|read|access)\b/.test(q)) return "source";
  if (/^why\s+(?:are|r)\s+(?:you|u)\s+here$/.test(q)) return "how";
  if (/^(?:what|which)\s+(?:figures?|kpis?|measures?|metrics?|numbers?|data|fields?)\s+can\b/.test(q)) return "what";
  if (/^how\s+(?:do|did|does|can)\s+(?:you|u|it|this)\s+(?:get|got|find|know)\b/.test(q)) return "source";
  if (/^(?:how|explain how|tell me how)\s+(?:does|do|is)\s+(?:this|it|you|u)\s+work\w*$/.test(q)) return "source";
  if (/\b(?:tum|aap|tumhe|tumhein|aapko)\b/.test(q) && /\b(?:kar|karte|karta|kaam|madad|jaante|jante|jaanta|janta|jaanti|janti|aata|aati|aate|ata|ati|maloom|pata|bata)\b/.test(q)) return "how";
  if (/^(?:how|what)\b.*\b(?:use|start|begin|help|ask)\b/.test(q) && /\b(?:this|it|you|u|here)\b/.test(q)) return "how";
  // ("what is you purpose", the owner's own typing) what the assistant or the report is for: "you", the app or the report is named
  // ("what is the goal" alone may be a target: left as before)
  if (words.some(w => WORD_KIND.get(w) === "self") && !/^who\b/.test(q) && /\b(?:you|u|your|yours|app|tool|this|report|dashboard)\b/.test(q)) return "how";
  // (2.2.60, owner 24 Dec 2026: "what you can offer" was offered promotions) what the assistant offers, "you" being named
  if (!SUBJECT.test(q) && /\bwhat\b/.test(q) && /\b(?:you|u)\b/.test(q) && /\b(?:offer|offers|offering|provide|provides|providing|services?|supports?|explain)\b/.test(q)) return "how";
  if (!SUBJECT.test(q) || words.some(w => WORD_KIND.get(w) === "self")) return null;
  // ("show data", "report details", "list the numbers": nothing says it is a question about the report: asked which figure, as before)
  if (!/^(?:what|whats|which|where|who|how|why|when|is|are|can|could|do|does|tell|explain|describe|summary|summarize|overview|yeh|ye|yah|isme|ismein|iss|kya|kis|till|until|upto|up|from|suggest|i|help)\b/.test(q) && !/\b(?:available|there|have|all (?:the )?(?:kpis|measures|metrics|figures|fields)|examples?|questions?)\b/.test(q)) return null;
  const kinds = new Set(words.map(w => WORD_KIND.get(w)));
  // (several can stand together, "which dates does the data cover": the most telling first)
  return kinds.has("source") || /^(?:how|explain how|tell me how)\b.*\bworks?\b/.test(q) ? "source" : /\b(?:questions?|examples?|samples?|suggest\w*|ask|asking|use|using|help|guide|work|works)\b/.test(q) ? "how" : kinds.has("when") && !/\b(?:kpis?|measures?|metrics?|figures?|fields?|tables?|dimensions?|filters?)\b/.test(q) ? "when" : "what";
}
// (2.2.59, owner 24 Dec 2026: "what a great return", "thanks for the good return value" and "what a save on the sales" were answered with
// numbers) thanks, praise and exclamations ask nothing, also when a figure is named in them: it is offered, never shown unasked
const ASKS = /\b(?:show|give|list|tell|find|get|want|need|how|which|who|when|where|why|now|also|then|next|compare|vs|versus|by|per|top|bottom|and\s+what|what\s+(?:is|are|was|about)|can|could|please\s+(?:show|give))\b|\?/i;
const PRAISE = "(?:wow|great|nice|amazing|awesome|excellent|impressive|wonderful|fantastic|superb|brilliant|bravo|congrats|congratulations|cool|lovely)";
const PRAISED = "(?:the|our|your|my|this|that|these|those|is|are|was|were|on|of|for|in|with|to|and|very|so|really|all|you|team|everyone|guys|job|work|report|numbers?|results?|performance|figures?|sales|value|collections?|returns?|good|growth|achievement|targets?|coverage|visits|month|today|dashboard|answers?|tool|app)";
const PRAISE_FORM = new RegExp(`^\\s*(?:oh\\s+|so\\s+|very\\s+)?${PRAISE}(?:[\\s,!.]+(?:${PRAISE}|${PRAISED}))*\\s*[!.]*\\s*$`, "i");
function asksNothing(q) {
  if (q.length > 160) return null;
  const thanks = q.match(/^\s*(?:(?:ok(?:ay)?|great|wow)[\s,!.]+)?(?:many\s+)?(?:thanks?(?:\s+you)?|thx|shukriya)(?:\s+(?:so|very)\s+much|\s+a\s+lot)?\s+(?:for|to|team|again|indeed|you)\b(.*)$/i);
  if (thanks && !ASKS.test(thanks[1])) return "thanks";
  // ("what a load request is", "what a customer owes" do ask)
  const what = q.match(/^\s*(?:wow[\s,!.]+|oh[\s,!.]+)?what\s+an?\s+(.+)$/i);
  if (what && !ASKS.test(what[1]) && !/\b(?:is|are|was|were|means?|does|did|do|has|have|had|bought|buys?|buy|owes?|sold|sells?|should|costs?|pays?|paid|looks?|gets?|returned|ordered|visited)\b/i.test(what[1])) return "praise";
  // (one word, "great", has its own reply; "great" before a name, "great foods sales", is that name)
  if (/\s/.test(q.trim()) && PRAISE_FORM.test(q)) return "praise";
  return null;
}
const niceDay = v => (isoOk(v) ? relativePeriods.range(v, v) : String(v || ""));
const AI_NAME = () => String(CONFIG.ollamaModel).replace(/^qwen(\d)\.?(\d)?:?(\d+b)?.*$/i, (m, a, b, size) => `Qwen ${a}${b ? `.${b}` : ""}${size ? ` ${size.toUpperCase()}` : ""}`);
function metaAnswer(question) {
  const q = String(question || "").trim();
  const title = act().title ? `"${act().title}"` : "";
  const report = title ? `the ${title} report` : "this report", Report = title ? `The ${title} report` : "This report";
  const range = rng() ? `from ${niceDay(rng().from)} to ${niceDay(rng().to)}` : null;
  const main = language.measureLabel(primaryMeasureName() || "") || "sales";
  const calNote = () => {
    const m = relativePeriods.ownCalendar(calendar()) && rng() ? relativePeriods.latest("month", rng().to, calendar()) : null;
    return m ? ` It uses its own business calendar, so months follow the report (for example ${m.label} = ${relativePeriods.range(m.from, m.to)}).` : "";
  };
  const samples = (act().suggestions || []).slice(0, 4).map(x => ({ label: x, question: x }));
  const breakdowns = () => [...new Set(breakdownChoices().map(c => plural(c.noun, 2)))].slice(0, 6);
  if (META.greeting.test(q)) return { answer: `Hello. Ask a question about ${report}. For example:`, suggestions: samples, suggestionsTitle: "Try:" };
  if (META.howAreYou.test(q)) return { answer: `Thank you. What would you like to know about ${report}? For example:`, suggestions: samples, suggestionsTitle: "Try:" };
  if (META.thanks.test(q)) return { answer: "You're welcome. You can ask another question at any time." };
  if (META.ack.test(q)) return { answer: "You can ask another question at any time." };
  const nothing = asksNothing(q);
  if (nothing) {
    let named = null; try { named = require("../planner/shapes").measureIn(q); } catch { named = null; }
    const label = named && !named.column ? String(language.measureLabel(named.name)) : "";
    return { answer: `${nothing === "thanks" ? "You're welcome." : "Thank you."} ${label ? `If you want the ${label.toLowerCase()} figures, select an option below.` : "Ask another question any time."}`,
      ...(label ? { suggestions: [label, `${label} by month`].map(x => ({ label: x, question: x })), suggestionsTitle: "Show:" } : {}) };
  }
  if (META.notify.test(q)) return { answer: "Updates, alerts and reminders are not supported. For the latest numbers, ask again, for example \"what changed this week\".", suggestions: ["What changed this week", "What changed this month"].map(x => ({ label: x, question: x })), suggestionsTitle: "Try:" };
  if (META.nothingAsked.test(q)) return { answer: /^\W*(?:never|forget|leave|no\b|i\b|let\b|will\b|later|talk|see)/i.test(q) ? "No problem. Ask me any time." : "Thank you. You can ask another question at any time." };
  // ("i love this report": nothing is asked)
  if (/^\s*(?:i|we)\s+(?:really\s+|just\s+|so\s+)?(?:love|like|enjoy)\s+(?:using\s+)?(?:this|it|the|your|you)(?:\s+(?:report|dashboard|app|tool|assistant|chat|page|visual|answers?|so|very|much|a|lot|thing))*\s*[.!]*\s*$/i.test(q)) return { answer: "Thank you. You can ask another question at any time." };
  if (META.bye.test(q)) return { answer: "Goodbye." };
  const own = aboutReport(q);
  if (META.connection.test(q) && own !== "trouble" && !(own === "how" && !/\bmodel\b/i.test(q))) {
    const aiAsked = /\b(ai|llm|language model|which model are you)\b/i.test(q);
    return { answer: `Answers come from ${report}${range ? `, which has ${main.toLowerCase()} data ${range}` : ""}.${calNote()}\n\n${CONFIG.service
      ? `Your questions are read by an AI model on the Ask My Model server${aiAsked ? ` (${AI_NAME()})` : ""}. The numbers come from the published report in Power BI, with your own access: you only see data you're allowed to see.`
      : `Your questions are read by an AI model that runs on this computer${aiAsked ? ` (${AI_NAME()})` : ""}; the numbers come straight from the report, and no data leaves this computer.`}` };
  }
  const kind = own;
  if (kind === "trouble") return { answer: "The status of Power BI and this page is not available here. Refresh the page; if the problem continues, contact the report owner.\n\nResponse time: questions read by fixed rules are quick, questions that need the AI take longer. Naming a figure and a breakdown, for example \"sales by area\", is the quickest.", suggestions: samples, suggestionsTitle: "Try:" };
  if (/^\s*(?:can|could|do|will)\s+(?:you|u|it|this)\s+(?:please\s+)?(?:make|draw|create|show|give|plot|do)\s+(?:me\s+)?(?:an?\s+|some\s+)?(?:charts?|graphs?|visuals?|diagrams?|tables?)\s*[?.!]*\s*$/i.test(q))
    return { answer: "Yes. Ask for a figure and add how you want to see it, for example \"sales by area as a bar chart\" or \"monthly sales as a line chart\".", suggestions: samples, suggestionsTitle: "Try:" };
  if (kind === "when" && range) return { answer: `${Report} has ${main.toLowerCase()} data ${range}. The latest date with data is ${niceDay(rng().to)}.${calNote()}`, suggestions: samples, suggestionsTitle: "Try asking:" };
  if (kind === "how" || META.capabilities.test(q) || META.howMuch.test(q) || (META.aboutMe.test(q) && !META.dataList.test(q))) {
    let steps = false; try { steps = require("./process").hasProcesses(); } catch { steps = false; }
    const b = breakdowns();
    return { answer: `Ask My Model answers questions about ${report} from its live data: totals, top and bottom lists, trends, comparisons between periods, shares, rankings and year to date. Available figures: ${friendlyMeasureList(6)}${b.length ? `, by ${b.join(", ")}` : ""}, for any period.${steps ? " It also explains RoutePro processes step by step." : ""}`, suggestions: steps ? [...samples, { label: "RoutePro processes", question: "List the RoutePro processes" }] : samples, suggestionsTitle: "For example:" };
  }
  if (kind === "what" || kind === "when" || META.dataList.test(q)) {
    const b = breakdowns();
    return { answer: `${Report} has figures for ${friendlyMeasureList(10)}.${b.length ? ` You can see them by ${b.join(", ")}, and by day, week, month, quarter or year.` : ""}${range ? ` The data runs ${range}.` : ""}`, suggestions: samples, suggestionsTitle: "For example:" };
  }
  if (META.freshness.test(q) && range) return { answer: `${Report} has ${main.toLowerCase()} data ${range}. The latest date with data is ${niceDay(rng().to)}.${calNote()}` };
  return null;
}

module.exports = { asksNothing, aboutReport, isSmallTalk, metaAnswer };