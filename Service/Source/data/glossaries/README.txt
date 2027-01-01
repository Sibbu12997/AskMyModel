Glossaries for other reports
============================
Ask My Model answers better when it knows a report's own words. Without a file here it uses the report's
names, descriptions and page titles.

To teach it a report's own business words, put a JSON file here (any name, e.g. finance-report.json)
in the same format as ..\business-glossary.json:
  "context":      what the business is, e.g. "a retail chain with 40 stores"
  "terms":        [{ "term": "revenue / turnover", "means": "the measure Net Sales" }, ...]
  "displayNames": { "Net Sales": "Revenue", ... }        model measure -> words shown in answers
  "nouns":        { "store": "Store[Store Name]", ... }   words -> the column that lists them
  "companyNames": [ "Your Company" ]   the company's own names: "sales in Your Company" means the whole report.
                 Only in a report that does NOT have the name in its data. Where the data has it (as a
                 brand, for example), it is still looked up as a name.

The bridge picks, for each report, the glossary file whose measure/column names mostly exist in
that report's model, so one report never inherits another report's words. Changes apply on the
next question.

The report's own pages (optional, recommended): "dashboard": "../dashboards/<report>.json"
  Made from the report's PBIP folder (metadata only: page names, titles, field names, labels):
    node scripts\index-report.js "C:\...\<Report>.Report" --model "<report title>"
  The names the pages give their figures ("Cancelled Order Amount", "Truck Stock") then mean exactly the
  figure that card or chart shows, so answers match the dashboard. Run it again after the pages change.
