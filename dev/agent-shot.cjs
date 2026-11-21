// The guide acting on the sky: asks from the dock and in the panel, screenshots after each step.
// node dev/agent-shot.cjs /tmp/agent "Where is Vega?" "And the Andromeda Galaxy?" ...
const { chromium } = require("playwright");
(async () => {
  const [out = "/tmp/agent", first = "Where is Vega?", ...rest] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/requestStorageAccess|504/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  await p.goto("https://localhost:5179/" + (process.env.Q || ""));
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter"); await p.waitForTimeout(6000);
  console.log("mentions:", JSON.stringify(await p.evaluate(() => ["Where is Vega?", "tell me about the seven sisters", "is the Big Dipper up", "M31 or the Andromeda Galaxy", "how about Mars and Jupiter", "what a nice view"].map((q) => [q, window.__px.annot.mentions(q).map((m) => m.name)]))));
  await p.evaluate((q) => window.__ask(q), first);
  await p.waitForTimeout(+(process.env.WAIT || 12000));
  await p.screenshot({ path: `${out}-0.png` });
  let k = 1;
  for (const q of rest) {
    await p.evaluate((q) => window.__converse?.(q), q).catch((e) => errs.push(String(e)));
    await p.waitForTimeout(+(process.env.WAIT || 12000));
    await p.screenshot({ path: `${out}-${k++}.png` });
  }
  console.log("panel:", await p.evaluate(() => document.querySelector("#obj-panel h2")?.textContent), "|", await p.evaluate(() => Array.from(document.querySelectorAll("#obj-panel .msg, #obj-panel .hop")).map((m) => m.textContent.replace(/\s+/g, " ").slice(0, 160)).join(" || ")));
  console.log("errors:", JSON.stringify(errs.slice(0, 6)));
  await b.close();
})();
