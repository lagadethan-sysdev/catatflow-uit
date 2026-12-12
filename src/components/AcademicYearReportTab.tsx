import React, { useEffect, useMemo, useState } from 'react';
import { CurrencyInput } from './CurrencyInput';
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
const loadPdfReports = () => import('../utils/pdfReports');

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
      {/* Tumpuk sampai 1280px: di 1024px konten cuma ~704px, jadi baris berdampingan
          membuat teks pecah-pecah di kolom sempit. Di xl baru baris penuh. */}
      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <CalendarRange className="w-5 h-5 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
              Laporan Keuangan Tahun Ajaran {report.range.label} (Juli {report.range.startYear} – Juni{' '}
              {report.range.endYear})
            </h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed max-w-2xl">
              Periode pelaporan mengikuti kalender Tahun Ajaran sekolah (<strong>1 Juli – 30 Juni</strong>).
              Saldo akhir 30 Juni tahun ajaran sebelumnya terbawa menjadi{' '}
              <strong>Saldo Awal 1 Juli {report.range.startYear}</strong>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 sm:w-auto w-full">
          <label htmlFor="ay-report-select" className="text-xs font-semibold text-slate-600">
            Tahun Ajaran:
          </label>
          <select
            id="ay-report-select"
            value={selectedAY}
            onChange={(e) => setSelectedAY(e.target.value)}
            className="flex-1 min-w-[180px] xl:flex-none xl:min-w-0 px-3 py-1.5 text-xs font-mono font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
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
            onClick={async () =>
              (await loadPdfReports()).exportAcademicYearReportPDF(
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
          <p className="text-xl font-bold num-amount text-slate-900 mt-1.5">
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
          <p className="text-xl font-bold num-amount text-emerald-700 mt-1.5">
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
          <p className="text-xl font-bold num-amount text-red-700 mt-1.5">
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
          <p className="text-xl font-bold num-amount text-[#0F3D73] mt-1.5">
            {formatIDR(report.closingBalance)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Mutasi bersih:{' '}
            <span
              className={`num-amount font-semibold ${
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

        <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full min-w-[620px] text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3 whitespace-nowrap">Sumber Dana</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Saldo Basis</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Mutasi Pra-TA</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Awal 1 Jul</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Masuk TA</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Keluar TA</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Akhir TA</th>
                {canManageOpening && <th className="py-2.5 px-3 text-right whitespace-nowrap">Aksi</th>}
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
                  <td className="py-2.5 px-3 text-right num-amount text-slate-600 whitespace-nowrap">
                    {formatIDR(row.baseOpeningBalance)}
                  </td>
                  <td className="py-2.5 px-3 text-right num-amount text-slate-600 whitespace-nowrap">
                    {row.priorNetBeforeAY >= 0
                      ? `+${formatIDR(row.priorNetBeforeAY)}`
                      : formatIDR(row.priorNetBeforeAY)}
                  </td>
                  <td className="py-2.5 px-3 text-right num-amount font-semibold text-slate-900 whitespace-nowrap">
                    {formatIDR(row.openingBalanceAY)}
                  </td>
                  <td className="py-2.5 px-3 text-right num-amount text-emerald-700 whitespace-nowrap">
                    {formatIDR(row.incomeAY)}
                  </td>
                  <td className="py-2.5 px-3 text-right num-amount text-red-700 whitespace-nowrap">
                    {formatIDR(row.expenseAY)}
                  </td>
                  <td className="py-2.5 px-3 text-right num-amount font-bold text-slate-900 whitespace-nowrap">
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
                <td className="py-3 px-3 text-right num-amount text-slate-700 whitespace-nowrap">
                  {formatIDR(report.fundRows.reduce((s, r) => s + r.baseOpeningBalance, 0))}
                </td>
                <td className="py-3 px-3 text-right num-amount text-slate-700 whitespace-nowrap">
                  {formatIDR(report.fundRows.reduce((s, r) => s + r.priorNetBeforeAY, 0))}
                </td>
                <td className="py-3 px-3 text-right num-amount text-slate-900 whitespace-nowrap">
                  {formatIDR(report.openingBalance)}
                </td>
                <td className="py-3 px-3 text-right num-amount text-emerald-700 whitespace-nowrap">
                  {formatIDR(report.totalIncome)}
                </td>
                <td className="py-3 px-3 text-right num-amount text-red-700 whitespace-nowrap">
                  {formatIDR(report.totalExpense)}
                </td>
                <td className="py-3 px-3 text-right num-amount text-[#0F3D73] whitespace-nowrap">
                  {formatIDR(report.closingBalance)}
                </td>
                {canManageOpening && <td className="py-3 px-3" />}
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="sm:hidden space-y-2">
          {report.fundRows.map((row) => (
            <div key={row.fundId} className="rounded-lg border border-slate-200 bg-white p-3 space-y-1.5 min-w-0">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <p className="font-semibold text-xs text-slate-900 leading-snug">{row.fundName}</p>
                  <p className="text-[11px] text-slate-500">
                    {FUND_KIND_LABELS[row.kind]}{row.accountInfo ? ' · ' + row.accountInfo : ''}
                  </p>
                </div>
                <p className="num-amount text-sm font-bold text-slate-900 whitespace-nowrap">{formatIDR(row.closingBalanceAY)}</p>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <p className="text-slate-500 num-amount">Basis: <span className="text-slate-800 font-medium">{formatIDR(row.baseOpeningBalance)}</span></p>
                <p className="text-slate-500 num-amount">Pra-TA: <span className="text-slate-800 font-medium">{row.priorNetBeforeAY >= 0 ? '+' : ''}{formatIDR(row.priorNetBeforeAY)}</span></p>
                <p className="text-slate-500 num-amount">Awal 1 Jul: <span className="text-slate-800 font-medium">{formatIDR(row.openingBalanceAY)}</span></p>
                <p className="text-emerald-700 num-amount">Masuk: <span className="font-medium">{formatIDR(row.incomeAY)}</span></p>
                <p className="text-red-700 num-amount">Keluar: <span className="font-medium">{formatIDR(row.expenseAY)}</span></p>
              </div>
              {canManageOpening && row.fundId !== '__unassigned__' && (
                <button
                  type="button"
                  onClick={() => openEditOpening(row)}
                  className="w-full inline-flex items-center justify-center gap-1 px-3 py-2.5 text-xs font-semibold text-[#0F3D73] bg-slate-50 border border-slate-300 rounded-md min-h-[40px]"
                >
                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                  Ubah Saldo Awal
                </button>
              )}
            </div>
          ))}
          <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 min-w-0">
            <p className="text-[11px] font-bold text-slate-900">TOTAL SELURUH SUMBER DANA</p>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] mt-1">
              <p className="num-amount text-slate-600">Basis: {formatIDR(report.fundRows.reduce((s, r) => s + r.baseOpeningBalance, 0))}</p>
              <p className="num-amount text-slate-600">Pra-TA: {formatIDR(report.fundRows.reduce((s, r) => s + r.priorNetBeforeAY, 0))}</p>
              <p className="num-amount text-slate-900 font-medium">Awal 1 Jul: {formatIDR(report.openingBalance)}</p>
              <p className="num-amount text-emerald-700">Masuk: {formatIDR(report.totalIncome)}</p>
              <p className="num-amount text-red-700">Keluar: {formatIDR(report.totalExpense)}</p>
              <p className="num-amount text-[#0F3D73] font-bold">Akhir: {formatIDR(report.closingBalance)}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Table 2: 12-Month Jul–Jun Academic Year Ledger */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-slate-900">
            Rekapitulasi Arus Kas Bulanan Tahun Ajaran {report.range.label} (Juli – Juni)
          </h4>

        </div>

        <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full min-w-[540px] text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3 whitespace-nowrap">Bulan</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Trx</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Masuk</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Keluar</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Surplus / (Defisit)</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Saldo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              <tr className="bg-slate-50/90 font-semibold text-slate-800">
                <td className="py-2.5 px-3" colSpan={5}>
                  Saldo Awal Tahun Ajaran {report.range.label} (per 1 Juli {report.range.startYear})
                </td>
                <td className="py-2.5 px-3 text-right num-amount text-slate-900 whitespace-nowrap">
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
                    <td className="py-2.5 px-3 text-center num-amount text-slate-600">
                      {m.transactionCount}
                    </td>
                    <td className="py-2.5 px-3 text-right num-amount text-emerald-700 whitespace-nowrap">
                      {m.income > 0 ? formatIDR(m.income) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right num-amount text-red-700 whitespace-nowrap">
                      {m.expense > 0 ? formatIDR(m.expense) : '-'}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right num-amount font-medium whitespace-nowrap ${
                        m.net > 0 ? 'text-emerald-700' : m.net < 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                    >
                      {m.net > 0 ? `+${formatIDR(m.net)}` : m.net < 0 ? formatIDR(m.net) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right num-amount font-bold text-slate-900 whitespace-nowrap">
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
                <td className="py-3 px-3 text-center num-amount text-slate-800">
                  {totalTxCount}
                </td>
                <td className="py-3 px-3 text-right num-amount text-emerald-700 whitespace-nowrap">
                  {formatIDR(report.totalIncome)}
                </td>
                <td className="py-3 px-3 text-right num-amount text-red-700 whitespace-nowrap">
                  {formatIDR(report.totalExpense)}
                </td>
                <td
                  className={`py-3 px-3 text-right num-amount whitespace-nowrap ${
                    report.netMutation >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {report.netMutation >= 0
                    ? `+${formatIDR(report.netMutation)}`
                    : formatIDR(report.netMutation)}
                </td>
                <td className="py-3 px-3 text-right num-amount text-[#0F3D73] whitespace-nowrap">
                  {formatIDR(report.closingBalance)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="sm:hidden space-y-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 min-w-0">
            <p className="text-[11px] text-slate-600">Saldo Awal Tahun Ajaran {report.range.label} (per 1 Juli {report.range.startYear})</p>
            <p className="text-base num-amount font-bold text-slate-900 mt-0.5">{formatIDR(report.openingBalance)}</p>
          </div>
          {report.monthRows.map((m) => {
            const isSelected = m.periodMonth === selectedMonth;
            return (
              <div key={m.periodMonth} className={'rounded-lg border p-3 min-w-0 ' + (isSelected ? 'border-[#0F3D73]/40 bg-[#0F3D73]/5' : 'border-slate-200 bg-white')}>
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedMonth(m.periodMonth)}
                      className="font-semibold text-xs text-slate-900 hover:text-[#0F3D73] text-left"
                    >
                      {m.monthLabel}
                    </button>
                    {isSelected && <span className="text-[11px] font-semibold text-[#0F3D73]"> (Bulan Aktif)</span>}
                    <p className="text-[11px] text-slate-400 num-amount">{m.transactionCount} trx</p>
                  </div>
                  <p className="num-amount text-sm font-bold text-slate-900 whitespace-nowrap">{formatIDR(m.runningBalance)}</p>
                </div>
                <p className="text-[11px] mt-1.5">
                  <span className="text-emerald-700 num-amount">+{formatIDR(m.income)}</span>
                  <span className="text-slate-400"> · </span>
                  <span className="text-red-700 num-amount">-{formatIDR(m.expense)}</span>
                  <span className="text-slate-400"> · </span>
                  <span className={'num-amount font-semibold ' + (m.net > 0 ? 'text-emerald-700' : m.net < 0 ? 'text-red-700' : 'text-slate-400')}>
                    {m.net > 0 ? '+' : ''}{formatIDR(m.net)}
                  </span>
                </p>
              </div>
            );
          })}
          <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 min-w-0">
            <p className="text-[11px] font-bold text-slate-900">TOTAL MUTASI &amp; SALDO AKHIR TA {report.range.label}</p>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] mt-1">
              <p className="num-amount text-emerald-700">Masuk: {formatIDR(report.totalIncome)}</p>
              <p className="num-amount text-red-700">Keluar: {formatIDR(report.totalExpense)}</p>
              <p className="num-amount text-slate-800 font-medium">
                Mutasi: {report.netMutation >= 0 ? '+' : ''}{formatIDR(report.netMutation)}
              </p>
              <p className="num-amount text-[#0F3D73] font-bold">Akhir: {formatIDR(report.closingBalance)}</p>
            </div>
          </div>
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
                <CurrencyInput
                  id="ay-edit-opening"
                  required
                  value={editValue}
                  onValueChange={setEditValue}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                <div className="flex justify-between text-slate-600">
                  <span>Mutasi bersih sebelum 1 Jul {report.range.startYear}</span>
                  <span className="num-amount">
                    {editTarget.priorNetBeforeAY >= 0
                      ? `+${formatIDR(editTarget.priorNetBeforeAY)}`
                      : formatIDR(editTarget.priorNetBeforeAY)}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-slate-900 pt-1.5 border-t border-slate-200">
                  <span>Pratinjau Saldo Awal 1 Jul {report.range.startYear}</span>
                  <span className="num-amount text-[#0F3D73]">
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
