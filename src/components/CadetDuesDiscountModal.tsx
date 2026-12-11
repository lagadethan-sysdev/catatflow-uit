import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import type { Invoice } from '../types/finance';
import { formatIDR, formatMonthLabel } from '../utils/financeRules';

/**
 * Dialog pemberian keringanan/beasiswa pada tagihan taruna.
 * Dipindah dari CadetDuesView.tsx (slice refactor presentasional);
 * state, handler submit, dan tombol pembuka tetap di CadetDuesView.
 */

type Props = {
  invoice: Invoice;
  amount: string;
  onAmountChange: (value: string) => void;
  reason: string;
  onReasonChange: (value: string) => void;
  error: string | null;
  submitting: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
};

export function CadetDuesDiscountModal({
  invoice,
  amount,
  onAmountChange,
  reason,
  onReasonChange,
  error,
  submitting,
  onSubmit,
  onClose,
}: Props) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-discount-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h3 id="modal-discount-title" className="text-base font-bold text-slate-900">
            Beasiswa / Keringanan Tagihan Taruna
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog keringanan tagihan"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-4 space-y-4">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
            <p className="font-bold text-slate-900">{invoice.cadetName}</p>
            <p className="text-slate-600">
              {invoice.categoryName} · {formatMonthLabel(invoice.periodMonth)}
            </p>
            <p className="num-amount text-slate-800">
              Tagihan Pokok: <strong>{formatIDR(invoice.totalAmount)}</strong> · Terbayar:{' '}
              <strong>{formatIDR(invoice.paidAmount)}</strong>
            </p>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="disc-amount" className="block text-xs font-semibold text-slate-700 mb-1">
              Nominal Potongan Beasiswa / Keringanan (Rp)
            </label>
            <CurrencyInput
              id="disc-amount"
              required
              value={amount}
              onValueChange={onAmountChange}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
            />
            <p className="text-[11px] text-slate-500 mt-1 num-amount">
              Sisa tagihan setelah potongan:{' '}
              <strong className="text-slate-900">
                {formatIDR(
                  Math.max(
                    0,
                    invoice.totalAmount -
                      Math.min(invoice.totalAmount, Math.max(0, Number(amount || 0))) -
                      invoice.paidAmount
                  )
                )}
              </strong>
            </p>
          </div>

          <div>
            <label htmlFor="disc-reason" className="block text-xs font-semibold text-slate-700 mb-1">
              Dasar / Alasan Beasiswa atau Keringanan
            </label>
            <input
              id="disc-reason"
              type="text"
              maxLength={140}
              required={Number(amount || 0) > 0}
              value={reason}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="Mis. Beasiswa Prestasi Taruna / Keringanan SK Kepala Sekolah"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
            >
              {submitting ? 'Menyimpan...' : 'Terapkan Keringanan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
