"use strict";
// Reads this bridge's own .env file (the folder this file is in, never the current directory, so starting
// the Local bridge can't pick up the Service Test bridge's settings or the other way round).
//
// Format: one KEY=value per line; blank lines and lines starting with # are ignored; "export KEY=value" is
// accepted; a value may be wrapped in "double" or 'single' quotes (needed for a value with a # or spaces at
// either end); an unquoted value ends at " #" (a comment). No variable expansion, no multi-line values.
//
// Precedence: a variable already set in the process environment (Windows environment variables, or a
// command line "set X=..") is never replaced by the file. ASKMYMODEL_ENV_FILE=off skips the file (the offline
// tests use this, so a machine's own settings can't change their results).
const fs = require("fs");
const path = require("path");

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

// -> { values: { KEY: "value" }, problems: ["line 4: ..."] }
function parseEnv(text) {
  const values = {}, problems = [];
  String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const m = line.replace(/^export\s+/, "").match(/^([^=\s]+)\s*=\s*(.*)$/);
    if (!m || !KEY.test(m[1])) { problems.push(`line ${i + 1}: not in the form NAME=value`); return; }
    let v = m[2];
    const q = v[0];
    if (q === "\"" || q === "'") {
      const end = v.indexOf(q, 1);
      if (end < 0) { problems.push(`line ${i + 1}: ${m[1]} has an opening ${q} without a closing one`); return; }
      const rest = v.slice(end + 1).trim();
      if (rest && !rest.startsWith("#")) { problems.push(`line ${i + 1}: ${m[1]} has text after its closing quote`); return; }
      v = v.slice(1, end);
    } else {
      v = v.replace(/\s+#.*$/, "").trim();
    }
    if (Object.prototype.hasOwnProperty.call(values, m[1])) problems.push(`line ${i + 1}: ${m[1]} is set twice (the last one is used)`);
    values[m[1]] = v;
  });
  return { values, problems };
}

// Loads <dir>/.env into env (default process.env) without replacing anything already set there.
// -> { file, exists, skipped, loaded: [names taken from the file], shadowed: [names the environment already set], problems }
function loadEnvFile(dir, env = process.env) {
  const file = path.join(dir, ".env");
  const out = { file, exists: false, skipped: false, loaded: [], shadowed: [], problems: [] };
  if (String(env.ASKMYMODEL_ENV_FILE || "").toLowerCase() === "off") { out.skipped = true; return out; }
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) {
    if (e.code !== "ENOENT") out.problems.push(`.env could not be read (${e.code || e.message})`);
    return out;
  }
  out.exists = true;
  const { values, problems } = parseEnv(text);
  out.problems.push(...problems);
  for (const [k, v] of Object.entries(values)) {
    if (env[k] !== undefined) { out.shadowed.push(k); continue; }
    env[k] = v;
    out.loaded.push(k);
  }
  return out;
}

module.exports = { loadEnvFile, parseEnv };
