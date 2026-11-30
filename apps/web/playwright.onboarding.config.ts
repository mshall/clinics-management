import { defineConfig } from "@playwright/test";

/**
 * Patient onboarding phase 1B specs (invite sending in mock mode, onboarding analytics, import mapping step) against a PRIVATE stack the caller started:
 * web + API on private ports, API on a private database (name e2e_*, gap_* or test_*; DATABASE_URL must be that database for the Prisma fixtures).
 *   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/e2e_pid_b?schema=public PRIVATE_BASE_URL=http://127.0.0.1:4984 npx playwright test -c playwright.onboarding.config.ts
 * Never 3000/5173/5175, never the founder checkout (3020/5190/5191).
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /onboarding-phase1b\.spec\.ts/,
  timeout: 90_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env.PRIVATE_BASE_URL ?? "http://127.0.0.1:4984", channel: "chrome", locale: "en", trace: "retain-on-failure" },
});
