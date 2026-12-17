import { useCallback } from 'react';

import {
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';

import {
  Cashflow,
  Invoice,
  PaymentAllocation,
  PaymentMethod,
  ProofStatus,
  SCHOOL_ID,
} from '../types/finance';

import { InvoiceMutationsProps } from './financeContextTypes';

import { db } from '../services/firebase';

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

import { computeCashflowHash, HASH_VERSION } from '../services/integrity';

import {
  applyInstallmentPayment,
  planMultiPayment,
  validateTitipanRefund,
  canPerformAction,
  formatIDR,
  getInvoiceRemaining,
  getTodayISO,
  isCadetFeeCategory,
  nextReferenceNo,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';

import { makeDocId } from './financeContextUtils';

import { fetchAuditChainHead, stageAuditLog } from './auditLogWriter';

import { claimReferenceNo } from '../services/referenceCounter';

import { decideIdempotentReplay, deriveIdempotencyKey } from '../services/idempotency';


/**
 * Alur PEMBAYARAN: cicilan (transaksi idempoten), multi-tagihan + saldo
 * titipan, dan refund titipan. Dipisah dari `useInvoiceMutations` (temuan
 * audit ponytail: empat alur keuangan tercampur dalam satu berkas);
 * kontraknya tetap `InvoiceMutationsProps`, sehingga penyusunan ulang
 * dilakukan di `useInvoiceMutations` dan FinanceContext tidak berubah.
 */
export function usePaymentMutations({
  mode,
  currentUser,
  cadets,
  categories,
  fundSources,
  cashflows,
  invoices,
  cadetCredits,
  paymentAllocations,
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
      // Periode invoice tertutup: rules hanya membuka jalur bendahara
      // (Model B pelunasan tunggakan). Staf ditolak di sini dengan pesan
      // jelas, bukan error permission mentah; demo berperilaku sama.
      if (isMonthClosed(inv.periodMonth) && currentUser.role !== 'bendahara') {
        const err = `Periode ${inv.periodMonth} sudah ditutup buku. Pembayaran iuran periode tertutup hanya oleh Bendahara Sekolah.`;
        notifyError(err);
        return { ok: false, error: err };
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
      if (isMonthClosed(periodMonth)) {
        const err = `Periode ${periodMonth} sudah ditutup buku (locked). Pembayaran tidak dapat dicatat pada bulan tertutup.`;
        notifyError(err);
        return { ok: false, error: err };
      }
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
      // Demo tidak punya transaksi server: replay diperiksa dari state, sama
      // seperti cabang replay cloud. Tanpa ini retry demo mencatat dobel.
      if (mode !== 'cloud') {
        const existingTx = cashflows.find((c) => c.id === txId);
        if (existingTx) {
          const replay = decideIdempotentReplay(
            { invoiceId: existingTx.invoiceId, amount: existingTx.amount, cadetId: existingTx.cadetId, type: existingTx.type },
            { invoiceId: inv.id, amount: payAmt }
          );
          if (replay !== 'replay') {
            return { ok: false, error: 'Kunci idempotensi bentrok dengan pembayaran lain.' };
          }
          notify(`Pembayaran ini sudah tercatat sebelumnya (${existingTx.referenceNo}).`);
          return { ok: true, referenceNo: existingTx.referenceNo, updatedInvoice: invoices.find((i) => i.id === inv.id) };
        }
      }
      // Claim nomor di dalam try: gagal offline/permission harus memberi
      // tahu pengguna dan mengembalikan { ok: false }, bukan meledak diam-diam.
      let referenceNo: string;
      try {
        referenceNo = mode === 'cloud'
          ? await claimReferenceNo('KWT', periodMonth)
          : nextReferenceNo('KWT', periodMonth, cashflows.map((c) => c.referenceNo));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        const message = `Gagal mengambil nomor referensi: ${detail}`;
        notifyError(message);
        return { ok: false, error: message };
      }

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

              // Replay idempotensi SEBELUM cek freshness: dokumen kas sudah
              // ada berarti transaksi sebelumnya sudah commit utuh (invoice +
              // kas + audit), jadi tagihan segar memang sudah berubah dari
              // snapshot dialog. Cek freshness lebih dulu akan selalu menolak
              // retry yang sah dan membuat cabang replay ini tidak tercapai.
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
    [currentUser, invoices, cashflows, fundSources, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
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
      // Invoice periode tertutup hanya boleh dilunasi bendahara (Model B);
      // rencana multi staf yang menyentuh periode tertutup ditolak di sini
      // daripada gagal mentah di rules. Demo berperilaku sama.
      if (currentUser.role !== 'bendahara') {
        const closedAlloc = plan.allocations.find((a) => isMonthClosed(a.periodMonth));
        if (closedAlloc) {
          const err = `Periode ${closedAlloc.periodMonth} sudah ditutup buku. Pelunasan tunggakan periode tertutup hanya oleh Bendahara Sekolah.`;
          notifyError(err);
          return { ok: false, error: err };
        }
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
      if (isMonthClosed(periodMonth)) {
        const err = `Periode ${periodMonth} sudah ditutup buku (locked). Pembayaran tidak dapat dicatat pada bulan tertutup.`;
        notifyError(err);
        return { ok: false, error: err };
      }
      const nowIso = new Date().toISOString();
      const idempotencyKey = deriveIdempotencyKey(
        params.idempotencyKey,
        `multi-${cadet.id}-${totalAmt}-${params.paymentMethod}-${today}-${categoryIds.join('_')}`
      );
      const txId = `tx-${idempotencyKey || makeDocId('pay')}`;
      const logId = `log-${txId}`.slice(0, 128);
      // Replay demo dari state (sama seperti cicilan): retry setelah commit
      // pertama tidak boleh mencatat kas/alokasi/titipan kedua.
      if (mode !== 'cloud') {
        const existingTx = cashflows.find((c) => c.id === txId);
        if (existingTx) {
          const replay = decideIdempotentReplay(
            { cadetId: existingTx.cadetId, amount: existingTx.amount, type: existingTx.type },
            { cadetId: cadet.id, amount: totalAmt }
          );
          if (replay !== 'replay') {
            return { ok: false, error: 'Kunci idempotensi bentrok dengan pembayaran lain.' };
          }
          const existingAllocs = paymentAllocations.filter((a) => a.cashflowId === txId);
          notify(`Pembayaran multi ini sudah tercatat sebelumnya (${existingTx.referenceNo}).`);
          return {
            ok: true,
            referenceNo: existingTx.referenceNo,
            titipanAmount: Math.max(0, totalAmt - existingAllocs.reduce((s, a) => s + a.amount, 0)),
            allocatedCount: existingAllocs.length,
          };
        }
      }
      // Claim nomor di dalam try: gagal offline/permission harus memberi
      // tahu pengguna dan mengembalikan { ok: false }, bukan meledak diam-diam.
      let referenceNo: string;
      try {
        referenceNo = mode === 'cloud'
          ? await claimReferenceNo('KWT', periodMonth)
          : nextReferenceNo('KWT', periodMonth, cashflows.map((c) => c.referenceNo));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        const message = `Gagal mengambil nomor referensi: ${detail}`;
        notifyError(message);
        return { ok: false, error: message };
      }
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
      let finalReferenceNo = referenceNo;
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
          // Hasil transaksi adalah kebenaran server: pada replay, referenceNo
          // lokal adalah nomor klaim yang terbuang dan tidak pernah tersimpan.
          finalReferenceNo = result.referenceNo;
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
        persistDemo({ invoices: nextInvoices, cashflows: nextCashflows, paymentAllocations: nextAllocations, cadetCredits: nextCreditsList, auditLogs: nextLogs });
      }

      notify(
        `Pembayaran multi ${formatIDR(totalAmt)} untuk ${cadet.fullName} berhasil dicatat${fundLabel}: ${plan.allocations.length} tagihan dilunasi${plan.titipanAmount > 0 ? `, titipan ${formatIDR(plan.titipanAmount)} masuk saldo` : ''}.`
      );
      return { ok: true, referenceNo: finalReferenceNo, titipanAmount: plan.titipanAmount, allocatedCount: plan.allocations.length };
    },
    [currentUser, cadets, categories, invoices, cadetCredits, cashflows, fundSources, mode, auditLogs, paymentAllocations, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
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
      if (isMonthClosed(periodMonth)) {
        const err = `Periode ${periodMonth} sudah ditutup buku (locked). Refund tidak dapat dicatat pada bulan tertutup.`;
        notifyError(err);
        return { ok: false, error: err };
      }
      const nowIso = new Date().toISOString();
      const idempotencyKey = deriveIdempotencyKey(
        params.idempotencyKey,
        `refund-${cadet.id}-${params.categoryId}-${amount}-${today}-${notes.slice(0, 40)}`
      );
      const txId = `tx-${idempotencyKey || makeDocId('refund')}`;
      const logId = `log-${txId}`.slice(0, 128);
      // Replay demo dari state: retry tidak boleh mengurangi saldo titipan dua kali.
      if (mode !== 'cloud') {
        const existingTx = cashflows.find((c) => c.id === txId);
        if (existingTx) {
          const replay = decideIdempotentReplay(
            { cadetId: existingTx.cadetId, amount: existingTx.amount, type: existingTx.type },
            { cadetId: cadet.id, amount, type: 'pengeluaran' }
          );
          if (replay !== 'replay') {
            return { ok: false, error: 'Kunci idempotensi bentrok dengan transaksi lain.' };
          }
          notify(`Refund ini sudah tercatat sebelumnya (${existingTx.referenceNo}).`);
          return { ok: true, referenceNo: existingTx.referenceNo, newBalance: credit?.balance ?? 0 };
        }
      }
      // Claim nomor di dalam try: gagal offline/permission harus memberi
      // tahu pengguna dan mengembalikan { ok: false }, bukan meledak diam-diam.
      let referenceNo: string;
      try {
        referenceNo = mode === 'cloud'
          ? await claimReferenceNo('KWT', periodMonth)
          : nextReferenceNo('KWT', periodMonth, cashflows.map((c) => c.referenceNo));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        const message = `Gagal mengambil nomor referensi: ${detail}`;
        notifyError(message);
        return { ok: false, error: message };
      }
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

      let finalReferenceNo = referenceNo;
      let finalNewBalance = newBalance;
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
                // Saldo kembalian pada replay adalah saldo server terkini,
                // bukan hitungan snapshot lokal yang bisa basi.
                const existingCreditSnap = await transaction.get(creditRef);
                const currentBalance = existingCreditSnap.exists() ? Number(existingCreditSnap.data().balance ?? 0) : newBalance;
                return { replay: true, referenceNo: String(data.referenceNo ?? referenceNo), newBalance: currentBalance };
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
          // Hasil transaksi adalah kebenaran server (lihat multi di atas).
          finalReferenceNo = result.referenceNo;
          finalNewBalance = result.newBalance;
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
        persistDemo({ cashflows: nextCashflows, cadetCredits: nextCredits, auditLogs: nextLogs });
      }

      notify(
        `Refund titipan ${formatIDR(amount)} untuk ${cadet.fullName} (${cat.name}) berhasil dicatat${fundLabel}. Sisa titipan: ${formatIDR(finalNewBalance)}.`
      );
      return { ok: true, referenceNo: finalReferenceNo, newBalance: finalNewBalance };
    },
    [currentUser, cadets, categories, cadetCredits, cashflows, fundSources, mode, auditLogs, isMonthClosed, appendDemoAudit, persistDemo, notify, notifyError]
  );

  return { recordInstallment, recordMultiPayment, recordTitipanRefund };
}
