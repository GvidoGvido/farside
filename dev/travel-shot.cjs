const { chromium } = require("playwright");
(async () => {
  const [out] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Berlin", ignoreHTTPSErrors: true, geolocation: { latitude: 50.9925, longitude: 7.1367 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/403|GPU stall/.test(m.text())) errs.push(m.text().slice(0, 300)); });
  await p.goto("https://localhost:5179/");
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter");
  await p.waitForFunction(() => !document.getElementById("building"), null, { timeout: 60000 }).catch(() => {});
  await p.click("text=Take me to Jupiter"); await p.waitForTimeout(16000);
  await p.screenshot({ path: out + "-a.png" });
  await p.waitForTimeout(12000); await p.screenshot({ path: out + "-b.png" });
  console.log(JSON.stringify(await p.evaluate(() => ({ unfold: window.__px.unfold, inSpace: window.__px.inSpace }))));
  console.log("errors:", JSON.stringify(errs.slice(0, 6), null, 1));
  await b.close();
})();
