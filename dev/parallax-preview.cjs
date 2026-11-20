// Looks at Parallax's desktop browser preview (served read-only from its dist on :8094), to judge it as Farside's base.
const { chromium } = require("playwright");
(async () => {
  const out = process.argv[2] || "/tmp/px";
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(process.argv[3] || "http://localhost:8094/");
  await p.waitForTimeout(6000);
  await p.screenshot({ path: out + "-0-start.png" });
  const btn = await p.$("#preview");
  if (btn) { await btn.click().catch(() => {}); }
  await p.waitForTimeout(9000);
  await p.screenshot({ path: out + "-1-preview.png" });
  // drag to look around
  await p.mouse.move(720, 450); await p.mouse.down(); await p.mouse.move(420, 380, { steps: 12 }); await p.mouse.up();
  await p.waitForTimeout(2500);
  await p.screenshot({ path: out + "-2-look.png" });
  console.log("errors:", JSON.stringify(errs.slice(0, 5)));
  await b.close();
})();
