import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src"), "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts") } },
  test: { environment: "node", env: { GTM_DATA_DIR: "/nonexistent-gtm-test-dir", GTM_DB: "memory" }, testTimeout: 20000, hookTimeout: 30000, include: ["tests/**/*.test.ts"], exclude: ["tests/e2e/**"] },
});
