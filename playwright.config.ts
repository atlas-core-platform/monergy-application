import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './apps/customer-web/e2e',
  // These journeys need their respective owner-backed composition profiles.
  testIgnore: ['d11-persisted-reporting.spec.ts', 'onboarding.spec.ts'],
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4175',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : undefined,
    trace: 'retain-on-failure',
  },
  webServer: {
    // Do not reuse the normal Docker UAT server or an old dist directory.
    command:
      'pnpm --filter @monergy/customer-web exec vite build && pnpm --filter @monergy/customer-web preview --host 127.0.0.1 --port 4175 --strictPort',
    port: 4175,
    timeout: 180_000,
    reuseExistingServer: false,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
