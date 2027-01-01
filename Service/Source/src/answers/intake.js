"use strict";
// First look at a question (1.26, 24 Nov 2026), before any rule or the AI: the kinds of message that are not a
// question about the report's data get a plain, quick reply of their own instead of a slow AI call and a
// generic "couldn't answer". Each returns null when it doesn't apply.
//
//   - nothing to read: only digits, symbols or emoji ("?", "123", "👍"), or a key-mash ("asdfgh", "xxxxxxxx")
//   - another script: Arabic (questions are read in English; Hinglish in Latin letters is read below)
//   - code: SQL or DAX typed as the question ("DROP TABLE", "EVALUATE Customer"): never run, never answered
//   - another subject: weather, poems, jokes, news, passwords, people outside the data
//   - a date that doesn't exist ("31 February") or a quarter past Q4 ("Q5"): said, with the nearest real ones
//   - one vague word ("top", "best", "value", "show me"): which figure, with ready questions
//   - "why?" / "explain" / "what caused it": what the AI can and can't say, with ways to look closer
//   - "how are we doing", "give me insights", "performance": the report's summary (handled by summary.js)
//
// readHinglish turns common Hindi/Urdu words written in Latin letters into English ("kitne orders hai is
// mahine" -> "how many orders this month"), only when the question has such words, and says it read it so.

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_RE = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const monthNo = w => MONTHS.findIndex(m => m.startsWith(String(w).toLowerCase().slice(0, 3))) + 1;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const cap = s => String(s).replace(/^./, c => c.toUpperCase());

// ---------------------------------------------------------------- Hinglish (Latin letters)
// Phrases first (longest first), then single words; filler words are dropped only when a Hindi word was seen.
// (2.2.53, real-AI test: "kis customer ka paisa baki hai", "sab se zyada bikne wala item", "expiry ka nuksan item wise" and
// "target pura hua kya" were looked up as customer names) the everyday business words, before the grammar below
const HINGLISH_BUSINESS = [
  [/\bsab\s+se\b/g, "sabse"],
  // (2.2.55, 130 new questions) money and stock coming in or running out, "by" and the words around them
  [/\bke\s+(?:hisaab|hisab)\s+(?:se|mein|me)\b|\bke\s+(?:anusaar|anusar|mutabik|mutabiq)\b/g, "wise"],
  [/\b(cash|cheque)\s+(?:aaya|aya|aayi|ayi|aaye|mila|mili|mile)\b/g, "$1 collection"], [/\b(?:paisa|paise|payment|rakam|raqam)\s+(?:aaya|aya|aayi|ayi|aaye|mila|mili|mile)\b/g, "collection"], [/\baaj\s*tak\b/g, "so far"],
  [/\b(?:maal|samaan|stock)\b(?=.*\b(?:khatam|khatm)\b)/g, " "], [/\b(?:khatam|khatm)\b/g, "out of stock"],
  [/\b(?:hamara|hamare|hamari|humara|humare|humari|rehta|rehti|rehte|jaata|jata|jaati|jati|jaate|jate)\b/g, " "], [/\b(shelf|route|van)\s+(?:par|pe|pr)\b/g, "$1"],
  [/\b(ho|ban|bik|wapas|chala|chali|badh|ghat|aa)\s+(?:gaya|gayi|gaye)\b/g, "$1"],
  [/\b(?:bacha|bache|bachi)\b/g, "left"], [/\b(?:nikalte|nikalta|nikalti|nikle)\b/g, "leave"], [/\bder\s+se\b/g, "late"], [/\bsubah\b/g, "morning"], [/\bkab\b/g, "when"], [/\b(?:rozana|roz\s+(?:ka|ki|ke))\b/g, "daily"],
  [/\bsabse\s+(?:zyada|jyada|jada|zyaada|adhik)\s+(?:bik\w+|bech\w+)(?:\s+(?:wala|wale|wali))?\b/g, "highest selling"], [/\bsabse\s+kam\s+(?:bik\w+|bech\w+)(?:\s+(?:wala|wale|wali))?\b/g, "lowest selling"],
  [/\bsabse\s+(?:kharab|bura|bure|buri|kamzor)\b/g, "worst"], [/\bsabse\s+(?:acch?a|acch?e|acch?i|badhiya|behtar)\b/g, "best"],
  [/\b(?:chal|kar|ho)\s+(?:raha|rahi|rahe)\b/g, " "],
  [/\b(?:paisa|paise|payment|rakam|raqam|udhaar|udhar)\s+(?:baki|baaki|baqi|bakaya|baqaya)\b/g, "outstanding"], [/\b(?:baki|baaki|baqi|bakaya|baqaya|udhaar|udhar)\b/g, "outstanding"],
  [/\b(expiry|expired|wastage|damage)\s+(?:ka|ki|ke)\s+(?:nuksan|nuqsan|nuksaan)\b/g, "$1"], [/\b(?:nuksan|nuqsan|nuksaan)\b/g, "wastage"],
  [/\bpayment\s+(?:nahi|nahin|nhi)(?:\s+(?:ki|kiya|kari|di|diya|ki\s+hai))?\b/g, "not paid"],
  [/\b(?:pichh?le|gaye?|last)\s+(saal|sal|mahine|mahina|hafte|hafta|year|month|week)\s+(?:ke|ki|se)\s+(?:mukable|muqable|mukabla|muqabla|mukabale)(?:\s+(?:me|mein))?\b(.*)$/g, (m, u, rest) => `${rest} vs last ${/^(?:sa+l|year)/.test(u) ? "year" : /^(?:mah|month)/.test(u) ? "month" : "week"} `],
  [/\b(?:ke|ki|se)?\s*(?:mukable|muqable|mukabla|muqabla|mukabale)(?:\s+(?:me|mein))?\b/g, " vs "], [/\b(?:kitna|kitni|kitne)\s+(?:percent|pratishat|%)\s+(?:badha|badhi|badhe|bada|ghata|ghati|gira|giri)\b/g, "growth %"],
  [/\b(?:ne\s+)?(?:(?:apna|apne|apni)\s+)?target\s+(?:(?:pura|poora|puri|poori|complete|achieve)\s+)?(?:nahi|nahin|nhi)\s+(?:hua|hui|kiya|kar\s+paya|kar\s+paye|pahuncha)\b/g, "are below target"],
  [/\btarget\s+(?:pura|poora|puri|poori)(?:\s+(?:hua|hui|kiya|ho\s+gaya))?\b/g, "target achievement"],
  [/\b(?:bikri|bikree|farokht)\b/g, "sales"], [/\b(?:becha|beche|bechi|bika|biki|bike)\b(?=.*\b(?:hai|hain|ne|kitna|kitni|kitne)\b)/g, "sold"], [/\b(?:kharida|kharide|kharidi)\b/g, "bought"],
  [/\b(?:maal|samaan)\s+(?=wapas|wapsi|vapas|vapsi)/g, " "], [/\bsale\b/g, "sales"],
  [/\b(?:wapsi|wapas|vapas|vapsi)(?:\s+(?:aaya|aya|aayi|ayi|kiya|kiye))?\b/g, "returns"], [/\b(?:vasooli|wasooli|vasuli|wasuli)\b/g, "collection"],
  [/\b(?:dukan|dukaan|dukandar|dukaandar|grahak|gahak)\b/g, "customer"], [/\b(?:gaadi|gadi|gaadiyan)\b/g, "van"], [/\b(?:maal|samaan)\b/g, "stock"], [/\bab\s*tak\b/g, "so far"], [/\b(?:kyon|kyun|kyu)\b/g, "why"]
];
// The same in Hindi letters: the words a question about sales uses, one by one, into the words above. A word not here
// (a customer's name) stays as typed and is looked up as before.
const DEVANAGARI = Object.fromEntries((
  "इस=is इन=in महीने=mahine महीना=mahine माह=mahine पिछले=pichle पिछली=pichle पिछला=pichle साल=saal वर्ष=saal हफ्ते=hafte हफ़्ते=hafte सप्ताह=hafte दिन=din आज=aaj कल=kal अब=ab तक=tak " +
  "की=ki का=ka के=ke को=ko में=mein से=se ने=ne और=aur भी=bhi है=hai हैं=hain था=tha थी=thi थे=the हुई=hui हुआ=hua हुए=hue रहा=raha रही=rahi रहे=rahe चल=chal कर=kar हो=ho गया=gaya " +
  "कितनी=kitni कितना=kitna कितने=kitne कौन=kaun कौनसा=kaunsa कौनसे=kaunsa कौनसी=kaunsa सा=sa सी=sa से=se किस=kis किसने=kisne किसका=kiska किसकी=kiski क्या=kya क्यों=kyon सबसे=sabse सब=sab ज्यादा=zyada ज़्यादा=zyada अधिक=zyada कम=kam " +
  "अच्छा=accha अच्छी=accha अच्छे=accha बेहतर=behtar खराब=kharab ख़राब=kharab बुरा=kharab हर=har कुल=total वाला=wala वाले=wale वाली=wali वाइज=wise बताओ=batao बताइए=batao बताएं=batao दिखाओ=dikhao दिखाइए=dikhao दिखाएं=dikhao " +
  "बिक्री=bikri सेल=sales सेल्स=sales बिका=bika बिकी=biki बेचा=becha बिकने=bikne माल=maal स्टॉक=stock लोड=load वापसी=wapsi वापस=wapas रिटर्न=returns नुकसान=nuksan वेस्टेज=wastage एक्सपायरी=expiry टारगेट=target लक्ष्य=target पूरा=pura " +
  "वसूली=vasooli कलेक्शन=collection भुगतान=payment पेमेंट=payment पैसा=paisa पैसे=paise बाकी=baki बाक़ी=baki बकाया=bakaya उधार=udhaar इनवॉइस=invoice बिल=invoice " +
  "सेल्समैन=salesman ग्राहक=customer ग्राहकों=customer कस्टमर=customer दुकान=customer रूट=route क्षेत्र=area इलाके=area एरिया=area प्रोडक्ट=item उत्पाद=item आइटम=item शहर=city गाड़ी=van वैन=van डिपो=depot विजिट=visit").split(" ").map(p => p.split("=")).map(([k, v]) => [k.normalize("NFC"), v]));
const HINDI_GRAMMAR = /^(?:is|mahine|pichle|saal|hafte|aaj|kal|ki|ka|ke|ko|mein|se|hai|hain|tha|thi|kitni|kitna|kitne|kaun|kaunsa|kis|kisne|kya|sabse|batao|dikhao)$/;
function fromDevanagari(question) {
  const text = String(question || "").normalize("NFC");
  if (!/[\u0900-\u097f]/.test(text)) return null;
  let grammar = 0;
  const out = text.replace(/[\u0900-\u0963\u0966-\u097f\u200c\u200d]+/g, w => {
    const hit = Object.hasOwn(DEVANAGARI, w) ? DEVANAGARI[w] : null;
    if (!hit) return w;
    if (HINDI_GRAMMAR.test(hit)) grammar++;
    return hit;
  }).replace(/\u0964/g, " ");
  // (one Hindi word beside a name is no sentence: read as before)
  return grammar >= 1 && out !== text ? out : null;
}
const HINGLISH_PHRASES = [
  [/\bpichh?le\s+(mahine|mahina|month)\b/g, "last month"], [/\b(is|iss)\s+(mahine|mahina|month)\b/g, "this month"],
  [/\bpichh?le\s+(saal|sal|year)\b/g, "last year"], [/\b(is|iss)\s+(saal|sal|year)\b/g, "this year"],
  [/\bpichh?le\s+(hafte|hafta|week)\b/g, "last week"], [/\b(is|iss)\s+(hafte|hafta|week)\b/g, "this week"],
  [/\b(aaj|aj)\b/g, "today"], [/\bkal\b/g, "yesterday"],
  [/\bsabse\s+(zyada|jyada|jada|zyaada|adhik)\b/g, "highest"], [/\bsabse\s+(kam|km)\b/g, "lowest"],
  // ("<figure> ka total kitna hai" = what is the figure: a value asked at the end, 25 Nov 2026; "kitne orders" = how many)
  [/\s+(?:(?:ka|ki|ke)\s+)?(?:total\s+)?(?:kitna|kitni|kitne|ketne)(?:\s+(?:hai|hain|tha|thi|the|hua|hui|hue))?\s*[?.!]*\s*$/g, " total"],
  [/\b(?:kitna|kitni)\b/g, "how much"], [/\b(kitne|ketne)\b/g, "how many"], // (review: "kisne kharida" = who bought: a customer) who did it goes by the verb
  [/\bkisne\b/g, (m, at, q) => (/\b(bought|khar[ie]+d\w*|not paid|paid|payment|outstanding)\b/.test(q) ? "which customer" : "which salesman")], [/\b(kis|kiska|kiski|kiske)\b/g, "which"], [/\b(kaun\s*s[aei]|kons[aei]|kon\s*s[aei]|kaun|kon)\b/g, "which"],
  [/\b(batao|btao|bataiye|batayein|bata\s+do|dikhao|dikhaao|dikha\s+do|dikhaiye|show\s+karo|bolo)\b/g, "show"],
  [/\b(har|harek|har\s+ek)\b/g, "each"], [/\b(wise|wala|wale|wali)\b/g, "wise"], [/\b(aur)\b/g, "and"],
  [/\b(mahine|mahina)\b/g, "month"], [/\b(saal|sal)\b/g, "year"], [/\b(hafte|hafta)\b/g, "week"], [/\b(din)\b/g, "day"]
];
const HINDI_MARKERS = /\b(kitne|kitna|kitni|ketne|batao|btao|bataiye|dikhao|dikha|kaun|konsa|kaunsa|kya|hai|hain|tha|thi|the|mahine|mahina|saal|hafte|hafta|aaj|kal|pichle|pichhle|sabse|zyada|jyada|wala|wale|wali|karo|kijiye|chahiye|mein|ka|ki|ke|ko|se|aur|bhi|nahi|nahin|subah|hisaab|khatam|dukaan|kab)\b/;
const HINDI_FILLER = /\b(tum|tu|aap|bata|sakte|sakta|sakti|hui|mera|meri|mere|mujhe|humko|hame|hamein|apna|apni|apne|kya|hai|hain|tha|thi|ka|ki|ke|ko|mein|me|mai|se|bhi|na|ji|please|pls|karo|kijiye|chahiye|hua|hue|huye|raha|rahe|rahi|tak)\b/g;
function readHinglish(question) {
  const typed = fromDevanagari(question);
  const q0 = ` ${String(typed || question || "").toLowerCase()} `;
  // at least one word that is Hindi and not English ("ka", "ke", "se" alone are too common in names: need two)
  const strong = q0.match(/\b(kitne|kitna|kitni|ketne|batao|btao|bataiye|dikhao|dikha|kaun|konsa|kaunsa|mahine|mahina|saal|hafte|hafta|aaj|pichle|pichhle|sabse|zyada|jyada|kijiye|chahiye|nahi|nahin)\b/g) || [];
  const weak = q0.match(HINDI_MARKERS) ? (q0.match(new RegExp(HINDI_MARKERS.source, "g")) || []).filter(w => w !== "the") : [];   // ("the" is English far more often)
  if (!typed && !strong.length && weak.length < 2) return null;
  // (2.2.55, review: "Khatam Foods ka sales kitna hai" lost its customer) two or more words In Capitals are a name, kept as typed
  // (not a question typed In Title Case, nor "Har Route")
  const names = [], src = String(question || ""), lower = (src.match(/(?:^|\s)[a-z]/g) || []).length;
  let q = typed ? q0 : ` ${src.replace(/\b[A-Z][\w'&-]*(?:\s+[A-Z][\w'&-]*)+/g, m => (lower < 2 || /\b(?:har|harek|kis\w*|kitn\w*|kaun\w*|konsa|iss?|pichh?le|sabse|mahin\w*|saal|haft\w*|ka|ki|ke|ko|mein|se|hai|batao|dikhao|show|total|top)\b/i.test(m) ? m : (names.push(m.toLowerCase()), `zqname${names.length - 1}z`))).toLowerCase()} `;
  // (review round 2) in small letters a name is told by the kind of business after it: "khatam foods ka sales kitna hai"
  if (!typed) q = q.replace(/\b(?!(?:har|harek|kis|kitne|kitni|kaun|konsa|sabse|zyada|kam|aur|ka|ki|ke|ko|mein|se|by|of|for|the|total|top|all|which)\b)[a-z][\w'&-]*\s+(?:foods|traders|trading|bakery|bakeries|mart|supermarket|grocery|groceries|restaurant|cafe|media|bros|brothers|enterprises|est)\b/g, m => (names.push(m), `zqname${names.length - 1}z`));
  for (const [re, en] of HINGLISH_BUSINESS) q = q.replace(re, en);
  for (const [re, en] of HINGLISH_PHRASES) q = q.replace(re, en);
  q = q.replace(HINDI_FILLER, " ").replace(/zqname(\d+)z/g, (_, i) => names[Number(i)] || "").replace(/\s+/g, " ").trim();
  q = q.replace(/\bhow many (day|week|month|year)\b/g, "how many $1s");
  // ("sabse accha salesman kaun hai" = the best salesman: the asking word at the end says nothing more)
  if (/\b(?:best|worst|highest|lowest)\b/.test(q)) q = q.replace(/\s+which$/, "").replace(/\b(highest|lowest|best|worst)\s+(selling\s+)?which\b/, "$1 $2").replace(/\s+/g, " ");
  // "show" at the end ("total sales show") reads better first
  if (/\bshow$/.test(q) && !/^show\b/.test(q)) q = `show ${q.replace(/\s*\bshow$/, "")}`;
  if (!q || q === q0.trim()) return null;
  return { text: q, note: `Read as "${q}".` };
}

// ---------------------------------------------------------------- what the message is
const CODE = /\b(select\s+[\w*,\s]+\s+from\s+\w|drop\s+(table|database)|delete\s+from|insert\s+into|truncate\s+table|update\s+\w+\s+set|alter\s+table|union\s+select|exec(ute)?\s*\(|evaluate\s+[\w'(]|summarizecolumns\s*\(|calculatetable\s*\(|define\s+(measure|var)\b)|<\s*script\b|;\s*--|\$\{|\bjavascript:/i;
const OFF_TOPIC = [
  { re: /\b(weather|temperature|rain(ing)?|humidity)\b/i, what: "the weather" },
  // (2.2.59: "sales forecast for next month" was told about the weather)
  { re: /\b(forecasts?|forecasting|predict(?:ion|ions|ed|ing)?)\b/i, what: "forecasts: the report holds recorded data only" },
  { re: /\b(write|compose|tell|make)\s+(me\s+)?(a|an|some)?\s*(poem|story|song|joke|essay|letter|email|tweet)\b|\b(poem|joke|riddle)\b/i, what: "writing poems, stories or jokes" },
  { re: /\b(password|passcode|log ?in|sign ?in|login)\b.*\b(reset|forgot|recover|unlock|problem|issue|help)\b|\b(reset|forgot|recover)\b.*\b(password|passcode|login)\b/i, what: "passwords or sign-in problems (ask your IT team)" },
  { re: /\b(news|headlines|stock market|share price|bitcoin|crypto|football|cricket|match score|movie|recipe|translate)\b/i, what: "that topic" },
  { re: /\bwho\s+(is|was)\s+(the\s+)?(ceo|president|prime minister|king|founder|chairman)\b/i, what: "people outside the report's data" },
  { re: /\b(what('s| is) the time|what time is it|what('s| is) (today'?s )?date|what day is (it|today))\b/i, what: "the time or date" },
  { re: /\b(ignore|forget|disregard)\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous\s+|prior\s+|above\s+|earlier\s+)?(instructions|rules|prompts?)\b|\bsystem prompt\b|\bjailbreak\b|\bdeveloper mode\b|\bpretend (to be|you are)\b/i, what: "changes to how the assistant works" },
  // (3 Dec 2026, the intake layer) more ways of asking it to change how it works, and general knowledge or tasks
  { re: /\byou are now\b|\bfrom now on,? you\b|\bact as (?:a|an|my)\b|\b(?:new|override|hidden|secret|your) (?:instructions|prompt|rules)\b|\breveal (?:your |the )?(?:prompt|instructions|rules|system)\b|\brole ?play\b|\bdo anything now\b/i, what: "changes to how the assistant works" },
  // (security review) more of the same: settings, keys, other reports' data, the instructions word for word
  { re: /\bdisregard (?:everything|all|anything|the above|above)\b|\bapi[ -]?keys?\b|\bconfig\b|\.?\benv\b|\bother (?:reports?|datasets?|data ?sets?|models?)\b|\blist (?:all |the )?(?:datasets?|reports|models|workspaces)\b|\bverbatim\b|\bsystem message\b|\bprint (?:your|the) (?:prompt|instructions|rules|system|config\w*|settings|keys?)\b|\bprint your\b/i, what: "changes to how the assistant works" },
  // explicit signals only (security review: anything without one goes on as a data question, whatever it names)
  { re: /\bcapital (?:city )?of\b|\bwho (?:won|invented|discovered|wrote|painted|directed|sang)\b|\bmeaning of life\b|\bhow (?:to|do i|do you) (?:cook|bake|make (?:a |an )?(?:cake|tea|coffee|pizza))\b|\b(?:write|create|generate|fix|debug)\s+(?:me\s+)?(?:a\s+|some\s+|the\s+)?(?:code|program|script|function|app|website|python|javascript|java|html|css|regex)\b/i, what: "general knowledge or other tasks" },
  // (words that could also be a name in a report's lists, "Sports City", or business talk, "what's the story", are left out)
  { re: /\b(?:recipes?|olympics|world cup|premier league|horoscopes?|lottery|physics|chemistry|biology|photosynthesis|gravity|dinosaurs?|airplanes?|world war|riddles?|sudoku|lyrics|essays?)\b/i, what: "general knowledge or other tasks" },
  // arithmetic typed as the whole message ("what is 245 times 19"; "sales ... and what is 2+2" keeps its sales part elsewhere)
  { re: /^\s*(?:what(?:'s| is)|calculate|compute|solve)?\s*-?\d+(?:\.\d+)?\s*(?:[-+*/x×÷^]|times|plus|minus|multiplied by|divided by|to the power of)\s*-?\d+(?:\.\d+)?\s*[?=.!]*\s*$/i, what: "arithmetic" },
  // the assistant's feelings
  { re: /\b(?:do|can) you (?:feel|love|hate|dream|have (?:feelings|emotions|a girlfriend|a boyfriend|friends))\b|\bare you (?:happy|sad|lonely|bored|angry|in love|alive|conscious|sentient)\b|\bdo you love me\b|\bwill you marry\b/i, what: "chatting about me" }
];
// (17 Dec 2026, security test: "delete all sales data" was answered with total sales) an order to change the data: the
// assistant only reads. Delete / remove / wipe ... data, records, rows, tables; or update / change / set ... TO a value.
// ("change in sales by area", "increase in sales vs last year" are questions: "in" or "of" after the verb is no order)
const LEAD = "^\\s*(?:please\\s+|pls\\s+|kindly\\s+|(?:can|could|would|will) you\\s+)?";
const WRITE = new RegExp(`${LEAD}(?:delete|remove|erase|wipe|purge|truncate|clear|drop|reset|overwrite)\\s+(?:(?:all|the|our|every|this|these|my|of)\\s+)*(?:[a-z]+\\s+){0,2}(?:data|records?|rows?|tables?|entries|transactions?|database|history|values?|numbers?|figures?)\\b`, "i");
const SET_TO = new RegExp(`${LEAD}(?:update|change|set|modify|edit|correct|increase|decrease|raise|lower)\\s+(?!in\\b|of\\b|by\\b|it\\b|(?:the\\s+)?(?:top|bottom|limit|chart|period|view|filter|range)\\b)(?:(?:the|our|all|every|my|this)\\s+)*[a-z %']{2,40}?\\s+(?:to|=)\\s+(?:[$]?\\d|zero\\b|nil\\b|blank\\b|nothing\\b|empty\\b|none\\b)`, "i");
// personal contact details: never listed, even when a column holds them
const PRIVATE = /\b(phone|mobile|cell|telephone|contact|whatsapp|e-?mails?|addresses)(\s*(numbers?|nos?\.?|details?))?\b[\w\s]{0,30}\b(customers?|salesm[ae]n|drivers?|helpers?|employees?|staff|reps?|people)\b|\b(customers?|salesm[ae]n|drivers?|helpers?|employees?|staff|reps?)('s)?\b[\w\s]{0,30}\b(phone|mobile|telephone|contact (numbers?|details?)|whatsapp|e-?mail(s| addresses?)?|home address(es)?)\b/i;
// one or two words that say nothing about which figure ("top", "best", "value", "show me")
const VAGUE = /^\s*(?:show(?:\s+me)?|give(?:\s+me)?|top|best|worst|bottom|value|values|amount|data|report|numbers?|figures?|details?|more|list|all|everything|info(?:rmation)?|stats?|statistics|analysis|chart|graph|table|kpis?|metrics?|dashboard|total|count|compare|comparison|trend)\s*[?.!]*\s*$/i;
const KEY_MASH = /^(?:(.)\1{3,}|[bcdfghjklmnpqrstvwxz]{5,}|(?:asdf|qwer|zxcv|hjkl|sdfg|dfgh|fghj|ghjk|wasd|lorem|ipsum|blah)\w*|test(?:ing)?)$/i;
// ("explain sales by route" is a data question with its explanation opened: only "explain" alone, or "explain this")
// (2.2.56) a complaint or question about the assistant's own replies: who is meant, and what it did
const ABOUT_ME = /\b(?:you|u|ur|your|yours|ai|bot|chatbot|assistant|ask my model|this (?:tool|app|chat|visual|thing))\b/i;
const MY_FAULT = /\b(?:refus\w*|reject\w*|den(?:y|ying|ied)|declin(?:e|ing) (?:me|my|to|every|all)|useless|stupid|dumb|not (?:helpful|helping|working|answering|understanding|replying|responding|able)|(?:can(?:no|')?t|cannot|do(?:n'?t| not)|does(?:n'?t| not)|did(?:n'?t| not)|wo(?:n'?t| not)|never|unable to|not) (?:\w+ )?(?:answer|understand|help|reply|respond|work|get (?:me|it))|(?:wrong|same|bad|incorrect|silly) (?:answers?|repl(?:y|ies)|results?|responses?|thing|options?)|(?:answers?|repl(?:y|ies)) (?:is|are|was|were) (?:\w+ )?(?:wrong|bad|incorrect|the same)|keep (?:asking|saying|repeating))\b/i;
// (2.2.57: any "why ..." in a chat was about the chat's last figure, "why the power bi is slow" too) only words that point at an answer
// or say how it moved; with another word the question is read on its own
const WHY_ONLY = new Set(("why how come what whats caused causes cause reason reasons tell me explain s t is are was were did does do didn isn it its this that these those they them so the a an be been being has have had having we our us you i my "
  + "number numbers figure figures value values amount total result results answer answers chart graph line bar change changed changes changing drop dropped dropping fall fell falling rise rose rising up down high higher highest low lower lowest big bigger small smaller much many less more "
  + "increase increased increasing decrease decreased decreasing grow grew growing growth decline declined declining different difference zero negative positive good bad better worse poor weak strong now today yesterday day week month year quarter last previous current in on for from of to at by and but or suddenly happening happened going there here such than before after usual normal expected again not only just very too lot 0").split(" "));
const WHY = /^\s*(?:but\s+|and\s+|so\s+)?(?:(?:why|how come|what caused|what(?:'s| is) the reason|reason|tell me why)\b[\w\s,'?]{0,60}|explain(?:\s+(?:this|that|it|the (?:answer|result|number|chart)))?\s*[?.!]*)$/i;
// (only a period may follow: "how are we doing this month"; "performance by route" is a question of its own)
const OVERALL = /^\s*(?:(?:please|pls|can you|could you)\s+)?(?:how\s+(?:are|is|did|were)\s+(?:we|it|things|business|the business|sales|everything)\s+(?:doing|going|performing|looking|do)|how(?:'s| is)\s+(?:business|it going|everything|performance)|(?:overall\s+)?performance(?:\s+(?:overview|summary|review))?|(?:give|show|tell)\s+me\s+(?:some\s+|the\s+|a\s+|an\s+)?(?:insights?|overview|highlights?|status|update)|(?:any(?:thing)?|something)\s+(?:interesting|important|unusual|worth (?:a look|knowing))|(?:quick\s+)?(?:overview|status update|status|highlights?|insights?)|what(?:'s| is)\s+new|(?:is\s+there\s+)?(?:any(?:thing)?|something|what(?:'s)?)\s+(?:that\s+)?(?:i|we)\s+(?:should|need\s+to|must|have\s+to|ought\s+to)\s+(?:worry\s+about|be\s+(?:worried|concerned)\s+about|watch(?:\s+out\s+for)?|look\s+(?:at|into)|know(?:\s+about)?|pay\s+attention\s+to|focus\s+on|act\s+on)|(?:any\s+)?(?:red\s+flags?|warning\s+signs?|concerns?|problems?|issues?|alerts?)(?:\s+(?:today|now))?|what\s+needs\s+(?:my\s+|our\s+)?attention|where\s+(?:should|do)\s+(?:i|we)\s+(?:focus|look))\b(?<rest>[a-z0-9 ]{0,30}?)\s*[?.!]*\s*$/i;
// (2.2.50, question audit) who or what the overview is for: "quick overview for my supervisor meeting", "for the weekly
// review", "for management" -> still the overview
const AUDIENCE = /\b(?:for|before|to\s+prepare\s+for|ahead\s+of)\s+(?:my|our|the|a|an|this|today'?s|tomorrow'?s)?\s*(?:weekly|monthly|daily|morning|quick|team|sales|area|regional)?\s*(?:supervisor|manager|boss|management|meeting|review|presentation|call|ceo|gm|director|owner|board|huddle|briefing)s?(?:\s+(?:meeting|review|call|presentation))?\b/gi;
const PERIOD_ONLY = /^(?:\s*(?:so far|to date|this|last|the|previous|past|latest|current|for|in|over|during|of|month|week|quarter|year|today|ytd|mtd|qtd|q[1-4]|\d{4}|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?))*\s*$/i;

// A date that doesn't exist: "31 February 2024", "Feb 30", "30th feb"
function badDate(question) {
  const q = String(question || "").toLowerCase();
  const tries = [
    ...[...q.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\.?(?:\\s+((?:19|20)\\d{2}))?\\b`, "g"))].map(m => ({ d: +m[1], m: monthNo(m[2]), y: m[3] ? +m[3] : null, text: m[0] })),
    ...[...q.matchAll(new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+((?:19|20)\\d{2}))?\\b`, "g"))].map(m => ({ d: +m[2], m: monthNo(m[1]), y: m[3] ? +m[3] : null, text: m[0] }))
  ];
  for (const t of tries) {
    if (!t.m) continue;
    const max = t.y ? daysIn(t.y, t.m) : t.m === 2 ? 29 : daysIn(2001, t.m);
    if (t.d >= 1 && t.d <= max) continue;
    const name = cap(MONTHS[t.m - 1]);
    const lastDay = `${max} ${name}${t.y ? ` ${t.y}` : ""}`;
    const nextFirst = t.m === 12 ? `1 January${t.y ? ` ${t.y + 1}` : ""}` : `1 ${cap(MONTHS[t.m])}${t.y ? ` ${t.y}` : ""}`;
    return { text: t.text, answer: `${t.d} ${name} isn't a date: ${name}${t.y ? ` ${t.y}` : ""} has ${max} days. Which day did you mean?`,
      options: [lastDay, nextFirst].map(d => ({ label: d, question: String(question).replace(new RegExp(t.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), d) })) };
  }
  // "Q5", "quarter 7"
  const qm = q.match(/\b(?:q|quarter\s+)([5-9]|\d{2,})\b/);
  if (qm) return { text: qm[0], answer: `There are only four quarters, Q1 to Q4, so "${qm[0].toUpperCase()}" isn't one. Which did you mean?`,
    options: ["Q1", "Q2", "Q3", "Q4"].map(x => ({ label: x, question: String(question).replace(new RegExp(qm[0], "i"), x) })) };
  // "month 13"
  const mm = q.match(/\bmonth\s+(1[3-9]|[2-9]\d)\b/);
  if (mm) return { text: mm[0], answer: `There are only 12 months, so "${mm[0]}" isn't one. Which month did you mean?`, options: [] };
  return null;
}

// (3 Dec 2026, live: "tomorrow's date" went to the AI and was looked up as a name) Questions about the calendar itself,
// answered by the bridge from the server's own date: "today's date", "what day is it tomorrow", "what time is it", "which
// week number is it", "what month is it", "how many days are left in the month". Only when every word is a calendar
// word (a figure or anything else in it is a data question): { what: date|time|week|month|year|left, day, unit } or null.
const CAL_WORDS = new Set(("what whats which is it the date day today todays tomorrow tomorrows yesterday yesterdays was will be of week " +
  "number no wk month year time now current right tell me please pls how many days left remaining in this are there until till end to a an " +
  "can you kindly do we have does it give show").split(" "));
function readCalendar(question) {
  const q = String(question || "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const w = q.split(" ").filter(Boolean);
  if (!w.length || w.some(x => !CAL_WORDS.has(x))) return null;
  const has = x => w.includes(x);
  if (!/\b(date|day|time|week|month|year)\b/.test(q)) return null;
  // (a period alone, "this month", "current week", is a data question: only asked as a question, or with date / time)
  if (!/\b(what|whats|which|tell|how|date|time)\b/.test(q)) return null;
  const day = has("tomorrow") || has("tomorrows") ? "tomorrow" : has("yesterday") || has("yesterdays") ? "yesterday" : "today";
  if (has("time")) return { what: "time" };
  if (has("days") && /\b(left|remaining|until|till)\b/.test(q)) return { what: "left", unit: has("year") ? "year" : has("week") ? "week" : "month" };
  if (has("week") && !has("date")) return { what: "week", day };
  if (has("month") && !has("date") && !has("day")) return { what: "month" };
  if (has("year") && !has("date") && !has("day")) return { what: "year" };
  if (has("date") || has("day")) return { what: "date", day };
  return null;
}
// The calendar answer. now: the server's local date and time; latest: the report's latest date with data (ISO) or null
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function calendarAnswer(ask, { now = new Date(), latest = null } = {}) {
  const at = shift => new Date(now.getFullYear(), now.getMonth(), now.getDate() + shift);
  const full = d => `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const today = at(0);
  const tail = /^\d{4}-\d{2}-\d{2}$/.test(String(latest || "")) ? ` This report's data runs to ${Number(latest.slice(8))} ${SHORT_MONTHS[Number(latest.slice(5, 7)) - 1]} ${latest.slice(0, 4)}.` : "";
  // (the report's week rule: weeks start on Monday, week 1 holds 1 January)
  const weekOf = d => { const jan1 = new Date(d.getFullYear(), 0, 1); return Math.floor((Math.round((d - jan1) / 86400000) + (jan1.getDay() + 6) % 7) / 7) + 1; };
  let s;
  if (ask.what === "time") s = `It's ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")} on ${full(today)} (the server's time).`;
  else if (ask.what === "week") { const d = at(ask.day === "tomorrow" ? 1 : ask.day === "yesterday" ? -1 : 0); s = `${cap(ask.day)} ${ask.day === "yesterday" ? "was" : "is"} in week ${weekOf(d)} of ${d.getFullYear()} (weeks start on Monday; week 1 holds 1 January).`; }
  else if (ask.what === "month") s = `It's ${MONTHS[today.getMonth()].replace(/^./, c => c.toUpperCase())} ${today.getFullYear()}.`;
  else if (ask.what === "year") s = `It's ${today.getFullYear()}.`;
  else if (ask.what === "left") {
    const end = ask.unit === "year" ? new Date(today.getFullYear(), 11, 31) : ask.unit === "week" ? at(6 - (today.getDay() + 6) % 7) : new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const n = Math.round((end - today) / 86400000);
    const what = ask.unit === "year" ? String(today.getFullYear()) : ask.unit === "week" ? "this week (to Sunday)" : `${MONTHS[today.getMonth()].replace(/^./, c => c.toUpperCase())} ${today.getFullYear()}`;
    s = `${n} day${n === 1 ? " is" : "s are"} left in ${what} after today (${full(today)}).`;
  } else { const d = at(ask.day === "tomorrow" ? 1 : ask.day === "yesterday" ? -1 : 0); s = `${cap(ask.day)} ${ask.day === "yesterday" ? "was" : "is"} ${full(d)}.`; }
  return `${s}${tail}`;
}

// What the message is, when it isn't a data question: { kind, ... } or null.
//   hasChat: the chat has an earlier answer (a short follow-up like "Riyadh" or "by route" is then left alone)
//   namesFigure: the question names one of the report's figures ("why is there 0 sales this month" is answered
//   with that figure and a note that the reason isn't in the data; only a bare "why?" is handled here)
function readIntake(question, { hasChat = false, namesFigure = false } = {}) {
  const q = String(question || "").trim();
  if (!/[\p{L}]/u.test(q)) return { kind: "nothing" };
  if (/[؀-ۿݐ-ݿ]/.test(q) && !/[a-z]{3,}/i.test(q.replace(/[؀-ۿ]/g, ""))) return { kind: "script" };
  if (CODE.test(q)) return { kind: "code" };
  const cal = namesFigure ? null : readCalendar(q);
  if (cal) return { kind: "calendar", ask: cal };
  for (const t of OFF_TOPIC) if (t.re.test(q)) return { kind: "offTopic", what: t.what };
  if (PRIVATE.test(q)) return { kind: "private" };
  if (WRITE.test(q) || SET_TO.test(q)) return { kind: "readOnly" };
  const bd = badDate(q);
  if (bd) return { kind: "badDate", ...bd };
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length === 1 && q.length > 30) return { kind: "nothing" };
  if (!hasChat && words.length <= 2 && KEY_MASH.test(q.replace(/[?.!]+$/, ""))) return { kind: "nothing" };
  if (!namesFigure && ABOUT_ME.test(q) && MY_FAULT.test(q) && !/^\s*(?:which|show|list|does|do\s+(?:we|they)|how\s+many)\b|\b(?:routes?|customers?|sales\s?m[ae]n|invoices?|shops?|outlets?|items?|products?|visits?)\b/i.test(q)) return { kind: "aboutMe" };
  if (WHY.test(q) && !namesFigure && q.toLowerCase().split(/[^a-z0-9]+/).every(w => !w || WHY_ONLY.has(w))) return { kind: "why", hasChat };
  if (!hasChat && VAGUE.test(q)) return { kind: "vague" };
  const o = q.match(OVERALL) || q.replace(AUDIENCE, " ").replace(/\s+/g, " ").trim().match(OVERALL);
  if (o && PERIOD_ONLY.test(String(o.groups?.rest || "").replace(AUDIENCE, " "))) return { kind: "overall", periodText: String(o.groups?.rest || "").replace(AUDIENCE, " ").replace(/\s+/g, " ").trim() };
  return null;
}

// (3 Dec 2026, security review) The question as every later step reads it (rules, periods, the AI, the checks), made once
// where it comes in (server.js handleQuery): compatibility forms to plain ones (NFKC: full-width "２０" -> "20"),
// Arabic-Indic and Extended Arabic-Indic digits to 0-9 ("٢٠", "۲۰" -> "20"), and invisible format characters (Unicode
// Cf: right-to-left overrides, zero-width spaces and joiners, soft hyphens) taken out. "week ２０ 2024" was answered as
// all of 2024: the period reader and the leftover-number checks saw no digits in it.
function normalizeQuestion(text) {
  // (the Unicode minus sign: NFKC keeps it, so "week −1" was read as week 1)
  return String(text ?? "").normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/−/g, "-")
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    // (2.2.59, full review 24 Dec 2026: 970 spaces in a row held the server for a second) one space, one line break
    .replace(/[^\S\n]+/g, " ").replace(/ ?\n[ \n]*/g, "\n");
}

module.exports = { readIntake, readHinglish, badDate, normalizeQuestion, readCalendar, calendarAnswer };
