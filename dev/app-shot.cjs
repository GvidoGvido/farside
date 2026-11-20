// Screenshots of the Farside app (https dev server): start screen, open the sky, ask a question.
const { chromium } = require("playwright");
(async () => {
  const [out = "/tmp/app", q] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/requestStorageAccess/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  await p.goto("https://localhost:5179/");
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out + "-0-start.png" });
  await p.click("#enter");
  await p.waitForTimeout(5000);
  await p.screenshot({ path: out + "-1-sky.png" });
  if (q) {
    await p.evaluate((q) => { window.__ask(q); }, q);
    await p.waitForTimeout(2600);
    await p.screenshot({ path: out + "-2-asking.png" });
    await p.waitForTimeout(14000);
    await p.screenshot({ path: out + "-3-answered.png" });
  }
  await p.click("#layers-btn"); await p.waitForTimeout(500);
  await p.screenshot({ path: out + "-4-layers.png" });
  console.log("errors:", JSON.stringify(errs.slice(0, 6)));
  await b.close();
})();
