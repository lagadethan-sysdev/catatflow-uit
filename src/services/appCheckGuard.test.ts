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
