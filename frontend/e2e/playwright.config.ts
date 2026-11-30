import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests. Start both apps first (see README.md), then run `npm run test:e2e` in frontend/.
 * They read the saved demos. New jobs are answered by stand-ins, so the tests never start live jobs.
 */
export default defineConfig({
  testDir: ".",
  outputDir: "../test-results",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 2,
  reporter: "list",
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:3000", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
});
