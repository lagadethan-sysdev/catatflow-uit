import React, { useMemo, useState } from 'react';
import { CurrencyInput } from './CurrencyInput';
import {
  Award,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileCheck2,
  FileDown,
  FileText,
  ImagePlus,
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
  STAMP_DUTY_AMOUNT_IDR,
  STAMP_DUTY_THRESHOLD_IDR,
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
  const [titipanOnly, setTitipanOnly] = useState(false);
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
  const [payReceiptReady, setPayReceiptReady] = useState<{
    invoice: Invoice;
    amount: number;
    referenceNo: string;
    method: PaymentMethod;
  } | null>(null);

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
  const [waModal, setWaModal] = useState<{
    cadet: Cadet;
    invoice?: Invoice;
    mode: 'single_invoice' | 'periodic_arrears' | 'receipt';
    phone: string;
    message: string;
  } | null>(null);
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
  const selectedCadetForInvoice = cadets.find((cadet) => cadet.id === iCadetId);
  const selectedCategoryForInvoice = incomeCategories.find((category) => category.id === iCatId);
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
        if (titipanOnly && !titipanMap.has(inv.cadetId)) return false;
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
  }, [invoices, statusFilter, agingFilter, todayIso, searchQuery, titipanOnly, titipanMap]);

  const filteredCadets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cadets.filter((c) => {
      if (titipanOnly && !titipanMap.has(c.id)) return false;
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
  }, [cadets, searchQuery, titipanOnly, titipanMap]);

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
              <p className="text-xs text-slate-500 mt-0.5">
                Acuan tarif iuran rutin bulanan, iuran tahunan (Jul–Jun), serta premi asuransi pemberangkatan PKL kapal/darat.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 shrink-0">
              {incomeCategories.length} pos pemasukan aktif
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mt-4">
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
        </section>
      )}

      {/* Umur Tunggakan Summary Cards (Clickable Filter) */}
      <section aria-label="Ringkasan Umur Tunggakan Taruna" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => {
            setSubTab('tagihan');
            setAgingFilter((prev) => (prev === '1_bulan' ? 'semua' : '1_bulan'));
          }}
          className={`text-left bg-white rounded-xl p-5 border transition-colors ${
            agingFilter === '1_bulan'
              ? 'border-[#0F3D73] ring-2 ring-[#0F3D73]/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-800">Umur Tunggakan 1 Bulan (1–30 hr)</p>
            <span className="text-xs font-mono text-slate-500">{agingSummary.bucket1Count} tagihan</span>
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
          className={`text-left bg-white rounded-xl p-5 border transition-colors ${
            agingFilter === '2_3_bulan'
              ? 'border-[#0F3D73] ring-2 ring-[#0F3D73]/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-orange-800">Umur Tunggakan 2–3 Bulan (31–90 hr)</p>
            <span className="text-xs font-mono text-slate-500">{agingSummary.bucket2to3Count} tagihan</span>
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
          className={`text-left bg-white rounded-xl p-5 border transition-colors ${
            agingFilter === 'lebih_3_bulan'
              ? 'border-red-700 ring-2 ring-red-700/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-red-700">Umur Tunggakan &gt; 3 Bulan (&gt; 90 hr)</p>
            <span className="text-xs font-mono text-slate-500">{agingSummary.bucketOver3Count} tagihan</span>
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input type="checkbox" checked={titipanOnly} onChange={(e) => setTitipanOnly(e.target.checked)} />
            Hanya taruna yang punya saldo titipan
          </label>
          {subTab === 'tagihan' ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex max-w-full flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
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
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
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
          ) : (
            <p className="text-xs text-slate-500">
              Klik nama taruna atau tombol Kartu Bayar untuk melihat rekap kartu pembayaran lengkap dan mencetak PDF.
            </p>
          )}

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama taruna, NIS, kelas..."
              aria-label="Cari taruna atau tagihan"
              className="pl-9 pr-3 py-2 text-xs w-full sm:w-64 bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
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
                        {inv.className}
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
                      <p className="text-[11px] text-slate-400 font-mono">{inv.cadetNis} · {inv.className}</p>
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
                      <button type="button" onClick={() => openPayModal(inv)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-white bg-[#0B1F3A] rounded-md min-h-[40px]">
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
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-2.5">Taruna</th>
                  <th className="py-3 px-2.5 whitespace-nowrap">Kelas</th>
                  <th className="py-3 px-2.5">Wali Murid & WA</th>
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
                            : 'Tidak berhak melihat nomor'}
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
          <div className="sm:hidden space-y-2">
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
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-installment-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-installment-title" className="text-base font-bold text-slate-900">
                Catat Pembayaran / Cicilan Iuran
              </h3>
              <button
                type="button"
                onClick={() => setPayModalInvoice(null)}
                aria-label="Tutup dialog pembayaran cicilan"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {payReceiptReady ? (
              <div className="mt-5 space-y-4">
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
                  <p className="font-bold">Pembayaran Berhasil Dicatat</p>
                  <p className="text-xs mt-1">
                    No. Kwitansi: <span className="font-mono font-semibold">{payReceiptReady.referenceNo}</span> ·
                    Nominal: <span className="num-amount font-semibold">{formatIDR(payReceiptReady.amount)}</span> ·
                    Status Tagihan:{' '}
                    <strong className="uppercase">{payReceiptReady.invoice.status}</strong>
                  </p>
                </div>
                {requiresStampDuty(payReceiptReady.amount) && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    <strong>Wajib Bea Meterai {formatIDR(STAMP_DUTY_AMOUNT_IDR)} (UU No. 10/2020):</strong> Nominal
                    penerimaan melebihi {formatIDR(STAMP_DUTY_THRESHOLD_IDR)}. Kuitansi cetak PDF otomatis menyertakan
                    kolom Bea Meterai &amp; kotak tempel Meterai Rp 10.000.
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={async () =>
                      (await loadPdfReports()).exportPaymentReceiptPDF({
                        invoice: payReceiptReady.invoice,
                        cadet: cadetMap.get(payReceiptReady.invoice.cadetId),
                        paymentAmount: payReceiptReady.amount,
                        referenceNo: payReceiptReady.referenceNo,
                        paymentMethod: payReceiptReady.method,
                        receiverName: currentUser?.displayName ?? 'Bendahara Sekolah',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                  >
                    <FileDown className="w-4 h-4" aria-hidden="true" />
                    Cetak Kwitansi PDF
                  </button>
                  {canSendWa && cadetMap.get(payReceiptReady.invoice.cadetId) && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetCadet = cadetMap.get(payReceiptReady.invoice.cadetId);
                        if (targetCadet) {
                          openWhatsAppReceiptModal({
                            cadet: targetCadet,
                            invoice: payReceiptReady.invoice,
                            paymentAmount: payReceiptReady.amount,
                            referenceNo: payReceiptReady.referenceNo,
                            paymentMethod: payReceiptReady.method,
                          });
                          setPayModalInvoice(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                    >
                      <MessageCircle className="w-4 h-4" aria-hidden="true" />
                      Kirim Kuitansi WA
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPayModalInvoice(null)}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                  >
                    Selesai
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handlePaySubmit} className="mt-5 space-y-4">
                <div className="text-xs text-slate-600 space-y-1 pb-3 border-b border-slate-100">
                  <p className="text-sm font-bold text-slate-900">{payModalInvoice.cadetName}</p>
                  <p>
                    {payModalInvoice.categoryName} · {formatMonthLabel(payModalInvoice.periodMonth)}
                  </p>
                  <p className="num-amount">
                    Tagihan Bersih: {formatIDR(getInvoiceNetAmount(payModalInvoice))}
                    {getInvoiceDiscount(payModalInvoice) > 0
                      ? ` (Keringanan -${formatIDR(getInvoiceDiscount(payModalInvoice))})`
                      : ''}{' '}
                    · Terbayar: {formatIDR(payModalInvoice.paidAmount)} · Sisa:{' '}
                    <strong className="text-slate-900">{formatIDR(getInvoiceRemaining(payModalInvoice))}</strong>
                  </p>
                </div>

                {payError && (
                  <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    {payError}
                  </div>
                )}

                <div>
                  <label htmlFor="pay-amount" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Nominal Pembayaran / Cicilan (Rp)
                  </label>
                  <CurrencyInput
                    id="pay-amount"
                    required
                    value={payAmount}
                    onValueChange={setPayAmount}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  />
                  {requiresStampDuty(Number(payAmount)) && (
                    <div className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                      <strong>Ketentuan Bea Meterai (UU No. 10/2020):</strong> Nominal pembayaran &gt;{' '}
                      {formatIDR(STAMP_DUTY_THRESHOLD_IDR)} — kuitansi cetak untuk orang tua otomatis dilengkapi kotak{' '}
                      <strong>Meterai {formatIDR(STAMP_DUTY_AMOUNT_IDR)}</strong>.
                    </div>
                  )}
                  {payModalInvoice.allowInstallment && (
                    <div className="flex items-center gap-2 mt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPayAmount(String(Math.ceil(getInvoiceRemaining(payModalInvoice) / 2)))
                        }
                        className="text-xs text-[#0F3D73] hover:underline font-medium"
                      >
                        Bayar 50% (Cicilan)
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(getInvoiceRemaining(payModalInvoice)))}
                        className="text-xs text-[#0F3D73] hover:underline font-medium"
                      >
                        Lunasi Sisa Penuh
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="pay-method" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Metode Pembayaran
                  </label>
                  <select
                    id="pay-method"
                    value={currentUser?.role === 'staf' ? 'tunai' : payMethod}
                    disabled={currentUser?.role === 'staf'}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  >
                    <option value="tunai">Tunai Loket Bendahara</option>
                    <option value="transfer">Transfer Bank NTT / BRI</option>
                    <option value="qris">QRIS Sekolah</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="pay-fund-source" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Masuk ke Sumber Dana / Kantong Kas
                  </label>
                  <select
                    id="pay-fund-source"
                    value={payFundSourceId}
                    onChange={(e) => setPayFundSourceId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  >
                    {activeFundSources.length === 0 && <option value="">Kas Umum</option>}
                    {activeFundSources.map((fund) => (
                      <option key={fund.id} value={fund.id}>
                        {fund.name}{fund.accountInfo ? ` (${fund.accountInfo})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="pay-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Catatan Pembayaran (Opsional)
                  </label>
                  <input
                    id="pay-notes"
                    type="text"
                    maxLength={240}
                    value={payNotes}
                    onChange={(e) => setPayNotes(e.target.value)}
                    placeholder="Mis. Cicilan tahap 2 oleh orang tua taruna"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  />
                </div>

                {/* SPJ / Transfer Proof Attachment */}
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <span className="block text-xs font-semibold text-slate-800">
                    Lampiran Bukti Pembayaran / Transfer (Wajib SPJ)
                  </span>
                  {(payMethod === 'transfer' || payMethod === 'qris') && (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                      Verifikasi bank mingguan menuntut bukti transfer/QRIS dilampirkan.
                    </p>
                  )}
                  {payProofStatus === 'ada_bukti' && (
                    <div className="space-y-2">
                      <label className="flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#0F3D73] bg-white hover:bg-slate-50 border border-dashed border-slate-300 rounded-lg cursor-pointer">
                        <ImagePlus className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {payProofUploading
                            ? 'Mengompresi gambar...'
                            : payProofDataUrl
                              ? `Ganti Foto (${payProofFileName || 'bukti.jpg'})`
                              : 'Unggah Foto Bukti Transfer / Kuitansi'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => void handlePayProofFile(e)}
                          className="sr-only"
                        />
                      </label>
                      {payProofDataUrl && (
                        <div className="flex items-center justify-between gap-2 p-2 bg-white border border-slate-200 rounded-lg">
                          <div className="flex items-center gap-2 min-w-0">
                            <img
                              src={payProofDataUrl}
                              alt="Pratinjau bukti pembayaran"
                              className="w-10 h-10 object-cover rounded border border-slate-200 shrink-0"
                            />
                            <p className="text-xs text-slate-800 truncate">{payProofFileName}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setPayProofDataUrl('');
                              setPayProofFileName('');
                            }}
                            className="text-xs text-slate-500 hover:text-red-700 px-1.5"
                          >
                            Hapus
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payProofStatus === 'tanpa_bukti'}
                      onChange={(e) => setPayProofStatus(e.target.checked ? 'tanpa_bukti' : 'ada_bukti')}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span>
                      <strong>Tandai Tanpa Bukti</strong> (terpantau saat SPJ)
                    </span>
                  </label>
                  {payProofStatus === 'tanpa_bukti' && (
                    <input
                      type="text"
                      required
                      maxLength={200}
                      value={payProofReason}
                      onChange={(e) => setPayProofReason(e.target.value)}
                      placeholder="Alasan tanpa bukti (mis. Tunai loket — kuitansi cetak menyusul)"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                    />
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setPayModalInvoice(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={payProofUploading}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                  >
                    Simpan Pembayaran
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Manual WhatsApp Billing Notification Modal */}
      {waModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-wa-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-wa-title" className="text-base font-bold text-slate-900">
                {waModal.mode === 'receipt'
                  ? 'Kirim Kuitansi Pembayaran via WhatsApp'
                  : 'Notifikasi Tagihan WhatsApp ke Wali Murid'}
              </h3>
              <button
                type="button"
                onClick={() => setWaModal(null)}
                aria-label="Tutup dialog WhatsApp"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <span className="font-semibold text-slate-900">{waModal.cadet.guardianName}</span> · Wali dari{' '}
                  <span className="font-semibold text-slate-900">{waModal.cadet.fullName}</span>
                </div>
                <span className="font-mono text-slate-700">WA: +{waModal.phone || 'Belum diisi'}</span>
              </div>

              <div>
                <label htmlFor="wa-message-box" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Pratinjau Pesan (Dapat disunting sebelum dikirim)
                </label>
                <textarea
                  id="wa-message-box"
                  rows={11}
                  value={waModal.message}
                  onChange={(e) => setWaModal({ ...waModal, message: e.target.value })}
                  className="w-full px-3 py-2.5 text-xs leading-relaxed bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => void handleCopyWa()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg"
                >
                  {copiedWa ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                  {copiedWa ? 'Pesan Disalin' : 'Salin Teks'}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setWaModal(null)}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                  >
                    Tutup
                  </button>
                  <a
                    href={`https://wa.me/${waModal.phone}?text=${encodeURIComponent(waModal.message)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleMarkWaSent()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <MessageCircle className="w-4 h-4" aria-hidden="true" />
                    Buka WhatsApp & Catat Log
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Invoice Modal */}
      {showInvModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-inv-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-inv-title" className="text-base font-bold text-slate-900">
                Buat Tagihan Iuran Taruna
              </h3>
              <button
                type="button"
                onClick={() => setShowInvModal(false)}
                aria-label="Tutup formulir buat tagihan"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleAddInvoice} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="i-cadet" className="block text-xs font-semibold text-slate-700 mb-1">
                  Taruna
                </label>
                <select
                  id="i-cadet"
                  required
                  value={iCadetId}
                  onChange={(e) => {
                    setICadetId(e.target.value);
                    const selected = cadets.find((cadet) => cadet.id === e.target.value);
                    if (selected && selectedCategoryForInvoice) {
                      setIAmount(String(getCadetCategoryAmount(selectedCategoryForInvoice, selected.entryYear) || 250000));
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {cadets.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.className}, {c.entryYear ? c.entryYear : 'tahun masuk belum diisi'})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="i-cat" className="block text-xs font-semibold text-slate-700 mb-1">
                  Jenis Iuran
                </label>
                <select
                  id="i-cat"
                  required
                  value={iCatId}
                  onChange={(e) => {
                    setICatId(e.target.value);
                    const cat = incomeCategories.find((c) => c.id === e.target.value);
                    if (cat) {
                      const cadet = cadets.find((item) => item.id === iCadetId);
                      const amount = cadet ? getCadetCategoryAmount(cat, cadet.entryYear) : cat.defaultAmount;
                      if (amount > 0) setIAmount(String(amount));
                      const cycle = getCategoryBillingCycle(cat);
                      if (cycle === 'saat_pkl') {
                        setIAllowInstallment(false);
                        setINotes('Premi asuransi perlindungan taruna saat pemberangkatan PKL kapal/darat');
                      } else {
                        setIAllowInstallment(true);
                        if (iNotes === 'Premi asuransi perlindungan taruna saat pemberangkatan PKL kapal/darat') {
                          setINotes('');
                        }
                      }
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {incomeCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                    {c.name}
                    {(selectedCadetForInvoice ? getCadetCategoryAmount(c, selectedCadetForInvoice.entryYear) : c.defaultAmount) > 0
                      ? ` — ${formatIDR(selectedCadetForInvoice ? getCadetCategoryAmount(c, selectedCadetForInvoice.entryYear) : c.defaultAmount)}`
                      : ''} ({formatCategorySchedule(c)})
                  </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="i-period" className="block text-xs font-semibold text-slate-700 mb-1">
                    Periode Bulan
                  </label>
                  <input
                    id="i-period"
                    type="month"
                    required
                    value={iPeriod}
                    onChange={(e) => setIPeriod(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="i-due" className="block text-xs font-semibold text-slate-700 mb-1">
                    Jatuh Tempo
                  </label>
                  <input
                    id="i-due"
                    type="date"
                    required
                    value={iDueDate}
                    onChange={(e) => setIDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="i-amount" className="block text-xs font-semibold text-slate-700 mb-1">
                    Nominal Tagihan Pokok (Rp)
                  </label>
                  <CurrencyInput
                    id="i-amount"
                    required
                    value={iAmount}
                    onValueChange={setIAmount}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                  />
                </div>
                <div>
                  <label htmlFor="i-discount" className="block text-xs font-semibold text-slate-700 mb-1">
                    Beasiswa / Keringanan (Rp)
                  </label>
                  <CurrencyInput
                    id="i-discount"
                    value={iDiscountAmount}
                    onValueChange={setIDiscountAmount}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                  />
                </div>
              </div>
              {requiresStampDuty(Math.max(0, Number(iAmount || 0) - Number(iDiscountAmount || 0))) && (
                <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Nominal tagihan bersih &gt; {formatIDR(STAMP_DUTY_THRESHOLD_IDR)}: apabila dibayar sekaligus &gt; Rp 5 jt, kuitansi cetak otomatis memuat kotak <strong>Meterai Rp 10.000 (UU 10/2020)</strong>.
                </p>
              )}
              {Number(iDiscountAmount || 0) > 0 && (
                <div>
                  <label htmlFor="i-discount-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                    Alasan Beasiswa / Keringanan
                  </label>
                  <input
                    id="i-discount-reason"
                    type="text"
                    maxLength={140}
                    value={iDiscountReason}
                    onChange={(e) => setIDiscountReason(e.target.value)}
                    placeholder="Mis. Beasiswa Prestasi / Keringanan Ekonomi"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={iAllowInstallment}
                  onChange={(e) => setIAllowInstallment(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Izinkan pembayaran bertahap (kebijakan cicil biaya)
              </label>
              <div>
                <label htmlFor="i-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Keterangan
                </label>
                <input
                  id="i-notes"
                  type="text"
                  maxLength={240}
                  value={iNotes}
                  onChange={(e) => setINotes(e.target.value)}
                  placeholder="Mis. Syarat administrasi PKL kapal"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowInvModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                >
                  Terbitkan Tagihan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Beasiswa / Keringanan Modal */}
      {discountModalInvoice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-discount-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-discount-title" className="text-base font-bold text-slate-900">
                Beasiswa / Keringanan Tagihan Taruna
              </h3>
              <button
                type="button"
                onClick={() => setDiscountModalInvoice(null)}
                aria-label="Tutup dialog keringanan tagihan"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleApplyDiscount} className="mt-4 space-y-4">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                <p className="font-bold text-slate-900">{discountModalInvoice.cadetName}</p>
                <p className="text-slate-600">
                  {discountModalInvoice.categoryName} · {formatMonthLabel(discountModalInvoice.periodMonth)}
                </p>
                <p className="num-amount text-slate-800">
                  Tagihan Pokok: <strong>{formatIDR(discountModalInvoice.totalAmount)}</strong> · Terbayar:{' '}
                  <strong>{formatIDR(discountModalInvoice.paidAmount)}</strong>
                </p>
              </div>

              {discError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {discError}
                </div>
              )}

              <div>
                <label htmlFor="disc-amount" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nominal Potongan Beasiswa / Keringanan (Rp)
                </label>
                <CurrencyInput
                  id="disc-amount"
                  required
                  value={discAmount}
                  onValueChange={setDiscAmount}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                />
                <p className="text-[11px] text-slate-500 mt-1 num-amount">
                  Sisa tagihan setelah potongan:{' '}
                  <strong className="text-slate-900">
                    {formatIDR(
                      Math.max(
                        0,
                        discountModalInvoice.totalAmount -
                          Math.min(discountModalInvoice.totalAmount, Math.max(0, Number(discAmount || 0))) -
                          discountModalInvoice.paidAmount
                      )
                    )}
                  </strong>
                </p>
              </div>

              <div>
                <label htmlFor="disc-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                  Dasar / Alasan Beasiswa atau Keringanan
                </label>
                <input
                  id="disc-reason"
                  type="text"
                  maxLength={140}
                  required={Number(discAmount || 0) > 0}
                  value={discReason}
                  onChange={(e) => setDiscReason(e.target.value)}
                  placeholder="Mis. Beasiswa Prestasi Taruna / Keringanan SK Kepala Sekolah"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setDiscountModalInvoice(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={discSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {discSubmitting ? 'Menyimpan...' : 'Terapkan Keringanan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Kartu Pembayaran per Taruna Modal */}
      {paymentCardCadet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-payment-card-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 id="modal-payment-card-title" className="text-base font-bold text-slate-900">
                  Kartu Pembayaran Taruna — {paymentCardCadet.fullName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  NIS: <span className="font-mono">{paymentCardCadet.nis}</span> · Kelas{' '}
                  <span className="font-mono">{paymentCardCadet.className}</span> · {paymentCardCadet.major} · Wali:{' '}
                  {paymentCardCadet.guardianName}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {clearances.get(paymentCardCadet.id) && (
                  <button
                    type="button"
                    onClick={async () =>
                      (await loadPdfReports()).exportCadetPaymentCardPDF(
                        paymentCardCadet,
                        paymentCardInvoices,
                        paymentCardTransactions,
                        clearances.get(paymentCardCadet.id)!,
                        currentUser?.displayName ?? 'Bendahara Sekolah'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                  >
                    <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                    Cetak Kartu PDF
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPaymentCardCadetId(null)}
                  aria-label="Tutup kartu pembayaran taruna"
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {/* Summary Grid */}
              {(() => {
                const cl = clearances.get(paymentCardCadet.id);
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">Tagihan Bersih</p>
                      <p className="text-sm num-amount font-bold text-slate-900 mt-1">
                        {formatIDR(cl?.totalBilled ?? 0)}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">Beasiswa / Keringanan</p>
                      <p className="text-sm num-amount font-bold text-[#0F3D73] mt-1">
                        {formatIDR(cl?.totalDiscount ?? 0)}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">Total Sudah Dibayar</p>
                      <p className="text-sm num-amount font-bold text-emerald-700 mt-1">
                        {formatIDR(cl?.totalPaid ?? 0)}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">Sisa Tunggakan</p>
                      <p
                        className={`text-sm num-amount font-bold mt-1 ${
                          (cl?.totalArrears ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatIDR(cl?.totalArrears ?? 0)}
                      </p>
                    </div>
                  </div>
                );
              })()}

              {/* Daftar Tagihan */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                  Rincian Kewajiban Iuran ({paymentCardInvoices.length})
                </h4>
                <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full min-w-[560px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2 px-2.5 whitespace-nowrap">Periode</th>
                        <th className="py-2 px-2.5">Jenis Iuran</th>
                        <th className="py-2 px-2.5 text-right whitespace-nowrap">Pokok</th>
                        <th className="py-2 px-2.5 text-right whitespace-nowrap">Keringanan</th>
                        <th className="py-2 px-2.5 text-right whitespace-nowrap">Terbayar</th>
                        <th className="py-2 px-2.5 text-right whitespace-nowrap">Sisa</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">Status / Umur</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paymentCardInvoices.map((inv) => {
                        const disc = getInvoiceDiscount(inv);
                        const rem = getInvoiceRemaining(inv);
                        const ag = classifyArrearsAging(inv, todayIso);
                        return (
                          <tr key={inv.id}>
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              {formatInvoicePeriodLabel(inv, categoryMap.get(inv.categoryId))}
                            </td>
                            <td className="py-2 px-2.5 font-medium text-slate-900">{inv.categoryName}</td>
                            <td className="py-2 px-2.5 text-right num-amount whitespace-nowrap">
                              {formatIDR(inv.totalAmount)}
                            </td>
                            <td className="py-2 px-2.5 text-right num-amount whitespace-nowrap text-[#0F3D73]">
                              {disc > 0 ? `-${formatIDR(disc)}` : '-'}
                            </td>
                            <td className="py-2 px-2.5 text-right num-amount whitespace-nowrap text-emerald-700">
                              {formatIDR(inv.paidAmount)}
                            </td>
                            <td className="py-2 px-2.5 text-right num-amount font-semibold">
                              {formatIDR(rem)}
                            </td>
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              <span
                                className={
                                  rem === 0
                                    ? 'text-emerald-700 font-semibold'
                                    : ag.overdueDays > 0
                                      ? 'text-red-700 font-semibold'
                                      : 'text-amber-700 font-semibold'
                                }
                              >
                                {rem === 0 ? 'Lunas' : ag.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                      {paymentCardInvoices.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-slate-500">
                            Belum ada tagihan tercatat untuk taruna ini.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="sm:hidden space-y-2">
                  {paymentCardInvoices.map((inv) => {
                    const disc = getInvoiceDiscount(inv);
                    const rem = getInvoiceRemaining(inv);
                    const ag = classifyArrearsAging(inv, todayIso);
                    return (
                      <div key={inv.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="min-w-0">
                            <p className="font-semibold text-xs text-slate-900 leading-snug">{inv.categoryName}</p>
                            <p className="text-[11px] text-slate-500">{formatInvoicePeriodLabel(inv, categoryMap.get(inv.categoryId))}</p>
                            <p className="text-[11px] text-slate-400 num-amount">
                              Pokok {formatIDR(inv.totalAmount)}{disc > 0 ? ' · Keringanan ' + formatIDR(disc) : ''}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className={'num-amount text-sm font-bold ' + (rem === 0 ? 'text-slate-900' : 'text-red-700')}>{formatIDR(rem)}</p>
                            <p className="text-[11px] text-emerald-700 num-amount">Bayar: {formatIDR(inv.paidAmount)}</p>
                            <p className="text-[11px] font-semibold">{rem === 0 ? 'Lunas' : ag.label}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {paymentCardInvoices.length === 0 && (
                    <p className="py-6 text-center text-xs text-slate-500">Belum ada tagihan tercatat untuk taruna ini.</p>
                  )}
                </div>
              </div>


              {/* Saldo Titipan */}
              {paymentCardCadet && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                    Saldo Titipan (Uang Titipan Taruna)
                  </h4>
                  {cadetCredits.filter((c) => c.cadetId === paymentCardCadet.id && c.balance > 0).length === 0 ? (
                    <p className="text-xs text-slate-500">Tidak ada saldo titipan yang tersedia.</p>
                  ) : (
                    <>
                    <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                            <th className="py-2 px-2.5">Pos</th>
                            <th className="py-2 px-2.5 text-right">Saldo</th>
                            <th className="py-2 px-2.5 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {cadetCredits
                            .filter((c) => c.cadetId === paymentCardCadet.id && c.balance > 0)
                            .map((c) => (
                              <tr key={c.id}>
                                <td className="py-2 px-2.5 font-medium text-slate-900">
                                  {categoryMap.get(c.categoryId)?.name ?? c.categoryId}
                                </td>
                                <td className="py-2 px-2.5 text-right num-amount font-semibold">{formatIDR(c.balance)}</td>
                                <td className="py-2 px-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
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
                            ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="sm:hidden space-y-2">
                      {cadetCredits
                        .filter((c) => c.cadetId === paymentCardCadet.id && c.balance > 0)
                        .map((c) => (
                          <div key={c.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <p className="font-medium text-xs text-slate-900 truncate">{categoryMap.get(c.categoryId)?.name ?? c.categoryId}</p>
                              <p className="num-amount text-sm font-bold text-amber-700 whitespace-nowrap">{formatIDR(c.balance)}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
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
                        ))}
                    </div>
                    </>
                  )}
                </div>
              )}

      {/* Dialog Refund Titipan */}
      {refundCatId && paymentCardCadet && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60" role="dialog" aria-modal="true" aria-label="Kembalikan saldo titipan">
          <div className="w-full max-w-md bg-white rounded-xl shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-slate-900">
                Refund Titipan — {paymentCardCadet.fullName} · {categoryMap.get(refundCatId)?.name ?? refundCatId}
              </h3>
              <button type="button" onClick={() => setRefundCatId(null)} className="text-slate-500 hover:text-slate-800" aria-label="Tutup">
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleRefundSubmit} className="space-y-4">
              <p className="text-xs text-slate-600">
                Saldo saat ini: <strong className="num-amount">{formatIDR(refundCredit?.balance ?? 0)}</strong>. Pengembalian dicatat sebagai pengeluaran kas dan mengurangi titipan.
              </p>
              <div>
                <label htmlFor="refund-amount" className="block text-xs font-semibold text-slate-700 mb-1.5">Nominal refund (Rp)</label>
                <CurrencyInput
                  id="refund-amount"
                  required
                  value={refundAmount}
                  onValueChange={setRefundAmount}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="refund-method" className="block text-xs font-semibold text-slate-700 mb-1.5">Metode</label>
                  <select
                    id="refund-method"
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="tunai">Tunai</option>
                    <option value="transfer">Transfer</option>
                    <option value="qris">QRIS</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="refund-fund" className="block text-xs font-semibold text-slate-700 mb-1.5">Sumber dana</label>
                  <select
                    id="refund-fund"
                    value={refundFundSourceId}
                    onChange={(e) => setRefundFundSourceId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">(Otomatis)</option>
                    {fundSources.filter((f) => f.active).map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="refund-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">Keterangan (wajib)</label>
                <input
                  id="refund-notes"
                  required
                  value={refundNotes}
                  onChange={(e) => setRefundNotes(e.target.value)}
                  placeholder="Mis. Taruna pindah, titipan dikembalikan ke wali"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
              {refundError && <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{refundError}</div>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setRefundCatId(null)} className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={refundSubmitting}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
                >
                  {refundSubmitting ? 'Menyimpan…' : 'Kembalikan Titipan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

              {/* Riwayat Pembayaran */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                  Riwayat Transaksi Pembayaran ({paymentCardTransactions.length})
                </h4>
                <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2 px-2.5">Tanggal</th>
                        <th className="py-2 px-2.5">No. Kwitansi</th>
                        <th className="py-2 px-2.5">Uraian</th>
                        <th className="py-2 px-2.5">Metode</th>
                        <th className="py-2 px-2.5 text-right">Nominal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paymentCardTransactions.map((tx) => (
                        <tr key={tx.id}>
                          <td className="py-2 px-2.5 num-amount whitespace-nowrap">
                            {formatDateID(tx.date)}
                          </td>
                          <td className="py-2 px-2.5 font-mono whitespace-nowrap">{tx.referenceNo}</td>
                          <td className="py-2 px-2.5 text-slate-700">{tx.description}</td>
                          <td className="py-2 px-2.5 uppercase whitespace-nowrap">{tx.paymentMethod}</td>
                          <td className={`py-2 px-2.5 text-right num-amount font-semibold whitespace-nowrap ${tx.type === 'pengeluaran' ? 'text-red-700' : 'text-emerald-700'}`}>
                            {tx.type === 'pengeluaran' ? `-${formatIDR(tx.amount)}` : formatIDR(tx.amount)}
                          </td>
                        </tr>
                      ))}
                      {paymentCardTransactions.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-500">
                            Belum ada transaksi pembayaran tercatat.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="sm:hidden space-y-2">
                  {paymentCardTransactions.map((tx) => (
                    <div key={tx.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <p className="text-[11px] text-slate-600 leading-snug">{tx.description}</p>
                          <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                            {formatDateID(tx.date)} · {tx.referenceNo}
                          </p>
                          <p className="text-[11px] uppercase text-slate-400">{tx.paymentMethod}</p>
                        </div>
                        <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (tx.type === 'pengeluaran' ? 'text-red-700' : 'text-emerald-700')}>
                          {tx.type === 'pengeluaran' ? '-' : ''}{formatIDR(tx.amount)}
                        </p>
                      </div>
                    </div>
                  ))}
                  {paymentCardTransactions.length === 0 && (
                    <p className="py-6 text-center text-xs text-slate-500">Belum ada transaksi pembayaran tercatat.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Multi-Tagihan & Di Muka */}
      {multiOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60" role="dialog" aria-modal="true" aria-label="Bayar multi-tagihan dan di muka">
          <div className="w-full max-w-xl bg-white rounded-xl shadow-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-slate-900">Bayar Multi-Tagihan & Di Muka</h3>
              <button type="button" onClick={() => setMultiOpen(false)} className="text-slate-500 hover:text-slate-800" aria-label="Tutup">
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleMultiSubmit} className="space-y-4">
              <div>
                <label htmlFor="multi-cadet" className="block text-xs font-semibold text-slate-700 mb-1.5">Taruna</label>
                <select
                  id="multi-cadet"
                  required
                  value={multiCadetId}
                  onChange={(e) => {
                    const cadet = cadets.find((item) => item.id === e.target.value);
                    setMultiCadetId(e.target.value);
                    if (cadet) {
                      const amount = multiCatIds.reduce((sum, categoryId) => {
                        const category = incomeCategories.find((item) => item.id === categoryId);
                        return sum + (category ? getCadetCategoryAmount(category, cadet.entryYear) : 0);
                      }, 0);
                      setMultiAmount(String(amount));
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                >
                  <option value="">— Pilih taruna —</option>
                  {cadets.map((c) => (
                    <option key={c.id} value={c.id}>{c.fullName} · {c.nis} · {c.className}</option>
                  ))}
                </select>
              </div>
              <fieldset>
                <legend className="text-xs font-semibold text-slate-700 mb-1.5">Pos iuran (berurutan: tunggakan tertua dulu)</legend>
                <div className="space-y-1.5">
                  {incomeCategories.map((cat) => (
                    <label key={cat.id} className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={multiCatIds.includes(cat.id)}
                        onChange={(e) => {
                          const nextIds = e.target.checked ? [...multiCatIds, cat.id] : multiCatIds.filter((id) => id !== cat.id);
                          setMultiCatIds(nextIds);
                          const cadet = cadetMap.get(multiCadetId);
                          if (cadet) {
                            const amount = nextIds.reduce((sum, id) => {
                              const category = incomeCategories.find((item) => item.id === id);
                              return sum + (category ? getCadetCategoryAmount(category, cadet.entryYear) : 0);
                            }, 0);
                            setMultiAmount(String(amount));
                          }
                        }}
                      />
                      <span>{cat.name}</span>
                      <span className="text-slate-400">· {formatIDR(multiCadetId ? getCadetCategoryAmount(cat, cadetMap.get(multiCadetId)?.entryYear ?? 0) : cat.defaultAmount)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div>
                <label htmlFor="multi-amount" className="block text-xs font-semibold text-slate-700 mb-1.5">Total pembayaran (Rp) — tunai/transfer sekaligus</label>
                <CurrencyInput
                  id="multi-amount"
                  required
                  value={multiAmount}
                  onValueChange={setMultiAmount}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="multi-method" className="block text-xs font-semibold text-slate-700 mb-1.5">Metode</label>
                  <select
                    id="multi-method"
                    value={currentUser?.role === 'staf' ? 'tunai' : multiMethod}
                    disabled={currentUser?.role === 'staf'}
                    onChange={(e) => setMultiMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="tunai">Tunai</option>
                    <option value="transfer">Transfer</option>
                    <option value="qris">QRIS</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="multi-fund" className="block text-xs font-semibold text-slate-700 mb-1.5">Sumber dana</label>
                  <select
                    id="multi-fund"
                    value={multiFundSourceId}
                    onChange={(e) => setMultiFundSourceId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">(Otomatis)</option>
                    {fundSources.filter((f) => f.active).map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              {multiPlan && multiPlan.valid && (
                <div className="border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                  <p className="font-semibold text-slate-800">Rencana alokasi (FIFO tertua dulu)</p>
                  {multiPlan.allocations.length === 0 && <p className="text-slate-500">Tidak ada tunggakan — seluruh nominal menjadi saldo titipan.</p>}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="text-slate-500 font-semibold">
                          <th className="py-1 pr-2">Periode</th>
                          <th className="py-1 pr-2">Pos</th>
                          <th className="py-1 text-right">Nominal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {multiPlan.allocations.map((a) => (
                          <tr key={a.invoiceId} className="border-t border-slate-100">
                            <td className="py-1 pr-2">{formatMonthLabel(a.periodMonth)}</td>
                            <td className="py-1 pr-2">{a.categoryName}</td>
                            <td className="py-1 text-right num-amount">{formatIDR(a.amount)}</td>
                          </tr>
                        ))}
                        {multiPlan.titipanAmount > 0 && (
                          <tr className="border-t border-slate-100 font-semibold">
                            <td className="py-1 pr-2" colSpan={2}>Sisa → Saldo Titipan</td>
                            <td className="py-1 text-right num-amount">{formatIDR(multiPlan.titipanAmount)}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              {multiCadetId && multiCatIds.length > 0 && (() => {
                const credits = cadetCredits.filter((c) => c.cadetId === multiCadetId && multiCatIds.includes(c.categoryId) && c.balance > 0);
                if (credits.length === 0) return null;
                return (
                  <p className="text-xs text-slate-600">
                    Saldo titipan tersedia: {credits.map((c) => `${categoryMap.get(c.categoryId)?.name ?? c.categoryId} ${formatIDR(c.balance)}`).join('; ')}
                  </p>
                );
              })()}
              {multiError && <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{multiError}</div>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setMultiOpen(false)} className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={multiSubmitting || !multiPlan?.valid}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0F3D73] hover:bg-[#0B2F5C] rounded-lg disabled:opacity-50"
                >
                  {multiSubmitting ? 'Menyimpan…' : 'Simpan Pembayaran Multi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
