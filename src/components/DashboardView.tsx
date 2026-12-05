import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  Database,
  ShieldAlert,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useFinance } from '../context/FinanceContext';
import { FUND_KIND_LABELS } from '../types/finance';
import {
  buildAcademicYearTrend,
  buildSixMonthTrend,
  canVerifyBankTransfer,
  computeAcademicYearReport,
  computeFundBalances,
  computeMonthlyRecap,
  formatAcademicYearPeriod,
  formatDateID,
  formatIDR,
  formatMonthLabel,
  getRoutineDueReminders,
  getTodayISO,
  hasProofAttachment,
} from '../utils/financeRules';
import type { NavSection } from './Sidebar';

interface DashboardViewProps {
  onNavigate: (section: NavSection) => void;
}

export function DashboardView({ onNavigate }: DashboardViewProps) {
  const {
    mode,
    currentUser,
    selectedMonth,
    categories,
    fundSources,
    cadets,
    invoices,
    cashflows,
    bankStatements,
    budgets,
    cashAdvances,
    cadetCredits,
    clearances,
    seedCloudData,
    loadingData,
  } = useFinance();

  const todayIso = getTodayISO();
  const [chartScope, setChartScope] = useState<'tahun_ajaran' | 'enam_bulan'>('tahun_ajaran');

  const recap = useMemo(
    () => computeMonthlyRecap(cashflows, budgets, invoices, selectedMonth, fundSources),
    [cashflows, budgets, invoices, selectedMonth, fundSources]
  );

  const academicYearReport = useMemo(
    () => computeAcademicYearReport(cashflows, fundSources, selectedMonth, selectedMonth),
    [cashflows, fundSources, selectedMonth]
  );

  const ayFundMap = useMemo(
    () => new Map(academicYearReport.fundRows.map((row) => [row.fundId, row])),
    [academicYearReport.fundRows]
  );

  const fundBalances = useMemo(
    () => computeFundBalances(fundSources, cashflows, selectedMonth),
    [fundSources, cashflows, selectedMonth]
  );

  const chartData = useMemo(
    () =>
      chartScope === 'tahun_ajaran'
        ? buildAcademicYearTrend(cashflows, selectedMonth)
        : buildSixMonthTrend(cashflows, selectedMonth),
    [chartScope, cashflows, selectedMonth]
  );

  const reminders = useMemo(
    () => getRoutineDueReminders(categories, cashflows, invoices, todayIso, 10, cashAdvances),
    [categories, cashflows, invoices, todayIso, cashAdvances]
  );

  const titipanSummary = useMemo(() => {
    const byCadet = new Map<string, number>();
    for (const c of cadetCredits) {
      if (c.balance > 0) byCadet.set(c.cadetId, (byCadet.get(c.cadetId) ?? 0) + c.balance);
    }
    return { byCadet, cadetCount: byCadet.size, total: [...byCadet.values()].reduce((s, v) => s + v, 0) };
  }, [cadetCredits]);

  const clearanceSummary = useMemo(() => {
    let eligible = 0;
    let blocked = 0;
    for (const c of cadets) {
      const cl = clearances.get(c.id);
      if (cl && !cl.canTakeExam) blocked += 1;
      else eligible += 1;
    }
    return { eligible, blocked, total: cadets.length };
  }, [cadets, clearances]);

  const recentCashflows = useMemo(() => cashflows.slice(0, 6), [cashflows]);

  const complianceAlert = useMemo(() => {
    const monthTxs = cashflows.filter((tx) => tx.periodMonth === selectedMonth);
    const missingProofCount = monthTxs.filter((tx) => !hasProofAttachment(tx)).length;
    const missingTransferProofCount = monthTxs.filter((tx) => !canVerifyBankTransfer(tx).ok).length;
    const unmatchedBankStmtCount = bankStatements.filter(
      (st) => st.periodMonth === selectedMonth && !st.matchedCashflowId
    ).length;
    return { missingProofCount, missingTransferProofCount, unmatchedBankStmtCount };
  }, [cashflows, bankStatements, selectedMonth]);

  const isEmptyCloud = mode === 'cloud' && categories.length === 0 && cashflows.length === 0;

  return (
    <div className="space-y-8">
      {/* Empty Cloud Onboarding Prompt */}
      {isEmptyCloud && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Database className="w-5 h-5 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-slate-900">Basis Data Cloud Masih Kosong</h2>
              <p className="text-sm text-slate-600 mt-1">
                Admin Sistem dapat memuat master data awal (kelas, kategori keuangan sekolah mandiri, dan daftar taruna awal) ke Cloud Firestore agar Bendahara siap mencatat transaksi harian.
              </p>
            </div>
          </div>
          {currentUser?.role === 'admin' && (
            <button
              type="button"
              disabled={loadingData}
              onClick={() => void seedCloudData()}
              className="px-4 py-2.5 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Muat Master Data Awal
            </button>
          )}
        </section>
      )}

      {/* KPI Strip — Single-elevation 4-column summary */}
      <section aria-label="Ringkasan Keuangan Bulanan" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Saldo Total</p>
            <span className="text-[11px] font-semibold text-[#0F3D73] font-mono">
              TA {academicYearReport.range.label}
            </span>
          </div>
          <p className="text-2xl font-bold num-amount text-slate-900 mt-2">
            {formatIDR(recap.cumulativeBalance)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Saldo Awal 1 Jul {academicYearReport.range.startYear}:{' '}
            <span className="num-amount font-medium text-slate-700">
              {formatIDR(academicYearReport.openingBalance)}
            </span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Pemasukan · {formatMonthLabel(selectedMonth)}</p>
          <p className="text-2xl font-bold num-amount text-emerald-700 mt-2">
            {formatIDR(recap.monthIncome)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Serapan SPP & tagihan bulan ini {recap.collectionRatePercent}%
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Pengeluaran · {formatMonthLabel(selectedMonth)}</p>
          <p className="text-2xl font-bold num-amount text-red-700 mt-2">
            {formatIDR(recap.monthExpense)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Pagu belanja: <span className="num-amount">{formatIDR(recap.totalExpenseBudget)}</span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Tunggakan Taruna</p>
          <p className="text-2xl font-bold num-amount text-amber-700 mt-2">
            {formatIDR(recap.totalArrearsAllTime)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            {clearanceSummary.blocked} dari {clearanceSummary.total} taruna tertahan Ujian/PKL
          </p>
        </div>
      </section>

      {/* Saldo per Sumber Dana / Kantong Kas */}
      {fundBalances.length > 0 && (
        <section aria-label="Saldo per Sumber Dana / Kantong Kas" className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Saldo per Sumber Dana / Kantong Kas
              </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                Posisi saldo masing-masing pos dana, rekening bank, dan kas tunai ·{' '}
                {formatAcademicYearPeriod(selectedMonth)} (s.d. {formatMonthLabel(selectedMonth)})
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="text-slate-600">
                Saldo Awal 1 Jul {academicYearReport.range.startYear}:{' '}
                <strong className="num-amount text-slate-900">
                  {formatIDR(academicYearReport.openingBalance)}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => onNavigate(currentUser?.role === 'admin' ? 'settings' : 'cashflow')}
                className="font-semibold text-[#0F3D73] hover:underline whitespace-nowrap"
              >
                {currentUser?.role === 'admin' ? 'Kelola Sumber Dana' : 'Laporan TA (Jul–Jun)'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {fundBalances.map((fund) => {
              const ayFund = ayFundMap.get(fund.fundId);
              return (
                <div
                  key={fund.fundId}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        {FUND_KIND_LABELS[fund.kind]}
                      </p>
                      {!fund.active && (
                        <span className="text-[11px] font-medium text-slate-400 shrink-0">Nonaktif</span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-900 leading-snug mt-1">{fund.fundName}</p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate" title={fund.accountInfo || undefined}>
                      {fund.accountInfo || 'Pos dana sekolah mandiri'}
                    </p>
                    <p
                      className={`text-xl font-bold num-amount mt-3 ${
                        fund.currentBalance < 0 ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {formatIDR(fund.currentBalance)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1 num-amount">
                      Awal 1 Jul: {formatIDR(ayFund?.openingBalanceAY ?? fund.openingBalance)}
                    </p>
                  </div>

                  <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs num-amount">
                    <span className="text-emerald-700">+{formatIDR(fund.monthIncome)}</span>
                    <span className="text-red-700">-{formatIDR(fund.monthExpense)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* SPJ & Weekly Bank Reconciliation Alert Strip */}
      {(complianceAlert.missingProofCount > 0 || complianceAlert.unmatchedBankStmtCount > 0) && (
        <section
          aria-label="Status Kelengkapan Bukti SPJ dan Rekonsiliasi Bank"
          className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs text-amber-950 space-y-0.5">
              <p className="font-bold text-sm text-amber-950">
                Pemantauan Bukti SPJ &amp; Rekonsiliasi Bank · {formatMonthLabel(selectedMonth)}
              </p>
              <p className="leading-relaxed">
                {complianceAlert.missingProofCount > 0 && (
                  <>
                    <strong>{complianceAlert.missingProofCount} transaksi</strong> bertanda <em>Tanpa Bukti</em>{' '}
                    {complianceAlert.missingTransferProofCount > 0
                      ? `(${complianceAlert.missingTransferProofCount} transfer menunggu lampiran bukti)`
                      : ''}
                    {complianceAlert.unmatchedBankStmtCount > 0 ? ' · ' : ''}
                  </>
                )}
                {complianceAlert.unmatchedBankStmtCount > 0 && (
                  <>
                    <strong>{complianceAlert.unmatchedBankStmtCount} mutasi rekening koran</strong> belum dicocokkan
                    dengan Buku Pembantu Bank.
                  </>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('cashflow')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-950 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Periksa di Arus Kas &amp; Bank
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </section>
      )}

      {/* Main Analytics + Automatic Due-Date Reminders */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Academic Year (Jul–Jun) / 6-Month Cash Flow Chart */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {chartScope === 'tahun_ajaran'
                  ? `Arus Kas Tahun Ajaran ${academicYearReport.range.label} (Jul – Jun)`
                  : 'Tren Arus Kas 6 Bulan Terakhir'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {chartScope === 'tahun_ajaran'
                  ? `Periode 1 Juli ${academicYearReport.range.startYear} – 30 Juni ${academicYearReport.range.endYear} · Saldo Awal 1 Jul: ${formatIDR(academicYearReport.openingBalance)}`
                  : 'Perbandingan pemasukan dan pengeluaran sekolah · Rekap otomatis bulanan'}
              </p>
            </div>
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg shrink-0 w-fit">
              <button
                type="button"
                onClick={() => setChartScope('tahun_ajaran')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  chartScope === 'tahun_ajaran'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tahun Ajaran (Jul–Jun)
              </button>
              <button
                type="button"
                onClick={() => setChartScope('enam_bulan')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  chartScope === 'enam_bulan'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                6 Bulan
              </button>
            </div>
          </div>

          <div className="overflow-x-auto w-full pb-1 -mx-1 px-1">
            <div className="h-72 min-w-[600px] w-full min-h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={false}
                  tickLine={false}
                  interval={0}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(val: number) => `${Math.round(val / 1000000)} jt`}
                />
                <Tooltip
                  formatter={(value) => formatIDR(Number(value ?? 0))}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="pemasukan" name="Pemasukan" fill="#0F3D73" radius={[4, 4, 0, 0]} />
                <Bar dataKey="pengeluaran" name="Pengeluaran" fill="#B91C1C" radius={[4, 4, 0, 0]} />
              </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 mt-4 pt-4 border-t border-slate-100 text-xs text-slate-600">
            <div className="flex items-center gap-6">
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 rounded-sm bg-[#0F3D73]" aria-hidden="true" />
                Pemasukan Sekolah
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 rounded-sm bg-[#B91C1C]" aria-hidden="true" />
                Pengeluaran Sekolah
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cashflow')}
              className="font-semibold text-[#0F3D73] hover:underline whitespace-nowrap"
            >
              Buka Rekap TA {academicYearReport.range.label}
            </button>
          </div>
        </div>

        {/* Saldo Titipan Widget (liabilitas: uang wali belum terpakai) */}
        {titipanSummary.cadetCount > 0 && (
          <section className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-amber-950">
              <p className="font-bold text-sm text-amber-950">
                Saldo Titipan — {titipanSummary.cadetCount} taruna · {formatIDR(titipanSummary.total)}
              </p>
              <p className="leading-relaxed">Uang titipan wali yang belum terpakai; ini liabilitas sekolah (bukan pemasukan). Dipakai otomatis saat invoice baru terbit.</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cadets')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-950 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Lihat Saldo Titipan
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </section>
        )}

        {/* Automatic Due-Date Reminders Panel */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-900">Pengingat Jatuh Tempo Otomatis</h2>
            </div>
            <span className="text-xs num-amount text-slate-500">
              {reminders.length} tagihan
            </span>
          </div>

          <p className="text-xs text-slate-500 mb-4">
            Memantau tagihan rutin sekolah (BPJS, honor, utilitas), panjar kegiatan yang belum LPJ, dan iuran taruna yang mendekati atau melewati jatuh tempo.
          </p>

          {reminders.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-slate-500">
              <CheckCircle2 className="w-8 h-8 text-emerald-700 mb-2" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-800">Semua tagihan rutin terkendali</p>
              <p className="text-xs text-slate-500 mt-1">Tidak ada tagihan jatuh tempo dalam 10 hari ke depan.</p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 flex-1 overflow-y-auto max-h-80">
              {reminders.slice(0, 7).map((item) => (
                <li key={item.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      {item.severity === 'terlambat' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-red-700 shrink-0" aria-hidden="true" />
                      ) : (
                        <BellRing className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                      )}
                      <span className={item.severity === 'terlambat' ? 'text-red-700' : 'text-amber-700'}>
                        {item.severity === 'terlambat' ? 'Lewat Jatuh Tempo' : 'Mendekati Jatuh Tempo'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-slate-500 font-normal">
                        {item.kind === 'rutin_sekolah'
                          ? 'Rutin Sekolah'
                          : item.kind === 'panjar_kegiatan'
                            ? 'Panjar Belum LPJ'
                            : 'Iuran Taruna'}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 mt-0.5 truncate">{item.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{item.subtitle}</p>
                    {item.cadetId && (titipanSummary.byCadet.get(item.cadetId) ?? 0) > 0 && (
                      <p className="mt-1">
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-semibold">
                          Titipan tersedia {formatIDR(titipanSummary.byCadet.get(item.cadetId) ?? 0)} — pakai sebelum tagih
                        </span>
                      </p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm num-amount font-semibold text-slate-900">
                      {formatIDR(item.amount)}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate(
                          item.kind === 'rutin_sekolah'
                            ? 'cashflow'
                            : item.kind === 'panjar_kegiatan'
                              ? 'advances'
                              : 'cadets'
                        )
                      }
                      className="text-xs font-medium text-[#0F3D73] hover:underline mt-1 inline-flex items-center gap-0.5 whitespace-nowrap"
                    >
                      Tindak lanjuti
                      <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Bottom Split: Academic Clearance Policy Enforcement + Latest Cashflows */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Strict Clearance Gatekeeping Panel */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="text-base font-bold text-slate-900">Kebijakan Kelayakan Akademik</h2>
            <button
              type="button"
              onClick={() => onNavigate('cadets')}
              className="text-xs font-semibold text-[#0F3D73] hover:underline whitespace-nowrap"
            >
              Lihat Semua Taruna
            </button>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed mb-5">
            Taruna wajib melunasi seluruh tagihan (dapat dicicil bertahap hingga lunas) sebelum mengikuti{' '}
            <strong className="font-semibold text-slate-900">Ujian Semester</strong>, melaksanakan{' '}
            <strong className="font-semibold text-slate-900">PKL di Kapal</strong>, atau mengurus{' '}
            <strong className="font-semibold text-slate-900">Pindah Sekolah</strong>.
          </p>

          <div className="grid grid-cols-2 gap-4 py-4 border-y border-slate-100 mb-4">
            <div>
              <p className="text-xs text-slate-500">Memenuhi Syarat (Lunas)</p>
              <p className="text-2xl font-bold num-amount text-emerald-700 mt-1">
                {clearanceSummary.eligible} Taruna
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Tertahan (Ada Tunggakan)</p>
              <p className="text-2xl font-bold num-amount text-red-700 mt-1">
                {clearanceSummary.blocked} Taruna
              </p>
            </div>
          </div>

          <ul className="divide-y divide-slate-100">
            {cadets
              .filter((c) => !(clearances.get(c.id)?.canTakeExam ?? true))
              .slice(0, 4)
              .map((cadet) => {
                const cl = clearances.get(cadet.id);
                return (
                  <li key={cadet.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{cadet.fullName}</p>
                      <p className="text-xs text-slate-500">
                        {cadet.className} · {cl?.unpaidInvoiceCount ?? 0} tagihan belum lunas
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="num-amount font-semibold text-red-700">
                        {formatIDR(cl?.totalArrears ?? 0)}
                      </p>
                      <p className="text-xs text-red-700 inline-flex items-center gap-1">
                        <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                        Tertahan Ujian/PKL
                      </p>
                    </div>
                  </li>
                );
              })}
            {clearanceSummary.blocked === 0 && (
              <li className="py-4 text-sm text-emerald-700 font-medium">
                Seluruh taruna saat ini bebas tunggakan dan memenuhi syarat akademik.
              </li>
            )}
          </ul>
        </div>

        {/* Recent Cashflow Ledger */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Transaksi Arus Kas Terbaru</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Tercatat real-time dan terverifikasi integritas SHA-256
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cashflow')}
              className="text-xs font-semibold text-[#0F3D73] hover:underline whitespace-nowrap"
            >
              Buka Buku Kas
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 pr-3">Tanggal</th>
                  <th className="py-2.5 px-3">Kategori & Uraian</th>
                  <th className="py-2.5 px-3">Jenis</th>
                  <th className="py-2.5 pl-3 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {recentCashflows.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3 text-xs text-slate-600 whitespace-nowrap num-amount">
                      {formatDateID(tx.date)}
                    </td>
                    <td className="py-2.5 px-3 max-w-[215px]">
                      <p className="font-medium text-slate-900 truncate">{tx.categoryName}</p>
                      <p className="text-xs text-slate-500 truncate">{tx.description}</p>
                    </td>
                    <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                      <span className={tx.type === 'pemasukan' ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                        {tx.type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}
                      </span>
                    </td>
                    <td
                      className={`py-2.5 pl-3 text-right num-amount font-semibold whitespace-nowrap ${
                        tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {tx.type === 'pemasukan' ? '+' : '-'}
                      {formatIDR(tx.amount)}
                    </td>
                  </tr>
                ))}
                {recentCashflows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-sm text-slate-500">
                      Belum ada transaksi arus kas tercatat.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
