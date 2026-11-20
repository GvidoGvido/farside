import { defineConfig } from "vitest/config";
// Tests run without the IWSDK dev plugin (it owns the dev runtime and isn't needed for unit tests).
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
