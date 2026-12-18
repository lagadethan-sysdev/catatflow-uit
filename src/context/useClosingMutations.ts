import { useCallback } from 'react';

import {
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  MonthlyClosing,
  SCHOOL_ID,
  UserProfile,
} from '../types/finance';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  acquireAuditChainLock,
  createAuditEntry,
  getAuditChainHead,
  headOf,
  setAuditChainHead,
} from './auditChain';
import {
  computeClosingDigest,
} from '../services/integrity';
import {
  canPerformAction,
  formatIDR,
  getTodayISO,
} from '../utils/financeRules';
import { SeedBundle } from '../data/seedData';
import {
  AppMode,
  SaveMonthlyClosingInput,
} from './financeContextTypes';
import { makeDocId } from './financeContextUtils';
import { fetchAuditChainHead, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Mutasi tutup buku bulanan (saveMonthlyClosing). Dipindah dari
 * FinanceContext.tsx (slice refactor langkah 6: mutasi domain closing);
 * isi identik byte dengan aslinya.
 */
type Props = {
  mode: AppMode;
  currentUser: UserProfile | null;
  monthlyClosings: MonthlyClosing[];
  auditLogs: AuditLog[];
  setMonthlyClosings: Dispatch<SetStateAction<MonthlyClosing[]>>;
  setAuditLogs: Dispatch<SetStateAction<AuditLog[]>>;
  notify: (msg: string) => void;
  notifyError: (msg: string) => void;
  persistDemo: (partial: Partial<SeedBundle>) => void;
  appendDemoAudit: (
    prevLogs: AuditLog[],
    action: AuditAction,
    entityType: string,
    entityId: string,
    summary: string,
    amount: number
  ) => Promise<AuditLog[]>;
};

export function useClosingMutations({
  mode,
  currentUser,
  monthlyClosings,
  auditLogs,
  setMonthlyClosings,
  setAuditLogs,
  notify,
  notifyError,
  persistDemo,
  appendDemoAudit,
}: Props) {
  const saveMonthlyClosing = useCallback(
    async (input: SaveMonthlyClosingInput): Promise<MonthlyClosing | null> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang melaksanakan tutup buku bulanan & rekonsiliasi.');
        return null;
      }
      const existing = monthlyClosings.find((c) => c.periodMonth === input.periodMonth);
      if (existing && existing.status === 'closed') {
        notifyError(`Periode ${input.periodMonth} sudah ditutup buku secara resmi dan terkunci.`);
        return null;
      }

      const bookCashBalance = Math.round(input.bookCashBalance);
      const physicalCashCount = Math.max(0, Math.round(input.physicalCashCount));
      const cashVariance = physicalCashCount - bookCashBalance;
      const bookBankBalance = Math.round(input.bookBankBalance);
      const bankStatementBalance = Math.round(input.bankStatementBalance);
      const bankVariance = bankStatementBalance - bookBankBalance;
      const varianceNotes = input.varianceNotes.trim().slice(0, 500);

      if (input.status === 'closed' && (cashVariance !== 0 || bankVariance !== 0) && varianceNotes.length < 5) {
        notifyError('Terdapat selisih kas atau bank. Wajib mengisi penjelasan selisih (minimal 5 karakter) sebelum tutup buku.');
        return null;
      }

      // Id dokumen baru selalu close-<periodMonth>; rules menolak create/
      // update dengan format lain agar kunci periode tidak bisa dilewati.
      // Dokumen lama ber-id lain (hanya mungkin dari seed demo lama) akan
      // ditolak rules saat diubah — error terlihat, bukan diam-diam lolos.
      const id = existing ? existing.id : `close-${input.periodMonth}`;
      const nowIso = new Date().toISOString();
      // Diisi ulang dengan jangkar + digest saat periode berpindah ke `closed`,
      // baik di jalur cloud maupun demo, agar nilai yang dikembalikan ke UI
      // sudah membawa sidik yang sama dengan yang tersimpan.
      let finalRecord: MonthlyClosing;
      const record: MonthlyClosing = {
        id,
        periodMonth: input.periodMonth,
        closingDate: input.closingDate || getTodayISO(),
        bookCashBalance,
        physicalCashCount,
        cashVariance,
        bookBankBalance,
        bankStatementBalance,
        bankVariance,
        varianceNotes,
        status: input.status,
        principalName: (input.principalName.trim() || 'Capt. Hendra L. Ndoen, M.Mar').slice(0, 100),
        treasurerName: (input.treasurerName.trim() || currentUser.displayName).slice(0, 100),
        schoolId: SCHOOL_ID,
        createdBy: existing?.createdBy ?? currentUser.uid,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        let releaseAuditLock: (() => void) | null = null;
        try {
          const isClosingNow = record.status === 'closed';
          const amount = Math.abs(cashVariance) + Math.abs(bankVariance);

          // Opsi 2: jangkar rantai + sidik isi harus diketahui SEBELUM dokumen
          // closing ditulis, karena keduanya disimpan di dalam dokumen closing
          // itu sendiri. Tahan lock sampai commit untuk mencegah head berubah.
          releaseAuditLock = await acquireAuditChainLock();
          const staged = await (async () => {
            if (!getAuditChainHead()) {
              setAuditChainHead(await fetchAuditChainHead());
            }
            const head = getAuditChainHead();
            const anchorId = head?.id ?? '';
            const anchorHash = head?.hash ?? '';

            // Digest hanya dihitung sekali, saat periode berpindah ke `closed`.
            // Draft tidak punya digest agar bisa terus diubah tanpa alarm palsu.
            const digest = isClosingNow
              ? await computeClosingDigest({
                  ...record,
                  auditChainHeadId: anchorId,
                  auditChainHeadHash: anchorHash,
                })
              : '';

            const summary =
              `${isClosingNow ? 'Menutup buku resmi' : 'Menyimpan draft rekonsiliasi'} periode ${record.periodMonth} ` +
              `(Selisih kas: ${formatIDR(cashVariance)}, bank: ${formatIDR(bankVariance)})` +
              (isClosingNow ? ` | Sidik isi: ${digest}` : '');

            const entry = await createAuditEntry({
              logId: makeDocId('log'),
              actor: currentUser,
              action: 'tutup_buku',
              entityType: 'monthlyClosing',
              entityId: id,
              summary,
              amount,
              prevLogId: anchorId,
              prevHash: anchorHash,
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
            });
            return { entry, anchorId, anchorHash, digest };
          })();

          const closingFields: Record<string, unknown> = {
            closingDate: record.closingDate,
            bookCashBalance: record.bookCashBalance,
            physicalCashCount: record.physicalCashCount,
            cashVariance: record.cashVariance,
            bookBankBalance: record.bookBankBalance,
            bankStatementBalance: record.bankStatementBalance,
            bankVariance: record.bankVariance,
            varianceNotes: record.varianceNotes,
            status: record.status,
            principalName: record.principalName,
            treasurerName: record.treasurerName,
            updatedAt: serverTimestamp(),
          };
          if (isClosingNow) {
            closingFields.auditChainHeadId = staged.anchorId;
            closingFields.auditChainHeadHash = staged.anchorHash;
            closingFields.contentDigest = staged.digest;
            finalRecord = {
              ...record,
              auditChainHeadId: staged.anchorId,
              auditChainHeadHash: staged.anchorHash,
              contentDigest: staged.digest,
            };
          } else {
            finalRecord = record;
          }

          const batch = writeBatch(db);
          if (existing) {
            batch.update(doc(db, 'monthlyClosings', id), closingFields);
          } else {
            batch.set(doc(db, 'monthlyClosings', id), {
              ...closingFields,
              periodMonth: record.periodMonth,
              schoolId: SCHOOL_ID,
              createdBy: record.createdBy,
              createdAt: serverTimestamp(),
            });
          }
          stageAuditLog(batch, {
            logId: staged.entry.logId,
            data: staged.entry.data,
            prevLogId: staged.anchorId,
            prevHash: staged.anchorHash,
          });
          await batch.commit();
          setAuditChainHead({
            id: staged.entry.logId,
            hash: staged.entry.integrityHash,
          });
          releaseAuditLock();
          releaseAuditLock = null;
        } catch (err) {
          rollbackAuditChainHead();
          releaseAuditLock?.();
          handleFirestoreError(err, OperationType.WRITE, `monthlyClosings/${id}`);
        }
      } else {
        // Mode demo memakai kepala rantai dari log yang sudah dimuat, sama
        // seperti jalur cloud, agar PDF berita acara juga membawa jangkar.
        const demoHead = headOf(auditLogs);
        const demoAnchorId = demoHead?.id ?? '';
        const demoAnchorHash = demoHead?.hash ?? '';
        const isClosingNow = record.status === 'closed';
        const demoDigest = isClosingNow
          ? await computeClosingDigest({
              ...record,
              auditChainHeadId: demoAnchorId,
              auditChainHeadHash: demoAnchorHash,
            })
          : '';
        finalRecord = isClosingNow
          ? {
              ...record,
              auditChainHeadId: demoAnchorId,
              auditChainHeadHash: demoAnchorHash,
              contentDigest: demoDigest,
            }
          : record;
        const nextClosings = existing
          ? monthlyClosings.map((c) => (c.id === id ? finalRecord : c))
          : [finalRecord, ...monthlyClosings];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'tutup_buku',
          'monthlyClosing',
          id,
          `${isClosingNow ? 'Menutup buku resmi' : 'Menyimpan draft rekonsiliasi'} periode ${record.periodMonth} (Selisih kas: ${formatIDR(cashVariance)}, bank: ${formatIDR(bankVariance)})${isClosingNow ? ` | Sidik isi: ${demoDigest}` : ''}`,
          Math.abs(cashVariance) + Math.abs(bankVariance)
        );
        setMonthlyClosings(nextClosings);
        setAuditLogs(nextLogs);
        persistDemo({ monthlyClosings: nextClosings, auditLogs: nextLogs });
      }
      notify(
        record.status === 'closed'
          ? `Tutup buku periode ${record.periodMonth} resmi dikunci. Berita Acara Pemeriksaan Kas siap dicetak.`
          : `Draft pemeriksaan kas & rekonsiliasi periode ${record.periodMonth} tersimpan.`
      );
      return finalRecord;
    },
    [currentUser, monthlyClosings, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  return { saveMonthlyClosing };
}
