import { test, expect } from '@playwright/test';
import { bukaBagian, masukModePratinjau } from './helpers';

test('tutup buku mengunci periode dan mematikan pencatatan transaksi', async ({ page }) => {
  await masukModePratinjau(page);
  await bukaBagian(page, /^Tutup Buku/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Tutup Buku');

  await page.getByRole('button', { name: 'Tutup Buku Periode Ini' }).click();

  // Periode kini resmi terkunci: tombol penutupan hilang dan statusnya berubah.
  await expect(page.getByText(/telah resmi ditutup/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tutup Buku Periode Ini' })).toHaveCount(0);

  // Kunci itu menyeberang ke Arus Kas: periode yang sama menolak pencatatan baru.
  await bukaBagian(page, /^Arus Kas/);
  await expect(page.getByText(/Sudah Tutup Buku \(Terkunci\)/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Catat Transaksi' })).toBeDisabled();
});
