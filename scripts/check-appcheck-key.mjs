import { existsSync, readFileSync } from 'node:fs';

/**
 * Guard build produksi (T-5): gagal keras bila site key App Check kosong.
 *
 * Tanpa guard ini, build dari checkout bersih (tanpa `.env.local`) akan
 * ter-deploy diam-diam TANPA App Check — `firebase.ts` sengaja berjalan
 * tanpa provider bila key kosong, dan tidak ada yang menyadarinya sampai
 * metrik konsol menunjukkan unknown-origin melonjak.
 *
 * Urutan sumber meniru `src/services/firebase.ts` + pemuatan env Vite:
 * env proses → .env.production.local → .env.production → .env.local → .env
 * → firebase-applet-config.json (`recaptchaSiteKey`).
 * Nilai key tidak pernah dicetak ke log.
 */

function readEnvFile(path) {
  if (!existsSync(path)) return null;
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^VITE_APPCHECK_SITE_KEY\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[1].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    return value.trim();
  }
  return null;
}

function resolveSiteKey() {
  // Sumber pertama yang TERDEFINISI menang — termasuk yang kosong.
  // Ini meniru presedensi Vite (env proses mengalahkan file .env):
  // melewati nilai kosong ke sumber berikutnya membuat guard lolos
  // padahal bundle tertanam kosong (jalur diam-diam tanpa App Check).
  const fromProcess = process.env.VITE_APPCHECK_SITE_KEY;
  if (fromProcess !== undefined) return { value: fromProcess.trim(), source: 'env proses' };
  for (const file of ['.env.production.local', '.env.production', '.env.local', '.env']) {
    const value = readEnvFile(file);
    if (value !== null) return { value: value.trim(), source: file };
  }
  try {
    const config = JSON.parse(readFileSync('firebase-applet-config.json', 'utf8'));
    const fromConfig = String(config.recaptchaSiteKey ?? '').trim();
    if (fromConfig) return { value: fromConfig, source: 'firebase-applet-config.json' };
  } catch {
    // Config tidak terbaca dianggap kosong — pesan gagal di bawah yang berbicara.
  }
  return { value: '', source: '' };
}

const { value, source } = resolveSiteKey();
if (!value) {
  console.error(
    'App Check guard FAILED: VITE_APPCHECK_SITE_KEY kosong di semua sumber ' +
      '(env proses, .env.production.local/.env.production/.env.local/.env, firebase-applet-config.json).\n' +
      'Build produksi dibatalkan agar tidak ter-deploy tanpa App Check secara diam-diam.\n' +
      'Isi key dari .env.example (Google Cloud Console → Fraud Defense → site key reCAPTCHA Enterprise), lalu build ulang.'
  );
  process.exit(1);
}

console.log(`App Check guard passed: site key terisi dari ${source}.`);
