import { SCHOOL_ID } from '../types/finance';

/**
 * TEMUAN K-2 — mengapa enkripsi klien dihapus dari berkas ini.
 *
 * Versi sebelumnya menurunkan kunci AES-256 dari konstanta tetap
 * `SMK-MARITIM-KUPANG:TREASURY-VAULT-2026` yang ikut ter-bundle ke browser.
 * Kunci hasil derivasinya:
 *
 *   f028707201dddd90320dba93cf7a677ddd5b8dd9923952471eabc00f8627da35
 *
 * Konstanta itu publik, jadi siapa pun yang dapat membaca koleksi Firestore —
 * termasuk peran `auditor` — juga dapat mendekripsinya. Ditambah lagi ada
 * fallback `enc:v1:b64:` yang hanya base64 dari plaintext. Keduanya memberi
 * rasa aman palsu, sehingga seluruh skema itu dibuang, bukan diperbaiki.
 *
 * Penggantinya bukan kripto klien, melainkan pemisahan data: nomor wali murid
 * kini hidup di koleksi `cadetContacts` yang aturan Firestore-nya menolak
 * peran `auditor` (lihat `src/services/cadetContacts.ts` dan `firestore.rules`).
 * Enkripsi at-rest yang sesungguhnya hanya bisa dilakukan di server dengan
 * secret yang tidak pernah menyentuh browser (Cloud Function + Blaze), dan itu
 * belum tersedia untuk proyek ini.
 */

function getSubtle(): SubtleCrypto | null {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    return globalThis.crypto.subtle;
  }
  return null;
}

/**
 * Masks a phone number for secondary/audit tables (e.g. 0812••••8910).
 */
export function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return '••••••';
  return `${digits.slice(0, 4)}••••${digits.slice(-4)}`;
}

/**
 * Computes a deterministic SHA-256 hex digest over financial record fields
 * to guarantee tamper-evident internal audit integrity.
 *
 * Catatan: ini adalah checksum deterministik, bukan tanda tangan. Lihat temuan
 * K-4 — nilainya bisa dihitung ulang oleh siapa pun yang dapat menulis, sehingga
 * belum ada fungsi verifikasi yang menjadikannya benar-benar tamper-evident.
 */
export async function computeIntegrityHash(fields: Record<string, string | number | boolean>): Promise<string> {
  const canonical = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${String(fields[k])}`)
    .join('|');
  const subtle = getSubtle();
  // Gagal-tertutup: hash 32-bit lama hanya memberi rasa aman palsu dan membuat
  // rantai audit tidak pernah terbentuk. Tanpa Web Crypto, lebih baik menolak
  // menulis daripada menandai data sebagai terverifikasi padahal tidak.
  if (!subtle) {
    throw new Error(
      'Web Crypto (crypto.subtle) tidak tersedia. Buka aplikasi lewat HTTPS atau localhost agar hash integritas dapat dihitung.'
    );
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`${SCHOOL_ID}|${canonical}`));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
