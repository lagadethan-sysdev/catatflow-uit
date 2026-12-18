import { test, expect } from '@playwright/test';
import { bukaBagian, masukModePratinjau, tampak } from './helpers';

const NAMA_BULAN = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

/** Label bulan yang digeser n bulan dari bulan berjalan (pola shiftMonth di seed). */
function labelBulanGeser(n: number): string {
  const d = new Date();
  const t = new Date(d.getFullYear(), d.getMonth() - n, 1);
  return `${NAMA_BULAN[t.getMonth()]} ${t.getFullYear()}`;
}

test('tunggakan > 3 bulan masuk prioritas dan rincian per taruna terurut tertua dulu', async ({ page }) => {
  await masukModePratinjau(page);
  await bukaBagian(page, /^Iuran Taruna/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Iuran');

  // Kartu prioritas: jumlah tagihan >3 bulan menurut ringkasan umur tunggakan.
  const kartuPrioritas = page.getByRole('button', { name: /Tunggakan > 3 Bulan/ });
  await expect(kartuPrioritas).toContainText('Prioritas penagihan wali murid');
  const jumlahPrioritas = Number(/(\d+) tagihan/.exec(await kartuPrioritas.innerText())![1]);
  expect(jumlahPrioritas).toBeGreaterThan(0);

  await kartuPrioritas.click();
  await expect(page.getByText('Filter aktif — klik untuk tampilkan semua')).toBeVisible();

  // Daftar tersaring persis sebanyak isi kartu prioritas: satu baris/kartu
  // per tagihan >3 bulan (label umurnya memuat "> 3 Bulan").
  const wadahPrioritas = page
    .locator('tr, div.rounded-lg')
    .filter({ hasText: '> 3 Bulan' })
    .filter({ visible: true });
  await expect(wadahPrioritas).toHaveCount(jumlahPrioritas);

  // Daud Samuel Koa menunggak SPP prev4 (inv-09 di seed) — masuk daftar prioritas.
  const wadahDaud = page
    .locator('tr, div.rounded-lg')
    .filter({ hasText: 'Daud Samuel Koa' })
    .filter({ hasText: '> 3 Bulan' })
    .filter({ visible: true });
  await expect(wadahDaud.first()).toBeVisible();
  await tampak(wadahDaud.first().getByRole('button', { name: 'Daud Samuel Koa', exact: true })).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: /Kartu Pembayaran Taruna — Daud Samuel Koa/ })).toBeVisible();
  await expect(tampak(dialog.getByText(/> 3 Bulan/))).toBeVisible();

  // Rincian kewajiban terurut tertua dulu: SPP prev4, prev1, lalu bulan berjalan.
  // Kontainer berperingkat-dengan-tepat-satu-label-bulan = baris/kartu tagihan;
  // pembungkus tabel (memuat semua periode) tersaring keluar oleh hitungan itu.
  const polaBulan = new RegExp(`(${NAMA_BULAN.join('|')}) \\d{4}`, 'g');
  const wadahSpp = dialog
    .locator('tr, div.rounded-lg')
    .filter({ hasText: 'SPP Bulanan Taruna' })
    .filter({ visible: true });
  const urutan: string[] = [];
  for (const teks of await wadahSpp.allInnerTexts()) {
    const label = teks.match(polaBulan) ?? [];
    if (label.length === 1) urutan.push(label[0]);
  }
  expect(urutan).toEqual([labelBulanGeser(4), labelBulanGeser(1), labelBulanGeser(0)]);
});
