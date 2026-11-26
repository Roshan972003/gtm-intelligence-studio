import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  use: { baseURL: "http://localhost:3399" },
  webServer: { command: "GTM_DATA_DIR=.data-e2e npm run dev -- -p 3399", url: "http://localhost:3399", reuseExistingServer: false, timeout: 120_000 },
});
