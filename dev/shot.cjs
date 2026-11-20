// Screenshot the app: node dev/shot.cjs out.png [width] [height] [question]
const { chromium } = require("playwright");
(async () => {
  const [out, w = 1440, h = 900, q] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const ctx = await b.newContext({ viewport: { width: +w, height: +h }, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"], timezoneId: "Europe/Riga" });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  await p.goto("http://localhost:5179/");
  await p.waitForTimeout(3000);
  if (q) { await p.evaluate((q) => window.__ask(q), q); await p.waitForTimeout(2500); }
  await p.screenshot({ path: out });
  console.log("errors:", JSON.stringify(errs.slice(0, 5)));
  await b.close();
})();
