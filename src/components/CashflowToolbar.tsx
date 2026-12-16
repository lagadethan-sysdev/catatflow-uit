import type { Dispatch, SetStateAction } from 'react';
import { BookOpen, Building, CalendarRange, FileDown, Lock, Plus } from 'lucide-react';
import type { BankStatementMutation, Cashflow, FundBalanceSummary, GeneralLedgerResult, UserProfile, WeeklyBankReconciliationSummary } from '../types/finance';
import type { MonthlyRecap } from '../utils/financeRules';
import { formatMonthLabel } from '../utils/financeRules';

const loadPdfReports = () => import('../utils/pdfReports');

/**
 * Toolbar panel arus kas: tombol tab utama, aksi cetak PDF per tab,
 * tombol catat transaksi, banner periode terkunci, dan catatan mode baca-saja.
 * Dipindah dari CashflowView.tsx (slice refactor presentasional);
 * state tab dan seluruh data/aksi tetap di CashflowView.
 */

// mirror ArusKasTab di CashflowView — kompatibel struktural, tanpa impor melingkar.
type ViewTab = 'transaksi' | 'bku' | 'bank' | 'tahun_ajaran';

type Props = {
  viewTab: ViewTab;
  setViewTab: Dispatch<SetStateAction<ViewTab>>;
  bankSubTab: 'buku' | 'rekonsiliasi';
  transactionCount: number;
  recap: MonthlyRecap;
  cashflows: Cashflow[];
  fundBalances: FundBalanceSummary[];
  currentUser: UserProfile | null;
  bkuLedger: GeneralLedgerResult;
  bankLedger: GeneralLedgerResult;
  selectedBankLabel: string;
  weeklyRecon: WeeklyBankReconciliationSummary;
  bankBookTxs: Cashflow[];
  periodBankStatements: BankStatementMutation[];
  selectedMonth: string;
  canRecord: boolean;
  monthLocked: boolean;
  openAddModal: (
    defaultType: Cashflow['type'],
    prefill?: {
      amount?: number;
      date?: string;
      fundSourceId?: string;
      description?: string;
      referenceNo?: string;
      paymentMethod?: Cashflow['paymentMethod'];
    }
  ) => void;
};

export function CashflowToolbar({
  viewTab,
  setViewTab,
  bankSubTab,
  transactionCount,
  recap,
  cashflows,
  fundBalances,
  currentUser,
  bkuLedger,
  bankLedger,
  selectedBankLabel,
  weeklyRecon,
  bankBookTxs,
  periodBankStatements,
  selectedMonth,
  canRecord,
  monthLocked,
  openAddModal,
}: Props) {
  return (
    <>
    <div className="flex flex-col gap-3 pb-5 border-b border-slate-200">
      {/* Keempat label sebaris butuh ±691px; konten nyata di tablet 1024px hanya
          ±654px (sidebar+padding) sehingga tab terakhir terpotong di tepi slider.
          Karena itu: slider geser hanya di <sm, grid 2 kolom di sm–xl (label utuh),
          grid 4 kolom di xl+. */}
      <div className="flex gap-1 overflow-x-auto p-1 bg-slate-100 rounded-lg [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:grid sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => setViewTab('transaksi')}
          className={`inline-flex xl:w-full shrink-0 items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            viewTab === 'transaksi' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Transaksi &amp; Koreksi ({transactionCount})
        </button>
        <button
          type="button"
          onClick={() => setViewTab('bku')}
          className={`inline-flex xl:w-full shrink-0 items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            viewTab === 'bku' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
          Buku Kas Umum (BKU)
        </button>
        <button
          type="button"
          onClick={() => setViewTab('bank')}
          className={`inline-flex xl:w-full shrink-0 items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            viewTab === 'bank' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Building className="w-3.5 h-3.5" aria-hidden="true" />
          Buku Pembantu Bank
        </button>
        <button
          type="button"
          onClick={() => setViewTab('tahun_ajaran')}
          className={`inline-flex xl:w-full shrink-0 items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            viewTab === 'tahun_ajaran'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <CalendarRange className="w-3.5 h-3.5" aria-hidden="true" />
          Laporan Tahun Ajaran
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {viewTab === 'transaksi' && (
          <button
            type="button"
            onClick={async () =>
              (await loadPdfReports()).exportCashflowRecapPDF(
                selectedMonth,
                recap,
                cashflows,
                currentUser?.displayName ?? 'Bendahara Sekolah',
                fundBalances
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileDown className="w-4 h-4" aria-hidden="true" />
            Cetak Rekap PDF
          </button>
        )}
        {viewTab === 'bku' && (
          <button
            type="button"
            onClick={async () =>
              (await loadPdfReports()).exportGeneralLedgerPDF(
                'Buku Kas Umum (BKU)',
                'Seluruh Sumber Dana Sekolah',
                bkuLedger,
                currentUser?.displayName ?? 'Bendahara Sekolah'
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileDown className="w-4 h-4" aria-hidden="true" />
            Cetak BKU PDF
          </button>
        )}
        {viewTab === 'bank' && bankSubTab === 'buku' && (
          <button
            type="button"
            onClick={async () =>
              (await loadPdfReports()).exportGeneralLedgerPDF(
                'Buku Pembantu Bank',
                selectedBankLabel,
                bankLedger,
                currentUser?.displayName ?? 'Bendahara Sekolah'
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileDown className="w-4 h-4" aria-hidden="true" />
            Cetak Buku Bank PDF
          </button>
        )}
        {viewTab === 'bank' && bankSubTab === 'rekonsiliasi' && (
          <button
            type="button"
            onClick={async () =>
              (await loadPdfReports()).exportWeeklyBankReconciliationPDF(
                selectedMonth,
                selectedBankLabel,
                weeklyRecon,
                bankBookTxs,
                periodBankStatements,
                currentUser?.displayName ?? 'Bendahara Sekolah'
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileDown className="w-4 h-4" aria-hidden="true" />
            Cetak Rekonsiliasi PDF
          </button>
        )}
        {canRecord && (
          <button
            type="button"
            disabled={monthLocked}
            onClick={() => openAddModal('pengeluaran')}
            title={monthLocked ? 'Periode ini sudah tutup buku' : undefined}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Catat Transaksi
          </button>
        )}
      </div>
    </div>

    {monthLocked && (
      <div className="mt-4 px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5">
        <Lock className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <strong>Periode {formatMonthLabel(selectedMonth)} Sudah Tutup Buku (Terkunci).</strong>{' '}
          Pencatatan baru, pengeditan langsung, dan penghapusan transaksi pada bulan ini dinonaktifkan. Apabila Bendahara menemukan kekeliruan, gunakan tombol <strong>Koreksi</strong> untuk membuat <strong>Jurnal Koreksi / Pembalikan</strong> di bulan berjalan agar riwayat audit tetap utuh.
        </div>
      </div>
    )}

    {!canRecord && (
      <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mt-4">
        Mode baca-saja: pencatatan dan koreksi arus kas harian sekolah dilakukan oleh Bendahara Sekolah.
      </p>
    )}
    </>
  );
}
