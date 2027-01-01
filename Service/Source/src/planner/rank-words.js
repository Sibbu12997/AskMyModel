"use strict";
// (16 Dec 2026) The words that rank, one list for the whole bridge (they were kept in five places, and "fewest",
// "strongest", "weakest", "poorest" were missing from some: real-AI test, "which week had the strongest sales" lost
// its top 1 and "strongest" was then looked up as a customer or route name). Plain words of ranking, never names.
const RANK_HIGH = ["top", "highest", "most", "best", "largest", "biggest", "greatest", "maximum", "max", "strongest", "leading"];
const RANK_LOW = ["bottom", "lowest", "least", "worst", "smallest", "fewest", "minimum", "min", "weakest", "poorest"];
// as patterns: one word of each kind, whole words
const HIGH_RE = new RegExp(`\\b(${RANK_HIGH.join("|")})\\b`);
const LOW_RE = new RegExp(`\\b(${RANK_LOW.join("|")})\\b`);
// (16 Dec 2026, owner: "which routes had the biggest stock variance" showed one route) "which/what <things>" in the plural
// asks for the ranked list; "which <thing>" for the single one. nounOf: a word -> the list it names (or null).
// (17 Dec 2026, review) phrases with a ranking word in them that rank nothing: "most recent", "at least", "most of"
const NOT_RANKING = /\b(most recent(?:ly)?|most of|at most|at least|least of|the most part|for the most part)\b/g;
const notRanking = q => String(q || "").toLowerCase().replace(NOT_RANKING, " ");
function pluralWhich(question, nounOf) {
  const m = notRanking(question).match(/\b(?:which|what)\s+([a-z]+)(?:\s+([a-z]+))?/);
  if (!m) return false;
  const one = w => w.replace(/men$/, "man").replace(/ies$/, "y").replace(/(ch|sh|x|ss)es$/, "$1").replace(/([^s])s$/, "$1");
  for (const w of [m[2] ? `${m[1]} ${m[2]}` : null, m[1]].filter(Boolean)) {
    const last = w.split(" ").pop();
    if (one(last) === last || /(ss|us|is)$/.test(last)) continue;       // not plural ("status", "class", "business", "analysis")
    const single = w.split(" ").slice(0, -1).concat(one(last)).join(" ");
    try { if (nounOf(single)) return true; } catch { /* none */ }
  }
  return false;
}
// (17 Dec 2026, realistic test: "worst 3 items by wastage" gave the 3 with the LEAST wastage) "best" and "worst" judge:
// they follow the figure's own good direction (answers/polarity.js, the same reading that colours the charts); highest,
// lowest, top, bottom, most, least stay literal. Returns "ASC" / "DESC", or null when the word doesn't judge.
function judgedDirection(word, measureName) {
  const w = String(word || "").toLowerCase();
  if (!/^(best|worst)$/.test(w) || !measureName) return null;
  let better = "higher";
  try { better = require("../answers/polarity").betterFor(measureName); } catch { better = "higher"; }
  const bestIsHigh = better !== "lower";
  return (w === "best") === bestIsHigh ? "DESC" : "ASC";
}
module.exports = { RANK_HIGH, RANK_LOW, HIGH_RE, LOW_RE, pluralWhich, judgedDirection, notRanking };
