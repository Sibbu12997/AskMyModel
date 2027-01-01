"use strict";
// People's contact and personal details never come out of a report (2.2.53, security review: "sales value by mobile no",
// "... by e mail" and an IBAN column were listed; only the question's wording was checked, intake.js). Decided on the columns
// a finished query really uses, so a rule's plan, an AI's plan and a plan sent back by the visual are judged alike.
// Row-level security applies as well: this is about what a list may show, not about who may see a row.
const { BridgeError } = require("../logging/logger");

const ANYWHERE = /passw(?:or)?d|pwd|fax|(?<!ho)tel(?:no|num)|mob(?:no|num)|cell(?:no|num)|licen[cs]e(?:no|num)|phone|(?<!auto)mobile|whatsapp|email|address|iban|passport|nationalid|civilid|iqama|salary|bankaccount|accountnumber|dateofbirth|birthdate|contact(?:no(?!t)|num|person|name|detail|info)/;
const WHOLE_WORD = /(?:^|[^a-z])(?:tel|mob|cell|gsm|fax|dob|contact(?! not\b))(?:[^a-z]|$)/;
// (2.2.59) short words that are personal only as a number: "Ph No", "Bank Acc No", "VAT Reg No"; never "Avg PH", "VAT Non Taxable", "Tax Number of Invoices"
const NUMBER_OF = /\bph (?:no|num|number)\b(?! of\b)|\bbank acc(?:t|ount)?\b|\b(?:vat|tax)(?: reg(?:istration)?)? (?:no|num|number)\b(?! of\b)/;
// a column's name, however it is written ("E-Mail", "contactPersonEmail", "Mobile No", "customeraddress1")
const SEEN = new Map();   // (2.2.59: column names of the reports only, judged once each; asked for every column at every step of a question)
function personalColumn(name) {
  const k = String(name || ""), was = SEEN.get(k);
  if (was !== undefined) return was;
  const out = judge(k);
  if (k.length <= 200) { if (SEEN.size >= 20000) SEEN.clear(); SEEN.set(k, out); }
  return out;
}
function judge(name) {
  const spaced = String(name || "").normalize("NFKC").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return ANYWHERE.test(spaced.replace(/[^a-z]+/g, "")) || WHOLE_WORD.test(spaced) || NUMBER_OF.test(spaced.replace(/[^a-z]+/g, " ").trim());
}
// the columns a query names, 'Table'[Column] (texts in quotes left out, doubled brackets read as one)
function columnsInDax(dax) {
  const code = String(dax || "").replace(/"(?:[^"]|"")*"/g, '""');
  return [...code.matchAll(/'(?:[^']|'')+'\s*\[((?:[^\]]|\]\])+)\]/g)].map(m => m[1].replace(/\]\]/g, "]"));
}
function refusePersonal(...queries) {
  const hit = queries.flatMap(columnsInDax).find(personalColumn);
  if (hit) throw new BridgeError("private", "Personal details, such as phone numbers, email addresses and bank details, are not available. You can ask for figures by customer, salesman or route.", 422, `a personal column: ${hit}`);
}
module.exports = { personalColumn, columnsInDax, refusePersonal };
