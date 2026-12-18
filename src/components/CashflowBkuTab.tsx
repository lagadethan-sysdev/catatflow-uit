import { formatDateID, formatIDR, formatMonthLabel } from '../utils/financeRules';
import type { GeneralLedgerResult } from '../types/finance';
import { TableScrollHint } from './TableScrollHint';

/**
 * Tab Buku Kas Umum (BKU): ringkasan 4 kartu + tabel saldo berjalan + daftar mobile.
 * Dipindah dari CashflowView.tsx (slice refactor presentasional);
 * data ledger dan pemilihan tab tetap di CashflowView.
 */

type Props = {
  ledger: GeneralLedgerResult;
  selectedMonth: string;
};

export function CashflowBkuTab({ ledger, selectedMonth }: Props) {
  return (
    <div className="mt-5 space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <p className="text-[11px] text-slate-500">Saldo Awal Bulan</p>
          <p className="text-sm num-amount font-bold text-slate-900 mt-1">
            {formatIDR(ledger.openingBalance)}
          </p>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <p className="text-[11px] text-slate-500">Jumlah Penerimaan (Debit)</p>
          <p className="text-sm num-amount font-bold text-emerald-700 mt-1">
            +{formatIDR(ledger.totalIncome)}
          </p>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <p className="text-[11px] text-slate-500">Jumlah Pengeluaran (Kredit)</p>
          <p className="text-sm num-amount font-bold text-slate-700 mt-1">
            -{formatIDR(ledger.totalExpense)}
          </p>
        </div>
        <div className="p-3.5 rounded-lg bg-[#0B1F3A] text-white">
          <p className="text-[11px] text-slate-300">Saldo Akhir BKU</p>
          <p className="text-sm num-amount font-bold mt-1">
            {formatIDR(ledger.closingBalance)}
          </p>
        </div>
      </div>

      {/* Tabel hanya mulai 1400px: lebar terukur tabel 987px tidak muat di
          konten 1024/1280 (654/910px) — sama seperti pola BankBuku di xl,
          tetapi ambang BKU lebih tinggi karena tabelnya lebih lebar. */}
      <div className="hidden min-[1400px]:block overflow-x-auto">
        <TableScrollHint hideFrom="min1400" />
        <table className="w-full min-w-[900px] text-left border-collapse">
          <thead>
            <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
              <th className="py-3 px-2.5 whitespace-nowrap">Tanggal</th>
              <th className="py-3 px-2.5 whitespace-nowrap">No. Bukti</th>
              <th className="py-3 px-2.5 whitespace-nowrap">Sumber Dana</th>
              <th className="py-3 px-2.5">Uraian Transaksi</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">Penerimaan (Debit)</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">Pengeluaran (Kredit)</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">Saldo Berjalan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            <tr className="bg-slate-50/70 font-semibold">
              <td className="py-2.5 px-2.5 font-mono text-slate-500">-</td>
              <td className="py-2.5 px-2.5 font-mono text-slate-600">SALDO-AWAL</td>
              <td className="py-2.5 px-2.5 text-slate-500">Semua Kas</td>
              <td className="py-2.5 px-2.5 text-slate-900">
                Saldo Awal Periode {formatMonthLabel(selectedMonth)}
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
                  {row.tx.fundSourceName || 'Kas Umum'}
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
                  Belum ada mutasi kas pada {formatMonthLabel(selectedMonth)}.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-bold">
              <td colSpan={4} className="py-3 px-2.5 text-slate-900">
                JUMLAH MUTASI &amp; SALDO AKHIR ({formatMonthLabel(selectedMonth)})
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
      <div className="min-[1400px]:hidden space-y-2">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 min-w-0">
          <p className="text-[11px] text-slate-500">Saldo Awal Periode {formatMonthLabel(selectedMonth)}</p>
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
                <p className="text-[11px] text-slate-400">{row.tx.fundSourceName || 'Kas Umum'}</p>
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
            Belum ada mutasi kas pada {formatMonthLabel(selectedMonth)}.
          </p>
        )}
        <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 min-w-0">
          <p className="text-[11px] font-bold text-slate-700">Jumlah &amp; Saldo Akhir ({formatMonthLabel(selectedMonth)})</p>
          <p className="text-xs text-emerald-700 mt-1">Penerimaan: <span className="num-amount font-semibold">{formatIDR(ledger.totalIncome)}</span></p>
          <p className="text-xs text-slate-600">Pengeluaran: <span className="num-amount font-semibold">{formatIDR(ledger.totalExpense)}</span></p>
          <p className="text-sm text-slate-900 mt-1">Saldo akhir: <span className="num-amount font-bold">{formatIDR(ledger.closingBalance)}</span></p>
        </div>
      </div>
    </div>
  );
}
