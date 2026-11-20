import { iwsdkDev } from "@iwsdk/vite-plugin-dev";
import { defineConfig } from "vite";

// Farside runs on Parallax's IWSDK universe (src/universe) with Farside's AI and sky engine (src/ai, src/engine).
export default defineConfig({
  base: "./",
  plugins: [iwsdkDev()],
  server: { host: "0.0.0.0", port: 5179, strictPort: true, open: false },
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false, target: "esnext", rollupOptions: { input: "./index.html" } },
  esbuild: { target: "esnext" },
  resolve: { dedupe: ["three", "@pmndrs/uikit", "@pmndrs/uikit-horizon", "@pmndrs/uikit-lucide"] },
});
