import { Timestamp } from 'firebase/firestore';

/**
 * Konstanta dan helper tanpa state milik FinanceContext.
 * Dipindah dari FinanceContext.tsx (slice refactor pertama); nama ekspor dan
 * perilaku dijaga identik agar pemanggil lama tidak berubah.
 */

// v9: field taruna nis -> nisn (10 digit). Data demo v8 lama tidak punya
// `nisn`; naikkan versi agar demo dibangun ulang dari seed terbaru.
export const DEMO_STORAGE_KEY = 'sikeu_maritim_kupang_demo_v9';
export const DEMO_STORAGE_ERROR =
  'Data demo gagal disimpan di browser (penyimpanan penuh atau diblokir). Perubahan tetap ada selama tab ini terbuka; ekspor data penting sebelum menutup tab.';

export function toIsoString(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

export function makeDocId(prefix: string): string {
  // crypto.randomUUID: acak kuat tersedia di konteks aman (https/localhost).
  const rand = crypto.randomUUID().replaceAll('-', '').slice(0, 6);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}
