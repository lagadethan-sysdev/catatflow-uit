import { useMemo } from 'react';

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

















/**
 * Derived state CashflowView: recap, saldo dana, ledger BKU/bank,
 * rekening bank terpilih, rekonsiliasi mingguan, dan transaksi tersaring.
 * Dipindah dari CashflowView.tsx (refactor: region derived); isi identik
 * byte dengan aslinya.
 */
type Props = Pick<
  ReturnType<typeof useFinance>,
  | 'currentUser'
  | 'selectedMonth'
  | 'fundSources'
  | 'cashflows'
  | 'bankStatements'
  | 'budgets'
  | 'invoices'
  | 'isMonthClosed'
> & {
  selectedBankFundId: string;
  typeFilter: 'semua' | TransactionType;
  proofFilter: 'semua' | ProofStatus;
  categoryFilter: string;
  fundFilter: string;
  searchQuery: string;
};

export function useCashflowDerived({
  bankStatements,
  budgets,
  categoryFilter,
  cashflows,
  currentUser,
  fundFilter,
  fundSources,
  invoices,
  isMonthClosed,
  proofFilter,
  searchQuery,
  selectedBankFundId,
  selectedMonth,
  typeFilter,
}: Props) {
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

  return { canRecord, canDelete, monthLocked, recap, fundBalances, activeFundSources, bankFundSources, bkuLedger, bankLedger, selectedBankLabel, bankBookTxs, periodBankStatements, weeklyRecon, suggestionByStmtId, cashflowById, unreconciledVerifiedBookTxs, missingProofMonthCount, filteredTransactions };
}
