import { useCallback } from 'react';

import {
  doc,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  Budget,
  Cadet,
  Cashflow,
  Category,
  FundSource,
  Invoice,
  CadetCredit,
  PaymentAllocation,
  PaymentMethod,
  ProofStatus,
  SCHOOL_ID,
  UserProfile,
} from '../types/finance';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  buildProofDoc,
  isDataUrl,
  isProofRefPath,
  PROOF_COLLECTION,
  proofRefPath,
} from '../services/proofStore';

import {
  createAuditEntry,
  getAuditChainHead,
  setAuditChainHead,
  withAuditChainLock,
} from './auditChain';
import {
  computeCashflowHash,
  HASH_VERSION,
} from '../services/integrity';
import {
  applyInstallmentPayment,
  planMultiPayment,
  statusAfterTitipan,
  titipanForInvoice,
  validateTitipanRefund,
  buildAnnualFeeInvoiceDrafts,
  canPerformAction,
  formatIDR,
  getAcademicYearLabel,
  getCadetCategoryAmount,
  getCategoryBillingCycle,
  getInvoiceRemaining,
  getTodayISO,
  isCadetFeeCategory,
  nextReferenceNo,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { claimReferenceNo } from '../services/referenceCounter';
import { decideIdempotentReplay, deriveIdempotencyKey } from '../services/idempotency';
import { SeedBundle } from '../data/seedData';
import {
  AddInvoiceInput,
  AppMode,
} from './financeContextTypes';
import { makeDocId } from './financeContextUtils';
import { buildAuditLogEntry, fetchAuditChainHead, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Mutasi tagihan/iuran taruna: tambah, diskon, penerbitan massal SPP &
 * tahunan, pembayaran (transaksi idempoten), multi-bayar, refund titipan,
 * dan log WhatsApp. Dipindah dari FinanceContext.tsx (slice refactor
 * langkah 6: mutasi domain invoices/cadet dues); isi identik byte.
 */
type Props = {
  mode: AppMode;
  currentUser: UserProfile | null;
  users: UserProfile[];
  cadets: Cadet[];
  categories: Category[];
  fundSources: FundSource[];
  cashflows: Cashflow[];
  invoices: Invoice[];
  cadetCredits: CadetCredit[];
  paymentAllocations: PaymentAllocation[];
  budgets: Budget[];
  auditLogs: AuditLog[];
  setInvoices: Dispatch<SetStateAction<Invoice[]>>;
  setCashflows: Dispatch<SetStateAction<Cashflow[]>>;
  setCadetCredits: Dispatch<SetStateAction<CadetCredit[]>>;
  setPaymentAllocations: Dispatch<SetStateAction<PaymentAllocation[]>>;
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

export function useInvoiceMutations({
  mode,
  currentUser,
  users,
  cadets,
  categories,
  fundSources,
  cashflows,
  invoices,
  cadetCredits,
  paymentAllocations,
  budgets,
  auditLogs,
  setInvoices,
  setCashflows,
  setCadetCredits,
  setPaymentAllocations,
  setAuditLogs,
  notify,
  notifyError,
  persistDemo,
  appendDemoAudit,
}: Props) {
  /**
   * Terapkan saldo titipan yang tersedia ke invoice yang baru dibuat.
   * Mengembalikan invoice dengan paidAmount/status ter-update, daftar
   * alokasi titipan, dan daftar saldo titipan baru per (taruna, kategori).
   * Dipakai bersama oleh addInvoice, penerbitan massal bulanan SPP, dan
   * penerbitan iuran tahunan.
   */
  const applyTitipanToInvoices = useCallback(
    (newInvoices: Invoice[]) => {
      const creditByKey = new Map<string, number>();
      for (const c of cadetCredits) {
        creditByKey.set(`${c.cadetId}__${c.categoryId}`, c.balance);
      }
      const updated: Invoice[] = [];
      const allocations: PaymentAllocation[] = [];
      const nowIso = new Date().toISOString();
      for (const inv of newInvoices) {
        const creditKey = `${inv.cadetId}__${inv.categoryId}`;
        const balance = creditByKey.get(creditKey) ?? 0;
        if (balance <= 0) {
          updated.push(inv);
          continue;
        }
        const useAmount = titipanForInvoice(balance, inv);
        if (useAmount <= 0) {
          updated.push(inv);
          continue;
        }
        creditByKey.set(creditKey, balance - useAmount);
        const nextPaid = inv.paidAmount + useAmount;
        const nextStatus = statusAfterTitipan(inv, useAmount);
        updated.push({
          ...inv,
          paidAmount: nextPaid,
          status: nextStatus,
          notes: `${inv.notes || `Tagihan ${inv.categoryName} (${inv.periodMonth}).`} — dibayar titipan ${formatIDR(useAmount)}`.slice(0, 300),
          updatedAt: nowIso,
        });
        allocations.push({
          id: `titipan-${inv.id}`.slice(0, 128),
          cashflowId: '',
          invoiceId: inv.id,
          cadetId: inv.cadetId,
          categoryId: inv.categoryId,
          periodMonth: inv.periodMonth,
          amount: useAmount,
          source: 'titipan',
          schoolId: SCHOOL_ID,
          createdBy: currentUser?.uid ?? '',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      const creditUpdates: Array<{ creditId: string; cadetId: string; categoryId: string; newBalance: number }> = [];
      for (const [key, newBalance] of creditByKey) {
        const original = cadetCredits.find((c) => c.id === key);
        if (original && original.balance !== newBalance) {
          creditUpdates.push({
            creditId: key,
            cadetId: original.cadetId,
            categoryId: original.categoryId,
            newBalance,
          });
        }
      }
      return { invoices: updated, allocations, creditUpdates };
    },
    [cadetCredits, currentUser]
  );

  const addInvoice = useCallback(
    async (input: AddInvoiceInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Akses ditolak: hanya Bendahara Sekolah yang berwenang membuat tagihan taruna.');
        return false;
      }
      const cadet = cadets.find((c) => c.id === input.cadetId);
      const cat = categories.find((c) => c.id === input.categoryId);
      if (!cadet || !cat) {
        notifyError('Pilih Taruna dan Kategori iuran yang valid.');
        return false;
      }
      if (!isCadetFeeCategory(cat.id)) {
        notifyError('Kategori tagihan harus berupa iuran taruna (SPP, Sarpras, Komite, OSIS, atau Asuransi PKL).');
        return false;
      }
      if (!Number.isFinite(input.totalAmount) || input.totalAmount <= 0) {
        notifyError('Nominal tagihan harus lebih besar dari Rp 0.');
        return false;
      }
      if (!Number.isSafeInteger(input.totalAmount) || input.totalAmount > 10000000000) {
        notifyError('Nominal tagihan tidak valid.');
        return false;
      }
      if (cadet.entryYear === undefined || !Number.isInteger(cadet.entryYear) || cadet.entryYear < 2000 || cadet.entryYear > 2100) {
        notifyError(`Tahun masuk ${cadet.fullName} belum valid. Admin harus melengkapi tahun masuk di Master Data sebelum membuat tagihan.`);
        return false;
      }
      const cohortAmount = getCadetCategoryAmount(cat, cadet.entryYear);
      if (cohortAmount === 0 && cat.cohortAmounts?.[String(cadet.entryYear)] !== undefined) {
        notifyError(`Tarif ${cat.name} untuk angkatan ${cadet.entryYear} adalah Rp0. Perbarui tarif sebelum membuat tagihan.`);
        return false;
      }

      const totalAmount = Math.round(cohortAmount > 0 ? cohortAmount : input.totalAmount);
      if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0 || totalAmount > 10000000000) {
        notifyError('Nominal tarif menghasilkan tagihan yang tidak valid.');
        return false;
      }
      const discountAmount = Math.max(0, Math.min(totalAmount, Math.round(Number(input.discountAmount) || 0)));
      const discountReason = (input.discountReason ?? '').trim().slice(0, 160);
      const netAmount = Math.max(0, totalAmount - discountAmount);
      const initialStatus: Invoice['status'] = netAmount === 0 ? 'lunas' : 'belum_bayar';

      const id = makeDocId('inv');
      const nowIso = new Date().toISOString();
      const newInv: Invoice = {
        id,
        cadetId: cadet.id,
        cadetName: cadet.fullName,
        cadetNis: cadet.nis,
        className: cadet.className,
        categoryId: cat.id,
        categoryName: cat.name,
        periodMonth: input.periodMonth,
        totalAmount,
        discountAmount,
        discountReason,
        paidAmount: 0,
        dueDate: input.dueDate,
        status: initialStatus,
        allowInstallment: input.allowInstallment,
        waSentCount: 0,
        lastWaSentAt: '',
        notes: input.notes.trim().slice(0, 300),
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      // Saldo titipan langsung dipakai untuk invoice baru (pemakaian di muka).
      const titipanApplied = applyTitipanToInvoices([newInv]);
      const appliedInv = titipanApplied.invoices[0] ?? newInv;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = appliedInv;
          batch.set(doc(db, 'invoices', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          for (const alloc of titipanApplied.allocations) {
            const { id: allocId, ...allocPayload } = alloc;
            batch.set(doc(db, 'paymentAllocations', allocId), {
              ...allocPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const upd of titipanApplied.creditUpdates) {
            batch.update(doc(db, 'cadetCredits', upd.creditId), {
              balance: upd.newBalance,
              updatedAt: serverTimestamp(),
            });
          }
          const invoiceLog = await buildAuditLogEntry(
            currentUser,
            'buat_tagihan',
            'invoice',
            id,
            `Membuat tagihan ${cat.name} (${input.periodMonth}) untuk ${cadet.fullName} sebesar ${formatIDR(totalAmount)}${discountAmount > 0 ? ` (keringanan ${formatIDR(discountAmount)})` : ''}`,
            netAmount
          );
          stageAuditLog(batch, invoiceLog);
          await batch.commit();
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.CREATE, `invoices/${id}`);
        }
      } else {
        const nextInvoices = [appliedInv, ...invoices];
        if (titipanApplied.allocations.length > 0) setPaymentAllocations((prev) => [...titipanApplied.allocations, ...prev]);
        if (titipanApplied.creditUpdates.length > 0) setCadetCredits((prev) => prev.map((c) => titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance !== undefined ? { ...c, balance: (titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance ?? c.balance) } : c));
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          id,
          `Membuat tagihan ${cat.name} (${input.periodMonth}) untuk ${cadet.fullName} sebesar ${formatIDR(totalAmount)}${discountAmount > 0 ? ` (keringanan ${formatIDR(discountAmount)})` : ''}`,
          netAmount
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, auditLogs: nextLogs });
      }
      notify(`Tagihan ${cat.name} untuk ${cadet.fullName} berhasil dibuat.`);
      return true;
    },
    [currentUser, cadets, categories, mode, invoices, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const applyInvoiceDiscount = useCallback(
    async (invoiceId: string, discountAmountRaw: number, discountReasonRaw: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menetapkan beasiswa atau keringanan tagihan.');
        return false;
      }
      const inv = invoices.find((i) => i.id === invoiceId);
      if (!inv) return false;

      const discountAmount = Math.max(0, Math.round(discountAmountRaw));
      const maxAllowedDiscount = Math.max(0, inv.totalAmount - inv.paidAmount);
      if (discountAmount > maxAllowedDiscount) {
        notifyError(
          `Nominal keringanan maksimal ${formatIDR(maxAllowedDiscount)} (tagihan pokok dikurangi yang sudah dibayar).`
        );
        return false;
      }
      const discountReason = discountReasonRaw.trim().slice(0, 160);
      if (discountAmount > 0 && discountReason.length < 3) {
        notifyError('Isi keterangan beasiswa/keringanan (minimal 3 karakter).');
        return false;
      }

      const netAmount = Math.max(0, inv.totalAmount - discountAmount);
      const nextStatus: Invoice['status'] =
        inv.paidAmount >= netAmount ? 'lunas' : inv.paidAmount > 0 ? 'cicilan' : 'belum_bayar';

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'invoices', invoiceId), {
            discountAmount,
            discountReason,
            status: nextStatus,
            updatedAt: serverTimestamp(),
          });
          const discountLog = await buildAuditLogEntry(
            currentUser,
            'keringanan_tagihan',
            'invoice',
            invoiceId,
            `Menetapkan beasiswa/keringanan ${formatIDR(discountAmount)} untuk ${inv.cadetName} (${inv.categoryName} ${inv.periodMonth}): ${discountReason || 'Reset keringanan'}`,
            discountAmount
          );
          stageAuditLog(batch, discountLog);
          await batch.commit();
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoiceId}`);
        }
      } else {
        const nextInvoices = invoices.map((i) =>
          i.id === invoiceId
            ? {
                ...i,
                discountAmount,
                discountReason,
                status: nextStatus,
                updatedAt: new Date().toISOString(),
              }
            : i
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'keringanan_tagihan',
          'invoice',
          invoiceId,
          `Menetapkan beasiswa/keringanan ${formatIDR(discountAmount)} untuk ${inv.cadetName} (${inv.categoryName} ${inv.periodMonth}): ${discountReason || 'Reset keringanan'}`,
          discountAmount
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, auditLogs: nextLogs });
      }
      notify(
        `Keringanan ${formatIDR(discountAmount)} untuk ${inv.cadetName} diterapkan. Sisa tagihan kini ${formatIDR(Math.max(0, netAmount - inv.paidAmount))}.`
      );
      return true;
    },
    [currentUser, invoices, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const generateMonthlySppInvoices = useCallback(
    async (periodMonth: string): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menerbitkan tagihan SPP massal.');
        return 0;
      }
      const sppCat =
        categories.find((c) => c.id === 'cat-spp' && c.active) ??
        categories.find((c) => c.type === 'pemasukan' && isCadetFeeCategory(c.id) && getCategoryBillingCycle(c) === 'bulanan' && c.active) ??
        categories.find((c) => c.type === 'pemasukan' && isCadetFeeCategory(c.id) && c.isRoutine && c.active) ??
        categories.find((c) => c.type === 'pemasukan' && isCadetFeeCategory(c.id) && c.active);
      if (!sppCat) {
        notifyError('Belum ada kategori pemasukan SPP aktif.');
        return 0;
      }

      const activeCadets = cadets.filter((c) => c.status === 'aktif');
      const existingCadetIds = new Set(
        invoices
          .filter((i) => i.periodMonth === periodMonth && i.categoryId === sppCat.id)
          .map((i) => i.cadetId)
      );
      const targets = activeCadets.filter((c) => !existingCadetIds.has(c.id));
      if (targets.length === 0) {
        notify(`Seluruh taruna aktif sudah memiliki tagihan ${sppCat.name} untuk periode ${periodMonth}.`);
        return 0;
      }

      const dueDay = String(Math.max(1, Math.min(28, sppCat.dueDay || 10))).padStart(2, '0');
      const dueDate = `${periodMonth}-${dueDay}`;
      const amount = sppCat.defaultAmount > 0 ? sppCat.defaultAmount : 250000;
      const nowIso = new Date().toISOString();

      const created: Invoice[] = targets.map((c) => ({
        id: makeDocId('inv'),
        cadetId: c.id,
        cadetName: c.fullName,
        cadetNis: c.nis,
        className: c.className,
        categoryId: sppCat.id,
        categoryName: sppCat.name,
        periodMonth,
        totalAmount: amount,
        paidAmount: 0,
        dueDate,
        status: 'belum_bayar',
        allowInstallment: true,
        waSentCount: 0,
        lastWaSentAt: '',
        notes: `Tagihan rutin bulanan ${sppCat.name} (mendukung cicilan).`,
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));

      // Saldo titipan langsung dipakai untuk tagihan baru.
      const titipanApplied = applyTitipanToInvoices(created);
      const appliedCreated = titipanApplied.invoices;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          for (const inv of appliedCreated) {
            const { id, ...payload } = inv;
            batch.set(doc(db, 'invoices', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const alloc of titipanApplied.allocations) {
            const { id: allocId, ...allocPayload } = alloc;
            batch.set(doc(db, 'paymentAllocations', allocId), {
              ...allocPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const upd of titipanApplied.creditUpdates) {
            batch.update(doc(db, 'cadetCredits', upd.creditId), {
              balance: upd.newBalance,
              updatedAt: serverTimestamp(),
            });
          }
          const bulkLog = await buildAuditLogEntry(
            currentUser,
            'buat_tagihan',
            'invoice',
            `bulk-${periodMonth}`,
            `Menerbitkan ${created.length} tagihan massal ${sppCat.name} periode ${periodMonth}`,
            created.length * amount
          );
          stageAuditLog(batch, bulkLog);
          await batch.commit();
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.CREATE, 'invoices/bulk');
        }
      } else {
        const nextInvoices = [...appliedCreated, ...invoices];
        if (titipanApplied.allocations.length > 0) setPaymentAllocations((prev) => [...titipanApplied.allocations, ...prev]);
        if (titipanApplied.creditUpdates.length > 0) setCadetCredits((prev) => prev.map((c) => titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance !== undefined ? { ...c, balance: (titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance ?? c.balance) } : c));
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          `bulk-${periodMonth}`,
          `Menerbitkan ${created.length} tagihan massal ${sppCat.name} periode ${periodMonth}`,
          created.length * amount
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories, cadets, invoices: nextInvoices, cashflows, budgets, auditLogs: nextLogs });
      }

      notify(`${created.length} tagihan ${sppCat.name} (${formatIDR(amount)}) untuk periode ${periodMonth} berhasil diterbitkan.`);
      return created.length;
    },
    [currentUser, categories, cadets, invoices, mode, auditLogs, users, cashflows, budgets, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const generateAnnualCadetInvoices = useCallback(
    async (periodMonth: string): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menerbitkan tagihan iuran tahunan massal.');
        return 0;
      }

      const ayLabel = getAcademicYearLabel(periodMonth);
      const legacyCadets = cadets.filter((cadet) => cadet.status === 'aktif' && (cadet.entryYear === undefined || !Number.isInteger(cadet.entryYear) || cadet.entryYear < 2000 || cadet.entryYear > 2100));
      if (legacyCadets.length > 0) {
        notifyError(`${legacyCadets.length} taruna aktif belum memiliki tahun masuk yang valid. Lengkapi di Master Data sebelum menerbitkan iuran tahunan massal.`);
        return 0;
      }
      const validCadets = cadets.map((cadet) => ({ ...cadet, entryYear: cadet.entryYear ?? 0 }));
      const drafts = buildAnnualFeeInvoiceDrafts(validCadets, categories, invoices, periodMonth);
      if (drafts.length === 0) {
        notify(`Seluruh taruna aktif sudah memiliki tagihan iuran tahunan (Sarpras, Komite, OSIS) untuk TA ${ayLabel}.`);
        return 0;
      }

      const nowIso = new Date().toISOString();
      const created: Invoice[] = drafts.map((d) => ({
        id: makeDocId('inv'),
        cadetId: d.cadetId,
        cadetName: d.cadetName,
        cadetNis: d.cadetNis,
        className: d.className,
        categoryId: d.categoryId,
        categoryName: d.categoryName,
        periodMonth: d.periodMonth,
        totalAmount: d.totalAmount,
        paidAmount: 0,
        dueDate: d.dueDate,
        status: 'belum_bayar',
        allowInstallment: true,
        waSentCount: 0,
        lastWaSentAt: '',
        notes: d.notes,
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));
      const totalIssued = created.reduce((sum, inv) => sum + inv.totalAmount, 0);

      // Saldo titipan langsung dipakai untuk tagihan baru.
      const titipanApplied = applyTitipanToInvoices(created);
      const appliedCreated = titipanApplied.invoices;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          for (const inv of appliedCreated) {
            const { id, ...payload } = inv;
            batch.set(doc(db, 'invoices', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const alloc of titipanApplied.allocations) {
            const { id: allocId, ...allocPayload } = alloc;
            batch.set(doc(db, 'paymentAllocations', allocId), {
              ...allocPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const upd of titipanApplied.creditUpdates) {
            batch.update(doc(db, 'cadetCredits', upd.creditId), {
              balance: upd.newBalance,
              updatedAt: serverTimestamp(),
            });
          }
          const annualLog = await buildAuditLogEntry(
            currentUser,
            'buat_tagihan',
            'invoice',
            `bulk-annual-${ayLabel.replace('/', '-')}`,
            `Menerbitkan ${created.length} tagihan iuran tahunan (Sarpras, Komite, OSIS) TA ${ayLabel}`,
            totalIssued
          );
          stageAuditLog(batch, annualLog);
          await batch.commit();
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.CREATE, 'invoices/bulk-annual');
          return 0;
        }
      } else {
        const nextInvoices = [...appliedCreated, ...invoices];
        if (titipanApplied.allocations.length > 0) setPaymentAllocations((prev) => [...titipanApplied.allocations, ...prev]);
        if (titipanApplied.creditUpdates.length > 0) setCadetCredits((prev) => prev.map((c) => titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance !== undefined ? { ...c, balance: (titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance ?? c.balance) } : c));
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          `bulk-annual-${ayLabel.replace('/', '-')}`,
          `Menerbitkan ${created.length} tagihan iuran tahunan (Sarpras, Komite, OSIS) TA ${ayLabel}`,
          totalIssued
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, auditLogs: nextLogs });
      }

      notify(`${created.length} tagihan iuran tahunan TA ${ayLabel} (${formatIDR(totalIssued)}) berhasil diterbitkan.`);
      return created.length;
    },
    [currentUser, cadets, categories, invoices, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const recordInstallment = useCallback(
    async (params: {
      invoiceId: string;
      amount: number;
      paymentMethod: PaymentMethod;
      fundSourceId?: string;
      notes?: string;
      proofStatus?: ProofStatus;
      proofDataUrl?: string;
      proofFileName?: string;
      proofReason?: string;
      /** Kunci tetap untuk satu percobaan bayar; kiriman ulang tidak dobel. */
      idempotencyKey?: string;
    }): Promise<{ ok: boolean; referenceNo?: string; updatedInvoice?: Invoice; error?: string }> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_installment')) {
        const err = 'Akses ditolak: peran Anda tidak memiliki izin mencatat pembayaran iuran.';
        notifyError(err);
        return { ok: false, error: err };
      }
      if (currentUser.role === 'staf' && params.paymentMethod !== 'tunai') {
        const err = 'Staf Wakil Bendahara hanya boleh menerima tunai di loket. Transfer/QRIS dicatat Bendahara.';
        notifyError(err);
        return { ok: false, error: err };
      }
      const inv = invoices.find((i) => i.id === params.invoiceId);
      if (!inv) return { ok: false, error: 'Tagihan tidak ditemukan.' };

      const calc = applyInstallmentPayment(inv, Math.round(params.amount));
      if (!calc.valid) {
        notifyError(calc.error ?? 'Pembayaran tidak valid.');
        return { ok: false, error: calc.error };
      }

      const proofStatus: ProofStatus = params.proofStatus ?? 'tanpa_bukti';
      const proofDataUrl = (params.proofDataUrl ?? '').trim();
      const proofFileName = (params.proofFileName ?? '').trim().slice(0, 120);
      const proofReason =
        proofStatus === 'tanpa_bukti'
          ? (
              params.proofReason?.trim() ||
              (params.paymentMethod === 'tunai'
                ? 'Penerimaan tunai loket — kuitansi cetak diterbitkan sistem'
                : 'Belum melampirkan bukti transfer saat pencatatan')
            ).slice(0, 200)
          : '';

      if (params.proofStatus) {
        const proofCheck = validateTransactionProof({
          paymentMethod: params.paymentMethod,
          proofStatus,
          proofDataUrl,
          proofReason: params.proofReason,
        });
        if (!proofCheck.valid) {
          const err = proofCheck.error ?? 'Lampiran bukti pembayaran belum valid.';
          notifyError(err);
          return { ok: false, error: err };
        }
      }

      const today = getTodayISO();
      const periodMonth = today.slice(0, 7);
      const payAmt = Math.round(params.amount);
      const nowIso = new Date().toISOString();
      // Idempotensi: id dokumen kas diturunkan dari kunci pembayaran, jadi klik
      // ganda atau retry tidak membuat dua penerimaan. Bila pemanggil tidak
      // mengirim kunci, kunci diturunkan dari tagihan + saldo saat ini (berubah
      // setelah pembayaran tercatat, sehingga cicilan berikutnya tetap unik).
      const idempotencyKey = deriveIdempotencyKey(
        params.idempotencyKey,
        `${inv.id}-${inv.paidAmount}-${payAmt}-${params.paymentMethod}-${today}`
      );
      const txId = `tx-${idempotencyKey || makeDocId('pay')}`;
      // Satu id log per pembayaran agar retry transaksi menulis dokumen audit
      // yang sama, bukan cabang rantai baru.
      const logId = `log-${txId}`.slice(0, 128);
      const referenceNo = mode === 'cloud'
        ? await claimReferenceNo('KWT', periodMonth)
        : nextReferenceNo('KWT', periodMonth, cashflows.map((c) => c.referenceNo));

      const resolvedFundId =
        params.fundSourceId ||
        (params.paymentMethod === 'tunai'
          ? fundSources.find((f) => f.active && f.kind === 'kas_tunai')?.id ||
            suggestFundSourceForCategory(inv.categoryId, fundSources)
          : suggestFundSourceForCategory(inv.categoryId, fundSources));
      const selectedFund = fundSources.find((f) => f.id === resolvedFundId);

      const updatedNotes = (
        params.notes?.trim() ||
        `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${formatIDR(payAmt)} (${params.paymentMethod.toUpperCase()}) tgl ${today}`
      ).slice(0, 300);

      const updatedInvoice: Invoice = {
        ...inv,
        paidAmount: calc.newPaidAmount,
        status: calc.newStatus,
        notes: updatedNotes,
        updatedAt: nowIso,
      };

      const integrityHash = await computeCashflowHash({
        id: txId,
        type: 'pemasukan',
        amount: payAmt,
        date: today,
        referenceNo,
        categoryId: inv.categoryId,
        fundSourceId: selectedFund?.id ?? '',
      });

      const newCashflow: Cashflow = {
        id: txId,
        type: 'pemasukan',
        categoryId: inv.categoryId,
        categoryName: inv.categoryName,
        amount: payAmt,
        date: today,
        periodMonth,
        description: `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${inv.categoryName} — ${inv.cadetName} (${inv.className})`.slice(0, 240),
        referenceNo,
        paymentMethod: params.paymentMethod,
        fundSourceId: selectedFund?.id ?? '',
        fundSourceName: selectedFund?.name ?? '',
        proofStatus,
        proofDataUrl: proofStatus === 'ada_bukti' ? proofDataUrl : '',
        proofFileName: proofStatus === 'ada_bukti' ? proofFileName : '',
        proofReason,
        bankReconciled: false,
        bankStatementRef: '',
        bankReconciledAt: '',
        bankReconciledBy: '',
        invoiceId: inv.id,
        cadetId: inv.cadetId,
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        hashVersion: HASH_VERSION,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Bukti cicilan disimpan di dokumen terpisah, ditulis dalam batch yang sama.
      if (mode === 'cloud' && proofStatus === 'ada_bukti' && isDataUrl(proofDataUrl)) {
        newCashflow.proofDataUrl = '';
        newCashflow.proofRefPath = proofRefPath(txId);
      }

      const fundLabel = selectedFund ? ` ke ${selectedFund.name}` : '';

      let finalReferenceNo = referenceNo;
      let finalInvoice = updatedInvoice;

      if (mode === 'cloud') {
        try {
          const { id: _id, ...txPayload } = newCashflow;
          const result = await withAuditChainLock(async () => {
            // Rantai hash dibaca sekali di dalam antrean; commit di bawah masih
            // bisa gagal, tetapi kepala baru dimajukan setelah transaksi sukses.
            if (!getAuditChainHead()) {
              setAuditChainHead(await fetchAuditChainHead());
            }
            const head = getAuditChainHead();
            const entry = await createAuditEntry({
              logId,
              actor: currentUser,
              action: 'bayar_cicilan',
              entityType: 'invoice',
              entityId: inv.id,
              summary: `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${inv.categoryName} ${inv.cadetName} sebesar ${formatIDR(payAmt)}${fundLabel} (${referenceNo})`,
              amount: payAmt,
              prevLogId: head?.id ?? '',
              prevHash: head?.hash ?? '',
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
            });

            const invoiceRef = doc(db, 'invoices', inv.id);
            const txRef = doc(db, 'cashflows', txId);
            return runTransaction(db, async (transaction) => {
              // Baca ulang tagihan di server: status & saldo yang dipakai
              // adalah versi terkini, bukan snapshot listener yang mungkin
              // tertinggal. Semua read harus selesai sebelum write.
              const freshSnap = await transaction.get(invoiceRef);
              if (!freshSnap.exists()) {
                throw new Error('Tagihan tidak ditemukan atau sudah dihapus.');
              }
              const fresh = freshSnap.data() as Invoice;
              if (
                fresh.paidAmount !== inv.paidAmount ||
                fresh.status !== inv.status ||
                fresh.totalAmount !== inv.totalAmount ||
                (fresh.discountAmount ?? 0) !== (inv.discountAmount ?? 0)
              ) {
                throw new Error(
                  'Tagihan berubah sejak dialog dibuka. Muat ulang data lalu coba lagi.'
                );
              }
              const freshCalc = applyInstallmentPayment(fresh, payAmt);
              if (!freshCalc.valid) {
                throw new Error(freshCalc.error ?? 'Pembayaran tidak valid.');
              }

              // Replay idempotensi: dokumen kas sudah ada berarti transaksi
              // sebelumnya sudah commit utuh (invoice + kas + audit).
              const existing = await transaction.get(txRef);
              if (existing.exists()) {
                const data = existing.data();
                if (
                  decideIdempotentReplay(data, { invoiceId: inv.id, amount: payAmt }) !== 'replay'
                ) {
                  throw new Error(
                    'Kunci idempotensi bentrok dengan pembayaran lain. Muat ulang data lalu coba lagi.'
                  );
                }
                return {
                  replay: true,
                  referenceNo: String(data.referenceNo ?? referenceNo),
                  updatedInvoice: { ...fresh, id: inv.id },
                };
              }

              transaction.update(invoiceRef, {
                paidAmount: freshCalc.newPaidAmount,
                status: freshCalc.newStatus,
                notes: updatedNotes,
                updatedAt: serverTimestamp(),
              });
              transaction.set(txRef, {
                ...txPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              if (isProofRefPath(newCashflow.proofRefPath)) {
                transaction.set(doc(db, PROOF_COLLECTION, txId), {
                  ...buildProofDoc({
                    dataUrl: proofDataUrl,
                    fileName: proofFileName,
                    uploadedBy: currentUser.uid,
                  }),
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              stageAuditLog(transaction, entry);
              return {
                replay: false,
                referenceNo,
                updatedInvoice: {
                  ...fresh,
                  id: inv.id,
                  paidAmount: freshCalc.newPaidAmount,
                  status: freshCalc.newStatus,
                  notes: updatedNotes,
                  updatedAt: nowIso,
                },
              };
            }).then((committed) => {
              if (!committed.replay) {
                setAuditChainHead({ id: logId, hash: entry.integrityHash });
              }
              return committed;
            });
          });
          finalReferenceNo = result.referenceNo;
          finalInvoice = result.updatedInvoice;
        } catch (err) {
          // Transaksi atomik: tagihan, kas, bukti, dan audit commit bersama.
          // Error dikembalikan ke dialog supaya pengguna melihat alasannya.
          const detail = err instanceof Error ? err.message : String(err);
          console.error('Firestore Error: ', detail);
          const message = `Gagal menyimpan pembayaran: ${detail}`;
          notifyError(message);
          return { ok: false, error: message };
        }
      } else {
        const nextInvoices = invoices.map((i) => (i.id === inv.id ? updatedInvoice : i));
        const nextCashflows = [newCashflow, ...cashflows];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'bayar_cicilan',
          'invoice',
          inv.id,
          `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${inv.categoryName} ${inv.cadetName} sebesar ${formatIDR(payAmt)}${fundLabel} (${referenceNo})`,
          payAmt
        );
        setInvoices(nextInvoices);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      const finalRemaining = getInvoiceRemaining(finalInvoice);
      notify(
        `Pembayaran ${formatIDR(payAmt)} untuk ${inv.cadetName} berhasil dicatat${fundLabel} (${finalInvoice.status === 'lunas' ? 'LUNAS' : `Sisa ${formatIDR(finalRemaining)}`}).`
      );
      return { ok: true, referenceNo: finalReferenceNo, updatedInvoice: finalInvoice };
    },
    [currentUser, invoices, cashflows, fundSources, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  /**
   * Pembayaran Multi-Tagihan & Di Muka (Model B + saldo titipan).
   *
   * Satu kas masuk tunai/transfer dipecah FIFO ke invoice belum-lunas
   * (semua pos yang dipilih, tertua dulu). Sisa yang tidak habis menjadi
   * saldo titipan pada pos pertama terpilih. Alokasi per invoice disimpan
   * di koleksi paymentAllocations; saldo titipan di cadetCredits.
   */
  const recordMultiPayment = useCallback(
    async (params: {
      cadetId: string;
      categoryIds: string[];
      amount: number;
      paymentMethod: PaymentMethod;
      fundSourceId?: string;
      notes?: string;
      proofStatus?: ProofStatus;
      proofDataUrl?: string;
      proofFileName?: string;
      proofReason?: string;
      idempotencyKey?: string;
    }): Promise<{ ok: boolean; referenceNo?: string; titipanAmount?: number; allocatedCount?: number; error?: string }> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_installment')) {
        const err = 'Akses ditolak: peran Anda tidak memiliki izin mencatat pembayaran iuran.';
        notifyError(err);
        return { ok: false, error: err };
      }
      if (currentUser.role === 'staf' && params.paymentMethod !== 'tunai') {
        const err = 'Staf Wakil Bendahara hanya boleh menerima tunai di loket (multi lump sum tunai). Transfer/QRIS dicatat Bendahara.';
        notifyError(err);
        return { ok: false, error: err };
      }
      const cadet = cadets.find((c) => c.id === params.cadetId);
      if (!cadet) return { ok: false, error: 'Taruna tidak ditemukan.' };
      const categoryIds = [...new Set(params.categoryIds.map((c) => c.trim()).filter(Boolean))];
      if (categoryIds.length === 0) return { ok: false, error: 'Pilih minimal satu pos iuran.' };
      for (const catId of categoryIds) {
        const cat = categories.find((c) => c.id === catId);
        if (!cat || !isCadetFeeCategory(catId)) return { ok: false, error: `Kategori ${catId} bukan pos iuran taruna.` };
      }
      const totalAmt = Math.round(Number(params.amount) || 0);
      const plan = planMultiPayment({ invoices, cadetId: cadet.id, categoryIds, totalAmount: totalAmt });
      if (!plan.valid) {
        notifyError(plan.error ?? 'Rencana pembayaran tidak valid.');
        return { ok: false, error: plan.error };
      }
      const cadetInvoices = invoices.filter((i) => i.cadetId === cadet.id);
      const proofStatus: ProofStatus = params.proofStatus ?? 'tanpa_bukti';
      const proofDataUrl = (params.proofDataUrl ?? '').trim();
      const proofFileName = (params.proofFileName ?? '').trim().slice(0, 120);
      const proofReason =
        proofStatus === 'tanpa_bukti'
          ? (
              params.proofReason?.trim() ||
              (params.paymentMethod === 'tunai'
                ? 'Penerimaan tunai loket — kuitansi cetak diterbitkan sistem'
                : 'Belum melampirkan bukti transfer saat pencatatan')
            ).slice(0, 200)
          : '';
      if (params.proofStatus) {
        const proofCheck = validateTransactionProof({
          paymentMethod: params.paymentMethod,
          proofStatus,
          proofDataUrl,
          proofReason: params.proofReason,
        });
        if (!proofCheck.valid) {
          const err = proofCheck.error ?? 'Lampiran bukti pembayaran belum valid.';
          notifyError(err);
          return { ok: false, error: err };
        }
      }
      const today = getTodayISO();
      const periodMonth = today.slice(0, 7);
      const nowIso = new Date().toISOString();
      const idempotencyKey = deriveIdempotencyKey(
        params.idempotencyKey,
        `multi-${cadet.id}-${totalAmt}-${params.paymentMethod}-${today}-${categoryIds.join('_')}`
      );
      const txId = `tx-${idempotencyKey || makeDocId('pay')}`;
      const logId = `log-${txId}`.slice(0, 128);
      const referenceNo = mode === 'cloud'
        ? await claimReferenceNo('KWT', periodMonth)
        : nextReferenceNo('KWT', periodMonth, cashflows.map((c) => c.referenceNo));
      const primaryCategoryId = plan.titipanCategoryId || categoryIds[0];
      const primaryCategory = categories.find((c) => c.id === primaryCategoryId);
      const primaryInvoiceId = plan.allocations[0]?.invoiceId ?? '';
      const allocationSummary = plan.allocations
        .map((a) => `${a.categoryName} ${a.periodMonth} ${formatIDR(a.amount)}`)
        .join('; ');
      const description = (`Pembayaran Multi ${primaryCategory?.name ?? categoryIds.join(', ')} — ${cadet.fullName} (${cadet.className}) — ${plan.allocations.length} tagihan${plan.titipanAmount > 0 ? ` + titipan ${formatIDR(plan.titipanAmount)}` : ''}`).slice(0, 240);

      const resolvedFundId =
        params.fundSourceId ||
        (params.paymentMethod === 'tunai'
          ? fundSources.find((f) => f.active && f.kind === 'kas_tunai')?.id ||
            suggestFundSourceForCategory(primaryCategoryId, fundSources)
          : suggestFundSourceForCategory(primaryCategoryId, fundSources));
      const selectedFund = fundSources.find((f) => f.id === resolvedFundId);
      const fundLabel = selectedFund ? ` ke ${selectedFund.name}` : '';

      const updatedInvoiceById = new Map<string, Invoice>();
      for (const alloc of plan.allocations) {
        const inv = cadetInvoices.find((i) => i.id === alloc.invoiceId);
        if (!inv) continue;
        const calc = applyInstallmentPayment(inv, alloc.amount);
        if (!calc.valid) continue;
        updatedInvoiceById.set(inv.id, {
          ...inv,
          paidAmount: calc.newPaidAmount,
          status: calc.newStatus,
          notes: (`Pembayaran multi ${formatIDR(alloc.amount)} (${params.paymentMethod.toUpperCase()}) tgl ${today} — ${params.notes?.trim() ?? ''}`).slice(0, 300),
          updatedAt: nowIso,
        });
      }
      const nextCredits = new Map(cadetCredits.map((c) => [c.id, c]));
      if (plan.titipanAmount > 0) {
        const creditId = `${cadet.id}__${primaryCategoryId}`;
        const existingCredit = nextCredits.get(creditId);
        nextCredits.set(creditId, {
          id: creditId,
          cadetId: cadet.id,
          categoryId: primaryCategoryId,
          balance: (existingCredit?.balance ?? 0) + plan.titipanAmount,
          schoolId: SCHOOL_ID,
          createdBy: existingCredit?.createdBy ?? currentUser.uid,
          createdAt: existingCredit?.createdAt ?? nowIso,
          updatedAt: nowIso,
        });
      }
      const newAllocations: PaymentAllocation[] = plan.allocations.map((alloc) => ({
        id: `${txId}__${alloc.invoiceId}`.slice(0, 128),
        cashflowId: txId,
        invoiceId: alloc.invoiceId,
        cadetId: cadet.id,
        categoryId: alloc.categoryId,
        periodMonth: alloc.periodMonth,
        amount: alloc.amount,
        source: 'tunai',
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));

      const integrityHash = await computeCashflowHash({
        id: txId,
        type: 'pemasukan',
        amount: totalAmt,
        date: today,
        referenceNo,
        categoryId: primaryCategoryId,
        fundSourceId: selectedFund?.id ?? '',
      });
      const newCashflow: Cashflow = {
        id: txId,
        type: 'pemasukan',
        categoryId: primaryCategoryId,
        categoryName: primaryCategory?.name ?? primaryCategoryId,
        amount: totalAmt,
        date: today,
        periodMonth,
        description,
        referenceNo,
        paymentMethod: params.paymentMethod,
        fundSourceId: selectedFund?.id ?? '',
        fundSourceName: selectedFund?.name ?? '',
        proofStatus,
        proofDataUrl: proofStatus === 'ada_bukti' ? proofDataUrl : '',
        proofFileName: proofStatus === 'ada_bukti' ? proofFileName : '',
        proofReason,
        bankReconciled: false,
        bankStatementRef: '',
        bankReconciledAt: '',
        bankReconciledBy: '',
        invoiceId: primaryInvoiceId,
        cadetId: cadet.id,
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        hashVersion: HASH_VERSION,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (mode === 'cloud' && proofStatus === 'ada_bukti' && isDataUrl(proofDataUrl)) {
        newCashflow.proofDataUrl = '';
        newCashflow.proofRefPath = proofRefPath(txId);
      }

      if (mode === 'cloud') {
        try {
          const { id: _id, ...txPayload } = newCashflow;
          const result = await withAuditChainLock(async () => {
            if (!getAuditChainHead()) {
              setAuditChainHead(await fetchAuditChainHead());
            }
            const head = getAuditChainHead();
            const entry = await createAuditEntry({
              logId,
              actor: currentUser,
              action: 'bayar_multi',
              entityType: 'cashflow',
              entityId: txId,
              summary: (`Pembayaran multi ${formatIDR(totalAmt)} untuk ${cadet.fullName}${fundLabel} (${referenceNo}) — dialokasikan ke ${plan.allocations.length} tagihan${plan.titipanAmount > 0 ? ` + titipan ${formatIDR(plan.titipanAmount)} (${primaryCategory?.name ?? ''})` : ''}${allocationSummary ? `: ${allocationSummary}` : ''}`).slice(0, 500),
              amount: totalAmt,
              prevLogId: head?.id ?? '',
              prevHash: head?.hash ?? '',
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
            });
            const txRef = doc(db, 'cashflows', txId);
            const creditRef = doc(db, 'cadetCredits', `${cadet.id}__${primaryCategoryId}`);
            return runTransaction(db, async (transaction) => {
              // Fase baca SEMPURNA dulu: Firestore mewajibkan semua read
              // selesai sebelum write pertama. Snapshot segar invoice &
              // saldo titipan dikumpulkan, divalidasi, lalu tulis (fase tulis).
              const existing = await transaction.get(txRef);
              if (existing.exists()) {
                const data = existing.data();
                if (decideIdempotentReplay(data, { cadetId: cadet.id, amount: totalAmt }) !== 'replay') {
                  throw new Error('Kunci idempotensi bentrok dengan pembayaran lain. Muat ulang data lalu coba lagi.');
                }
                return { replay: true, referenceNo: String(data.referenceNo ?? referenceNo) };
              }
              const freshById = new Map();
              for (const alloc of plan.allocations) {
                const snap = await transaction.get(doc(db, 'invoices', alloc.invoiceId));
                if (!snap.exists()) throw new Error(`Tagihan ${alloc.invoiceId} tidak ditemukan.`);
                const fresh = snap.data() as Invoice;
                const snapshot = cadetInvoices.find((i) => i.id === alloc.invoiceId);
                if (
                  snapshot &&
                  (fresh.paidAmount !== snapshot.paidAmount ||
                    fresh.status !== snapshot.status ||
                    fresh.totalAmount !== snapshot.totalAmount ||
                    (fresh.discountAmount ?? 0) !== (snapshot.discountAmount ?? 0))
                ) {
                  throw new Error('Ada tagihan yang berubah sejak rencana dibuat. Muat ulang data lalu coba lagi.');
                }
                const freshCalc = applyInstallmentPayment(fresh, alloc.amount);
                if (!freshCalc.valid) throw new Error(freshCalc.error ?? 'Alokasi tidak valid.');
                freshById.set(alloc.invoiceId, freshCalc);
              }
              const creditSnap = plan.titipanAmount > 0 ? await transaction.get(creditRef) : null;
              const baseBalance = creditSnap && creditSnap.exists() ? Number(creditSnap.data().balance ?? 0) : 0;
              // Fase tulis: tanpa read lagi sampai commit.
              for (const alloc of plan.allocations) {
                const freshCalc = freshById.get(alloc.invoiceId);
                if (!freshCalc) throw new Error(`Tagihan ${alloc.invoiceId} tidak ditemukan.`);
                transaction.update(doc(db, 'invoices', alloc.invoiceId), {
                  paidAmount: freshCalc.newPaidAmount,
                  status: freshCalc.newStatus,
                  notes: (`Pembayaran multi ${formatIDR(alloc.amount)} (${params.paymentMethod.toUpperCase()}) tgl ${today} — ${params.notes?.trim() ?? ''}`).slice(0, 300),
                  updatedAt: serverTimestamp(),
                });
              }
              for (const alloc of newAllocations) {
                const { id: allocId, ...allocPayload } = alloc;
                transaction.set(doc(db, 'paymentAllocations', allocId), {
                  ...allocPayload,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              if (plan.titipanAmount > 0 && creditSnap) {
                if (creditSnap.exists()) {
                  transaction.update(creditRef, {
                    balance: baseBalance + plan.titipanAmount,
                    updatedAt: serverTimestamp(),
                  });
                } else {
                  transaction.set(creditRef, {
                    cadetId: cadet.id,
                    categoryId: primaryCategoryId,
                    balance: plan.titipanAmount,
                    schoolId: SCHOOL_ID,
                    createdBy: currentUser.uid,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }
              }
              transaction.set(txRef, {
                ...txPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              if (isProofRefPath(newCashflow.proofRefPath)) {
                transaction.set(doc(db, PROOF_COLLECTION, txId), {
                  ...buildProofDoc({
                    dataUrl: proofDataUrl,
                    fileName: proofFileName,
                    uploadedBy: currentUser.uid,
                  }),
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              stageAuditLog(transaction, entry);
              return { replay: false, referenceNo };
            }).then((committed) => {
              if (!committed.replay) {
                setAuditChainHead({ id: logId, hash: entry.integrityHash });
              }
              return committed;
            });
          });
          void result;
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          console.error('Firestore Error: ', detail);
          const message = `Gagal menyimpan pembayaran multi: ${detail}`;
          notifyError(message);
          return { ok: false, error: message };
        }
      } else {
        const nextInvoices = invoices.map((i) => updatedInvoiceById.get(i.id) ?? i);
        const nextCashflows = [newCashflow, ...cashflows];
        const nextAllocations = [...newAllocations, ...paymentAllocations];
        const nextCreditsList = [...nextCredits.values()];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'bayar_multi',
          'cashflow',
          txId,
          (`Pembayaran multi ${formatIDR(totalAmt)} untuk ${cadet.fullName}${fundLabel} (${referenceNo}) — ${plan.allocations.length} tagihan${plan.titipanAmount > 0 ? ` + titipan ${formatIDR(plan.titipanAmount)}` : ''}`).slice(0, 500),
          totalAmt
        );
        setInvoices(nextInvoices);
        setCashflows(nextCashflows);
        setPaymentAllocations(nextAllocations);
        setCadetCredits(nextCreditsList);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(
        `Pembayaran multi ${formatIDR(totalAmt)} untuk ${cadet.fullName} berhasil dicatat${fundLabel}: ${plan.allocations.length} tagihan dilunasi${plan.titipanAmount > 0 ? `, titipan ${formatIDR(plan.titipanAmount)} masuk saldo` : ''}.`
      );
      return { ok: true, referenceNo, titipanAmount: plan.titipanAmount, allocatedCount: plan.allocations.length };
    },
    [currentUser, cadets, categories, invoices, cadetCredits, cashflows, fundSources, mode, auditLogs, paymentAllocations, appendDemoAudit, persistDemo, notify, notifyError]
  );

  /**
   * Refund Saldo Titipan (uang titipan kembali ke wali).
   * Mengurangi cadetCredits via satu cashflow PENGELUARAN — saldo kas dan
   * bank tetap reconciliable. Semua tulis atomik dalam satu transaksi.
   */
  const recordTitipanRefund = useCallback(
    async (params: {
      cadetId: string;
      categoryId: string;
      amount: number;
      paymentMethod: PaymentMethod;
      fundSourceId?: string;
      notes?: string;
      idempotencyKey?: string;
    }): Promise<{ ok: boolean; referenceNo?: string; newBalance?: number; error?: string }> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        const err = 'Akses ditolak: peran Anda tidak memiliki izin pengeluaran kas.';
        notifyError(err);
        return { ok: false, error: err };
      }
      const cadet = cadets.find((c) => c.id === params.cadetId);
      const cat = categories.find((c) => c.id === params.categoryId);
      if (!cadet || !cat) return { ok: false, error: 'Taruna atau kategori tidak ditemukan.' };
      if (!isCadetFeeCategory(params.categoryId)) return { ok: false, error: 'Saldo titipan hanya untuk pos iuran taruna.' };
      const creditId = `${cadet.id}__${params.categoryId}`;
      const credit = cadetCredits.find((c) => c.id === creditId);
      const balance = credit?.balance ?? 0;
      const amount = Math.round(Number(params.amount) || 0);
      const check = validateTitipanRefund(balance, amount);
      if (!check.valid) {
        notifyError(check.error ?? 'Nominal refund tidak valid.');
        return { ok: false, error: check.error };
      }
      const notes = (params.notes ?? '').trim();
      if (notes.length < 3) {
        const err = 'Keterangan refund wajib diisi (minimal 3 karakter).';
        notifyError(err);
        return { ok: false, error: err };
      }
      const today = getTodayISO();
      const periodMonth = today.slice(0, 7);
      const nowIso = new Date().toISOString();
      const idempotencyKey = deriveIdempotencyKey(
        params.idempotencyKey,
        `refund-${cadet.id}-${params.categoryId}-${amount}-${today}-${notes.slice(0, 40)}`
      );
      const txId = `tx-${idempotencyKey || makeDocId('refund')}`;
      const logId = `log-${txId}`.slice(0, 128);
      const referenceNo = mode === 'cloud'
        ? await claimReferenceNo('KWT', periodMonth)
        : nextReferenceNo('KWT', periodMonth, cashflows.map((c) => c.referenceNo));
      const resolvedFundId =
        params.fundSourceId ||
        (params.paymentMethod === 'tunai'
          ? fundSources.find((f) => f.active && f.kind === 'kas_tunai')?.id ||
            suggestFundSourceForCategory(params.categoryId, fundSources)
          : suggestFundSourceForCategory(params.categoryId, fundSources));
      const selectedFund = fundSources.find((f) => f.id === resolvedFundId);
      const fundLabel = selectedFund ? ` dari ${selectedFund.name}` : '';
      const newBalance = balance - amount;

      const integrityHash = await computeCashflowHash({
        id: txId,
        type: 'pengeluaran',
        amount,
        date: today,
        referenceNo,
        categoryId: params.categoryId,
        fundSourceId: selectedFund?.id ?? '',
      });
      const newCashflow: Cashflow = {
        id: txId,
        type: 'pengeluaran',
        categoryId: params.categoryId,
        categoryName: 'Pengembalian Saldo Titipan',
        amount,
        date: today,
        periodMonth,
        description: (`Refund Saldo Titipan ${cat.name} — ${cadet.fullName} (${cadet.className}) — ${notes}`).slice(0, 240),
        referenceNo,
        paymentMethod: params.paymentMethod,
        fundSourceId: selectedFund?.id ?? '',
        fundSourceName: selectedFund?.name ?? '',
        proofStatus: 'tanpa_bukti',
        proofReason: 'Pengembalian titipan kepada wali murid (kuitansi refund terbit sistem)',
        bankReconciled: false,
        bankStatementRef: '',
        bankReconciledAt: '',
        bankReconciledBy: '',
        invoiceId: '',
        cadetId: cadet.id,
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        hashVersion: HASH_VERSION,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const { id: _id, ...txPayload } = newCashflow;
          const result = await withAuditChainLock(async () => {
            if (!getAuditChainHead()) {
              setAuditChainHead(await fetchAuditChainHead());
            }
            const head = getAuditChainHead();
            const entry = await createAuditEntry({
              logId,
              actor: currentUser,
              action: 'refund_titipan',
              entityType: 'cashflow',
              entityId: txId,
              summary: `Refund titipan ${cat.name} ${cadet.fullName} sebesar ${formatIDR(amount)}${fundLabel} (${referenceNo}) — sisa ${formatIDR(newBalance)}. ${notes}`.slice(0, 500),
              amount,
              prevLogId: head?.id ?? '',
              prevHash: head?.hash ?? '',
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
            });
            const txRef = doc(db, 'cashflows', txId);
            const creditRef = doc(db, 'cadetCredits', creditId);
            return runTransaction(db, async (transaction) => {
              const existing = await transaction.get(txRef);
              if (existing.exists()) {
                const data = existing.data();
                if (decideIdempotentReplay(data, { cadetId: cadet.id, amount, type: 'pengeluaran' }) !== 'replay') {
                  throw new Error('Kunci idempotensi bentrok dengan transaksi lain. Muat ulang data lalu coba lagi.');
                }
                return { replay: true, referenceNo: String(data.referenceNo ?? referenceNo), newBalance };
              }
              const creditSnap = await transaction.get(creditRef);
              if (!creditSnap.exists()) {
                throw new Error('Saldo titipan tidak ditemukan. Muat ulang data lalu coba lagi.');
              }
              const freshBalance = Number(creditSnap.data().balance ?? 0);
              const freshCheck = validateTitipanRefund(freshBalance, amount);
              if (!freshCheck.valid) {
                throw new Error(freshCheck.error ?? 'Saldo titipan berubah. Muat ulang data lalu coba lagi.');
              }
              transaction.update(creditRef, {
                balance: freshBalance - amount,
                updatedAt: serverTimestamp(),
              });
              transaction.set(txRef, {
                ...txPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              stageAuditLog(transaction, entry);
              return { replay: false, referenceNo, newBalance: freshBalance - amount };
            }).then((committed) => {
              if (!committed.replay) {
                setAuditChainHead({ id: logId, hash: entry.integrityHash });
              }
              return committed;
            });
          });
          void result;
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          console.error('Firestore Error: ', detail);
          const message = `Gagal menyimpan refund titipan: ${detail}`;
          notifyError(message);
          return { ok: false, error: message };
        }
      } else {
        const nextCredits = cadetCredits.map((c) =>
          c.id === creditId ? { ...c, balance: newBalance, updatedAt: nowIso } : c
        );
        const nextCashflows = [newCashflow, ...cashflows];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'refund_titipan',
          'cashflow',
          txId,
          `Refund titipan ${cat.name} ${cadet.fullName} sebesar ${formatIDR(amount)}${fundLabel} (${referenceNo}) — sisa ${formatIDR(newBalance)}. ${notes}`,
          amount
        );
        setCadetCredits(nextCredits);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(
        `Refund titipan ${formatIDR(amount)} untuk ${cadet.fullName} (${cat.name}) berhasil dicatat${fundLabel}. Sisa titipan: ${formatIDR(newBalance)}.`
      );
      return { ok: true, referenceNo, newBalance };
    },
    [currentUser, cadets, categories, cadetCredits, cashflows, fundSources, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const logWhatsAppSent = useCallback(
    async (invoiceId: string, recipientName: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'send_wa_reminder')) {
        notifyError('Peran Anda tidak memiliki izin mengirim notifikasi tagihan WhatsApp.');
        return false;
      }
      const inv = invoices.find((i) => i.id === invoiceId);
      if (!inv) return false;
      const today = getTodayISO();
      const nextCount = inv.waSentCount + 1;
      const remaining = getInvoiceRemaining(inv);

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'invoices', inv.id), {
            waSentCount: nextCount,
            lastWaSentAt: today,
            updatedAt: serverTimestamp(),
          });
          const waLog = await buildAuditLogEntry(
            currentUser,
            'kirim_wa',
            'invoice',
            inv.id,
            `Mengirim pengingat tagihan WhatsApp ke ${recipientName} untuk ${inv.cadetName} (sisa ${formatIDR(remaining)})`,
            remaining
          );
          stageAuditLog(batch, waLog);
          await batch.commit();
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.UPDATE, `invoices/${inv.id}`);
        }
      } else {
        const nextInvoices = invoices.map((i) =>
          i.id === inv.id ? { ...i, waSentCount: nextCount, lastWaSentAt: today, updatedAt: new Date().toISOString() } : i
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kirim_wa',
          'invoice',
          inv.id,
          `Mengirim pengingat tagihan WhatsApp ke ${recipientName} untuk ${inv.cadetName} (sisa ${formatIDR(remaining)})`,
          remaining
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories, cadets, invoices: nextInvoices, cashflows, budgets, auditLogs: nextLogs });
      }
      notify(`Pengiriman notifikasi WhatsApp untuk ${inv.cadetName} tercatat di histori audit.`);
      return true;
    },
    [currentUser, invoices, mode, auditLogs, users, categories, cadets, cashflows, budgets, appendDemoAudit, persistDemo, notify, notifyError]
  );

  return { addInvoice, applyInvoiceDiscount, generateMonthlySppInvoices, generateAnnualCadetInvoices, recordInstallment, recordMultiPayment, recordTitipanRefund, logWhatsAppSent };
}
