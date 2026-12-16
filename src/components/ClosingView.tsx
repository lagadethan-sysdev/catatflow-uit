import React, { useEffect, useMemo, useState } from 'react';
import { CurrencyInput } from './CurrencyInput';
import { TableScrollHint } from './TableScrollHint';
import {
  AlertTriangle,
  BookCheck,
  Building,
  Calculator,
  CheckCircle2,
  FileDown,
  Lock,
  Save,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  ClosingIntegrityVerdict,
  verifyClosingIntegrity,
} from '../services/integrity';
import { FUND_KIND_LABELS, MonthlyClosing } from '../types/finance';
import {
  canPerformAction,
  computeFundBalances,
  formatAcademicYearPeriod,
  formatDateID,
  formatIDR,
  formatMonthLabel,
  getTodayISO,
} from '../utils/financeRules';
const loadPdfReports = () => import('../utils/pdfReports');

const CLOSING_ANCHOR_LABELS: Record<string, string> = {
  utuh: 'Terverifikasi',
  isi_berubah: 'Isi Berubah',
  jangkar_hilang: 'Jangkar Tidak Ditemukan',
  jangkar_tidak_cocok: 'Jangkar Tidak Cocok',
  tanpa_jangkar: 'Tanpa Jangkar',
};

const CLOSING_ANCHOR_STYLES: Record<string, string> = {
  utuh: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  isi_berubah: 'bg-red-50 text-red-800 border-red-200',
  jangkar_hilang: 'bg-amber-50 text-amber-800 border-amber-200',
  jangkar_tidak_cocok: 'bg-red-50 text-red-800 border-red-200',
  tanpa_jangkar: 'bg-slate-100 text-slate-600 border-slate-300',
};

/**
 * Chip status jangkar + sidik isi pada riwayat tutup buku. Label sengaja
 * "Terverifikasi", bukan "Asli": digest adalah checksum, bukan tanda tangan
 * server. Tooltip memuat penjelasan lengkap agar auditor paham batasnya.
 */
function ClosingAnchorChip({
  closing,
  verdict,
}: {
  closing: MonthlyClosing;
  verdict: ClosingIntegrityVerdict | undefined;
}) {
  if (closing.status !== 'closed') {
    return <span className="text-[10px] text-slate-400">—</span>;
  }
  if (!closing.contentDigest) {
    return (
      <span
        className="inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold bg-slate-100 text-slate-600 border-slate-300"
        title="Ditutup sebelum jangkar integritas diterapkan; tidak ada sidik isi untuk diverifikasi."
      >
        Tanpa Jangkar
      </span>
    );
  }
  if (!verdict) {
    return <span className="text-[10px] text-slate-400">memeriksa…</span>;
  }
  return (
    <span
      className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${CLOSING_ANCHOR_STYLES[verdict.status]}`}
      title={`${verdict.detail}\nSidik: ${verdict.storedDigest}`}
    >
      {CLOSING_ANCHOR_LABELS[verdict.status]}
    </span>
  );
}

const DENOMINATIONS = [
  { label: 'Rp 100.000', value: 100000 },
  { label: 'Rp 50.000', value: 50000 },
  { label: 'Rp 20.000', value: 20000 },
  { label: 'Rp 10.000', value: 10000 },
  { label: 'Rp 5.000', value: 5000 },
  { label: 'Rp 2.000', value: 2000 },
  { label: 'Rp 1.000', value: 1000 },
] as const;

export function ClosingView() {
  const {
    currentUser,
    selectedMonth,
    fundSources,
    cashflows,
    monthlyClosings,
    saveMonthlyClosing,
    isMonthClosed,
    auditLogs,
  } = useFinance();

  const canClose = currentUser ? canPerformAction(currentUser.role, 'record_cashflow') : false;
  const periodLocked = isMonthClosed(selectedMonth);

  const fundBalances = useMemo(
    () => computeFundBalances(fundSources, cashflows, selectedMonth),
    [fundSources, cashflows, selectedMonth]
  );

  const cashFunds = useMemo(
    () => fundBalances.filter((f) => f.kind === 'kas_tunai'),
    [fundBalances]
  );
  const bankFunds = useMemo(
    () => fundBalances.filter((f) => f.kind === 'rekening_bank'),
    [fundBalances]
  );
  const otherFunds = useMemo(
    () => fundBalances.filter((f) => f.kind === 'pos_dana'),
    [fundBalances]
  );

  const bookCashBalance = useMemo(
    () => cashFunds.reduce((sum, f) => sum + f.currentBalance, 0),
    [cashFunds]
  );
  const bookBankBalance = useMemo(
    () => bankFunds.reduce((sum, f) => sum + f.currentBalance, 0),
    [bankFunds]
  );
  const totalBookBalance = useMemo(
    () => fundBalances.reduce((sum, f) => sum + f.currentBalance, 0),
    [fundBalances]
  );

  const existingClosing = useMemo(
    () => monthlyClosings.find((c) => c.periodMonth === selectedMonth) ?? null,
    [monthlyClosings, selectedMonth]
  );

  // Guided form state
  const [closingDate, setClosingDate] = useState(getTodayISO());
  const [physicalCashInput, setPhysicalCashInput] = useState(String(bookCashBalance));
  const [bankStatementInput, setBankStatementInput] = useState(String(bookBankBalance));
  const [varianceNotes, setVarianceNotes] = useState('');
  const [principalName, setPrincipalName] = useState('Capt. Hendra L. Ndoen, M.Mar');
  const [treasurerName, setTreasurerName] = useState(currentUser?.displayName || 'Bendahara Sekolah');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Opsi 2: verifikasi jangkar + sidik isi setiap dokumen tutup buku yang
  // sudah closed. Dihitung ulang setiap kali riwayat atau log audit berubah.
  const [closingVerdicts, setClosingVerdicts] = useState<Record<string, ClosingIntegrityVerdict>>({});
  useEffect(() => {
    let cancelled = false;
    const targets = monthlyClosings.filter((c) => c.status === 'closed' && c.contentDigest);
    if (targets.length === 0) {
      setClosingVerdicts({});
      return;
    }
    void (async () => {
      const entries = await Promise.all(
        targets.map(async (c) => [c.id, await verifyClosingIntegrity(c, auditLogs)] as const)
      );
      if (!cancelled) setClosingVerdicts(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
  }, [monthlyClosings, auditLogs]);

  // Optional denomination helper
  const [showDenomCalc, setShowDenomCalc] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<number, string>>({});
  const [coinsTotal, setCoinsTotal] = useState('0');

  useEffect(() => {
    if (existingClosing) {
      setClosingDate(existingClosing.closingDate);
      setPhysicalCashInput(String(existingClosing.physicalCashCount));
      setBankStatementInput(String(existingClosing.bankStatementBalance));
      setVarianceNotes(existingClosing.varianceNotes);
      setPrincipalName(existingClosing.principalName || 'Capt. Hendra L. Ndoen, M.Mar');
      setTreasurerName(existingClosing.treasurerName || currentUser?.displayName || 'Bendahara Sekolah');
    } else {
      setClosingDate(getTodayISO());
      setPhysicalCashInput(String(bookCashBalance));
      setBankStatementInput(String(bookBankBalance));
      setVarianceNotes('');
      setPrincipalName('Capt. Hendra L. Ndoen, M.Mar');
      setTreasurerName(currentUser?.displayName || 'Bendahara Sekolah');
    }
    setFormError(null);
  }, [existingClosing, selectedMonth, bookCashBalance, bookBankBalance, currentUser?.displayName]);

  const effectiveBookCash = existingClosing?.status === 'closed' ? existingClosing.bookCashBalance : bookCashBalance;
  const effectiveBookBank = existingClosing?.status === 'closed' ? existingClosing.bookBankBalance : bookBankBalance;

  const parsedPhysicalCash = Number(physicalCashInput);
  const parsedBankStatement = Number(bankStatementInput);
  const safePhysicalCash = Number.isFinite(parsedPhysicalCash) ? Math.round(parsedPhysicalCash) : 0;
  const safeBankStatement = Number.isFinite(parsedBankStatement) ? Math.round(parsedBankStatement) : 0;

  const cashVariance = safePhysicalCash - effectiveBookCash;
  const bankVariance = safeBankStatement - effectiveBookBank;
  const totalVariance = cashVariance + bankVariance;
  const hasVariance = cashVariance !== 0 || bankVariance !== 0;

  const denomCalculatedTotal = useMemo(() => {
    let sum = 0;
    for (const d of DENOMINATIONS) {
      const qty = Number(denomCounts[d.value] || 0);
      if (Number.isFinite(qty) && qty > 0) {
        sum += Math.round(qty) * d.value;
      }
    }
    const coins = Number(coinsTotal || 0);
    if (Number.isFinite(coins) && coins > 0) {
      sum += Math.round(coins);
    }
    return sum;
  }, [denomCounts, coinsTotal]);

  const applyDenominationTotal = () => {
    setPhysicalCashInput(String(denomCalculatedTotal));
    setShowDenomCalc(false);
  };

  const handleSave = async (targetStatus: 'draft' | 'closed') => {
    setFormError(null);
    if (!Number.isFinite(parsedPhysicalCash) || parsedPhysicalCash < 0) {
      setFormError('Nominal hitung kas fisik harus berupa angka valid minimal Rp 0.');
      return;
    }
    if (!Number.isFinite(parsedBankStatement) || parsedBankStatement < 0) {
      setFormError('Nominal saldo rekening koran bank harus berupa angka valid minimal Rp 0.');
      return;
    }
    if (hasVariance && varianceNotes.trim().length < 5) {
      setFormError('Terdapat selisih kas atau bank. Wajib mengisi penjelasan selisih minimal 5 karakter sebelum menyimpan.');
      return;
    }
    if (principalName.trim().length < 2 || treasurerName.trim().length < 2) {
      setFormError('Nama Kepala Sekolah dan Bendahara penandatangan Berita Acara wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      await saveMonthlyClosing({
        periodMonth: selectedMonth,
        closingDate,
        bookCashBalance: effectiveBookCash,
        physicalCashCount: safePhysicalCash,
        bookBankBalance: effectiveBookBank,
        bankStatementBalance: safeBankStatement,
        varianceNotes: varianceNotes.trim(),
        status: targetStatus,
        principalName: principalName.trim(),
        treasurerName: treasurerName.trim(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const buildPrintableClosing = (): MonthlyClosing => {
    if (existingClosing) {
      return existingClosing;
    }
    const nowIso = new Date().toISOString();
    return {
      id: `preview-${selectedMonth}`,
      periodMonth: selectedMonth,
      closingDate,
      bookCashBalance: effectiveBookCash,
      physicalCashCount: safePhysicalCash,
      cashVariance,
      bookBankBalance: effectiveBookBank,
      bankStatementBalance: safeBankStatement,
      bankVariance,
      varianceNotes: varianceNotes.trim(),
      status: 'draft',
      principalName: principalName.trim() || 'Capt. Hendra L. Ndoen, M.Mar',
      treasurerName: treasurerName.trim() || currentUser?.displayName || 'Bendahara Sekolah',
      schoolId: 'SMK-MARITIM-KUPANG',
      createdBy: currentUser?.uid || '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  };

  const sortedClosings = useMemo(
    () => [...monthlyClosings].sort((a, b) => b.periodMonth.localeCompare(a.periodMonth)),
    [monthlyClosings]
  );

  // Saldo kas per periode dihitung sekali per perubahan data, bukan setiap
  // tombol Cetak diklik per baris (temuan audit ponytail: recompute inline).
  const fundBalancesByMonth = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeFundBalances>>();
    for (const c of monthlyClosings) {
      if (!map.has(c.periodMonth)) {
        map.set(c.periodMonth, computeFundBalances(fundSources, cashflows, c.periodMonth));
      }
    }
    return map;
  }, [monthlyClosings, fundSources, cashflows]);

  return (
    <div className="space-y-6">
      {/* Top Status Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          {periodLocked ? (
            <Lock className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <BookCheck className="w-5 h-5 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                Alur Tutup Buku &amp; Rekonsiliasi Bank — {formatMonthLabel(selectedMonth)}
              </h2>
              <span
                className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                  periodLocked
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : existingClosing
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {periodLocked
                  ? 'Sudah Tutup Buku (Terkunci)'
                  : existingClosing
                    ? 'Draft Pemeriksaan'
                    : 'Periode Terbuka'}
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              <span className="font-semibold text-[#0F3D73]">{formatAcademicYearPeriod(selectedMonth)}</span> · Praktik baku akhir bulan: (1) Hitung kas fisik brankas, (2) Cocokkan Buku Pembantu Bank dengan rekening koran resmi, (3) Catat selisih &amp; penjelasannya lalu kunci periode, (4) Cetak Berita Acara Pemeriksaan Kas untuk ditandatangani Kepala Sekolah.
            </p>
          </div>
        </div>

      </section>

      {!canClose && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          Mode baca-saja: pemeriksaan kas, rekonsiliasi bank, dan penutupan buku bulanan dilakukan oleh Bendahara Sekolah. Anda tetap dapat meninjau rincian dan mencetak Berita Acara Pemeriksaan Kas PDF.
        </div>
      )}

      {formError && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800">
          {formError}
        </div>
      )}

      {/* 4-Step Guided Flow Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* LANGKAH 1: HITUNG KAS FISIK */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-[#0B1F3A] text-white text-xs font-bold font-mono flex items-center justify-center shrink-0">
                1
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Hitung Kas Fisik (Opname Brankas)</h3>

              </div>
            </div>
            <Wallet className="w-4 h-4 text-slate-400 shrink-0 mt-1" aria-hidden="true" />
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">Saldo Buku Kas Tunai (s.d. {formatMonthLabel(selectedMonth)})</span>
              <span className="num-amount font-bold text-slate-900">{formatIDR(effectiveBookCash)}</span>
            </div>
            {cashFunds.map((f) => (
              <div key={f.fundId} className="flex items-center justify-between text-xs text-slate-500 pl-2 border-l-2 border-slate-300">
                <span>{f.fundName}</span>
                <span className="num-amount">{formatIDR(f.currentBalance)}</span>
              </div>
            ))}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="closing-physical-cash" className="block text-xs font-semibold text-slate-700">
                Hasil Hitung Kas Fisik di Brankas (Rp)
              </label>
              {canClose && !periodLocked && (
                <button
                  type="button"
                  onClick={() => setShowDenomCalc((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0F3D73] hover:underline"
                >
                  <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
                  {showDenomCalc ? 'Tutup Kalkulator Pecahan' : 'Hitung per Pecahan Uang'}
                </button>
              )}
            </div>
            <CurrencyInput
              id="closing-physical-cash"
              disabled={!canClose || periodLocked}
              value={physicalCashInput}
              onValueChange={setPhysicalCashInput}
              className="w-full px-3 py-2 text-sm bg-white disabled:bg-slate-50 border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>

          {showDenomCalc && canClose && !periodLocked && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
              <p className="text-xs font-semibold text-slate-800">Rincian Pecahan Uang Kertas &amp; Logam</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {DENOMINATIONS.map((d) => (
                  <div key={d.value} className="flex flex-col">
                    <label htmlFor={`denom-${d.value}`} className="text-[11px] text-slate-600 mb-0.5">
                      {d.label} (lbr)
                    </label>
                    <input
                      id={`denom-${d.value}`}
                      type="number"
                      min={0}
                      value={denomCounts[d.value] || ''}
                      onChange={(e) =>
                        setDenomCounts((prev) => ({ ...prev, [d.value]: e.target.value }))
                      }
                      placeholder="0"
                      className="px-2 py-1 text-xs bg-white border border-slate-300 rounded num-amount"
                    />
                  </div>
                ))}
                <div className="flex flex-col">
                  <label htmlFor="denom-coins" className="text-[11px] text-slate-600 mb-0.5">
                    Uang Logam (Rp)
                  </label>
                  <CurrencyInput
                    id="denom-coins"
                    value={coinsTotal}
                    onValueChange={setCoinsTotal}
                    placeholder="0"
                    className="px-2 py-1 text-xs bg-white border border-slate-300 rounded num-amount"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                <span className="text-xs text-slate-700">
                  Total Pecahan: <strong className="num-amount">{formatIDR(denomCalculatedTotal)}</strong>
                </span>
                <button
                  type="button"
                  onClick={applyDenominationTotal}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-md"
                >
                  Terapkan ke Kas Fisik
                </button>
              </div>
            </div>
          )}

          <div
            className={`p-3 rounded-lg border flex items-center justify-between text-xs ${
              cashVariance === 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <span className="font-semibold flex items-center gap-1.5">
              {cashVariance === 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700" aria-hidden="true" />
              )}
              Selisih Kas Tunai (Fisik - Buku)
            </span>
            <span className="num-amount font-bold">
              {cashVariance > 0 ? `+${formatIDR(cashVariance)}` : formatIDR(cashVariance)}
            </span>
          </div>
        </section>

        {/* LANGKAH 2: COCOKKAN REKENING KORAN */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-[#0B1F3A] text-white text-xs font-bold font-mono flex items-center justify-center shrink-0">
                2
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Cocokkan dengan Rekening Koran Bank</h3>

              </div>
            </div>
            <Building className="w-4 h-4 text-slate-400 shrink-0 mt-1" aria-hidden="true" />
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">Total Buku Pembantu Bank ({bankFunds.length} rekening)</span>
              <span className="num-amount font-bold text-slate-900">{formatIDR(effectiveBookBank)}</span>
            </div>
            {bankFunds.map((f) => (
              <div key={f.fundId} className="flex items-center justify-between text-xs text-slate-500 pl-2 border-l-2 border-slate-300 gap-2">
                <span className="truncate">
                  {f.fundName} {f.accountInfo ? `(${f.accountInfo})` : ''}
                </span>
                <span className="num-amount shrink-0">{formatIDR(f.currentBalance)}</span>
              </div>
            ))}
            {otherFunds.length > 0 && (
              <div className="pt-1.5 mt-1.5 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
                <span>Pos Dana Lainnya ({otherFunds.length} pos)</span>
                <span className="num-amount">
                  {formatIDR(otherFunds.reduce((s, f) => s + f.currentBalance, 0))}
                </span>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="closing-bank-statement" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Saldo Akhir Sesuai Rekening Koran Bank (Rp)
            </label>
            <CurrencyInput
              id="closing-bank-statement"
              disabled={!canClose || periodLocked}
              value={bankStatementInput}
              onValueChange={setBankStatementInput}
              className="w-full px-3 py-2 text-sm bg-white disabled:bg-slate-50 border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Masukkan saldo akhir kumulatif dari cetakan rekening koran bank per akhir {formatMonthLabel(selectedMonth)}.
            </p>
          </div>

          <div
            className={`p-3 rounded-lg border flex items-center justify-between text-xs ${
              bankVariance === 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <span className="font-semibold flex items-center gap-1.5">
              {bankVariance === 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700" aria-hidden="true" />
              )}
              Selisih Bank (Rek. Koran - Buku Bank)
            </span>
            <span className="num-amount font-bold">
              {bankVariance > 0 ? `+${formatIDR(bankVariance)}` : formatIDR(bankVariance)}
            </span>
          </div>
        </section>

        {/* LANGKAH 3: CATAT SELISIH & PENJELASANNYA */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-[#0B1F3A] text-white text-xs font-bold font-mono flex items-center justify-center shrink-0">
                3
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Catat Selisih &amp; Penjelasannya</h3>
                <p className="text-xs text-slate-500">Wajib diisi apabila terdapat selisih biaya admin bank, bunga, atau kas</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="closing-date" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Tanggal Pemeriksaan Kas
              </label>
              <input
                id="closing-date"
                type="date"
                disabled={!canClose || periodLocked}
                value={closingDate}
                onChange={(e) => setClosingDate(e.target.value)}
                aria-describedby="closing-date-format"
                className="w-full px-3 py-2 text-sm bg-white disabled:bg-slate-50 border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
              <p id="closing-date-format" className="mt-1 text-xs text-slate-500">Tanggal dipilih: {formatDateID(closingDate)}</p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-center">
              <span className="text-[11px] text-slate-500">Total Selisih Gabungan (Kas + Bank)</span>
              <span
                className={`text-sm num-amount font-bold mt-0.5 ${
                  totalVariance === 0 ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {totalVariance > 0 ? `+${formatIDR(totalVariance)}` : formatIDR(totalVariance)}
              </span>
            </div>
          </div>

          <div>
            <label htmlFor="closing-variance-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Penjelasan Selisih / Catatan Rekonsiliasi {hasVariance ? '(Wajib diisi)' : '(Opsional)'}
            </label>
            <textarea
              id="closing-variance-notes"
              rows={3}
              maxLength={600}
              disabled={!canClose || periodLocked}
              value={varianceNotes}
              onChange={(e) => setVarianceNotes(e.target.value)}
              placeholder={
                hasVariance
                  ? 'Jelaskan penyebab selisih, mis. biaya admin bank bulanan Rp 15.000 belum dijurnal atau setoran SPP dalam perjalanan...'
                  : 'Mis. Saldo fisik brankas dan rekening koran bank telah cocok 100% tanpa selisih.'
              }
              className="w-full px-3 py-2 text-xs bg-white disabled:bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>
        </section>

        {/* LANGKAH 4: PENGESAHAN KEPALA SEKOLAH & TUTUP BUKU */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-[#0B1F3A] text-white text-xs font-bold font-mono flex items-center justify-center shrink-0">
                4
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Pengesahan Kepala Sekolah &amp; Tutup Buku</h3>

              </div>
            </div>
            <ShieldCheck className="w-4 h-4 text-[#0F3D73] shrink-0 mt-1" aria-hidden="true" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="closing-principal" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Kepala Sekolah (Penandatangan)
              </label>
              <input
                id="closing-principal"
                type="text"
                maxLength={120}
                disabled={!canClose || periodLocked}
                value={principalName}
                onChange={(e) => setPrincipalName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white disabled:bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
            </div>
            <div>
              <label htmlFor="closing-treasurer" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Bendahara Sekolah (Pemeriksa)
              </label>
              <input
                id="closing-treasurer"
                type="text"
                maxLength={120}
                disabled={!canClose || periodLocked}
                value={treasurerName}
                onChange={(e) => setTreasurerName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white disabled:bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
            <div className="flex items-center justify-between">
              <span>Saldo Total Seluruh Sumber Dana ({formatMonthLabel(selectedMonth)})</span>
              <strong className="num-amount text-slate-900">{formatIDR(totalBookBalance)}</strong>
            </div>
            <p className="text-[11px] text-slate-500">
              Setelah periode ditutup, transaksi pada bulan tersebut dikunci dari edit/hapus langsung. Penyesuaian di kemudian hari tetap dimungkinkan melalui <strong>Jurnal Koreksi / Pembalikan</strong> di menu Arus Kas &amp; BKU.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {canClose && !periodLocked ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSave('draft')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  Simpan Draft
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSave('closed')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-60"
                >
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  {submitting ? 'Memproses...' : 'Tutup Buku Periode Ini'}
                </button>
              </div>
            ) : (
              <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                {periodLocked
                  ? `Periode ${formatMonthLabel(selectedMonth)} telah resmi ditutup`
                  : 'Hanya Bendahara yang dapat menutup buku'}
              </span>
            )}

            <button
              type="button"
              onClick={async () =>
                (await loadPdfReports()).exportCashInspectionMinutesPDF(
                  buildPrintableClosing(),
                  fundBalances,
                  treasurerName || currentUser?.displayName || 'Bendahara Sekolah'
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0B1F3A] bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
              Cetak Berita Acara (PDF)
            </button>
          </div>
        </section>
      </div>

      {/* Ringkasan Sumber Dana pada Periode Ini */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="mb-4">
          <h3 className="text-sm font-bold text-slate-900">
            Rincian Saldo per Sumber Dana — {formatMonthLabel(selectedMonth)}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Lampiran dalam Berita Acara Pemeriksaan Kas &amp; Rekonsiliasi Bank
          </p>
        </div>

        <div className="hidden xl:block overflow-x-auto">
          <TableScrollHint hideFrom="xl" />
          <table className="w-full min-w-[560px] text-left border-collapse">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3 min-w-[180px] whitespace-nowrap">Sumber Dana</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Jenis</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Rekening</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Masuk (bln ini)</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Keluar (bln ini)</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Saldo Akhir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {fundBalances.map((f) => (
                <tr key={f.fundId} className="hover:bg-slate-50/60">
                  <td className="py-2.5 px-3 font-semibold text-slate-900">{f.fundName}</td>
                  <td className="py-2.5 px-3 text-slate-600">{FUND_KIND_LABELS[f.kind]}</td>
                  <td className="py-2.5 px-3 text-slate-500">{f.accountInfo || '-'}</td>
                  <td className="py-2.5 px-3 text-right num-amount text-emerald-700 whitespace-nowrap">
                    {formatIDR(f.monthIncome)}
                  </td>
                  <td className="py-2.5 px-3 text-right num-amount text-slate-700 whitespace-nowrap">
                    {formatIDR(f.monthExpense)}
                  </td>
                  <td className="py-2.5 px-3 text-right num-amount font-bold text-slate-900 whitespace-nowrap">
                    {formatIDR(f.currentBalance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="xl:hidden space-y-2">
          {fundBalances.map((f) => (
            <div key={f.fundId} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <p className="font-semibold text-xs text-slate-900 leading-snug">{f.fundName}</p>
                  <p className="text-[11px] text-slate-500">{FUND_KIND_LABELS[f.kind]}{f.accountInfo ? ' · ' + f.accountInfo : ''}</p>
                </div>
                <p className="num-amount text-sm font-bold text-slate-900 whitespace-nowrap">{formatIDR(f.currentBalance)}</p>
              </div>
              <p className="text-[11px] mt-1.5">
                <span className="text-emerald-700 num-amount">+{formatIDR(f.monthIncome)}</span>
                <span className="text-slate-400"> · </span>
                <span className="text-slate-700 num-amount">-{formatIDR(f.monthExpense)}</span>
              </p>
            </div>
          ))}
          {fundBalances.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-500">Belum ada sumber dana.</p>
          )}
        </div>
      </section>

      {/* Riwayat Tutup Buku Bulanan */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="mb-4">
          <h3 className="text-sm font-bold text-slate-900">Riwayat Tutup Buku &amp; Berita Acara Bulanan</h3>

        </div>

        <div className="hidden min-[1400px]:block overflow-x-auto">
          <TableScrollHint hideFrom="min1400" />
          <table className="w-full min-w-[680px] text-left border-collapse">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-3 px-3 whitespace-nowrap">Periode</th>
                <th className="py-3 px-3 whitespace-nowrap">Tgl. Periksa</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Kas Fisik</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Rek. Koran</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Selisih Total</th>
                <th className="py-3 px-3 whitespace-nowrap">Penandatangan</th>
                <th className="py-3 px-3 whitespace-nowrap">Status</th>
                <th className="py-3 px-3 whitespace-nowrap">Jangkar</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Cetak BA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {sortedClosings.map((item) => {
                const totVar = item.cashVariance + item.bankVariance;
                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      {formatMonthLabel(item.periodMonth)}
                    </td>
                    <td className="py-3 px-3 num-amount text-slate-600 whitespace-nowrap">
                      {formatDateID(item.closingDate)}
                    </td>
                    <td className="py-3 px-3 text-right num-amount whitespace-nowrap">
                      <p className="font-semibold text-slate-900">{formatIDR(item.physicalCashCount)}</p>
                      <p className="text-[11px] text-slate-500">Buku: {formatIDR(item.bookCashBalance)}</p>
                    </td>
                    <td className="py-3 px-3 text-right num-amount whitespace-nowrap">
                      <p className="font-semibold text-slate-900">{formatIDR(item.bankStatementBalance)}</p>
                      <p className="text-[11px] text-slate-500">Buku: {formatIDR(item.bookBankBalance)}</p>
                    </td>
                    <td
                      className={`py-3 px-3 text-right num-amount font-semibold whitespace-nowrap ${
                        totVar === 0 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {totVar > 0 ? `+${formatIDR(totVar)}` : formatIDR(totVar)}
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-medium text-slate-800">{item.principalName}</p>
                      <p className="text-[11px] text-slate-500">Bendahara: {item.treasurerName}</p>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          item.status === 'closed' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {item.status === 'closed' ? 'Tutup Buku (Terkunci)' : 'Draft'}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <ClosingAnchorChip closing={item} verdict={closingVerdicts[item.id]} />
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={async () =>
                          (await loadPdfReports()).exportCashInspectionMinutesPDF(
                            item,
                            fundBalancesByMonth.get(item.periodMonth) ?? [],
                            item.treasurerName || currentUser?.displayName || 'Bendahara Sekolah'
                          )
                        }
                        aria-label={`Cetak Berita Acara ${formatMonthLabel(item.periodMonth)}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md"
                      >
                        <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                        PDF
                      </button>
                    </td>
                  </tr>
                );
              })}
              {sortedClosings.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-sm text-slate-500">
                    Belum ada riwayat tutup buku bulanan.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="min-[1400px]:hidden space-y-2">
          {sortedClosings.map((item) => {
            const totVar = item.cashVariance + item.bankVariance;
            return (
              <div key={item.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="font-semibold text-xs text-slate-900">{formatMonthLabel(item.periodMonth)}</p>
                    <p className="text-[11px] text-slate-500 num-amount">{formatDateID(item.closingDate)}</p>
                    <p className="text-[11px] text-slate-500">
                      {item.principalName} · Bendahara: {item.treasurerName}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={'text-[11px] font-semibold ' + (item.status === 'closed' ? 'text-emerald-700' : 'text-amber-700')}>
                      {item.status === 'closed' ? 'Tutup Buku (Terkunci)' : 'Draft'}
                    </p>
                    <div className="mt-1 flex justify-end">
                      <ClosingAnchorChip closing={item} verdict={closingVerdicts[item.id]} />
                    </div>
                    <p className={'num-amount text-sm font-bold ' + (totVar === 0 ? 'text-emerald-700' : 'text-amber-700')}>
                      Selisih: {totVar > 0 ? '+' : ''}{formatIDR(totVar)}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded bg-slate-50 p-2 min-w-0">
                    <p className="text-slate-500">Kas Fisik / Buku</p>
                    <p className="num-amount font-semibold text-slate-900">{formatIDR(item.physicalCashCount)}</p>
                    <p className="text-slate-400 num-amount">Buku: {formatIDR(item.bookCashBalance)}</p>
                  </div>
                  <div className="rounded bg-slate-50 p-2 min-w-0">
                    <p className="text-slate-500">Rek. Koran / Buku Bank</p>
                    <p className="num-amount font-semibold text-slate-900">{formatIDR(item.bankStatementBalance)}</p>
                    <p className="text-slate-400 num-amount">Buku: {formatIDR(item.bookBankBalance)}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () =>
                    (await loadPdfReports()).exportCashInspectionMinutesPDF(
                      item,
                      fundBalancesByMonth.get(item.periodMonth) ?? [],
                      item.treasurerName || currentUser?.displayName || 'Bendahara Sekolah'
                    )
                  }
                  aria-label={'Cetak Berita Acara ' + formatMonthLabel(item.periodMonth)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md min-h-[40px]"
                >
                  <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                  Cetak Berita Acara PDF
                </button>
              </div>
            );
          })}
          {sortedClosings.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-500">Belum ada riwayat tutup buku bulanan.</p>
          )}
        </div>
      </section>
    </div>
  );
}
