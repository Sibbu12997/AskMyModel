"use strict";
// Test helper: a model definition (models\<Model>\definition.json, made from a PBIP) as the INFO.VIEW rows the
// Power BI Service gives a viewer: names, types, hidden flags, folders and relationships, and NO measure DAX
// (the Service never gives it). Used by semantic-index.test.js with the sales report fixture.
const TYPE = { string: "Text", int64: "Integer", double: "Number", decimal: "Number", datetime: "Date", boolean: "True/False" };
// (a calculated column's TMDL may have no dataType; the Service gives its real one: a close guess here)
const typeOf = c => TYPE[String(c.dataType).toLowerCase()] || (c.dataType ? "Text" : /date/i.test(c.name) ? "Date" : /qty|amount|amt|sales|value|price|volume/i.test(c.name) ? "Number" : "Text");
function infoFromDefinition(def, { withDax = false } = {}) {
  const Tables = def.tables.map(t => ({ "[Name]": t.name, "[IsHidden]": Boolean(t.hidden), "[Description]": t.description || null }));
  const Columns = def.tables.flatMap(t => t.columns.map(c => ({ "[Table]": t.name, "[Name]": c.name, "[DataType]": typeOf(c),
    "[IsHidden]": Boolean(c.hidden), "[Type]": c.calculated ? "Calculated" : "Data", "[FormatString]": c.formatString || null, "[Description]": c.description || null, "[SortByColumn]": null })));
  const Measures = def.tables.flatMap(t => t.measures.map(m => ({ "[Table]": t.name, "[Name]": m.name, "[IsHidden]": Boolean(m.hidden), "[FormatString]": m.formatString || null,
    "[Description]": m.description || null, "[Expression]": withDax ? m.expression : null, "[DisplayFolder]": m.folder || null })));
  const Relationships = def.relationships.map(r => ({ "[FromTable]": r.fromTable, "[FromColumn]": r.fromColumn, "[ToTable]": r.toTable, "[ToColumn]": r.toColumn,
    "[FromCardinality]": /one/i.test(r.fromCardinality) ? "One" : "Many", "[ToCardinality]": /one/i.test(r.toCardinality) ? "One" : "Many",
    "[IsActive]": r.active !== false, "[CrossFilteringBehavior]": r.both ? "BothDirections" : "OneDirection" }));
  return { Tables, Columns, Measures, Relationships };
}
module.exports = { infoFromDefinition };
