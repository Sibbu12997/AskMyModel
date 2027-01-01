"use strict";
// A number as text. toLocaleString makes a new formatter on every call, which was about 30% of the service's work with ten
// viewers asking at once (measured 23 Dec 2026: 93 µs a call, 2 µs with a kept one); the text is the same.
const KEPT = new Map();   // "<locale>|<digits>" -> formatter
function numText(n, digits = 0, locale = "en-US") {
  const key = `${locale}|${digits}`;
  let f = KEPT.get(key);
  if (!f) { if (KEPT.size >= 50) KEPT.clear(); KEPT.set(key, f = new Intl.NumberFormat(locale, { maximumFractionDigits: digits })); }
  return f.format(n);
}
module.exports = { numText };
