// Opens the app, clicks a sky label by text, screenshots the object card.
const { chromium } = require("playwright");
(async () => {
  const [out = "/tmp/card", label = "Dubhe"] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://localhost:5179/");
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter"); await p.waitForTimeout(5000);
  const el = p.locator(".a", { hasText: label }).first();
  await el.click({ timeout: 10000 }).catch((e) => errs.push("click: " + e.message.split("\n")[0]));
  await p.waitForTimeout(1500); await p.screenshot({ path: out + "-0.png" });
  await p.waitForTimeout(14000); await p.screenshot({ path: out + "-1.png" });
  console.log("errors:", JSON.stringify(errs.slice(0, 5)));
  await b.close();
})();
