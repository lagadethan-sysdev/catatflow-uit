/**
 * Kebijakan idempotensi pembayaran — fungsi murni tanpa Firestore.
 *
 * Modul ini dipisah dari `useInvoiceMutations` supaya logika inti retry
 * (kunci → dokumen → keputusan replay) bisa DIUJI PERILAKU langsung, bukan
 * lewat pemeriksaan teks sumber. Guard test cukup memastikan wiring
 * (ketiga alur memanggil dua fungsi ini); keputusannya diuji di sini.
 *
 * Tiga alur memakai pola yang sama: cicilan (invoiceId), multi (cadetId),
 * refund (cadetId + type) — bedanya hanya daftar field yang dipakai
 * mencocokkan.
 */

/**
 * Turunkan kunci idempotensi: kunci eksplisit menang bila ada; kalau kosong
 * pakai fallback dari pemanggil (tagihan + saldo saat ini — berubah setelah
 * pembayaran tercatat, sehingga cicilan berikutnya tetap unik).
 *
 * Karakter di luar `[a-zA-Z0-9_-]` dibuang agar aman jadi id dokumen,
 * panjang dibatasi 100 agar id tetap wajar.
 */
export function deriveIdempotencyKey(
  explicitKey: string | undefined,
  fallback: string
): string {
  return (explicitKey?.trim() || fallback)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 100);
}

/**
 * Keputusan replay terhadap dokumen kas yang sudah ada:
 * - `'new'`     — dokumen belum ada, tulis seperti biasa;
 * - `'replay'`  — sudah ada dan cocok dengan pembayaran yang sama → jangan
 *                 diproses ulang, kembalikan hasil komitmen sebelumnya;
 * - `'conflict'` — sudah ada tapi isinya pembayaran berbeda → SERANGKAIAN
 *                 SALAH, wajib gagal (melempar), jangan menyentuh dua kas.
 */
export type ReplayDecision = 'new' | 'replay' | 'conflict';

export function decideIdempotentReplay(
  existingData: Record<string, unknown> | undefined,
  expected: Record<string, unknown>
): ReplayDecision {
  if (!existingData) return 'new';
  for (const [field, value] of Object.entries(expected)) {
    if (existingData[field] !== value) return 'conflict';
  }
  return 'replay';
}