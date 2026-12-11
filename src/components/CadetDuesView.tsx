import React, { useMemo, useState } from 'react';
import { CadetDuesWaModal, WaModalData } from './CadetDuesWaModal';
import { CadetDuesRefundModal } from './CadetDuesRefundModal';
import { CadetDuesDiscountModal } from './CadetDuesDiscountModal';
import { CadetDuesPaymentCardModal } from './CadetDuesPaymentCardModal';
import { CadetDuesAddInvoiceModal } from './CadetDuesAddInvoiceModal';
import { CadetDuesInstallmentModal, type PaymentReceipt } from './CadetDuesInstallmentModal';
import { CadetDuesMultiPaymentModal } from './CadetDuesMultiPaymentModal';
import {
  Award,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  FileDown,
  FileText,
  MessageCircle,
  Plus,
  Search,
  ShieldAlert,
  Wallet,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  ArrearsAgingBucket,
  Cadet,
  Invoice,
  InvoiceStatus,
  PaymentMethod,
  ProofStatus,
} from '../types/finance';
import { maskPhoneNumber } from '../utils/crypto';
import {
  buildWhatsAppBillingMessage,
  buildWhatsAppReceiptMessage,
  canPerformAction,
  classifyArrearsAging,
  computeArrearsAgingSummary,
  formatCategorySchedule,
  formatDateID,
  formatIDR,
  formatInvoicePeriodLabel,
  formatMonthLabel,
  getAcademicYearLabel,
  getCadetCategoryAmount,
  getCategoryBillingCycle,
  getInvoiceDiscount,
  getInvoiceNetAmount,
  getInvoiceRemaining,
  getTodayISO,
  planMultiPayment,
  isCadetFeeCategory,
  requiresStampDuty,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { compressProofImage } from '../utils/imageProof';
const loadPdfReports = () => import('../utils/pdfReports');

export function CadetDuesView() {
  const {
    currentUser,
    selectedMonth,
    categories,
    fundSources,
    cadets,
    invoices,
    cashflows,
    clearances,
    updateCadetStatus,
    addInvoice,
    applyInvoiceDiscount,
    generateMonthlySppInvoices,
    generateAnnualCadetInvoices,
    recordInstallment,
    recordMultiPayment,
    recordTitipanRefund,
    cadetCredits,
    logWhatsAppSent,
  } = useFinance();

  const [subTab, setSubTab] = useState<'tagihan' | 'taruna' | 'titipan'>('tagihan');

  const [statusFilter, setStatusFilter] = useState<'semua' | InvoiceStatus>('semua');
  const [agingFilter, setAgingFilter] = useState<'semua' | Exclude<ArrearsAgingBucket, 'lancar'>>('semua');
  const [searchQuery, setSearchQuery] = useState('');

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
        idempotencyKey: `multi-${multiCadetId}-${Date.now()}`,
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

  const canManageInvoices = currentUser ? canPerformAction(currentUser.role, 'manage_invoices') : false;
  const canManageMaster = currentUser ? canPerformAction(currentUser.role, 'manage_master_data') : false;
  const canPay = currentUser ? canPerformAction(currentUser.role, 'record_installment') : false;
  const canSendWa = currentUser ? canPerformAction(currentUser.role, 'send_wa_reminder') : false;

  const incomeCategories = useMemo(
    () => categories.filter((c) => c.active && c.type === 'pemasukan' && isCadetFeeCategory(c.id)),
    [categories]
  );

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const cadetMap = useMemo(() => new Map(cadets.map((c) => [c.id, c])), [cadets]);
  const todayIso = getTodayISO();
  const activeAcademicYearLabel = getAcademicYearLabel(selectedMonth);

  const agingSummary = useMemo(
    () => computeArrearsAgingSummary(invoices, todayIso),
    [invoices, todayIso]
  );

  const titipanMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cadetCredits) {
      if (c.balance > 0) map.set(c.cadetId, (map.get(c.cadetId) ?? 0) + c.balance);
    }
    return map;
  }, [cadetCredits]);

  const titipanSummary = useMemo(() => {
    const byCadet = new Map<string, { total: number; rows: Array<{ categoryId: string; balance: number }> }>();
    for (const c of cadetCredits) {
      if (c.balance <= 0) continue;
      const entry = byCadet.get(c.cadetId) ?? { total: 0, rows: [] };
      entry.total += c.balance;
      entry.rows.push({ categoryId: c.categoryId, balance: c.balance });
      byCadet.set(c.cadetId, entry);
    }
    const total = [...byCadet.values()].reduce((sum, v) => sum + v.total, 0);
    return { byCadet, cadetCount: byCadet.size, total };
  }, [cadetCredits]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices
      .filter((inv) => {

        if (statusFilter !== 'semua' && inv.status !== statusFilter) return false;
        if (agingFilter !== 'semua') {
          const aging = classifyArrearsAging(inv, todayIso);
          if (aging.bucket !== agingFilter) return false;
        }
        if (
          q &&
          !inv.cadetName.toLowerCase().includes(q) &&
          !inv.cadetNis.toLowerCase().includes(q) &&
          !inv.className.toLowerCase().includes(q) &&
          !inv.categoryName.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const order: Record<InvoiceStatus, number> = { belum_bayar: 0, cicilan: 1, lunas: 2 };
        return order[a.status] - order[b.status] || a.dueDate.localeCompare(b.dueDate);
      });
  }, [invoices, statusFilter, agingFilter, todayIso, searchQuery, titipanMap]);

  const filteredCadets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cadets.filter((c) => {

      if (
        q &&
        !c.fullName.toLowerCase().includes(q) &&
        !c.nis.toLowerCase().includes(q) &&
        !c.className.toLowerCase().includes(q) &&
        !c.guardianName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [cadets, searchQuery, titipanMap]);

  const activeFundSources = useMemo(
    () => fundSources.filter((f) => f.active),
    [fundSources]
  );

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
    setPayIdempotencyKey(
      typeof globalThis.crypto?.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    );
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
    }
  };

  const openWhatsAppModal = (
    cadet: Cadet,
    mode: 'single_invoice' | 'periodic_arrears',
    targetInvoice?: Invoice
  ) => {
    const phone = cadet.guardianPhonePlain || '';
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

  const openWhatsAppReceiptModal = (params: {
    cadet: Cadet;
    invoice: Invoice;
    paymentAmount: number;
    referenceNo: string;
    paymentMethod: string;
  }) => {
    const phone = params.cadet.guardianPhonePlain || '';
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

  const paymentCardCadet = paymentCardCadetId ? cadetMap.get(paymentCardCadetId) ?? null : null;
  const paymentCardInvoices = useMemo(() => {
    if (!paymentCardCadetId) return [];
    return invoices
      .filter((i) => i.cadetId === paymentCardCadetId)
      .sort((a, b) => a.periodMonth.localeCompare(b.periodMonth));
  }, [invoices, paymentCardCadetId]);
  // Refund Saldo Titipan
  const [refundCatId, setRefundCatId] = useState<string | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('tunai');
  const [refundFundSourceId, setRefundFundSourceId] = useState('');
  const [refundNotes, setRefundNotes] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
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
        idempotencyKey: `refund-${paymentCardCadetId}-${refundCatId}-${Date.now()}`,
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
  };

  const paymentCardTransactions = useMemo(() => {
    if (!paymentCardCadetId) return [];
    return cashflows
      .filter((tx) => tx.cadetId === paymentCardCadetId)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [cashflows, paymentCardCadetId]);

  return (
    <div className="space-y-6">
      {/* Strict Policy Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Kebijakan Pelunasan & Cicilan SMK Maritim Nusantara Kupang
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Taruna diperkenankan mencicil biaya pendidikan secara bertahap. Namun seluruh tagihan{' '}
              <strong className="font-semibold text-slate-900">wajib lunas 100%</strong> sebagai syarat mengikuti{' '}
              <strong className="font-semibold text-slate-900">Ujian Semester</strong>, melaksanakan{' '}
              <strong className="font-semibold text-slate-900">PKL di Kapal</strong>, dan pengurusan{' '}
              <strong className="font-semibold text-slate-900">Pindah Sekolah</strong>.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={async () =>
            (await loadPdfReports()).exportArrearsReportPDF(
              cadets,
              invoices,
              clearances,
              currentUser?.displayName ?? 'Bendahara Sekolah'
            )
          }
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <FileDown className="w-4 h-4" aria-hidden="true" />
          Cetak Laporan Tunggakan PDF
        </button>
      </section>

      {/* Struktur Tarif Resmi Pemasukan Taruna */}
      {incomeCategories.length > 0 && (
        <section
          aria-label="Struktur Tarif Pemasukan Taruna"
          className="bg-white border border-slate-200 rounded-xl p-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3.5 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Struktur Tarif Pemasukan Taruna — TA {activeAcademicYearLabel}
              </h2>

            </div>
            <span className="text-xs font-mono text-slate-500 shrink-0">
              {incomeCategories.length} pos pemasukan aktif
            </span>
          </div>
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-[#0F3D73] inline-flex items-center min-h-[44px]">
              Lihat rincian tarif iuran
            </summary>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mt-3">
              {incomeCategories.map((cat) => (
              <div
                key={cat.id}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between"
              >
                <div>
                  <p className="text-xs font-semibold text-slate-900 leading-snug">{cat.name}</p>
                  <p className="text-[11px] text-slate-500 mt-1">{formatCategorySchedule(cat)}</p>
                </div>
                <p className="text-base font-bold num-amount text-[#0B1F3A] mt-2.5">
                  {cat.defaultAmount > 0 ? formatIDR(cat.defaultAmount) : 'Fleksibel'}
                </p>
              </div>
              ))}
            </div>
          </details>
        </section>
      )}

      {/* Umur Tunggakan Summary Cards (Clickable Filter) */}
      <section aria-label="Ringkasan Umur Tunggakan Taruna" className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => {
            setSubTab('tagihan');
            setAgingFilter((prev) => (prev === '1_bulan' ? 'semua' : '1_bulan'));
          }}
          className={`text-left bg-white rounded-lg p-3 border transition-colors ${
            agingFilter === '1_bulan'
              ? 'border-[#0F3D73] ring-2 ring-[#0F3D73]/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-800 min-w-0">Tunggakan 1 Bulan</p>
            <span className="text-xs font-mono text-slate-500 whitespace-nowrap shrink-0">{agingSummary.bucket1Count} tagihan</span>
          </div>
          <p className="text-xl font-bold num-amount text-slate-900 mt-2">
            {formatIDR(agingSummary.bucket1Amount)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {agingFilter === '1_bulan' ? 'Filter aktif — klik untuk tampilkan semua' : 'Klik untuk saring tagihan'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('tagihan');
            setAgingFilter((prev) => (prev === '2_3_bulan' ? 'semua' : '2_3_bulan'));
          }}
          className={`text-left bg-white rounded-lg p-3 border transition-colors ${
            agingFilter === '2_3_bulan'
              ? 'border-[#0F3D73] ring-2 ring-[#0F3D73]/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-orange-800 min-w-0">Tunggakan 2–3 Bulan</p>
            <span className="text-xs font-mono text-slate-500 whitespace-nowrap shrink-0">{agingSummary.bucket2to3Count} tagihan</span>
          </div>
          <p className="text-xl font-bold num-amount text-orange-800 mt-2">
            {formatIDR(agingSummary.bucket2to3Amount)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {agingFilter === '2_3_bulan' ? 'Filter aktif — klik untuk tampilkan semua' : 'Klik untuk saring tagihan'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('tagihan');
            setAgingFilter((prev) => (prev === 'lebih_3_bulan' ? 'semua' : 'lebih_3_bulan'));
          }}
          className={`col-span-2 md:col-span-1 text-left bg-white rounded-lg p-3 border transition-colors ${
            agingFilter === 'lebih_3_bulan'
              ? 'border-red-700 ring-2 ring-red-700/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-red-700 min-w-0">Tunggakan &gt; 3 Bulan</p>
            <span className="text-xs font-mono text-slate-500 whitespace-nowrap shrink-0">{agingSummary.bucketOver3Count} tagihan</span>
          </div>
          <p className="text-xl font-bold num-amount text-red-700 mt-2">
            {formatIDR(agingSummary.bucketOver3Amount)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {agingFilter === 'lebih_3_bulan' ? 'Filter aktif — klik untuk tampilkan semua' : 'Prioritas penagihan wali murid'}
          </p>
        </button>
      </section>

      {/* Main Content Container */}
      <section className="min-w-0 bg-white border border-slate-200 rounded-xl p-6">
        {/* Tabs & Action Buttons */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex w-full max-w-full flex-col items-stretch gap-1 overflow-hidden p-1 bg-slate-100 rounded-lg sm:w-fit sm:flex-row sm:items-center sm:overflow-x-auto">
            <button
              type="button"
              onClick={() => setSubTab('tagihan')}
              className={`w-full px-3.5 py-2 text-left text-xs font-semibold rounded-md transition-colors whitespace-nowrap sm:w-auto sm:shrink-0 sm:py-1.5 sm:text-center ${
                subTab === 'tagihan' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tagihan & Cicilan ({invoices.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('taruna')}
              className={`w-full px-3.5 py-2 text-left text-xs font-semibold rounded-md transition-colors whitespace-nowrap sm:w-auto sm:shrink-0 sm:py-1.5 sm:text-center ${
                subTab === 'taruna' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Kelayakan Taruna & Wali ({cadets.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('titipan')}
              className={`w-full px-3.5 py-2 text-left text-xs font-semibold rounded-md transition-colors whitespace-nowrap sm:w-auto sm:shrink-0 sm:py-1.5 sm:text-center ${subTab === 'titipan' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Saldo Titipan ({titipanSummary.cadetCount} · {formatIDR(titipanSummary.total)})
            </button>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
            {(canManageInvoices || canPay) && subTab === 'tagihan' && (
              <>
                <button
                  type="button"
                  onClick={() => void generateMonthlySppInvoices(selectedMonth)}
                  className="px-3 py-2 text-xs font-semibold text-[#0B1F3A] bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Terbitkan SPP {formatMonthLabel(selectedMonth)}
                </button>
                <button
                  type="button"
                  onClick={() => void generateAnnualCadetInvoices(selectedMonth)}
                  className="px-3 py-2 text-xs font-semibold text-[#0F3D73] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Terbitkan Iuran Tahunan TA {activeAcademicYearLabel}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMultiCadetId('');
                    setMultiCatIds(incomeCategories.length > 0 ? [incomeCategories[0].id] : ['cat-spp']);
                    setMultiAmount('');
                    setMultiMethod('tunai');
                    setMultiFundSourceId('');
                    setMultiError(null);
                    setMultiOpen(true);
                  }}
                  className="px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Bayar Multi & Di Muka
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const firstCadet = cadets[0];
                    setICadetId(firstCadet?.id ?? '');
                    const firstCat = incomeCategories[0];
                    setICatId(firstCat?.id ?? '');
                    const amount = firstCadet && firstCat ? getCadetCategoryAmount(firstCat, firstCadet.entryYear) : 0;
                    setIAmount(String(amount || 250000));
                    const firstCycle = firstCat ? getCategoryBillingCycle(firstCat) : 'bulanan';
                    setIAllowInstallment(firstCycle !== 'saat_pkl');
                    setINotes(
                      firstCycle === 'saat_pkl'
                        ? 'Premi asuransi perlindungan taruna saat pemberangkatan PKL kapal/darat'
                        : ''
                    );
                    setIPeriod(selectedMonth);
                    setIDueDate(`${selectedMonth}-10`);
                    setShowInvModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Buat Tagihan
                </button>
              </>
            )}
          </div>
        </div>

        {!canManageInvoices && !canPay && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mt-4">
            Mode baca-saja: penerbitan tagihan dan pencatatan pembayaran cicilan taruna dilaksanakan oleh Bendahara Sekolah. Untuk menambah atau mengubah data taruna &amp; kelas, gunakan menu Master Data.
          </p>
        )}

        {/* Search & Status Filter */}
        <div className="flex flex-col gap-2.5 py-4">
          {subTab === 'tagihan' && (
            <div className="flex flex-col gap-2.5">
              <div className="flex w-full max-w-full items-center gap-1 p-1 bg-slate-100 rounded-lg sm:w-fit">
                {(
                  [
                    { id: 'semua', label: 'Semua' },
                    { id: 'belum_bayar', label: 'Belum Bayar' },
                    { id: 'cicilan', label: 'Cicilan' },
                    { id: 'lunas', label: 'Lunas' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`flex-1 px-3 py-1.5 text-center text-xs font-medium rounded-md transition-colors whitespace-nowrap sm:flex-none ${
                      statusFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {agingFilter !== 'semua' && (
                <button
                  type="button"
                  onClick={() => setAgingFilter('semua')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0F3D73] bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                >
                  Umur:{' '}
                  {agingFilter === '1_bulan'
                    ? '1 Bulan'
                    : agingFilter === '2_3_bulan'
                      ? '2–3 Bulan'
                      : '> 3 Bulan'}
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama taruna, NIS, kelas..."
              aria-label="Cari taruna atau tagihan"
              className="pl-9 pr-3 py-2 text-xs w-full bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D73] lg:w-64"
            />
          </div>
        </div>

        {/* TAB 1: Tagihan & Cicilan */}
        {subTab === 'tagihan' && (
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-2">Taruna</th>
                  <th className="py-3 px-2 whitespace-nowrap">Kelas</th>
                  <th className="py-3 px-2">Jenis Tagihan</th>
                  <th className="py-3 px-2 whitespace-nowrap">Periode</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">Total / Terbayar</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">Sisa</th>
                  <th className="py-3 px-2 whitespace-nowrap">Status & Jatuh Tempo</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">Tindakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredInvoices.map((inv) => {
                  const disc = getInvoiceDiscount(inv);
                  const net = getInvoiceNetAmount(inv);
                  const remaining = getInvoiceRemaining(inv);
                  const aging = classifyArrearsAging(inv, todayIso);
                  const isOverdue = remaining > 0 && aging.overdueDays > 0;
                  const cadet = cadetMap.get(inv.cadetId);
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-2 min-w-[135px]">
                        <button
                          type="button"
                          onClick={() => setPaymentCardCadetId(inv.cadetId)}
                          className="font-semibold text-slate-900 hover:text-[#0F3D73] hover:underline leading-snug text-left"
                        >
                          {inv.cadetName}
                        </button>
                        <p className="text-xs text-slate-500 font-mono mt-0.5">{inv.cadetNis}</p>
                      </td>
                      <td className="py-3 px-2 text-xs font-mono font-medium text-slate-700 whitespace-nowrap">
                        {cadet?.className ?? inv.className}
                      </td>
                      <td className="py-3 px-2 min-w-[125px]">
                        <p className="font-medium text-slate-900 leading-snug">{inv.categoryName}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {inv.allowInstallment ? 'Bisa dicicil' : 'Lunas penuh'}
                        </p>
                        {(requiresStampDuty(inv.paidAmount) || requiresStampDuty(net)) && (
                          <span
                            title="UU No. 10 Tahun 2020: Kuitansi penerimaan uang > Rp 5.000.000 wajib bermaterai Rp 10.000"
                            className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded whitespace-nowrap"
                          >
                            <FileCheck2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                            Meterai Rp 10.000 (UU 10/2020)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-2 text-xs text-slate-700 whitespace-nowrap">
                        {formatInvoicePeriodLabel(inv, categoryMap.get(inv.categoryId))}
                      </td>
                      <td className="py-3 px-2 text-right num-amount whitespace-nowrap text-xs">
                        <p className="text-sm text-slate-800">{formatIDR(net)}</p>
                        {disc > 0 && (
                          <p
                            className="text-[11px] text-[#0F3D73]"
                            title={inv.discountReason || 'Beasiswa / Keringanan'}
                          >
                            Keringanan: -{formatIDR(disc)}
                          </p>
                        )}
                        <p className="text-emerald-700">Bayar: {formatIDR(inv.paidAmount)}</p>
                      </td>
                      <td className="py-3 px-2 text-right num-amount font-semibold text-slate-900 whitespace-nowrap">
                        {formatIDR(remaining)}
                      </td>
                      <td className="py-3 px-2 text-xs whitespace-nowrap">
                        <p
                          className={`font-semibold ${
                            inv.status === 'lunas'
                              ? 'text-emerald-700'
                              : aging.bucket === 'lebih_3_bulan'
                                ? 'text-red-700'
                                : isOverdue
                                  ? 'text-orange-700'
                                  : 'text-amber-700'
                          }`}
                        >
                          {inv.status === 'lunas'
                            ? 'Lunas'
                            : isOverdue
                              ? aging.label
                              : inv.status === 'cicilan'
                                ? 'Cicilan Berjalan'
                                : 'Belum Bayar'}
                        </p>
                        <p className="text-slate-500 mt-0.5">
                          JT: {formatDateID(inv.dueDate)}
                          {inv.waSentCount > 0 ? ` · WA ${inv.waSentCount}x` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-2 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1 max-w-[170px] ml-auto">
                          {canPay && remaining > 0 && (
                            <button
                              type="button"
                              onClick={() => openPayModal(inv)}
                              aria-label={`Catat cicilan untuk ${inv.cadetName} ${inv.categoryName}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-md transition-colors whitespace-nowrap"
                            >
                              <Wallet className="w-3 h-3" aria-hidden="true" />
                              Cicilan
                            </button>
                          )}
                          {canManageInvoices && remaining > 0 && (
                            <button
                              type="button"
                              onClick={() => openDiscountModal(inv)}
                              title="Beasiswa / Keringanan Tagihan"
                              aria-label={`Berikan keringanan untuk ${inv.cadetName} ${inv.categoryName}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-md transition-colors whitespace-nowrap"
                            >
                              <Award className="w-3 h-3" aria-hidden="true" />
                              Keringanan
                            </button>
                          )}
                          {canSendWa && remaining > 0 && cadet && (
                            <button
                              type="button"
                              onClick={() => openWhatsAppModal(cadet, 'single_invoice', inv)}
                              aria-label={`Kirim tagihan WhatsApp untuk ${inv.cadetName}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors whitespace-nowrap"
                            >
                              <MessageCircle className="w-3 h-3" aria-hidden="true" />
                              WA
                            </button>
                          )}
                          {inv.paidAmount > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={async () =>
                                  (await loadPdfReports()).exportPaymentReceiptPDF({
                                    invoice: inv,
                                    cadet,
                                    paymentAmount: inv.paidAmount,
                                    referenceNo: `KWT-${inv.id.slice(-6).toUpperCase()}`,
                                    paymentMethod: 'TERCATAT',
                                    receiverName: currentUser?.displayName ?? 'Bendahara Sekolah',
                                  })
                                }
                                aria-label={`Cetak kwitansi ${inv.cadetName}`}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap"
                              >
                                <FileText className="w-3 h-3" aria-hidden="true" />
                                Kwitansi
                              </button>
                              {canSendWa && cadet && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openWhatsAppReceiptModal({
                                      cadet,
                                      invoice: inv,
                                      paymentAmount: inv.paidAmount,
                                      referenceNo: `KWT-${inv.id.slice(-6).toUpperCase()}`,
                                      paymentMethod: 'TERCATAT',
                                    })
                                  }
                                  aria-label={`Kirim kuitansi WhatsApp untuk ${inv.cadetName}`}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors whitespace-nowrap"
                                >
                                  <MessageCircle className="w-3 h-3" aria-hidden="true" />
                                  Kuitansi WA
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredInvoices.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                      Tidak ada tagihan yang sesuai dengan filter saat ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {subTab === 'tagihan' && (
          <div className="sm:hidden space-y-2">
            {filteredInvoices.map((inv) => {
              const disc = getInvoiceDiscount(inv);
              const net = getInvoiceNetAmount(inv);
              const remaining = getInvoiceRemaining(inv);
              const aging = classifyArrearsAging(inv, todayIso);
              const isOverdue = remaining > 0 && aging.overdueDays > 0;
              const cadet = cadetMap.get(inv.cadetId);
              return (
                <div key={inv.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setPaymentCardCadetId(inv.cadetId)}
                        className="font-semibold text-xs text-slate-900 hover:text-[#0F3D73] text-left leading-snug"
                      >
                        {inv.cadetName}
                      </button>
                      <p className="text-[11px] text-slate-500">{inv.categoryName} · {formatInvoicePeriodLabel(inv, categoryMap.get(inv.categoryId))}</p>
                      <p className="text-[11px] text-slate-400 font-mono">{inv.cadetNis} · {cadet?.className ?? inv.className}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="num-amount text-sm font-bold text-slate-900">{formatIDR(remaining)}</p>
                      <p className="text-[11px] text-emerald-700 num-amount">Bayar: {formatIDR(inv.paidAmount)}</p>
                      <p className="text-[11px] text-slate-400 num-amount">Total: {formatIDR(net)}</p>
                    </div>
                  </div>
                  <p className={'text-[11px] font-semibold ' + (inv.status === 'lunas' ? 'text-emerald-700' : isOverdue ? 'text-orange-700' : 'text-amber-700')}>
                    {inv.status === 'lunas' ? 'Lunas' : isOverdue ? aging.label : inv.status === 'cicilan' ? 'Cicilan Berjalan' : 'Belum Bayar'}
                    <span className="text-slate-400 font-normal"> · JT {formatDateID(inv.dueDate)}{inv.waSentCount > 0 ? ' · WA ' + inv.waSentCount + 'x' : ''}</span>
                  </p>
                  {disc > 0 && <p className="text-[11px] text-[#0F3D73]">Keringanan: -{formatIDR(disc)}</p>}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canPay && remaining > 0 && (
                      <button
                        type="button"
                        onClick={() => openPayModal(inv)}
                        aria-label={`Catat cicilan untuk ${inv.cadetName} ${inv.categoryName}`}
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-white bg-[#0B1F3A] rounded-md min-h-[40px]"
                      >
                        <Wallet className="w-3.5 h-3.5" aria-hidden="true" />Cicilan
                      </button>
                    )}
                    {canManageInvoices && remaining > 0 && (
                      <button type="button" onClick={() => openDiscountModal(inv)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-[#0F3D73] bg-slate-50 border border-slate-300 rounded-md min-h-[40px]">
                        <Award className="w-3.5 h-3.5" aria-hidden="true" />Keringanan
                      </button>
                    )}
                    {canSendWa && remaining > 0 && cadet && (
                      <button type="button" onClick={() => openWhatsAppModal(cadet, 'single_invoice', inv)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md min-h-[40px]">
                        <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />WA
                      </button>
                    )}
                    {inv.paidAmount > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={async () =>
                            (await loadPdfReports()).exportPaymentReceiptPDF({
                              invoice: inv,
                              cadet,
                              paymentAmount: inv.paidAmount,
                              referenceNo: 'KWT-' + inv.id.slice(-6).toUpperCase(),
                              paymentMethod: 'TERCATAT',
                              receiverName: currentUser?.displayName ?? 'Bendahara Sekolah',
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-slate-700 border border-slate-300 rounded-md min-h-[40px]"
                        >
                          <FileText className="w-3.5 h-3.5" aria-hidden="true" />Kwitansi
                        </button>
                        {canSendWa && cadet && (
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppReceiptModal({
                                cadet,
                                invoice: inv,
                                paymentAmount: inv.paidAmount,
                                referenceNo: 'KWT-' + inv.id.slice(-6).toUpperCase(),
                                paymentMethod: 'TERCATAT',
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md min-h-[40px]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />Kuitansi WA
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredInvoices.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-500">Tidak ada tagihan yang sesuai dengan filter saat ini.</p>
            )}
          </div>
        )}

        {/* TAB 2: Kelayakan Taruna & Wali Murid */}

        {subTab === 'titipan' && (
          <div className="py-4">
            {titipanSummary.cadetCount === 0 ? (
              <p className="text-xs text-slate-500">Tidak ada saldo titipan yang tersedia. Semua uang di muka sudah terpakai atau direfund.</p>
            ) : (
              <>
              <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-2.5">Taruna</th>
                      <th className="py-2 px-2.5">Pos Titipan</th>
                      <th className="py-2 px-2.5 text-right">Saldo</th>
                      <th className="py-2 px-2.5 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cadetCredits
                      .filter((c) => c.balance > 0)
                      .sort((a, b) => b.balance - a.balance)
                      .map((c) => {
                        const cadet = cadetMap.get(c.cadetId);
                        if (!cadet) return null;
                        return (
                          <tr key={c.id}>
                            <td className="py-2 px-2.5">
                              <button
                                type="button"
                                onClick={() => setPaymentCardCadetId(cadet.id)}
                                className="font-semibold text-slate-900 hover:text-[#0F3D73] hover:underline text-left"
                              >
                                {cadet.fullName}
                              </button>
                              <p className="text-[11px] text-slate-500 font-mono">{cadet.nis} · {cadet.className}</p>
                            </td>
                            <td className="py-2 px-2.5 font-medium text-slate-900">
                              {categoryMap.get(c.categoryId)?.name ?? c.categoryId}
                            </td>
                            <td className="py-2 px-2.5 text-right num-amount whitespace-nowrap font-semibold">{formatIDR(c.balance)}</td>
                            <td className="py-2 px-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentCardCadetId(cadet.id);
                                  setRefundCatId(c.categoryId);
                                  setRefundAmount(String(c.balance));
                                  setRefundMethod('tunai');
                                  setRefundFundSourceId('');
                                  setRefundNotes('');
                                  setRefundError(null);
                                }}
                                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
                              >
                                Kembalikan
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              <div className="sm:hidden space-y-2">
                {cadetCredits
                  .filter((c) => c.balance > 0)
                  .sort((a, b) => b.balance - a.balance)
                  .map((c) => {
                    const cadet = cadetMap.get(c.cadetId);
                    if (!cadet) return null;
                    return (
                      <div key={c.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="min-w-0">
                            <button type="button" onClick={() => setPaymentCardCadetId(cadet.id)} className="font-semibold text-xs text-slate-900 hover:text-[#0F3D73] text-left">
                              {cadet.fullName}
                            </button>
                            <p className="text-[11px] text-slate-500">{cadet.nis} · {cadet.className}</p>
                            <p className="text-[11px] text-slate-500">{categoryMap.get(c.categoryId)?.name ?? c.categoryId}</p>
                          </div>
                          <p className="num-amount text-sm font-bold text-amber-700 whitespace-nowrap">{formatIDR(c.balance)}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentCardCadetId(cadet.id);
                            setRefundCatId(c.categoryId);
                            setRefundAmount(String(c.balance));
                            setRefundMethod('tunai');
                            setRefundFundSourceId('');
                            setRefundNotes('');
                            setRefundError(null);
                          }}
                          className="mt-2 w-full px-3 py-2.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg min-h-[40px]"
                        >
                          Kembalikan
                        </button>
                      </div>
                    );
                  })}
              </div>
              </>
            )}
          </div>
        )}

        {subTab === 'taruna' && (
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-2.5 min-w-[180px]">Taruna</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Kelas</th>
                  <th className="py-3 px-2.5 min-w-[170px]">Wali Murid & WA</th>
                  <th className="py-3 px-2.5 text-right whitespace-nowrap">Total Tunggakan</th>
                  <th className="py-3 px-2.5">Syarat Ujian / PKL / Pindah</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Status Taruna</th>
                  <th className="py-3 px-2.5 text-right whitespace-nowrap">Tindakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredCadets.map((cadet) => {
                  const cl = clearances.get(cadet.id);
                  const eligible = cl?.canTakeExam ?? true;
                  return (
                    <tr key={cadet.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-2.5">
                        <button
                          type="button"
                          onClick={() => setPaymentCardCadetId(cadet.id)}
                          className="font-semibold text-slate-900 hover:text-[#0F3D73] hover:underline leading-snug text-left"
                        >
                          {cadet.fullName}
                        </button>
                        {(titipanMap.get(cadet.id) ?? 0) > 0 && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 mt-1 rounded bg-amber-100 text-amber-800 font-semibold">
                            Titipan {formatIDR(titipanMap.get(cadet.id) ?? 0)}
                          </span>
                        )}
                        <p className="text-xs text-slate-500 mt-0.5">
                          <span className="font-mono">{cadet.nis}</span> · {cadet.major}
                        </p>
                      </td>
                      <td className="py-3 px-2.5 text-xs font-mono font-medium text-slate-700 whitespace-nowrap">
                        {cadet.className}
                      </td>
                      <td className="py-3 px-2.5">
                        <p className="font-medium text-slate-900 leading-snug">{cadet.guardianName}</p>
                        <p className="text-xs font-mono text-slate-500 mt-0.5">
                          {cadet.guardianPhonePlain
                            ? `${maskPhoneNumber(cadet.guardianPhonePlain)} · terkunci`
                            : 'Tanpa nomor kontak'}
                        </p>
                      </td>
                      <td className="py-3 px-2.5 text-right num-amount font-semibold whitespace-nowrap">
                        <span className={eligible ? 'text-emerald-700' : 'text-red-700'}>
                          {formatIDR(cl?.totalArrears ?? 0)}
                        </span>
                        {(cl?.totalDiscount ?? 0) > 0 && (
                          <p className="text-[11px] font-normal text-[#0F3D73]">
                            Keringanan: {formatIDR(cl?.totalDiscount ?? 0)}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-2.5 text-xs whitespace-nowrap">
                        {eligible ? (
                          <div className="text-emerald-700 font-semibold flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>Memenuhi Syarat</span>
                          </div>
                        ) : (
                          <div className="text-red-700 font-semibold flex items-center gap-1.5">
                            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>Tertahan — Wajib Lunas</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-2.5 text-xs whitespace-nowrap">
                        {canManageMaster ? (
                          <select
                            aria-label={`Ubah status taruna ${cadet.fullName}`}
                            value={cadet.status}
                            onChange={(e) =>
                              void updateCadetStatus(cadet.id, e.target.value as Cadet['status'])
                            }
                            className="px-2 py-1 text-xs bg-white border border-slate-300 rounded-md text-slate-800"
                          >
                            <option value="aktif">Aktif</option>
                            <option value="pkl_kapal">PKL di Kapal</option>
                            <option value="pindah">Pindah Sekolah</option>
                            <option value="lulus">Lulus</option>
                          </select>
                        ) : (
                          <span className="text-slate-700 font-medium capitalize">
                            {cadet.status.replace('_', ' ')}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPaymentCardCadetId(cadet.id)}
                            aria-label={`Buka kartu pembayaran ${cadet.fullName}`}
                            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-[#0B1F3A] bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                          >
                            <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                            Kartu Bayar
                          </button>
                          {canSendWa && !eligible && (
                            <button
                              type="button"
                              onClick={() => openWhatsAppModal(cadet, 'periodic_arrears')}
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap"
                            >
                              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              WA Berkala
                            </button>
                          )}
                          {cl && (
                            <button
                              type="button"
                              onClick={async () =>
                                (await loadPdfReports()).exportClearanceCertificatePDF(
                                  cadet,
                                  cl,
                                  'Ujian Semester',
                                  currentUser?.displayName ?? 'Bendahara Sekolah'
                                )
                              }
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap"
                            >
                              <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                              Surat Kelayakan
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredCadets.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                      Tidak ada data taruna yang sesuai dengan pencarian saat ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {subTab === 'taruna' && (
          <div className="lg:hidden space-y-2">
            {filteredCadets.map((cadet) => {
              const cl = clearances.get(cadet.id);
              const eligible = cl?.canTakeExam ?? true;
              return (
                <div key={cadet.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setPaymentCardCadetId(cadet.id)}
                        className="font-semibold text-xs text-slate-900 hover:text-[#0F3D73] text-left leading-snug"
                      >
                        {cadet.fullName}
                      </button>
                      {(titipanMap.get(cadet.id) ?? 0) > 0 && (
                        <p className="inline-flex items-center px-1.5 py-0.5 mt-1 rounded bg-amber-100 text-amber-800 text-[11px] font-semibold">
                          Titipan {formatIDR(titipanMap.get(cadet.id) ?? 0)}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        <span className="font-mono">{cadet.nis}</span> · {cadet.className} · {cadet.major}
                      </p>
                      <p className="text-[11px] text-slate-500">{cadet.guardianName}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={'num-amount text-sm font-bold ' + (eligible ? 'text-emerald-700' : 'text-red-700')}>
                        {formatIDR(cl?.totalArrears ?? 0)}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-600">
                        {canManageMaster && cadet.status !== 'aktif' ? cadet.status.replace('_', ' ') : eligible ? 'Memenuhi Syarat' : 'Tertahan'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPaymentCardCadetId(cadet.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-[#0B1F3A] bg-slate-100 rounded-md min-h-[40px]"
                    >
                      <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />Kartu Bayar
                    </button>
                    {canSendWa && !eligible && (
                      <button
                        type="button"
                        onClick={() => openWhatsAppModal(cadet, 'periodic_arrears')}
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md min-h-[40px]"
                      >
                        <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />WA Berkala
                      </button>
                    )}
                    {cl && (
                      <button
                        type="button"
                        onClick={async () =>
                          (await loadPdfReports()).exportClearanceCertificatePDF(
                            cadet,
                            cl,
                            'Ujian Semester',
                            currentUser?.displayName ?? 'Bendahara Sekolah'
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-slate-700 border border-slate-300 rounded-md min-h-[40px]"
                      >
                        <FileDown className="w-3.5 h-3.5" aria-hidden="true" />Surat Kelayakan
                      </button>
                    )}
                    {canManageMaster && (
                      <select
                        aria-label={"Ubah status taruna " + cadet.fullName}
                        value={cadet.status}
                        onChange={(e) => void updateCadetStatus(cadet.id, e.target.value as Cadet['status'])}
                        className="px-2 py-2 text-[11px] bg-white border border-slate-300 rounded-md min-h-[40px] max-w-[150px]"
                      >
                        <option value="aktif">Aktif</option>
                        <option value="pkl_kapal">PKL di Kapal</option>
                        <option value="pindah">Pindah Sekolah</option>
                        <option value="lulus">Lulus</option>
                      </select>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredCadets.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-500">Tidak ada data taruna yang sesuai dengan pencarian saat ini.</p>
            )}
          </div>
        )}
      </section>

      {/* Installment Payment Modal */}
      {payModalInvoice && (
        <CadetDuesInstallmentModal
          invoice={payModalInvoice}
          receipt={payReceiptReady}
          cadetMap={cadetMap}
          currentUser={currentUser}
          canSendWa={canSendWa}
          activeFundSources={activeFundSources}
          error={payError}
          amount={payAmount}
          onAmountChange={setPayAmount}
          method={payMethod}
          onMethodChange={setPayMethod}
          fundSourceId={payFundSourceId}
          onFundSourceChange={setPayFundSourceId}
          notes={payNotes}
          onNotesChange={setPayNotes}
          proofStatus={payProofStatus}
          onProofStatusChange={setPayProofStatus}
          proofDataUrl={payProofDataUrl}
          onProofDataUrlChange={setPayProofDataUrl}
          proofFileName={payProofFileName}
          onProofFileNameChange={setPayProofFileName}
          proofReason={payProofReason}
          onProofReasonChange={setPayProofReason}
          proofUploading={payProofUploading}
          onSubmit={handlePaySubmit}
          onProofFileChange={handlePayProofFile}
          onPrintReceipt={handlePrintReceipt}
          onSendReceiptWa={handleSendReceiptWa}
          onClose={() => setPayModalInvoice(null)}
        />
      )}

      {/* Manual WhatsApp Billing Notification Modal */}
      {waModal && (
        <CadetDuesWaModal
          data={waModal}
          copied={copiedWa}
          onClose={() => setWaModal(null)}
          onMessageChange={(message) => setWaModal({ ...waModal, message })}
          onCopy={handleCopyWa}
          onMarkSent={handleMarkWaSent}
        />
      )}

      {/* Add Invoice Modal */}
      {showInvModal && (
        <CadetDuesAddInvoiceModal
          cadets={cadets}
          incomeCategories={incomeCategories}
          cadetId={iCadetId}
          onCadetIdChange={setICadetId}
          categoryId={iCatId}
          onCategoryIdChange={setICatId}
          period={iPeriod}
          onPeriodChange={setIPeriod}
          dueDate={iDueDate}
          onDueDateChange={setIDueDate}
          amount={iAmount}
          onAmountChange={setIAmount}
          discountAmount={iDiscountAmount}
          onDiscountAmountChange={setIDiscountAmount}
          discountReason={iDiscountReason}
          onDiscountReasonChange={setIDiscountReason}
          allowInstallment={iAllowInstallment}
          onAllowInstallmentChange={setIAllowInstallment}
          notes={iNotes}
          onNotesChange={setINotes}
          onAddInvoice={handleAddInvoice}
          onClose={() => setShowInvModal(false)}
        />
      )}

      {/* Beasiswa / Keringanan Modal */}
      {discountModalInvoice && (
        <CadetDuesDiscountModal
          invoice={discountModalInvoice}
          amount={discAmount}
          onAmountChange={setDiscAmount}
          reason={discReason}
          onReasonChange={setDiscReason}
          error={discError}
          submitting={discSubmitting}
          onSubmit={handleApplyDiscount}
          onClose={() => setDiscountModalInvoice(null)}
        />
      )}

      {/* Kartu Pembayaran per Taruna Modal */}
      {paymentCardCadet && (
        <CadetDuesPaymentCardModal
          cadet={paymentCardCadet}
          invoices={paymentCardInvoices}
          transactions={paymentCardTransactions}
          credits={cadetCredits}
          categoryMap={categoryMap}
          clearances={clearances}
          todayIso={todayIso}
          onPrintPdf={async () =>
            (await loadPdfReports()).exportCadetPaymentCardPDF(
              paymentCardCadet,
              paymentCardInvoices,
              paymentCardTransactions,
              clearances.get(paymentCardCadet.id)!,
              currentUser?.displayName ?? 'Bendahara Sekolah'
            )}
          onRefundStart={handleRefundStart}
          onClose={() => setPaymentCardCadetId(null)}
          refundDialog={refundCatId && paymentCardCadet && (
            <CadetDuesRefundModal
              cadetName={paymentCardCadet.fullName}
              categoryName={categoryMap.get(refundCatId)?.name ?? refundCatId}
              creditBalance={refundCredit?.balance ?? 0}
              amount={refundAmount}
              onAmountChange={setRefundAmount}
              method={refundMethod}
              onMethodChange={setRefundMethod}
              fundSourceId={refundFundSourceId}
              onFundSourceChange={setRefundFundSourceId}
              fundSources={fundSources}
              notes={refundNotes}
              onNotesChange={setRefundNotes}
              error={refundError}
              submitting={refundSubmitting}
              onSubmit={handleRefundSubmit}
              onClose={() => setRefundCatId(null)}
            />
          )}
        />
      )}
      {/* Multi-Tagihan & Di Muka */}
      {multiOpen && (
        <CadetDuesMultiPaymentModal
          cadets={cadets}
          cadetMap={cadetMap}
          incomeCategories={incomeCategories}
          fundSources={fundSources}
          categoryMap={categoryMap}
          cadetCredits={cadetCredits}
          currentUser={currentUser}
          cadetId={multiCadetId}
          onCadetIdChange={setMultiCadetId}
          catIds={multiCatIds}
          onCatIdsChange={setMultiCatIds}
          amount={multiAmount}
          onAmountChange={setMultiAmount}
          method={multiMethod}
          onMethodChange={setMultiMethod}
          fundSourceId={multiFundSourceId}
          onFundSourceChange={setMultiFundSourceId}
          plan={multiPlan}
          error={multiError}
          submitting={multiSubmitting}
          onSubmit={handleMultiSubmit}
          onClose={() => setMultiOpen(false)}
        />
      )}

    </div>
  );
}
