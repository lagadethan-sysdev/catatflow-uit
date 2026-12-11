import { Timestamp } from 'firebase/firestore';

/**
 * Konstanta dan helper tanpa state milik FinanceContext.
 * Dipindah dari FinanceContext.tsx (slice refactor pertama); nama ekspor dan
 * perilaku dijaga identik agar pemanggil lama tidak berubah.
 */

export const DEMO_STORAGE_KEY = 'sikeu_maritim_kupang_demo_v8';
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
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}
