import React, { useMemo, useState } from 'react';
import { CurrencyInput } from './CurrencyInput';
import {
  AlertTriangle,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  CalendarDeadlineCategory,
  CashAdvance,
  PaymentMethod,
} from '../types/finance';
import {
  addDaysISO,
  buildDeadlineCalendarItems,
  calculateAdvanceSettlement,
  canPerformAction,
  formatDateID,
  formatIDR,
  formatMonthLabel,
  getTodayISO,
  suggestFundSourceForCategory,
} from '../utils/financeRules';

const DEADLINE_CATEGORY_LABELS: Record<CalendarDeadlineCategory, string> = {
  setor_rutin: 'Setor / Bayar Rutin',
  panjar: 'LPJ Panjar Kegiatan',
  lapor_bulanan: 'Lapor Bulanan',
  tutup_buku: 'Tutup Buku & Rekonsiliasi',
  lainnya: 'Agenda Keuangan Lainnya',
};

export function AdvancesCalendarView() {
  const {
    currentUser,
    selectedMonth,
    categories,
    fundSources,
    cashflows,
    invoices,
    monthlyClosings,
    cashAdvances,
    calendarDeadlines,
    createCashAdvance,
    settleCashAdvance,
    addCalendarDeadline,
    toggleCalendarDeadline,
    deleteCalendarDeadline,
  } = useFinance();

  const canManage = currentUser ? canPerformAction(currentUser.role, 'record_cashflow') : false;
  const todayIso = getTodayISO();

  const [activeTab, setActiveTab] = useState<'panjar' | 'kalender'>('panjar');
  const [deadlineCategoryFilter, setDeadlineCategoryFilter] = useState<'semua' | CalendarDeadlineCategory>('semua');

  // Create Advance Modal state
  const [showNewAdvance, setShowNewAdvance] = useState(false);
  const [advActivity, setAdvActivity] = useState('');
  const [advRecipient, setAdvRecipient] = useState('');
  const [advCategoryId, setAdvCategoryId] = useState('');
  const [advFundId, setAdvFundId] = useState('');
  const [advMethod, setAdvMethod] = useState<PaymentMethod>('tunai');
  const [advDisburseDate, setAdvDisburseDate] = useState(todayIso);
  const [advDueDate, setAdvDueDate] = useState(todayIso);
  const [advAmount, setAdvAmount] = useState('');
  const [advNotes, setAdvNotes] = useState('');
  const [advError, setAdvError] = useState<string | null>(null);
  const [advSubmitting, setAdvSubmitting] = useState(false);

  // Settle LPJ Modal state
  const [settleTarget, setSettleTarget] = useState<CashAdvance | null>(null);
  const [lpjRealized, setLpjRealized] = useState('');
  const [lpjDate, setLpjDate] = useState(todayIso);
  const [lpjNotes, setLpjNotes] = useState('');
  const [lpjError, setLpjError] = useState<string | null>(null);
  const [lpjSubmitting, setLpjSubmitting] = useState(false);

  // Add Custom Deadline Modal state
  const [showNewDeadline, setShowNewDeadline] = useState(false);
  const [dlTitle, setDlTitle] = useState('');
  const [dlCategory, setDlCategory] = useState<CalendarDeadlineCategory>('lapor_bulanan');
  const [dlDueDate, setDlDueDate] = useState(`${selectedMonth}-25`);
  const [dlNotes, setDlNotes] = useState('');
  const [dlSubmitting, setDlSubmitting] = useState(false);

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.active && c.type === 'pengeluaran'),
    [categories]
  );
  const activeFunds = useMemo(() => fundSources.filter((f) => f.active), [fundSources]);

  const advanceSummary = useMemo(() => {
    let openCount = 0;
    let openTotal = 0;
    let overdueCount = 0;
    let settledCount = 0;
    let totalReturned = 0;

    for (const adv of cashAdvances) {
      if (adv.status === 'belum_dipertanggungjawabkan') {
        openCount += 1;
        openTotal += adv.advanceAmount;
        if (adv.dueDate < todayIso) overdueCount += 1;
      } else if (adv.status === 'selesai_lpj') {
        settledCount += 1;
        totalReturned += adv.returnAmount;
      }
    }
    return { openCount, openTotal, overdueCount, settledCount, totalReturned };
  }, [cashAdvances, todayIso]);

  const sortedAdvances = useMemo(() => {
    return [...cashAdvances].sort((a, b) => {
      const rank = (s: CashAdvance['status']) =>
        s === 'belum_dipertanggungjawabkan' ? 0 : s === 'selesai_lpj' ? 1 : 2;
      return rank(a.status) - rank(b.status) || a.dueDate.localeCompare(b.dueDate);
    });
  }, [cashAdvances]);

  const calendarItems = useMemo(
    () =>
      buildDeadlineCalendarItems({
        categories,
        cashflows,
        invoices,
        advances: cashAdvances,
        closings: monthlyClosings,
        customDeadlines: calendarDeadlines,
        periodMonth: selectedMonth,
        todayIso,
      }),
    [categories, cashflows, invoices, cashAdvances, monthlyClosings, calendarDeadlines, selectedMonth, todayIso]
  );

  const filteredCalendarItems = useMemo(() => {
    if (deadlineCategoryFilter === 'semua') return calendarItems;
    return calendarItems.filter((item) => item.category === deadlineCategoryFilter);
  }, [calendarItems, deadlineCategoryFilter]);

  const calendarStats = useMemo(() => {
    const total = calendarItems.length;
    const completed = calendarItems.filter((i) => i.completed).length;
    const overdue = calendarItems.filter((i) => !i.completed && i.daysDiff < 0).length;
    const pending = total - completed;
    return { total, completed, pending, overdue };
  }, [calendarItems]);

  const openCreateAdvanceModal = () => {
    const defaultCat = expenseCategories.find((c) => c.id === 'cat-kapal') ?? expenseCategories[0];
    const catId = defaultCat?.id ?? '';
    setAdvActivity('');
    setAdvRecipient('');
    setAdvCategoryId(catId);
    setAdvFundId(suggestFundSourceForCategory(catId, fundSources));
    setAdvMethod('tunai');
    setAdvDisburseDate(todayIso);
    // Default LPJ due date = 10 days from today (Asia/Makassar)
    setAdvDueDate(addDaysISO(todayIso, 10));
    setAdvAmount('');
    setAdvNotes('');
    setAdvError(null);
    setShowNewAdvance(true);
  };

  const handleCreateAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdvError(null);
    const amountNum = Number(advAmount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setAdvError('Nominal panjar wajib lebih besar dari Rp 0.');
      return;
    }
    setAdvSubmitting(true);
    try {
      const ok = await createCashAdvance({
        activityName: advActivity,
        recipientName: advRecipient,
        categoryId: advCategoryId,
        fundSourceId: advFundId,
        disbursementDate: advDisburseDate,
        dueDate: advDueDate,
        advanceAmount: amountNum,
        paymentMethod: advMethod,
        notes: advNotes,
      });
      if (ok) {
        setShowNewAdvance(false);
      }
    } finally {
      setAdvSubmitting(false);
    }
  };

  const openSettleModal = (adv: CashAdvance) => {
    setSettleTarget(adv);
    setLpjRealized(String(adv.advanceAmount));
    setLpjDate(todayIso);
    setLpjNotes('');
    setLpjError(null);
  };

  const lpjPreview = useMemo(() => {
    if (!settleTarget) return null;
    return calculateAdvanceSettlement(settleTarget.advanceAmount, Number(lpjRealized));
  }, [settleTarget, lpjRealized]);

  const handleSettleAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget) return;
    setLpjError(null);
    const realizedNum = Number(lpjRealized);
    if (!Number.isFinite(realizedNum) || realizedNum < 0) {
      setLpjError('Nominal realisasi nota tidak boleh negatif.');
      return;
    }
    if (lpjNotes.trim().length < 3) {
      setLpjError('Isi nomor nota / rincian pertanggungjawaban LPJ minimal 3 karakter.');
      return;
    }
    setLpjSubmitting(true);
    try {
      const ok = await settleCashAdvance(settleTarget.id, {
        realizedAmount: realizedNum,
        settlementDate: lpjDate,
        settlementNotes: lpjNotes.trim(),
      });
      if (ok) {
        setSettleTarget(null);
      }
    } finally {
      setLpjSubmitting(false);
    }
  };

  const handleAddDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    setDlSubmitting(true);
    try {
      const ok = await addCalendarDeadline({
        title: dlTitle,
        category: dlCategory,
        dueDate: dlDueDate,
        notes: dlNotes,
      });
      if (ok) {
        setShowNewDeadline(false);
        setDlTitle('');
        setDlNotes('');
      }
    } finally {
      setDlSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Module Intro & Sub-tab Switcher */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="inline-flex max-w-full flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('panjar')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'panjar' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" aria-hidden="true" />
            Uang Muka Kegiatan / Panjar ({advanceSummary.openCount} Belum LPJ)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('kalender')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'kalender' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
            Kalender Tenggat ({calendarStats.pending} Agenda)
          </button>
        </div>

        <div className="flex items-center gap-2">
          {canManage && activeTab === 'panjar' && (
            <button
              type="button"
              onClick={openCreateAdvanceModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Cairkan Panjar Baru
            </button>
          )}
          {canManage && activeTab === 'kalender' && (
            <button
              type="button"
              onClick={() => {
                setDlDueDate(`${selectedMonth}-25`);
                setDlTitle('');
                setDlNotes('');
                setShowNewDeadline(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Tambah Agenda Tenggat
            </button>
          )}
        </div>
      </section>

      {!canManage && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          Mode baca-saja: pencairan panjar, pencatatan LPJ/nota, dan pengelolaan tenggat keuangan dilakukan oleh Bendahara Sekolah.
        </p>
      )}

      {/* TAB 1: UANG MUKA KEGIATAN / PANJAR */}
      {activeTab === 'panjar' && (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-amber-300 rounded-xl p-5">
              <p className="text-xs font-semibold text-amber-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                Belum Dipertanggungjawabkan
              </p>
              <p className="text-2xl font-bold num-amount text-amber-900 mt-2">
                {formatIDR(advanceSummary.openTotal)}
              </p>
              <p className="text-xs text-slate-600 mt-1.5">
                {advanceSummary.openCount} kegiatan aktif
                {advanceSummary.overdueCount > 0
                  ? ` · ${advanceSummary.overdueCount} melewati batas LPJ`
                  : ' · Semua masih dalam batas LPJ'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Panjar Selesai LPJ</p>
              <p className="text-2xl font-bold num-amount text-emerald-700 mt-2">
                {advanceSummary.settledCount} Kegiatan
              </p>
              <p className="text-xs text-slate-500 mt-1.5">Nota belanja sudah dicatat &amp; diverifikasi</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Total Sisa Panjar Dikembalikan</p>
              <p className="text-2xl font-bold num-amount text-slate-900 mt-2">
                {formatIDR(advanceSummary.totalReturned)}
              </p>
              <p className="text-xs text-slate-500 mt-1.5">Otomatis masuk kembali ke arus kas sumber dana</p>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="pb-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">
                Daftar Uang Muka Kegiatan (Panjar) — Uang Keluar Dulu, Nota Menyusul
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Setiap panjar berstatus <strong className="text-amber-800">Belum Dipertanggungjawabkan</strong> otomatis muncul di Pengingat Dashboard dan Kalender Tenggat hingga nota LPJ dicatat.
              </p>
            </div>

            <div className="hidden sm:block overflow-x-auto mt-4">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-2">Kegiatan &amp; PJ</th>
                    <th className="py-3 px-2">Sumber Dana</th>
                    <th className="py-3 px-2 whitespace-nowrap">Cair / Batas LPJ</th>
                    <th className="py-3 px-2 text-right whitespace-nowrap">Panjar</th>
                    <th className="py-3 px-2 text-right whitespace-nowrap">Realisasi</th>
                    <th className="py-3 px-2 whitespace-nowrap">Status LPJ</th>
                    <th className="py-3 px-2 text-right whitespace-nowrap">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {sortedAdvances.map((adv) => {
                    const isOpen = adv.status === 'belum_dipertanggungjawabkan';
                    const isOverdue = isOpen && adv.dueDate < todayIso;
                    return (
                      <tr key={adv.id} className={isOpen ? 'bg-amber-50/35 hover:bg-amber-50/60' : 'hover:bg-slate-50/70'}>
                        <td className="py-3 px-2 max-w-[240px]">
                          <p className="text-sm font-semibold text-slate-900 leading-snug">{adv.activityName}</p>
                          <p className="text-xs text-slate-600 mt-0.5">PJ: {adv.recipientName}</p>
                          {adv.settlementNotes && (
                            <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{adv.settlementNotes}</p>
                          )}
                        </td>
                        <td className="py-3 px-2 max-w-[140px]">
                          <p className="font-medium text-slate-800 leading-snug">{adv.fundSourceName}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{adv.categoryName}</p>
                        </td>
                        <td className="py-3 px-2 num-amount whitespace-nowrap">
                          <p className="text-slate-700">Cair: {formatDateID(adv.disbursementDate)}</p>
                          <p className={isOverdue ? 'text-red-700 font-semibold mt-0.5' : 'text-slate-500 mt-0.5'}>
                            Batas: {formatDateID(adv.dueDate)}
                          </p>
                        </td>
                        <td className="py-3 px-2 text-right num-amount font-semibold text-slate-900 whitespace-nowrap">
                          {formatIDR(adv.advanceAmount)}
                        </td>
                        <td className="py-3 px-2 text-right num-amount whitespace-nowrap">
                          {adv.status === 'selesai_lpj' ? (
                            <>
                              <p className="font-semibold text-slate-900">{formatIDR(adv.realizedAmount)}</p>
                              {adv.returnAmount > 0 && (
                                <p className="text-[11px] text-emerald-700">Kembali +{formatIDR(adv.returnAmount)}</p>
                              )}
                              {adv.reimburseAmount > 0 && (
                                <p className="text-[11px] text-red-700">Ganti -{formatIDR(adv.reimburseAmount)}</p>
                              )}
                              {adv.returnAmount === 0 && adv.reimburseAmount === 0 && (
                                <p className="text-[11px] text-slate-500">Pas (Rp 0)</p>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">Menunggu nota</span>
                          )}
                        </td>
                        <td className="py-3 px-2 whitespace-nowrap">
                          {isOpen ? (
                            <div
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold ${
                                isOverdue
                                  ? 'bg-red-50 text-red-800 border-red-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>Belum Dipertanggungjawabkan</span>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>Selesai LPJ</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-2 text-right whitespace-nowrap">
                          {isOpen && canManage ? (
                            <button
                              type="button"
                              onClick={() => openSettleModal(adv)}
                              aria-label={`Catat LPJ untuk ${adv.activityName}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-md transition-colors whitespace-nowrap"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              Catat LPJ
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {sortedAdvances.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                        Belum ada catatan uang muka kegiatan (panjar).
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="sm:hidden space-y-2 mt-4">
              {sortedAdvances.map((adv) => {
                const isOpen = adv.status === 'belum_dipertanggungjawabkan';
                const isOverdue = isOpen && adv.dueDate < todayIso;
                return (
                  <div key={adv.id} className={'rounded-lg border p-3 space-y-2 min-w-0 ' + (isOpen ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200 bg-white')}>
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 leading-snug">{adv.activityName}</p>
                        <p className="text-[11px] text-slate-500">PJ: {adv.recipientName}</p>
                        <p className="text-[11px] text-slate-500">{adv.fundSourceName} · {adv.categoryName}</p>
                        {adv.settlementNotes && (
                          <p className="text-[11px] text-slate-500 leading-snug">{adv.settlementNotes}</p>
                        )}
                      </div>
                      <p className="num-amount text-sm font-bold text-slate-900 whitespace-nowrap">{formatIDR(adv.advanceAmount)}</p>
                    </div>
                    <p className="text-[11px] num-amount text-slate-600">
                      Cair: {formatDateID(adv.disbursementDate)}
                      {' '}· <span className={isOverdue ? 'text-red-700 font-semibold' : ''}>Batas: {formatDateID(adv.dueDate)}</span>
                    </p>
                    {adv.status === 'selesai_lpj' ? (
                      <p className="text-[11px] num-amount text-slate-700">
                        Realisasi: <span className="font-semibold">{formatIDR(adv.realizedAmount)}</span>
                        {adv.returnAmount > 0 && <span className="text-emerald-700"> · Kembali +{formatIDR(adv.returnAmount)}</span>}
                        {adv.reimburseAmount > 0 && <span className="text-red-700"> · Ganti -{formatIDR(adv.reimburseAmount)}</span>}
                        {adv.returnAmount === 0 && adv.reimburseAmount === 0 && <span className="text-slate-400"> · Pas (Rp 0)</span>}
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-400">Menunggu nota</p>
                    )}
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      {isOpen ? (
                        <span className={'inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold ' + (isOverdue ? 'bg-red-50 text-red-800 border-red-200' : 'bg-amber-50 text-amber-800 border-amber-200')}>
                          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                          Belum Dipertanggungjawabkan
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          Selesai LPJ
                        </span>
                      )}
                      {isOpen && canManage && (
                        <button
                          type="button"
                          onClick={() => openSettleModal(adv)}
                          className="inline-flex items-center gap-1 px-3 py-2.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-md min-h-[40px] shrink-0"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          Catat LPJ
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {sortedAdvances.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-500">Belum ada catatan uang muka kegiatan (panjar).</p>
              )}
            </div>
          </section>
        </>
      )}

      {/* TAB 2: KALENDER TENGGAT KEUANGAN */}
      {activeTab === 'kalender' && (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">
                Total Agenda Tenggat · {formatMonthLabel(selectedMonth)}
              </p>
              <p className="text-2xl font-bold num-amount text-slate-900 mt-1.5">
                {calendarStats.total} Tenggat
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Sudah Selesai / Terpenuhi</p>
              <p className="text-2xl font-bold num-amount text-emerald-700 mt-1.5">
                {calendarStats.completed} Selesai
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Belum Selesai / Terlambat</p>
              <p className="text-2xl font-bold num-amount text-amber-700 mt-1.5">
                {calendarStats.pending} Agenda
                {calendarStats.overdue > 0 && (
                  <span className="text-xs font-semibold text-red-700 ml-2">
                    ({calendarStats.overdue} terlambat)
                  </span>
                )}
              </p>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Kalender Tenggat Keuangan — {formatMonthLabel(selectedMonth)}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Menggabungkan jadwal setor rutin, tenggat SPP, batas LPJ panjar, tutup buku bulanan, dan agenda tambahan Bendahara.
                </p>
              </div>
              <select
                aria-label="Filter kategori kalender tenggat"
                value={deadlineCategoryFilter}
                onChange={(e) => setDeadlineCategoryFilter(e.target.value as 'semua' | CalendarDeadlineCategory)}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
              >
                <option value="semua">Semua Kategori Tenggat</option>
                {Object.entries(DEADLINE_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <ul className="divide-y divide-slate-100 mt-2">
              {filteredCalendarItems.map((item) => {
                const isOverdue = !item.completed && item.daysDiff < 0;
                const isToday = !item.completed && item.daysDiff === 0;
                return (
                  <li key={item.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-16 shrink-0 rounded-lg border px-2 py-1.5 text-center font-mono ${
                          item.completed
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : isOverdue
                              ? 'bg-red-50 border-red-200 text-red-800'
                              : 'bg-slate-50 border-slate-200 text-slate-800'
                        }`}
                      >
                        <p className="text-sm font-bold leading-tight">{item.dueDate.slice(8, 10)}</p>
                        <p className="text-[10px] uppercase">{formatMonthLabel(item.dueDate.slice(0, 7)).slice(0, 3)}</p>
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="font-semibold text-[#0F3D73]">
                            {DEADLINE_CATEGORY_LABELS[item.category]}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span
                            className={`font-semibold ${
                              item.completed
                                ? 'text-emerald-700'
                                : isOverdue
                                  ? 'text-red-700'
                                  : isToday
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                            }`}
                          >
                            {item.completed
                              ? 'Selesai'
                              : isOverdue
                                ? `Terlambat ${Math.abs(item.daysDiff)} hari`
                                : isToday
                                  ? 'Jatuh tempo hari ini'
                                  : `H-${item.daysDiff}`}
                          </span>
                        </div>
                        <p className={`text-sm font-semibold mt-0.5 ${item.completed ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                          {item.title}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">{item.subtitle}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-3 shrink-0">
                      {typeof item.amount === 'number' && item.amount > 0 && (
                        <span className="text-xs num-amount font-semibold text-slate-800">
                          {formatIDR(item.amount)}
                        </span>
                      )}

                      {item.customDeadlineId && canManage ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void toggleCalendarDeadline(item.customDeadlineId!)}
                            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                              item.completed
                                ? 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                            }`}
                          >
                            {item.completed ? 'Buka Kembali' : 'Tandai Selesai'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteCalendarDeadline(item.customDeadlineId!)}
                            aria-label={`Hapus tenggat ${item.title}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded-md"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400 font-medium">
                          {item.completed ? 'Otomatis Selesai' : 'Terpantau Otomatis'}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
              {filteredCalendarItems.length === 0 && (
                <li className="py-10 text-center text-sm text-slate-500">
                  Belum ada agenda tenggat untuk kategori dan periode ini.
                </li>
              )}
            </ul>
          </section>
        </>
      )}

      {/* Modal: Cairkan Panjar Baru */}
      {showNewAdvance && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-new-advance-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-new-advance-title" className="text-base font-bold text-slate-900">
                Cairkan Uang Muka Kegiatan (Panjar)
              </h3>
              <button
                type="button"
                onClick={() => setShowNewAdvance(false)}
                aria-label="Tutup formulir panjar baru"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateAdvance} className="mt-4 space-y-3.5">
              {advError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {advError}
                </div>
              )}

              <div>
                <label htmlFor="adv-activity" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Kegiatan
                </label>
                <input
                  id="adv-activity"
                  type="text"
                  required
                  maxLength={140}
                  value={advActivity}
                  onChange={(e) => setAdvActivity(e.target.value)}
                  placeholder="Mis. Panjar Praktik Laut & Pelayaran Kapal Latih Kelas XII"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="adv-recipient" className="block text-xs font-semibold text-slate-700 mb-1">
                    Penanggung Jawab / Penerima Panjar
                  </label>
                  <input
                    id="adv-recipient"
                    type="text"
                    required
                    maxLength={100}
                    value={advRecipient}
                    onChange={(e) => setAdvRecipient(e.target.value)}
                    placeholder="Mis. Capt. Markus Nalle"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="adv-amount" className="block text-xs font-semibold text-slate-700 mb-1">
                    Nominal Panjar Dicairkan (Rp)
                  </label>
                  <CurrencyInput
                    id="adv-amount"
                    required
                    value={advAmount}
                    onValueChange={setAdvAmount}
                    placeholder="3500000"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="adv-category" className="block text-xs font-semibold text-slate-700 mb-1">
                    Kategori Pengeluaran
                  </label>
                  <select
                    id="adv-category"
                    required
                    value={advCategoryId}
                    onChange={(e) => {
                      setAdvCategoryId(e.target.value);
                      setAdvFundId(suggestFundSourceForCategory(e.target.value, fundSources));
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {expenseCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="adv-fund" className="block text-xs font-semibold text-slate-700 mb-1">
                    Sumber Dana / Kantong Kas
                  </label>
                  <select
                    id="adv-fund"
                    required
                    value={advFundId}
                    onChange={(e) => setAdvFundId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {activeFunds.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="adv-disburse-date" className="block text-xs font-semibold text-slate-700 mb-1">
                    Tanggal Cair
                  </label>
                  <input
                    id="adv-disburse-date"
                    type="date"
                    required
                    value={advDisburseDate}
                    onChange={(e) => setAdvDisburseDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="adv-due-date" className="block text-xs font-semibold text-slate-700 mb-1">
                    Batas LPJ / Nota
                  </label>
                  <input
                    id="adv-due-date"
                    type="date"
                    required
                    value={advDueDate}
                    onChange={(e) => setAdvDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="adv-method" className="block text-xs font-semibold text-slate-700 mb-1">
                    Metode Cair
                  </label>
                  <select
                    id="adv-method"
                    value={advMethod}
                    onChange={(e) => setAdvMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="tunai">Tunai</option>
                    <option value="transfer">Transfer Bank</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="adv-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Catatan Keperluan (Opsional)
                </label>
                <input
                  id="adv-notes"
                  type="text"
                  maxLength={240}
                  value={advNotes}
                  onChange={(e) => setAdvNotes(e.target.value)}
                  placeholder="Mis. BBM kapal latih, logistik konsumsi taruna, dan sandar dermaga"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowNewAdvance(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={advSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {advSubmitting ? 'Mencatat...' : 'Cairkan & Catat Pengeluaran'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Catat LPJ / Nota Panjar */}
      {settleTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-lpj-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-lpj-title" className="text-base font-bold text-slate-900">
                Pertanggungjawaban Panjar (LPJ / Nota)
              </h3>
              <button
                type="button"
                onClick={() => setSettleTarget(null)}
                aria-label="Tutup dialog LPJ panjar"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSettleAdvance} className="mt-4 space-y-4">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                <p className="font-bold text-slate-900">{settleTarget.activityName}</p>
                <p className="text-slate-600">
                  PJ: {settleTarget.recipientName} · Sumber Dana: {settleTarget.fundSourceName}
                </p>
                <p className="num-amount text-slate-900">
                  Nominal Panjar Dicairkan: <strong>{formatIDR(settleTarget.advanceAmount)}</strong>
                </p>
              </div>

              {lpjError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {lpjError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="lpj-realized" className="block text-xs font-semibold text-slate-700 mb-1">
                    Total Realisasi Nota (Rp)
                  </label>
                  <CurrencyInput
                    id="lpj-realized"
                    required
                    value={lpjRealized}
                    onValueChange={setLpjRealized}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                  />
                </div>
                <div>
                  <label htmlFor="lpj-date" className="block text-xs font-semibold text-slate-700 mb-1">
                    Tanggal LPJ
                  </label>
                  <input
                    id="lpj-date"
                    type="date"
                    required
                    value={lpjDate}
                    onChange={(e) => setLpjDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              {lpjPreview && lpjPreview.valid && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    lpjPreview.returnAmount > 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : lpjPreview.reimburseAmount > 0
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  {lpjPreview.returnAmount > 0 && (
                    <p>
                      Sisa panjar <strong className="num-amount">{formatIDR(lpjPreview.returnAmount)}</strong> akan otomatis dicatat sebagai <strong>Pemasukan (Pengembalian Sisa Panjar)</strong> ke {settleTarget.fundSourceName}.
                    </p>
                  )}
                  {lpjPreview.reimburseAmount > 0 && (
                    <p>
                      Kekurangan biaya <strong className="num-amount">{formatIDR(lpjPreview.reimburseAmount)}</strong> akan otomatis dicatat sebagai <strong>Pengeluaran (Penggantian Kekurangan Panjar)</strong> dari {settleTarget.fundSourceName}.
                    </p>
                  )}
                  {lpjPreview.returnAmount === 0 && lpjPreview.reimburseAmount === 0 && (
                    <p>Realisasi nota sama persis dengan nominal panjar (tidak ada selisih kas).</p>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="lpj-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nomor Nota &amp; Rincian LPJ
                </label>
                <textarea
                  id="lpj-notes"
                  rows={2}
                  required
                  maxLength={300}
                  value={lpjNotes}
                  onChange={(e) => setLpjNotes(e.target.value)}
                  placeholder="Mis. Nota SPBU Kupang #8812, kwitansi logistik konsumsi, sisa tunai disetor ke brankas."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSettleTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={lpjSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-60"
                >
                  {lpjSubmitting ? 'Menyimpan...' : 'Selesaikan LPJ Panjar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Tambah Agenda Tenggat */}
      {showNewDeadline && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-deadline-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-deadline-title" className="text-base font-bold text-slate-900">
                Tambah Agenda Tenggat Keuangan
              </h3>
              <button
                type="button"
                onClick={() => setShowNewDeadline(false)}
                aria-label="Tutup dialog tambah tenggat"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleAddDeadline} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="dl-title" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Agenda / Tenggat
                </label>
                <input
                  id="dl-title"
                  type="text"
                  required
                  maxLength={140}
                  value={dlTitle}
                  onChange={(e) => setDlTitle(e.target.value)}
                  placeholder="Mis. Lapor Realisasi Keuangan Bulanan ke Yayasan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dl-category" className="block text-xs font-semibold text-slate-700 mb-1">
                    Kategori
                  </label>
                  <select
                    id="dl-category"
                    value={dlCategory}
                    onChange={(e) => setDlCategory(e.target.value as CalendarDeadlineCategory)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {Object.entries(DEADLINE_CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="dl-due" className="block text-xs font-semibold text-slate-700 mb-1">
                    Tanggal Tenggat
                  </label>
                  <input
                    id="dl-due"
                    type="date"
                    required
                    value={dlDueDate}
                    onChange={(e) => setDlDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="dl-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Catatan (Opsional)
                </label>
                <input
                  id="dl-notes"
                  type="text"
                  maxLength={240}
                  value={dlNotes}
                  onChange={(e) => setDlNotes(e.target.value)}
                  placeholder="Mis. Lampirkan BKU, Buku Pembantu Bank, dan Berita Acara Kas"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowNewDeadline(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={dlSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {dlSubmitting ? 'Menyimpan...' : 'Simpan Tenggat'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
