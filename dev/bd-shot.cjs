// GPU screenshots of the app with the atmosphere backdrop: node dev/bd-shot.cjs out [lat lon]
const { chromium } = require("playwright");
(async () => {
  const [out, lat = "56.9496", lon = "24.1052"] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: process.env.TZID || "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: +lat, longitude: +lon }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/requestStorageAccess|GPU stall/.test(m.text())) errs.push(m.text().slice(0, 300)); });
  await p.goto("https://localhost:5179/" + (process.env.QS || ""));
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter");
  const t0 = Date.now(); await p.waitForTimeout(2500); await p.screenshot({ path: out + "-L.png" });
  await p.waitForFunction(() => !document.getElementById("building"), null, { timeout: 60000 }).catch(() => {});
  console.log("loader gone after", Math.round((Date.now() - t0) / 1000), "s");
  if (process.env.T) await p.evaluate((t) => { window.__px.timeOffset = Date.parse(t) - Date.now(); }, process.env.T);
  await p.waitForTimeout(+(process.env.WAIT || 30000));
  await p.screenshot({ path: out + "-0.png" });
  await p.mouse.move(720, 450); await p.mouse.down(); await p.mouse.move(+(process.env.DX || 1000), +(process.env.DY || 380), { steps: 20 }); await p.mouse.up();
  await p.waitForTimeout(8000);
  await p.screenshot({ path: out + "-1.png" });
  console.log(JSON.stringify(await p.evaluate(() => { const b = window.__bd; return b && { ready: b.ready, failed: b.failed, ...b.debug() }; })));
  console.log("errors:", JSON.stringify([...new Set(errs)].slice(0, 8), null, 1));
  await b.close();
})();
