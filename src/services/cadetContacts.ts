import { SCHOOL_ID } from '../types/finance';

/**
 * Kontak wali murid — koleksi terpisah dari `/cadets` (temuan K-2).
 *
 * Nama wali murid tidak disimpan di dokumen `cadets`. Nomor WA hidup di
 * koleksi `cadetContacts/{cadetId}` yang aturan Firestore-nya hanya mengizinkan
 * Admin/Bendahara/Staf membaca, sedangkan `auditor` ditolak.
 *
 * Enkripsi sisi klien sengaja dihapus (temuan K-5): kunci AES yang disimpan di
 * `VITE_CADET_CONTACT_KEY` ikut ter-bundle ke browser siapa pun, jadi ia tidak
 * bisa menjadi sekret. Tanpa backend, perlindungan nyata adalah aturan
 * Firestore — bukan kripto klien. Enkripsi at-rest yang sesungguhnya hanya
 * mungkin di server dengan secret yang tidak pernah menyentuh browser.
 */
export const CADET_CONTACT_COLLECTION = 'cadetContacts';

export const MIN_GUARDIAN_PHONE_DIGITS = 8;
export const MAX_GUARDIAN_PHONE_DIGITS = 20;

export interface CadetContactPayload {
  phone: string;
  schoolId: string;
  updatedBy: string;
}

/** Membuang semua karakter non-digit; nomor Indonesia tidak butuh tanda '+'. */
export function normalizeGuardianPhone(raw: string): string {
  return (raw ?? '').replace(/\D/g, '').slice(0, MAX_GUARDIAN_PHONE_DIGITS);
}

export function isValidGuardianPhone(phone: string): boolean {
  return new RegExp(`^[0-9]{${MIN_GUARDIAN_PHONE_DIGITS},${MAX_GUARDIAN_PHONE_DIGITS}}$`).test(phone);
}

export function cadetContactRefPath(cadetId: string): string {
  return `${CADET_CONTACT_COLLECTION}/${cadetId}`;
}

/** Bentuk dokumen kontak wali yang disimpan. `updatedAt` diisi `serverTimestamp()` oleh pemanggil. */
export function buildCadetContactDoc(phone: string, updatedBy: string): CadetContactPayload {
  const digits = normalizeGuardianPhone(phone);
  if (!isValidGuardianPhone(digits)) {
    throw new Error('Nomor wali harus 8–20 digit angka.');
  }
  return {
    phone: digits,
    schoolId: SCHOOL_ID,
    updatedBy,
  };
}

/** Membaca nomor dari dokumen plaintext. */
export function readCadetContactPhone(
  data: Partial<CadetContactPayload> | undefined
): string {
  if (!data?.phone) return '';
  return isValidGuardianPhone(String(data.phone)) ? String(data.phone) : '';
}

/** Peran yang boleh melihat nomor wali. `auditor` sengaja tidak termasuk. */
export function canReadGuardianContacts(role: string): boolean {
  return role === 'admin' || role === 'bendahara' || role === 'staf';
}
