import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  Transaction,
  where,
  WriteBatch,
} from 'firebase/firestore';
import { AuditAction, SCHOOL_ID, UserProfile } from '../types/finance';
import { db } from '../services/firebase';
import { isVerifiableHash } from '../services/integrity';
import {
  createAuditEntry,
  getAuditChainHead,
  resetAuditChainHead,
  setAuditChainHead,
  withAuditChainLock,
} from './auditChain';
import { makeDocId } from './financeContextUtils';

/**
 * Pembuatan dan penulisan `auditLogs` di jalur cloud. Dipindah dari
 * FinanceContext.tsx (slice refactor); isi dan perilaku dijaga identik.
 */

/**
 * Ambil kepala rantai langsung dari server saat snapshot listener belum tiba.
 * Tanpa ini, tulisan pertama setelah reload (jaringan lambat) bisa menjadi akar
 * kedua padahal rantai sudah berjalan.
 */
export async function fetchAuditChainHead(): Promise<{ id: string; hash: string } | null> {
  const snapshot = await getDocs(
    query(
      collection(db, 'auditLogs'),
      where('schoolId', '==', SCHOOL_ID),
      orderBy('createdAt', 'desc'),
      limit(1)
    )
  );
  const latest = snapshot.docs[0];
  if (!latest) return null;
  const hash = String(latest.data().integrityHash ?? '');
  return isVerifiableHash(hash) ? { id: latest.id, hash } : null;
}

/**
 * Membangun dokumen `auditLogs` untuk ditulis di dalam batch yang sama dengan
 * operasi yang dicatat — termasuk operasi HAPUS.
 *
 * Temuan K-3: sebelumnya tujuh jalur hapus memakai `deleteDoc` telanjang tanpa
 * menulis jejak apa pun, sehingga transaksi pengeluaran bisa hilang tanpa bukti.
 * Karena `auditLogs` bersifat `allow update, delete: if false`, satu-satunya cara
 * menghilangkan jejak adalah tidak pernah menulisnya — dan itu yang ditutup di sini.
 *
 * `actor` dioper eksplisit (bukan dari closure) supaya tidak menambah dependensi
 * pada setiap `useCallback`. Kepala rantai dibaca dari modul dan diambil langsung
 * dari server bila listener belum sempat mengisinya.
 */
export async function buildAuditLogEntry(
  actor: UserProfile,
  action: AuditAction,
  entityType: string,
  entityId: string,
  summary: string,
  amount: number
): Promise<AuditLogEntry> {
  return withAuditChainLock(async () => {
    const logId = makeDocId('log');
    // Rantai hash: tautkan ke entri terakhir yang sudah diketahui. Bila listener
    // belum mengisi kepala rantai, ambil dulu dari server agar tidak membuat akar kedua.
    if (!getAuditChainHead()) {
      setAuditChainHead(await fetchAuditChainHead());
    }
    const head = getAuditChainHead();
    const entry = await createAuditEntry({
      logId,
      actor,
      action,
      entityType,
      entityId,
      summary,
      amount,
      prevLogId: head?.id ?? '',
      prevHash: head?.hash ?? '',
      schoolId: SCHOOL_ID,
      createdAt: serverTimestamp(),
    });
    // Majukan kepala sekarang agar build berikutnya (yang sudah menunggu antrean)
    // tidak memakai prevHash lama. Bila commit gagal, reporter mereset ke null.
    setAuditChainHead({ id: entry.logId, hash: entry.integrityHash });
    return {
      logId: entry.logId,
      data: entry.data,
      prevLogId: head?.id ?? '',
      prevHash: head?.hash ?? '',
    };
  });
}

/**
 * Kepala rantai optimistis yang dibangun buildAuditLogEntry hanya benar bila
 * commit batch berhasil. Jalur tulis wajib memanggil ini di catch commit gagal:
 * kepala direset agar build berikutnya membaca kepala dari server, bukan dari
 * entri yang tidak pernah tersimpan.
 */
export function rollbackAuditChainHead(): void {
  resetAuditChainHead();
}

/**
 * Satu-satunya pintu penulisan `auditLogs` di jalur cloud. Dipisahkan agar
 * test penjaga bisa memastikan tidak ada batch yang menulis audit langsung
 * tanpa hash/rantai dari `buildAuditLogEntry`.
 *
 * Batas jujur: jika dua peramban menulis bersamaan, kedua batch dapat lolos
 * aturan (masing-masing membaca kepala yang sama) dan rantai bercabang.
 * Peramban yang terlambat commit akan menghasilkan entri bercabang, dan
 * tampilan Integritas (verifyAuditChain) akan melaporkannya dengan status
 * "bercabang". Pencegahan nyata membutuhkan transaksi server-side penuh —
 * sengaja ditunda agar perubahan tidak meledak menjadi lintas semua jalur tulis.
 */
export function stageAuditLog(writer: WriteBatch, entry: AuditLogEntry): void;
export function stageAuditLog(writer: Transaction, entry: AuditLogEntry): void;
export function stageAuditLog(writer: WriteBatch | Transaction, entry: AuditLogEntry): void {
  (writer as WriteBatch).set(doc(db, 'auditLogs', entry.logId), entry.data);
}
export type AuditLogEntry = {
  logId: string;
  data: Record<string, unknown>;
  /**
   * Kepala rantai SEBELUM entri ini. Hanya diisi oleh `buildAuditLogEntry`
   * dan jalur tutup buku (Opsi 2); pemanggil transaksi lain membangun entri
   * langsung dari `createAuditEntry` sehingga field ini opsional.
   */
  prevLogId?: string;
  prevHash?: string;
};
