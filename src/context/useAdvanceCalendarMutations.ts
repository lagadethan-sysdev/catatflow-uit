import { useCallback } from 'react';

import {
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  CalendarDeadline,
  CashAdvance,
  CashAdvanceStatus,
  Cashflow,
  Category,
  FundSource,
  SCHOOL_ID,
  UserProfile,
} from '../types/finance';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  computeCashflowHash,
  HASH_VERSION,
} from '../services/integrity';
import {
  calculateAdvanceSettlement,
  canPerformAction,
  formatIDR,
  getTodayISO,
  nextReferenceNo,
} from '../utils/financeRules';
import { claimReferenceNo } from '../services/referenceCounter';
import { SeedBundle } from '../data/seedData';
import {
  AddCalendarDeadlineInput,
  AppMode,
  CreateCashAdvanceInput,
  SettleCashAdvanceInput,
} from './financeContextTypes';
import { makeDocId } from './financeContextUtils';
import { buildAuditLogEntry, confirmAuditLogEntry, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Mutasi kasbon/advance dan tenggat kalender (tambah, selesaikan, toggle,
 * hapus). Dipindah dari FinanceContext.tsx (slice refactor langkah 6:
 * mutasi domain advances/calendar); isi identik byte dengan aslinya.
 */
type Props = {
  mode: AppMode;
  currentUser: UserProfile | null;
  cashflows: Cashflow[];
  categories: Category[];
  fundSources: FundSource[];
  cashAdvances: CashAdvance[];
  calendarDeadlines: CalendarDeadline[];
  auditLogs: AuditLog[];
  setCashflows: Dispatch<SetStateAction<Cashflow[]>>;
  setCashAdvances: Dispatch<SetStateAction<CashAdvance[]>>;
  setCalendarDeadlines: Dispatch<SetStateAction<CalendarDeadline[]>>;
  setAuditLogs: Dispatch<SetStateAction<AuditLog[]>>;
  isMonthClosed: (periodMonth: string) => boolean;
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

export function useAdvanceCalendarMutations({
  mode,
  currentUser,
  cashflows,
  categories,
  fundSources,
  cashAdvances,
  calendarDeadlines,
  auditLogs,
  setCashflows,
  setCashAdvances,
  setCalendarDeadlines,
  setAuditLogs,
  isMonthClosed,
  notify,
  notifyError,
  persistDemo,
  appendDemoAudit,
}: Props) {
  const createCashAdvance = useCallback(
    async (input: CreateCashAdvanceInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang mencairkan uang muka kegiatan (panjar).');
        return false;
      }
      const activityName = input.activityName.trim().slice(0, 140);
      const recipientName = input.recipientName.trim().slice(0, 100);
      if (activityName.length < 2 || recipientName.length < 2) {
        notifyError('Nama kegiatan dan nama penanggung jawab panjar wajib diisi.');
        return false;
      }
      const advanceAmount = Math.round(input.advanceAmount);
      if (!Number.isFinite(advanceAmount) || advanceAmount <= 0) {
        notifyError('Nominal panjar harus lebih besar dari Rp 0.');
        return false;
      }
      const periodMonth = input.disbursementDate.slice(0, 7);
      if (isMonthClosed(periodMonth)) {
        notifyError(`Periode ${periodMonth} sudah ditutup buku. Pilih tanggal pencairan di bulan aktif.`);
        return false;
      }

      const cat =
        categories.find((c) => c.id === input.categoryId) ??
        categories.find((c) => c.type === 'pengeluaran' && c.active);
      if (!cat) {
        notifyError('Kategori pengeluaran tidak ditemukan.');
        return false;
      }
      const fund =
        fundSources.find((f) => f.id === input.fundSourceId) ??
        fundSources.find((f) => f.active);

      const advId = makeDocId('adv');
      const txId = makeDocId('tx');
      // Claim nomor di dalam try: gagal offline/permission harus memberi
      // tahu pengguna dan mengembalikan false, bukan meledak tanpa pesan.
      let referenceNo: string;
      try {
        referenceNo = mode === 'cloud'
          ? await claimReferenceNo('PJR', periodMonth)
          : nextReferenceNo('PJR', periodMonth, cashflows.map((c) => c.referenceNo));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        notifyError(`Gagal mengambil nomor referensi: ${detail}`);
        return false;
      }
      const nowIso = new Date().toISOString();
      const integrityHash = await computeCashflowHash({
        id: txId,
        type: 'pengeluaran',
        amount: advanceAmount,
        date: input.disbursementDate,
        referenceNo,
        categoryId: cat.id,
        fundSourceId: fund?.id ?? '',
      });

      const disbursementTx: Cashflow = {
        id: txId,
        type: 'pengeluaran',
        categoryId: cat.id,
        categoryName: cat.name,
        amount: advanceAmount,
        date: input.disbursementDate,
        periodMonth,
        description: `Panjar Kegiatan: ${activityName} (PJ: ${recipientName} — Belum LPJ)`.slice(0, 240),
        referenceNo,
        paymentMethod: input.paymentMethod,
        fundSourceId: fund?.id ?? '',
        fundSourceName: fund?.name ?? '',
        proofStatus: 'tanpa_bukti',
        proofDataUrl: '',
        proofFileName: '',
        proofReason: 'Uang muka panjar kegiatan — nota menyusul saat LPJ',
        bankReconciled: false,
        bankStatementRef: '',
        bankReconciledAt: '',
        bankReconciledBy: '',
        invoiceId: '',
        cadetId: '',
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        hashVersion: HASH_VERSION,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const newAdvance: CashAdvance = {
        id: advId,
        activityName,
        recipientName,
        fundSourceId: fund?.id ?? '',
        fundSourceName: fund?.name ?? '',
        categoryId: cat.id,
        categoryName: cat.name,
        disbursementDate: input.disbursementDate,
        dueDate: input.dueDate,
        advanceAmount,
        realizedAmount: 0,
        returnAmount: 0,
        reimburseAmount: 0,
        status: 'belum_dipertanggungjawabkan',
        disbursementTxId: txId,
        settlementTxId: '',
        settlementDate: '',
        settlementNotes: (input.notes ?? '').trim().slice(0, 300),
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _txId, ...txPayload } = disbursementTx;
          batch.set(doc(db, 'cashflows', txId), {
            ...txPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const { id: _advId, ...advPayload } = newAdvance;
          batch.set(doc(db, 'cashAdvances', advId), {
            ...advPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const advanceLog = await buildAuditLogEntry(
            currentUser,
            'kelola_panjar',
            'cashAdvance',
            advId,
            `Mencairkan panjar "${activityName}" (PJ: ${recipientName}) sebesar ${formatIDR(advanceAmount)} — Status: Belum Dipertanggungjawabkan`,
            advanceAmount
          );
          stageAuditLog(batch, advanceLog);
          await batch.commit();
          confirmAuditLogEntry(advanceLog);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.CREATE, `cashAdvances/${advId}`);
        }
      } else {
        const nextCashflows = [disbursementTx, ...cashflows];
        const nextAdvances = [newAdvance, ...cashAdvances];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_panjar',
          'cashAdvance',
          advId,
          `Mencairkan panjar "${activityName}" (PJ: ${recipientName}) sebesar ${formatIDR(advanceAmount)} — Status: Belum Dipertanggungjawabkan`,
          advanceAmount
        );
        setCashflows(nextCashflows);
        setCashAdvances(nextAdvances);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, cashAdvances: nextAdvances, auditLogs: nextLogs });
      }
      notify(`Panjar "${activityName}" (${formatIDR(advanceAmount)}) dicairkan dan tercatat belum dipertanggungjawabkan.`);
      return true;
    },
    [currentUser, categories, fundSources, cashflows, cashAdvances, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const settleCashAdvance = useCallback(
    async (advanceId: string, input: SettleCashAdvanceInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menyelesaikan LPJ panjar kegiatan.');
        return false;
      }
      const adv = cashAdvances.find((a) => a.id === advanceId);
      if (!adv) return false;
      if (adv.status !== 'belum_dipertanggungjawabkan') {
        notifyError('Panjar ini sudah selesai dipertanggungjawabkan atau dibatalkan.');
        return false;
      }
      const calc = calculateAdvanceSettlement(adv.advanceAmount, input.realizedAmount);
      if (!calc.valid) {
        notifyError(calc.error ?? 'Nominal realisasi tidak valid.');
        return false;
      }
      const settlementDate = input.settlementDate || getTodayISO();
      const periodMonth = settlementDate.slice(0, 7);
      if (isMonthClosed(periodMonth)) {
        notifyError(`Periode ${periodMonth} sudah ditutup buku. Pilih tanggal LPJ pada bulan terbuka.`);
        return false;
      }

      const realizedAmount = Math.round(input.realizedAmount);
      const settlementNotes = input.settlementNotes.trim().slice(0, 300);
      const nowIso = new Date().toISOString();

      let adjustmentTx: Cashflow | null = null;
      if (calc.returnAmount > 0 || calc.reimburseAmount > 0) {
        const txId = makeDocId('tx');
        const isReturn = calc.returnAmount > 0;
        const adjAmount = isReturn ? calc.returnAmount : calc.reimburseAmount;
        // Claim nomor di dalam try: gagal offline/permission harus memberi
        // tahu pengguna dan mengembalikan false, bukan meledak tanpa pesan.
        let refNo: string;
        try {
          refNo = mode === 'cloud'
            ? await claimReferenceNo('LPJ', periodMonth)
            : nextReferenceNo('LPJ', periodMonth, cashflows.map((c) => c.referenceNo));
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          notifyError(`Gagal mengambil nomor referensi: ${detail}`);
          return false;
        }
        const hash = await computeCashflowHash({
          id: txId,
          type: isReturn ? 'pemasukan' : 'pengeluaran',
          amount: adjAmount,
          date: settlementDate,
          referenceNo: refNo,
          categoryId: adv.categoryId,
          fundSourceId: adv.fundSourceId,
        });
        adjustmentTx = {
          id: txId,
          type: isReturn ? 'pemasukan' : 'pengeluaran',
          categoryId: adv.categoryId,
          categoryName: adv.categoryName,
          amount: adjAmount,
          date: settlementDate,
          periodMonth,
          description: isReturn
            ? `Pengembalian Sisa Panjar: ${adv.activityName} (PJ: ${adv.recipientName})`.slice(0, 240)
            : `Penggantian Kekurangan LPJ Panjar: ${adv.activityName} (PJ: ${adv.recipientName})`.slice(0, 240),
          referenceNo: refNo,
          paymentMethod: 'tunai',
          fundSourceId: adv.fundSourceId,
          fundSourceName: adv.fundSourceName,
          invoiceId: '',
          cadetId: '',
          recordedBy: currentUser.uid,
          recordedByName: currentUser.displayName,
          integrityHash: hash,
          hashVersion: HASH_VERSION,
          schoolId: SCHOOL_ID,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }

      const summaryText =
        calc.returnAmount > 0
          ? `LPJ Panjar "${adv.activityName}" selesai: realisasi ${formatIDR(realizedAmount)}, sisa dikembalikan ${formatIDR(calc.returnAmount)}`
          : calc.reimburseAmount > 0
            ? `LPJ Panjar "${adv.activityName}" selesai: realisasi ${formatIDR(realizedAmount)}, penggantian kekurangan ${formatIDR(calc.reimburseAmount)}`
            : `LPJ Panjar "${adv.activityName}" selesai pas sesuai panjar (${formatIDR(realizedAmount)})`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashAdvances', advanceId), {
            realizedAmount,
            returnAmount: calc.returnAmount,
            reimburseAmount: calc.reimburseAmount,
            status: 'selesai_lpj',
            settlementTxId: adjustmentTx?.id ?? '',
            settlementDate,
            settlementNotes,
            updatedAt: serverTimestamp(),
          });
          if (adjustmentTx) {
            const { id: adjId, ...txPayload } = adjustmentTx;
            batch.set(doc(db, 'cashflows', adjId), {
              ...txPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const settlementLog = await buildAuditLogEntry(
            currentUser,
            'kelola_panjar',
            'cashAdvance',
            advanceId,
            summaryText,
            realizedAmount
          );
          stageAuditLog(batch, settlementLog);
          await batch.commit();
          confirmAuditLogEntry(settlementLog);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.UPDATE, `cashAdvances/${advanceId}`);
        }
      } else {
        const nextAdvances = cashAdvances.map((a) =>
          a.id === advanceId
            ? {
                ...a,
                realizedAmount,
                returnAmount: calc.returnAmount,
                reimburseAmount: calc.reimburseAmount,
                status: 'selesai_lpj' as CashAdvanceStatus,
                settlementTxId: adjustmentTx?.id ?? '',
                settlementDate,
                settlementNotes,
                updatedAt: nowIso,
              }
            : a
        );
        const nextCashflows = adjustmentTx ? [adjustmentTx, ...cashflows] : cashflows;
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_panjar',
          'cashAdvance',
          advanceId,
          summaryText,
          realizedAmount
        );
        setCashAdvances(nextAdvances);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashAdvances: nextAdvances, cashflows: nextCashflows, auditLogs: nextLogs });
      }
      notify(summaryText);
      return true;
    },
    [currentUser, cashAdvances, cashflows, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const addCalendarDeadline = useCallback(
    async (input: AddCalendarDeadlineInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menambah tenggat keuangan.');
        return false;
      }
      const title = input.title.trim().slice(0, 140);
      if (title.length < 2 || !input.dueDate) {
        notifyError('Judul agenda tenggat dan tanggal wajib diisi.');
        return false;
      }
      const id = makeDocId('dl');
      const nowIso = new Date().toISOString();
      const newDl: CalendarDeadline = {
        id,
        title,
        category: input.category,
        dueDate: input.dueDate,
        periodMonth: input.dueDate.slice(0, 7),
        completed: false,
        completedAt: '',
        notes: input.notes.trim().slice(0, 240),
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newDl;
          batch.set(doc(db, 'calendarDeadlines', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const deadlineLog = await buildAuditLogEntry(
            currentUser,
            'kelola_tenggat',
            'calendarDeadline',
            id,
            `Menambahkan agenda tenggat "${title}" (JT: ${input.dueDate})`,
            0
          );
          stageAuditLog(batch, deadlineLog);
          await batch.commit();
          confirmAuditLogEntry(deadlineLog);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.CREATE, `calendarDeadlines/${id}`);
        }
      } else {
        const nextDeadlines = [...calendarDeadlines, newDl];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_tenggat',
          'calendarDeadline',
          id,
          `Menambahkan agenda tenggat "${title}" (JT: ${input.dueDate})`,
          0
        );
        setCalendarDeadlines(nextDeadlines);
        setAuditLogs(nextLogs);
        persistDemo({ calendarDeadlines: nextDeadlines, auditLogs: nextLogs });
      }
      notify(`Tenggat "${title}" berhasil ditambahkan ke kalender.`);
      return true;
    },
    [currentUser, calendarDeadlines, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const toggleCalendarDeadline = useCallback(
    async (deadlineId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menandai penyelesaian tenggat.');
        return false;
      }
      const target = calendarDeadlines.find((d) => d.id === deadlineId);
      if (!target) return false;
      const nextCompleted = !target.completed;
      const completedAt = nextCompleted ? getTodayISO() : '';

      const summaryText = `Menandai tenggat ${target.title} ${nextCompleted ? 'selesai' : 'belum selesai'}`;

      if (mode === 'cloud') {
        try {
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_tenggat',
            'calendarDeadline',
            deadlineId,
            summaryText,
            0
          );
          const batch = writeBatch(db);
          batch.update(doc(db, 'calendarDeadlines', deadlineId), {
            completed: nextCompleted,
            completedAt,
            updatedAt: serverTimestamp(),
          });
          stageAuditLog(batch, entry);
          await batch.commit();
          confirmAuditLogEntry(entry);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.UPDATE, `calendarDeadlines/${deadlineId}`);
        }
      } else {
        const nextDeadlines = calendarDeadlines.map((d) =>
          d.id === deadlineId
            ? { ...d, completed: nextCompleted, completedAt, updatedAt: new Date().toISOString() }
            : d
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_tenggat',
          'calendarDeadline',
          deadlineId,
          summaryText,
          0
        );
        setCalendarDeadlines(nextDeadlines);
        setAuditLogs(nextLogs);
        persistDemo({ calendarDeadlines: nextDeadlines, auditLogs: nextLogs });
      }
      notify(`Tenggat "${target.title}" ditandai ${nextCompleted ? 'SELESAI' : 'BELUM SELESAI'}.`);
      return true;
    },
    [currentUser, calendarDeadlines, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteCalendarDeadline = useCallback(
    async (deadlineId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menghapus tenggat.');
        return false;
      }
      const target = calendarDeadlines.find((d) => d.id === deadlineId);
      if (!target) return false;

      if (mode === 'cloud') {
        try {
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_tenggat',
            'calendarDeadline',
            deadlineId,
            `Menghapus tenggat ${target.title} (${target.category})`,
            0
          );
          const batch = writeBatch(db);
          batch.delete(doc(db, 'calendarDeadlines', deadlineId));
          stageAuditLog(batch, entry);
          await batch.commit();
          confirmAuditLogEntry(entry);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.DELETE, `calendarDeadlines/${deadlineId}`);
        }
      } else {
        const nextDeadlines = calendarDeadlines.filter((d) => d.id !== deadlineId);
        // Sebelumnya jalur demo pun tidak menulis audit di sini — sekarang disamakan.
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_tenggat',
          'calendarDeadline',
          deadlineId,
          `Menghapus tenggat ${target.title} (${target.category})`,
          0
        );
        setCalendarDeadlines(nextDeadlines);
        setAuditLogs(nextLogs);
        persistDemo({ calendarDeadlines: nextDeadlines, auditLogs: nextLogs });
      }
      notify(`Tenggat "${target.title}" dihapus.`);
      return true;
    },
    [currentUser, calendarDeadlines, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  return { createCashAdvance, settleCashAdvance, addCalendarDeadline, toggleCalendarDeadline, deleteCalendarDeadline };
}
