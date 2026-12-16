import { defineConfig, devices } from '@playwright/test';

const PORT = 5179;
const chromiumArgs = { launchOptions: { args: ['--use-fake-ui-for-media-stream'] } };
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  reporter: 'list',
  outputDir: 'e2e/.results',
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: { command: 'node serve.mjs', env: { PORT: String(PORT), ROOT: process.env.ROOT ?? '' }, url: `http://localhost:${PORT}/`, reuseExistingServer: false },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...chromiumArgs, viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], ...chromiumArgs } },
    // Safari's engine at iPhone size: layout only (Playwright WebKit on Windows has no camera API).
    { name: 'iphone', use: { ...devices['iPhone 13'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } } },
    // Firefox is opt-in: on this Windows machine its unsigned build is blocked from starting (spawn UNKNOWN).
    ...(process.env.E2E_FIREFOX ? [{ name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } } }] : []),
  ],
});
