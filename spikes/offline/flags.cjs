const { chromium } = require("/Users/gvidogvido/file-assistant/parallax/node_modules/playwright");
(async () => {
  const ctx = await chromium.launchPersistentContext(require("path").join(__dirname, ".chrome-profile"), { channel: "chrome", headless: false });
  const p = ctx.pages()[0] || (await ctx.newPage());
  await p.goto("chrome://version"); const t = await p.evaluate(() => document.querySelector("#command_line")?.textContent || "");
  console.log(t.split(" --").filter(x => /disable|enable-features|field-trial|component/.test(x)).map(x => "--" + x).join("\n"));
  await ctx.close();
})();
