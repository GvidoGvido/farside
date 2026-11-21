const { chromium } = require("playwright");
(async () => {
  const [out] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Berlin", ignoreHTTPSErrors: true, geolocation: { latitude: 50.9925, longitude: 7.1367 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (/firebase|AI|appCheck|recaptcha|gemini/i.test(m.text())) errs.push(m.type() + ": " + m.text().slice(0, 300)); });
  await p.goto("https://localhost:5179/");
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter");
  await p.waitForFunction(() => !document.getElementById("building"), null, { timeout: 60000 }).catch(() => {});
  await p.evaluate(() => window.__ask("Where is Vega?")); await p.waitForTimeout(14000);
  await p.screenshot({ path: out + "-vega.png" });
  const panel = await p.evaluate(() => { const e = document.getElementById("obj-panel"); return e ? { cls: e.className, vis: getComputedStyle(e).display + "/" + getComputedStyle(e).opacity, txt: e.innerText.slice(0, 300) } : null; });
  console.log(JSON.stringify(panel));
  // click the screen centre (the locked object)
  await p.mouse.click(720, 450); await p.waitForTimeout(6000); await p.screenshot({ path: out + "-click.png" });
  console.log("errors:", JSON.stringify(errs.slice(0, 6), null, 1));
  await b.close();
})();
