import { defineConfig } from "@playwright/test";

/**
 * Patient onboarding phase 1 (Health Passport scan in MOCK mode, kiosk, offline drafts) against a PRIVATE stack the caller started: web + API on private ports, API on a private database
 * (name e2e_*, gap_* or test_*; the specs create and remove their own organisation, see e2e/support/db-fixtures.ts).
 *   DATABASE_URL=postgresql://…/e2e_pid_a PRIVATE_BASE_URL=http://127.0.0.1:4982 npx playwright test -c playwright.onboarding.config.ts
 * Never 3000/5173/5175 and never the founder checkout (3020/5190/5191).
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /onboarding-(kiosk|passport|offline|emergency)\.spec\.ts/,
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env.PRIVATE_BASE_URL ?? "http://127.0.0.1:4982", channel: "chrome", locale: "en", trace: "retain-on-failure" },
});
