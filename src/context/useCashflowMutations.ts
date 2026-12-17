import { useCallback } from 'react';

import {
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  CashAdvance,
  Cashflow,
  Category,
  FundSource,
  Invoice,
  PaymentAllocation,
  ProofStatus,
  SCHOOL_ID,
  TransactionType,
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
  PROOF_COLLECTION,
  proofRefPath,
} from '../services/proofStore';

import {
  computeCashflowHash,
  HASH_VERSION,
} from '../services/integrity';
import {
  reverseInstallmentPayment,
  canPerformAction,
  formatIDR,
  getTodayISO,
  isCadetFeeCategory,
  nextReferenceNo,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { claimReferenceNo } from '../services/referenceCounter';
import { SeedBundle } from '../data/seedData';
import {
  AddCashflowInput,
  AppMode,
  CorrectCashflowInput,
} from './financeContextTypes';
import { makeDocId } from './financeContextUtils';
import { buildAuditLogEntry, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Mutasi arus kas: tambah, koreksi, jurnal pembalikan, dan hapus (delegate
 * ke createContraCashflow). Dipindah dari FinanceContext.tsx (slice refactor
 * langkah 6: mutasi domain cashflow); isi identik byte dengan aslinya.
 */
type Props = {
  mode: AppMode;
  currentUser: UserProfile | null;
  cashflows: Cashflow[];
  categories: Category[];
  fundSources: FundSource[];
  invoices: Invoice[];
  paymentAllocations: PaymentAllocation[];
  cashAdvances: CashAdvance[];
  auditLogs: AuditLog[];
  setCashflows: Dispatch<SetStateAction<Cashflow[]>>;
  setInvoices: Dispatch<SetStateAction<Invoice[]>>;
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

export function useCashflowMutations({
  mode,
  currentUser,
  cashflows,
  categories,
  fundSources,
  invoices,
  paymentAllocations,
  cashAdvances,
  auditLogs,
  setCashflows,
  setInvoices,
  setAuditLogs,
  isMonthClosed,
  notify,
  notifyError,
  persistDemo,
  appendDemoAudit,
}: Props) {
  const addCashflow = useCallback(
    async (input: AddCashflowInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Akses ditolak: peran Anda tidak memiliki izin mencatat arus kas umum.');
        return false;
      }
      const cat = categories.find((c) => c.id === input.categoryId);
      if (!cat) {
        notifyError('Kategori transaksi tidak ditemukan.');
        return false;
      }
      if (input.type === 'pemasukan' && isCadetFeeCategory(cat.id)) {
        notifyError(
          'Iuran taruna dicatat lewat menu Iuran Taruna agar tagihan taruna ikut lunas dan tidak terhitung dua kali.'
        );
        return false;
      }
      if (!Number.isFinite(input.amount) || input.amount <= 0 || !Number.isSafeInteger(Math.round(input.amount)) || Math.round(input.amount) > 10_000_000_000) {
        notifyError('Nominal transaksi harus berupa bilangan bulat antara Rp 1 dan Rp 10.000.000.000.');
        return false;
      }
      const desc = input.description.trim().slice(0, 240);
      if (desc.length < 2) {
        notifyError('Uraian transaksi wajib diisi (minimal 2 karakter).');
        return false;
      }

      const id = makeDocId('tx');
      const periodMonth = input.date.slice(0, 7);
      if (isMonthClosed(periodMonth)) {
        notifyError(
          `Periode ${periodMonth} sudah ditutup buku (locked). Gunakan tanggal di bulan berjalan yang masih terbuka atau buat Jurnal Koreksi.`
        );
        return false;
      }
      const refPrefix = input.type === 'pemasukan' ? 'KM' : 'KK';
      // Claim nomor di dalam try: gagal offline/permission harus memberi
      // tahu pengguna dan mengembalikan false, bukan meledak tanpa pesan.
      let referenceNo: string;
      try {
        referenceNo = (
          input.referenceNo?.trim() ||
          (mode === 'cloud'
            ? await claimReferenceNo(refPrefix, periodMonth)
            : nextReferenceNo(refPrefix, periodMonth, cashflows.map((c) => c.referenceNo)))
        ).slice(0, 50);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        notifyError(`Gagal mengambil nomor referensi: ${detail}`);
        return false;
      }

      const nowIso = new Date().toISOString();

      const proofStatus: ProofStatus = input.proofStatus ?? 'tanpa_bukti';
      const proofDataUrl = (input.proofDataUrl ?? '').trim();
      const proofFileName = (input.proofFileName ?? '').trim().slice(0, 120);
      const proofReason =
        proofStatus === 'tanpa_bukti'
          ? (input.proofReason?.trim() || 'Belum melampirkan bukti fisik saat pencatatan').slice(0, 200)
          : '';

      if (input.proofStatus) {
        const proofCheck = validateTransactionProof({
          paymentMethod: input.paymentMethod,
          proofStatus,
          proofDataUrl,
          proofReason: input.proofReason,
        });
        if (!proofCheck.valid) {
          notifyError(proofCheck.error ?? 'Status bukti transaksi tidak valid.');
          return false;
        }
      }

      const resolvedFundId =
        input.fundSourceId || suggestFundSourceForCategory(cat.id, fundSources);
      const selectedFund = fundSources.find((f) => f.id === resolvedFundId);

      // K-4: hash dihitung setelah kategori & sumber dana ditentukan, memakai
      // kanonikalisasi yang sama dengan verifikasi (services/integrity.ts).
      const integrityHash = await computeCashflowHash({
        id,
        type: input.type,
        amount: Math.round(input.amount),
        date: input.date,
        referenceNo,
        categoryId: cat.id,
        fundSourceId: selectedFund?.id ?? '',
      });

      // Di mode cloud, gambar disimpan di dokumen terpisah `proofFiles/{id}`
      // dan ditulis dalam batch yang sama — jadi transaksi & buktinya selalu
      // konsisten, tanpa langkah unggah terpisah yang bisa gagal separuh jalan.
      const storeProofInCloud = mode === 'cloud' && proofStatus === 'ada_bukti' && isDataUrl(proofDataUrl);

      const newTx: Cashflow = {
        id,
        type: input.type,
        categoryId: cat.id,
        categoryName: cat.name,
        amount: Math.round(input.amount),
        date: input.date,
        periodMonth,
        description: desc,
        referenceNo,
        paymentMethod: input.paymentMethod,
        fundSourceId: selectedFund?.id ?? '',
        fundSourceName: selectedFund?.name ?? '',
        proofStatus,
        proofDataUrl: proofStatus === 'ada_bukti' && !storeProofInCloud ? proofDataUrl : '',
        proofRefPath: storeProofInCloud ? proofRefPath(id) : '',
        proofFileName: proofStatus === 'ada_bukti' ? proofFileName : '',
        proofReason,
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

      const fundLabel = selectedFund ? ` [${selectedFund.name}]` : '';

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newTx;
          batch.set(doc(db, 'cashflows', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (storeProofInCloud) {
            batch.set(doc(db, PROOF_COLLECTION, id), {
              ...buildProofDoc({
                dataUrl: proofDataUrl,
                fileName: proofFileName,
                uploadedBy: currentUser.uid,
              }),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const txLog = await buildAuditLogEntry(
            currentUser,
            'catat_transaksi',
            'cashflow',
            id,
            `Mencatat ${input.type} ${cat.name}${fundLabel} (${referenceNo}) sebesar ${formatIDR(newTx.amount)}`,
            newTx.amount
          );
          stageAuditLog(batch, txLog);
          await batch.commit();
        } catch (err) {
          rollbackAuditChainHead();
          // Batch bersifat atomik: bila gagal, transaksi maupun buktinya
          // sama-sama tidak tersimpan — tidak ada berkas yatim.
          handleFirestoreError(err, OperationType.CREATE, `cashflows/${id}`);
        }
      } else {
        const nextCashflows = [newTx, ...cashflows];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'catat_transaksi',
          'cashflow',
          id,
          `Mencatat ${input.type} ${cat.name}${fundLabel} (${referenceNo}) sebesar ${formatIDR(newTx.amount)}`,
          newTx.amount
        );
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`Transaksi ${referenceNo} sebesar ${formatIDR(newTx.amount)}${fundLabel} berhasil dicatat.`);
      return true;
    },
    [currentUser, categories, fundSources, cashflows, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const correctCashflow = useCallback(
    async (txId: string, input: CorrectCashflowInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang melakukan koreksi transaksi.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;
      if (isMonthClosed(target.periodMonth)) {
        notifyError(
          `Periode ${target.periodMonth} sudah ditutup buku. Gunakan jalur Jurnal Koreksi / Pembalikan pada bulan aktif agar jejak audit tetap utuh.`
        );
        return false;
      }
      const desc = input.description.trim().slice(0, 240);
      const refNo = input.referenceNo.trim().slice(0, 50);
      const reason = input.correctionReason.trim().slice(0, 240);
      if (desc.length < 2 || refNo.length < 3) {
        notifyError('Uraian (min 2 karakter) dan No. Bukti (min 3 karakter) wajib diisi.');
        return false;
      }
      if (reason.length < 5) {
        notifyError('Alasan koreksi wajib diisi (minimal 5 karakter) demi transparansi audit.');
        return false;
      }
      // T-7: sumber dana TIDAK bisa diubah lewat koreksi — pemindahan uang antar-akun
      // harus lewat jurnal pembalikan. Target tetap memakai dana sumber aslinya.
      const fundSourceId = target.fundSourceId ?? '';
      const integrityHash = await computeCashflowHash({
        id: target.id,
        type: target.type,
        amount: target.amount,
        date: target.date,
        referenceNo: refNo,
        categoryId: target.categoryId,
        fundSourceId,
      });

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashflows', txId), {
            description: desc,
            paymentMethod: input.paymentMethod,
            referenceNo: refNo,
            correctionReason: reason,
            integrityHash,
            hashVersion: HASH_VERSION,
            updatedAt: serverTimestamp(),
          });
          const correctionLog = await buildAuditLogEntry(
            currentUser,
            'koreksi_transaksi',
            'cashflow',
            txId,
            `Koreksi catatan ${refNo} (${target.categoryName}): ${reason}`,
            target.amount
          );
          stageAuditLog(batch, correctionLog);
          await batch.commit();
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.UPDATE, `cashflows/${txId}`);
        }
      } else {
        const nextCashflows = cashflows.map((t) =>
          t.id === txId
            ? {
                ...t,
                description: desc,
                paymentMethod: input.paymentMethod,
                referenceNo: refNo,
                correctionReason: reason,
                integrityHash,
                hashVersion: HASH_VERSION,
                updatedAt: new Date().toISOString(),
              }
            : t
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'koreksi_transaksi',
          'cashflow',
          txId,
          `Koreksi catatan ${refNo} (${target.categoryName}): ${reason}`,
          target.amount
        );
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }
      notify(`Koreksi transaksi ${refNo} berhasil disimpan dan tercatat di audit log.`);
      return true;
    },
    [currentUser, cashflows, fundSources, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const createContraCashflow = useCallback(
    async (txId: string, reason: string, date?: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang membuat jurnal koreksi / pembalikan.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;
      const cleanReason = reason.trim().slice(0, 240);
      if (cleanReason.length < 5) {
        notifyError('Alasan jurnal koreksi wajib diisi (minimal 5 karakter).');
        return false;
      }
      // Jurnal pembalik hanya aman untuk kas biasa dan cicilan tunggal
      // (cicilan tidak menulis alokasi). Transaksi yang terikat alokasi
      // pembayaran multi, refund titipan, atau panjar ditolak: membalik
      // kasnya saja akan merusak piutang/saldo titipan/panjar yang terkait,
      // dan alokasi titipan tidak bisa ditulis ulang (rules immutable).
      if (target.isCorrection) {
        notifyError('Jurnal koreksi tidak dapat dibalik lagi. Bila nilai koreksi perlu diubah, buat transaksi penyesuaian manual.');
        return false;
      }
      if (cashflows.some((c) => c.correctionOfId === txId)) {
        notifyError(`Transaksi ${target.referenceNo} sudah pernah dibalik. Pembalikan kedua ditolak agar kas dan piutang tidak selisih.`);
        return false;
      }
      const linkedAllocations = paymentAllocations.filter((a) => a.cashflowId === target.id);
      if (linkedAllocations.length > 0) {
        notifyError('Transaksi ini terkait pembayaran multi-tagihan (alokasi pembayaran). Koreksi dilakukan per tagihan, bukan dengan satu jurnal pembalik kas.');
        return false;
      }
      if (target.type === 'pengeluaran' && target.cadetId && !target.invoiceId && isCadetFeeCategory(target.categoryId)) {
        notifyError('Transaksi ini adalah refund saldo titipan. Pembalikannya harus memulihkan saldo titipan taruna, bukan jurnal kas biasa.');
        return false;
      }
      if (cashAdvances.some((a) => a.disbursementTxId === target.id || a.settlementTxId === target.id)) {
        notifyError('Transaksi ini terkait panjar kegiatan. Koreksi dilakukan lewat data panjar, bukan jurnal pembalik kas.');
        return false;
      }
      const txDate = date || getTodayISO();
      const periodMonth = txDate.slice(0, 7);
      if (isMonthClosed(periodMonth)) {
        notifyError(`Periode ${periodMonth} sudah ditutup buku. Pilih tanggal pada bulan yang masih terbuka.`);
        return false;
      }

      // Penerimaan cicilan menaikkan paidAmount invoice. Membalik kasnya saja
      // membuat piutang tetap "lunas"; keduanya harus bergerak bersama.
      const linkedInvoice =
        target.type === 'pemasukan' && target.invoiceId
          ? invoices.find((i) => i.id === target.invoiceId)
          : undefined;
      let invoiceReversal: ReturnType<typeof reverseInstallmentPayment> | null = null;
      if (linkedInvoice) {
        if (isMonthClosed(linkedInvoice.periodMonth)) {
          notifyError(
            `Invoice ${linkedInvoice.cadetName} - ${linkedInvoice.categoryName} berada pada periode ${linkedInvoice.periodMonth} yang sudah ditutup. Pembalikan kas tidak boleh mengubah piutang periode tertutup.`
          );
          return false;
        }
        invoiceReversal = reverseInstallmentPayment(linkedInvoice, target.amount);
        if (!invoiceReversal.valid) {
          notifyError(invoiceReversal.error ?? 'Pembalikan cicilan tidak valid.');
          return false;
        }
      }

      // Id deterministik dari transaksi sasaran: klik ganda dari dua tab
      // menimpa dokumen yang sama, bukan membuat jurnal pembalik kedua.
      const id = `kor-${txId}`.slice(0, 128);
      const contraType: TransactionType = target.type === 'pemasukan' ? 'pengeluaran' : 'pemasukan';
      // Claim nomor di dalam try: gagal offline/permission harus memberi
      // tahu pengguna dan mengembalikan false, bukan meledak tanpa pesan.
      let referenceNo: string;
      try {
        referenceNo = mode === 'cloud'
          ? await claimReferenceNo('KOR', periodMonth)
          : nextReferenceNo('KOR', periodMonth, cashflows.map((c) => c.referenceNo));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        notifyError(`Gagal mengambil nomor referensi: ${detail}`);
        return false;
      }
      const desc = `[JURNAL KOREKSI ${target.referenceNo}] ${target.description}`.slice(0, 240);
      const nowIso = new Date().toISOString();
      const integrityHash = await computeCashflowHash({
        id,
        type: contraType,
        amount: target.amount,
        date: txDate,
        referenceNo,
        categoryId: target.categoryId,
        fundSourceId: target.fundSourceId ?? '',
      });

      const contraTx: Cashflow = {
        id,
        type: contraType,
        categoryId: target.categoryId,
        categoryName: target.categoryName,
        amount: target.amount,
        date: txDate,
        periodMonth,
        description: desc,
        referenceNo,
        paymentMethod: target.paymentMethod,
        fundSourceId: target.fundSourceId ?? '',
        fundSourceName: target.fundSourceName ?? '',
        isCorrection: true,
        correctionOfId: target.id,
        correctionReason: cleanReason,
        invoiceId: '',
        cadetId: target.cadetId ?? '',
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
          const batch = writeBatch(db);
          const { id: _id, ...payload } = contraTx;
          batch.set(doc(db, 'cashflows', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (linkedInvoice && invoiceReversal) {
            batch.update(doc(db, 'invoices', linkedInvoice.id), {
              paidAmount: invoiceReversal.newPaidAmount,
              status: invoiceReversal.newStatus,
              updatedAt: serverTimestamp(),
            });
          }
          const reversalSummary = `Jurnal pembalikan ${referenceNo} terhadap ${target.referenceNo} (${formatIDR(target.amount)}): ${cleanReason}` +
            (linkedInvoice && invoiceReversal
              ? ` — invoice ${linkedInvoice.cadetName} ${linkedInvoice.categoryName} kembali ${formatIDR(invoiceReversal.remainingAmount)}`
              : '');
          const reversalLog = await buildAuditLogEntry(
            currentUser,
            'koreksi_transaksi',
            'cashflow',
            id,
            reversalSummary,
            target.amount
          );
          stageAuditLog(batch, reversalLog);
          await batch.commit();
        } catch (err) {
          rollbackAuditChainHead();
          handleFirestoreError(err, OperationType.CREATE, `cashflows/${id}`);
        }
      } else {
        const nextCashflows = [contraTx, ...cashflows];
        const nextInvoices =
          linkedInvoice && invoiceReversal
            ? invoices.map((i) =>
                i.id === linkedInvoice.id
                  ? {
                      ...i,
                      paidAmount: invoiceReversal!.newPaidAmount,
                      status: invoiceReversal!.newStatus,
                      updatedAt: new Date().toISOString(),
                    }
                  : i
              )
            : invoices;
        const reversalSummary = `Jurnal pembalikan ${referenceNo} terhadap ${target.referenceNo} (${formatIDR(target.amount)}): ${cleanReason}` +
          (linkedInvoice && invoiceReversal
            ? ` — invoice ${linkedInvoice.cadetName} ${linkedInvoice.categoryName} kembali ${formatIDR(invoiceReversal.remainingAmount)}`
            : '');
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'koreksi_transaksi',
          'cashflow',
          id,
          reversalSummary,
          target.amount
        );
        setCashflows(nextCashflows);
        if (linkedInvoice && invoiceReversal) setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, invoices: nextInvoices, auditLogs: nextLogs });
      }
      notify(`Jurnal koreksi ${referenceNo} berhasil dibukukan (${contraType} ${formatIDR(target.amount)}).`);
      return true;
    },
    [currentUser, cashflows, invoices, paymentAllocations, cashAdvances, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  /**
   * Kompatibilitas UI: tombol lama "hapus" kini tidak menghapus dokumen.
   * Transaksi keuangan bersifat permanen; pembatalan dilakukan dengan
   * membukukan jurnal pembalikan ber-`isCorrection: true`.
   */
  const deleteCashflow = useCallback(
    async (txId: string): Promise<boolean> => {
      return createContraCashflow(
        txId,
        'Pembalikan dari tombol hapus: transaksi lama tetap disimpan sebagai jejak audit.',
        getTodayISO()
      );
    },
    [createContraCashflow]
  );

  return { addCashflow, correctCashflow, createContraCashflow, deleteCashflow };
}
