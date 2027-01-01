"use strict";
// (2.2.38) The model library (data\model-library.json): the AI models an Ask My Model server may use, each at the version
// (digest) that passed Ask My Model's tests, and the AI engine version they were tested with. Shipped with the bridge and
// never edited on a server. The server kit's askmymodel-admin reads the same file (models, set-model, remove-model).
const fs = require("fs");
const path = require("path");
const { BRIDGE_DIR } = require("../config/config");

const FILE = path.join(BRIDGE_DIR, "data", "model-library.json");
let cache = null;
function library() {
  if (cache) return cache;
  try { const j = JSON.parse(fs.readFileSync(FILE, "utf8")); cache = { engine: j.engine || {}, models: Array.isArray(j.models) ? j.models : [] }; }
  catch { cache = { engine: {}, models: [] }; }
  return cache;
}
// names compared with ":latest" added when no tag is given ("nomic-embed-text" = "nomic-embed-text:latest")
const tagged = s => { s = String(s || "").trim(); return s && !s.includes(":") ? `${s}:latest` : s; };
const entry = name => library().models.find(m => tagged(m.name) === tagged(name)) || null;

module.exports = { library, entry, FILE, _reset: () => { cache = null; } };
