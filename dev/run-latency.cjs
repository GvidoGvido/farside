const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto("http://localhost:5179/dev/latency.html" + (process.argv[2] ? "?models=" + process.argv[2] : ""));
  await p.waitForFunction(() => window.__done, null, { timeout: Number(process.argv[3] || 120000) }).catch(() => console.log("(timed out, partial)"));
  console.log(await p.textContent("#out"));
  await b.close();
})();
