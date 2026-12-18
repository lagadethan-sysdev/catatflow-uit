import {
  collection,
  doc,
  getDocsFromServer,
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
  acquireAuditChainLock,
  createAuditEntry,
  getAuditChainHead,
  resetAuditChainHead,
  setAuditChainHead,
} from './auditChain';
import { makeDocId } from './financeContextUtils';

/**
 * Pembuatan dan penulisan `auditLogs` di jalur cloud. Dipindah dari
 * FinanceContext.tsx (slice refactor); isi dan perilaku dijaga identik.
 */
let pendingAuditEntry: { logId: string; integrityHash: string; release: () => void } | null = null;

/**
 * Ambil kepala rantai langsung dari server saat snapshot listener belum tiba.
 * Tanpa ini, tulisan pertama setelah reload (jaringan lambat) bisa menjadi akar
 * kedua padahal rantai sudah berjalan.
 */
export async function fetchAuditChainHead(): Promise<{ id: string; hash: string } | null> {
  const snapshot = await getDocsFromServer(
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
  if (!isVerifiableHash(hash)) {
    throw new Error('Kepala rantai audit terbaru tidak memiliki hash yang valid. Hentikan penulisan dan periksa histori audit.');
  }
  return { id: latest.id, hash };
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
  const [entry] = await buildAuditLogEntries([{ actor, action, entityType, entityId, summary, amount }]);
  return entry;
}

export async function buildAuditLogEntries(
  details: Array<{
    actor: UserProfile;
    action: AuditAction;
    entityType: string;
    entityId: string;
    summary: string;
    amount: number;
  }>
): Promise<AuditLogEntry[]> {
  if (details.length === 0) return [];
  const release = await acquireAuditChainLock();
  try {
    if (!getAuditChainHead()) {
      setAuditChainHead(await fetchAuditChainHead());
    }
    let head = getAuditChainHead();
    const entries: AuditLogEntry[] = [];
    for (const detail of details) {
      const logId = makeDocId('log');
      const entry = await createAuditEntry({
        ...detail,
        logId,
        prevLogId: head?.id ?? '',
        prevHash: head?.hash ?? '',
        schoolId: SCHOOL_ID,
        createdAt: serverTimestamp(),
      });
      entries.push({
        logId,
        data: entry.data,
        prevLogId: head?.id ?? '',
        prevHash: head?.hash ?? '',
      });
      head = { id: entry.logId, hash: entry.integrityHash };
    }
    const last = entries[entries.length - 1];
    pendingAuditEntry = {
      logId: last.logId,
      integrityHash: String(last.data.integrityHash),
      release,
    };
    return entries;
  } catch (error) {
    release();
    throw error;
  }
}

export function confirmAuditLogEntry(entry: AuditLogEntry): void {
  confirmAuditLogEntries([entry]);
}

export function confirmAuditLogEntries(entries: AuditLogEntry[]): void {
  const last = entries[entries.length - 1];
  if (!last) return;
  if (!pendingAuditEntry || pendingAuditEntry.logId !== last.logId) {
    throw new Error(`Kepala audit untuk ${last.logId} tidak sedang menunggu commit.`);
  }
  const pending = pendingAuditEntry;
  pendingAuditEntry = null;
  setAuditChainHead({ id: pending.logId, hash: pending.integrityHash });
  pending.release();
}

/**
 * Kepala rantai optimistis yang dibangun buildAuditLogEntry hanya benar bila
 * commit batch berhasil. Jalur tulis wajib memanggil ini di catch commit gagal:
 * kepala direset agar build berikutnya membaca kepala dari server, bukan dari
 * entri yang tidak pernah tersimpan.
 */
export function rollbackAuditChainHead(): void {
  const pending = pendingAuditEntry;
  pendingAuditEntry = null;
  resetAuditChainHead();
  pending?.release();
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
