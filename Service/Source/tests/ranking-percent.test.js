"use strict";
// Run: node ranking-percent.test.js
// Grouped rankings (top / bottom N within each group, with figures shown alongside) and percentage questions,
// on three synthetic models with their own schemas (none of them the report or the second report report): every case checks
// the FINAL validated plan the bridge would run, whether a query actually ran, and whether the AI was asked.
// Offline only: a fake Power BI (no real model data) and a fake AI that returns each case's plan.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { PassThrough } = require("node:stream");
const { EventEmitter } = require("node:events");
const cp = require("node:child_process");
process.env.ASKMYMODEL_AUTO_MODEL = "off";
process.env.ASKMYMODEL_MODE = "desktop";

const T = (name, hidden = false) => ({ "[Name]": name, "[IsHidden]": hidden });
const C = (table, name, type, hidden = false) => ({ "[Table]": table, "[Name]": name, "[DataType]": type, "[IsHidden]": hidden, "[Type]": "Data" });
const M = (name, expr, extra = {}) => ({ "[Table]": "_Measures", "[Name]": name, "[Expression]": expr, "[IsHidden]": false, "[FormatString]": "#,0", ...extra });
const R = (ft, fc, tt, tc) => ({ "[FromTable]": ft, "[FromColumn]": fc, "[ToTable]": tt, "[ToColumn]": tc, "[ToCardinality]": "One", "[IsActive]": true });
const PCT = { "[FormatString]": "0.0%" };

// A. field service: technicians in teams, sites in zones; percentages named in several ways
const FIELD = {
  Tables: [T("Jobs"), T("Technician"), T("Site"), T("Cal"), T("_Measures")],
  Columns: [C("Jobs", "JobDate", "DateTime", true), C("Jobs", "TechKey", "Int64", true), C("Jobs", "SiteKey", "Int64", true), C("Jobs", "Minutes", "Decimal", true),
    C("Technician", "TechKey", "Int64", true), C("Technician", "Technician Name", "String"), C("Technician", "Team", "String"),
    C("Site", "SiteKey", "Int64", true), C("Site", "Site Name", "String"), C("Site", "Zone", "String"),
    C("Cal", "Date", "DateTime"), C("Cal", "Month Label", "String"), C("Cal", "Year", "String")],
  Measures: [M("Jobs Done", "COUNTROWS(Jobs)"), M("Parts Cost", "SUM(Jobs[Minutes])"), M("Travel Cost", "SUM(Jobs[Minutes])"),
    M("Total Serviced %", "DIVIDE(1,2)", PCT), M("Unplanned Serviced %", "DIVIDE(1,2)", PCT), M("Planned Service %", "DIVIDE(1,2)", PCT),
    M("Repeat Visit Rate", "DIVIDE(1,2)", PCT), M("Repeat Visit %", "DIVIDE(1,2)", PCT),
    // a percentage whose name doesn't share the question's words: found by its description, or by an approved alias
    M("OTD", "DIVIDE(1,2)", { ...PCT, "[Description]": "Jobs finished on time as a percentage of all jobs." }),
    M("FTF Ratio", "DIVIDE(1,2)", PCT),
    M("Callback %", "DIVIDE(1,2)", { ...PCT, "[IsHidden]": true }), M("Callback % Font Color", "\"#f00\"", { "[IsHidden]": true })],
  Relationships: [R("Jobs", "TechKey", "Technician", "TechKey"), R("Jobs", "SiteKey", "Site", "SiteKey"), R("Jobs", "JobDate", "Cal", "Date")]
};
const FIELD_GLOSSARY = { terms: [{ term: "first time fix rate / fix rate", means: "the measure FTF Ratio" }], nouns: { technician: "Technician[Technician Name]", tech: "Technician[Technician Name]", site: "Site[Site Name]", team: "Technician[Team]", zone: "Site[Zone]" } };

// B. retail: stores in regions, products in categories; one hidden rate; two margin figures
const RETAIL = {
  Tables: [T("Sales"), T("Store"), T("Product"), T("DimDate"), T("_Measures")],
  Columns: [C("Sales", "Amount", "Decimal", true), C("Sales", "OrderDate", "DateTime", true), C("Sales", "StoreKey", "Int64", true), C("Sales", "ProductKey", "Int64", true),
    C("Store", "StoreKey", "Int64", true), C("Store", "Store Name", "String"), C("Store", "Region", "String"),
    C("Product", "ProductKey", "Int64", true), C("Product", "Product Name", "String"), C("Product", "Category", "String"),
    C("DimDate", "Date", "DateTime"), C("DimDate", "Month Year", "String"), C("DimDate", "Year", "String")],
  Measures: [M("Revenue", "SUM(Sales[Amount])"), M("Units", "COUNTROWS(Sales)"), M("Discount", "SUM(Sales[Amount])"),
    M("Margin %", "DIVIDE(1,2)", PCT), M("Gross Margin %", "DIVIDE(1,2)", PCT), M("Return Rate", "DIVIDE(1,2)", { ...PCT, "[IsHidden]": true })],
  Relationships: [R("Sales", "StoreKey", "Store", "StoreKey"), R("Sales", "ProductKey", "Product", "ProductKey"), R("Sales", "OrderDate", "DimDate", "Date")]
};
// C. amounts only
const AMOUNTS = {
  Tables: [T("Fact"), T("Branch"), T("Days"), T("_Measures")],
  Columns: [C("Fact", "Value", "Decimal", true), C("Fact", "Day", "DateTime", true), C("Fact", "BranchKey", "Int64", true),
    C("Branch", "BranchKey", "Int64", true), C("Branch", "Branch Name", "String"), C("Branch", "Province", "String"),
    C("Days", "Date", "DateTime"), C("Days", "Month Year", "String")],
  Measures: [M("Turnover", "SUM(Fact[Value])"), M("Cost", "SUM(Fact[Value])")],
  Relationships: [R("Fact", "BranchKey", "Branch", "BranchKey"), R("Fact", "Day", "Days", "Date")]
};

// D. distribution (Task 1, 28 Oct 2026): regions > sub areas > routes, items, customers, months; two field words
// one misspelling apart from the same typo ("stalus": Stales Qty or Order Status?)
const DIST = {
  Tables: [T("Sales"), T("Geo"), T("Item"), T("Customer"), T("Cal"), T("_Measures")],
  Columns: [C("Sales", "Amount", "Decimal", true), C("Sales", "Day", "DateTime", true), C("Sales", "RouteKey", "Int64", true), C("Sales", "ItemKey", "Int64", true), C("Sales", "CustKey", "Int64", true),
    C("Geo", "RouteKey", "Int64", true), C("Geo", "Region", "String"), C("Geo", "Sub Area", "String"), C("Geo", "Route", "String"),
    C("Item", "ItemKey", "Int64", true), C("Item", "Item Description", "String"),
    C("Customer", "CustKey", "Int64", true), C("Customer", "Customer Name", "String"), C("Customer", "Order Status", "String"),
    C("Cal", "Date", "DateTime"), C("Cal", "Month Year", "String"), C("Cal", "Year", "String")],
  Measures: [M("Sales Value", "SUM(Sales[Amount])"), M("Quantity", "COUNTROWS(Sales)"), M("Stales Qty", "SUM(Sales[Amount])")],
  Relationships: [R("Sales", "RouteKey", "Geo", "RouteKey"), R("Sales", "ItemKey", "Item", "ItemKey"), R("Sales", "CustKey", "Customer", "CustKey"), R("Sales", "Day", "Cal", "Date")]
};
const DIST_GLOSSARY = { terms: [], nouns: { item: "Item[Item Description]", customer: "Customer[Customer Name]", "sub area": "Geo[Sub Area]", region: "Geo[Region]", route: "Geo[Route]" } };
const RMI = { measures: ["Sales Value"], groupBy: ["Geo[Region]", "Cal[Month Year]", "Item[Item Description]"], calc: { type: "rank", direction: "DESC", top: 3 } };
// the query ranks inside each region AND month: both are partitions, the item is what is ranked
const RMI_DAX = /RANKX\(FILTER\(__b, TRUE\(\) && 'Geo'\[Region\] = __g0 && 'Cal'\[Month Year\] = __g1\), \[__m1\]/;

// ---- fake Power BI and fake AI
let current = null, mainQueries = [], aiCalls = 0;
const ok = rows => ({ code: 0, out: { ok: true, port: 1, adomd: "x", columns: Object.keys(rows[0] || {}), rows, truncated: false } });
const RANGE = { from: "2024-01-01", to: "2024-06-20" };
cp.spawn = () => {
  const c = new EventEmitter(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.stdin = new PassThrough(); c.kill = () => {};
  let input = ""; c.stdin.on("data", d => input += d);
  c.stdin.on("finish", () => {
    const req = JSON.parse(input);
    let b;
    if (/"__covfrom"/.test(req.dax)) b = ok([{ "[__covfrom]": RANGE.from, "[__covto]": RANGE.to, "[__calfrom]": "2000-01-01", "[__calto]": "2099-12-31" }]);
    else if (/"__flagcol"/.test(req.dax)) b = ok([]);
    else if (/FIRSTNONBLANK/.test(req.dax)) b = ok((current?.members || []).map(([col, v]) => ({ "[c]": col, "[v]": v })));
    else if (/^EVALUATE ROW\("__(n|daysp)"|RETURN ROW\("__n"/.test(req.dax)) b = ok([{ "[__n]": 1 }]);
    else { mainQueries.push(req.dax); b = ok([{ "[__m1]": 1, "[__c1]": 1 }]); }
    setTimeout(() => { c.stdout.end(JSON.stringify(b.out)); c.stderr.end(); c.emit("close", b.code); }, 1);
  });
  return c;
};
const ollama = http.createServer((q, r) => { let body = ""; q.on("data", d => body += d); q.on("end", () => {
  if (q.url === "/api/tags") return r.end("{\"models\":[]}");
  aiCalls++;
  r.end(JSON.stringify({ message: { content: JSON.stringify(current?.ai || {}) }, prompt_eval_count: 10, eval_count: 2 }));
}); });

// expect: { mode, by: "code"|"ai", plan: {measures, groupBy, calc, filters?}, runs: true|false, answer: RegExp, options: n }
const CASES = {
  field: [
    // grouped ranking with figures alongside, any word order
    { q: "Show the top 3 technicians for each team along with their jobs done", by: "code", runs: true, plan: { measures: ["Jobs Done"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 3 } } },
    { q: "For every zone, list the bottom 2 sites by jobs done and show their parts cost", by: "code", runs: true, plan: { measures: ["Jobs Done", "Parts Cost"], groupBy: ["Site[Zone]", "Site[Site Name]"], calc: { type: "rank", direction: "ASC", top: 2 } }, dax: /NOT ISBLANK\(\[__m1\]\)/ },
    { q: "Rank the top 5 sites per zone by jobs done for last month", by: "code", runs: true, plan: { measures: ["Jobs Done"], groupBy: ["Site[Zone]", "Site[Site Name]"], calc: { type: "rank", direction: "DESC", top: 5 }, period: ["2024-05-01", "2024-05-31"] } },
    { q: "top 2 technicians per team by unplanned serviced % with their jobs done", by: "code", runs: true, plan: { measures: ["Unplanned Serviced %", "Jobs Done"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 2 } } },
    // two groups at once (Task 1, 28 Oct 2026): ranked within each team AND month, by the main figure (none named)
    { q: "Top 3 technicians in each team per month", by: "code", runs: true, plan: { measures: ["OTD"], groupBy: ["Technician[Team]", "Cal[Month Label]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 3 } } },
    // a member the answer is limited to (looked up in the model)
    { q: "top 3 technicians for each team by jobs done in zone North", by: "code", runs: true, members: [["Site[Zone]", "North"]], plan: { measures: ["Jobs Done"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 3 }, filters: [["Site[Zone]", "=", "North"]] } },
    // unavailable ranking figure / figure alongside / list: said, nothing runs, nothing put in its place
    { q: "top 3 technicians for each team by revenue", mode: "unsupported", by: "code", runs: false, answer: /no "revenue" figure/ },
    { q: "top 3 technicians for each team by jobs done with their overtime", mode: "unsupported", by: "code", runs: false, answer: /no "overtime" figure/s },
    { q: "top 3 technicians for each depot", mode: "clarify", by: "code", runs: false, answer: /"depot"/ },
    // (24 Nov 2026: a hidden figure is answered; the old refusal is kept for ASKMYMODEL_HIDDEN_FIELDS=hide)
    { q: "top 3 technicians for each team with their callback %", by: "code", runs: true },
    // AI plans that drop or change a constraint: repaired from the question's words, or refused before running
    { q: "Quickly give the top 3 technicians per team by jobs done", by: "ai", ai: { intent: "data", measures: ["Jobs Done"], groupBy: ["Technician[Technician Name]"], top: 3, sort: { by: "Jobs Done", direction: "DESC" } }, runs: true,
      plan: { measures: ["Jobs Done"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 3 } } },
    { q: "Quickly give the bottom 2 technicians per team by jobs done", by: "ai", ai: { intent: "data", measures: ["Jobs Done"], groupBy: ["Site[Zone]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 9 } }, runs: true,
      plan: { measures: ["Jobs Done"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "ASC", top: 2 } } },
    // the AI ranks by another figure than the one the question names: the question's figure ranks
    { q: "Quickly show the top 3 technicians per team by jobs done", by: "ai", ai: { intent: "data", measures: ["Parts Cost"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 3 } }, runs: true,
      plan: { measures: ["Jobs Done"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 3 } } },
    { q: "Quickly give the top 3 technicians per team with their jobs done and parts cost", by: "ai", ai: { intent: "data", measures: ["Jobs Done"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 3 } }, mode: "unsupported", runs: false, answer: /"parts cost"/ },
    // the AI drops what is ranked; the question names it clearly, so it is put back from the question's words
    { q: "Quickly list the top 3 technicians per team by jobs done", by: "ai", ai: { intent: "data", measures: ["Jobs Done"], groupBy: ["Technician[Team]"] }, runs: true,
      plan: { measures: ["Jobs Done"], groupBy: ["Technician[Team]", "Technician[Technician Name]"], calc: { type: "rank", direction: "DESC", top: 3 } } },
    // percentages: exact name, approved alias, a name that doesn't share the question's words, competing figures,
    // total vs unplanned, hidden, a formatting helper, amounts
    { q: "monthly trend of total serviced %", by: "code", runs: true, plan: { measures: ["Total Serviced %"], groupBy: ["Cal[Month Label]"] } },
    { q: "monthly trend of serviced %", mode: "clarify", by: "code", runs: false, options: 2, answer: /"serviced %" could be 2 figures/ },
    { q: "monthly first time fix rate", by: "code", runs: true, plan: { measures: ["FTF Ratio"], groupBy: ["Cal[Month Label]"] } },
    { q: "monthly trend of on time %", by: "code", runs: true, plan: { measures: ["OTD"], groupBy: ["Cal[Month Label]"] } },
    { q: "repeat visit % by month", by: "code", runs: true, plan: { measures: ["Repeat Visit %"], groupBy: ["Cal[Month Label]"] } },
    { q: "repeat visit ratio by month", mode: "clarify", by: "code", runs: false, options: 2 },
    { q: "planned service % by team", by: "code", runs: true, plan: { measures: ["Planned Service %"], groupBy: ["Technician[Team]"] } },
    { q: "monthly trend of callback %", by: "code", runs: true },
    { q: "monthly trend of travel cost %", mode: "unsupported", by: "code", runs: false, answer: /no travel cost percentage figure, only travel cost as an amount/ },
    // an AI plan answering a percentage with an amount, or with another percentage: refused
    { q: "how did the fix rate move lately for the teams", by: "ai", ai: { intent: "data", measures: ["Jobs Done"], groupBy: ["Technician[Team]"] }, mode: "unsupported", runs: false },
    { q: "how has the fix rate moved lately across teams", by: "ai", ai: { intent: "data", measures: ["Planned Service %"], groupBy: ["Technician[Team]"] }, mode: "unsupported", runs: false },
    { q: "how did serviced % move lately for the teams", mode: "clarify", by: "code", runs: false }
  ],
  retail: [
    { q: "Show the bottom 5 stores in each region with their margin %", by: "code", runs: true, plan: { measures: ["Margin %"], groupBy: ["Store[Region]", "Store[Store Name]"], calc: { type: "rank", direction: "ASC", top: 5 } } },
    { q: "Rank the top 10 products per category by revenue for last month", by: "code", runs: true, plan: { measures: ["Revenue"], groupBy: ["Product[Category]", "Product[Product Name]"], calc: { type: "rank", direction: "DESC", top: 10 }, period: ["2024-05-01", "2024-05-31"] } },
    { q: "top 5 stores for each region by revenue and show their units and discount", by: "code", runs: true, plan: { measures: ["Revenue", "Units", "Discount"], groupBy: ["Store[Region]", "Store[Store Name]"], calc: { type: "rank", direction: "DESC", top: 5 } } },
    { q: "Show the bottom 5 customers in each region with their outstanding balance", mode: "clarify", by: "code", runs: false, answer: /no "customers" list/ },
    { q: "top 5 stores for each region with their return rate", by: "code", runs: true },
    { q: "top 3 products per category this year vs same period last year", mode: "dynamic-dax", by: "code", runs: true, dax: /"__m2", CALCULATE\(\[Revenue\], REMOVEFILTERS\('DimDate'\), DATEADD\('DimDate'\[Date\], -1, YEAR\)\).*RANKX\(FILTER\(__b, TRUE\(\) && 'Product'\[Category\] = __g0\), \[__m1\]/ },
    { q: "top 5 stores across all regions by revenue", by: "code", runs: true, plan: { measures: ["Revenue"], groupBy: ["Store[Store Name]"], top: 5 } },
    { q: "monthly trend of margin %", by: "code", runs: true, plan: { measures: ["Margin %"], groupBy: ["DimDate[Month Year]"] } },
    { q: "monthly trend of gross margin %", by: "code", runs: true, plan: { measures: ["Gross Margin %"], groupBy: ["DimDate[Month Year]"] } },
    { q: "monthly trend of return rate", by: "code", runs: true },
    { q: "monthly trend of discount %", mode: "unsupported", by: "code", runs: false, answer: /only discount as an amount/ },
    { q: "revenue % by region", by: "code", runs: true, plan: { measures: ["Revenue"], groupBy: ["Store[Region]"], calc: { type: "share" } } }
  ],
  dist: [
    // 1. the brief's own question: three groups kept, the item ranked inside each region and month
    { q: "For each region and month, show the top 3 items ranked by sales value.", by: "code", runs: true, plan: RMI, dax: RMI_DAX },
    // 2. misspelt: the same plan, and the answer says what was read differently
    { q: "For each regoin and montly, show the top 3 itmes ranked by slaes valeu.", by: "code", runs: true, plan: RMI, dax: RMI_DAX, answer: /Read “regoin” as “region”.*“slaes” as “sales”/s },
    { q: "For eahc region and month show top 3 items rankd by sales value", by: "code", runs: true, plan: RMI, answer: /“eahc” as “each”/ },
    // 3. other wordings of the same ask
    { q: "For every region and month, show the three items with the highest total sales value", by: "code", runs: true, plan: RMI },
    { q: "For each combination of region and month, show the top 3 items by sales value (highest first)", by: "code", runs: true, plan: RMI },
    { q: "Top 3 items per region per month by sales value", by: "code", runs: true, plan: RMI },
    { q: "  for each   region and month show top 3 items ranked by sales value highest first ", by: "code", runs: true, plan: RMI },
    // three groups at once: every one kept, the last list ranked
    { q: "top 2 items for each region, sub area and month by sales value", by: "code", runs: true, plan: { measures: ["Sales Value"], groupBy: ["Geo[Region]", "Geo[Sub Area]", "Cal[Month Year]", "Item[Item Description]"], calc: { type: "rank", direction: "DESC", top: 2 } } },
    // 4. other lists ranked, one group
    { q: "top 5 items per region by sales value", by: "code", runs: true, plan: { measures: ["Sales Value"], groupBy: ["Geo[Region]", "Item[Item Description]"], calc: { type: "rank", direction: "DESC", top: 5 } } },
    { q: "top 3 sub areas in each region by sales value", by: "code", runs: true, plan: { measures: ["Sales Value"], groupBy: ["Geo[Region]", "Geo[Sub Area]"], calc: { type: "rank", direction: "DESC", top: 3 } } },
    { q: "top 3 customers for each route by sales value", by: "code", runs: true, plan: { measures: ["Sales Value"], groupBy: ["Geo[Route]", "Customer[Customer Name]"], calc: { type: "rank", direction: "DESC", top: 3 } } },
    // 5. overall vs per group: one top N over everything, no partition
    { q: "top 3 items by sales value", by: "code", runs: true, plan: { measures: ["Sales Value"], groupBy: ["Item[Item Description]"], top: 3 } },
    { q: "top 3 items across all regions by sales value", by: "code", runs: true, plan: { measures: ["Sales Value"], groupBy: ["Item[Item Description]"], top: 3 } },
    // 6. bottom N inside two groups
    { q: "bottom 2 routes for each region and month by sales value", by: "code", runs: true, plan: { measures: ["Sales Value"], groupBy: ["Geo[Region]", "Cal[Month Year]", "Geo[Route]"], calc: { type: "rank", direction: "ASC", top: 2 } } },
    // 7. a misspelling as close to two field words: asked, never guessed, nothing runs
    { q: "top 3 items for each region by stalus", mode: "clarify", by: "code", runs: false, options: 2, answer: /"stalus"/ },
    // 8. a list or figure the report doesn't have: said, nothing easier run in its place
    { q: "top 3 items for each warehouse by sales value", mode: "clarify", by: "code", runs: false, answer: /"warehouse"/ },
    { q: "top 3 items for each region by profit", mode: "unsupported", by: "code", runs: false, answer: /profit/ },
    // 9. period, member, direction and a misspelling together: all kept
    { q: "bottom 3 itmes for each region by sales value last month", by: "code", runs: true, plan: { measures: ["Sales Value"], groupBy: ["Geo[Region]", "Item[Item Description]"], calc: { type: "rank", direction: "ASC", top: 3 }, period: ["2024-05-01", "2024-05-31"] } },
    { q: "top 3 items for each month by sales value in region North", by: "code", runs: true, members: [["Geo[Region]", "North"]], plan: { measures: ["Sales Value"], groupBy: ["Cal[Month Year]", "Item[Item Description]"], calc: { type: "rank", direction: "DESC", top: 3 }, filters: [["Geo[Region]", "=", "North"]] } },
    { q: "top 3 itmes for each region by sales value excluding route Alpha", by: "code", runs: true, members: [["Geo[Route]", "Alpha"]], plan: { measures: ["Sales Value"], groupBy: ["Geo[Region]", "Item[Item Description]"], calc: { type: "rank", direction: "DESC", top: 3 }, filters: [["Geo[Route]", "<>", "Alpha"]] }, answer: /“itmes” as “items”/ },
    // 10. AI plans that drop a group, use one global top N, or rank by another figure: repaired before running
    { q: "Quickly list the top 3 items per region and month by sales value", by: "ai", ai: { intent: "data", measures: ["Sales Value"], groupBy: ["Geo[Region]", "Item[Item Description]"], calc: { type: "rank", direction: "DESC", top: 3 } }, runs: true, plan: RMI, dax: RMI_DAX },
    { q: "Quickly give the top 3 items per region and month by sales value", by: "ai", ai: { intent: "data", measures: ["Sales Value"], groupBy: ["Item[Item Description]"], top: 3, sort: { by: "Sales Value", direction: "DESC" } }, runs: true, plan: RMI, dax: RMI_DAX },
    { q: "Quickly show the top 3 items per region and month by sales value", by: "ai", ai: { intent: "data", measures: ["Quantity"], groupBy: ["Geo[Region]", "Cal[Month Year]", "Item[Item Description]"], calc: { type: "rank", direction: "DESC", top: 3 } }, runs: true, plan: RMI },
    { q: "Quickly show the bottom 3 items per region and month by sales value", by: "ai", ai: { intent: "data", measures: ["Sales Value"], groupBy: ["Geo[Region]", "Cal[Month Year]", "Item[Item Description]"], calc: { type: "rank", direction: "DESC", top: 3 } }, runs: true, plan: { ...RMI, calc: { type: "rank", direction: "ASC", top: 3 } } }
  ],
  amounts: [
    { q: "monthly trend of cost %", mode: "unsupported", by: "code", runs: false, answer: /no cost percentage figure/ },
    { q: "what is the turnover rate this month", mode: "unsupported", by: "code", runs: false },
    { q: "top 2 branches per province by turnover with their cost", by: "code", runs: true, plan: { measures: ["Turnover", "Cost"], groupBy: ["Branch[Province]", "Branch[Branch Name]"], calc: { type: "rank", direction: "DESC", top: 2 } } },
    { q: "top 2 branches per province by margin %", mode: "unsupported", by: "code", runs: false, answer: /no real margin|no "margin %" figure/ }
  ]
};

(async () => {
  await new Promise(r => ollama.listen(0, "127.0.0.1", r));
  process.env.ASKMYMODEL_OLLAMA_URL = `http://127.0.0.1:${ollama.address().port}`;
  const warn = console.warn, log = console.log; console.warn = () => {}; console.log = () => {};
  const server = require("../server");
  const { catalogFromInfo } = require("../src/powerbi/model-catalog");
  const srv = server.app.listen(0, "127.0.0.1");
  await new Promise(r => srv.once("listening", r));
  console.warn = warn; console.log = log;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "askmymodel-rp-"));
  const glossaryFile = path.join(dir, "glossary.json");
  fs.writeFileSync(glossaryFile, JSON.stringify(FIELD_GLOSSARY));
  const distGlossary = path.join(dir, "dist-glossary.json");
  fs.writeFileSync(distGlossary, JSON.stringify(DIST_GLOSSARY));
  const MODELS = { dist: [DIST, "Distribution Test", distGlossary], field: [FIELD, "Field Service Test", glossaryFile], retail: [RETAIL, "Retail Test", null], amounts: [AMOUNTS, "Amounts Test", null] };
  let passed = 0, failed = 0;
  try {
    for (const [key, cases] of Object.entries(CASES)) {
      const [info, title, gloss] = MODELS[key];
      const st = await server._test.useCatalog(catalogFromInfo(info, `live model "${title}"`), title);
      st.glossaryFile = gloss;
      server._test.setDataRange(RANGE);
      for (const c of cases) {
        current = c;
        const a0 = aiCalls, q0 = mainQueries.length;
        const conv = `rp-${Math.random().toString(36).slice(2, 10)}-0000000${c.fresh ? Date.now() : ""}`;
        const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/query`, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: c.fresh ? `${c.q} ` : c.q, conversation: conv, chartTypes: ["kpi", "bar", "line", "column"] }) });
        const body = await res.json();
        const ai = aiCalls - a0, ran = mainQueries.length - q0, p = body.plan || {};
        const problems = [];
        const mode = c.mode || (c.plan ? "dynamic-dax" : null);
        if (mode && body.mode !== mode) problems.push(`mode ${body.mode}: ${String(body.answer || body.error || "").slice(0, 120)}`);
        if (c.by === "code" && ai) problems.push(`asked the AI (${ai})`);
        if (c.by === "ai" && !ai) problems.push("the AI was not asked");
        if (c.runs === true && !ran) problems.push("no query ran");
        if (c.runs === false && ran) problems.push(`a query ran: ${mainQueries[mainQueries.length - 1].slice(0, 120)}`);
        if (c.plan) {
          const e = c.plan, same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
          if (!same(p.measures, e.measures)) problems.push(`measures ${JSON.stringify(p.measures)}`);
          if (!same(p.groupBy, e.groupBy)) problems.push(`groupBy ${JSON.stringify(p.groupBy)}`);
          if (!same(p.calc, e.calc)) problems.push(`calc ${JSON.stringify(p.calc)}`);
          if ((p.top ?? null) !== (e.top ?? null)) problems.push(`top ${p.top}`);
          const periodF = (p.filters || []).filter(f => f.period || f.relative);
          if (e.period && JSON.stringify(periodF[0]?.value) !== JSON.stringify(e.period)) problems.push(`period ${JSON.stringify(periodF[0]?.value)}`);
          if (!e.period && periodF.length) problems.push(`a period not asked for ${JSON.stringify(periodF)}`);
          const others = (p.filters || []).filter(f => !(f.period || f.relative)).map(f => [f.column, f.op, f.value]);
          if (!same(others.length ? others : null, e.filters || null)) problems.push(`filters ${JSON.stringify(others)}`);
          // the plan that ran is the one checked: the DAX ranks inside each group when the plan says so
          if (e.calc?.top && ran && !/RANKX\(FILTER\(__b, TRUE\(\) && /.test(mainQueries[mainQueries.length - 1])) problems.push("the query does not rank inside each group");
          if (e.calc?.top && ran && /TOPN\(/.test(mainQueries[mainQueries.length - 1])) problems.push("the query uses one global top N");
        }
        if (c.dax && !(ran && c.dax.test(mainQueries[mainQueries.length - 1]))) problems.push(`dax: ${String(mainQueries[mainQueries.length - 1] || "").slice(0, 200)}`);
        if (c.answer && !c.answer.test(String(body.answer || ""))) problems.push(`answer: ${String(body.answer || body.error || "").slice(0, 160)}`);
        if (c.options && (body.suggestions || []).length < c.options) problems.push(`${(body.suggestions || []).length} choices`);
        if (c.by === "none" && body.mode === "dynamic-dax") problems.push(`answered: ${JSON.stringify(p)}`);
        if (problems.length) failed++; else passed++;
        console.log(`${problems.length ? "FAIL" : "ok  "} - [${key}] ${c.q}${problems.length ? ` :: ${problems.join("; ")}` : ""}`);
      }
    }
  } finally {
    await server._test.restore();
    fs.rmSync(dir, { recursive: true, force: true });
    srv.close(); ollama.close();
  }
  assert.equal(failed, 0, `${failed} case(s) not handled as expected`);
  console.log(`ranking-percent tests: ${passed} passed`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
