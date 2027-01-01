"use strict";
// (2.2.65, owner 29 Dec 2026: "sales that grows by value but drop by volume" was asked back as a list called "value but drop") Two figures
// that move, each its own way: "items where sales value grew but volume fell", "customers whose sales went up while collection went down",
// "routes where both sales and collection dropped", "sales up by value but not by volume". Read by code when both figures are clear:
//   - the question goes on as the plain "<first figure> by <list>" with every word that was not read (a name, a period), so names, periods
//     and rights are handled by the code that handles them for every other question;
//   - the second figure and the two directions are put on the comparison of the two periods (server.js, generic-query-planner.js).
// Nothing here names a report's fields.
const UP = new Set("grow grows grew grown growing growth increase increases increased increasing rise rises rose risen rising up gain gains gained gaining increasingly improve improves improved improving improvement higher climb climbs climbed climbing".split(" "));
// (as people type it: "incresed", "decresed", "droped")
const UP_TYPED = /^(?:incr[aeiou]*s\w*|grow\w*|grw?e?w|improv\w*)$/, DOWN_TYPED = /^(?:de[ck]?r[aeiou]*s\w*|drop+\w*|declin\w*|fal+(?:s|en|ing|ed)?|lost|loses?|losing)$/;
const DOWN = new Set("drop drops dropped dropping decline declines declined declining fall falls fell fallen falling decrease decreases decreased decreasing down reduce reduces reduced reducing shrink shrinks shrank shrunk shrinking lower dip dips dipped dipping".split(" "));
const JOIN = new Set("but and while yet whereas though although however even".split(" "));
const NOT = new Set("not didnt doesnt dont didn doesn never without no isnt arent isn aren".split(" "));
const MONEY = new Set("value values amount amounts amt revenue money".split(" "));
const UNITS = new Set("volume volumes quantity quantities qty units unit litres litre liters liter ltr ltrs pieces pcs cases cartons kg kgs tons tonnes".split(" "));
// words that ask, point or join and name nothing
const FILLER = new Set(("which who whose what where when that the a an is are was were has have had did does do show me list give tell find get name names of in on by per for with my our your their its it they them " +
  "went go goes going gone been being be also too still please kindly can you could see there these those some any all only both most more much t s how many having whole each every split wise sold sell sells selling").split(" "));
const PREPOSITION = new Set("in of for from at on to by with within during since until till between and".split(" "));
const goesUp = x => UP.has(x) || UP_TYPED.test(x), goesDown = x => DOWN.has(x) || DOWN_TYPED.test(x);
// words of a period, never of a figure ("this month vs same month last year", "sep 2026")
const DATED = /^(?:this|last|previous|prior|current|same|past|next|vs|versus|against|compared|than|ytd|mtd|qtd|q[1-4]|\d+(?:st|nd|rd|th)?|jan\w*|feb\w*|mar(?:ch)?|apr\w*|may|june?|july?|aug\w*|sept?\w*|oct\w*|nov\w*|dec(?:ember)?)$/;
const TIME = /^(?:day|days|daily|date|dates|week|weeks|weekly|month|months|monthly|quarter|quarters|quarterly|year|years|yearly)$/;

// -> null, or { asks: [{ measure, op, words }], list: { ref, noun, given }, top, question } (op: ">", "<", or for "not" "<=", ">=")
function readTwoChanges(question, deps = {}) {
  try { return read(question, deps); } catch { return null; }
}
function read(question, deps) {
  const shapes = deps.shapes || require("./shapes"), state = deps.state || require("../powerbi/state"), language = deps.language || state.language;
  if (/%|\bpercent|\brate\b|\?.*\?/i.test(String(question))) return null;   // (a rate, or two questions)
  const q = shapes.norm(String(question || "")).replace(/\b(did|does|do|is|are|was|were)n t\b/g, "$1 not").replace(/\bside by side\b|\bat the same time\b/g, " ").replace(/\s+/g, " ").trim();
  const w = q.split(" ");
  if (w.length < 4 || w.length > 40) return null;
  // ("compare sales growth and wastage growth by area": two figures side by side, no member is to be picked)
  if (/^(?:please )?compar/.test(q) || w.filter(x => x === "growth").length > 1) return null;
  // ("sold more by value but less by volume": a change only when value and volume are set against each other; "more sales but less wastage"
  // is a ranking, two-rankings.js)
  const amounts = w.some(x => MONEY.has(x)) && w.some(x => UNITS.has(x));
  const dirAt = i => (goesUp(w[i]) || (amounts && w[i] === "more") ? "up" : goesDown(w[i]) || (amounts && /^(?:less|fewer)$/.test(w[i])) ? "down" : null);
  const used = new Set();
  // "higher ... than last month": the comparison said, never a condition on a number ("more than 5")
  let pos = w.map((x, i) => (dirAt(i) ? i : -1)).filter(i => i >= 0);
  // ("by more than 5%", "over 1000": limits are read elsewhere)
  if (/\b(?:than|over|above|below|under|least|exactly)\s+\d/.test(q)) return null;
  let parts = null;   // [{ from, to, dir }]: each part's words and direction
  if (pos.length === 2) {
    let join = -1;
    for (let i = pos[1] - 1; i > pos[0]; i--) if (JOIN.has(w[i])) { join = i; break; }
    // ("value up volume down": no joining word, the second figure stands between)
    if (join < 0 && pos[1] === pos[0] + 1) return null;
    const cut = join >= 0 ? join : pos[0];
    parts = [{ from: 0, to: cut, at: pos[0] }, { from: cut + 1, to: w.length, at: pos[1] }];
    if (join >= 0) used.add(join);
  } else if (pos.length === 1) {
    // one direction for two figures ("both sales and collection dropped"), or its opposite ("grew by value but not by volume")
    const at = pos[0], not = w.findIndex((x, i) => i > at && NOT.has(x)), join = not > 0 ? w.slice(0, not).map((x, i) => i).reverse().find(i => i > at && JOIN.has(w[i])) : undefined;
    if (join !== undefined) { parts = [{ from: 0, to: join, at }, { from: join + 1, to: w.length, at, not: true }]; used.add(join); }
    else {
      const both = w.indexOf("both"), and = both >= 0 ? w.indexOf("and", both) : -1;
      if (and < 0) return null;
      used.add(and); used.add(both);
      parts = [{ from: 0, to: and, at }, { from: and + 1, to: w.length, at }];
    }
  } else return null;
  pos.forEach(i => used.add(i));
  // the list: the one noun of the report that is no part of a figure's name
  const lists = [];
  const names = x => !(goesUp(x) || goesDown(x) || JOIN.has(x) || TIME.test(x) || FILLER.has(x) || MONEY.has(x) || UNITS.has(x) || NOT.has(x) || /^\d/.test(x));
  const nouns = new Map();
  const nounAt = i => {
    if (nouns.has(i)) return nouns.get(i);
    let out = null;
    for (const n of [3, 2, 1]) {
      const s = w.slice(i, i + n);
      if (out || s.length < n || !s.every(names)) continue;
      let c = null; try { c = language.nounColumn(s.join(" ")); } catch { c = null; }
      if (c) out = { c, n };
    }
    nouns.set(i, out);
    return out;
  };
  // each part's figure: the words that name one, with "value" / "volume" said beside it or in place of it
  const figure = p => {
    const own = []; for (let i = p.from; i < p.to; i++) if (i !== p.at && !used.has(i) && !TIME.test(w[i]) && !DATED.test(w[i])) own.push(i);
    const unit = own.find(i => UNITS.has(w[i])), money = own.find(i => MONEY.has(w[i]));
    const named = (idx) => { const m = idx.length ? shapes.namedMeasure(idx.map(i => w[i]).join(" ")) : null; return m && m.name && !m.column && m.phrase ? m : null; };
    const bare = own.filter(i => !nounAt(i) && !UNITS.has(w[i]) && !MONEY.has(w[i]));
    let m = named(own.filter(i => !nounAt(i))) || named(own);
    // (a figure whose own words say nothing but "value" or "volume" is no figure named)
    if (m && String(m.phrase).split(" ").every(x => MONEY.has(x) || UNITS.has(x))) m = null;
    const base = named(bare) || (m && !m.phrase.split(" ").some(x => MONEY.has(x) || UNITS.has(x)) ? m : null);
    return { own, unit, money, m, base };
  };
  const f = parts.map(figure);
  const main = (() => { try { return state.primaryMeasureName(); } catch { return null; } })();
  const head = f[0].base || f[1].base || null;
  const unitOf = m => {
    if (!m) return null;
    const alt = language.unitsAlternative(m.name); if (alt) return alt;
    const x = shapes.namedMeasure(`${m.phrase} volume`) || shapes.namedMeasure(`${m.phrase} quantity`);
    return x && x.name && x.name !== m.name && /volume|quantity/.test(x.phrase || "") ? x.name : null;
  };
  const mainFigure = main ? { name: main, phrase: String(language.measureLabel(main)).toLowerCase() } : null;
  const asks = [];
  for (let k = 0; k < 2; k++) {
    const x = f[k], p = parts[k];
    let name = null;
    if (x.unit !== undefined) name = x.m && x.m.phrase.split(" ").some(t => UNITS.has(t)) ? x.m.name : unitOf(x.base || head || mainFigure);
    else if (x.money !== undefined) name = (x.m || x.base || head || mainFigure)?.name || null;
    else {
      name = x.m?.name || null;
      // (one plain word for a figure with a longer name: "price", "footfall")
      if (!name && x.own.length) { const t = x.own.filter(i => !nounAt(i) && !FILLER.has(w[i])).map(i => w[i]).join(" "); try { name = t ? language.detectMeasure(t, { fallback: false }) || null : null; } catch { name = null; } if (name) x.own.filter(i => t.split(" ").includes(w[i])).forEach(i => used.add(i)); }
    }
    if (!name) return null;
    for (const i of x.own) if (UNITS.has(w[i]) || MONEY.has(w[i]) || [x.m, x.base].some(m => m && ` ${m.phrase} `.includes(` ${w[i]} `)) || (x.m && ` ${w.join(" ")} `.includes(` ${x.m.phrase} `) && x.m.phrase.split(" ").includes(w[i]))) used.add(i);
    const no = p.not || (() => { for (let i = p.at - 1; i >= Math.max(p.from, p.at - 3); i--) if (NOT.has(w[i])) { used.add(i); return true; } return false; })();
    const up = dirAt(p.at) === "up";
    asks.push({ measure: name, op: no ? (up ? "<=" : ">=") : up ? ">" : "<" });
  }
  if (parts.some(p => p.not)) w.forEach((x, i) => { if (i > parts[1].from - 1 && NOT.has(x)) used.add(i); });
  if (asks[0].measure === asks[1].measure) return null;
  for (let i = 0; i < w.length; i++) {
    if (used.has(i)) continue;
    const c = nounAt(i);
    if (!c) continue;
    const ref = `${c.c.table}[${c.c.name}]`;
    // ("in area Riyadh", "for customer 12": a name follows, so the word says which list the name is in)
    if (lists.length && lists[0].ref !== ref) return null;
    for (let j = i; j < i + c.n; j++) used.add(j);
    if (!lists.length) lists.push({ ref, noun: w.slice(i, i + c.n).join(" "), given: true });
    i += c.n - 1;
  }
  // periods that move ("months where value grew but volume fell") are another calculation: said by the caller, with what can be shown
  const over = lists.length ? null : w.slice(0, pos[0]).find((x, i) => TIME.test(x) && !/^(?:this|last|previous|current|same|past|next|\d+)$/.test(w[i - 1] || ""));
  if (over) return { asks, over: over.replace(/s$|ly$/, "").replace(/^dai$/, "day") };
  if (w.some((x, i) => !used.has(i) && TIME.test(x) && !/^(?:this|last|previous|current|same|past|next|first|second|third|fourth|\d+)$/.test(w[i - 1] || "") && !/^(?:to|on|over)$/.test(w[i + 1] || ""))) return null;
  // "top 5 items ...": how many
  let top = null;
  const t = w.findIndex((x, i) => /^(?:top|first|biggest)$/.test(x) && /^\d{1,3}$/.test(w[i + 1] || ""));
  if (t >= 0) { top = Number(w[t + 1]); used.add(t); used.add(t + 1); }
  // no list named: what is sold, else the report's smallest list ("sales that grew by value but fell by volume")
  if (!lists.length) {
    for (const n of ["item", "product", "sku", "customer", "route", "area"]) { let c = null; try { c = language.nounColumn(n); } catch { c = null; } if (c && deps.breaksDown && !asks.every(a => deps.breaksDown(a.measure, c))) c = null; if (c) { lists.push({ ref: `${c.table}[${c.name}]`, noun: language.columnNoun(c) || n, given: false }); break; } }
    if (!lists.length) return null;
  }
  // the words not read stay in the question, each with the little word before it ("in riyadh", "from july to august")
  const rest = [];
  for (let i = 0; i < w.length; i++) {
    if (used.has(i) || (FILLER.has(w[i]) && !PREPOSITION.has(w[i])) || JOIN.has(w[i])) continue;
    if (PREPOSITION.has(w[i])) { let j = i + 1; while (j < w.length && PREPOSITION.has(w[j])) j++; if (j >= w.length || used.has(j) || (FILLER.has(w[j])) || JOIN.has(w[j])) continue; }
    // (as typed: a name keeps its capitals in what is said about it)
    const typed = String(question).match(new RegExp(`(?<![A-Za-z0-9])${w[i]}(?![A-Za-z0-9])`, "i"));
    rest.push(typed ? typed[0] : w[i]);
  }
  // ("than last month", "vs last year": the comparison word stays, so the running period is set against the one named. 2.2.68, audit: without it
  // "vs last year" was last year against the year before)
  if (/^(?:than|compared|against)$/.test(rest[0] || "")) { if (rest[0] === "compared" && /^(?:to|with)$/.test(rest[1] || "")) rest.shift(); rest[0] = "vs"; }
  if (rest.length === 1 && /^(?:vs|versus)$/.test(rest[0])) rest.shift();
  const said = String(language.measureLabel(asks[0].measure)).toLowerCase();
  const known = shapes.namedMeasure(said);
  const first = known && known.name === asks[0].measure ? said : asks[0].measure;
  return { asks, list: lists[0], top, question: `${first} by ${lists[0].noun}${rest.length ? ` ${rest.join(" ")}` : ""}` };
}

// The words of the second half of a question with two directions, or null: such a question is never answered by one half alone (server.js)
function secondHalf(question) {
  const w = String(question || "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim().split(" ");
  if (/^(?:please )?compar/.test(w.join(" ")) || w.filter(x => x === "growth").length > 1) return null;
  const pos = w.map((x, i) => (goesUp(x) || goesDown(x) ? i : -1)).filter(i => i >= 0);
  if (pos.length !== 2) return null;
  let j = -1; for (let i = pos[1] - 1; i > pos[0]; i--) if (JOIN.has(w[i])) { j = i; break; }
  if (j < 0) return null;
  const says = list => list.filter(x => !FILLER.has(x) && !JOIN.has(x) && !goesUp(x) && !goesDown(x) && !TIME.test(x) && !DATED.test(x) && !NOT.has(x)).length > 0;
  return says(w.slice(0, j)) && says(w.slice(j + 1)) ? w.slice(j + 1).join(" ") : null;
}

// The two directions put on a plan that compares two periods. Without a comparison nothing is changed (false).
function putChanges(plan, r) {
  if (!plan || !plan.compare || !r) return false;
  plan.measures = r.asks.map(a => a.measure);
  plan.compare.changes = r.asks.map(a => ({ measure: a.measure, op: a.op }));
  plan.sort = { by: r.asks[0].measure, direction: r.asks[0].op.startsWith(">") ? "DESC" : "ASC" };
  delete plan.calc; delete plan.having;
  if (r.top) plan.top = Math.min(r.top, 100); else delete plan.top;
  return true;
}
const SAID = { ">": "grew", "<": "fell", "<=": "didn't grow", ">=": "didn't fall" };
module.exports = { secondHalf, readTwoChanges, putChanges, SAID };
