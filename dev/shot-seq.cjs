// Captures the answer card at several moments after asking, to check the staged progress.
const { chromium } = require("playwright");
(async () => {
  const [q, prefix] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"], timezoneId: "Europe/Riga" });
  const p = await ctx.newPage();
  await p.goto("http://localhost:5179/"); await p.waitForTimeout(2500);
  p.evaluate((q) => window.__ask(q), q);
  for (const [i, ms] of [[0, 300], [1, 1800], [2, 14000]]) { await p.waitForTimeout(i === 0 ? ms : ms - [300, 1800, 14000][i - 1]); await p.screenshot({ path: `${prefix}-${i}.png` }); }
  await b.close();
})();
