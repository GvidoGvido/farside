// Opens an object (by name or a DSO/constellation via JS) and screenshots the branches, panel and a conversation turn.
const { chromium } = require("playwright");
(async () => {
  const [out = "/tmp/obj", pick = "Saturn", q = "When is it best tonight?"] = process.argv.slice(2);
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/requestStorageAccess|504/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  await p.goto("https://localhost:5179/");
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter"); await p.waitForTimeout(6000);
  await p.evaluate((name) => {
    const px = window.__px;
    if (name.startsWith("dso:")) { const it = px.annot.items.find((i) => i.kind === "dso" && i.text.includes(name.slice(4))); px.annot.onPick(it.target); return; }
    if (name.startsWith("con:")) { const it = px.annot.items.find((i) => i.kind === "con" && i.text === name.slice(4)); px.annot.onPick(it.target); return; }
    px.lookAtName(name);
    px.annot.onPick({ kind: "candidate", cand: px.sky.cands.find((c) => c.name === name) });
  }, pick);
  await p.waitForTimeout(9000);
  await p.screenshot({ path: out + "-1.png" });
  if (q) { await p.evaluate((q) => window.__converse(q), q).catch((e) => errs.push(String(e))); await p.waitForTimeout(1000); await p.screenshot({ path: out + "-2.png" }); }
  console.log("errors:", JSON.stringify(errs.slice(0, 6)));
  await b.close();
})();
