import { useCallback } from 'react';

import {
  doc,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';

import {
  CadetCredit,
  Invoice,
  PaymentAllocation,
  SCHOOL_ID,
} from '../types/finance';

import { AddInvoiceInput, InvoiceMutationsProps } from './financeContextTypes';

import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  statusAfterTitipan,
  titipanForInvoice,
  buildAnnualFeeInvoiceDrafts,
  buildBulkInvoiceWriteChunks,
  BulkInvoiceWriteGroup,
  canPerformAction,
  formatIDR,
  getAcademicYearLabel,
  getCadetCategoryAmount,
  getCategoryBillingCycle,
  getInvoiceRemaining,
  getTodayISO,
  isCadetFeeCategory,
} from '../utils/financeRules';

import { makeDocId } from './financeContextUtils';
import { usePaymentMutations } from './usePaymentMutations';

import {
  buildAuditLogEntry,
  confirmAuditLogEntry,
  rollbackAuditChainHead,
  stageAuditLog,
} from './auditLogWriter';

type BulkInvoiceApplied = {
  invoices: Invoice[];
  allocations: PaymentAllocation[];
  creditUpdates: Array<{ creditId: string; newBalance: number; deductAmount: number }>;
};

/** Mode demo: alokasi dan saldo titipan harus ikut tersimpan, bukan hanya di state. */
function nextDemoTitipanState(
  applied: BulkInvoiceApplied,
  paymentAllocations: PaymentAllocation[],
  cadetCredits: CadetCredit[]
) {
  const balanceById = new Map(applied.creditUpdates.map((update) => [update.creditId, update.newBalance]));
  const nowIso = new Date().toISOString();
  return {
    nextAllocations: [...applied.allocations, ...paymentAllocations],
    nextCredits: cadetCredits.map((credit) => {
      const balance = balanceById.get(credit.id);
      return balance === undefined ? credit : { ...credit, balance, updatedAt: nowIso };
    }),
  };
}

/**
 * Tulis tagihan massal per potongan <=449 tulisan data + 1 entri audit.
 * Tiap potongan langsung di-commit; bila gagal, hanya head rantai audit potongan
 * itu yang di-rollback, bukan seluruh rangkaian yang sudah berhasil. Potongan
 * yang sudah commit tetap tersimpan — ini trade-off yang disengaja agar satu
 * batch gagal tidak membatalkan seluruh penerbitan.
 */
async function commitBulkInvoiceChunks(spec: {
  currentUser: Parameters<typeof buildAuditLogEntry>[0];
  applied: BulkInvoiceApplied;
  entityId: string;
  errorPath: string;
  summarize: (chunkIndex: number, chunkCount: number, itemCount: number, amount: number) => string;
  amountOf: (groups: BulkInvoiceWriteGroup[]) => number;
}): Promise<number> {
  const chunks = buildBulkInvoiceWriteChunks(spec.applied);
  let totalWritten = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const amount = spec.amountOf(chunk);
    try {
      const entry = await buildAuditLogEntry(
        spec.currentUser,
        'buat_tagihan',
        'invoice',
        spec.entityId,
        spec.summarize(i + 1, chunks.length, chunk.length, amount),
        amount
      );
      // Transaksi per potongan (bukan batch): saldo titipan dibaca ulang di
      // server dan divalidasi sebelum dikurangi, dan invoice ber-id
      // deterministik yang sudah ada (run konkuren/retry) dilewati — tanpa
      // ini dua sesi bisa membelanjakan titipan yang sama dua kali dan
      // membuat tagihan duplikat. Semua read selesai sebelum write pertama.
      const writtenCount = await runTransaction(db, async (transaction) => {
        // Urutan baca: invoice tujuan DULU. Invoice deterministik yang
        // sudah ada (retry/run konkuren yang sudah commit) dilewati —
        // validasi dan pengurangan titipan hanya untuk kelompok yang
        // benar-benar ditulis di transaksi ini. Tanpa urutan ini, retry
        // setelah titipan terpotong selalu gagal validasi padahal tidak
        // ada yang perlu dikurangi lagi.
        // Baca invoice paralel dalam satu Promise.all (transaksi Firestore
        // menjalankan get secara konkuren-retried — tidak ada read-after-write
        // di fase ini). Sebelumnya di-await satu per satu: 450 round-trip
        // berurutan per chunk massal di jaringan sekolah (finding #10 audit).
        const invoiceSnaps = await Promise.all(
          chunk.map((g) => transaction.get(doc(db, 'invoices', g.invoice.id)))
        );
        const existingInvoiceIds = new Set<string>();
        invoiceSnaps.forEach((snap, idx) => {
          if (snap.exists()) existingInvoiceIds.add(chunk[idx].invoice.id);
        });
        const writtenGroups = chunk.filter((g) => !existingInvoiceIds.has(g.invoice.id));
        const creditById = new Map<string, NonNullable<BulkInvoiceWriteGroup['creditUpdate']>>();
        for (const group of writtenGroups) {
          if (group.creditUpdate) creditById.set(group.creditUpdate.creditId, group.creditUpdate);
        }
        const creditIds = [...creditById.keys()];
        const creditSnaps =
          creditIds.length > 0
            ? await Promise.all(creditIds.map((creditId) => transaction.get(doc(db, 'cadetCredits', creditId))))
            : [];
        const freshBalanceById = new Map<string, number>();
        creditSnaps.forEach((snap, idx) => {
          if (!snap.exists()) {
            throw new Error('Saldo titipan tidak ditemukan. Muat ulang data lalu terbitkan ulang.');
          }
          freshBalanceById.set(creditIds[idx], Number(snap.data().balance ?? 0));
        });
        for (const [creditId, upd] of creditById) {
          if ((freshBalanceById.get(creditId) ?? 0) < upd.deductAmount) {
            throw new Error('Saldo titipan sudah berubah (dipakai sesi lain). Muat ulang data lalu terbitkan ulang.');
          }
        }
        for (const group of writtenGroups) {
          const { id, ...payload } = group.invoice;
          transaction.set(doc(db, 'invoices', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (group.allocation) {
            const { id: allocId, ...allocPayload } = group.allocation;
            transaction.set(doc(db, 'paymentAllocations', allocId), {
              ...allocPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        for (const [creditId, upd] of creditById) {
          transaction.update(doc(db, 'cadetCredits', creditId), {
            balance: (freshBalanceById.get(creditId) ?? 0) - upd.deductAmount,
            updatedAt: serverTimestamp(),
          });
        }
        if (writtenGroups.length > 0) {
          stageAuditLog(transaction, entry);
        }
        return writtenGroups.length;
      }).then((writtenCount) => {
        // Nol tulisan (retry penuh): entri audit dibangun dari total chunk
        // tidak boleh ikut ter-stage.
        if (writtenCount === 0) rollbackAuditChainHead();
        else confirmAuditLogEntry(entry);
        return writtenCount;
      });
      totalWritten += writtenCount;
    } catch (err) {
      rollbackAuditChainHead();
      handleFirestoreError(err, OperationType.CREATE, spec.errorPath);
      return -1;
    }
  }
  return totalWritten;
}

/**
 * Mutasi tagihan/iuran taruna: tambah, diskon, penerbitan massal SPP &
 * tahunan, dan log WhatsApp. Pembayaran (cicilan/multi/refund) pindah ke
 * `usePaymentMutations` dan disusun ulang di hook ini — kontrak input/output
 * identik dengan sebelumnya, jadi FinanceContext tidak berubah.
 */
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
  isMonthClosed,
  setInvoices,
  setCashflows,
  setCadetCredits,
  setPaymentAllocations,
  setAuditLogs,
  notify,
  notifyError,
  persistDemo,
  appendDemoAudit,
}: InvoiceMutationsProps) {
  // Alur pembayaran disusun ulang di sini supaya kontrak keluaran hook ini
  // tetap sama persis dengan sebelum pemisahan berkas.
  const payment = usePaymentMutations({
    mode, currentUser, users, cadets, categories, fundSources, cashflows,
      invoices, cadetCredits, paymentAllocations, budgets, auditLogs, isMonthClosed,
      setInvoices, setCashflows, setCadetCredits, setPaymentAllocations,
      setAuditLogs, notify, notifyError, persistDemo, appendDemoAudit
  });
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
      const creditUpdates: Array<{ creditId: string; cadetId: string; categoryId: string; newBalance: number; deductAmount: number }> = [];
      for (const [key, newBalance] of creditByKey) {
        const original = cadetCredits.find((c) => c.id === key);
        if (original && original.balance !== newBalance) {
          creditUpdates.push({
            creditId: key,
            cadetId: original.cadetId,
            categoryId: original.categoryId,
            newBalance,
            deductAmount: original.balance - newBalance,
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
      if (isMonthClosed(input.periodMonth)) {
        notifyError(`Periode ${input.periodMonth} sudah ditutup buku (locked). Tagihan baru tidak dapat diterbitkan untuk periode tertutup.`);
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
        cadetNis: cadet.nisn,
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
          const invoiceLog = await buildAuditLogEntry(
            currentUser,
            'buat_tagihan',
            'invoice',
            id,
            `Membuat tagihan ${cat.name} (${input.periodMonth}) untuk ${cadet.fullName} sebesar ${formatIDR(totalAmount)}${discountAmount > 0 ? ` (keringanan ${formatIDR(discountAmount)})` : ''}`,
            netAmount
          );
          // Transaksi (bukan batch): saldo titipan dibaca ulang di server
          // dan divalidasi sebelum dikurangi. Dua sesi yang membuat tagihan
          // untuk taruna yang sama tidak bisa membelanjakan titipan yang
          // sama dua kali — yang kedua gagal dengan pesan jelas, bukan
          // menimpa saldo absolut dari snapshot.
          await runTransaction(db, async (transaction) => {
            const freshBalanceById = new Map<string, number>();
            for (const upd of titipanApplied.creditUpdates) {
              const snap = await transaction.get(doc(db, 'cadetCredits', upd.creditId));
              if (!snap.exists()) {
                throw new Error('Saldo titipan tidak ditemukan. Muat ulang data lalu coba lagi.');
              }
              const fresh = Number(snap.data().balance ?? 0);
              if (fresh < upd.deductAmount) {
                throw new Error('Saldo titipan sudah berubah (dipakai sesi lain). Muat ulang data lalu coba lagi.');
              }
              freshBalanceById.set(upd.creditId, fresh);
            }
            const { id: _id, ...payload } = appliedInv;
            transaction.set(doc(db, 'invoices', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            for (const alloc of titipanApplied.allocations) {
              const { id: allocId, ...allocPayload } = alloc;
              transaction.set(doc(db, 'paymentAllocations', allocId), {
                ...allocPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            for (const upd of titipanApplied.creditUpdates) {
              transaction.update(doc(db, 'cadetCredits', upd.creditId), {
                balance: (freshBalanceById.get(upd.creditId) ?? 0) - upd.deductAmount,
                updatedAt: serverTimestamp(),
              });
            }
            stageAuditLog(transaction, invoiceLog);
          });
          confirmAuditLogEntry(invoiceLog);
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.CREATE, `invoices/${id}`);
        }
      } else {
        const nextInvoices = [appliedInv, ...invoices];
        const { nextAllocations, nextCredits } = nextDemoTitipanState(titipanApplied, paymentAllocations, cadetCredits);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          id,
          `Membuat tagihan ${cat.name} (${input.periodMonth}) untuk ${cadet.fullName} sebesar ${formatIDR(totalAmount)}${discountAmount > 0 ? ` (keringanan ${formatIDR(discountAmount)})` : ''}`,
          netAmount
        );
        setInvoices(nextInvoices);
        setPaymentAllocations(nextAllocations);
        setCadetCredits(nextCredits);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, paymentAllocations: nextAllocations, cadetCredits: nextCredits, auditLogs: nextLogs });
      }
      notify(`Tagihan ${cat.name} untuk ${cadet.fullName} berhasil dibuat.`);
      return true;
    },
    [currentUser, cadets, categories, mode, invoices, paymentAllocations, cadetCredits, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const applyInvoiceDiscount = useCallback(
    async (invoiceId: string, discountAmountRaw: number, discountReasonRaw: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menetapkan beasiswa atau keringanan tagihan.');
        return false;
      }
      const inv = invoices.find((i) => i.id === invoiceId);
      if (!inv) return false;
      if (isMonthClosed(inv.periodMonth)) {
        notifyError(`Periode ${inv.periodMonth} sudah ditutup buku (locked). Keringanan tagihan periode tertutup tidak dapat diubah.`);
        return false;
      }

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
          confirmAuditLogEntry(discountLog);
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
    [currentUser, invoices, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const generateMonthlySppInvoices = useCallback(
    async (periodMonth: string): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menerbitkan tagihan SPP massal.');
        return 0;
      }
      if (isMonthClosed(periodMonth)) {
        notifyError(`Periode ${periodMonth} sudah ditutup buku (locked). Tagihan massal tidak dapat diterbitkan untuk periode tertutup.`);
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

      // Id deterministik per taruna+kategori+periode: run konkuren atau
      // retry pasca-gagal menimpa/melewati invoice yang sama (transaksi
      // chunk memeriksa keberadaan), bukan membuat duplikat per taruna.
      const created: Invoice[] = targets.map((c) => ({
        id: `inv-${periodMonth}-${sppCat.id}-${c.id}`.slice(0, 128),
        cadetId: c.id,
        cadetName: c.fullName,
        cadetNis: c.nisn,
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

      let writtenCount = created.length;
      if (mode === 'cloud') {
        const written = await commitBulkInvoiceChunks({
          currentUser,
          applied: titipanApplied,
          entityId: `bulk-${periodMonth}`,
          errorPath: 'invoices/bulk',
          summarize: (chunkIndex, chunkCount, itemCount, chunkAmount) =>
            `Menerbitkan ${itemCount} tagihan massal ${sppCat.name} periode ${periodMonth} (batch ${chunkIndex}/${chunkCount}, ${formatIDR(chunkAmount)})`,
          amountOf: (groups) => groups.reduce((sum, group) => sum + group.invoice.totalAmount, 0),
        });
        if (written < 0) return 0;
        writtenCount = written;
        if (written === 0) {
          notify(`Seluruh tagihan ${sppCat.name} periode ${periodMonth} sudah pernah diterbitkan (tidak ada yang baru).`);
          return 0;
        }
      } else {
        const nextInvoices = [...appliedCreated, ...invoices];
        const { nextAllocations, nextCredits } = nextDemoTitipanState(titipanApplied, paymentAllocations, cadetCredits);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          `bulk-${periodMonth}`,
          `Menerbitkan ${created.length} tagihan massal ${sppCat.name} periode ${periodMonth}`,
          created.length * amount
        );
        setInvoices(nextInvoices);
        setPaymentAllocations(nextAllocations);
        setCadetCredits(nextCredits);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories, cadets, invoices: nextInvoices, cashflows, budgets, paymentAllocations: nextAllocations, cadetCredits: nextCredits, auditLogs: nextLogs });
      }

      notify(`${writtenCount} tagihan ${sppCat.name} (${formatIDR(amount)}) untuk periode ${periodMonth} berhasil diterbitkan.`);
      return writtenCount;
    },
    [currentUser, categories, cadets, invoices, mode, paymentAllocations, cadetCredits, auditLogs, users, cashflows, budgets, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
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
      const closedDraft = drafts.find((d) => isMonthClosed(d.periodMonth));
      if (closedDraft) {
        notifyError(`Periode ${closedDraft.periodMonth} sudah ditutup buku (locked). Tagihan tahunan untuk periode tertutup tidak dapat diterbitkan.`);
        return 0;
      }

      const nowIso = new Date().toISOString();
      const created: Invoice[] = drafts.map((d) => ({
        // Id deterministik seperti tagihan bulanan massal (lihat di atas).
        id: `inv-${d.periodMonth}-${d.categoryId}-${d.cadetId}`.slice(0, 128),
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

      let writtenCount = created.length;
      if (mode === 'cloud') {
        const written = await commitBulkInvoiceChunks({
          currentUser,
          applied: titipanApplied,
          entityId: `bulk-annual-${ayLabel.replace('/', '-')}`,
          errorPath: 'invoices/bulk-annual',
          summarize: (chunkIndex, chunkCount, itemCount, chunkAmount) =>
            `Menerbitkan ${itemCount} tagihan iuran tahunan (Sarpras, Komite, OSIS) TA ${ayLabel} (batch ${chunkIndex}/${chunkCount}, ${formatIDR(chunkAmount)})`,
          amountOf: (groups) => groups.reduce((sum, group) => sum + group.invoice.totalAmount, 0),
        });
        if (written < 0) return 0;
        writtenCount = written;
        if (written === 0) {
          notify(`Seluruh tagihan iuran tahunan TA ${ayLabel} sudah pernah diterbitkan (tidak ada yang baru).`);
          return 0;
        }
      } else {
        const nextInvoices = [...appliedCreated, ...invoices];
        const { nextAllocations, nextCredits } = nextDemoTitipanState(titipanApplied, paymentAllocations, cadetCredits);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          `bulk-annual-${ayLabel.replace('/', '-')}`,
          `Menerbitkan ${created.length} tagihan iuran tahunan (Sarpras, Komite, OSIS) TA ${ayLabel}`,
          totalIssued
        );
        setInvoices(nextInvoices);
        setPaymentAllocations(nextAllocations);
        setCadetCredits(nextCredits);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, paymentAllocations: nextAllocations, cadetCredits: nextCredits, auditLogs: nextLogs });
      }

      notify(`${writtenCount} tagihan iuran tahunan TA ${ayLabel} (${formatIDR(totalIssued)}) berhasil diterbitkan.`);
      return writtenCount;
    },
    [currentUser, cadets, categories, invoices, mode, paymentAllocations, cadetCredits, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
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
          confirmAuditLogEntry(waLog);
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

  return { addInvoice, applyInvoiceDiscount, generateMonthlySppInvoices, generateAnnualCadetInvoices, logWhatsAppSent, ...payment };
}
