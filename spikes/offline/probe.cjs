// Drives real Chrome (not Playwright's Chromium) with a dedicated profile to test on-device availability and offline answers.
// usage: node probe.cjs <step>   steps: availability | download | online | offline
const { chromium } = require("/Users/gvidogvido/file-assistant/parallax/node_modules/playwright");
const path = require("path");
const PROFILE = path.join(__dirname, ".chrome-profile");
const URL = "http://localhost:5179/spikes/offline/index.html" + (process.argv[3] === "prefer" ? "?mode=prefer" : "");

(async () => {
  const step = process.argv[2] || "availability";
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chrome",
    headless: false,
    args: ["--no-first-run", "--no-default-browser-check", "--window-position=-2400,0", "--window-size=800,600"],
    // Playwright's defaults switch off component updates and background networking, which is how Chrome fetches Gemini Nano.
    ignoreDefaultArgs: ["--disable-component-update", "--disable-background-networking", "--disable-field-trial-config", "--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,DialMediaRouteProvider,GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,BlockOriginHeaderModificationOnRedirect,Translate,AutoDeElevate,OptimizationHints,NetworkTimeServiceQuerying,AimEnabled,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion"],
  });
  const p = ctx.pages()[0] || (await ctx.newPage());
  p.on("console", (m) => console.log("  [console]", m.text().slice(0, 200)));
  await p.goto(URL);
  await p.waitForTimeout(1500);
  console.log("availability:", await p.evaluate(() => window.__availability()));
  if (step === "download") {
    await p.click("#go"); // user gesture
    for (let i = 0; i < 360; i++) {
      await p.waitForTimeout(10000);
      const a = await p.evaluate(() => window.__availability());
      const last = (await p.evaluate(() => window.__log())).trim().split("\n").pop();
      console.log(`  t+${(i + 1) * 10}s availability=${a} ${last}`);
      if (a === "available") break;
    }
  }
  if (step === "online" || step === "offline") {
    if (step === "offline") {
      await ctx.setOffline(true);
      console.log("navigator.onLine:", await p.evaluate(() => navigator.onLine));
    }
    for (const q of ["In one sentence: why does Saturn look like a bright star to the naked eye?", "Name the brightest star visible from Europe in winter, one word."]) {
      try { console.log(step, JSON.stringify(await p.evaluate((q) => window.__ask(q), q))); }
      catch (e) { console.log(step, "ERROR", e.message.split("\n")[0]); }
    }
  }
  await ctx.close();
})();
