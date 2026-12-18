import { formatDateID, formatIDR, formatMonthLabel } from '../utils/financeRules';
import type { GeneralLedgerResult } from '../types/finance';
import { TableScrollHint } from './TableScrollHint';

/**
 * Tab ledger (BKU dan Buku Pembantu Bank): 4 kartu ringkasan + tabel saldo
 * berjalan + daftar mobile. Kedua varian hanya berbeda pada label, aksen,
 * dan ambang tampil tabel — bukan pada struktur.
 * shortcut: ambang tabel kini per varian (BKU min-[1400px] karena tabelnya
 * terukur 987px; Buku Bank xl) — bila salah satu tabel menyempit/membesar,
 * sesuaikan breakpoint luarnya di pemanggil, bukan di sini.
 */

const LABELS = {
  bku: {
    title: null,
    cards: ['Saldo Awal Bulan', 'Jumlah Penerimaan (Debit)', 'Jumlah Pengeluaran (Kredit)', 'Saldo Akhir BKU'],
    accent: 'bg-[#0B1F3A]',
    accentLabelClass: 'text-slate-300',
    fundColumn: 'Sumber Dana',
    descriptionColumn: 'Uraian Transaksi',
    debitColumn: 'Penerimaan (Debit)',
    creditColumn: 'Pengeluaran (Kredit)',
    openingFundLabel: 'Semua Kas',
    openingDescription: (monthLabel: string) => `Saldo Awal Periode ${monthLabel}`,
    openingCardLabel: (monthLabel: string) => `Saldo Awal Periode ${monthLabel}`,
    fallbackFundName: 'Kas Umum',
    emptyText: (monthLabel: string) => `Belum ada mutasi kas pada ${monthLabel}.`,
    footerLabel: (monthLabel: string) => `JUMLAH MUTASI & SALDO AKHIR (${monthLabel})`,
    mobileFooterTitle: (monthLabel: string) => `Jumlah & Saldo Akhir (${monthLabel})`,
    mobileIncomeLabel: 'Penerimaan',
    mobileExpenseLabel: 'Pengeluaran',
  },
  bank: {
    title: (bankLabel: string) => `Buku Pembantu Bank — ${bankLabel}`,
    cards: ['Saldo Awal Bank', 'Mutasi Masuk Bank', 'Mutasi Keluar Bank', 'Saldo Akhir Buku Bank'],
    accent: 'bg-[#0F3D73]',
    accentLabelClass: 'text-slate-200',
    fundColumn: 'Rekening Bank',
    descriptionColumn: 'Uraian Mutasi',
    debitColumn: 'Masuk (Debit)',
    creditColumn: 'Keluar (Kredit)',
    openingFundLabel: null,
    openingDescription: (monthLabel: string) => `Saldo Awal Rekening Bank — ${monthLabel}`,
    openingCardLabel: (monthLabel: string) => `Saldo Awal Rekening Bank — ${monthLabel}`,
    fallbackFundName: 'Rekening Bank',
    emptyText: (monthLabel: string) => `Belum ada mutasi rekening bank pada ${monthLabel}.`,
    footerLabel: (monthLabel: string) => `JUMLAH MUTASI & SALDO AKHIR BUKU BANK (${monthLabel})`,
    mobileFooterTitle: (monthLabel: string) => `Jumlah & Saldo Akhir Buku Bank (${monthLabel})`,
    mobileIncomeLabel: 'Masuk',
    mobileExpenseLabel: 'Keluar',
  },
} as const;

type Variant = keyof typeof LABELS;

type Props = {
  variant: Variant;
  ledger: GeneralLedgerResult;
  selectedMonth: string;
  /** Hanya varian bank: label rekening terpilih. */
  bankLabel?: string;
  /** Kelas ambang tabel per varian (BKU min-[1400px], Bank xl). */
  tableBreakpointClass: string;
  mobileBreakpointClass: string;
  hintHideFrom: 'xl' | 'min1400';
};

export function CashflowLedgerTab({
  variant,
  ledger,
  selectedMonth,
  bankLabel,
  tableBreakpointClass,
  mobileBreakpointClass,
  hintHideFrom,
}: Props) {
  const L = LABELS[variant];
  const monthLabel = formatMonthLabel(selectedMonth);
  const title = variant === 'bank' ? LABELS.bank.title(bankLabel ?? '') : null;
  return (
    <div className={variant === 'bku' ? 'mt-5 space-y-4' : 'space-y-4'}>
      {title && (
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <p className="text-[11px] text-slate-500">{L.cards[0]}</p>
          <p className="text-sm num-amount font-bold text-slate-900 mt-1">
            {formatIDR(ledger.openingBalance)}
          </p>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <p className="text-[11px] text-slate-500">{L.cards[1]}</p>
          <p className="text-sm num-amount font-bold text-emerald-700 mt-1">
            +{formatIDR(ledger.totalIncome)}
          </p>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <p className="text-[11px] text-slate-500">{L.cards[2]}</p>
          <p className="text-sm num-amount font-bold text-slate-700 mt-1">
            -{formatIDR(ledger.totalExpense)}
          </p>
        </div>
        <div className={`p-3.5 rounded-lg ${L.accent} text-white`}>
          <p className={`text-[11px] ${L.accentLabelClass}`}>{L.cards[3]}</p>
          <p className="text-sm num-amount font-bold mt-1">
            {formatIDR(ledger.closingBalance)}
          </p>
        </div>
      </div>

      <div className={`${tableBreakpointClass} overflow-x-auto`}>
        <TableScrollHint hideFrom={hintHideFrom} />
        <table className="w-full min-w-[900px] text-left border-collapse">
          <thead>
            <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
              <th className="py-3 px-2.5 whitespace-nowrap">Tanggal</th>
              <th className="py-3 px-2.5 whitespace-nowrap">No. Bukti</th>
              <th className="py-3 px-2.5 whitespace-nowrap">{L.fundColumn}</th>
              <th className="py-3 px-2.5">{L.descriptionColumn}</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">{L.debitColumn}</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">{L.creditColumn}</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">Saldo Berjalan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            <tr className="bg-slate-50/70 font-semibold">
              <td className="py-2.5 px-2.5 font-mono text-slate-500">-</td>
              <td className="py-2.5 px-2.5 font-mono text-slate-600">SALDO-AWAL</td>
              <td className="py-2.5 px-2.5 text-slate-500">{L.openingFundLabel ?? bankLabel}</td>
              <td className="py-2.5 px-2.5 text-slate-900">
                {L.openingDescription(monthLabel)}
              </td>
              <td className="py-2.5 px-2.5 text-right font-mono">-</td>
              <td className="py-2.5 px-2.5 text-right font-mono">-</td>
              <td className="py-2.5 px-2.5 text-right num-amount text-slate-900">
                {formatIDR(ledger.openingBalance)}
              </td>
            </tr>
            {ledger.rows.map((row) => (
              <tr key={row.tx.id} className="hover:bg-slate-50/70">
                <td className="py-2.5 px-2.5 num-amount text-slate-600 whitespace-nowrap">
                  {formatDateID(row.tx.date)}
                </td>
                <td className="py-2.5 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                  {row.tx.referenceNo}
                </td>
                <td className="py-2.5 px-2.5 text-slate-700 whitespace-nowrap">
                  {row.tx.fundSourceName || L.fallbackFundName}
                </td>
                <td className="py-2.5 px-2.5 min-w-[200px]">
                  <p className="font-semibold text-slate-900">{row.tx.categoryName}</p>
                  <p className="text-slate-600">{row.tx.description}</p>
                </td>
                <td className="py-2.5 px-2.5 text-right num-amount text-emerald-700 whitespace-nowrap">
                  {row.debit > 0 ? formatIDR(row.debit) : '-'}
                </td>
                <td className="py-2.5 px-2.5 text-right num-amount text-slate-700 whitespace-nowrap">
                  {row.credit > 0 ? formatIDR(row.credit) : '-'}
                </td>
                <td className="py-2.5 px-2.5 text-right num-amount font-bold text-slate-900 whitespace-nowrap">
                  {formatIDR(row.runningBalance)}
                </td>
              </tr>
            ))}
            {ledger.rows.length === 0 && (
              <tr>
                <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                  {L.emptyText(monthLabel)}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-bold">
              <td colSpan={4} className="py-3 px-2.5 text-slate-900">
                {L.footerLabel(monthLabel)}
              </td>
              <td className="py-3 px-2.5 text-right num-amount text-emerald-700">
                {formatIDR(ledger.totalIncome)}
              </td>
              <td className="py-3 px-2.5 text-right num-amount text-slate-700">
                {formatIDR(ledger.totalExpense)}
              </td>
              <td className="py-3 px-2.5 text-right num-amount text-slate-900">
                {formatIDR(ledger.closingBalance)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className={`${mobileBreakpointClass} space-y-2`}>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 min-w-0">
          <p className="text-[11px] text-slate-500">{L.openingCardLabel(monthLabel)}</p>
          <p className="text-base num-amount font-bold text-slate-900 mt-0.5">{formatIDR(ledger.openingBalance)}</p>
        </div>
        {ledger.rows.map((row) => (
          <div key={row.tx.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-1.5 min-w-0">
            <div className="flex items-start justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <p className="font-semibold text-xs text-slate-900 truncate">{row.tx.categoryName}</p>
                <p className="text-[11px] text-slate-600 leading-snug">{row.tx.description}</p>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                  {formatDateID(row.tx.date)} · {row.tx.referenceNo}
                </p>
                <p className="text-[11px] text-slate-400">{row.tx.fundSourceName || L.fallbackFundName}</p>
              </div>
              <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (row.credit > 0 ? 'text-slate-700' : 'text-emerald-700')}>
                {row.credit > 0 ? '-' : '+'}{formatIDR(row.credit > 0 ? row.credit : row.debit)}
              </p>
            </div>
            <p className="text-[11px] text-slate-500">
              Saldo berjalan: <span className="num-amount font-semibold text-slate-800">{formatIDR(row.runningBalance)}</span>
            </p>
          </div>
        ))}
        {ledger.rows.length === 0 && (
          <p className="py-6 text-center text-xs text-slate-500">
            {L.emptyText(monthLabel)}
          </p>
        )}
        <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 min-w-0">
          <p className="text-[11px] font-bold text-slate-700">{L.mobileFooterTitle(monthLabel)}</p>
          <p className="text-xs text-emerald-700 mt-1">{L.mobileIncomeLabel}: <span className="num-amount font-semibold">{formatIDR(ledger.totalIncome)}</span></p>
          <p className="text-xs text-slate-600">{L.mobileExpenseLabel}: <span className="num-amount font-semibold">{formatIDR(ledger.totalExpense)}</span></p>
          <p className="text-sm text-slate-900 mt-1">Saldo akhir: <span className="num-amount font-bold">{formatIDR(ledger.closingBalance)}</span></p>
        </div>
      </div>
    </div>
  );
}
