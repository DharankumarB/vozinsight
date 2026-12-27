import { defineConfig, devices } from '@playwright/test';

/**
 * Real-browser end-to-end configuration.
 *
 * These tests drive the actual UI in Chromium against a running API and MongoDB.
 * They are NOT jsdom tests and are not a substitute for them.
 *
 * The suite expects:
 *   - API on http://localhost:5000  (set by CI, or `npm run dev` in server/)
 *   - Client on http://localhost:5173
 *   - An isolated test account seeded by `server/scripts/seed-e2e.mjs`
 *
 * Run with: npx playwright test   (from client/)
 */
const API = process.env.E2E_API_URL || 'http://localhost:5000';
const WEB = process.env.E2E_WEB_URL || 'http://localhost:5173';

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['line'], ['html', { open: 'never' }]],
  use: {
    baseURL: WEB,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  // The web server is started by the CI workflow (or manually) rather than by
  // Playwright, because it depends on MongoDB and the API being up first.
  webServer: undefined,
  metadata: { apiUrl: API },
});
