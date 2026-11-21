// Screenshots dev/sky-lab.html for a list of query strings: node dev/lab-shot.cjs out-prefix "q1" "q2" ...
const { chromium } = require("playwright");
(async () => {
  const [out, ...qs] = process.argv.slice(2);
  const b = await chromium.launch({ args: process.env.GPU ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const p = await (await b.newContext({ viewport: { width: 1280, height: 720 }, ignoreHTTPSErrors: true })).newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errs.push(m.text().slice(0, 300)); });
  for (const [i, q] of qs.entries()) {
    await p.goto("https://localhost:5179/dev/sky-lab.html?" + q);
    await p.waitForTimeout(+(process.env.WAIT || 25000));
    await p.screenshot({ path: `${out}-${i}.png` });
  }
  console.log("errors:", JSON.stringify([...new Set(errs)].slice(0, 8), null, 1));
  await b.close();
})();
