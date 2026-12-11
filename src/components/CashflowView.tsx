import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  Upload,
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
  getTodayISO,
  hasProofAttachment,
  isCadetFeeCategory,
  parseBankStatementCsv,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { compressProofImage } from '../utils/imageProof';
import { AcademicYearReportTab } from './AcademicYearReportTab';
import type { NavSection } from './Sidebar';
import { CashflowAddModal } from './CashflowAddModal';
import { CashflowCorrectionModal } from './CashflowCorrectionModal';
import { CashflowAttachProofModal } from './CashflowAttachProofModal';
import { CashflowStatementModal } from './CashflowStatementModal';
import { CashflowProofPreview } from './CashflowProofPreview';
import { CashflowBkuTab } from './CashflowBkuTab';
import { CashflowTransaksiTab } from './CashflowTransaksiTab';
import { CashflowBankReconTab } from './CashflowBankReconTab';
import { CashflowBankBukuTab } from './CashflowBankBukuTab';
import { CashflowRecapStrip } from './CashflowRecapStrip';
import { CashflowToolbar } from './CashflowToolbar';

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
      <CashflowRecapStrip recap={recap} selectedMonth={selectedMonth} />

      {/* Toolbar & Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <CashflowToolbar
          viewTab={viewTab}
          setViewTab={setViewTab}
          bankSubTab={bankSubTab}
          transactionCount={filteredTransactions.length}
          recap={recap}
          cashflows={cashflows}
          fundBalances={fundBalances}
          currentUser={currentUser}
          bkuLedger={bkuLedger}
          bankLedger={bankLedger}
          selectedBankLabel={selectedBankLabel}
          weeklyRecon={weeklyRecon}
          bankBookTxs={bankBookTxs}
          periodBankStatements={periodBankStatements}
          selectedMonth={selectedMonth}
          canRecord={canRecord}
          monthLocked={monthLocked}
          openAddModal={openAddModal}
        />

        {/* TAB 1: TRANSAKSI & KOREKSI */}
        {viewTab === 'transaksi' && (
          <CashflowTransaksiTab
            transactions={filteredTransactions}
            categories={categories}
            fundSources={fundSources}
            selectedMonth={selectedMonth}
            monthLocked={monthLocked}
            missingProofCount={missingProofMonthCount}
            canRecord={canRecord}
            canDelete={canDelete}
            isMonthClosed={isMonthClosed}
            typeFilter={typeFilter}
            onTypeFilterChange={setTypeFilter}
            proofFilter={proofFilter}
            onProofFilterChange={setProofFilter}
            categoryFilter={categoryFilter}
            onCategoryFilterChange={setCategoryFilter}
            fundFilter={fundFilter}
            onFundFilterChange={setFundFilter}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            onPreviewProof={(tx) => setPreviewProofTx(tx)}
            onAttachProof={openAttachProofModal}
            onCorrect={openCorrectionModal}
            onDelete={(txId) => void deleteCashflow(txId)}
            onAddFirst={openAddModal}
          />
        )}

        {/* TAB 2: BUKU KAS UMUM (BKU) */}
        {viewTab === 'bku' && (
          <CashflowBkuTab ledger={bkuLedger} selectedMonth={selectedMonth} />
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
              <CashflowBankReconTab
                weeklyRecon={weeklyRecon}
                canRecord={canRecord}
                bankBookTxs={bankBookTxs}
                periodBankStatements={periodBankStatements}
                cashflowById={cashflowById}
                suggestionByStmtId={suggestionByStmtId}
                manualMatchPick={manualMatchPick}
                setManualMatchPick={setManualMatchPick}
                unreconciledVerifiedBookTxs={unreconciledVerifiedBookTxs}
                monthLocked={monthLocked}
                selectedMonth={selectedMonth}
                onPreviewProof={(tx) => setPreviewProofTx(tx)}
                onAttachProof={openAttachProofModal}
                onAutoMatchAll={handleAutoMatchAllSuggestions}
                toggleBankReconciled={toggleBankReconciled}
                matchBankStatementToCashflow={matchBankStatementToCashflow}
                unmatchBankStatement={unmatchBankStatement}
                deleteBankStatementMutation={deleteBankStatementMutation}
                openAddModal={openAddModal}
              />
            ) : (
              <CashflowBankBukuTab
                bankLedger={bankLedger}
                selectedBankLabel={selectedBankLabel}
                selectedMonth={selectedMonth}
              />
            )}
          </div>
        )}

        {/* TAB 4: LAPORAN TAHUN AJARAN (JULI – JUNI) */}
        {viewTab === 'tahun_ajaran' && <AcademicYearReportTab />}
      </section>

      {/* Add Cashflow Modal */}
      {showModal && (
        <CashflowAddModal
          open={showModal}
          onClose={() => setShowModal(false)}
          onNavigate={onNavigate}
          type={formType}
          onTypeSwitch={handleTypeSwitch}
          categories={activeCategoriesForType}
          categoryId={formCategoryId}
          onCategoryChange={handleCategoryChange}
          date={formDate}
          onDateChange={setFormDate}
          amount={formAmount}
          onAmountChange={setFormAmount}
          method={formMethod}
          onMethodChange={setFormMethod}
          fundSourceId={formFundSourceId}
          onFundSourceChange={setFormFundSourceId}
          activeFundSources={activeFundSources}
          ref_={formRef}
          onRefChange={setFormRef}
          desc={formDesc}
          onDescChange={setFormDesc}
          proofStatus={formProofStatus}
          onProofStatusChange={setFormProofStatus}
          proofDataUrl={formProofDataUrl}
          onProofDataUrlChange={setFormProofDataUrl}
          proofFileName={formProofFileName}
          onProofFileNameChange={setFormProofFileName}
          proofReason={formProofReason}
          onProofReasonChange={setFormProofReason}
          proofUploading={formProofUploading}
          error={formError}
          submitting={submitting}
          onProofFileChange={handleFormProofFile}
          onSubmit={handleSubmit}
        />
      )}

      {/* Jalur Koreksi Transaksi Modal (Bendahara) */}
      {correctTarget && (
        <CashflowCorrectionModal
          target={correctTarget}
          isMonthClosed={isMonthClosed}
          mode={correctMode}
          onModeChange={setCorrectMode}
          desc={corrDesc}
          onDescChange={setCorrDesc}
          ref_={corrRef}
          onRefChange={setCorrRef}
          method={corrMethod}
          onMethodChange={setCorrMethod}
          reason={corrReason}
          onReasonChange={setCorrReason}
          contraDate={contraDate}
          onContraDateChange={setContraDate}
          error={corrError}
          submitting={corrSubmitting}
          onSubmit={handleCorrectionSubmit}
          onClose={() => setCorrectTarget(null)}
        />
      )}
      {/* Lightbox Preview Bukti Transaksi */}
      {previewProofTx && (
        <CashflowProofPreview
          tx={previewProofTx}
          canRecord={canRecord}
          onAttach={(tx) => {
            setPreviewProofTx(null);
            openAttachProofModal(tx);
          }}
          onClose={() => setPreviewProofTx(null)}
        />
      )}

      {/* Attach / Update Proof Modal */}
      {attachProofTarget && (
        <CashflowAttachProofModal
          target={attachProofTarget}
          error={attError}
          proofStatus={attProofStatus}
          onProofStatusChange={setAttProofStatus}
          proofDataUrl={attProofDataUrl}
          hasExistingProof={attHasExistingProof}
          proofFileName={attProofFileName}
          proofReason={attProofReason}
          onProofReasonChange={setAttProofReason}
          uploading={attUploading}
          submitting={attSubmitting}
          onProofFileChange={handleAttachProofFile}
          onSubmit={handleAttachProofSubmit}
          onClose={() => setAttachProofTarget(null)}
        />
      )}

      {/* Input / Impor Mutasi Rekening Koran Modal */}
      {showStmtModal && (
        <CashflowStatementModal
          open={showStmtModal}
          onClose={() => setShowStmtModal(false)}
          mode={stmtMode}
          onModeChange={setStmtMode}
          bankFundSources={bankFundSources}
          activeFundSources={activeFundSources}
          fundId={stmtFundId}
          onFundIdChange={setStmtFundId}
          date={stmtDate}
          onDateChange={setStmtDate}
          type={stmtType}
          onTypeChange={setStmtType}
          amount={stmtAmount}
          onAmountChange={setStmtAmount}
          ref_={stmtRef}
          onRefChange={setStmtRef}
          desc={stmtDesc}
          onDescChange={setStmtDesc}
          csvText={stmtCsvText}
          onCsvTextChange={setStmtCsvText}
          error={stmtError}
          submitting={stmtSubmitting}
          onSubmit={handleStmtSubmit}
        />
      )}
    </div>
  );
}
