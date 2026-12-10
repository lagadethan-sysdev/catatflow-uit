import { test, expect, type Locator, type Page } from '@playwright/test';
import { masukModePratinjau } from './helpers';

const KPI = /Ringkasan Keuangan Bulanan/;
const PENGINGAT = 'Pengingat Jatuh Tempo';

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

/** Label sumbu tidak boleh saling menimpa, di lebar layar mana pun. */
async function labelSumbuBertumpuk(page: Page): Promise<boolean> {
  // Label sumbu X berada di layer zIndex tersendiri, bukan di dalam grup .recharts-xAxis.
  const kotak = await page
    .locator('.recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value')
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  return kotak.some((box, index) => index > 0 && box.x < kotak[index - 1].x + kotak[index - 1].width - 0.5);
}

const TICK_SUMBU = '.recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value';

test('label sumbu grafik arus kas tidak bertumpuk di lebar layar sempit', async ({ page }) => {
  await masukModePratinjau(page);

  for (const tab of ['6 Bulan Terakhir', 'Tahun Ajaran']) {
    await page.getByRole('button', { name: tab }).click();
    await expect(page.locator(TICK_SUMBU).first()).toBeVisible();
    expect(await labelSumbuBertumpuk(page), `label bertumpuk pada ${tab}`).toBe(false);
  }

  // Ponsel 320px adalah kasus terburuk: dua belas bulan di kolom selebar ~240px.
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => page.locator(TICK_SUMBU).count()).toBeLessThanOrEqual(7);
  expect(await labelSumbuBertumpuk(page), 'label bertumpuk pada 320px').toBe(false);
});
