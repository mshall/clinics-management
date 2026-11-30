import { defineConfig } from "@playwright/test";

/**
 * Patient onboarding specs (phase 1A: Health Passport scan in MOCK mode, kiosk, offline drafts, emergency; phase 1B: invite sending in mock mode,
 * onboarding analytics, import mapping step) against a PRIVATE stack the caller started: web + API on private ports, API on a private database
 * (name e2e_*, gap_* or test_*; DATABASE_URL must be that database for the Prisma fixtures).
 *   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/e2e_pid?schema=public PRIVATE_BASE_URL=http://127.0.0.1:4982 npx playwright test -c playwright.onboarding.config.ts
 * Never 3000/5173/5175 and never the founder checkout (3020/5190/5191).
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /onboarding-(kiosk|passport|offline|emergency|phase1b)\.spec\.ts/,
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env.PRIVATE_BASE_URL ?? "http://127.0.0.1:4982", channel: "chrome", locale: "en", trace: "retain-on-failure" },
});
