import { defineConfig } from "@playwright/test";

// Runs against a throwaway database (.data-e2e) that is wiped each time the server starts.
// Stop any other `next dev` in this folder first (Next allows one dev server per project).
export default defineConfig({
  testDir: "tests/e2e", workers: 1, fullyParallel: false, timeout: 30_000, expect: { timeout: 5_000 },
  use: { baseURL: "http://localhost:3399", viewport: { width: 1280, height: 900 } },
  webServer: { command: "rm -rf .data-e2e && GTM_DATA_DIR=.data-e2e GTM_RESEARCH_FIXTURES=tests/fixtures/sites npm run dev -- -p 3399", url: "http://localhost:3399", reuseExistingServer: false, timeout: 120_000 },
});
