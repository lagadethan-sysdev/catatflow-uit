import { test, expect } from '@playwright/test';
import { bukaBagian, masukModePratinjau } from './helpers';

test('slider tab arus kas tidak tumpang tindih di lebar 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await masukModePratinjau(page);
  await bukaBagian(page, /Arus Kas/);

  const tabTahunAjaran = page.getByRole('button', { name: /Laporan Tahun Ajaran/ });
  await expect(page.getByRole('button', { name: /Transaksi & Koreksi/ })).toBeVisible();
  await expect(tabTahunAjaran).toBeVisible();

  const hasil = await page.evaluate(() => {
    const tombolAkhir = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Laporan Tahun Ajaran')
    );
    const wadah = tombolAkhir?.parentElement;
    if (!wadah) return null;
    const rects = [...wadah.querySelectorAll(':scope > button')].map((b) => {
      const r = b.getBoundingClientRect();
      return { nama: b.textContent?.trim() ?? '', x: r.x, y: r.y, w: r.width, h: r.height };
    });
    return {
      rects,
      overflowX: getComputedStyle(wadah).overflowX,
      scrollWidth: wadah.scrollWidth,
      clientWidth: wadah.clientWidth,
    };
  });

  expect(hasil).not.toBeNull();
  expect(hasil?.rects).toHaveLength(4);
  // Di 360px keempat label tidak muat sebaris: wadah wajib bisa digeser.
  expect(hasil?.overflowX).toBe('auto');
  expect(hasil?.scrollWidth).toBeGreaterThan(hasil?.clientWidth ?? 0);

  const tumpangTindih: string[] = [];
  const rects = hasil?.rects ?? [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (overlapX > 1 && overlapY > 1) tumpangTindih.push(`${a.nama} × ${b.nama}`);
    }
  }
  expect(tumpangTindih).toEqual([]);
});

test('tab Laporan Tahun Ajaran utuh tidak terpotong di lebar tablet', async ({ page }) => {
  await masukModePratinjau(page);
  await bukaBagian(page, /Arus Kas/);

  // Di 768px (tanpa sidebar) dan 1024px (konten nyata ±654px setelah sidebar)
  // keempat label sebaris (±691px) tidak muat: tab terakhir dulu terpotong
  // di tengah kata ("Laporan Tahun Aja"). Semua tab wajib utuh di dalam wadah.
  for (const w of [768, 1024]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.waitForTimeout(350);
    const hasil = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Laporan Tahun Ajaran')
      );
      const wadah = btn?.parentElement;
      if (!btn || !wadah) return null;
      const wr = wadah.getBoundingClientRect();
      return {
        wadahKanan: wr.right,
        wadahKiri: wr.left,
        tab: [...wadah.querySelectorAll(':scope > button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { nama: b.textContent?.trim() ?? '', kiri: r.left, kanan: r.right };
        }),
      };
    });
    expect(hasil, `wadah tab tidak ditemukan @${w}px`).not.toBeNull();
    for (const t of hasil?.tab ?? []) {
      expect(t.kanan, `"${t.nama}" terpotong kanan @${w}px`).toBeLessThanOrEqual((hasil?.wadahKanan ?? 0) + 1);
      expect(t.kiri, `"${t.nama}" terpotong kiri @${w}px`).toBeGreaterThanOrEqual((hasil?.wadahKiri ?? 0) - 1);
    }
  }
});
