import React, { useEffect, useMemo, useState } from 'react';
import { CurrencyInput } from './CurrencyInput';
import {
  AlertTriangle,
  BookOpen,
  Building,
  CalendarRange,
  CheckCircle2,
  Edit3,
  Eye,
  FileDown,
  ImagePlus,
  Link2,
  Link2Off,
  Lock,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { Cashflow, Category, PaymentMethod, ProofStatus, TransactionType } from '../types/finance';
import {
  buildGeneralLedger,
  canPerformAction,
  canVerifyBankTransfer,
  computeFundBalances,
  computeMonthlyRecap,
  computeWeeklyBankReconciliation,
  formatDateID,
  formatIDR,
  formatMonthLabel,
  getTodayISO,
  hasProofAttachment,
  isCadetFeeCategory,
  parseBankStatementCsv,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { compressProofImage } from '../utils/imageProof';
const loadPdfReports = () => import('../utils/pdfReports');
import { AcademicYearReportTab } from './AcademicYearReportTab';
import { ProofImage } from './ProofImage';
import type { NavSection } from './Sidebar';
import { TableScrollHint } from './TableScrollHint';

interface CashflowViewProps {
  onNavigate: (section: NavSection) => void;
  /** Tab yang dibuka dari luar (dashboard menuju Laporan TA). */
  tabAwal?: ArusKasTab;
}

type ArusKasTab = 'transaksi' | 'bku' | 'bank' | 'tahun_ajaran';

/** Kategori pemasukan yang boleh dicatat sebagai arus kas bebas (bukan iuran taruna). */
function isSelectableCategory(category: Category, type: TransactionType): boolean {
  return category.active && category.type === type && !(type === 'pemasukan' && isCadetFeeCategory(category.id));
}

export function CashflowView({ onNavigate, tabAwal = 'transaksi' }: CashflowViewProps) {
  const {
    currentUser,
    selectedMonth,
    categories,
    fundSources,
    cashflows,
    bankStatements,
    budgets,
    invoices,
    isMonthClosed,
    addCashflow,
    correctCashflow,
    createContraCashflow,
    deleteCashflow,
    updateTransactionProof,
    toggleBankReconciled,
    addBankStatementMutations,
    matchBankStatementToCashflow,
    matchAllBankSuggestions,
    unmatchBankStatement,
    deleteBankStatementMutation,
  } = useFinance();

  const [viewTab, setViewTab] = useState<ArusKasTab>(tabAwal);

  useEffect(() => {
    setViewTab(tabAwal);
  }, [tabAwal]);
  const [bankSubTab, setBankSubTab] = useState<'buku' | 'rekonsiliasi'>('rekonsiliasi');
  const [selectedBankFundId, setSelectedBankFundId] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<'semua' | TransactionType>('semua');
  const [proofFilter, setProofFilter] = useState<'semua' | ProofStatus>('semua');
  const [categoryFilter, setCategoryFilter] = useState<string>('semua');
  const [fundFilter, setFundFilter] = useState<string>('semua');
  const [searchQuery, setSearchQuery] = useState('');
  const [showModal, setShowModal] = useState(false);

  // Proof preview & attach modals
  const [previewProofTx, setPreviewProofTx] = useState<Cashflow | null>(null);
  const [attachProofTarget, setAttachProofTarget] = useState<Cashflow | null>(null);
  const [attProofStatus, setAttProofStatus] = useState<ProofStatus>('ada_bukti');
  const [attProofDataUrl, setAttProofDataUrl] = useState('');
  const [attHasExistingProof, setAttHasExistingProof] = useState(false);
  const [attProofFileName, setAttProofFileName] = useState('');
  const [attProofReason, setAttProofReason] = useState('');
  const [attUploading, setAttUploading] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [attSubmitting, setAttSubmitting] = useState(false);

  // Bank statement input / CSV import modal
  const [showStmtModal, setShowStmtModal] = useState(false);
  const [stmtMode, setStmtMode] = useState<'manual' | 'csv'>('manual');
  const [stmtFundId, setStmtFundId] = useState('');
  const [stmtDate, setStmtDate] = useState(getTodayISO());
  const [stmtType, setStmtType] = useState<TransactionType>('pemasukan');
  const [stmtAmount, setStmtAmount] = useState('');
  const [stmtDesc, setStmtDesc] = useState('');
  const [stmtRef, setStmtRef] = useState('');
  const [stmtCsvText, setStmtCsvText] = useState('');
  const [stmtError, setStmtError] = useState<string | null>(null);
  const [stmtSubmitting, setStmtSubmitting] = useState(false);
  const [manualMatchPick, setManualMatchPick] = useState<Record<string, string>>({});

  // Correction modal state
  const [correctTarget, setCorrectTarget] = useState<Cashflow | null>(null);
  const [correctMode, setCorrectMode] = useState<'edit' | 'contra'>('edit');
  const [corrDesc, setCorrDesc] = useState('');
  const [corrRef, setCorrRef] = useState('');
  const [corrMethod, setCorrMethod] = useState<PaymentMethod>('transfer');
  const [corrReason, setCorrReason] = useState('');
  const [contraDate, setContraDate] = useState(getTodayISO());
  const [corrError, setCorrError] = useState<string | null>(null);
  const [corrSubmitting, setCorrSubmitting] = useState(false);

  // Form state
  const [formType, setFormType] = useState<TransactionType>('pengeluaran');
  const [formCategoryId, setFormCategoryId] = useState('');
  const [formFundSourceId, setFormFundSourceId] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formDate, setFormDate] = useState(getTodayISO());
  const [formMethod, setFormMethod] = useState<PaymentMethod>('transfer');
  const [formDesc, setFormDesc] = useState('');
  const [formRef, setFormRef] = useState('');
  const [formProofStatus, setFormProofStatus] = useState<ProofStatus>('ada_bukti');
  const [formProofDataUrl, setFormProofDataUrl] = useState('');
  const [formProofFileName, setFormProofFileName] = useState('');
  const [formProofReason, setFormProofReason] = useState('');
  const [formProofUploading, setFormProofUploading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canRecord = currentUser ? canPerformAction(currentUser.role, 'record_cashflow') : false;
  const canDelete = currentUser ? canPerformAction(currentUser.role, 'delete_records') : false;
  const monthLocked = isMonthClosed(selectedMonth);

  const recap = useMemo(
    () => computeMonthlyRecap(cashflows, budgets, invoices, selectedMonth, fundSources),
    [cashflows, budgets, invoices, selectedMonth, fundSources]
  );

  const fundBalances = useMemo(
    () => computeFundBalances(fundSources, cashflows, selectedMonth),
    [fundSources, cashflows, selectedMonth]
  );

  const activeFundSources = useMemo(
    () => fundSources.filter((f) => f.active),
    [fundSources]
  );

  const bankFundSources = useMemo(
    () => fundSources.filter((f) => f.kind === 'rekening_bank'),
    [fundSources]
  );

  const bkuLedger = useMemo(
    () => buildGeneralLedger(cashflows, fundSources, selectedMonth, 'all'),
    [cashflows, fundSources, selectedMonth]
  );

  const bankLedger = useMemo(
    () =>
      buildGeneralLedger(
        cashflows,
        fundSources,
        selectedMonth,
        'rekening_bank',
        selectedBankFundId || undefined
      ),
    [cashflows, fundSources, selectedMonth, selectedBankFundId]
  );

  const selectedBankLabel = useMemo(() => {
    if (!selectedBankFundId) return 'Seluruh Rekening Bank Sekolah';
    const found = bankFundSources.find((f) => f.id === selectedBankFundId);
    return found ? `${found.name}${found.accountInfo ? ` (${found.accountInfo})` : ''}` : 'Rekening Bank';
  }, [selectedBankFundId, bankFundSources]);

  const activeCategoriesForType = useMemo(
    () => categories.filter((c) => isSelectableCategory(c, formType)),
    [categories, formType]
  );

  const bankFundIdSet = useMemo(
    () =>
      new Set(
        bankFundSources
          .filter((f) => !selectedBankFundId || f.id === selectedBankFundId)
          .map((f) => f.id)
      ),
    [bankFundSources, selectedBankFundId]
  );

  const bankBookTxs = useMemo(
    () =>
      cashflows
        .filter(
          (tx) =>
            tx.periodMonth === selectedMonth &&
            (selectedBankFundId
              ? tx.fundSourceId === selectedBankFundId
              : (tx.fundSourceId && bankFundIdSet.has(tx.fundSourceId)) ||
                tx.paymentMethod === 'transfer' ||
                tx.paymentMethod === 'qris')
        )
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [cashflows, selectedMonth, selectedBankFundId, bankFundIdSet]
  );

  const periodBankStatements = useMemo(
    () =>
      bankStatements.filter(
        (st) =>
          st.periodMonth === selectedMonth &&
          (!selectedBankFundId || st.fundSourceId === selectedBankFundId)
      ),
    [bankStatements, selectedMonth, selectedBankFundId]
  );

  const weeklyRecon = useMemo(
    () =>
      computeWeeklyBankReconciliation(
        cashflows,
        bankStatements,
        fundSources,
        selectedMonth,
        selectedBankFundId || undefined
      ),
    [cashflows, bankStatements, fundSources, selectedMonth, selectedBankFundId]
  );

  const suggestionByStmtId = useMemo(() => {
    const map = new Map<string, { cashflowId: string; dateDiffDays: number }>();
    for (const sug of weeklyRecon.suggestions) {
      map.set(sug.statementId, { cashflowId: sug.cashflowId, dateDiffDays: sug.dateDiffDays });
    }
    return map;
  }, [weeklyRecon.suggestions]);

  const cashflowById = useMemo(() => new Map(cashflows.map((tx) => [tx.id, tx])), [cashflows]);

  const unreconciledVerifiedBookTxs = useMemo(
    () => bankBookTxs.filter((tx) => !tx.bankReconciled && canVerifyBankTransfer(tx).ok),
    [bankBookTxs]
  );

  const missingProofMonthCount = useMemo(
    () =>
      cashflows.filter(
        (tx) => tx.periodMonth === selectedMonth && !hasProofAttachment(tx)
      ).length,
    [cashflows, selectedMonth]
  );

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cashflows.filter((tx) => {
      if (tx.periodMonth !== selectedMonth) return false;
      if (typeFilter !== 'semua' && tx.type !== typeFilter) return false;
      const hasProof = hasProofAttachment(tx);
      if (proofFilter === 'ada_bukti' && !hasProof) return false;
      if (proofFilter === 'tanpa_bukti' && hasProof) return false;
      if (categoryFilter !== 'semua' && tx.categoryId !== categoryFilter) return false;
      if (fundFilter !== 'semua' && (tx.fundSourceId || '__unassigned__') !== fundFilter) return false;
      if (
        q &&
        !tx.description.toLowerCase().includes(q) &&
        !tx.categoryName.toLowerCase().includes(q) &&
        !(tx.fundSourceName || '').toLowerCase().includes(q) &&
        !tx.referenceNo.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [cashflows, selectedMonth, typeFilter, proofFilter, categoryFilter, fundFilter, searchQuery]);

  const openAddModal = (
    defaultType: TransactionType,
    prefill?: {
      amount?: number;
      date?: string;
      fundSourceId?: string;
      description?: string;
      referenceNo?: string;
      paymentMethod?: PaymentMethod;
    }
  ) => {
    setFormType(defaultType);
    const firstCat = categories.find((c) => isSelectableCategory(c, defaultType));
    // Pemasukan tidak dipilih otomatis: hindari salah klasifikasi pemasukan umum.
    const catId = defaultType === 'pemasukan' ? '' : firstCat?.id ?? '';
    setFormCategoryId(catId);
    setFormFundSourceId(prefill?.fundSourceId || suggestFundSourceForCategory(catId, fundSources));
    setFormAmount(
      prefill?.amount
        ? String(prefill.amount)
        : defaultType !== 'pemasukan' && firstCat && firstCat.defaultAmount > 0
          ? String(firstCat.defaultAmount)
          : ''
    );
    setFormDate(prefill?.date || getTodayISO());
    setFormMethod(prefill?.paymentMethod || 'transfer');
    setFormDesc(prefill?.description || '');
    setFormRef(prefill?.referenceNo || '');
    setFormProofStatus('ada_bukti');
    setFormProofDataUrl('');
    setFormProofFileName('');
    setFormProofReason('');
    setFormError(null);
    setShowModal(true);
  };

  const handleTypeSwitch = (nextType: TransactionType) => {
    setFormType(nextType);
    const firstCat = categories.find((c) => isSelectableCategory(c, nextType));
    const catId = nextType === 'pemasukan' ? '' : firstCat?.id ?? '';
    setFormCategoryId(catId);
    setFormFundSourceId(suggestFundSourceForCategory(catId, fundSources));
    if (nextType !== 'pemasukan' && firstCat && firstCat.defaultAmount > 0) {
      setFormAmount(String(firstCat.defaultAmount));
    }
  };

  const handleCategoryChange = (catId: string) => {
    setFormCategoryId(catId);
    const suggestedFund = suggestFundSourceForCategory(catId, fundSources);
    if (suggestedFund) {
      setFormFundSourceId(suggestedFund);
    }
    const cat = categories.find((c) => c.id === catId);
    if (cat && cat.defaultAmount > 0 && !formAmount) {
      setFormAmount(String(cat.defaultAmount));
    }
  };

  const handleFormProofFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    setFormProofUploading(true);
    try {
      const result = await compressProofImage(file);
      setFormProofStatus('ada_bukti');
      setFormProofDataUrl(result.dataUrl);
      setFormProofFileName(result.fileName);
      setFormProofReason('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal memproses gambar lampiran bukti.');
    } finally {
      setFormProofUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const numericAmount = Number(formAmount);
    if (!formCategoryId) {
      setFormError('Pilih kategori transaksi terlebih dahulu.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError('Masukkan nominal transaksi lebih besar dari Rp 0.');
      return;
    }
    if (formDesc.trim().length < 2) {
      setFormError('Uraian transaksi wajib diisi minimal 2 karakter.');
      return;
    }

    const proofCheck = validateTransactionProof({
      paymentMethod: formMethod,
      proofStatus: formProofStatus,
      proofDataUrl: formProofDataUrl,
      proofReason: formProofReason,
    });
    if (!proofCheck.valid) {
      setFormError(proofCheck.error ?? 'Lampiran bukti transaksi belum dilengkapi.');
      return;
    }

    setSubmitting(true);
    try {
      const ok = await addCashflow({
        type: formType,
        categoryId: formCategoryId,
        amount: numericAmount,
        date: formDate,
        description: formDesc,
        paymentMethod: formMethod,
        fundSourceId: formFundSourceId || undefined,
        referenceNo: formRef,
        proofStatus: formProofStatus,
        proofDataUrl: formProofStatus === 'ada_bukti' ? formProofDataUrl : '',
        proofFileName: formProofStatus === 'ada_bukti' ? formProofFileName : '',
        proofReason: formProofStatus === 'tanpa_bukti' ? formProofReason.trim() : '',
      });
      if (ok) {
        setShowModal(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openAttachProofModal = (tx: Cashflow) => {
    setAttachProofTarget(tx);
    // Bukti di mode cloud tersimpan di dokumen terpisah, jadi `proofDataUrl`
    // kosong. Yang menentukan "sudah ada bukti" adalah hasProofAttachment.
    const hasExisting = hasProofAttachment(tx);
    setAttHasExistingProof(hasExisting);
    setAttProofStatus(hasExisting ? 'ada_bukti' : 'ada_bukti');
    setAttProofDataUrl(tx.proofDataUrl ?? '');
    setAttProofFileName(hasExisting ? tx.proofFileName ?? '' : '');
    setAttProofReason(tx.proofReason ?? '');
    setAttError(null);
  };

  const handleAttachProofFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttError(null);
    setAttUploading(true);
    try {
      const result = await compressProofImage(file);
      setAttProofStatus('ada_bukti');
      setAttProofDataUrl(result.dataUrl);
      setAttProofFileName(result.fileName);
      setAttProofReason('');
    } catch (err) {
      setAttError(err instanceof Error ? err.message : 'Gagal memproses foto bukti.');
    } finally {
      setAttUploading(false);
    }
  };

  const handleAttachProofSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attachProofTarget) return;
    setAttError(null);
    const check = validateTransactionProof({
      paymentMethod: attachProofTarget.paymentMethod,
      proofStatus: attProofStatus,
      proofDataUrl: attProofDataUrl,
      proofReason: attProofReason,
    });
    if (!check.valid) {
      setAttError(check.error ?? 'Lampiran bukti belum valid.');
      return;
    }
    setAttSubmitting(true);
    try {
      const ok = await updateTransactionProof(attachProofTarget.id, {
        proofStatus: attProofStatus,
        proofDataUrl: attProofStatus === 'ada_bukti' ? attProofDataUrl : '',
        proofFileName: attProofStatus === 'ada_bukti' ? attProofFileName : '',
        proofReason: attProofStatus === 'tanpa_bukti' ? attProofReason.trim() : '',
      });
      if (ok) {
        setAttachProofTarget(null);
      }
    } finally {
      setAttSubmitting(false);
    }
  };

  const openStmtModal = () => {
    setStmtMode('manual');
    setStmtFundId(selectedBankFundId || bankFundSources[0]?.id || activeFundSources[0]?.id || '');
    setStmtDate(getTodayISO());
    setStmtType('pemasukan');
    setStmtAmount('');
    setStmtDesc('');
    setStmtRef('');
    setStmtCsvText('');
    setStmtError(null);
    setShowStmtModal(true);
  };

  const handleStmtSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStmtError(null);
    const targetFund = fundSources.find((f) => f.id === stmtFundId) ?? bankFundSources[0] ?? fundSources[0];
    if (!targetFund) {
      setStmtError('Pilih rekening bank terlebih dahulu.');
      return;
    }

    setStmtSubmitting(true);
    try {
      if (stmtMode === 'manual') {
        const amt = Number(stmtAmount);
        if (!Number.isFinite(amt) || amt <= 0) {
          setStmtError('Masukkan nominal mutasi bank lebih besar dari Rp 0.');
          return;
        }
        if (stmtDesc.trim().length < 2) {
          setStmtError('Keterangan mutasi rekening koran wajib diisi.');
          return;
        }
        const ref = stmtRef.trim() || `RK-${stmtDate.replace(/-/g, '')}-${String(bankStatements.length + 1).padStart(2, '0')}`;
        const added = await addBankStatementMutations([
          {
            date: stmtDate,
            periodMonth: stmtDate.slice(0, 7),
            fundSourceId: targetFund.id,
            fundSourceName: targetFund.name,
            type: stmtType,
            amount: Math.round(amt),
            description: stmtDesc.trim(),
            statementRef: ref,
          },
        ]);
        if (added > 0) setShowStmtModal(false);
      } else {
        const parsed = parseBankStatementCsv(stmtCsvText, targetFund.id, targetFund.name);
        if (parsed.errors.length > 0) {
          setStmtError(parsed.errors.slice(0, 3).join(' '));
          return;
        }
        if (parsed.items.length === 0) {
          setStmtError('Tempel minimal 1 baris mutasi rekening koran (Format: YYYY-MM-DD, Keterangan, Nominal, NoRef).');
          return;
        }
        const added = await addBankStatementMutations(parsed.items);
        if (added > 0) setShowStmtModal(false);
      }
    } finally {
      setStmtSubmitting(false);
    }
  };

  const handleAutoMatchAllSuggestions = async () => {
    const pairs = weeklyRecon.suggestions
      .filter((sug) => {
        const tx = cashflowById.get(sug.cashflowId);
        return Boolean(tx) && canVerifyBankTransfer(tx!).ok;
      })
      .map((sug) => ({ statementId: sug.statementId, cashflowId: sug.cashflowId }));
    if (pairs.length === 0) return;
    await matchAllBankSuggestions(pairs);
  };

  const openCorrectionModal = (tx: Cashflow) => {
    const locked = isMonthClosed(tx.periodMonth);
    setCorrectTarget(tx);
    setCorrectMode(locked ? 'contra' : 'edit');
    setCorrDesc(tx.description);
    setCorrRef(tx.referenceNo);
    setCorrMethod(tx.paymentMethod);
    setCorrReason('');
    setContraDate(getTodayISO());
    setCorrError(null);
  };

  const handleCorrectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctTarget) return;
    setCorrError(null);
    if (corrReason.trim().length < 5) {
      setCorrError('Alasan koreksi wajib diisi minimal 5 karakter untuk jejak audit.');
      return;
    }
    setCorrSubmitting(true);
    try {
      let ok = false;
      if (correctMode === 'edit') {
        ok = await correctCashflow(correctTarget.id, {
          description: corrDesc,
          referenceNo: corrRef,
          paymentMethod: corrMethod,
          correctionReason: corrReason.trim(),
        });
      } else {
        ok = await createContraCashflow(correctTarget.id, corrReason.trim(), contraDate);
      }
      if (ok) {
        setCorrectTarget(null);
      }
    } finally {
      setCorrSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Monthly Recap Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Pemasukan · {formatMonthLabel(selectedMonth)}</p>
          <p className="text-xl font-bold num-amount text-emerald-700 mt-1.5">
            {formatIDR(recap.monthIncome)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Pengeluaran · {formatMonthLabel(selectedMonth)}</p>
          <p className="text-xl font-bold num-amount text-slate-700 mt-1.5">
            {formatIDR(recap.monthExpense)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Surplus / (Defisit) · Saldo Total</p>
          <p className="text-xl font-bold num-amount text-slate-900 mt-1.5">
            {formatIDR(recap.monthNet)}
          </p>
          <p className="text-xs text-slate-500 mt-1 num-amount">
            Saldo Total: <strong className="text-slate-800">{formatIDR(recap.cumulativeBalance)}</strong>
          </p>
        </div>
      </section>

      {/* Toolbar & Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex w-full max-w-full flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewTab('transaksi')}
              className={`flex-1 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'transaksi' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Transaksi &amp; Koreksi ({filteredTransactions.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('bku')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'bku' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              Buku Kas Umum (BKU)
            </button>
            <button
              type="button"
              onClick={() => setViewTab('bank')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'bank' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building className="w-3.5 h-3.5" aria-hidden="true" />
              Buku Pembantu Bank
            </button>
            <button
              type="button"
              onClick={() => setViewTab('tahun_ajaran')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'tahun_ajaran'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarRange className="w-3.5 h-3.5" aria-hidden="true" />
              Laporan Tahun Ajaran (Jul–Jun)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {viewTab === 'transaksi' && (
              <button
                type="button"
                onClick={async () =>
                  (await loadPdfReports()).exportCashflowRecapPDF(
                    selectedMonth,
                    recap,
                    cashflows,
                    currentUser?.displayName ?? 'Bendahara Sekolah',
                    fundBalances
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileDown className="w-4 h-4" aria-hidden="true" />
                Cetak Rekap PDF
              </button>
            )}
            {viewTab === 'bku' && (
              <button
                type="button"
                onClick={async () =>
                  (await loadPdfReports()).exportGeneralLedgerPDF(
                    'Buku Kas Umum (BKU)',
                    'Seluruh Sumber Dana Sekolah',
                    bkuLedger,
                    currentUser?.displayName ?? 'Bendahara Sekolah'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileDown className="w-4 h-4" aria-hidden="true" />
                Cetak BKU PDF
              </button>
            )}
            {viewTab === 'bank' && bankSubTab === 'buku' && (
              <button
                type="button"
                onClick={async () =>
                  (await loadPdfReports()).exportGeneralLedgerPDF(
                    'Buku Pembantu Bank',
                    selectedBankLabel,
                    bankLedger,
                    currentUser?.displayName ?? 'Bendahara Sekolah'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileDown className="w-4 h-4" aria-hidden="true" />
                Cetak Buku Bank PDF
              </button>
            )}
            {viewTab === 'bank' && bankSubTab === 'rekonsiliasi' && (
              <button
                type="button"
                onClick={async () =>
                  (await loadPdfReports()).exportWeeklyBankReconciliationPDF(
                    selectedMonth,
                    selectedBankLabel,
                    weeklyRecon,
                    bankBookTxs,
                    periodBankStatements,
                    currentUser?.displayName ?? 'Bendahara Sekolah'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileDown className="w-4 h-4" aria-hidden="true" />
                Cetak Rekonsiliasi PDF
              </button>
            )}
            {canRecord && (
              <button
                type="button"
                disabled={monthLocked}
                onClick={() => openAddModal('pengeluaran')}
                title={monthLocked ? 'Periode ini sudah tutup buku' : undefined}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Catat Transaksi
              </button>
            )}
          </div>
        </div>

        {monthLocked && (
          <div className="mt-4 px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong>Periode {formatMonthLabel(selectedMonth)} Sudah Tutup Buku (Terkunci).</strong>{' '}
              Pencatatan baru, pengeditan langsung, dan penghapusan transaksi pada bulan ini dinonaktifkan. Apabila Bendahara menemukan kekeliruan, gunakan tombol <strong>Koreksi</strong> untuk membuat <strong>Jurnal Koreksi / Pembalikan</strong> di bulan berjalan agar riwayat audit tetap utuh.
            </div>
          </div>
        )}

        {!canRecord && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mt-4">
            Mode baca-saja: pencatatan dan koreksi arus kas harian sekolah dilakukan oleh Bendahara Sekolah.
          </p>
        )}

        {/* TAB 1: TRANSAKSI & KOREKSI */}
        {viewTab === 'transaksi' && (
          <>
            {missingProofMonthCount > 0 && (
              <div className="mt-4 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Terdapat <strong>{missingProofMonthCount} transaksi</strong> pada {formatMonthLabel(selectedMonth)} berstatus{' '}
                    <strong>Tanpa Bukti</strong>. Lampirkan foto kuitansi/faktur agar lolos pemeriksaan SPJ.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setProofFilter((prev) => (prev === 'tanpa_bukti' ? 'semua' : 'tanpa_bukti'))}
                  className="px-2.5 py-1 text-xs font-semibold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-md whitespace-nowrap shrink-0"
                >
                  {proofFilter === 'tanpa_bukti' ? 'Tampilkan Semua' : 'Saring Tanpa Bukti'}
                </button>
              </div>
            )}

            {/* Filter Bar */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 py-4">
              <div className="flex w-full max-w-full flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['semua', 'pemasukan', 'pengeluaran'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      typeFilter === t
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t === 'semua' ? 'Semua Jenis' : t === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}
                  </button>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">
                <select
                  aria-label="Filter kelengkapan bukti SPJ"
                  value={proofFilter}
                  onChange={(e) => setProofFilter(e.target.value as 'semua' | ProofStatus)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                >
                  <option value="semua">Semua Bukti SPJ</option>
                  <option value="ada_bukti">Ada Bukti Foto</option>
                  <option value="tanpa_bukti">Tanpa Bukti ({missingProofMonthCount})</option>
                </select>

                <select
                  aria-label="Filter sumber dana arus kas"
                  value={fundFilter}
                  onChange={(e) => setFundFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0F3D73] max-w-[175px]"
                >
                  <option value="semua">Semua Sumber Dana</option>
                  {fundSources.map((fund) => (
                    <option key={fund.id} value={fund.id}>
                      {fund.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter kategori arus kas"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0F3D73] max-w-[175px]"
                >
                  <option value="semua">Semua Kategori</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari uraian / ref..."
                    aria-label="Cari transaksi arus kas"
                    className="pl-8 pr-2.5 py-1.5 text-xs w-full sm:w-40 bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  />
                </div>
              </div>
            </div>

            {/* High-Density Financial Table */}
            <div className="hidden lg:block overflow-x-auto">
              <TableScrollHint hideFrom="2xl" />
              <table className="w-full min-w-[900px] text-left border-collapse">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-2 whitespace-nowrap">Tanggal &amp; Ref</th>
                    <th className="py-3 px-2 whitespace-nowrap">Sumber Dana</th>
                    <th className="py-3 px-2">Kategori &amp; Uraian</th>
                    <th className="py-3 px-2 whitespace-nowrap">Metode / Bukti SPJ</th>
                    <th className="py-3 px-2 text-right whitespace-nowrap">Pemasukan</th>
                    <th className="py-3 px-2 text-right whitespace-nowrap">Pengeluaran</th>
                    {(canRecord || canDelete) && <th className="py-3 px-2 text-right whitespace-nowrap">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredTransactions.map((tx) => {
                    const txLocked = isMonthClosed(tx.periodMonth);
                    const hasProof = hasProofAttachment(tx);
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-2 text-xs num-amount whitespace-nowrap">
                          <p className="text-slate-700 font-medium">{formatDateID(tx.date)}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5 num-ref">{tx.referenceNo}</p>
                        </td>
                        <td className="py-3 px-2 text-xs font-medium text-slate-800 max-w-[140px]">
                          <span className="block leading-snug">{tx.fundSourceName || 'Kas Umum'}</span>
                        </td>
                        <td className="py-3 px-2 min-w-[180px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-semibold text-slate-900 leading-snug">{tx.categoryName}</p>
                            {tx.isCorrection && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                Jurnal Koreksi
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5 leading-snug">{tx.description}</p>
                          {tx.correctionReason && (
                            <p className="text-[11px] text-amber-800 mt-0.5">
                              Catatan koreksi: {tx.correctionReason}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-2 text-xs whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-700">{tx.paymentMethod.toUpperCase()}</span>
                            {tx.bankReconciled && (
                              <span
                                title={`Cocok Rek. Koran (${tx.bankStatementRef || 'Terverifikasi'})`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded"
                              >
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                Cocok Bank
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5">
                            {hasProof ? (
                              <button
                                type="button"
                                onClick={() => setPreviewProofTx(tx)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded transition-colors"
                              >
                                <Eye className="w-3 h-3" aria-hidden="true" />
                                Lihat Bukti
                              </button>
                            ) : (
                              <>
                                <span
                                  title={tx.proofReason || 'Belum ada lampiran foto kuitansi/faktur'}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded"
                                >
                                  Tanpa Bukti
                                </span>
                                {canRecord && (
                                  <button
                                    type="button"
                                    onClick={() => openAttachProofModal(tx)}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-medium text-[#0F3D73] hover:underline"
                                  >
                                    <ImagePlus className="w-3 h-3" aria-hidden="true" />
                                    Lampirkan
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-2 text-right num-amount font-semibold text-emerald-700 whitespace-nowrap">
                          {tx.type === 'pemasukan' ? formatIDR(tx.amount) : '-'}
                        </td>
                        <td className="py-3 px-2 text-right num-amount font-semibold text-slate-700 whitespace-nowrap">
                          {tx.type === 'pengeluaran' ? formatIDR(tx.amount) : '-'}
                        </td>
                        {(canRecord || canDelete) && (
                          <td className="py-3 px-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canRecord && (
                                <button
                                  type="button"
                                  onClick={() => openCorrectionModal(tx)}
                                  aria-label={`Koreksi transaksi ${tx.referenceNo}`}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
                                >
                                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                                  Koreksi
                                </button>
                              )}
                              {canDelete && !txLocked && (
                                <button
                                  type="button"
                                  onClick={() => void deleteCashflow(tx.id)}
                                  aria-label={`Buat jurnal pembalikan untuk ${tx.referenceNo}`}
                                  title="Balik transaksi — dokumen lama tetap tersimpan"
                                  className="p-1.5 text-slate-400 hover:text-[#0F3D73] rounded-md transition-colors"
                                >
                                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {filteredTransactions.length === 0 && (
                    <tr>
                      <td colSpan={canRecord || canDelete ? 7 : 6} className="py-10 text-center">
                        <p className="text-sm font-medium text-slate-700">
                          Tidak ada catatan arus kas yang sesuai dengan filter periode {formatMonthLabel(selectedMonth)}.
                        </p>
                        {canRecord && !monthLocked && proofFilter === 'semua' && (
                          <button
                            type="button"
                            onClick={() => openAddModal('pemasukan')}
                            className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            Catat Transaksi Pertama
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="lg:hidden space-y-2">
              {filteredTransactions.map((tx) => {
                const txLocked = isMonthClosed(tx.periodMonth);
                const hasProof = hasProofAttachment(tx);
                return (
                  <div key={tx.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-semibold text-xs text-slate-900 leading-snug">{tx.categoryName}</p>
                          {tx.isCorrection && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">Jurnal Koreksi</span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 leading-snug">{tx.description}</p>
                        {tx.correctionReason && (
                          <p className="text-[11px] text-amber-800">Catatan koreksi: {tx.correctionReason}</p>
                        )}
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                          {formatDateID(tx.date)} · {tx.referenceNo}
                        </p>
                        <p className="text-[11px] text-slate-400">{tx.fundSourceName || 'Kas Umum'} · {tx.paymentMethod.toUpperCase()}</p>
                      </div>
                      <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700')}>
                        {tx.type === 'pemasukan' ? '+' : '-'}{formatIDR(tx.amount)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {hasProof ? (
                        <button type="button" onClick={() => setPreviewProofTx(tx)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-[#0F3D73] bg-slate-50 border border-slate-200 rounded min-h-[40px]">
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />Lihat Bukti
                        </button>
                      ) : (
                        <>
                          <span className="inline-flex items-center px-2 py-2 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">Tanpa Bukti</span>
                          {canRecord && (
                            <button type="button" onClick={() => openAttachProofModal(tx)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-[#0F3D73] min-h-[40px]">
                              <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />Lampirkan
                            </button>
                          )}
                        </>
                      )}
                      {canRecord && (
                        <button type="button" onClick={() => openCorrectionModal(tx)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-[#0F3D73] bg-slate-50 border border-slate-200 rounded min-h-[40px]">
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />Koreksi
                        </button>
                      )}
                      {canDelete && !txLocked && (
                        <button type="button" onClick={() => void deleteCashflow(tx.id)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-slate-500 border border-slate-300 rounded min-h-[40px]">
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />Balik
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {filteredTransactions.length === 0 && (
                <div className="py-8 text-center">
                  <p className="text-xs font-medium text-slate-700">
                    Tidak ada catatan arus kas yang sesuai dengan filter periode {formatMonthLabel(selectedMonth)}.
                  </p>
                  {canRecord && !monthLocked && proofFilter === 'semua' && (
                    <button
                      type="button"
                      onClick={() => openAddModal('pemasukan')}
                      className="mt-3 inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg min-h-[40px]"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />Catat Transaksi Pertama
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* TAB 2: BUKU KAS UMUM (BKU) */}
        {viewTab === 'bku' && (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                <p className="text-[11px] text-slate-500">Saldo Awal Bulan</p>
                <p className="text-sm num-amount font-bold text-slate-900 mt-1">
                  {formatIDR(bkuLedger.openingBalance)}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                <p className="text-[11px] text-slate-500">Jumlah Penerimaan (Debit)</p>
                <p className="text-sm num-amount font-bold text-emerald-700 mt-1">
                  +{formatIDR(bkuLedger.totalIncome)}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                <p className="text-[11px] text-slate-500">Jumlah Pengeluaran (Kredit)</p>
                <p className="text-sm num-amount font-bold text-slate-700 mt-1">
                  -{formatIDR(bkuLedger.totalExpense)}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#0B1F3A] text-white">
                <p className="text-[11px] text-slate-300">Saldo Akhir BKU</p>
                <p className="text-sm num-amount font-bold mt-1">
                  {formatIDR(bkuLedger.closingBalance)}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <TableScrollHint hideFrom="2xl" />
              <table className="w-full min-w-[900px] text-left border-collapse">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-2.5 whitespace-nowrap">Tanggal</th>
                    <th className="py-3 px-2.5 whitespace-nowrap">No. Bukti</th>
                    <th className="py-3 px-2.5 whitespace-nowrap">Sumber Dana</th>
                    <th className="py-3 px-2.5">Uraian Transaksi</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">Penerimaan (Debit)</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">Pengeluaran (Kredit)</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">Saldo Berjalan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  <tr className="bg-slate-50/70 font-semibold">
                    <td className="py-2.5 px-2.5 font-mono text-slate-500">-</td>
                    <td className="py-2.5 px-2.5 font-mono text-slate-600">SALDO-AWAL</td>
                    <td className="py-2.5 px-2.5 text-slate-500">Semua Kas</td>
                    <td className="py-2.5 px-2.5 text-slate-900">
                      Saldo Awal Periode {formatMonthLabel(selectedMonth)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono">-</td>
                    <td className="py-2.5 px-2.5 text-right font-mono">-</td>
                    <td className="py-2.5 px-2.5 text-right num-amount text-slate-900">
                      {formatIDR(bkuLedger.openingBalance)}
                    </td>
                  </tr>
                  {bkuLedger.rows.map((row) => (
                    <tr key={row.tx.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-2.5 num-amount text-slate-600 whitespace-nowrap">
                        {formatDateID(row.tx.date)}
                      </td>
                      <td className="py-2.5 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {row.tx.referenceNo}
                      </td>
                      <td className="py-2.5 px-2.5 text-slate-700 whitespace-nowrap">
                        {row.tx.fundSourceName || 'Kas Umum'}
                      </td>
                      <td className="py-2.5 px-2.5 min-w-[200px]">
                        <p className="font-semibold text-slate-900">{row.tx.categoryName}</p>
                        <p className="text-slate-600">{row.tx.description}</p>
                      </td>
                      <td className="py-2.5 px-2.5 text-right num-amount text-emerald-700 whitespace-nowrap">
                        {row.debit > 0 ? formatIDR(row.debit) : '-'}
                      </td>
                      <td className="py-2.5 px-2.5 text-right num-amount text-slate-700 whitespace-nowrap">
                        {row.credit > 0 ? formatIDR(row.credit) : '-'}
                      </td>
                      <td className="py-2.5 px-2.5 text-right num-amount font-bold text-slate-900 whitespace-nowrap">
                        {formatIDR(row.runningBalance)}
                      </td>
                    </tr>
                  ))}
                  {bkuLedger.rows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                        Belum ada mutasi kas pada {formatMonthLabel(selectedMonth)}.
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-bold">
                    <td colSpan={4} className="py-3 px-2.5 text-slate-900">
                      JUMLAH MUTASI &amp; SALDO AKHIR ({formatMonthLabel(selectedMonth)})
                    </td>
                    <td className="py-3 px-2.5 text-right num-amount text-emerald-700">
                      {formatIDR(bkuLedger.totalIncome)}
                    </td>
                    <td className="py-3 px-2.5 text-right num-amount text-slate-700">
                      {formatIDR(bkuLedger.totalExpense)}
                    </td>
                    <td className="py-3 px-2.5 text-right num-amount text-slate-900">
                      {formatIDR(bkuLedger.closingBalance)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="lg:hidden space-y-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 min-w-0">
                <p className="text-[11px] text-slate-500">Saldo Awal Periode {formatMonthLabel(selectedMonth)}</p>
                <p className="text-base num-amount font-bold text-slate-900 mt-0.5">{formatIDR(bkuLedger.openingBalance)}</p>
              </div>
              {bkuLedger.rows.map((row) => (
                <div key={row.tx.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-1.5 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <p className="font-semibold text-xs text-slate-900 truncate">{row.tx.categoryName}</p>
                      <p className="text-[11px] text-slate-600 leading-snug">{row.tx.description}</p>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                        {formatDateID(row.tx.date)} · {row.tx.referenceNo}
                      </p>
                      <p className="text-[11px] text-slate-400">{row.tx.fundSourceName || 'Kas Umum'}</p>
                    </div>
                    <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (row.credit > 0 ? 'text-slate-700' : 'text-emerald-700')}>
                      {row.credit > 0 ? '-' : '+'}{formatIDR(row.credit > 0 ? row.credit : row.debit)}
                    </p>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Saldo berjalan: <span className="num-amount font-semibold text-slate-800">{formatIDR(row.runningBalance)}</span>
                  </p>
                </div>
              ))}
              {bkuLedger.rows.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-500">
                  Belum ada mutasi kas pada {formatMonthLabel(selectedMonth)}.
                </p>
              )}
              <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 min-w-0">
                <p className="text-[11px] font-bold text-slate-700">Jumlah &amp; Saldo Akhir ({formatMonthLabel(selectedMonth)})</p>
                <p className="text-xs text-emerald-700 mt-1">Penerimaan: <span className="num-amount font-semibold">{formatIDR(bkuLedger.totalIncome)}</span></p>
                <p className="text-xs text-slate-600">Pengeluaran: <span className="num-amount font-semibold">{formatIDR(bkuLedger.totalExpense)}</span></p>
                <p className="text-sm text-slate-900 mt-1">Saldo akhir: <span className="num-amount font-bold">{formatIDR(bkuLedger.closingBalance)}</span></p>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: BUKU PEMBANTU BANK & REKONSILIASI MINGGUAN */}
        {viewTab === 'bank' && (
          <div className="mt-5 space-y-5">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex w-full max-w-full flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setBankSubTab('rekonsiliasi')}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    bankSubTab === 'rekonsiliasi'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Rekonsiliasi &amp; Verifikasi Bank
                  {(weeklyRecon.transferMissingProofCount > 0 || weeklyRecon.unmatchedStatementCount > 0) && (
                    <span className="ml-1 px-1.5 py-0.5 text-[10px] font-mono bg-amber-100 text-amber-900 rounded">
                      {weeklyRecon.transferMissingProofCount + weeklyRecon.unmatchedStatementCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setBankSubTab('buku')}
                  className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    bankSubTab === 'buku'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Buku Pembantu Bank
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Pilih rekening bank"
                  value={selectedBankFundId}
                  onChange={(e) => setSelectedBankFundId(e.target.value)}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                >
                  <option value="">Semua Rekening Bank ({bankFundSources.length})</option>
                  {bankFundSources.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}{b.accountInfo ? ` (${b.accountInfo})` : ''}
                    </option>
                  ))}
                </select>

                {bankSubTab === 'rekonsiliasi' && canRecord && (
                  <button
                    type="button"
                    onClick={openStmtModal}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0F3D73] hover:bg-[#0B2D56] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Input / Impor Rek. Koran
                  </button>
                )}
              </div>
            </div>

            {bankSubTab === 'rekonsiliasi' ? (
              <div className="space-y-6">
                {/* 4 KPI Weekly Bank Recon Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <p className="text-[11px] text-slate-500">Mutasi Buku Bank ({weeklyRecon.totalBookCount} trx)</p>
                    <p className="text-sm num-amount font-bold text-slate-900 mt-1">
                      {formatIDR(weeklyRecon.totalBookNet)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Sudah cocok: {weeklyRecon.reconciledBookCount} dari {weeklyRecon.totalBookCount}
                    </p>
                  </div>

                  <div
                    className={`p-3.5 rounded-lg border ${
                      weeklyRecon.transferMissingProofCount > 0
                        ? 'bg-amber-50 border-amber-200'
                        : 'bg-emerald-50 border-emerald-200'
                    }`}
                  >
                    <p
                      className={`text-[11px] font-semibold ${
                        weeklyRecon.transferMissingProofCount > 0 ? 'text-amber-800' : 'text-emerald-800'
                      }`}
                    >
                      Transfer Tanpa Bukti
                    </p>
                    <p
                      className={`text-sm num-amount font-bold mt-1 ${
                        weeklyRecon.transferMissingProofCount > 0 ? 'text-amber-900' : 'text-emerald-800'
                      }`}
                    >
                      {weeklyRecon.transferMissingProofCount} Transaksi
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {weeklyRecon.transferMissingProofCount > 0
                        ? 'Verifikasi ditahan sampai bukti transfer diunggah'
                        : 'Seluruh transfer memiliki lampiran bukti'}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <p className="text-[11px] text-slate-500">
                      Mutasi Rek. Koran ({weeklyRecon.totalStatementCount} baris)
                    </p>
                    <p className="text-sm num-amount font-bold text-slate-900 mt-1">
                      {formatIDR(weeklyRecon.totalStatementNet)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Belum tercatat di buku: {weeklyRecon.unmatchedStatementCount} baris
                    </p>
                  </div>

                  <div
                    className={`p-3.5 rounded-lg border ${
                      weeklyRecon.netDifference !== 0
                        ? 'bg-red-50 border-red-200'
                        : 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                    }`}
                  >
                    <p
                      className={`text-[11px] font-semibold ${
                        weeklyRecon.netDifference !== 0 ? 'text-red-800' : 'text-slate-300'
                      }`}
                    >
                      Selisih Rek. Koran vs Buku
                    </p>
                    <p
                      className={`text-sm num-amount font-bold mt-1 ${
                        weeklyRecon.netDifference !== 0 ? 'text-red-700' : 'text-white'
                      }`}
                    >
                      {formatIDR(weeklyRecon.netDifference)}
                    </p>
                    <p
                      className={`text-[11px] mt-0.5 ${
                        weeklyRecon.netDifference !== 0 ? 'text-red-700' : 'text-slate-300'
                      }`}
                    >
                      {weeklyRecon.netDifference !== 0
                        ? 'Cek mutasi belum cocok / biaya admin bank'
                        : 'Mutasi buku & rekening koran seimbang'}
                    </p>
                  </div>
                </div>

                {/* Auto-Match Suggestion Callout */}
                {canRecord && weeklyRecon.suggestions.length > 0 && (
                  <div className="px-4 py-3 rounded-lg bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-800">
                    <div className="flex items-start gap-2">
                      <Sparkles className="w-4 h-4 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        Sistem menemukan <strong>{weeklyRecon.suggestions.length} pasangan mutasi</strong> dengan nominal
                        dan tanggal identik antara Rekening Koran dan Buku Bank.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAutoMatchAllSuggestions()}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F3D73] hover:bg-[#0B2D56] rounded-md whitespace-nowrap shrink-0"
                    >
                      Cocokkan Semua Saran ({weeklyRecon.suggestions.length})
                    </button>
                  </div>
                )}

                {/* Panel 1: Verifikasi Transfer & Buku Bank */}
                <div className="space-y-2.5">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      1. Verifikasi Bukti Transfer &amp; Mutasi Buku Bank ({bankBookTxs.length})
                    </h4>

                  </div>
                  <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-lg">
                    <TableScrollHint hideFrom="2xl" className="px-2.5 pt-2" />
                    <table className="w-full min-w-[760px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <th className="py-2.5 px-2.5 whitespace-nowrap">Tanggal &amp; Ref</th>
                          <th className="py-2.5 px-2.5">Uraian &amp; Rekening</th>
                          <th className="py-2.5 px-2.5 whitespace-nowrap">Bukti Transfer</th>
                          <th className="py-2.5 px-2.5 whitespace-nowrap">Status Rekonsiliasi</th>
                          <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Nominal</th>
                          {canRecord && <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Verifikasi</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bankBookTxs.map((tx) => {
                          const hasProof = hasProofAttachment(tx);
                          const verifyCheck = canVerifyBankTransfer(tx);
                          return (
                            <tr key={tx.id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-2.5 font-mono whitespace-nowrap">
                                <p className="text-slate-700">{formatDateID(tx.date)}</p>
                                <p className="text-[11px] text-slate-500 num-ref">{tx.referenceNo}</p>
                              </td>
                              <td className="py-2.5 px-2.5 min-w-[200px]">
                                <p className="font-semibold text-slate-900">{tx.categoryName}</p>
                                <p className="text-slate-600 leading-snug">{tx.description}</p>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                  {tx.fundSourceName || 'Rekening Bank'} · {tx.paymentMethod.toUpperCase()}
                                </p>
                              </td>
                              <td className="py-2.5 px-2.5 whitespace-nowrap">
                                {hasProof ? (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewProofTx(tx)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded"
                                  >
                                    <Eye className="w-3 h-3" aria-hidden="true" />
                                    Lihat Bukti
                                  </button>
                                ) : (
                                  <div className="flex flex-col items-start gap-1">
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                      Belum Ada Bukti
                                    </span>
                                    {canRecord && (
                                      <button
                                        type="button"
                                        onClick={() => openAttachProofModal(tx)}
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F3D73] hover:underline"
                                      >
                                        <ImagePlus className="w-3 h-3" aria-hidden="true" />
                                        Lampirkan Bukti Transfer
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 whitespace-nowrap">
                                {tx.bankReconciled ? (
                                  <div>
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                      Cocok Rek. Koran
                                    </span>
                                    {tx.bankStatementRef && (
                                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                                        Ref: {tx.bankStatementRef}
                                      </p>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-500">Belum Dicocokkan</span>
                                )}
                              </td>
                              <td
                                className={`py-2.5 px-2.5 text-right num-amount font-semibold whitespace-nowrap ${
                                  tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700'
                                }`}
                              >
                                {tx.type === 'pemasukan' ? '+' : '-'}
                                {formatIDR(tx.amount)}
                              </td>
                              {canRecord && (
                                <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                                  {tx.bankReconciled ? (
                                    <button
                                      type="button"
                                      onClick={() => void toggleBankReconciled(tx.id, false)}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-300 rounded"
                                    >
                                      <Link2Off className="w-3 h-3" aria-hidden="true" />
                                      Lepas
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => void toggleBankReconciled(tx.id, true)}
                                      title={
                                        verifyCheck.ok
                                          ? 'Tandai cocok dengan mutasi bank'
                                          : verifyCheck.error
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
                                        verifyCheck.ok
                                          ? 'text-white bg-[#0B1F3A] hover:bg-[#142F54]'
                                          : 'text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300'
                                      }`}
                                    >
                                      <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                                      {verifyCheck.ok ? 'Verifikasi' : 'Butuh Bukti'}
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                        {bankBookTxs.length === 0 && (
                          <tr>
                            <td colSpan={canRecord ? 6 : 5} className="py-8 text-center text-slate-500">
                              Belum ada transaksi transfer/rekening bank pada {formatMonthLabel(selectedMonth)}.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="lg:hidden space-y-2">
                    {bankBookTxs.map((tx) => {
                      const hasProof = hasProofAttachment(tx);
                      const verifyCheck = canVerifyBankTransfer(tx);
                      return (
                        <div key={tx.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                          <div className="flex items-start justify-between gap-2 min-w-0">
                            <div className="min-w-0">
                              <p className="font-semibold text-xs text-slate-900 truncate">{tx.categoryName}</p>
                              <p className="text-[11px] text-slate-600 leading-snug">{tx.description}</p>
                              <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                                {formatDateID(tx.date)} · {tx.referenceNo}
                              </p>
                              <p className="text-[11px] text-slate-400">{tx.fundSourceName || 'Rekening Bank'} · {tx.paymentMethod.toUpperCase()}</p>
                            </div>
                            <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700')}>
                              {tx.type === 'pemasukan' ? '+' : '-'}{formatIDR(tx.amount)}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {tx.bankReconciled ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />Cocok Rek. Koran
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-500">Belum Dicocokkan</span>
                            )}
                            {hasProof ? (
                              <button type="button" onClick={() => setPreviewProofTx(tx)} className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#0F3D73] bg-slate-50 border border-slate-200 rounded min-h-[36px]">
                                <Eye className="w-3 h-3" aria-hidden="true" />Lihat Bukti
                              </button>
                            ) : (
                              canRecord && <button type="button" onClick={() => openAttachProofModal(tx)} className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-[#0F3D73] min-h-[36px]">
                                <ImagePlus className="w-3 h-3" aria-hidden="true" />Lampirkan Bukti
                              </button>
                            )}
                            {canRecord && (
                              tx.bankReconciled ? (
                                <button type="button" onClick={() => void toggleBankReconciled(tx.id, false)} className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-600 border border-slate-300 rounded min-h-[36px]">
                                  <Link2Off className="w-3 h-3" aria-hidden="true" />Lepas
                                </button>
                              ) : (
                                <button type="button" onClick={() => void toggleBankReconciled(tx.id, true)} className={'inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded min-h-[36px] ' + (verifyCheck.ok ? 'text-white bg-[#0B1F3A]' : 'text-amber-900 bg-amber-100 border border-amber-300')}>
                                  <ShieldCheck className="w-3 h-3" aria-hidden="true" />{verifyCheck.ok ? 'Verifikasi' : 'Butuh Bukti'}
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {bankBookTxs.length === 0 && (
                      <p className="py-6 text-center text-xs text-slate-500">
                        Belum ada transaksi transfer/rekening bank pada {formatMonthLabel(selectedMonth)}.
                      </p>
                    )}
                  </div>
                </div>

                {/* Panel 2: Mutasi Rekening Koran Bank */}
                <div className="space-y-2.5">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      2. Mutasi Rekening Koran Bank vs Buku Pembantu Bank ({periodBankStatements.length})
                    </h4>
                    <p className="text-xs text-slate-500">
                      Impor atau input baris mutasi dari e-Banking / rekening koran mingguan untuk menemukan transfer
                      yang belum dicatat atau biaya administrasi bank.
                    </p>
                  </div>
                  <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-lg">
                    <TableScrollHint hideFrom="2xl" className="px-2.5 pt-2" />
                    <table className="w-full min-w-[760px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <th className="py-2.5 px-2.5 whitespace-nowrap">Tanggal &amp; Ref Bank</th>
                          <th className="py-2.5 px-2.5">Rekening &amp; Uraian Rek. Koran</th>
                          <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Nominal</th>
                          <th className="py-2.5 px-2.5 whitespace-nowrap">Status Pencocokan</th>
                          {canRecord && <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Tindakan</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {periodBankStatements.map((st) => {
                          const matchedTx = st.matchedCashflowId ? cashflowById.get(st.matchedCashflowId) : undefined;
                          const sug = suggestionByStmtId.get(st.id);
                          const sugTx = sug ? cashflowById.get(sug.cashflowId) : undefined;
                          const pickedTxId = manualMatchPick[st.id] ?? '';
                          return (
                            <tr key={st.id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-2.5 font-mono whitespace-nowrap">
                                <p className="text-slate-700">{formatDateID(st.date)}</p>
                                <p className="text-[11px] text-slate-500 num-ref">{st.statementRef}</p>
                              </td>
                              <td className="py-2.5 px-2.5 min-w-[200px]">
                                <p className="font-semibold text-slate-900">{st.description}</p>
                                <p className="text-[11px] text-slate-500 mt-0.5">{st.fundSourceName}</p>
                              </td>
                              <td
                                className={`py-2.5 px-2.5 text-right num-amount font-semibold whitespace-nowrap ${
                                  st.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700'
                                }`}
                              >
                                {st.type === 'pemasukan' ? '+' : '-'}
                                {formatIDR(st.amount)}
                              </td>
                              <td className="py-2.5 px-2.5 whitespace-nowrap">
                                {matchedTx ? (
                                  <div>
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                      Cocok: {matchedTx.referenceNo}
                                    </span>
                                    <p className="text-[11px] text-slate-500 truncate max-w-[180px]">
                                      {matchedTx.categoryName}
                                    </p>
                                  </div>
                                ) : sugTx ? (
                                  <div className="text-[#0F3D73]">
                                    <span className="font-semibold">Saran: {sugTx.referenceNo}</span>
                                    <p className="text-[11px] text-slate-500">
                                      Nominal sama · selisih {sug?.dateDiffDays ?? 0} hr
                                    </p>
                                  </div>
                                ) : (
                                  <span className="font-semibold text-red-700">Belum Tercatat di Buku</span>
                                )}
                              </td>
                              {canRecord && (
                                <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                                  <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                    {matchedTx ? (
                                      <button
                                        type="button"
                                        onClick={() => void unmatchBankStatement(st.id)}
                                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-300 rounded"
                                      >
                                        <Link2Off className="w-3 h-3" aria-hidden="true" />
                                        Lepas
                                      </button>
                                    ) : (
                                      <>
                                        {sugTx ? (
                                          <button
                                            type="button"
                                            onClick={() => void matchBankStatementToCashflow(st.id, sugTx.id)}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded"
                                          >
                                            <Link2 className="w-3 h-3" aria-hidden="true" />
                                            Cocokkan Saran
                                          </button>
                                        ) : (
                                          <>
                                            {unreconciledVerifiedBookTxs.length > 0 && (
                                              <div className="inline-flex items-center gap-1">
                                                <select
                                                  aria-label={`Pilih transaksi buku untuk ${st.statementRef}`}
                                                  value={pickedTxId}
                                                  onChange={(e) =>
                                                    setManualMatchPick((prev) => ({
                                                      ...prev,
                                                      [st.id]: e.target.value,
                                                    }))
                                                  }
                                                  className="px-2 py-1 text-[11px] bg-white border border-slate-300 rounded max-w-[140px]"
                                                >
                                                  <option value="">Pilih buku...</option>
                                                  {unreconciledVerifiedBookTxs.map((btx) => (
                                                    <option key={btx.id} value={btx.id}>
                                                      {btx.referenceNo} ({formatIDR(btx.amount)})
                                                    </option>
                                                  ))}
                                                </select>
                                                {pickedTxId && (
                                                  <button
                                                    type="button"
                                                    onClick={() => void matchBankStatementToCashflow(st.id, pickedTxId)}
                                                    className="px-2 py-1 text-[11px] font-semibold text-white bg-[#0B1F3A] rounded"
                                                  >
                                                    Cocokkan
                                                  </button>
                                                )}
                                              </div>
                                            )}
                                            {!monthLocked && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  openAddModal(st.type, {
                                                    amount: st.amount,
                                                    date: st.date,
                                                    fundSourceId: st.fundSourceId,
                                                    description: st.description,
                                                    referenceNo: st.statementRef,
                                                    paymentMethod: 'transfer',
                                                  })
                                                }
                                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded"
                                              >
                                                <Plus className="w-3 h-3" aria-hidden="true" />
                                                Catat ke Buku
                                              </button>
                                            )}
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => void deleteBankStatementMutation(st.id)}
                                          aria-label={`Hapus mutasi rekening koran ${st.statementRef}`}
                                          className="p-1 text-slate-400 hover:text-red-700 rounded"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                        {periodBankStatements.length === 0 && (
                          <tr>
                            <td colSpan={canRecord ? 5 : 4} className="py-8 text-center text-slate-500">
                              Belum ada baris mutasi rekening koran untuk {formatMonthLabel(selectedMonth)}. Klik{' '}
                              <strong>Input / Impor Rek. Koran</strong> untuk memulai pencocokan mingguan.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="lg:hidden space-y-2">
                    {periodBankStatements.map((st) => {
                      const matchedTx = st.matchedCashflowId ? cashflowById.get(st.matchedCashflowId) : undefined;
                      const sug = suggestionByStmtId.get(st.id);
                      const sugTx = sug ? cashflowById.get(sug.cashflowId) : undefined;
                      const pickedTxId = manualMatchPick[st.id] ?? '';
                      return (
                        <div key={st.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                          <div className="flex items-start justify-between gap-2 min-w-0">
                            <div className="min-w-0">
                              <p className="font-semibold text-xs text-slate-900 truncate">{st.description}</p>
                              <p className="text-[11px] font-mono text-slate-400">
                                {formatDateID(st.date)} · {st.statementRef}
                              </p>
                              <p className="text-[11px] text-slate-400">{st.fundSourceName}</p>
                            </div>
                            <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (st.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700')}>
                              {st.type === 'pemasukan' ? '+' : '-'}{formatIDR(st.amount)}
                            </p>
                          </div>
                          <p className="text-[11px]">
                            {matchedTx ? (
                              <span className="font-semibold text-emerald-700">Cocok: {matchedTx.referenceNo}</span>
                            ) : sugTx ? (
                              <span className="text-[#0F3D73] font-semibold">Saran: {sugTx.referenceNo} ({sug?.dateDiffDays ?? 0} hr)</span>
                            ) : (
                              <span className="font-semibold text-red-700">Belum Tercatat di Buku</span>
                            )}
                          </p>
                          {canRecord && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {matchedTx ? (
                                <button type="button" onClick={() => void unmatchBankStatement(st.id)} className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-600 border border-slate-300 rounded min-h-[36px]">
                                  <Link2Off className="w-3 h-3" aria-hidden="true" />Lepas
                                </button>
                              ) : (
                                <>
                                  {sugTx ? (
                                    <button type="button" onClick={() => void matchBankStatementToCashflow(st.id, sugTx.id)} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 rounded min-h-[36px]">
                                      <Link2 className="w-3 h-3" aria-hidden="true" />Cocokkan Saran
                                    </button>
                                  ) : (
                                    <>
                                      {unreconciledVerifiedBookTxs.length > 0 && (
                                        <>
                                          <select
                                            aria-label={"Pilih transaksi buku untuk " + st.statementRef}
                                            value={pickedTxId}
                                            onChange={(e) => setManualMatchPick((prev) => ({ ...prev, [st.id]: e.target.value }))}
                                            className="px-2 py-1.5 text-[11px] bg-white border border-slate-300 rounded max-w-[170px] min-h-[36px]"
                                          >
                                            <option value="">Pilih buku...</option>
                                            {unreconciledVerifiedBookTxs.map((btx) => (
                                              <option key={btx.id} value={btx.id}>
                                                {btx.referenceNo} ({formatIDR(btx.amount)})
                                              </option>
                                            ))}
                                          </select>
                                          {pickedTxId && (
                                            <button type="button" onClick={() => void matchBankStatementToCashflow(st.id, pickedTxId)} className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#0B1F3A] rounded min-h-[36px]">
                                              Cocokkan
                                            </button>
                                          )}
                                        </>
                                      )}
                                      {!monthLocked && (
                                        <button
                                          type="button"
                                          onClick={() => openAddModal(st.type, { amount: st.amount, date: st.date, fundSourceId: st.fundSourceId, description: st.description, referenceNo: st.statementRef, paymentMethod: 'transfer' })}
                                          className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-[#0F3D73] bg-slate-50 border border-slate-300 rounded min-h-[36px]"
                                        >
                                          <Plus className="w-3 h-3" aria-hidden="true" />Catat ke Buku
                                        </button>
                                      )}
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void deleteBankStatementMutation(st.id)}
                                    aria-label={"Hapus mutasi rekening koran " + st.statementRef}
                                    className="p-2 text-slate-400 hover:text-red-700 rounded min-h-[36px] min-w-[36px]"
                                  >
                                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {periodBankStatements.length === 0 && (
                      <p className="py-6 text-center text-xs text-slate-500">
                        Belum ada baris mutasi rekening koran untuk {formatMonthLabel(selectedMonth)}.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Buku Pembantu Bank — {selectedBankLabel}</h3>

                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <p className="text-[11px] text-slate-500">Saldo Awal Bank</p>
                    <p className="text-sm num-amount font-bold text-slate-900 mt-1">
                      {formatIDR(bankLedger.openingBalance)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <p className="text-[11px] text-slate-500">Mutasi Masuk Bank</p>
                    <p className="text-sm num-amount font-bold text-emerald-700 mt-1">
                      +{formatIDR(bankLedger.totalIncome)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <p className="text-[11px] text-slate-500">Mutasi Keluar Bank</p>
                    <p className="text-sm num-amount font-bold text-slate-700 mt-1">
                      -{formatIDR(bankLedger.totalExpense)}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg bg-[#0F3D73] text-white">
                    <p className="text-[11px] text-slate-200">Saldo Akhir Buku Bank</p>
                    <p className="text-sm num-amount font-bold mt-1">
                      {formatIDR(bankLedger.closingBalance)}
                    </p>
                  </div>
                </div>

                <div className="hidden lg:block overflow-x-auto">
                  <TableScrollHint hideFrom="2xl" />
                  <table className="w-full min-w-[900px] text-left border-collapse">
                    <thead>
                      <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-2.5 whitespace-nowrap">Tanggal</th>
                        <th className="py-3 px-2.5 whitespace-nowrap">No. Bukti</th>
                        <th className="py-3 px-2.5 whitespace-nowrap">Rekening Bank</th>
                        <th className="py-3 px-2.5">Uraian Mutasi</th>
                        <th className="py-3 px-2.5 text-right whitespace-nowrap">Masuk (Debit)</th>
                        <th className="py-3 px-2.5 text-right whitespace-nowrap">Keluar (Kredit)</th>
                        <th className="py-3 px-2.5 text-right whitespace-nowrap">Saldo Berjalan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      <tr className="bg-slate-50/70 font-semibold">
                        <td className="py-2.5 px-2.5 font-mono text-slate-500">-</td>
                        <td className="py-2.5 px-2.5 font-mono text-slate-600">SALDO-AWAL</td>
                        <td className="py-2.5 px-2.5 text-slate-500">{selectedBankLabel}</td>
                        <td className="py-2.5 px-2.5 text-slate-900">
                          Saldo Awal Rekening Bank — {formatMonthLabel(selectedMonth)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">-</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">-</td>
                        <td className="py-2.5 px-2.5 text-right num-amount text-slate-900">
                          {formatIDR(bankLedger.openingBalance)}
                        </td>
                      </tr>
                      {bankLedger.rows.map((row) => (
                        <tr key={row.tx.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-2.5 num-amount text-slate-600 whitespace-nowrap">
                            {formatDateID(row.tx.date)}
                          </td>
                          <td className="py-2.5 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                            {row.tx.referenceNo}
                          </td>
                          <td className="py-2.5 px-2.5 text-slate-700 whitespace-nowrap">
                            {row.tx.fundSourceName || 'Rekening Bank'}
                          </td>
                          <td className="py-2.5 px-2.5 min-w-[200px]">
                            <p className="font-semibold text-slate-900">{row.tx.categoryName}</p>
                            <p className="text-slate-600">{row.tx.description}</p>
                          </td>
                          <td className="py-2.5 px-2.5 text-right num-amount text-emerald-700 whitespace-nowrap">
                            {row.debit > 0 ? formatIDR(row.debit) : '-'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right num-amount text-slate-700 whitespace-nowrap">
                            {row.credit > 0 ? formatIDR(row.credit) : '-'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right num-amount font-bold text-slate-900 whitespace-nowrap">
                            {formatIDR(row.runningBalance)}
                          </td>
                        </tr>
                      ))}
                      {bankLedger.rows.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                            Belum ada mutasi rekening bank pada {formatMonthLabel(selectedMonth)}.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-bold">
                        <td colSpan={4} className="py-3 px-2.5 text-slate-900">
                          JUMLAH MUTASI &amp; SALDO AKHIR BUKU BANK ({formatMonthLabel(selectedMonth)})
                        </td>
                        <td className="py-3 px-2.5 text-right num-amount text-emerald-700">
                          {formatIDR(bankLedger.totalIncome)}
                        </td>
                        <td className="py-3 px-2.5 text-right num-amount text-slate-700">
                          {formatIDR(bankLedger.totalExpense)}
                        </td>
                        <td className="py-3 px-2.5 text-right num-amount text-slate-900">
                          {formatIDR(bankLedger.closingBalance)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <div className="lg:hidden space-y-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 min-w-0">
                    <p className="text-[11px] text-slate-500">Saldo Awal Rekening Bank — {formatMonthLabel(selectedMonth)}</p>
                    <p className="text-base num-amount font-bold text-slate-900 mt-0.5">{formatIDR(bankLedger.openingBalance)}</p>
                  </div>
                  {bankLedger.rows.map((row) => (
                    <div key={row.tx.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <p className="font-semibold text-xs text-slate-900 truncate">{row.tx.categoryName}</p>
                          <p className="text-[11px] text-slate-600 leading-snug">{row.tx.description}</p>
                          <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                            {formatDateID(row.tx.date)} · {row.tx.referenceNo}
                          </p>
                          <p className="text-[11px] text-slate-400">{row.tx.fundSourceName || 'Rekening Bank'}</p>
                        </div>
                        <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (row.credit > 0 ? 'text-slate-700' : 'text-emerald-700')}>
                          {row.credit > 0 ? '-' : '+'}{formatIDR(row.credit > 0 ? row.credit : row.debit)}
                        </p>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Saldo berjalan: <span className="num-amount font-semibold text-slate-800">{formatIDR(row.runningBalance)}</span>
                      </p>
                    </div>
                  ))}
                  {bankLedger.rows.length === 0 && (
                    <p className="py-6 text-center text-xs text-slate-500">
                      Belum ada mutasi rekening bank pada {formatMonthLabel(selectedMonth)}.
                    </p>
                  )}
                  <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 min-w-0">
                    <p className="text-[11px] font-bold text-slate-700">Jumlah &amp; Saldo Akhir Buku Bank ({formatMonthLabel(selectedMonth)})</p>
                    <p className="text-xs text-emerald-700 mt-1">Masuk: <span className="num-amount font-semibold">{formatIDR(bankLedger.totalIncome)}</span></p>
                    <p className="text-xs text-slate-600">Keluar: <span className="num-amount font-semibold">{formatIDR(bankLedger.totalExpense)}</span></p>
                    <p className="text-sm text-slate-900 mt-1">Saldo akhir: <span className="num-amount font-bold">{formatIDR(bankLedger.closingBalance)}</span></p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: LAPORAN TAHUN AJARAN (JULI – JUNI) */}
        {viewTab === 'tahun_ajaran' && <AcademicYearReportTab />}
      </section>

      {/* Add Cashflow Modal */}
      {showModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-cashflow-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-cashflow-title" className="text-base font-bold text-slate-900">
                Catat Transaksi Arus Kas Sekolah
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Tutup formulir transaksi"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {formError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {formError}
                </div>
              )}

              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-1.5">Jenis Arus Kas</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleTypeSwitch('pemasukan')}
                    className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                      formType === 'pemasukan'
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Pemasukan Sekolah
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTypeSwitch('pengeluaran')}
                    className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                      formType === 'pengeluaran'
                        ? 'bg-red-700 text-white border-red-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Pengeluaran Sekolah
                  </button>
                </div>
              </div>

              {formType === 'pemasukan' && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
                  <p className="font-semibold">Iuran taruna dicatat lewat menu Iuran Taruna.</p>
                  <p className="mt-1 leading-relaxed">
                    SPP, Sarpras, Komite, OSIS, dan Asuransi PKL tidak dicatat di sini agar tagihan
                    taruna ikut lunas dan pemasukan tidak terhitung dua kali.
                  </p>
                  {activeCategoriesForType.length === 0 && (
                    <p className="mt-1.5 font-medium text-amber-800">
                      Belum ada kategori pemasukan umum. Tambahkan dulu di Akun &amp; Kategori.
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate('cadets')}
                      className="px-2.5 py-1.5 font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-md"
                    >
                      Buka Iuran Taruna
                    </button>
                    {activeCategoriesForType.length === 0 && (
                      <button
                        type="button"
                        onClick={() => onNavigate('settings')}
                        className="px-2.5 py-1.5 font-semibold text-[#0F3D73] bg-white hover:bg-slate-100 border border-slate-300 rounded-md"
                      >
                        Tambah Kategori Pemasukan
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="tx-category" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Kategori
                  </label>
                  <select
                    id="tx-category"
                    value={formCategoryId}
                    onChange={(e) => handleCategoryChange(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  >
                    <option value="">-- Pilih Kategori --</option>
                    {activeCategoriesForType.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="tx-date" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Tanggal Transaksi
                  </label>
                  <input
                    id="tx-date"
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="tx-amount" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Nominal (Rp)
                  </label>
                  <CurrencyInput
                    id="tx-amount"
                    required
                    value={formAmount}
                    onValueChange={setFormAmount}
                    placeholder="Contoh: 4850000"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  />
                </div>

                <div>
                  <label htmlFor="tx-method" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Metode Pembayaran
                  </label>
                  <select
                    id="tx-method"
                    value={formMethod}
                    onChange={(e) => setFormMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                  >
                    <option value="transfer">Transfer Bank</option>
                    <option value="tunai">Tunai Kasir</option>
                    <option value="qris">QRIS Sekolah</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="tx-fund-source" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Sumber Dana / Kantong Kas
                </label>
                <select
                  id="tx-fund-source"
                  value={formFundSourceId}
                  onChange={(e) => setFormFundSourceId(e.target.value)}
                  required={activeFundSources.length > 0}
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
                <label htmlFor="tx-ref" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Nomor Referensi / Kwitansi (Opsional)
                </label>
                <input
                  id="tx-ref"
                  type="text"
                  maxLength={50}
                  value={formRef}
                  onChange={(e) => setFormRef(e.target.value)}
                  placeholder="Kosongkan untuk nomor urut (mis. KK-202611-003)"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>

              <div>
                <label htmlFor="tx-desc" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Uraian / Keterangan Transaksi
                </label>
                <textarea
                  id="tx-desc"
                  rows={2}
                  maxLength={240}
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Mis. Pembayaran BPJS Kesehatan & Ketenagakerjaan bulan berjalan"
                  required
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>

              {/* SPJ Proof Attachment Section */}
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Lampiran Foto Kuitansi / Faktur / Bukti Transfer (Wajib SPJ)
                  </span>
                </div>

                {(formMethod === 'transfer' || formMethod === 'qris') && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                    Transaksi {formMethod.toUpperCase()} memerlukan bukti transfer agar dapat lolos Verifikasi Bank mingguan.
                  </p>
                )}

                {formProofStatus === 'ada_bukti' && (
                  <div className="space-y-2">
                    <label className="flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium text-[#0F3D73] bg-white hover:bg-slate-50 border border-dashed border-slate-300 rounded-lg cursor-pointer">
                      <ImagePlus className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {formProofUploading
                          ? 'Mengompresi gambar...'
                          : formProofDataUrl
                            ? `Ganti Foto (${formProofFileName || 'bukti.jpg'})`
                            : 'Unggah Foto Kuitansi / Bukti Transfer (JPG/PNG)'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleFormProofFile(e)}
                        className="sr-only"
                      />
                    </label>

                    {formProofDataUrl && (
                      <div className="flex items-center justify-between gap-3 p-2 bg-white border border-slate-200 rounded-lg">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={formProofDataUrl}
                            alt="Pratinjau lampiran bukti transaksi"
                            className="w-12 h-12 object-cover rounded border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-800 truncate">{formProofFileName}</p>
                            <p className="text-[11px] text-emerald-700">Siap dilampirkan untuk SPJ</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setFormProofDataUrl('');
                            setFormProofFileName('');
                          }}
                          className="text-xs text-slate-500 hover:text-red-700 px-2 py-1"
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
                    checked={formProofStatus === 'tanpa_bukti'}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setFormProofStatus('tanpa_bukti');
                      } else {
                        setFormProofStatus('ada_bukti');
                      }
                    }}
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span>
                    <strong>Tandai Tanpa Bukti</strong> (agar terpantau saat pemeriksaan SPJ / bukti susulan)
                  </span>
                </label>

                {formProofStatus === 'tanpa_bukti' && (
                  <div>
                    <label htmlFor="tx-proof-reason" className="block text-[11px] font-semibold text-amber-900 mb-1">
                      Alasan Tanpa Bukti (Wajib diisi untuk catatan SPJ)
                    </label>
                    <input
                      id="tx-proof-reason"
                      type="text"
                      maxLength={200}
                      value={formProofReason}
                      onChange={(e) => setFormProofReason(e.target.value)}
                      placeholder="Mis. Nota toko menyusul / menunggu tangkapan layar transfer"
                      required
                      className="w-full px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting || formProofUploading}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] disabled:opacity-60 rounded-lg"
                >
                  {submitting ? 'Menyimpan...' : 'Simpan Transaksi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Jalur Koreksi Transaksi Modal (Bendahara) */}
      {correctTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-correct-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-correct-title" className="text-base font-bold text-slate-900">
                Jalur Koreksi Transaksi (Bendahara)
              </h3>
              <button
                type="button"
                onClick={() => setCorrectTarget(null)}
                aria-label="Tutup dialog koreksi transaksi"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
              <p className="font-semibold text-slate-900">
                {correctTarget.referenceNo} · {correctTarget.categoryName}
              </p>
              <p className="text-slate-600">{correctTarget.description}</p>
              <p className="num-amount text-slate-800">
                {formatDateID(correctTarget.date)} ·{' '}
                <strong className={correctTarget.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700'}>
                  {correctTarget.type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} {formatIDR(correctTarget.amount)}
                </strong>
              </p>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isMonthClosed(correctTarget.periodMonth)}
                onClick={() => setCorrectMode('edit')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-50 ${
                  correctMode === 'edit'
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                Perbaiki Catatan
              </button>
              <button
                type="button"
                onClick={() => setCorrectMode('contra')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                  correctMode === 'contra'
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Jurnal Pembalikan (Contra)
              </button>
            </div>

            <form onSubmit={handleCorrectionSubmit} className="mt-4 space-y-3.5">
              {corrError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {corrError}
                </div>
              )}

              {correctMode === 'edit' ? (
                <>
                  <p className="text-[11px] text-slate-500">
                    Perbaikan keterangan, no. referensi, dan metode pembayaran tercatat permanen di Histori Audit. (Untuk mengubah nominal atau sumber dana, gunakan Jurnal Pembalikan lalu catat dengan benar.)
                  </p>
                  <div>
                    <label htmlFor="corr-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                      Uraian Transaksi Diperbaiki
                    </label>
                    <input
                      id="corr-desc"
                      type="text"
                      required
                      maxLength={240}
                      value={corrDesc}
                      onChange={(e) => setCorrDesc(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="corr-ref" className="block text-xs font-semibold text-slate-700 mb-1">
                        Nomor Referensi / Bukti
                      </label>
                      <input
                        id="corr-ref"
                        type="text"
                        required
                        maxLength={50}
                        value={corrRef}
                        onChange={(e) => setCorrRef(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="corr-method" className="block text-xs font-semibold text-slate-700 mb-1">
                        Metode Pembayaran
                      </label>
                      <select
                        id="corr-method"
                        value={corrMethod}
                        onChange={(e) => setCorrMethod(e.target.value as PaymentMethod)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="transfer">Transfer Bank</option>
                        <option value="tunai">Tunai Kasir</option>
                        <option value="qris">QRIS Sekolah</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Sumber Dana / Kantong Kas
                    </label>
                    <p className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-700">
                      {correctTarget.fundSourceName || '—'}{' '}
                      <span className="text-xs text-slate-500">(tidak bisa diubah — pemindahan uang antar-akun harus lewat jurnal pembalikan)</span>
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    Sistem akan menerbitkan transaksi lawan (<strong>{correctTarget.type === 'pemasukan' ? 'Pengeluaran' : 'Pemasukan'}</strong> sebesar <strong className="num-amount">{formatIDR(correctTarget.amount)}</strong>) dengan referensi <span className="font-mono">KOR-{correctTarget.referenceNo}</span> untuk membatalkan dampak saldo tanpa menghapus jejak lama. Berlaku juga untuk bulan yang sudah tutup buku.
                  </div>
                  <div>
                    <label htmlFor="contra-date" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tanggal Jurnal Pembalikan (Harus pada bulan terbuka)
                    </label>
                    <input
                      id="contra-date"
                      type="date"
                      required
                      value={contraDate}
                      onChange={(e) => setContraDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                </>
              )}

              <div>
                <label htmlFor="corr-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                  Alasan Koreksi (Wajib untuk Audit Internal)
                </label>
                <textarea
                  id="corr-reason"
                  rows={2}
                  required
                  maxLength={240}
                  value={corrReason}
                  onChange={(e) => setCorrReason(e.target.value)}
                  placeholder="Mis. Salah pilih kantong kas / salah ketik nominal, diganti jurnal koreksi sesuai bukti transfer."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setCorrectTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={corrSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {corrSubmitting
                    ? 'Memproses...'
                    : correctMode === 'edit'
                      ? 'Simpan Perbaikan'
                      : 'Terbitkan Jurnal Pembalikan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Lightbox Preview Bukti Transaksi */}
      {previewProofTx && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-proof-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 id="modal-proof-preview-title" className="text-sm font-bold text-slate-900 truncate">
                  Bukti Transaksi — {previewProofTx.referenceNo}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {previewProofTx.categoryName} · {formatIDR(previewProofTx.amount)} · {previewProofTx.proofFileName || 'Lampiran SPJ'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewProofTx(null)}
                aria-label="Tutup pratinjau bukti"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto bg-slate-50 flex items-center justify-center">
              <ProofImage
                tx={previewProofTx}
                alt={`Bukti kuitansi ${previewProofTx.referenceNo}`}
                className="max-w-full max-h-[58vh] rounded-lg border border-slate-200 bg-white"
              />
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between gap-2 bg-white">
              <span className="text-[11px] text-slate-500">
                Dicatat oleh {previewProofTx.recordedByName} ({formatDateID(previewProofTx.date)})
              </span>
              <div className="flex items-center gap-2">
                {canRecord && (
                  <button
                    type="button"
                    onClick={() => {
                      const tx = previewProofTx;
                      setPreviewProofTx(null);
                      openAttachProofModal(tx);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg"
                  >
                    Ganti Lampiran
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewProofTx(null)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Attach / Update Proof Modal */}
      {attachProofTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-attach-proof-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-attach-proof-title" className="text-base font-bold text-slate-900">
                Lampiran Bukti SPJ / Transfer
              </h3>
              <button
                type="button"
                onClick={() => setAttachProofTarget(null)}
                aria-label="Tutup dialog lampiran bukti"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleAttachProofSubmit} className="mt-4 space-y-4">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-0.5">
                <p className="font-bold text-slate-900">
                  {attachProofTarget.referenceNo} · {attachProofTarget.categoryName}
                </p>
                <p className="text-slate-600">{attachProofTarget.description}</p>
                <p className="num-amount text-slate-800">
                  {formatIDR(attachProofTarget.amount)} · {attachProofTarget.paymentMethod.toUpperCase()}
                </p>
              </div>

              {attError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {attError}
                </div>
              )}

              {attProofStatus === 'ada_bukti' && (
                <div className="space-y-2.5">
                  <label className="flex items-center justify-center gap-2 px-3 py-3 text-xs font-semibold text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-dashed border-slate-300 rounded-lg cursor-pointer">
                    <ImagePlus className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {attUploading
                        ? 'Mengompresi gambar...'
                        : attProofDataUrl
                          ? `Ganti Foto (${attProofFileName || 'bukti.jpg'})`
                          : attHasExistingProof
                            ? `Ganti Foto (${attProofFileName || 'bukti tersimpan'})`
                            : 'Pilih Foto Kuitansi / Bukti Transfer'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleAttachProofFile(e)}
                      className="sr-only"
                    />
                  </label>
                  {attHasExistingProof && !attProofDataUrl && (
                    <p className="text-[11px] text-emerald-700">
                      Bukti sudah terlampir dan tersimpan. Pilih foto baru hanya bila ingin mengganti.
                    </p>
                  )}
                  {attProofDataUrl && (
                    <div className="p-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-3">
                      <img
                        src={attProofDataUrl}
                        alt="Pratinjau bukti baru"
                        className="w-16 h-16 object-cover rounded border border-slate-200 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{attProofFileName}</p>
                        <p className="text-[11px] text-emerald-700">Foto terkompresi siap disimpan</p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={attProofStatus === 'tanpa_bukti'}
                  onChange={(e) => setAttProofStatus(e.target.checked ? 'tanpa_bukti' : 'ada_bukti')}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span>Tandai sebagai Tanpa Bukti (terpantau saat pemeriksaan SPJ)</span>
              </label>

              {attProofStatus === 'tanpa_bukti' && (
                <div>
                  <label htmlFor="att-proof-reason" className="block text-xs font-semibold text-amber-900 mb-1">
                    Alasan Tanpa Bukti
                  </label>
                  <input
                    id="att-proof-reason"
                    type="text"
                    required
                    maxLength={200}
                    value={attProofReason}
                    onChange={(e) => setAttProofReason(e.target.value)}
                    placeholder="Mis. Menunggu nota asli / bukti transfer wali murid"
                    className="w-full px-3 py-2 text-xs border border-amber-300 rounded-lg"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAttachProofTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={attSubmitting || attUploading}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {attSubmitting ? 'Menyimpan...' : 'Simpan Bukti'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Input / Impor Mutasi Rekening Koran Modal */}
      {showStmtModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-stmt-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-stmt-title" className="text-base font-bold text-slate-900">
                Input / Impor Mutasi Rekening Koran Bank
              </h3>
              <button
                type="button"
                onClick={() => setShowStmtModal(false)}
                aria-label="Tutup dialog mutasi rekening koran"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStmtMode('manual')}
                className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                  stmtMode === 'manual'
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Input 1 Baris Manual
              </button>
              <button
                type="button"
                onClick={() => setStmtMode('csv')}
                className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                  stmtMode === 'csv'
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Tempel CSV Rekening Koran
              </button>
            </div>

            <form onSubmit={handleStmtSubmit} className="mt-4 space-y-3.5">
              {stmtError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {stmtError}
                </div>
              )}

              <div>
                <label htmlFor="stmt-fund" className="block text-xs font-semibold text-slate-700 mb-1">
                  Rekening Bank
                </label>
                <select
                  id="stmt-fund"
                  value={stmtFundId}
                  onChange={(e) => setStmtFundId(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  {(bankFundSources.length > 0 ? bankFundSources : activeFundSources).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}{f.accountInfo ? ` (${f.accountInfo})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {stmtMode === 'manual' ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="stmt-date" className="block text-xs font-semibold text-slate-700 mb-1">
                        Tanggal Mutasi
                      </label>
                      <input
                        id="stmt-date"
                        type="date"
                        required
                        value={stmtDate}
                        onChange={(e) => setStmtDate(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="stmt-type" className="block text-xs font-semibold text-slate-700 mb-1">
                        Arah Mutasi
                      </label>
                      <select
                        id="stmt-type"
                        value={stmtType}
                        onChange={(e) => setStmtType(e.target.value as TransactionType)}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="pemasukan">Kredit / Uang Masuk (+)</option>
                        <option value="pengeluaran">Debit / Uang Keluar (-)</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="stmt-amount" className="block text-xs font-semibold text-slate-700 mb-1">
                        Nominal Mutasi (Rp)
                      </label>
                      <CurrencyInput
                        id="stmt-amount"
                        required
                        value={stmtAmount}
                        onValueChange={setStmtAmount}
                        placeholder="Contoh: 15000"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                      />
                    </div>
                    <div>
                      <label htmlFor="stmt-ref" className="block text-xs font-semibold text-slate-700 mb-1">
                        No. Referensi Bank
                      </label>
                      <input
                        id="stmt-ref"
                        type="text"
                        maxLength={80}
                        value={stmtRef}
                        onChange={(e) => setStmtRef(e.target.value)}
                        placeholder="Mis. BNTT-ADM-01"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="stmt-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                      Uraian pada Rekening Koran
                    </label>
                    <input
                      id="stmt-desc"
                      type="text"
                      required
                      maxLength={240}
                      value={stmtDesc}
                      onChange={(e) => setStmtDesc(e.target.value)}
                      placeholder="Mis. TRF MASUK SPP / BIAYA ADMIN REKENING"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label htmlFor="stmt-csv" className="block text-xs font-semibold text-slate-700 mb-1">
                    Tempel Baris Mutasi (Format: YYYY-MM-DD, Keterangan, Nominal +/-, NoRef)
                  </label>
                  <textarea
                    id="stmt-csv"
                    rows={6}
                    value={stmtCsvText}
                    onChange={(e) => setStmtCsvText(e.target.value)}
                    placeholder={`2026-12-01, TRF SPP TARUNA, +250000, BNTT-101\n2026-12-01, BIAYA ADMIN BULANAN, -15000, ADM-12`}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50"
                  />

                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowStmtModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={stmtSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {stmtSubmitting ? 'Menyimpan...' : 'Simpan Mutasi Rek. Koran'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
