const { chromium } = require("playwright");
(async () => {
  const [out] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  await p.goto("https://localhost:5179/");
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter");
  await p.evaluate(() => { window.__px.timeOffset = Date.parse("2026-11-21T19:30:00Z") - Date.now(); });
  await p.mouse.move(720, 450); await p.mouse.down(); await p.mouse.move(1000, 330, { steps: 20 }); await p.mouse.up();
  await p.waitForTimeout(25000);
  await p.evaluate(() => { const m = window.__bd.cityMat; m.fragmentShader = m.fragmentShader.replace(/gl_FragColor = [^;]+;/, "gl_FragColor = vec4(fract(hgt / 10.0), max(n.y, 0.0), step(hgt, 1.0), 1.0);"); m.needsUpdate = true; });
  await p.waitForTimeout(3000);
  await p.screenshot({ path: out });
  console.log(await p.evaluate(() => window.__bd.ground));
  await b.close();
})();
