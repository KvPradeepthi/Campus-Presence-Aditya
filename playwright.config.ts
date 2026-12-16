import { defineConfig, devices } from '@playwright/test';

// Smoke & journey tests:
// - Set PLAYWRIGHT_BASE_URL to test a running deployment.
// - Otherwise Playwright launches Vite dev server locally with placeholder Supabase env vars.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: 'npx vite --port 5173',
        url: 'http://localhost:5173',
        reuseExistingServer: !process.env.CI,
        env: {
          VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL || 'https://mock-project.supabase.co',
          VITE_SUPABASE_PUBLISHABLE_KEY: process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_mock_key',
        },
      },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...(process.env.CI ? {} : { channel: 'chrome' }) } },
    { name: 'mobile', use: { ...devices['Pixel 7'], ...(process.env.CI ? {} : { channel: 'chrome' }) } },
  ],
});
