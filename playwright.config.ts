import { defineConfig, devices } from '@playwright/test';

// Port terpisah dari `npm run dev` (3000) agar e2e tidak menabrak server dev yang sedang dipakai.
const PORT = 4321;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  // Enam browser sekaligus sempat membuat klik pertama di halaman login
  // menunggu lama. Tiga worker masih cepat, tapi tidak menyendatkan server.
  workers: 3,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    actionTimeout: 15_000,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-1280', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'desktop-1024', use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 768 } } },
    { name: 'mobile-390', use: { ...devices['Pixel 5'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    // Hasil build disajikan `vite preview`, bukan dev server: tidak ada kompilasi
    // modul saat halaman pertama dibuka, jadi hasilnya deterministik dan yang
    // diuji adalah bundel yang benar-benar dikirim ke pengguna.
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: BASE_URL,
    // Selalu bangun ulang: server lama di port ini bisa menyajikan dist basi.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
