import { test, expect, type Locator, type Page } from '@playwright/test';

const KPI = /Ringkasan Keuangan Bulanan/;
const PENGINGAT = 'Pengingat Jatuh Tempo';

async function masukModePratinjau(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Buka Mode Pratinjau/i }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard Keuangan' })).toBeVisible();
}

async function jumlahKolom(locator: Locator): Promise<number> {
  const template = await locator.evaluate((el) => getComputedStyle(el).gridTemplateColumns);
  return template.split(' ').filter(Boolean).length;
}

test('mode pratinjau membuka dashboard tanpa galat runtime', async ({ page }) => {
  const galat: string[] = [];
  page.on('pageerror', (error) => galat.push(error.message));

  await masukModePratinjau(page);

  await expect(page.getByRole('region', { name: KPI })).toBeVisible();
  await expect(page.getByText(PENGINGAT)).toBeAttached();
  expect(galat).toEqual([]);
});

test('mulai 1024px: KPI empat kolom, grid dua belas kolom, pengingat sticky', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1024, 'khusus lebar desktop');
  await masukModePratinjau(page);

  expect(await jumlahKolom(page.getByRole('region', { name: KPI }))).toBe(4);

  const gridArusKas = page.locator('section.lg\\:grid-cols-12').first();
  expect(await jumlahKolom(gridArusKas)).toBe(12);

  const panelPengingat = page.locator('div.lg\\:sticky').filter({ hasText: PENGINGAT });
  await expect(panelPengingat).toHaveCSS('position', 'sticky');
  await expect(panelPengingat).toHaveCSS('top', '80px');

  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
});

test('di bawah 1024px: tab Ringkasan/Pengingat/Transaksi mengganti panel', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 1024, 'khusus lebar layar kecil');
  await masukModePratinjau(page);

  const tab = page.getByRole('navigation', { name: 'Bagian dashboard' });
  await expect(tab).toBeVisible();

  // Tab harus terjangkau tanpa menggulir: posisinya di atas KPI dan masih di layar pertama.
  const kotakTab = await tab.boundingBox();
  const kotakKpi = await page.getByRole('region', { name: KPI }).boundingBox();
  expect(kotakTab!.y).toBeLessThan(kotakKpi!.y);
  expect(kotakTab!.y + kotakTab!.height).toBeLessThan(page.viewportSize()!.height);

  expect(await jumlahKolom(page.getByRole('region', { name: KPI }))).toBe(1);

  const pengingat = page.getByText(PENGINGAT);
  await expect(pengingat).toBeHidden();

  // Nama aksesibel tombol Pengingat memuat badge "Ada pengingat terlambat", jadi dicocokkan longgar.
  await tab.getByRole('button', { name: /^Pengingat/ }).click();
  await expect(pengingat).toBeVisible();

  await tab.getByRole('button', { name: /^Transaksi/ }).click();
  await expect(page.getByText('Transaksi Arus Kas Terbaru')).toBeVisible();
});
