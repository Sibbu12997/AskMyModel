"use strict";
// Unit tests of reading a chart named in a question (chart-request.js). Run: node chart-request.test.js
const assert = require("node:assert/strict");
const { readChartRequest } = require("../src/answers/chart-request");

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };
const read = q => { const r = readChartRequest(q); return r && { type: r.type, cleaned: r.cleaned, only: r.only, supported: r.supported }; };

t("the chart is read apart from what to analyse, and taken out of the question", () => {
  const cases = [
    ["Show total sales by area as a donut chart", "donut", "Show total sales by area"],
    ["Show sales by area in a ribbon chart", "ribbon", "Show sales by area"],
    ["Show sales by month as an area chart", "area", "Show sales by month"],
    ["Show sales contribution by product as a donut", "donut", "Show sales contribution by product"],
    ["Show monthly sales ranking by area using a ribbon chart", "ribbon", "Show monthly sales ranking by area"],
    ["Show actual sales versus target as a gauge", "gauge", "Show actual sales versus target"],
    ["Show sales changes by region using a waterfall chart", "waterfall", "Show sales changes by region"],
    ["ribon chart month wise area wise sales", "ribbon", "month wise area wise sales"],
    ["sales by area pie chart", "donut", "sales by area"],
    ["bar chart of sales by route", "bar", "sales by route"],
    ["stacked column chart of sales by month and area", "column", "sales by month and area"],
    ["sales by area and route as a decomposition tree", "tree", "sales by area and route"],
    ["top 10 items in a table", "table", "top 10 items"],
    ["sales by month line chart", "line", "sales by month"],
    ["gantt of first and last sale date by area", "gantt", "first and last sale date by area"],
    ["show me sales by area in a pie chart", "donut", "show me sales by area"],
    ["sales by area in a table", "table", "sales by area"],
    ["sales by month in an area chart", "area", "sales by month"],
    ["area chart of sales by month", "area", "sales by month"]
  ];
  for (const [q, type, cleaned] of cases) assert.deepEqual(read(q), { type, cleaned, only: false, supported: true }, q);
});

t("a question that is only a chart redraws the last answer", () => {
  for (const [q, type] of [["Donut", "donut"], ["show it as a table", "table"], ["as a line", "line"], ["waterfall", "waterfall"], ["Ribbon chart please", "ribbon"], ["pie chart", "donut"],
    ["convert to pie chart", "donut"], ["turn this into a bar chart", "bar"], ["what about a ribbon", "ribbon"], ["change it to a donut", "donut"], ["switch to donut", "donut"], ["can you show it as a waterfall chart", "waterfall"]]) {
    assert.deepEqual(read(q), { type, cleaned: "", only: true, supported: true }, q);
  }
});

t("chart words that are data or ordinary words are left alone", () => {
  for (const q of ["Sales by area", "sales by area and route", "donut sales by month", "apple pie sales", "line items by customer", "Area", "Table",
    "show me sales by area", "list of customers", "Sales by area tree", "sales of bar soap by month", "column totals by route", "",
    // (review 2026-10-21: these lost their breakdown)
    "sales by area chart", "monthly sales by area graph", "sales by area view", "sales in area 5 by month", "top selling item in the area",
    "customers with a line of credit", "sales on line"]) assert.equal(readChartRequest(q), null, q);
});

t("a chart I can't draw is still read (so the answer can say so)", () => {
  assert.deepEqual(read("sales by route as scatter plot"), { type: "scatter", cleaned: "sales by route", only: false, supported: false });
  assert.deepEqual(read("sales by area on a map"), { type: "map", cleaned: "sales by area", only: false, supported: false });
});

// live 2026-10-21: the same request with "as", "in" and a typo gives the same chart
for (const q of ["sales by item as pie chart", "sales by item in pie chart", "sales by item in pie chat", "sales by item in a pie chart", "sales by item as a pie chat"]) {
  const r = readChartRequest(q);
  assert.equal(r && r.type, "donut", q); assert.equal(r.cleaned, "sales by item", q); passed++;
}
for (const [q, type] of [["monthly sales in line chart", "line"], ["sales by area in bar chrt", "bar"], ["monthly sales by area in ribbon chat", "ribbon"]]) {
  assert.equal(readChartRequest(q)?.type, type, q); passed++;
}
// still data, not charts
for (const q of ["donut sales by month", "sales in area 5", "top item in the area", "customers with a line of credit", "sales by area"]) {
  assert.equal(readChartRequest(q), null, q); passed++;
}
console.log(`chart-request tests: ${passed} passed`);
