import { test, expect } from '@playwright/test';
import { bukaBagian, masukModePratinjau } from './helpers';

const NAMA_BULAN = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

test('terbitkan SPP bulan berjalan: semua taruna aktif terbit, yang sudah punya tidak dobel', async ({ page }) => {
  await masukModePratinjau(page);
  await bukaBagian(page, /^Iuran Taruna/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Iuran');

  const tombolTerbit = page.getByRole('button', { name: /^Terbitkan SPP / });
  await expect(tombolTerbit).toBeVisible();

  const sekarang = new Date();
  const labelBulan = `${NAMA_BULAN[sekarang.getMonth()]} ${sekarang.getFullYear()}`;

  // Daud Samuel Koa sudah punya SPP bulan berjalan di seed (inv-05, curM):
  // tepat satu baris sebelum penerbitan — dan harus tetap satu sesudahnya.
  await page.getByLabel('Cari taruna atau tagihan').fill('Daud Samuel Koa');
  const barisSppBulanIni = page
    .locator('tr, div.rounded-lg')
    .filter({ hasText: 'Daud Samuel Koa' })
    .filter({ hasText: 'SPP Bulanan Taruna' })
    .filter({ hasText: labelBulan })
    .filter({ visible: true });
  await expect(barisSppBulanIni).toHaveCount(1);

  await tombolTerbit.click();

  // Setelah terbit, setiap taruna aktif punya SPP bulan ini sehingga
  // tombolnya hilang (sppAlreadyIssued) — tidak ada klik kedua yang bisa dobel.
  await expect(page.getByRole('button', { name: /^Terbitkan SPP / })).toBeHidden();
  await expect(barisSppBulanIni).toHaveCount(1);
});
