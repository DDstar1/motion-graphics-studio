import { defineConfig, devices } from '@playwright/test';

// Browser tests against a running app. Locally this reuses `npm run dev` on
// port 3000 (or starts it); set PLAYWRIGHT_BASE_URL to test a deployment.
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { baseURL },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    command: 'npm run dev', url: baseURL, reuseExistingServer: true, timeout: 180_000,
  },
});
