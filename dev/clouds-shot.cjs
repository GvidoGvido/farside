// Screenshots the forecast clouds: live, and with an injected synthetic forecast (so the renderer can be judged).
const { chromium } = require("playwright");
(async () => {
  const [out = "/tmp/wx"] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/requestStorageAccess|504/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  await p.goto("https://localhost:5179/");
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter"); await p.waitForTimeout(7000);
  await p.screenshot({ path: out + "-live.png" });
  // synthetic: patchy low cumulus to the west, altocumulus overhead, cirrus everywhere, moving NE
  await p.evaluate(() => {
    const px = window.__px, f0 = px.wx.forecast; if (!f0) return;
    const f = JSON.parse(JSON.stringify(f0));
    f.points.forEach((pt, k) => f.hours[k].forEach((h) => {
      const west = pt.km === 0 ? 0.5 : (Math.cos(((pt.bearing - 270) * Math.PI) / 180) + 1) / 2;
      h.low = Math.round(15 + 55 * west); h.mid = 45; h.high = 35; h.t = 6; h.td = 0; h.cape = 300;
    }));
    px.useForecast(f);
  });
  await p.waitForTimeout(2500);
  await p.screenshot({ path: out + "-synthetic.png" });
  // look west, a little lower
  await p.mouse.move(720, 450); await p.mouse.down(); await p.mouse.move(1100, 470, { steps: 15 }); await p.mouse.up(); await p.waitForTimeout(1500);
  await p.screenshot({ path: out + "-synthetic-2.png" });
  const cl = p.locator(".a-cloud:visible").first();
  if (await cl.count()) { await cl.click(); await p.waitForTimeout(12000); await p.screenshot({ path: out + "-card.png" }); } else errs.push("no cloud label");
  console.log("errors:", JSON.stringify(errs.slice(0, 5)));
  await b.close();
})();
