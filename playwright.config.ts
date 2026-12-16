// SPDX-License-Identifier: GPL-2.0-only
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}/groove_mate/`,
    // Hermetic by default: service workers off. The PWA spec turns them back on.
    serviceWorkers: 'block',
    trace: 'on-first-retry',
  },
  // A production build served under the GitHub Pages path.
  webServer: {
    command: `npm run build && node tests/e2e/static-server.ts dist ${PORT} /groove_mate/`,
    url: `http://127.0.0.1:${PORT}/groove_mate/`,
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
      testMatch: /(smoke|library|playback|audio|recording|drift|setup|stage|files)\.spec\.ts/,
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      testMatch: /(smoke|library|playback|audio|recording|drift|setup|stage|files)\.spec\.ts/,
    },
  ],
});
