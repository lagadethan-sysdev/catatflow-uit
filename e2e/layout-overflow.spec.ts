import { test, expect } from '@playwright/test';
import { bukaBagian, masukModePratinjau, tampak } from './helpers';

/**
 * Guard anti-meluber (horizontal overflow) — lahir dari insiden tablet 1024px:
 * tabel transaksi tampil di breakpoint `lg` padahal lebar konten nyata setelah
 * sidebar hanya ~654px, sehingga kolom nominal terpotong di tepi wrapper.
 *
 * Yang dikunci di sini, untuk semua lebar uji 320–1440:
 * 1. Tidak ada overflow horizontal tingkat dokumen (body/html) pada lebar apa pun.
 * 2. Pada lebar ≥1024, setiap tabel yang tampak harus MUAT PENUH di wrapper-nya
 *    (tidak perlu digeser) — di bawah 1024 tabel telur kartu dipakai, dan tabel
 *    yang memang digeser di layar kecil (Master Data) diizinkan bergeser.
 *
 * Ambang tabel↔kartu per tampilan harus dipilih dari lebar konten terukur,
 * bukan breakpoint viewport mentah. Lihat DESAIN.md §5.
 */
// 1600 disertakan karena satu tabel (Kelayakan Taruna, konten minimum 1212px)
// baru muat utuh di viewport selebar itu; lihat DESAIN.md §5.
const WIDTHS = [320, 390, 600, 768, 1024, 1280, 1440, 1600];

type Ukuran = {
  vw: number;
  docW: number;
  bodyW: number;
  wrapper: Array<{ sw: number; cw: number; head: string }>;
};

async function ukur(page: import('@playwright/test').Page): Promise<Ukuran> {
  return page.evaluate(() => {
    const wrappers: Array<{ sw: number; cw: number; head: string }> = [];
    for (const el of document.querySelectorAll('*')) {
      const s = getComputedStyle(el);
      if (s.overflowX !== 'auto' && s.overflowX !== 'scroll') continue;
      const h = el as HTMLElement;
      if (h.getBoundingClientRect().width === 0) continue;
      const t = h.querySelector('table');
      if (!t) continue;
      const head = (t.querySelector('thead')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
      wrappers.push({ sw: h.scrollWidth, cw: h.clientWidth, head });
    }
    return {
      vw: document.documentElement.clientWidth,
      docW: document.documentElement.scrollWidth,
      bodyW: document.body.scrollWidth,
      wrapper: wrappers,
    };
  });
}

test('layout tidak meluber di semua lebar dan bagian', async ({ page }) => {
  test.setTimeout(420_000);
  await masukModePratinjau(page);

  const violations: string[] = [];
  const periksa = (di: string, w: number, u: Ukuran) => {
    if (u.docW > u.vw + 1) violations.push(`${di} @${w}: html scrollWidth ${u.docW} > clientWidth ${u.vw}`);
    if (u.bodyW > u.vw + 1) violations.push(`${di} @${w}: body scrollWidth ${u.bodyW} > clientWidth ${u.vw}`);
    if (w >= 1024) {
      for (const wr of u.wrapper) {
        if (wr.sw > wr.cw + 1) {
          violations.push(`${di} @${w}: tabel "${wr.head}" harus digeser (scrollWidth ${wr.sw} > clientWidth ${wr.cw})`);
        }
      }
    }
  };

  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(350);

    await bukaBagian(page, /Dashboard/);
    await page.waitForTimeout(500);
    periksa('dashboard', w, await ukur(page));

    await bukaBagian(page, /Arus Kas/);
    await page.waitForTimeout(500);
    periksa('arus-kas/transaksi', w, await ukur(page));

    await tampak(page.getByRole('button', { name: /Buku Kas Umum/ })).click();
    await page.waitForTimeout(500);
    periksa('arus-kas/bku', w, await ukur(page));

    await tampak(page.getByRole('button', { name: /Buku Pembantu Bank/ })).click();
    await page.waitForTimeout(500);
    periksa('arus-kas/buku-bank', w, await ukur(page));

    await tampak(page.getByRole('button', { name: /Laporan Tahun Ajaran/ })).click();
    await page.waitForTimeout(600);
    periksa('arus-kas/laporan', w, await ukur(page));

    await bukaBagian(page, /Iuran Taruna/);
    await page.waitForTimeout(600);
    periksa('iuran/tagihan', w, await ukur(page));

    await tampak(page.getByRole('button', { name: /Kelayakan/ })).click();
    await page.waitForTimeout(600);
    periksa('iuran/kelayakan', w, await ukur(page));

    await tampak(page.getByRole('button', { name: /Saldo Titipan/ })).click();
    await page.waitForTimeout(600);
    periksa('iuran/titipan', w, await ukur(page));

    await bukaBagian(page, /Master Data/);
    await page.waitForTimeout(600);
    periksa('master-data/taruna', w, await ukur(page));

    await tampak(page.getByRole('button', { name: /Master Data Kelas/ })).click();
    await page.waitForTimeout(600);
    periksa('master-data/kelas', w, await ukur(page));

    await tampak(page.getByRole('button', { name: /Kompetensi Keahlian/ })).click();
    await page.waitForTimeout(600);
    periksa('master-data/kompetensi', w, await ukur(page));

    await bukaBagian(page, /Tutup Buku/);
    await page.waitForTimeout(600);
    periksa('tutup-buku', w, await ukur(page));

    await bukaBagian(page, /Histori/);
    await page.waitForTimeout(600);
    periksa('histori', w, await ukur(page));

    await bukaBagian(page, /Panjar/);
    await page.waitForTimeout(600);
    periksa('panjar', w, await ukur(page));

    await bukaBagian(page, /Anggaran/);
    await page.waitForTimeout(600);
    periksa('anggaran', w, await ukur(page));

    await bukaBagian(page, /Akun & Kategori/);
    await page.waitForTimeout(600);
    periksa('pengaturan', w, await ukur(page));
  }

  expect(violations, violations.join('\n')).toEqual([]);
});
