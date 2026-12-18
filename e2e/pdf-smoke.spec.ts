import { test, expect } from '@playwright/test';
import { bukaBagian, masukModePratinjau, tampak } from './helpers';

/**
 * Smoke test unduhan PDF (finding #13 audit): seluruh jalur cetak uang di
 * `pdfReports.ts` tidak punya unit test; smoke ini membuktikan tombol
 * cetak benar-benar menghasilkan unduhan `.pdf` di mode demo — bukan
 * diam-diam gagal di konsol.
 */
test('tombol Cetak Rekap PDF menghasilkan unduhan pdf', async ({ page }) => {
  await masukModePratinjau(page);
  await bukaBagian(page, /Arus Kas/);

  const unduhan = page.waitForEvent('download', { timeout: 20_000 });
  await tampak(page.getByRole('button', { name: /Cetak Rekap PDF/ })).click();
  const download = await unduhan;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
});

test('tab BKU: tombol Cetak BKU PDF juga menghasilkan unduhan', async ({ page }) => {
  await masukModePratinjau(page);
  await bukaBagian(page, /Arus Kas/);
  await tampak(page.getByRole('button', { name: /Buku Kas Umum/ })).click();

  const unduhan = page.waitForEvent('download', { timeout: 20_000 });
  await tampak(page.getByRole('button', { name: /Cetak BKU PDF/ })).click();
  const download = await unduhan;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
});
