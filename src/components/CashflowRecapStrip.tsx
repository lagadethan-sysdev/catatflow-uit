import { formatIDR, formatMonthLabel } from '../utils/financeRules';
import type { MonthlyRecap } from '../utils/financeRules';

/**
 * Strip ringkasan bulanan: pemasukan, pengeluaran, surplus/defisit, saldo total.
 * Dipindah dari CashflowView.tsx (slice refactor presentasional).
 */

type Props = {
  recap: MonthlyRecap;
  selectedMonth: string;
};

export function CashflowRecapStrip({ recap, selectedMonth }: Props) {
  return (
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
  );
}
