import { iwsdkDev } from "@iwsdk/vite-plugin-dev";
import { defineConfig, type Plugin } from "vite";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

/** Offline: lists every built file (except the online-only voice) for the service worker, and stamps its version. */
function offlineManifest(): Plugin {
  let outDir = "dist";
  return {
    name: "farside-offline-manifest",
    apply: "build",
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const files: string[] = [];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(relative(outDir, p).split("\\").join("/")); } };
      walk(outDir);
      const list = files.filter((f) => !f.startsWith("voice/") && f !== "sw.js" && f !== "offline-manifest.json").sort();
      const version = Date.now().toString(36);
      writeFileSync(join(outDir, "offline-manifest.json"), JSON.stringify({ version, files: list }));
      const sw = join(outDir, "sw.js");
      writeFileSync(sw, readFileSync(sw, "utf8").replace("__BUILD__", version));
    },
  };
}

// Farside runs on Parallax's IWSDK universe (src/universe) with Farside's AI and sky engine (src/ai, src/engine).
export default defineConfig({
  base: "./",
  plugins: [iwsdkDev(), offlineManifest()],
  server: { host: "0.0.0.0", port: 5179, strictPort: true, open: false },
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false, target: "esnext", rollupOptions: { input: "./index.html" } },
  esbuild: { target: "esnext" },
  resolve: { dedupe: ["three", "@pmndrs/uikit", "@pmndrs/uikit-horizon", "@pmndrs/uikit-lucide"] },
});
