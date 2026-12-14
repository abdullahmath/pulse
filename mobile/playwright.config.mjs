// End-to-end tests of the phone app's web layer, served from the built mobile/www (run `node build.mjs` first).
// Native parts (camera permission dialog, file storage, haptics, back button) are checked on Android, not here.
import { defineConfig, devices } from '@playwright/test';

const PORT = 5181;
export default defineConfig({
  testDir: 'e2e',
  timeout: 150_000,
  reporter: 'list',
  outputDir: 'e2e/.results',
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: { command: 'node ../serve.mjs', env: { PORT: String(PORT), ROOT: 'www' }, url: `http://localhost:${PORT}/`, reuseExistingServer: false },
  projects: [
    { name: 'android', use: { ...devices['Pixel 7'], launchOptions: { args: ['--use-fake-ui-for-media-stream'] } } },
    // iOS engine family. Playwright's WebKit on Windows has no camera API, so camera tests skip there.
    { name: 'iphone', use: { ...devices['iPhone 14'] } },
  ],
});
