// Runs the hybrid spike page in headless Chromium and prints the results (cloud path through the real project).
const { chromium } = require("/Users/gvidogvido/file-assistant/parallax/node_modules/playwright");
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  p.on("console", (m) => { if (/app-check|AppCheck|debug token|error/i.test(m.text())) console.log("  [console]", m.text().slice(0, 300)); });
  await p.goto("http://localhost:5179/spikes/hybrid/index.html");
  await p.waitForFunction(() => window.__results && window.__results.done, null, { timeout: 90000 }).catch(() => {});
  console.log(JSON.stringify(await p.evaluate(() => window.__results), null, 2));
  await b.close();
})();
