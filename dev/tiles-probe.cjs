const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Riga", ignoreHTTPSErrors: true, geolocation: { latitude: 56.9496, longitude: 24.1052 }, permissions: ["geolocation"] });
  const p = await ctx.newPage();
  await p.goto("https://localhost:5179/");
  await p.waitForFunction(() => !document.getElementById("enter").disabled, null, { timeout: 60000 });
  await p.click("#enter");
  await p.mouse.move(720, 450); await p.mouse.down(); await p.mouse.move(1000, 330, { steps: 20 }); await p.mouse.up();
  await p.waitForTimeout(30000);
  console.log(JSON.stringify(await p.evaluate(() => {
    const t = window.__bd.tiles, cam = t.cameras[0], out = [];
    const v = new cam.position.constructor();
    for (const tile of t.visibleTiles) {
      const sc = tile.cached?.scene; if (!sc) continue;
      const bs = tile.cached.boundingVolume; let d = -1;
      try { const s = {}; bs.getSphere?.(s); } catch {}
      sc.updateMatrixWorld(); const box = new (cam.position.constructor)(); 
      out.push({ depth: tile.__depth ?? tile.internal?.depth, ge: tile.geometricError, err: tile.__error ?? tile.internal?.error ?? tile.traversal?.error, dist: tile.__distanceFromCamera ?? tile.traversal?.distanceFromCamera });
    }
    out.sort((a, b) => a.dist - b.dist);
    return { n: out.length, errTarget: t.errorTarget, res: t.cameraInfo?.[0] && { px: t.cameraInfo[0].pixelSize }, nearest: out.slice(0, 8) };
  })));
  await b.close();
})();
