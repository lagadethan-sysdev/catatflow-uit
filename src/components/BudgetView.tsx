import React, { useMemo, useState } from 'react';
import { CurrencyInput } from './CurrencyInput';
import { FileDown, Plus, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  canPerformAction,
  computeMonthlyRecap,
  formatAcademicYearPeriod,
  formatIDR,
  formatMonthLabel,
} from '../utils/financeRules';
const loadPdfReports = () => import('../utils/pdfReports');

export function BudgetView() {
  const { currentUser, selectedMonth, categories, cashflows, budgets, invoices, upsertBudget } =
    useFinance();

  const [showModal, setShowModal] = useState(false);
  const [catId, setCatId] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');

  const canManage = currentUser ? canPerformAction(currentUser.role, 'manage_budgets') : false;

  const recap = useMemo(
    () => computeMonthlyRecap(cashflows, budgets, invoices, selectedMonth),
    [cashflows, budgets, invoices, selectedMonth]
  );

  const activeCategories = useMemo(() => categories.filter((c) => c.active), [categories]);

  const openModal = (existingCatId?: string) => {
    const selected = existingCatId ?? activeCategories[0]?.id ?? '';
    setCatId(selected);
    const existing = budgets.find(
      (b) => b.periodMonth === selectedMonth && b.categoryId === selected
    );
    const cat = categories.find((c) => c.id === selected);
    setAmount(String(existing?.allocatedAmount ?? cat?.defaultAmount ?? 0));
    setNotes(existing?.notes ?? '');
    setShowModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await upsertBudget({
      periodMonth: selectedMonth,
      categoryId: catId,
      allocatedAmount: Number(amount),
      notes,
    });
    if (ok) {
      setShowModal(false);
    }
  };

  const overallExpenseAbsorption =
    recap.totalExpenseBudget > 0
      ? Math.round((recap.totalExpenseRealized / recap.totalExpenseBudget) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Budget Overview Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">
            Total Pagu Belanja · {formatMonthLabel(selectedMonth)}
          </p>
          <p className="text-xl font-bold num-amount text-slate-900 mt-1.5">
            {formatIDR(recap.totalExpenseBudget)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Realisasi Belanja Tercatat</p>
          <p className="text-xl font-bold num-amount text-red-700 mt-1.5">
            {formatIDR(recap.totalExpenseRealized)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Serapan Anggaran Belanja</p>
          <p className="text-xl font-bold num-amount text-[#0F3D73] mt-1.5">
            {overallExpenseAbsorption}%
            <span className="text-xs font-normal text-slate-500 ml-2">
              (Sisa: {formatIDR(recap.totalExpenseBudget - recap.totalExpenseRealized)})
            </span>
          </p>
        </div>
      </section>

      {/* Budget Realization Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Pelaporan Realisasi Anggaran — {formatMonthLabel(selectedMonth)}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {formatAcademicYearPeriod(selectedMonth)} · Realisasi dihitung otomatis dari buku arus kas periode berjalan
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () =>
                (await loadPdfReports()).exportBudgetReportPDF(
                  selectedMonth,
                  recap,
                  currentUser?.displayName ?? 'Bendahara Sekolah'
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap shrink-0"
            >
              <FileDown className="w-4 h-4" aria-hidden="true" />
              Cetak Laporan Anggaran PDF
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => openModal()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Atur Pagu Anggaran
              </button>
            )}
          </div>
        </div>

        {!canManage && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mt-4">
            Mode baca-saja: penetapan dan penyesuaian pagu anggaran sekolah dilakukan oleh Bendahara Sekolah.
          </p>
        )}

        <div className="hidden sm:block overflow-x-auto mt-4">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-3 px-3">Kategori Anggaran</th>
                <th className="py-3 px-3">Jenis</th>
                <th className="py-3 px-3 text-right">Pagu</th>
                <th className="py-3 px-3 text-right">Realisasi</th>
                <th className="py-3 px-3 text-right">Selisih</th>
                <th className="py-3 px-3 min-w-[160px]">Serapan & Status</th>
                {canManage && <th className="py-3 px-3 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {recap.budgetRows.map((row) => {
                const barWidth = Math.min(100, row.absorptionPercent);
                const statusColor =
                  row.statusLabel === 'Melebihi Pagu'
                    ? 'text-red-700'
                    : row.statusLabel === 'Mendekati Pagu'
                      ? 'text-amber-700'
                      : 'text-emerald-700';
                const barColor =
                  row.statusLabel === 'Melebihi Pagu'
                    ? 'bg-red-600'
                    : row.statusLabel === 'Mendekati Pagu'
                      ? 'bg-amber-600'
                      : 'bg-[#0F3D73]';

                return (
                  <tr key={row.budgetId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 min-w-[200px]">
                      <p className="font-semibold text-slate-900">{row.categoryName}</p>
                      {row.notes && <p className="text-xs text-slate-500 mt-0.5">{row.notes}</p>}
                    </td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap text-slate-600">
                      {row.type === 'pemasukan' ? 'Target Pemasukan' : 'Pagu Pengeluaran'}
                    </td>
                    <td className="py-3 px-3 text-right num-amount text-slate-800 whitespace-nowrap">
                      {formatIDR(row.allocatedAmount)}
                    </td>
                    <td className="py-3 px-3 text-right num-amount font-semibold text-slate-900 whitespace-nowrap">
                      {formatIDR(row.realizedAmount)}
                    </td>
                    <td className="py-3 px-3 text-right num-amount text-slate-700 whitespace-nowrap">
                      {formatIDR(row.varianceAmount)}
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className={`font-semibold ${statusColor}`}>{row.statusLabel}</span>
                        <span className="num-amount text-slate-600">{row.absorptionPercent}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div className={`h-full ${barColor}`} style={{ width: `${barWidth}%` }} />
                      </div>
                    </td>
                    {canManage && (
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openModal(row.categoryId)}
                          className="text-xs font-semibold text-[#0F3D73] hover:underline"
                        >
                          Ubah Pagu
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {recap.budgetRows.length === 0 && (
                <tr>
                  <td colSpan={canManage ? 7 : 6} className="py-10 text-center text-sm text-slate-500">
                    Belum ada pagu anggaran ditetapkan untuk periode {formatMonthLabel(selectedMonth)}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="sm:hidden space-y-2 mt-4">
          {recap.budgetRows.map((row) => {
            const barWidth = Math.min(100, row.absorptionPercent);
            const statusColor =
              row.statusLabel === 'Melebihi Pagu'
                ? 'text-red-700'
                : row.statusLabel === 'Mendekati Pagu'
                  ? 'text-amber-700'
                  : 'text-emerald-700';
            const barColor =
              row.statusLabel === 'Melebihi Pagu'
                ? 'bg-red-600'
                : row.statusLabel === 'Mendekati Pagu'
                  ? 'bg-amber-600'
                  : 'bg-[#0F3D73]';
            return (
              <div key={row.budgetId} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="font-semibold text-xs text-slate-900 leading-snug">{row.categoryName}</p>
                    <p className="text-[11px] text-slate-500">{row.type === 'pemasukan' ? 'Target Pemasukan' : 'Pagu Pengeluaran'}</p>
                    {row.notes && <p className="text-[11px] text-slate-400">{row.notes}</p>}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="num-amount text-sm font-bold text-slate-900">{formatIDR(row.realizedAmount)}</p>
                    <p className="text-[11px] text-slate-500 num-amount">Pagu: {formatIDR(row.allocatedAmount)}</p>
                    <p className="text-[11px] text-slate-500 num-amount">Selisih: {formatIDR(row.varianceAmount)}</p>
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className={'font-semibold ' + statusColor}>{row.statusLabel}</span>
                    <span className="num-amount text-slate-600">{row.absorptionPercent}%</span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div className={'h-full ' + barColor} style={{ width: String(barWidth) + '%' }} />
                  </div>
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => openModal(row.categoryId)}
                    className="w-full px-3 py-2.5 text-xs font-semibold text-[#0F3D73] bg-slate-50 border border-slate-300 rounded-md min-h-[40px]"
                  >
                    Ubah Pagu
                  </button>
                )}
              </div>
            );
          })}
          {recap.budgetRows.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-500">
              Belum ada pagu anggaran ditetapkan untuk periode {formatMonthLabel(selectedMonth)}.
            </p>
          )}
        </div>
      </section>

      {/* Upsert Budget Modal */}
      {showModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-budget-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-budget-title" className="text-base font-bold text-slate-900">
                Tetapkan Pagu Anggaran ({formatMonthLabel(selectedMonth)})
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Tutup dialog pagu anggaran"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="b-cat" className="block text-xs font-semibold text-slate-700 mb-1">
                  Kategori Pemasukan / Pengeluaran
                </label>
                <select
                  id="b-cat"
                  required
                  value={catId}
                  onChange={(e) => setCatId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {activeCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="b-amount" className="block text-xs font-semibold text-slate-700 mb-1">
                  Pagu / Target Anggaran (Rp)
                </label>
                <CurrencyInput
                  id="b-amount"
                  required
                  value={amount}
                  onValueChange={setAmount}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                />
              </div>
              <div>
                <label htmlFor="b-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Catatan Perencanaan
                </label>
                <input
                  id="b-notes"
                  type="text"
                  maxLength={240}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Mis. Termasuk lembur instruktur ujian praktik"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                >
                  Simpan Pagu
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
