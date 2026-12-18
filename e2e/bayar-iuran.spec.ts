import { test, expect, type Locator, type Page } from '@playwright/test';
import { bukaBagian, masukModePratinjau, tampak } from './helpers';

const TOMBOL_BAYAR = /^Catat cicilan untuk /;

function angkaRupiah(teks: string): number {
  return Number(teks.replace(/[^\d]/g, ''));
}

function bacaSisa(teks: string): number {
  const cocok = /Sisa:\s*Rp\s*([\d.]+)/.exec(teks);
  expect(cocok, `baris sisa tidak ditemukan pada "${teks}"`).not.toBeNull();
  return angkaRupiah(cocok![1]);
}

/** KPI tunggakan di dashboard dipakai sebagai pembanding lintas halaman. */
async function tunggakanDashboard(page: Page): Promise<number> {
  const teks = await page.getByRole('button', { name: /Total Tunggakan Taruna/ }).innerText();
  return angkaRupiah(/Rp\s*[\d.]+/.exec(teks)![0]);
}

/** SPJ mewajibkan bukti; pembayaran uji ditandai "tanpa bukti" beserta alasannya. */
async function tandaiTanpaBukti(page: Page | Locator) {
  await page.getByLabel(/Tandai Tanpa Bukti/).check();
  await page.getByPlaceholder(/Alasan tanpa bukti/).fill('Tunai loket, kuitansi cetak menyusul');
}

async function bukaIuran(page: Page) {
  await bukaBagian(page, /^Iuran Taruna/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Iuran');
}

test('bayar iuran sebagian menurunkan sisa tagihan dan total tunggakan', async ({ page }) => {
  await masukModePratinjau(page);
  const tunggakanAwal = await tunggakanDashboard(page);

  await bukaIuran(page);
  await tampak(page.getByRole('button', { name: TOMBOL_BAYAR })).click();

  const dialog = page.getByRole('dialog');
  const sisaAwal = bacaSisa(await dialog.getByText(/Tagihan Bersih:/).innerText());
  expect(sisaAwal).toBeGreaterThan(1);

  const bayar = Math.floor(sisaAwal / 2);
  await dialog.getByLabel(/Nominal Pembayaran/).fill(String(bayar));
  await tandaiTanpaBukti(dialog);
  await dialog.getByRole('button', { name: 'Simpan Pembayaran' }).click();

  await expect(dialog.getByText('Pembayaran Berhasil Dicatat')).toBeVisible();
  // Teks status disimpan huruf kecil; kelas CSS yang membuatnya tampak kapital.
  await expect(dialog.getByText(/^cicilan$/i)).toBeVisible();
  await dialog.getByRole('button', { name: 'Selesai' }).click();

  // Uangnya harus benar-benar bergerak: tunggakan di dashboard turun tepat sebesar pembayaran.
  await bukaBagian(page, /^Dashboard/);
  expect(await tunggakanDashboard(page)).toBe(tunggakanAwal - bayar);
});

test('jaringan putus saat Bayar: tombol terkunci, setelah online pembayaran tercatat sekali', async ({ page, context }) => {
  await masukModePratinjau(page);
  const tunggakanAwal = await tunggakanDashboard(page);
  await bukaIuran(page);
  await tampak(page.getByRole('button', { name: TOMBOL_BAYAR })).click();

  const dialog = page.getByRole('dialog');
  const sisaAwal = bacaSisa(await dialog.getByText(/Tagihan Bersih:/).innerText());
  const bayar = Math.floor(sisaAwal / 2);
  await dialog.getByLabel(/Nominal Pembayaran/).fill(String(bayar));
  await tandaiTanpaBukti(dialog);

  // Putuskan jaringan PERSIS sebelum menekan Bayar. Di mode demo submit
  // selesai sinkron, jadi yang dikunci di sini adalah hasilnya: klik kedua
  // (panik) tidak boleh menjadi pembayaran kedua.
  await context.setOffline(true);
  const tombolSimpan = dialog.getByRole('button', { name: 'Simpan Pembayaran' });
  await tombolSimpan.click();
  await context.setOffline(false);
  const klikLagi = dialog.getByRole('button', { name: 'Simpan Pembayaran' });
  if (await klikLagi.isVisible().catch(() => false)) {
    await klikLagi.click();
  }
  await expect(dialog.getByText('Pembayaran Berhasil Dicatat')).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Selesai' }).click();

  await bukaBagian(page, /^Dashboard/);
  expect(await tunggakanDashboard(page)).toBe(tunggakanAwal - bayar);
});

test('nominal melebihi sisa tagihan ditolak tanpa mengubah status', async ({ page }) => {
  await masukModePratinjau(page);
  await bukaIuran(page);

  await tampak(page.getByRole('button', { name: TOMBOL_BAYAR })).click();

  const dialog = page.getByRole('dialog');
  const sisa = bacaSisa(await dialog.getByText(/Tagihan Bersih:/).innerText());
  await dialog.getByLabel(/Nominal Pembayaran/).fill(String(sisa + 100_000));
  await tandaiTanpaBukti(dialog);
  await dialog.getByRole('button', { name: 'Simpan Pembayaran' }).click();

  await expect(dialog.getByRole('alert')).toContainText('Nominal melebihi sisa tagihan');
  await expect(dialog.getByText('Pembayaran Berhasil Dicatat')).toBeHidden();
});

test('bayar cicilan kedua menambah ke sisa yang sama sampai lunas', async ({ page }) => {
  await masukModePratinjau(page);
  const tunggakanAwal = await tunggakanDashboard(page);
  await bukaIuran(page);
  const tombolPertama = tampak(page.getByRole('button', { name: TOMBOL_BAYAR }));
  const labelTombol = (await tombolPertama.getAttribute('aria-label')) ?? '';
  await tombolPertama.click();

  const dialog = page.getByRole('dialog');
  const sisaAwal = bacaSisa(await dialog.getByText(/Tagihan Bersih:/).innerText());
  const pertama = Math.floor(sisaAwal / 2);
  expect(pertama).toBeGreaterThan(0);
  // Nama dari dialog pertama dipakai menyaring daftar pada pembayaran kedua.
  const namaTaruna = (await dialog.locator('form div p').first().innerText()).trim();
  await dialog.getByLabel(/Nominal Pembayaran/).fill(String(pertama));
  await tandaiTanpaBukti(dialog);
  await dialog.getByRole('button', { name: 'Simpan Pembayaran' }).click();
  await expect(dialog.getByText('Pembayaran Berhasil Dicatat')).toBeVisible();
  await expect(dialog.getByText(/^cicilan$/i)).toBeVisible();
  await dialog.getByRole('button', { name: 'Selesai' }).click();

  // Buka lagi tagihan yang sama. Label tombol tidak memuat periode dan
  // urutan daftar menaruh belum_bayar di depan cicilan, jadi tombol
  // berlabel sama yang pertama BUKAN invoice ini lagi. Saring ke taruna
  // itu, lalu ambil baris/kartu yang terbayarnya persis cicilan pertama —
  // hanya invoice yang baru dicicil yang cocok.
  await bukaBagian(page, /^Iuran Taruna/);
  await page.getByLabel('Cari taruna atau tagihan').fill(namaTaruna);
  const ribuan = pertama.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const wadah = page
    .locator('tr, div.rounded-lg')
    .filter({ hasText: namaTaruna })
    .filter({ hasText: new RegExp(`Bayar:\\s*Rp\\s*${ribuan}`) });
  const tombolKedua = wadah.getByRole('button', { name: labelTombol });
  await tampak(tombolKedua).click();
  const dialogKedua = page.getByRole('dialog');
  const sisaKedua = bacaSisa(await dialogKedua.getByText(/Tagihan Bersih:/).innerText());
  expect(sisaKedua).toBe(sisaAwal - pertama);

  await dialogKedua.getByLabel(/Nominal Pembayaran/).fill(String(sisaKedua));
  await tandaiTanpaBukti(dialogKedua);
  await dialogKedua.getByRole('button', { name: 'Simpan Pembayaran' }).click();
  await expect(dialogKedua.getByText('Pembayaran Berhasil Dicatat')).toBeVisible();
  await expect(dialogKedua.getByText(/^lunas$/i)).toBeVisible();
  await dialogKedua.getByRole('button', { name: 'Selesai' }).click();

  // Total bergerak tepat sebesar tagihan awal — tidak ada tagihan tambahan.
  await bukaBagian(page, /^Dashboard/);
  expect(await tunggakanDashboard(page)).toBe(tunggakanAwal - sisaAwal);
});
