import type { ReactNode } from 'react';
import { FileDown, X } from 'lucide-react';
import type {
  Cadet,
  CadetClearance,
  CadetCredit,
  Cashflow,
  Category,
  Invoice,
} from '../types/finance';
import {
  classifyArrearsAging,
  formatDateID,
  formatIDR,
  formatInvoicePeriodLabel,
  getInvoiceDiscount,
  getInvoiceRemaining,
} from '../utils/financeRules';

/**
 * Dialog kartu pembayaran per taruna.
 * Dipindah dari CadetDuesView.tsx (slice refactor presentasional);
 * state pembuka, memo data, handler cetak PDF, dan dialog refund tetap di CadetDuesView.
 */

type Props = {
  cadet: Cadet;
  invoices: Invoice[];
  transactions: Cashflow[];
  credits: CadetCredit[];
  categoryMap: Map<string, Category>;
  clearances: Map<string, CadetClearance>;
  todayIso: string;
  onPrintPdf: () => void;
  onRefundStart: (categoryId: string, balance: number) => void;
  onClose: () => void;
  refundDialog: ReactNode;
};

export function CadetDuesPaymentCardModal({
  cadet,
  invoices,
  transactions,
  credits,
  categoryMap,
  clearances,
  todayIso,
  onPrintPdf,
  onRefundStart,
  onClose,
  refundDialog,
}: Props) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-payment-card-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 id="modal-payment-card-title" className="text-base font-bold text-slate-900">
              Kartu Pembayaran Taruna — {cadet.fullName}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              NISN: <span className="font-mono">{cadet.nisn}</span> · Kelas{' '}
              <span className="font-mono">{cadet.className}</span> · {cadet.major} · Wali:{' '}
              {cadet.guardianName}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {clearances.get(cadet.id) && (
              <button
                type="button"
                onClick={onPrintPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
              >
                <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                Cetak Kartu PDF
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup kartu pembayaran taruna"
              className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Summary Grid */}
          {(() => {
            const cl = clearances.get(cadet.id);
            return (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">Tagihan Bersih</p>
                  <p className="text-sm num-amount font-bold text-slate-900 mt-1">
                    {formatIDR(cl?.totalBilled ?? 0)}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">Beasiswa / Keringanan</p>
                  <p className="text-sm num-amount font-bold text-[#0F3D73] mt-1">
                    {formatIDR(cl?.totalDiscount ?? 0)}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">Total Sudah Dibayar</p>
                  <p className="text-sm num-amount font-bold text-emerald-700 mt-1">
                    {formatIDR(cl?.totalPaid ?? 0)}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">Sisa Tunggakan</p>
                  <p
                    className={`text-sm num-amount font-bold mt-1 ${
                      (cl?.totalArrears ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatIDR(cl?.totalArrears ?? 0)}
                  </p>
                </div>
              </div>
            );
          })()}

          {/* Daftar Tagihan */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
              Rincian Kewajiban Iuran ({invoices.length})
            </h4>
            <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full min-w-[560px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2 px-2.5 whitespace-nowrap">Periode</th>
                    <th className="py-2 px-2.5">Jenis Iuran</th>
                    <th className="py-2 px-2.5 text-right whitespace-nowrap">Pokok</th>
                    <th className="py-2 px-2.5 text-right whitespace-nowrap">Keringanan</th>
                    <th className="py-2 px-2.5 text-right whitespace-nowrap">Terbayar</th>
                    <th className="py-2 px-2.5 text-right whitespace-nowrap">Sisa</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Status / Umur</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invoices.map((inv) => {
                    const disc = getInvoiceDiscount(inv);
                    const rem = getInvoiceRemaining(inv);
                    const ag = classifyArrearsAging(inv, todayIso);
                    return (
                      <tr key={inv.id}>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          {formatInvoicePeriodLabel(inv, categoryMap.get(inv.categoryId))}
                        </td>
                        <td className="py-2 px-2.5 font-medium text-slate-900">{inv.categoryName}</td>
                        <td className="py-2 px-2.5 text-right num-amount whitespace-nowrap">
                          {formatIDR(inv.totalAmount)}
                        </td>
                        <td className="py-2 px-2.5 text-right num-amount whitespace-nowrap text-[#0F3D73]">
                          {disc > 0 ? `-${formatIDR(disc)}` : '-'}
                        </td>
                        <td className="py-2 px-2.5 text-right num-amount whitespace-nowrap text-emerald-700">
                          {formatIDR(inv.paidAmount)}
                        </td>
                        <td className="py-2 px-2.5 text-right num-amount font-semibold">
                          {formatIDR(rem)}
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          <span
                            className={
                              rem === 0
                                ? 'text-emerald-700 font-semibold'
                                : ag.overdueDays > 0
                                  ? 'text-red-700 font-semibold'
                                  : 'text-amber-700 font-semibold'
                            }
                          >
                            {rem === 0 ? 'Lunas' : ag.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {invoices.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        Belum ada tagihan tercatat untuk taruna ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="sm:hidden space-y-2">
              {invoices.map((inv) => {
                const disc = getInvoiceDiscount(inv);
                const rem = getInvoiceRemaining(inv);
                const ag = classifyArrearsAging(inv, todayIso);
                return (
                  <div key={inv.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <p className="font-semibold text-xs text-slate-900 leading-snug">{inv.categoryName}</p>
                        <p className="text-[11px] text-slate-500">{formatInvoicePeriodLabel(inv, categoryMap.get(inv.categoryId))}</p>
                        <p className="text-[11px] text-slate-400 num-amount">
                          Pokok {formatIDR(inv.totalAmount)}{disc > 0 ? ' · Keringanan ' + formatIDR(disc) : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className={'num-amount text-sm font-bold ' + (rem === 0 ? 'text-slate-900' : 'text-red-700')}>{formatIDR(rem)}</p>
                        <p className="text-[11px] text-emerald-700 num-amount">Bayar: {formatIDR(inv.paidAmount)}</p>
                        <p className="text-[11px] font-semibold">{rem === 0 ? 'Lunas' : ag.label}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
              {invoices.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-500">Belum ada tagihan tercatat untuk taruna ini.</p>
              )}
            </div>
          </div>


          {/* Saldo Titipan */}
          {cadet && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                Saldo Titipan (Uang Titipan Taruna)
              </h4>
              {credits.filter((c) => c.cadetId === cadet.id && c.balance > 0).length === 0 ? (
                <p className="text-xs text-slate-500">Tidak ada saldo titipan yang tersedia.</p>
              ) : (
                <>
                <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2 px-2.5">Pos</th>
                        <th className="py-2 px-2.5 text-right">Saldo</th>
                        <th className="py-2 px-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {credits
                        .filter((c) => c.cadetId === cadet.id && c.balance > 0)
                        .map((c) => (
                          <tr key={c.id}>
                            <td className="py-2 px-2.5 font-medium text-slate-900">
                              {categoryMap.get(c.categoryId)?.name ?? c.categoryId}
                            </td>
                            <td className="py-2 px-2.5 text-right num-amount font-semibold">{formatIDR(c.balance)}</td>
                            <td className="py-2 px-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => onRefundStart(c.categoryId, c.balance)}
                                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
                              >
                                Kembalikan
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <div className="sm:hidden space-y-2">
                  {credits
                    .filter((c) => c.cadetId === cadet.id && c.balance > 0)
                    .map((c) => (
                      <div key={c.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <p className="font-medium text-xs text-slate-900 truncate">{categoryMap.get(c.categoryId)?.name ?? c.categoryId}</p>
                          <p className="num-amount text-sm font-bold text-amber-700 whitespace-nowrap">{formatIDR(c.balance)}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRefundStart(c.categoryId, c.balance)}
                          className="mt-2 w-full px-3 py-2.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg min-h-[40px]"
                        >
                          Kembalikan
                        </button>
                      </div>
                    ))}
                </div>
                </>
              )}
            </div>
          )}

  {/* Dialog Refund Titipan */}
  {refundDialog}

          {/* Riwayat Pembayaran */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
              Riwayat Transaksi Pembayaran ({transactions.length})
            </h4>
            <div className="hidden sm:block overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2 px-2.5">Tanggal</th>
                    <th className="py-2 px-2.5">No. Kwitansi</th>
                    <th className="py-2 px-2.5">Uraian</th>
                    <th className="py-2 px-2.5">Metode</th>
                    <th className="py-2 px-2.5 text-right">Nominal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2 px-2.5 num-amount whitespace-nowrap">
                        {formatDateID(tx.date)}
                      </td>
                      <td className="py-2 px-2.5 font-mono whitespace-nowrap">{tx.referenceNo}</td>
                      <td className="py-2 px-2.5 text-slate-700">{tx.description}</td>
                      <td className="py-2 px-2.5 uppercase whitespace-nowrap">{tx.paymentMethod}</td>
                      <td className={`py-2 px-2.5 text-right num-amount font-semibold whitespace-nowrap ${tx.type === 'pengeluaran' ? 'text-red-700' : 'text-emerald-700'}`}>
                        {tx.type === 'pengeluaran' ? `-${formatIDR(tx.amount)}` : formatIDR(tx.amount)}
                      </td>
                    </tr>
                  ))}
                  {transactions.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        Belum ada transaksi pembayaran tercatat.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="sm:hidden space-y-2">
              {transactions.map((tx) => (
                <div key={tx.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-600 leading-snug">{tx.description}</p>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                        {formatDateID(tx.date)} · {tx.referenceNo}
                      </p>
                      <p className="text-[11px] uppercase text-slate-400">{tx.paymentMethod}</p>
                    </div>
                    <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (tx.type === 'pengeluaran' ? 'text-red-700' : 'text-emerald-700')}>
                      {tx.type === 'pengeluaran' ? '-' : ''}{formatIDR(tx.amount)}
                    </p>
                  </div>
                </div>
              ))}
              {transactions.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-500">Belum ada transaksi pembayaran tercatat.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
