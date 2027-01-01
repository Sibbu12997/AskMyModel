// Edge without a window: opens the test page and runs each scene or test in it
const { spawn } = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
exports.open = async (port = 9333) => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "rpvis-")), exe = [process.env.AMM_BROWSER || "-", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find(fs.existsSync);
  const p = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--no-first-run", "--disable-gpu", "--allow-file-access-from-files", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
  let t; for (let i = 0; i < 60 && !t; i++) { await new Promise(r => setTimeout(r, 200)); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === "page"); } catch { } }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let n = 0; const w = new Map(), errs = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { w.get(d.id)(d); w.delete(d.id); } else if (d.method === "Runtime.exceptionThrown") errs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); else if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errs.push(d.params.args.map(a => a.value || a.description).join(" ")); };
  const send = (method, params = {}) => new Promise(r => { const id = ++n; w.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send("Page.enable"); await send("Runtime.enable");
  const js = async e => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
  const url = "file:///" + path.join(__dirname, "page.html").replace(/\\/g, "/");
  return { js, errs, send,
    async load(w = 900, h = 900, scale = 2) { errs.length = 0; await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile: false }); await send("Page.navigate", { url }); for (let i = 0; i < 50; i++) { await new Promise(r => setTimeout(r, 40)); try { if (await js("document.readyState==='complete' && typeof SCENES")) break; } catch { } } },
    async shot(file, clip) { const r = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) }); fs.writeFileSync(file, Buffer.from(r.result.data, "base64")); },
    async close() { await send("Browser.close").catch(() => {}); setTimeout(() => p.kill(), 500); } };
};
