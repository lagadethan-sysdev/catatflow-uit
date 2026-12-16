import { test, expect, type Locator, type Page } from '@playwright/test';
import { bukaBagian, masukModePratinjau } from './helpers';

const KPI = /Ringkasan Keuangan Bulanan/;
const PENGINGAT = 'Pengingat';

async function jumlahKolom(locator: Locator): Promise<number> {
  const template = await locator.evaluate((el) => getComputedStyle(el).gridTemplateColumns);
  return template.split(' ').filter(Boolean).length;
}

test('mode pratinjau membuka dashboard tanpa galat runtime', async ({ page }) => {
  const galat: string[] = [];
  page.on('pageerror', (error) => galat.push(error.message));

  await masukModePratinjau(page);

  await expect(page.getByRole('region', { name: KPI })).toBeVisible();
  await expect(page.getByRole('heading', { name: PENGINGAT, exact: true, includeHidden: true })).toBeAttached();
  expect(galat).toEqual([]);
});

/** Lebar area konten dashboard, bukan lebar layar: sidebar memakan 256px. */
async function lebarKonten(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.querySelector('[class*="space-y-8"]');
    return root instanceof HTMLElement ? root.clientWidth : 0;
  });
}

test('header tanpa tulisan kecil breadcrumb di semua bagian', async ({ page }) => {
  await masukModePratinjau(page);
  const header = page.locator('header');
  const KECIL = /SMK Maritim Nusantara Kupang \//;
  // Dashboard adalah acuan bersihnya: tidak ada tulisan kecil di header.
  await expect(header.getByText(KECIL)).toHaveCount(0);
  for (const label of [/Arus Kas/, /Iuran Taruna/, /Master Data/, /Panjar/]) {
    await bukaBagian(page, label);
    await page.waitForTimeout(300);
    await expect(header.getByText(KECIL), `tulisan kecil muncul di header ${label}`).toHaveCount(0);
    await expect(header.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('layout mengikuti lebar area konten, bukan lebar layar', async ({ page }) => {
  await masukModePratinjau(page);

  const lebar = await lebarKonten(page);
  const kolomKpi = await jumlahKolom(page.getByRole('region', { name: KPI }));

  // Konten < 620px: satu kolom. 620-900px: dua kolom. Di atas 900px: empat kolom;
  // panel bawah selalu satu kolom penuh (grid dua belas kolom sudah tidak dipakai).
  if (lebar < 620) expect(kolomKpi).toBe(1);
  else if (lebar < 900) expect(kolomKpi).toBe(2);
  else expect(kolomKpi).toBe(4);

  const luapan = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(luapan).toBeLessThanOrEqual(1);
});

test('area konten lebar: grafik, pengingat, transaksi, kelayakan selebar area konten', async ({ page }) => {
  await masukModePratinjau(page);
  test.skip((await lebarKonten(page)) < 900, 'khusus area konten lebar');

  /** Panel = div ber-ancestor terdekat yang ber-kanvas putih. */
  const panel = (judul: string) =>
    page
      .getByRole('heading', { name: judul, exact: true })
      .locator('xpath=ancestor::div[contains(@class,"bg-white")][1]');

  // Di setiap lebar layar, keempat panel harus sama lebarnya dengan strip KPI
  // (yang menempel penuh pada area konten) — bukan tersisa kolom mati di sampingnya.
  for (const lebarLayar of [900, 1100, 1280, 1440]) {
    await page.setViewportSize({ width: lebarLayar, height: 900 });
    const lebarKpi = (await page.getByRole('region', { name: KPI }).boundingBox())!.width;
    for (const judul of ['Tren Arus Kas 6 Bulan Terakhir', 'Pengingat', 'Transaksi Arus Kas Terbaru', 'Kelayakan Akademik']) {
      const kotak = await panel(judul).boundingBox();
      expect(kotak, `panel ${judul} @${lebarLayar}`).not.toBeNull();
      expect(Math.abs(kotak!.width - lebarKpi), `panel ${judul} @${lebarLayar}`).toBeLessThanOrEqual(2);
    }
  }
});

test('tautan Laporan Tahun Ajaran tidak ada di dashboard, navigasi Arus Kas mendarat di transaksi', async ({ page }) => {
  await masukModePratinjau(page);

  // Tautan Laporan TA dihapus dari dashboard atas permintaan — jangan muncul lagi.
  await expect(page.getByRole('button', { name: 'Laporan Tahun Ajaran' })).toHaveCount(0);

  // Masuk Arus Kas dari sidebar harus membuka daftar transaksi, bukan tab laporan.
  await bukaBagian(page, /Arus Kas & BKU/);
  await expect(page.getByRole('button', { name: /^Transaksi & Koreksi/ }).first()).toBeVisible();
});

test('area konten sempit: tab Ringkasan/Pengingat/Transaksi mengganti panel', async ({ page }) => {
  await masukModePratinjau(page);
  test.skip((await lebarKonten(page)) >= 620, 'khusus area konten sempit');

  const tab = page.getByRole('navigation', { name: 'Bagian dashboard' });
  await expect(tab).toBeVisible();

  // Tab harus terjangkau tanpa menggulir: posisinya di atas KPI dan masih di layar pertama.
  const kotakTab = await tab.boundingBox();
  const kotakKpi = await page.getByRole('region', { name: KPI }).boundingBox();
  expect(kotakTab!.y).toBeLessThan(kotakKpi!.y);
  expect(kotakTab!.y + kotakTab!.height).toBeLessThan(page.viewportSize()!.height);

  expect(await jumlahKolom(page.getByRole('region', { name: KPI }))).toBe(1);

  const pengingat = page.getByRole('heading', { name: PENGINGAT, exact: true });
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
    await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.locator(TICK_SUMBU).first()).toBeVisible();
    expect(await labelSumbuBertumpuk(page), `label bertumpuk pada ${tab}`).toBe(false);
  }

  // Ponsel 320px adalah kasus terburuk: dua belas bulan di kolom selebar ~240px.
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => page.locator(TICK_SUMBU).count()).toBeLessThanOrEqual(7);
  expect(await labelSumbuBertumpuk(page), 'label bertumpuk pada 320px').toBe(false);
});
