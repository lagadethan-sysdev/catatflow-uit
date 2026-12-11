import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BellRing,
  CheckCircle2,
  Database,
  Landmark,
  ShieldAlert,
  Wallet,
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
  formatDateID,
  formatIDR,
  formatMonthLabel,
  getRoutineDueReminders,
  getTodayISO,
  hasProofAttachment,
} from '../utils/financeRules';
import { getLabelInterval, pickTickLabels } from '../utils/chartTicks';
import type { NavSection } from './Sidebar';

/**
 * Lebar label sumbu terlebar, diukur memakai font yang sedang dipakai halaman.
 * Canvas dipakai karena hanya ia yang bisa mengukur teks tanpa merender.
 */
function ukurLebarLabel(labels: string[]): number {
  if (labels.length === 0) return 0;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return 0;
  ctx.font = `11px ${getComputedStyle(document.body).fontFamily}`;
  const terlebar = Math.max(...labels.map((label) => ctx.measureText(label).width));
  return Math.ceil(terlebar + 6); // jarak aman antar label
}

/**
 * Aksi pada baris pengingat dinamai menurut halaman tujuannya, memakai kata yang sama
 * dengan menu samping, supaya satu tujuan tidak punya dua nama berbeda.
 */
const REMINDER_ACTION: Record<
  'rutin_sekolah' | 'iuran_taruna' | 'panjar_kegiatan',
  { section: NavSection; action: string; kind: string }
> = {
  rutin_sekolah: { section: 'cashflow', action: 'Buka Arus Kas', kind: 'Rutin Sekolah' },
  panjar_kegiatan: { section: 'advances', action: 'Buka Panjar', kind: 'Panjar Belum LPJ' },
  iuran_taruna: { section: 'cadets', action: 'Buka Iuran Taruna', kind: 'Iuran Taruna' },
};

interface DashboardViewProps {
  onNavigate: (section: NavSection) => void;
  /** Membuka Laporan TA (tab Tahun Ajaran di Arus Kas & BKU). */
  onBukaLaporanTA?: () => void;
}

export function DashboardView({ onNavigate, onBukaLaporanTA }: DashboardViewProps) {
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
  const [chartScope, setChartScope] = useState<'tahun_ajaran' | 'enam_bulan'>('enam_bulan');
  const [mobileTab, setMobileTab] = useState<'ringkasan' | 'pengingat' | 'transaksi'>('ringkasan');
  const [recentFilter, setRecentFilter] = useState<'semua' | 'pemasukan' | 'pengeluaran'>('semua');
  const [showAllBlocked, setShowAllBlocked] = useState(false);
  const [alertDismissed, setAlertDismissed] = useState(() => {
    try {
      return window.localStorage.getItem('sikeu-dashboard-compliance-dismissed') === getTodayISO();
    } catch {
      return false;
    }
  });

  // Layout mengikuti lebar area konten, bukan lebar layar. Di 1024px sidebar
  // memakan 256px sehingga area konten hanya ~700px; memakai titik putar layar
  // membuat kolom 7/5 terlalu sempit, teks pengingat terpotong, dan tabel
  // transaksi keluar dari kartunya.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [lebarKonten, setLebarKonten] = useState(0);

  useLayoutEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const ukur = () => setLebarKonten(node.clientWidth);
    ukur();
    const observer = new ResizeObserver(ukur);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const layout = lebarKonten >= 900 ? 'lebar' : lebarKonten >= 620 ? 'menengah' : 'ponsel';
  const isLebar = layout === 'lebar';
  const isPonsel = layout === 'ponsel';

  // Di ponsel satu tab ditampilkan satu waktu; di layar lebih lebar semua bagian
  // tampil bersamaan agar tidak ada isi yang tersembunyi di balik tab.
  const tampilRingkasan = !isPonsel || mobileTab === 'ringkasan';
  const tampilPengingat = !isPonsel || mobileTab === 'pengingat';
  const tampilTransaksi = !isPonsel || mobileTab === 'transaksi';

  const recap = useMemo(
    () => computeMonthlyRecap(cashflows, budgets, invoices, selectedMonth, fundSources),
    [cashflows, budgets, invoices, selectedMonth, fundSources]
  );

  const academicYearReport = useMemo(
    () => computeAcademicYearReport(cashflows, fundSources, selectedMonth, selectedMonth),
    [cashflows, fundSources, selectedMonth]
  );

  const fundBalances = useMemo(
    () => computeFundBalances(fundSources, cashflows, selectedMonth),
    [fundSources, cashflows, selectedMonth]
  );

  const sixMonthTrend = useMemo(
    () => buildSixMonthTrend(cashflows, selectedMonth),
    [cashflows, selectedMonth]
  );

  const chartData = useMemo(
    () =>
      chartScope === 'tahun_ajaran'
        ? buildAcademicYearTrend(cashflows, selectedMonth)
        : sixMonthTrend,
    [chartScope, cashflows, selectedMonth, sixMonthTrend]
  );

  const chartHasData = chartData.some((month) => month.pemasukan > 0 || month.pengeluaran > 0);

  // Lebar grafik diukur supaya jumlah label sumbu menyesuaikan layar: 12 bulan
  // tidak mungkin muat di ponsel tanpa saling menimpa.
  const chartAreaRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(0);

  useEffect(() => {
    const node = chartAreaRef.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      setChartWidth(entries[0]?.contentRect.width ?? 0);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Di kolom sempit, tahun pada label dibuang (sudah disebut di judul) supaya
  // tulisan "Jul 26" tidak saling menimpa; tooltip tetap menampilkan bulan penuh.
  // Tahun pada label hanya dibuang bila label penuh memang tidak muat.
  //
  // Lebar label diukur dari font yang benar-benar dipakai (Plus Jakarta Sans
  // lebih lebar dari font sebelumnya), jadi keputusan label tidak lagi
  // bergantung pada angka tetap yang bisa basi.
  const lebarPlot = Math.max(0, chartWidth - 44); // dikurangi sumbu Y dan margin
  const slotPenuh = useMemo(
    () => ukurLebarLabel(chartData.map((point) => point.label)) || 38,
    [chartData]
  );
  const slotPadat = useMemo(
    () => ukurLebarLabel(chartData.map((point) => point.label.split(' ')[0])) || 30,
    [chartData]
  );

  const chartLabelsCompact = lebarPlot > 0 && getLabelInterval(chartData.length, lebarPlot, slotPenuh) > 0;
  const chartSeries = useMemo(
    () =>
      chartLabelsCompact
        ? chartData.map((point) => ({ ...point, label: point.label.split(' ')[0] }))
        : chartData,
    [chartData, chartLabelsCompact]
  );
  const labelInterval = getLabelInterval(
    chartData.length,
    lebarPlot,
    chartLabelsCompact ? slotPadat : slotPenuh
  );
  const tickLabels = useMemo(
    () => pickTickLabels(chartSeries.map((point) => point.label), labelInterval + 1),
    [chartSeries, labelInterval]
  );
  const currentTrend = sixMonthTrend[sixMonthTrend.length - 1];
  const previousTrend = sixMonthTrend[sixMonthTrend.length - 2];
  const previousBalance = recap.cumulativeBalance - recap.monthNet;
  const balanceTrendPercent = previousBalance > 0
    ? ((recap.cumulativeBalance - previousBalance) / previousBalance) * 100
    : null;
  const expenseTrendPercent = previousTrend && previousTrend.pengeluaran > 0 && currentTrend
    ? ((currentTrend.pengeluaran - previousTrend.pengeluaran) / previousTrend.pengeluaran) * 100
    : null;
  const expenseSparklinePoints = sixMonthTrend.map((month, index) => {
    const maxExpense = Math.max(1, ...sixMonthTrend.map((point) => point.pengeluaran));
    const x = sixMonthTrend.length > 1 ? (index / (sixMonthTrend.length - 1)) * 120 : 60;
    const y = 28 - (month.pengeluaran / maxExpense) * 24;
    return `${x},${y}`;
  }).join(' ');

  const reminders = useMemo(
    () => getRoutineDueReminders(categories, cashflows, invoices, todayIso, 10, cashAdvances),
    [categories, cashflows, invoices, todayIso, cashAdvances]
  );
  const overdueReminders = reminders.filter((item) => item.severity === 'terlambat');
  const upcomingReminders = reminders.filter((item) => item.severity !== 'terlambat');
  const reminderTotal = reminders.reduce((sum, item) => sum + item.amount, 0);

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

  const recentCashflows = useMemo(
    () => cashflows.filter((tx) => recentFilter === 'semua' || tx.type === recentFilter).slice(0, 6),
    [cashflows, recentFilter]
  );

  const blockedCadets = useMemo(
    () => cadets
      .map((cadet) => ({ cadet, clearance: clearances.get(cadet.id) }))
      .filter((row) => row.clearance && !row.clearance.canTakeExam)
      .sort((a, b) => (b.clearance?.totalArrears ?? 0) - (a.clearance?.totalArrears ?? 0)),
    [cadets, clearances]
  );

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
  const formatTrendPercent = (value: number | null) => value === null
    ? 'Belum ada pembanding bulan lalu'
    : `${value >= 0 ? 'Naik' : 'Turun'} ${Math.abs(value).toFixed(1)}% vs bulan lalu`;
  const dismissComplianceAlert = () => {
    try {
      window.localStorage.setItem('sikeu-dashboard-compliance-dismissed', todayIso);
    } catch {
      // Abaikan jika penyimpanan browser tidak tersedia; banner tetap bisa ditutup sementara.
    }
    setAlertDismissed(true);
  };

  return (
    <div className="space-y-8" ref={rootRef}>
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
              className="inline-flex items-center min-h-[44px] px-4 py-2.5 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Muat Master Data Awal
            </button>
          )}
        </section>
      )}

      {/* Pemantauan kepatuhan ditempatkan paling atas agar risiko langsung terlihat. */}
      {(complianceAlert.missingProofCount > 0 || complianceAlert.unmatchedBankStmtCount > 0) && !alertDismissed && (
        <section
          aria-label="Status Kelengkapan Bukti SPJ dan Rekonsiliasi Bank"
          className="bg-amber-50 border border-amber-200 border-l-4 border-l-amber-600 rounded-lg px-4 py-3 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs text-slate-800 space-y-0.5 min-w-0">
              <p className="font-bold text-sm text-slate-900">
                Pemantauan SPJ &amp; Rekonsiliasi · {formatMonthLabel(selectedMonth)}
              </p>
              <p className="leading-relaxed">
                {complianceAlert.missingProofCount} transaksi tanpa bukti{complianceAlert.missingTransferProofCount > 0 ? ` (${complianceAlert.missingTransferProofCount} transfer menunggu bukti)` : ''} · {complianceAlert.unmatchedBankStmtCount} mutasi belum dicocokkan
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={dismissComplianceAlert}
              className="inline-flex items-center min-h-[44px] px-2 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Sembunyikan hari ini
            </button>
            <button
              type="button"
              onClick={() => onNavigate('cashflow')}
              className="inline-flex items-center min-h-[44px] px-3.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg whitespace-nowrap"
            >
              Perbaiki Sekarang
            </button>
          </div>
        </section>
      )}

      {/* Tab bagian dashboard — di atas KPI agar terjangkau tanpa menggulir */}
      <nav aria-label="Bagian dashboard" className={`${isPonsel ? '' : 'hidden'} sticky top-16 z-20 -mx-4 px-4 py-2 bg-slate-50/95 backdrop-blur border-b border-slate-200`}>
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-lg">
          {([
            ['ringkasan', 'Ringkasan'],
            ['pengingat', 'Pengingat'],
            ['transaksi', 'Transaksi'],
          ] as const).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              aria-pressed={mobileTab === tab}
              onClick={() => setMobileTab(tab)}
              className={`relative min-h-[44px] rounded-md px-2 text-xs font-semibold ${mobileTab === tab ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              {label}
              {tab === 'pengingat' && reminders.some((item) => item.severity === 'terlambat') && <span aria-label="Ada pengingat terlambat" className="absolute right-2 top-2 w-2 h-2 rounded-full bg-red-600" />}
            </button>
          ))}
        </div>
      </nav>

      {/* KPI Strip — urutan risiko, tunggakan, pemasukan, pengeluaran */}
      <section aria-label="Ringkasan Keuangan Bulanan" className={`grid gap-4 ${isLebar ? 'grid-cols-4' : isPonsel ? 'grid-cols-1' : 'grid-cols-2'}`}>
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <p className="text-xs font-medium text-slate-500">Saldo Total</p>
            <span className="text-[11px] font-semibold text-[#0F3D73] whitespace-nowrap">TA {academicYearReport.range.label}</span>
          </div>
          <p className="text-lg xl:text-2xl font-bold num-amount text-slate-900 mt-2">
            {formatIDR(recap.cumulativeBalance)}
          </p>
          <p className={`text-xs mt-2 ${balanceTrendPercent === null ? 'text-slate-500' : balanceTrendPercent >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
            {formatTrendPercent(balanceTrendPercent)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('cadets')}
          className={`text-left bg-white rounded-lg p-4 sm:p-5 border min-h-[44px] ${
            recap.totalArrearsAllTime > 0 ? 'border-red-200 border-l-4 border-l-red-600' : 'border-slate-200'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Total Tunggakan Taruna</p>
          <p className={`text-lg xl:text-2xl font-bold num-amount mt-2 ${recap.totalArrearsAllTime > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
            {formatIDR(recap.totalArrearsAllTime)}
          </p>
          <p className="text-xs text-slate-600 mt-2">{clearanceSummary.blocked} taruna menunggak</p>
        </button>

        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Pemasukan bulan ini</p>
          <p className="text-lg xl:text-2xl font-bold num-amount text-emerald-700 mt-2">{formatIDR(recap.monthIncome)}</p>
          <div className="flex items-center justify-between gap-2 mt-3 text-xs">
            <span className="text-slate-600">Serapan SPP &amp; tagihan</span>
            <span className={`num-amount font-semibold ${recap.collectionRatePercent < 70 ? 'text-red-700' : recap.collectionRatePercent < 85 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {recap.collectionRatePercent}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Serapan SPP dan tagihan bulan ini"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, recap.collectionRatePercent)}
            className="h-2 rounded-full bg-slate-100 mt-1.5 overflow-hidden"
          >
            <div className={`h-full rounded-full transition-[width] ${recap.collectionRatePercent < 70 ? 'bg-red-600' : recap.collectionRatePercent < 85 ? 'bg-amber-600' : 'bg-green-600'}`} style={{ width: `${Math.min(100, Math.max(0, recap.collectionRatePercent))}%` }} />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Pengeluaran bulan ini</p>
          <p className="text-lg xl:text-2xl font-bold num-amount text-slate-700 mt-2">{formatIDR(recap.monthExpense)}</p>
          <svg viewBox="0 0 120 32" preserveAspectRatio="none" role="img" aria-label="Tren pengeluaran enam bulan terakhir" className="w-full h-7 mt-2 shrink-0">
            <polyline points={expenseSparklinePoints} fill="none" stroke="#475569" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <p className={`text-xs mt-2 ${expenseTrendPercent === null ? 'text-slate-500' : expenseTrendPercent > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {expenseTrendPercent === null ? 'Belum ada pembanding bulan lalu' : `${expenseTrendPercent > 0 ? 'Naik' : 'Turun'} ${Math.abs(expenseTrendPercent).toFixed(1)}% vs bulan lalu`}
          </p>
        </div>
      </section>

      {/* Saldo per Sumber Dana / Kantong Kas */}
      {fundBalances.length > 0 && (
        <section aria-label="Saldo per Sumber Dana / Kantong Kas" className={`space-y-3 ${tampilRingkasan ? '' : 'hidden'}`}>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Saldo per Sumber Dana / Kantong Kas
              </h2>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <button
                type="button"
                onClick={() => (onBukaLaporanTA ? onBukaLaporanTA() : onNavigate('cashflow'))}
                className="inline-flex items-center min-h-[44px] py-2 font-semibold text-[#0F3D73] hover:underline whitespace-nowrap"
              >
                Laporan Tahun Ajaran
              </button>
            </div>
          </div>

          <div className={`${isPonsel ? 'flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2' : 'grid grid-cols-2 gap-4'}`}>
            {fundBalances.map((fund) => {
              const Icon = fund.kind === 'rekening_bank' ? Landmark : fund.kind === 'kas_tunai' ? Wallet : Banknote;
              const balanceTone = fund.currentBalance < 0 ? 'border-l-red-600' : 'border-l-slate-300';
              return (
                <button
                  key={fund.fundId}
                  type="button"
                  onClick={() => onNavigate('cashflow')}
                  className={`text-left bg-white border border-slate-200 border-l-4 ${balanceTone} rounded-xl p-4 sm:p-5 flex ${isPonsel ? 'min-w-[260px] snap-start' : 'min-w-0'} flex-col justify-between shadow-[0_1px_2px_rgba(15,23,42,0.04)]`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-500">{FUND_KIND_LABELS[fund.kind]}{!fund.active ? ' · Nonaktif' : ''}</p>
                      <p className="text-sm font-bold text-slate-900 leading-snug mt-1">{fund.fundName}</p>
                      {fund.accountInfo && <p className="text-xs text-slate-500 mt-0.5 truncate" title={fund.accountInfo}>{fund.accountInfo}</p>}
                    </div>
                    <Icon className="w-7 h-7 text-[#0F3D73] shrink-0" aria-hidden="true" />
                  </div>
                  <p className={`text-xl font-bold num-amount mt-4 ${fund.currentBalance < 0 ? 'text-red-700' : 'text-slate-900'}`}>
                    {formatIDR(fund.currentBalance)}
                  </p>
                  <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="inline-flex rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 num-amount">+{formatIDR(fund.monthIncome)}</span>
                    <span className="inline-flex rounded-full bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 num-amount">-{formatIDR(fund.monthExpense)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Ringkasan arus kas dan daftar pengingat */}
      <section className={`grid gap-6 items-start ${isLebar ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        {/* Tren arus kas */}
        <div className={`${isLebar ? 'lg:col-span-7' : ''} bg-white border border-slate-200 rounded-xl p-4 sm:p-6 flex flex-col ${tampilRingkasan ? 'flex' : 'hidden'}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 leading-snug">
                {chartScope === 'tahun_ajaran' ? `Arus Kas Tahun Ajaran ${academicYearReport.range.label}` : 'Tren Arus Kas 6 Bulan Terakhir'}
              </h2>
              <div className="flex items-center gap-4 mt-2 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-700" aria-hidden="true" />Pemasukan</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-slate-600" aria-hidden="true" />Pengeluaran</span>
              </div>
            </div>
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg shrink-0 w-fit">
              <button
                type="button"
                onClick={() => setChartScope('enam_bulan')}
                className={`inline-flex items-center min-h-[44px] px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  chartScope === 'enam_bulan'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                6 Bulan Terakhir
              </button>
              <button
                type="button"
                onClick={() => setChartScope('tahun_ajaran')}
                className={`inline-flex items-center min-h-[44px] px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  chartScope === 'tahun_ajaran'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tahun Ajaran
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 min-w-0" ref={chartAreaRef}>
            {tampilRingkasan ? !chartHasData ? (
              <div className="h-[230px] sm:h-[300px] flex items-center justify-center text-sm text-slate-500 text-center">
                Belum ada data arus kas untuk periode ini.
              </div>
            ) : (
              <div className="h-[230px] sm:h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartSeries} margin={{ top: 8, right: 8, left: 4, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#475569' }}
                      axisLine={false}
                      tickLine={false}
                      ticks={tickLabels}
                      interval={0}
                    />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(val: number) => `${Math.round(val / 1000000)} jt`} />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload?.length) return null;
                        const income = Number(payload.find((entry) => entry.dataKey === 'pemasukan')?.value ?? 0);
                        const expense = Number(payload.find((entry) => entry.dataKey === 'pengeluaran')?.value ?? 0);
                        const net = income - expense;
                        return (
                          <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm text-xs">
                            <p className="font-semibold text-slate-900 mb-1">{label}</p>
                            <p className="text-emerald-700">Pemasukan: {formatIDR(income)}</p>
                            <p className="text-slate-700">Pengeluaran: {formatIDR(expense)}</p>
                            <p className={`mt-1 font-semibold ${net >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>Selisih: {net < 0 ? '-' : '+'}{formatIDR(Math.abs(net))}</p>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="pemasukan" name="Pemasukan" fill="#047857" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="pengeluaran" name="Pengeluaran" fill="#475569" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : null}
          </div>
        </div>

        {/* Pengingat dikelompokkan menurut urgensi dan tetap mudah dijangkau. */}
        <div className={`${isLebar ? 'lg:col-span-5 lg:sticky lg:top-20' : ''} bg-white rounded-xl p-4 sm:p-6 flex flex-col border ${tampilPengingat ? 'flex' : 'hidden'} ${
          overdueReminders.length > 0 ? 'border-red-200 border-l-4 border-l-red-600' : reminders.length > 0 ? 'border-amber-200 border-l-4 border-l-amber-500' : 'border-slate-200'
        }`}>
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 leading-snug">Pengingat Jatuh Tempo</h2>
              <p className="text-xs text-slate-500 mt-1">Total nominal {formatIDR(reminderTotal)}</p>
            </div>
            <span className={`text-xs num-amount font-semibold px-2 py-1 rounded-full whitespace-nowrap shrink-0 ${reminders.length > 0 ? 'text-amber-800 bg-amber-100' : 'text-slate-500 bg-slate-100'}`}>
              {reminders.length} tagihan
            </span>
          </div>
          {reminders.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-slate-500">
              <CheckCircle2 className="w-8 h-8 text-emerald-700 mb-2" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-800">Semua tagihan rutin terkendali</p>
              <p className="text-xs text-slate-500 mt-1">Tidak ada tagihan jatuh tempo dalam 10 hari ke depan.</p>
            </div>
          ) : (
            <div className="space-y-4 max-h-[420px] overflow-y-auto pr-1">
              {([['Lewat Jatuh Tempo', overdueReminders], ['Mendekati Jatuh Tempo', upcomingReminders]] as const).map(([group, items]) => items.length > 0 && (
                <section key={group} aria-label={group}>
                  <h3 className={`sticky top-0 py-1 text-xs font-bold ${group === 'Lewat Jatuh Tempo' ? 'text-red-700 bg-white' : 'text-amber-700 bg-white'}`}>{group}</h3>
                  <ul className="divide-y divide-slate-100">
                    {items.slice(0, 7).map((item) => (
                      <li key={item.id} className="py-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-semibold">
                              {item.severity === 'terlambat' ? <AlertTriangle className="w-3.5 h-3.5 text-red-700 shrink-0" aria-hidden="true" /> : <BellRing className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />}
                              <span className={item.severity === 'terlambat' ? 'text-red-700' : 'text-amber-700'}>{item.daysDiff < 0 ? `Terlambat ${Math.abs(item.daysDiff)} hari` : item.daysDiff === 0 ? 'Jatuh tempo hari ini' : item.daysDiff === 1 ? 'Besok' : `H-${item.daysDiff}`}</span>
                              <span className="text-slate-500 font-normal whitespace-nowrap">{REMINDER_ACTION[item.kind].kind}</span>
                            </div>
                            <p className="text-sm font-semibold text-slate-900 mt-0.5 truncate">{item.title}</p>
                            {/* Keterlambatan sudah tercermin di lencana kiri, jadi yang
                                ditampilkan di sini cukup tanggal jatuh tempo. */}
                            <p className="text-xs text-slate-500 mt-0.5">Jatuh tempo {formatDateID(item.dueDate)}</p>
                            {item.cadetId && (titipanSummary.byCadet.get(item.cadetId) ?? 0) > 0 && <p className="mt-1 text-[11px] font-semibold text-amber-800">Titipan tersedia {formatIDR(titipanSummary.byCadet.get(item.cadetId) ?? 0)}</p>}
                          </div>
                          <p className="text-sm num-amount font-semibold text-slate-900 text-right shrink-0">{formatIDR(item.amount)}</p>
                        </div>
                        <button type="button" onClick={() => onNavigate(REMINDER_ACTION[item.kind].section)} className="mt-1 text-xs font-medium text-[#0F3D73] hover:underline inline-flex items-center min-h-[40px] py-2 whitespace-nowrap">
                          {item.kind === 'iuran_taruna' ? 'Catat Bayar' : REMINDER_ACTION[item.kind].action}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Saldo Titipan Widget (liabilitas: uang wali belum terpakai) */}
      {titipanSummary.cadetCount > 0 && (
        <section className={`bg-amber-50 border border-amber-300 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${tampilPengingat ? 'flex' : 'hidden'}`}>
          <div className="text-xs text-amber-950">
            <p className="font-bold text-sm text-amber-950">
              Saldo Titipan {formatIDR(titipanSummary.total)}
            </p>
            <p className="leading-relaxed">
              {titipanSummary.cadetCount} taruna · liabilitas sekolah, bukan pemasukan
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('cadets')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] text-xs font-semibold text-amber-950 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Lihat Saldo Titipan
          </button>
        </section>
      )}

      {/* Bottom Split: mutasi arus kas (laporan) dibaca lebih dulu, lalu dampak
          kebijakan kelayakan yang menyertainya. */}
      <section className={`grid gap-6 ${isLebar ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        {/* Strict Clearance Gatekeeping Panel */}
        <div className={`order-2 ${isLebar ? 'lg:col-span-5' : ''} bg-white rounded-xl p-4 sm:p-6 border ${tampilPengingat ? 'block' : 'hidden'} ${
          clearanceSummary.blocked > 0
            ? 'border-red-200 border-l-4 border-l-red-500'
            : 'border-slate-200'
        }`}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold text-slate-900 leading-snug">Kelayakan Akademik</h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed mb-5">
            {clearanceSummary.blocked > 0
              ? `${clearanceSummary.blocked} taruna tertahan: belum boleh ujian semester, PKL, atau pindah sekolah sampai tagihan lunas.`
              : 'Semua taruna bebas tunggakan dan boleh ujian semester, PKL, serta pindah sekolah.'}
          </p>

          <div className="grid grid-cols-2 gap-4 py-4 border-y border-slate-100 mb-4">
            <div className="col-span-2 flex items-center gap-3">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="Proporsi taruna tertahan" aria-valuemin={0} aria-valuemax={clearanceSummary.total || 1} aria-valuenow={clearanceSummary.blocked}>
                <div className="h-full rounded-full bg-red-600" style={{ width: `${clearanceSummary.total > 0 ? (clearanceSummary.blocked / clearanceSummary.total) * 100 : 0}%` }} />
              </div>
              <span className="text-xs font-semibold text-red-700 whitespace-nowrap">{clearanceSummary.blocked} / {clearanceSummary.total} tertahan</span>
            </div>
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
            {blockedCadets.slice(0, showAllBlocked ? undefined : 3).map(({ cadet, clearance }) => (
              <li key={cadet.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 truncate">{cadet.fullName}</p>
                  <p className="text-xs text-slate-500">{cadet.className} · {clearance?.unpaidInvoiceCount ?? 0} tagihan belum lunas</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="num-amount font-semibold text-red-700">{formatIDR(clearance?.totalArrears ?? 0)}</p>
                  <p className="text-xs text-red-700 inline-flex items-center gap-1"><ShieldAlert className="w-3 h-3" aria-hidden="true" />Tertahan Ujian/PKL</p>
                </div>
              </li>
            ))}
            {clearanceSummary.blocked === 0 && <li className="py-4 text-sm text-emerald-700 font-medium">Seluruh taruna saat ini bebas tunggakan dan memenuhi syarat akademik.</li>}
          </ul>
          {blockedCadets.length > 3 && (
            <button type="button" onClick={() => setShowAllBlocked((current) => !current)} className="mt-2 min-h-[44px] text-xs font-semibold text-[#0F3D73] hover:underline">
              {showAllBlocked ? 'Tampilkan Lebih Sedikit' : `Lihat Semua (${blockedCadets.length})`}
            </button>
          )}
        </div>

        {/* Recent Cashflow Ledger */}
        <div className={`order-1 ${isLebar ? 'lg:col-span-7' : ''} bg-white border border-slate-200 rounded-xl p-4 sm:p-6 ${tampilTransaksi ? 'block' : 'hidden'}`}>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
            <h2 className="text-base font-bold text-slate-900">Transaksi Arus Kas Terbaru</h2>
            <div role="group" aria-label="Filter transaksi terbaru" className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
              {(['semua', 'pemasukan', 'pengeluaran'] as const).map((filter) => (
                <button key={filter} type="button" aria-pressed={recentFilter === filter} onClick={() => setRecentFilter(filter)} className={`min-h-[40px] px-2.5 rounded-md text-[11px] font-semibold ${recentFilter === filter ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
                  {filter === 'semua' ? 'Semua' : filter === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            {/* Lebar kolom dikunci: di panel sempit kolom uraian sempat menimpa
                kolom nominal dan terpotong, sekarang teks dipangkas rapi. */}
            <table className="w-full min-w-[460px] table-fixed text-left border-collapse">
              <colgroup>
                <col className="w-[84px]" />
                <col />
                <col className="w-[92px]" />
                <col className="w-[118px]" />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 pr-3">Tanggal</th>
                  <th className="py-2.5 px-3">Kategori &amp; Uraian</th>
                  <th className="py-2.5 px-3">Jenis</th>
                  <th className="py-2.5 pl-3 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {recentCashflows.map((tx) => (
                  <tr key={tx.id} className={`hover:bg-slate-50/70 ${tx.type === 'pengeluaran' && tx.amount > 3000000 ? 'bg-red-50' : ''}`}>
                    <td className="py-2.5 pr-3 text-xs text-slate-600 whitespace-nowrap num-amount">
                      {formatDateID(tx.date)}
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-medium text-slate-900 truncate flex items-center gap-1.5">
                        {tx.type === 'pengeluaran' && tx.amount > 3000000 && <AlertTriangle className="w-3.5 h-3.5 text-red-700 shrink-0" aria-label="Pengeluaran besar" />}
                        {tx.categoryName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">{tx.description}</p>
                    </td>
                    <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                      <span className={tx.type === 'pemasukan' ? 'text-emerald-700 font-medium' : 'text-slate-600 font-medium'}>
                        {tx.type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}
                      </span>
                    </td>
                    <td
                      className={`py-2.5 pl-3 text-right num-amount font-semibold whitespace-nowrap ${
                        tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700'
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
                      {recentFilter === 'semua' ? 'Belum ada transaksi arus kas tercatat.' : `Tidak ada transaksi ${recentFilter} terbaru.`}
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
