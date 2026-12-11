import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { ProofStatus, TransactionType } from '../types/finance';
import {
  buildGeneralLedger,
  canPerformAction,
  canVerifyBankTransfer,
  computeFundBalances,
  computeMonthlyRecap,
  computeWeeklyBankReconciliation,
  hasProofAttachment,
} from '../utils/financeRules';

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

import { useCashflowModals } from './useCashflowModals';
interface CashflowViewProps {
  onNavigate: (section: NavSection) => void;
  /** Tab yang dibuka dari luar (dashboard menuju Laporan TA). */
  tabAwal?: ArusKasTab;
}

type ArusKasTab = 'transaksi' | 'bku' | 'bank' | 'tahun_ajaran';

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

  const {
    attError,
    attHasExistingProof,
    attProofDataUrl,
    attProofFileName,
    attProofReason,
    attProofStatus,
    attSubmitting,
    attUploading,
    attachProofTarget,
    contraDate,
    corrDesc,
    corrError,
    corrMethod,
    corrReason,
    corrRef,
    corrSubmitting,
    correctMode,
    correctTarget,
    formAmount,
    formCategoryId,
    formDate,
    formDesc,
    formError,
    formFundSourceId,
    formMethod,
    formProofDataUrl,
    formProofFileName,
    formProofReason,
    formProofStatus,
    formProofUploading,
    formRef,
    formType,
    handleAttachProofFile,
    handleAttachProofSubmit,
    handleAutoMatchAllSuggestions,
    handleCategoryChange,
    handleCorrectionSubmit,
    handleFormProofFile,
    handleStmtSubmit,
    handleSubmit,
    handleTypeSwitch,
    manualMatchPick,
    openAddModal,
    openAttachProofModal,
    openCorrectionModal,
    openStmtModal,
    previewProofTx,
    setAttProofReason,
    setAttProofStatus,
    setAttachProofTarget,
    setContraDate,
    setCorrDesc,
    setCorrMethod,
    setCorrReason,
    setCorrRef,
    setCorrectMode,
    setCorrectTarget,
    setFormAmount,
    setFormDate,
    setFormDesc,
    setFormFundSourceId,
    setFormMethod,
    setFormProofDataUrl,
    setFormProofFileName,
    setFormProofReason,
    setFormProofStatus,
    setFormRef,
    setManualMatchPick,
    setPreviewProofTx,
    setShowModal,
    setShowStmtModal,
    setStmtAmount,
    setStmtCsvText,
    setStmtDate,
    setStmtDesc,
    setStmtFundId,
    setStmtMode,
    setStmtRef,
    setStmtType,
    showModal,
    showStmtModal,
    stmtAmount,
    stmtCsvText,
    stmtDate,
    stmtDesc,
    stmtError,
    stmtFundId,
    stmtMode,
    stmtRef,
    stmtSubmitting,
    stmtType,
    submitting,
    activeCategoriesForType,
  } = useCashflowModals({
    activeFundSources,
    addBankStatementMutations,
    addCashflow,
    bankFundSources,
    bankStatements,
    cashflowById,
    categories,
    correctCashflow,
    createContraCashflow,
    fundSources,
    isMonthClosed,
    matchAllBankSuggestions,
    selectedBankFundId,
    updateTransactionProof,
    weeklyRecon,
  });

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
