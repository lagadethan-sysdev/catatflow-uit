import { defineConfig, devices } from '@playwright/test';

// Port terpisah dari `npm run dev` (3000) agar e2e tidak menabrak server dev yang sedang dipakai.
const PORT = 4321;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-1280', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'desktop-1024', use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 768 } } },
    { name: 'mobile-390', use: { ...devices['Pixel 5'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    // --bypass-lock: Vite 8 mengunci satu dev server per proyek; e2e tetap boleh jalan
    // walau `npm run dev` milik developer sedang hidup di port lain.
    command: `npm run dev -- --port ${PORT} --strictPort --bypass-lock`,
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
