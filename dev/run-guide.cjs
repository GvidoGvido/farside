// Asks the guide real questions in headless Chromium (no Gemini Nano → cloud path) and prints each step.
const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"], timezoneId: "Europe/Riga" });
  const p = await ctx.newPage();
  await p.goto("http://localhost:5179/dev/guide.html");
  await p.waitForTimeout(1500);
  for (const q of process.argv.slice(2)) {
    await p.evaluate((q) => window.__ask(q), q);
    const a = await p.evaluate(() => window.__last);
    console.log(`\nQ: ${q}   [${a.path}, first words after ${a.firstTextMs} ms, done ${a.totalMs} ms]\n   action: ${JSON.stringify(a.action)}\n   understood: ${a.understood.source} ${a.understood.ms}ms${a.understood.error ? " ERR " + a.understood.error.slice(0, 120) : ""}\n   answered:   ${a.answered.source} ${a.answered.ms}ms${a.answered.error ? " ERR " + a.answered.error.slice(0, 120) : ""}\n   A: ${a.text}`);
  }
  await b.close();
})();
