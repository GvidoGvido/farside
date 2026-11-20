// Screenshots fixed views (yaw,pitch in radians) of the sky: node dev/view-shot.cjs /tmp/out "0,0.05" "3.1,0.3" ...
const { chromium } = require("playwright");
(async () => {
  const [out = "/tmp/view", ...views] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/requestStorageAccess|504/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  await p.goto("https://localhost:5179/" + (process.env.Q || ""));
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter"); await p.waitForTimeout(6000);
  if (process.env.JS) await p.evaluate(process.env.JS), await p.waitForTimeout(1500);
  let k = 0;
  for (const v of views.length ? views : ["0,0.05"]) {
    const [yaw, pitch] = v.split(",").map(Number);
    await p.evaluate(([y, pi]) => window.__px.setView(y, pi), [yaw, pitch]);
    await p.waitForTimeout(1200);
    await p.screenshot({ path: `${out}-${k++}.png` });
  }
  if (process.env.AFTER) { await p.evaluate(process.env.AFTER); await p.waitForTimeout(+(process.env.WAIT || 3000)); await p.screenshot({ path: `${out}-after.png` }); }
  console.log("errors:", JSON.stringify(errs.slice(0, 6)));
  await b.close();
})();
