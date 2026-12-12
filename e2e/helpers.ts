import { expect, type Locator, type Page } from '@playwright/test';

/** Masuk lewat tombol "Buka Mode Pratinjau" dan tunggu dashboard siap. */
export async function masukModePratinjau(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Buka Mode Pratinjau/i }).click();
  // Pada lebar < sm judul tampil ringkas ("Dashboard"), di desktop penuh.
  await expect(page.getByRole('heading', { level: 1, name: /Dashboard/ })).toBeVisible();
  // Bagian dashboard dimuat terpisah; tunggu KPI-nya muncul supaya pengukuran
  // lebar area konten tidak tertangkap saat masih memuat.
  await expect(page.getByRole('region', { name: 'Ringkasan Keuangan Bulanan' })).toBeVisible();
}

/** Buka satu bagian lewat sidebar; di layar kecil laci menu dibuka lebih dulu. */
export async function bukaBagian(page: Page, label: RegExp) {
  const tombolMenu = page.getByRole('button', { name: 'Buka menu navigasi' });
  if (await tombolMenu.isVisible()) await tombolMenu.click();
  await tampak(page.getByRole('button', { name: label })).click();
}

/**
 * Beberapa tombol dirender dua kali (tabel desktop + kartu mobile), jadi yang
 * dipakai selalu salinan yang benar-benar tampak di viewport aktif.
 */
export function tampak(locator: Locator): Locator {
  return locator.filter({ visible: true }).first();
}
