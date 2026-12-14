import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { SCHOOL_ID } from '../types/finance';
import { formatReferenceNo, referenceCounterId } from '../utils/financeRules';

export { formatReferenceNo, referenceCounterId };

/**
 * Nomor referensi diambil dari dokumen counter server per prefix + bulan,
 * di dalam transaksi kecil terpisah dari commit utama.
 *
 * Kenapa bukan `nextReferenceNo` (hitungan dari snapshot klien): dua staf di
 * dua peramban bisa mencatat nomor yang sama bila keduanya menghitung
 * max dari snapshot yang sama — dua penulisan bersamaan dalam bulan yang sama
 * menghasilkan nomor identik. Dokumen counter di server serialisasikan
 * lewat transaksi Firestore, sehingga dua pemohon mendapat nomor berbeda.
 *
 * Nomor yang terbuang (commit utama gagal setelahnya) tidak didaur ulang:
 * kuitansi tidak mengharuskan berurutan tanpa jeda, dan audit memang mensyaratkan
 * nomor lama tidak dipakai ulang.
 */
export const REFERENCE_COUNTER_COLLECTION = 'counters';

/**
 * Terima nomor referensi baru untuk prefix + bulan dari dokumen counter server.
 * Dipanggil khusus jalur cloud; jalur demo memakai `nextReferenceNo` dari
 * snapshot klien (demo tidak tersimpan di server).
 */
export async function claimReferenceNo(
  prefix: string,
  periodMonth: string
): Promise<string> {
  const id = referenceCounterId(prefix, periodMonth);
  const seq = await runTransaction(db, async (transaction) => {
    const ref = doc(db, REFERENCE_COUNTER_COLLECTION, id);
    const snap = await transaction.get(ref);
    const current = snap.exists() ? Number(snap.data()?.seq ?? 0) : 0;
    const next = (Number.isFinite(current) ? current : 0) + 1;
    transaction.set(ref, {
      prefix,
      periodMonth,
      seq: next,
      schoolId: SCHOOL_ID,
      updatedAt: serverTimestamp(),
    });
    return next;
  });
  return formatReferenceNo(prefix, periodMonth, seq);
}
