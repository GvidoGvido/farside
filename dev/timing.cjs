// Where does cloud latency go? Logs every network request to App Check / AI Logic with its duration.
const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ timezoneId: "Europe/Riga" })).newPage();
  const t0 = Date.now();
  p.on("requestfinished", async (r) => {
    const u = r.url();
    if (!/firebaseappcheck|firebasevertexai|recaptcha|googleapis/.test(u)) return;
    const t = r.timing();
    console.log(`${String(Date.now() - t0).padStart(6)}ms  ${String(Math.round(t.responseEnd)).padStart(5)}ms total  wait ${String(Math.round(t.responseStart - t.requestStart)).padStart(5)}ms  ${r.method()} ${u.replace(/\?.*/, "").slice(0, 110)}`);
  });
  await p.goto("http://localhost:5179/dev/guide.html");
  await p.waitForTimeout(1500);
  for (const q of ["Where is Saturn?", "When does Jupiter rise?", "Where is Mars?"]) {
    const s = Date.now(); await p.evaluate((q) => window.__ask(q), q);
    const a = await p.evaluate(() => window.__last);
    console.log(`   == "${q}" total ${Date.now() - s}ms (understood ${a.understood.ms}, answered ${a.answered.ms})`);
  }
  await b.close();
})();
