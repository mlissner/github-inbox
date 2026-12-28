// The page in a real browser, against the app's real server: npm run test:page
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/page',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  outputDir: 'test-results',
  use: {
    browserName: 'chromium',
    viewport: { width: 1360, height: 820 },
    locale: 'en-US',
    timezoneId: 'America/New_York',
    trace: 'retain-on-failure',
  },
});
