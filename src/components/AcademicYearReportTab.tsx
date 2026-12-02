import React, { useEffect, useMemo, useState } from 'react';
import { CalendarRange, Edit3, FileDown, Landmark, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { AcademicYearFundRow, FUND_KIND_LABELS } from '../types/finance';
import {
  canPerformAction,
  computeAcademicYearReport,
  formatIDR,
  getAcademicYearLabel,
  listAvailableAcademicYears,
} from '../utils/financeRules';
import { exportAcademicYearReportPDF } from '../utils/pdfReports';

export function AcademicYearReportTab() {
  const {
    currentUser,
    selectedMonth,
    setSelectedMonth,
    cashflows,
    fundSources,
    updateFundSourceOpeningBalance,
  } = useFinance();

  const availableYears = useMemo(
    () => listAvailableAcademicYears(cashflows, selectedMonth),
    [cashflows, selectedMonth]
  );

  const activeMonthAY = useMemo(() => getAcademicYearLabel(selectedMonth), [selectedMonth]);
  const [selectedAY, setSelectedAY] = useState<string>(activeMonthAY);

  useEffect(() => {
    setSelectedAY(activeMonthAY);
  }, [activeMonthAY]);

  const report = useMemo(
    () => computeAcademicYearReport(cashflows, fundSources, selectedAY),
    [cashflows, fundSources, selectedAY]
  );

  const canManageOpening = currentUser
    ? canPerformAction(currentUser.role, 'manage_opening_balance')
    : false;

  // Edit Saldo Awal modal state
  const [editTarget, setEditTarget] = useState<AcademicYearFundRow | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const openEditOpening = (row: AcademicYearFundRow) => {
    setEditTarget(row);
    setEditValue(String(row.baseOpeningBalance));
    setEditError(null);
  };

  const handleSaveOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);
    const parsed = Number(editValue);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setEditError('Nominal saldo awal harus berupa angka valid minimal Rp 0.');
      return;
    }
    setEditSaving(true);
    try {
      const ok = await updateFundSourceOpeningBalance(editTarget.fundId, parsed);
      if (ok) {
        setEditTarget(null);
      }
    } finally {
      setEditSaving(false);
    }
  };

  const totalTxCount = useMemo(
    () => report.monthRows.reduce((sum, m) => sum + m.transactionCount, 0),
    [report.monthRows]
  );

  const previewNewBase = Number(editValue);
  const previewOpeningAY =
    editTarget && Number.isFinite(previewNewBase) && previewNewBase >= 0
      ? Math.round(previewNewBase) + editTarget.priorNetBeforeAY
      : editTarget?.openingBalanceAY ?? 0;

  return (
    <div className="mt-5 space-y-6">
      {/* Academic Year Selector & Policy Banner */}
      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <CalendarRange className="w-5 h-5 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Laporan Keuangan Tahun Ajaran {report.range.label} (Juli {report.range.startYear} – Juni{' '}
              {report.range.endYear})
            </h3>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              Periode pelaporan mengikuti kalender Tahun Ajaran sekolah (<strong>1 Juli – 30 Juni</strong>).
              Saldo akhir 30 Juni tahun ajaran sebelumnya otomatis terbawa menjadi{' '}
              <strong>Saldo Awal 1 Juli {report.range.startYear}</strong>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label htmlFor="ay-report-select" className="text-xs font-semibold text-slate-600">
            Tahun Ajaran:
          </label>
          <select
            id="ay-report-select"
            value={selectedAY}
            onChange={(e) => setSelectedAY(e.target.value)}
            className="px-3 py-1.5 text-xs font-mono font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
          >
            {availableYears.map((ay) => {
              const [sy, ey] = ay.split('/');
              return (
                <option key={ay} value={ay}>
                  TA {ay} (Jul {sy} – Jun {ey})
                </option>
              );
            })}
          </select>

          <button
            type="button"
            onClick={() =>
              exportAcademicYearReportPDF(
                report,
                currentUser?.displayName ?? 'Bendahara Sekolah'
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
            Cetak Laporan TA PDF
          </button>
        </div>
      </div>

      {/* 4 Academic Year KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 bg-white">
          <p className="text-xs font-medium text-slate-500">
            Saldo Awal TA (1 Jul {report.range.startYear})
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatIDR(report.openingBalance)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Carryover per 30 Jun {report.range.startYear}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-white">
          <p className="text-xs font-medium text-slate-500">
            Total Pemasukan TA {report.range.label}
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
            {formatIDR(report.totalIncome)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Akumulasi Jul {report.range.startYear} – Jun {report.range.endYear}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-white">
          <p className="text-xs font-medium text-slate-500">
            Total Pengeluaran TA {report.range.label}
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1.5">
            {formatIDR(report.totalExpense)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {totalTxCount} transaksi tercatat dalam TA ini
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-white">
          <p className="text-xs font-medium text-slate-500">
            Saldo Akhir TA (30 Jun {report.range.endYear})
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-[#0F3D73] mt-1.5">
            {formatIDR(report.closingBalance)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Mutasi bersih:{' '}
            <span
              className={`font-mono tabular-nums font-semibold ${
                report.netMutation >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {report.netMutation >= 0 ? `+${formatIDR(report.netMutation)}` : formatIDR(report.netMutation)}
            </span>
          </p>
        </div>
      </div>

      {/* Table 1: Saldo Awal (1 Juli) & Mutasi per Sumber Dana */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-[#0F3D73]" aria-hidden="true" />
            <h4 className="text-sm font-bold text-slate-900">
              Saldo Awal (1 Juli {report.range.startYear}) &amp; Mutasi per Sumber Dana
            </h4>
          </div>
          <p className="text-xs text-slate-500">
            {canManageOpening
              ? 'Bendahara / Admin dapat menyesuaikan Saldo Awal Basis per sumber dana.'
              : 'Rekonsiliasi saldo per kantong kas selama Tahun Ajaran.'}
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3">Sumber Dana / Kantong Kas</th>
                <th className="py-2.5 px-3 text-right">Saldo Awal Basis</th>
                <th className="py-2.5 px-3 text-right">Mutasi Pra-TA</th>
                <th className="py-2.5 px-3 text-right">Saldo Awal 1 Jul</th>
                <th className="py-2.5 px-3 text-right">Pemasukan TA</th>
                <th className="py-2.5 px-3 text-right">Pengeluaran TA</th>
                <th className="py-2.5 px-3 text-right">Saldo Akhir TA</th>
                {canManageOpening && <th className="py-2.5 px-3 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {report.fundRows.map((row) => (
                <tr key={row.fundId} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 min-w-[200px]">
                    <p className="font-semibold text-slate-900">{row.fundName}</p>
                    <p className="text-[11px] text-slate-500">
                      {FUND_KIND_LABELS[row.kind]}
                      {row.accountInfo ? ` · ${row.accountInfo}` : ''}
                    </p>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {formatIDR(row.baseOpeningBalance)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {row.priorNetBeforeAY >= 0
                      ? `+${formatIDR(row.priorNetBeforeAY)}`
                      : formatIDR(row.priorNetBeforeAY)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                    {formatIDR(row.openingBalanceAY)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatIDR(row.incomeAY)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                    {formatIDR(row.expenseAY)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                    {formatIDR(row.closingBalanceAY)}
                  </td>
                  {canManageOpening && (
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {row.fundId !== '__unassigned__' ? (
                        <button
                          type="button"
                          onClick={() => openEditOpening(row)}
                          aria-label={`Ubah saldo awal ${row.fundName}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F3D73] hover:underline"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          Ubah Saldo Awal
                        </button>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-bold">
                <td className="py-3 px-3 text-slate-900">TOTAL SELURUH SUMBER DANA</td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                  {formatIDR(report.fundRows.reduce((s, r) => s + r.baseOpeningBalance, 0))}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                  {formatIDR(report.fundRows.reduce((s, r) => s + r.priorNetBeforeAY, 0))}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {formatIDR(report.openingBalance)}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                  {formatIDR(report.totalIncome)}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                  {formatIDR(report.totalExpense)}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-[#0F3D73] whitespace-nowrap">
                  {formatIDR(report.closingBalance)}
                </td>
                {canManageOpening && <td className="py-3 px-3" />}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Table 2: 12-Month Jul–Jun Academic Year Ledger */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-slate-900">
            Rekapitulasi Arus Kas Bulanan Tahun Ajaran {report.range.label} (Juli – Juni)
          </h4>
          <p className="text-xs text-slate-500">
            Klik nama bulan untuk membuka rincian BKU &amp; transaksi bulan tersebut
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3">Periode Bulan (Jul – Jun)</th>
                <th className="py-2.5 px-3 text-center">Jml Trx</th>
                <th className="py-2.5 px-3 text-right">Pemasukan</th>
                <th className="py-2.5 px-3 text-right">Pengeluaran</th>
                <th className="py-2.5 px-3 text-right">Surplus / (Defisit)</th>
                <th className="py-2.5 px-3 text-right">Saldo Berjalan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              <tr className="bg-slate-50/90 font-semibold text-slate-800">
                <td className="py-2.5 px-3" colSpan={5}>
                  Saldo Awal Tahun Ajaran {report.range.label} (per 1 Juli {report.range.startYear})
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {formatIDR(report.openingBalance)}
                </td>
              </tr>
              {report.monthRows.map((m) => {
                const isSelected = m.periodMonth === selectedMonth;
                return (
                  <tr
                    key={m.periodMonth}
                    className={
                      isSelected ? 'bg-[#0F3D73]/5 hover:bg-[#0F3D73]/10' : 'hover:bg-slate-50/70'
                    }
                  >
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedMonth(m.periodMonth)}
                        className="font-semibold text-slate-900 hover:text-[#0F3D73] hover:underline text-left"
                      >
                        {m.monthLabel}
                      </button>
                      {isSelected && (
                        <span className="ml-2 text-[11px] font-semibold text-[#0F3D73]">
                          (Bulan Aktif)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-600">
                      {m.transactionCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {m.income > 0 ? formatIDR(m.income) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                      {m.expense > 0 ? formatIDR(m.expense) : '-'}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                        m.net > 0 ? 'text-emerald-700' : m.net < 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                    >
                      {m.net > 0 ? `+${formatIDR(m.net)}` : m.net < 0 ? formatIDR(m.net) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                      {formatIDR(m.runningBalance)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-bold">
                <td className="py-3 px-3 text-slate-900">
                  TOTAL MUTASI &amp; SALDO AKHIR TA {report.range.label}
                </td>
                <td className="py-3 px-3 text-center font-mono tabular-nums text-slate-800">
                  {totalTxCount}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                  {formatIDR(report.totalIncome)}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                  {formatIDR(report.totalExpense)}
                </td>
                <td
                  className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                    report.netMutation >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {report.netMutation >= 0
                    ? `+${formatIDR(report.netMutation)}`
                    : formatIDR(report.netMutation)}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-[#0F3D73] whitespace-nowrap">
                  {formatIDR(report.closingBalance)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Edit Saldo Awal Modal */}
      {editTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-edit-opening-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h3 id="modal-edit-opening-title" className="text-base font-bold text-slate-900">
                  Atur Saldo Awal — {editTarget.fundName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Penyesuaian saldo awal tercatat otomatis dalam log audit SHA-256
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Tutup dialog ubah saldo awal"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveOpening} className="mt-4 space-y-4">
              {editError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {editError}
                </div>
              )}

              <div>
                <label htmlFor="ay-edit-opening" className="block text-xs font-semibold text-slate-700 mb-1">
                  Saldo Awal Basis Sumber Dana (Rp)
                </label>
                <input
                  id="ay-edit-opening"
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                <div className="flex justify-between text-slate-600">
                  <span>Mutasi bersih sebelum 1 Jul {report.range.startYear}</span>
                  <span className="font-mono tabular-nums">
                    {editTarget.priorNetBeforeAY >= 0
                      ? `+${formatIDR(editTarget.priorNetBeforeAY)}`
                      : formatIDR(editTarget.priorNetBeforeAY)}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-slate-900 pt-1.5 border-t border-slate-200">
                  <span>Pratinjau Saldo Awal 1 Jul {report.range.startYear}</span>
                  <span className="font-mono tabular-nums text-[#0F3D73]">
                    {formatIDR(previewOpeningAY)}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] disabled:opacity-60 rounded-lg"
                >
                  {editSaving ? 'Menyimpan...' : 'Simpan Saldo Awal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
