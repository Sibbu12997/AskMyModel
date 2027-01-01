#!/usr/bin/env node
"use strict";
// Ask My Model 1.24: builds the Service visual package for THIS server's public address.
//
// The Service visual has no Server address setting: the address is built into the package. This script takes the
// unstamped package (askMyModelService<guid>.1.24.0.0.pbiviz, made from the source in this folder) and writes
// a copy with ASKMYMODEL_PUBLIC_URL from the Service bridge's .env in it:
//   - the visual's code calls only that address (the placeholder __ASKMYMODEL_PUBLIC_URL__ is replaced);
//   - capabilities.json's WebAccess privilege allows only that address (Power BI blocks every other one);
//   - the version's last part goes up by one on every stamp (1.24.0.1, 1.24.0.2, ...), so Power BI replaces the
//     visual in a report instead of keeping a cached copy.
// Only ASKMYMODEL_PUBLIC_URL is read from .env (not a secret); nothing else in .env is read, printed or changed.
// Needs only Node.js (the one the bridge runs on); no build tools.
//
// Usage (in C:\AskMyModel\Visual\Source):  stamp-visual.cmd          (reads ..\..\Service\Source\.env)
//   node stamp-visual.js [--env <path to .env>] [--url https://...] [--in <unstamped .pbiviz>] [--out <folder>]
// Then import stamped\<file>.pbiviz into each report (Power BI: Visualizations > ... > Import a visual from a file).
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const PLACEHOLDER = "__ASKMYMODEL_PUBLIC_URL__";
const WEB_PLACEHOLDER = "https://askmymodel-public-url.invalid";
const HERE = __dirname;
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const fail = msg => { console.error(`stamp-visual: ${msg}`); process.exit(1); };

// ---------------------------------------------------------------- the address
// One line from .env, the bridge's own rules for a value: NAME=value, optional quotes, "# comment" after a space.
function publicUrlFromEnv(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""); } catch { fail(`can't read ${file} (the Service bridge's .env). Use --env <path> or --url <address>.`); }
  let value;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?ASKMYMODEL_PUBLIC_URL\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[1].trim();
    if (/^"/.test(v)) v = (v.match(/^"([^"]*)"/) || [])[1] ?? "";
    else if (/^'/.test(v)) v = (v.match(/^'([^']*)'/) || [])[1] ?? "";
    else v = v.replace(/\s+#.*$/, "").trim();
    value = v;
  }
  return value;
}
// (18 Dec 2026, the owner's folder plan) the AI service's settings: C:\AskMyModel\Service\Source\.env
const envFile = arg("--env") || path.join(HERE, "..", "..", "Service", "Source", ".env");
let url = (arg("--url") || publicUrlFromEnv(envFile) || "").trim().replace(/\/+$/, "");
if (!url) fail(`ASKMYMODEL_PUBLIC_URL is empty in ${envFile}. Put the tunnel's https address there (start-tunnel.cmd prints it), then run this again.`);
// an origin only: https, a host name, no port, path, user or query (the visual and the WebAccess rule use it as is)
if (!/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url)) fail(`ASKMYMODEL_PUBLIC_URL must be an https address with no path or port, such as https://example.trycloudflare.com (it is: ${url.slice(0, 120)})`);
url = url.toLowerCase();

// ---------------------------------------------------------------- the .pbiviz (a zip file)
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = buf => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) fail("the package is not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) fail("damaged package (central directory)");
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24), nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(local + 26), lExtra = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtra;
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? zlib.inflateRawSync(raw) : fail(`unsupported compression in ${name}`);
    if (data.length !== size) fail(`damaged package (${name})`);
    files.push({ name, data });
    p += 46 + nameLen + extra + comment;
  }
  return files;
}
function writeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  const time = 0, date = (2026 - 1980) << 9 | 10 << 5 | 30;   // a fixed date: the same input gives the same package
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const dir = f.name.endsWith("/");
    const comp = dir ? Buffer.alloc(0) : zlib.deflateRawSync(f.data, { level: 9 });
    const crc = dir ? 0 : crc32(f.data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(dir ? 0 : 8, 8);
    head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12); head.writeUInt32LE(crc, 14); head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(f.data.length, 22);
    head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
    locals.push(head, name, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(dir ? 0 : 8, 10);
    cen.writeUInt16LE(time, 12); cen.writeUInt16LE(date, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(dir ? 0x10 : 0, 38); cen.writeUInt32LE(offset, 42);
    centrals.push(cen, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---------------------------------------------------------------- stamp
const input = arg("--in") || fs.readdirSync(HERE).filter(f => /^askMyModelService[A-Z0-9]+\.1\.24\.0\.0\.pbiviz$/.test(f)).map(f => path.join(HERE, f))[0];
if (!input || !fs.existsSync(input)) fail("the unstamped package (askMyModelService<guid>.1.24.0.0.pbiviz) is not in this folder");
const files = readZip(fs.readFileSync(input));
const pkgFile = files.find(f => f.name === "package.json"), resFile = files.find(f => /^resources\/[^/]+\.pbiviz\.json$/.test(f.name));
if (!pkgFile || !resFile) fail("the package has no package.json or resources/*.pbiviz.json");
const pkg = JSON.parse(pkgFile.data.toString("utf8")), res = JSON.parse(resFile.data.toString("utf8"));
if (!/^1\.24\.0\.0$/.test(pkg.version) || res.content.js.split(PLACEHOLDER).length !== 2) fail("that package is not an unstamped 1.24.0.0 build (stamp the original, never a stamped copy)");
const web = res.capabilities.privileges.find(p => p.name === "WebAccess");
if (!web || JSON.stringify(web.parameters) !== JSON.stringify([WEB_PLACEHOLDER])) fail("the package's WebAccess privilege is not the 1.24 placeholder");
// the next build number (kept beside the stamped packages)
const outDir = arg("--out") || path.join(HERE, "stamped");
fs.mkdirSync(outDir, { recursive: true });
const counterFile = path.join(outDir, "last-stamp.json");
let last = 0;
try { last = Number(JSON.parse(fs.readFileSync(counterFile, "utf8")).build) || 0; } catch { /* first stamp */ }
// (24 Nov 2026) numbered from the time as well: half-hours since 1 Nov 2026, so a new stamp is always higher than
// any stamp made before (on this PC or another install) and Power BI replaces the visual in the report
const build = Math.max(last + 1, Math.floor((Date.now() - Date.UTC(2026, 10, 1)) / 1800000));
if (build > 65535) fail("too many stamps for one version; build a new version");
const version = `1.24.0.${build}`;
res.content.js = res.content.js.replace(PLACEHOLDER, url);
web.parameters = [url];
res.visual.version = version;
pkg.version = version; pkg.visual.version = version;
pkgFile.data = Buffer.from(JSON.stringify(pkg), "utf8");
resFile.data = Buffer.from(JSON.stringify(res), "utf8");
const outName = `Ask-My-Model-Visual.${version}.pbiviz`;   // (24 Dec 2026: a plain name; Power BI goes by the id inside, not by the name)
const out = path.join(outDir, outName);
fs.writeFileSync(out, writeZip(files));
// read back: the address is in, the placeholder is gone, the zip opens
const check = readZip(fs.readFileSync(out));
const r2 = JSON.parse(check.find(f => /\.pbiviz\.json$/.test(f.name)).data.toString("utf8"));
if (r2.content.js.includes(PLACEHOLDER) || !r2.content.js.includes(`"${url}"`) || JSON.stringify(r2.capabilities.privileges.find(p => p.name === "WebAccess").parameters) !== JSON.stringify([url])) fail("the stamped package did not check out; nothing to import");
fs.writeFileSync(counterFile, JSON.stringify({ build, version, url, at: new Date().toISOString() }, null, 2));
console.log(`Stamped ${version} for ${url}`);
console.log(`  ${out}`);
console.log("Import it into each report (it replaces the Ask My Model visual there; each visual keeps its Report link).");
