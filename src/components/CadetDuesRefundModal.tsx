import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import type { FundSource, PaymentMethod } from '../types/finance';
import { formatIDR } from '../utils/financeRules';

/**
 * Dialog pengembalian saldo titipan taruna.
 * Dipindah dari CadetDuesView.tsx (slice refactor presentasional);
 * state, handler submit, dan tombol pembuka tetap di CadetDuesView.
 */

type Props = {
  cadetName: string;
  categoryName: string;
  creditBalance: number;
  amount: string;
  onAmountChange: (value: string) => void;
  method: PaymentMethod;
  onMethodChange: (method: PaymentMethod) => void;
  fundSourceId: string;
  onFundSourceChange: (id: string) => void;
  fundSources: FundSource[];
  notes: string;
  onNotesChange: (notes: string) => void;
  error: string | null;
  submitting: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
};

export function CadetDuesRefundModal({
  cadetName,
  categoryName,
  creditBalance,
  amount,
  onAmountChange,
  method,
  onMethodChange,
  fundSourceId,
  onFundSourceChange,
  fundSources,
  notes,
  onNotesChange,
  error,
  submitting,
  onSubmit,
  onClose,
}: Props) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60" role="dialog" aria-modal="true" aria-label="Kembalikan saldo titipan">
      <div className="w-full max-w-md bg-white rounded-xl shadow-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-slate-900">
            Refund Titipan — {cadetName} · {categoryName}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-800" aria-label="Tutup">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="space-y-4">
          <p className="text-xs text-slate-600">
            Saldo saat ini: <strong className="num-amount">{formatIDR(creditBalance)}</strong>. Pengembalian dicatat sebagai pengeluaran kas dan mengurangi titipan.
          </p>
          <div>
            <label htmlFor="refund-amount" className="block text-xs font-semibold text-slate-700 mb-1.5">Nominal refund (Rp)</label>
            <CurrencyInput
              id="refund-amount"
              required
              value={amount}
              onValueChange={onAmountChange}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="refund-method" className="block text-xs font-semibold text-slate-700 mb-1.5">Metode</label>
              <select
                id="refund-method"
                value={method}
                onChange={(e) => onMethodChange(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="tunai">Tunai</option>
                <option value="transfer">Transfer</option>
                <option value="qris">QRIS</option>
              </select>
            </div>
            <div>
              <label htmlFor="refund-fund" className="block text-xs font-semibold text-slate-700 mb-1.5">Sumber dana</label>
              <select
                id="refund-fund"
                value={fundSourceId}
                onChange={(e) => onFundSourceChange(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">(Default: ikuti asal)</option>
                {fundSources.filter((f) => f.active).map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="refund-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">Keterangan (wajib)</label>
            <input
              id="refund-notes"
              required
              value={notes}
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder="Mis. Taruna pindah, titipan dikembalikan ke wali"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
          {error && <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg">
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
            >
              {submitting ? 'Menyimpan…' : 'Kembalikan Titipan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
