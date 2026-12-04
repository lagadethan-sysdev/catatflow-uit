import { SCHOOL_ID } from '../types/finance';
import {
  decryptGuardianPhone,
  encryptGuardianPhone,
  type EncryptedContactFields,
} from './contactCrypto';

/**
 * Kontak wali murid — koleksi terpisah dari `/cadets` (temuan K-2).
 *
 * K-2 dulu menghapus enkripsi klien karena kuncinya ikut ter-bundle dan bisa
 * dibaca siapa saja. Kini dua lapis dipakai bersamaan:
 *
 * 1. aturan Firestore membatasi baca `cadetContacts` untuk admin, bendahara,
 *    dan staf aktif; `auditor` ditolak;
 * 2. nomor disimpan sebagai ciphertext AES-GCM. Kunci 32 byte dibaca dari
 *    `VITE_CADET_CONTACT_KEY` (environment deployment), bukan dari source code.
 *
 * Batas jujur: kunci tetap dikirim ke browser saat build, jadi ini melindungi
 * data saat dibaca langsung dari konsol Firestore, bukan dari pengguna yang
 * berhasil mengekstrak bundle aplikasi. Enkripsi dengan secret server-only baru
 * mungkin bila proyek memiliki backend/Blaze.
 */
export const CADET_CONTACT_COLLECTION = 'cadetContacts';

export const MIN_GUARDIAN_PHONE_DIGITS = 8;
export const MAX_GUARDIAN_PHONE_DIGITS = 20;

export interface CadetContactPayload extends EncryptedContactFields {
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

/**
 * Bentuk dokumen kontak wali yang aman disimpan: tidak ada field `phone`
 * plaintext. `updatedAt` tetap diisi `serverTimestamp()` oleh pemanggil.
 */
export async function buildCadetContactDoc(
  phone: string,
  updatedBy: string
): Promise<CadetContactPayload> {
  const digits = normalizeGuardianPhone(phone);
  if (!isValidGuardianPhone(digits)) {
    throw new Error('Nomor wali harus 8–20 digit angka.');
  }
  return {
    ...(await encryptGuardianPhone(digits)),
    schoolId: SCHOOL_ID,
    updatedBy,
  };
}

/** Dekripsi dokumen Firestore untuk ditampilkan ke peran yang berhak. */
export async function readCadetContactPhone(
  data: Partial<CadetContactPayload> | undefined
): Promise<string> {
  if (!data?.phoneEnc || !data.phoneIv || !data.phoneAlg) return '';
  const phone = await decryptGuardianPhone({
    phoneEnc: String(data.phoneEnc),
    phoneIv: String(data.phoneIv),
    phoneAlg: String(data.phoneAlg) as EncryptedContactFields['phoneAlg'],
  });
  return isValidGuardianPhone(phone) ? phone : '';
}

/** Peran yang boleh melihat nomor wali. `auditor` sengaja tidak termasuk. */
export function canReadGuardianContacts(role: string): boolean {
  return role === 'admin' || role === 'bendahara' || role === 'staf';
}
