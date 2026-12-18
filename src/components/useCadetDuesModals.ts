import React, { useMemo, useState } from 'react';
import { WaModalData } from './CadetDuesWaModal';




import { type PaymentReceipt } from './CadetDuesInstallmentModal';


import { useFinance } from '../context/FinanceContext';
import {
  Cadet,
  Invoice,
  PaymentMethod,
  ProofStatus,
} from '../types/finance';

import {
  buildWhatsAppBillingMessage,
  buildWhatsAppReceiptMessage,
  getInvoiceDiscount,
  getInvoiceRemaining,
  planMultiPayment,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { compressProofImage } from '../utils/imageProof';
const loadPdfReports = () => import('../utils/pdfReports');

/** Kunci idempotensi satu sesi dialog: dibuat saat dialog DIBUKA, dipakai
 *  ulang oleh semua submit sesi itu (termasuk retry setelah error). */
function newIdempotencyKey(): string {
  return typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * State & handler modal CadetDuesView: bayar tagihan, multi-pembayaran,
 * WhatsApp, diskon, tambah tagihan, dan refund titipan. Dipindah dari
 * CadetDuesView.tsx (refactor: region modal); isi identik byte dengan
 * aslinya.
 */
type Props = Pick<
  ReturnType<typeof useFinance>,
  | 'addInvoice'
  | 'applyInvoiceDiscount'
  | 'cadetCredits'
  | 'currentUser'
  | 'ensureGuardianPhone'
  | 'fundSources'
  | 'invoices'
  | 'logWhatsAppSent'
  | 'recordInstallment'
  | 'recordMultiPayment'
  | 'recordTitipanRefund'
  | 'selectedMonth'
> & {
  cadetMap: Map<string, Cadet>;
};

export function useCadetDuesModals({
  addInvoice,
  applyInvoiceDiscount,
  cadetCredits,
  cadetMap,
  currentUser,
  ensureGuardianPhone,
  fundSources,
  invoices,
  logWhatsAppSent,
  recordInstallment,
  recordMultiPayment,
  recordTitipanRefund,
  selectedMonth,
}: Props) {
  // Modals
  const [payModalInvoice, setPayModalInvoice] = useState<Invoice | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('tunai');
  const [payFundSourceId, setPayFundSourceId] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payProofStatus, setPayProofStatus] = useState<ProofStatus>('ada_bukti');
  const [payProofDataUrl, setPayProofDataUrl] = useState('');
  const [payProofFileName, setPayProofFileName] = useState('');
  const [payProofReason, setPayProofReason] = useState('');
  const [payProofUploading, setPayProofUploading] = useState(false);
  // Satu kunci per pembukaan dialog; retry/klik ganda memakai kunci yang sama
  // sehingga server tidak mencatat penerimaan kedua.
  const [payIdempotencyKey, setPayIdempotencyKey] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  // Mencegah klik ganda/panik saat submit menggantung (jaringan putus di
  // tengah jalan) — kunci idempotensi yang sama sudah mencegah dobel di
  // server, ini mencegah percobaan kedua yang tidak perlu sejak awal.
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [payReceiptReady, setPayReceiptReady] = useState<PaymentReceipt | null>(null);

  // Multi-Tagihan & Di Muka (Model B + titipan)
  const [multiOpen, setMultiOpen] = useState(false);
  const [multiCadetId, setMultiCadetId] = useState('');
  const [multiCatIds, setMultiCatIds] = useState<string[]>(['cat-spp']);
  const [multiAmount, setMultiAmount] = useState('');
  const [multiMethod, setMultiMethod] = useState<PaymentMethod>('tunai');
  const [multiFundSourceId, setMultiFundSourceId] = useState('');
  const [multiError, setMultiError] = useState<string | null>(null);
  const [multiSubmitting, setMultiSubmitting] = useState(false);
  // Kunci per pembukaan dialog (sama seperti cicilan): submit ulang setelah
  // respons hilang memakai kunci yang sama, bukan kunci baru per klik.
  const [multiIdempotencyKey, setMultiIdempotencyKey] = useState('');
  const openMultiPayment = () => {
    setMultiIdempotencyKey(newIdempotencyKey());
    setMultiOpen(true);
  };
  const multiPlan = useMemo(() => {
    const amt = Math.round(Number(multiAmount) || 0);
    if (!multiCadetId || multiCatIds.length === 0 || amt <= 0) return null;
    return planMultiPayment({ invoices, cadetId: multiCadetId, categoryIds: multiCatIds, totalAmount: amt });
  }, [multiCadetId, multiCatIds, multiAmount, invoices]);
  const handleMultiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMultiError(null);
    setMultiSubmitting(true);
    try {
      const res = await recordMultiPayment({
        cadetId: multiCadetId,
        categoryIds: multiCatIds,
        amount: Math.round(Number(multiAmount) || 0),
        paymentMethod: multiMethod,
        fundSourceId: multiFundSourceId || undefined,
        idempotencyKey: multiIdempotencyKey || undefined,
      });
      if (!res.ok) {
        setMultiError(res.error ?? 'Gagal menyimpan pembayaran multi.');
      } else {
        setMultiOpen(false);
        setMultiAmount('');
      }
    } finally {
      setMultiSubmitting(false);
    }
  };

  // WhatsApp Modal (billing OR payment receipt)
  const [waModal, setWaModal] = useState<WaModalData | null>(null);
  const [copiedWa, setCopiedWa] = useState(false);

  // Scholarship / Discount Modal
  const [discountModalInvoice, setDiscountModalInvoice] = useState<Invoice | null>(null);
  const [discAmount, setDiscAmount] = useState('');
  const [discReason, setDiscReason] = useState('');
  const [discError, setDiscError] = useState<string | null>(null);
  const [discSubmitting, setDiscSubmitting] = useState(false);

  // Per-Cadet Payment Card Modal
  const [paymentCardCadetId, setPaymentCardCadetId] = useState<string | null>(null);

  // Add Invoice Modal
  const [showInvModal, setShowInvModal] = useState(false);
  const [iCadetId, setICadetId] = useState('');
  const [iCatId, setICatId] = useState('');
  const [iPeriod, setIPeriod] = useState(selectedMonth);
  const [iAmount, setIAmount] = useState('');
  const [iDiscountAmount, setIDiscountAmount] = useState('');
  const [iDiscountReason, setIDiscountReason] = useState('');
  const [iDueDate, setIDueDate] = useState(`${selectedMonth}-10`);
  const [iAllowInstallment, setIAllowInstallment] = useState(true);
  const [iNotes, setINotes] = useState('');

  const openPayModal = (inv: Invoice) => {
    const remaining = getInvoiceRemaining(inv);
    setPayModalInvoice(inv);
    setPayAmount(String(remaining));
    setPayMethod('tunai');
    setPayFundSourceId(suggestFundSourceForCategory(inv.categoryId, fundSources));
    setPayNotes('');
    setPayProofStatus('ada_bukti');
    setPayProofDataUrl('');
    setPayProofFileName('');
    setPayProofReason('');
    setPayIdempotencyKey(newIdempotencyKey());
    setPayError(null);
    setPayReceiptReady(null);
  };

  const handlePayProofFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPayError(null);
    setPayProofUploading(true);
    try {
      const result = await compressProofImage(file);
      setPayProofStatus('ada_bukti');
      setPayProofDataUrl(result.dataUrl);
      setPayProofFileName(result.fileName);
      setPayProofReason('');
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Gagal memproses foto bukti pembayaran.');
    } finally {
      setPayProofUploading(false);
    }
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalInvoice) return;
    setPayError(null);
    const num = Number(payAmount);
    const proofCheck = validateTransactionProof({
      paymentMethod: payMethod,
      proofStatus: payProofStatus,
      proofDataUrl: payProofDataUrl,
      proofReason: payProofReason,
    });
    if (!proofCheck.valid) {
      setPayError(proofCheck.error ?? 'Lampiran bukti pembayaran belum dilengkapi.');
      return;
    }
    setPaySubmitting(true);
    try {
      const res = await recordInstallment({
        invoiceId: payModalInvoice.id,
        amount: num,
        paymentMethod: payMethod,
        fundSourceId: payFundSourceId || undefined,
        notes: payNotes,
        proofStatus: payProofStatus,
        proofDataUrl: payProofStatus === 'ada_bukti' ? payProofDataUrl : '',
        proofFileName: payProofStatus === 'ada_bukti' ? payProofFileName : '',
        proofReason: payProofStatus === 'tanpa_bukti' ? payProofReason.trim() : '',
        idempotencyKey: payIdempotencyKey || undefined,
      });
      if (!res.ok) {
        setPayError(res.error ?? 'Gagal mencatat cicilan.');
        return;
      }
      if (res.updatedInvoice && res.referenceNo) {
        setPayReceiptReady({
          invoice: res.updatedInvoice,
          amount: Math.round(num),
          referenceNo: res.referenceNo,
          method: payMethod,
        });
      }
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Gagal mencatat pembayaran.');
    } finally {
      setPaySubmitting(false);
    }
  };

  const openWhatsAppModal = async (
    cadet: Cadet,
    mode: 'single_invoice' | 'periodic_arrears',
    targetInvoice?: Invoice
  ) => {
    // Lazy: nomor diambil sekarang (sekali per sesi per taruna), bukan
    // seluruh roster saat login.
    const phone = cadet.guardianPhonePlain || (await ensureGuardianPhone(cadet.id));
    const built = buildWhatsAppBillingMessage({
      cadet,
      guardianPhone: phone,
      invoices,
      mode,
      targetInvoice,
    });
    setWaModal({
      cadet,
      invoice: targetInvoice,
      mode,
      phone: built.normalizedPhone,
      message: built.message,
    });
    setCopiedWa(false);
  };

  const openWhatsAppReceiptModal = async (params: {
    cadet: Cadet;
    invoice: Invoice;
    paymentAmount: number;
    referenceNo: string;
    paymentMethod: string;
  }) => {
    const phone = params.cadet.guardianPhonePlain || (await ensureGuardianPhone(params.cadet.id));
    const built = buildWhatsAppReceiptMessage({
      cadet: params.cadet,
      guardianPhone: phone,
      invoice: params.invoice,
      paymentAmount: params.paymentAmount,
      referenceNo: params.referenceNo,
      paymentMethod: params.paymentMethod,
      receiverName: currentUser?.displayName ?? 'Bendahara Sekolah',
    });
    setWaModal({
      cadet: params.cadet,
      invoice: params.invoice,
      mode: 'receipt',
      phone: built.normalizedPhone,
      message: built.message,
    });
    setCopiedWa(false);
  };

  const handlePrintReceipt = async (r: PaymentReceipt) =>
    (await loadPdfReports()).exportPaymentReceiptPDF({
      invoice: r.invoice,
      cadet: cadetMap.get(r.invoice.cadetId),
      paymentAmount: r.amount,
      referenceNo: r.referenceNo,
      paymentMethod: r.method,
      receiverName: currentUser?.displayName ?? 'Bendahara Sekolah',
    });

  const handleSendReceiptWa = (r: PaymentReceipt) => {
    const targetCadet = cadetMap.get(r.invoice.cadetId);
    if (targetCadet) {
      openWhatsAppReceiptModal({
        cadet: targetCadet,
        invoice: r.invoice,
        paymentAmount: r.amount,
        referenceNo: r.referenceNo,
        paymentMethod: r.method,
      });
      setPayModalInvoice(null);
    }
  };

  const openDiscountModal = (inv: Invoice) => {
    setDiscountModalInvoice(inv);
    setDiscAmount(String(getInvoiceDiscount(inv) || ''));
    setDiscReason(inv.discountReason || '');
    setDiscError(null);
  };

  const handleApplyDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!discountModalInvoice) return;
    setDiscError(null);
    const num = Number(discAmount || 0);
    if (!Number.isFinite(num) || num < 0) {
      setDiscError('Nominal keringanan / beasiswa tidak boleh negatif.');
      return;
    }
    if (num > discountModalInvoice.totalAmount) {
      setDiscError('Nominal keringanan tidak boleh melebihi tagihan pokok.');
      return;
    }
    if (num > 0 && discReason.trim().length < 3) {
      setDiscError('Masukkan keterangan/alasan beasiswa atau keringanan minimal 3 karakter.');
      return;
    }
    setDiscSubmitting(true);
    try {
      const ok = await applyInvoiceDiscount(discountModalInvoice.id, num, discReason.trim());
      if (ok) {
        setDiscountModalInvoice(null);
      }
    } finally {
      setDiscSubmitting(false);
    }
  };

  const handleCopyWa = async () => {
    if (!waModal) return;
    try {
      await navigator.clipboard.writeText(waModal.message);
      setCopiedWa(true);
    } catch {
      setCopiedWa(false);
    }
  };

  const handleMarkWaSent = async () => {
    if (!waModal) return;
    const targetInvId =
      waModal.invoice?.id ??
      invoices.find((i) => i.cadetId === waModal.cadet.id && getInvoiceRemaining(i) > 0)?.id;
    if (targetInvId) {
      await logWhatsAppSent(targetInvId, waModal.cadet.guardianName);
    }
  };

  const handleAddInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const discNum = Number(iDiscountAmount || 0);
    const ok = await addInvoice({
      cadetId: iCadetId,
      categoryId: iCatId,
      periodMonth: iPeriod,
      totalAmount: Number(iAmount),
      discountAmount: Number.isFinite(discNum) && discNum > 0 ? discNum : 0,
      discountReason: discNum > 0 ? iDiscountReason.trim() : '',
      dueDate: iDueDate,
      allowInstallment: iAllowInstallment,
      notes: iNotes,
    });
    if (ok) {
      setShowInvModal(false);
      setIDiscountAmount('');
      setIDiscountReason('');
      setINotes('');
    }
  };

  // Refund Saldo Titipan
  const [refundCatId, setRefundCatId] = useState<string | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('tunai');
  const [refundFundSourceId, setRefundFundSourceId] = useState('');
  const [refundNotes, setRefundNotes] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  // Kunci per sesi refund (dibuat di handleRefundStart), dipakai ulang saat retry.
  const [refundIdempotencyKey, setRefundIdempotencyKey] = useState('');
  const refundCredit = paymentCardCadetId && refundCatId
    ? (cadetCredits.find((c) => c.cadetId === paymentCardCadetId && c.categoryId === refundCatId) ?? null)
    : null;
  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentCardCadetId || !refundCatId) return;
    setRefundError(null);
    setRefundSubmitting(true);
    try {
      const res = await recordTitipanRefund({
        cadetId: paymentCardCadetId,
        categoryId: refundCatId,
        amount: Math.round(Number(refundAmount) || 0),
        paymentMethod: refundMethod,
        fundSourceId: refundFundSourceId || undefined,
        notes: refundNotes,
        idempotencyKey: refundIdempotencyKey || undefined,
      });
      if (!res.ok) {
        setRefundError(res.error ?? 'Gagal menyimpan refund titipan.');
      } else {
        setRefundCatId(null);
        setRefundAmount('');
        setRefundNotes('');
      }
    } finally {
      setRefundSubmitting(false);
    }
  };

  const handleRefundStart = (categoryId: string, balance: number) => {
    setRefundCatId(categoryId);
    setRefundAmount(String(balance));
    setRefundMethod('tunai');
    setRefundFundSourceId('');
    setRefundNotes('');
    setRefundError(null);
    setRefundIdempotencyKey(newIdempotencyKey());
  };

  return { payModalInvoice, setPayModalInvoice, payAmount, setPayAmount, payMethod, setPayMethod, payFundSourceId, setPayFundSourceId, payNotes, setPayNotes, payProofStatus, setPayProofStatus, payProofDataUrl, setPayProofDataUrl, payProofFileName, setPayProofFileName, payProofReason, setPayProofReason, payProofUploading, payError, paySubmitting, payReceiptReady, multiOpen, setMultiOpen, multiCadetId, setMultiCadetId, multiCatIds, setMultiCatIds, multiAmount, setMultiAmount, multiMethod, setMultiMethod, multiFundSourceId, setMultiFundSourceId, multiError, setMultiError, multiSubmitting, multiPlan, handleMultiSubmit, openMultiPayment, waModal, setWaModal, copiedWa, discountModalInvoice, setDiscountModalInvoice, discAmount, setDiscAmount, discReason, setDiscReason, discError, discSubmitting, paymentCardCadetId, setPaymentCardCadetId, showInvModal, setShowInvModal, iCadetId, setICadetId, iCatId, setICatId, iPeriod, setIPeriod, iAmount, setIAmount, iDiscountAmount, setIDiscountAmount, iDiscountReason, setIDiscountReason, iDueDate, setIDueDate, iAllowInstallment, setIAllowInstallment, iNotes, setINotes, openPayModal, handlePayProofFile, handlePaySubmit, openWhatsAppModal, openWhatsAppReceiptModal, handlePrintReceipt, handleSendReceiptWa, openDiscountModal, handleApplyDiscount, handleCopyWa, handleMarkWaSent, handleAddInvoice, refundCatId, setRefundCatId, refundAmount, setRefundAmount, refundMethod, setRefundMethod, refundFundSourceId, setRefundFundSourceId, refundNotes, setRefundNotes, refundError, setRefundError, refundSubmitting, refundCredit, handleRefundSubmit, handleRefundStart };
}
