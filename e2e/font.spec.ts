import { test, expect } from '@playwright/test';
import { masukModePratinjau } from './helpers';

/**
 * Tipografi adalah bagian dari akurasi pelaporan: nominal harus rata kolom.
 * Uji ini menjaga tiga hal sekaligus — font dilayani dari server sendiri,
 * Plus Jakarta Sans benar-benar terpakai, dan semua angka bersifat tabular.
 */
test('font dilayani sendiri dan semua angka tabular', async ({ page }) => {
  const keGoogleFonts: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
      keGoogleFonts.push(url);
    }
  });

  await masukModePratinjau(page);
  await page.waitForTimeout(800);

  const hasil = await page.evaluate(async () => {
    await document.fonts.ready;
    await document.fonts.load('400 16px "Plus Jakarta Sans"', 'Rp 12.500.000');
    await document.fonts.load('400 16px "IBM Plex Mono"', '000-220-4811');

    const lebar = (teks: string, gaya: Partial<CSSStyleDeclaration>) => {
      const el = document.createElement('span');
      el.textContent = teks;
      el.style.cssText = 'position:absolute;left:-9999px;top:-9999px;font-size:100px;white-space:pre;';
      Object.assign(el.style, gaya);
      document.body.appendChild(el);
      const w = el.getBoundingClientRect().width;
      el.remove();
      return w;
    };

    const pjs = { fontFamily: '"Plus Jakarta Sans"' };
    const sistem = { fontFamily: 'system-ui' };

    const statusPjs = [...document.fonts].find((f) => f.family === 'Plus Jakarta Sans')?.status ?? 'tidak-ada';
    const statusPlex = [...document.fonts].find((f) => f.family === 'IBM Plex Mono')?.status ?? 'tidak-ada';

    return {
      statusPjs,
      statusPlex,
      pjsBerbedaDariSistem: lebar('Rp 1.250.000', pjs) !== lebar('Rp 1.250.000', sistem),
      // Tabular berarti semua digit lebarnya sama: kolom nominal bisa rata.
      digitRata: lebar('11111', pjs) === lebar('99999', pjs) && lebar('00000', pjs) === lebar('11111', pjs),
      varianBody: getComputedStyle(document.body).fontVariantNumeric,
      fontBody: getComputedStyle(document.body).fontFamily,
      nominalMemakaiKelas: await (async () => {
        const el = document.querySelector('.num-amount');
        if (!el) return false;
        return getComputedStyle(el).fontVariantNumeric.includes('tabular-nums');
      })(),
    };
  });

  console.log('TIPOGRAFI ' + JSON.stringify(hasil));
  expect(keGoogleFonts).toEqual([]);
  expect(hasil.statusPjs).toBe('loaded');
  expect(hasil.statusPlex).toBe('loaded');
  expect(hasil.pjsBerbedaDariSistem).toBe(true);
  expect(hasil.digitRata).toBe(true);
  expect(hasil.varianBody).toContain('tabular-nums');
  expect(hasil.nominalMemakaiKelas).toBe(true);
});
