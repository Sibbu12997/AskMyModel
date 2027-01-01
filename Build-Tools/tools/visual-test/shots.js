const { open } = require("./cdp.js"), fs = require("fs"); const only = process.argv[2] ? new RegExp(process.argv[2]) : /./, dir = __dirname + "/shots"; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(__dirname + "/answers.js", "const ANSWERS=" + fs.readFileSync(__dirname + "/answers.json", "utf8"));
(async () => { const b = await open(+process.argv[3] || 9333); await b.load(); const names = (await b.js("Object.keys(SCENES)")).filter(n => only.test(n));
for (const n of names) { try { await b.load(1200, 900, 2); const s = await b.js(`scene(${JSON.stringify(n)})`); await b.shot(`${dir}/${n}.png`, { x: 0, y: 0, width: s.w, height: s.h }); if (b.errs.length) console.log(n, "ERR", b.errs.slice(0, 2)); } catch (e) { console.log(n, "FAILED", e.message.slice(0, 200)); } }
console.log(names.length, "scenes"); await b.close(); setTimeout(() => process.exit(), 700); })();
