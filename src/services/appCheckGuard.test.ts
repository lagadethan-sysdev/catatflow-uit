import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]services[\\/]appCheckGuard\.test\.ts$/, '');
const source = readFileSync(`${root}/src/services/firebase.ts`, 'utf8');
const envExample = readFileSync(`${root}/.env.example`, 'utf8');

test('T-5: App Check diinisialisasi sebelum Auth dan Firestore', () => {
  assert.match(source, /initializeAppCheck/);
  assert.match(source, /ReCaptchaEnterpriseProvider/);
  const init = source.indexOf('initializeAppCheck(firebaseApp');
  const auth = source.indexOf('getAuth(firebaseApp)');
  const firestore = source.indexOf('initializeFirestore(firebaseApp');
  assert.ok(init > -1 && auth > -1 && firestore > -1);
  assert.ok(init < auth, 'App Check harus aktif sebelum getAuth()');
  assert.ok(init < firestore, 'App Check harus aktif sebelum initializeFirestore()');
});

test('T-5: token di-refresh otomatis dan tidak ada provider dengan key kosong', () => {
  assert.match(source, /isTokenAutoRefreshEnabled: true/);
  assert.match(source, /isAppCheckConfigured = appCheckSiteKey\.length > 0/);
  assert.match(source, /\?\s*initializeAppCheck\(/);
  assert.match(source, /:\s*null/);
});

test('T-5: site key bisa diisi lewat env atau config, dan contohnya tersedia', () => {
  assert.match(source, /VITE_APPCHECK_SITE_KEY/);
  assert.match(source, /firebaseConfig\.recaptchaSiteKey/);
  assert.match(envExample, /VITE_APPCHECK_SITE_KEY/);
});

test('T-5: App Check tidak diinisialisasi di build pengembangan', () => {
  assert.match(source, /import\.meta\.env\.DEV/);
  assert.match(source, /appCheckEnabled = !import\.meta\.env\.DEV && isAppCheckConfigured/);
});

test('T-5: build produksi gagal keras bila site key App Check kosong', () => {
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8')) as { scripts: Record<string, string> };
  const build = pkg.scripts.build ?? '';
  const guardAt = build.indexOf('scripts/check-appcheck-key.mjs');
  const viteAt = build.indexOf('vite build');
  assert.ok(guardAt > -1, 'Skrip build wajib menjalankan scripts/check-appcheck-key.mjs.');
  assert.ok(viteAt > -1 && guardAt < viteAt, 'Guard App Check wajib berjalan sebelum vite build (gagal cepat).');
  const guard = readFileSync(`${root}/scripts/check-appcheck-key.mjs`, 'utf8');
  assert.match(guard, /VITE_APPCHECK_SITE_KEY/, 'Guard wajib memeriksa sumber env yang sama dengan firebase.ts.');
  assert.match(guard, /recaptchaSiteKey/, 'Guard wajib memeriksa fallback firebase-applet-config.json.');
  assert.match(guard, /process\.exit\(1\)/, 'Guard wajib menggagalkan build bila key kosong.');
  // Presedensi: sumber pertama yang TERDEFINISI menang (termasuk kosong),
  // meniru Vite — melewati env kosong ke .env.local membuat guard lolos
  // padahal bundle tertanam kosong.
  assert.match(guard, /process\.env\.VITE_APPCHECK_SITE_KEY !== undefined|fromProcess !== undefined/, 'Guard wajib berhenti di env proses yang terdefinisi walau kosong.');
  assert.match(guard, /value !== null/, 'Guard wajib berhenti di file .env pertama yang terdefinisi walau kosong.');
});
