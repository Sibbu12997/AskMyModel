// node links.js [1/3]: a third of them, so three can run at the same time
// every link of the documentation that leads to a part of a page: is that part on the screen after a click?
const { open } = require("./cdp.js"), [K, N] = (process.argv[2] || "1/1").split("/").map(Number), wait = ms => new Promise(r => setTimeout(r, ms));
(async () => { const b = await open(9377 + K); await b.send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false });
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await b.send("Page.navigate", { url: "file:///C:/AskMyModel/Ask-My-Model-Documentation.html#/overview" }); await wait(2500);
  const all = await b.js(`[...new Set([...document.querySelectorAll('article a[href*="#/"]')].map(a=>a.getAttribute('href')))]`); let bad = [];
  const mine = all.filter((_, i) => i % N === K - 1), parts = mine.filter(h => h.split("/").length > 2), pages = mine.filter(h => h.split("/").length === 2);
  for (const h of [...parts, ...pages]) {
    const r = await b.js(`(async()=>{location.hash='#/overview';await new Promise(r=>setTimeout(r,25));location.hash=${JSON.stringify(h.slice(h.indexOf("#")))};await new Promise(r=>setTimeout(r,130));
      const [,t,x]=location.hash.slice(1).split('/'),a=document.querySelector('article:not([hidden])'),e=x&&document.getElementById(x),q=e&&e.getBoundingClientRect();return {shown:a&&a.dataset.id,want:t,top:q?Math.round(q.top):null,y:scrollY,end:Math.round(innerHeight+scrollY)>=document.documentElement.scrollHeight-2}})()`);
    if (r.shown !== r.want || h.split("/").length > 2 && (r.top === null || r.top < 40 || r.top > 450 && !(r.end && r.top < 880))) bad.push([h, r]);
  }
  console.log(parts.length, "links to a part,", pages.length, "to a page;", bad.length, "wrong"); bad.slice(0, 15).forEach(x => console.log(JSON.stringify(x))); await b.close(); setTimeout(() => process.exit(), 200); })();
