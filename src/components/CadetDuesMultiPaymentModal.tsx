import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import type {
  Cadet,
  CadetCredit,
  Category,
  FundSource,
  MultiPaymentPlan,
  PaymentMethod,
  UserProfile,
} from '../types/finance';
import { formatIDR, formatMonthLabel, getCadetCategoryAmount } from '../utils/financeRules';

/**
 * Dialog pembayaran multi-tagihan & di muka ( alokasi FIFO + saldo titipan ).
 * Dipindah dari CadetDuesView.tsx (slice refactor presentasional);
 * state form, memo rencana alokasi, handler submit, dan pembuka tetap di CadetDuesView.
 */

type Props = {
  cadets: Cadet[];
  cadetMap: Map<string, Cadet>;
  incomeCategories: Category[];
  fundSources: FundSource[];
  categoryMap: Map<string, Category>;
  cadetCredits: CadetCredit[];
  currentUser: UserProfile | null;
  cadetId: string;
  onCadetIdChange: (value: string) => void;
  catIds: string[];
  onCatIdsChange: (ids: string[]) => void;
  amount: string;
  onAmountChange: (value: string) => void;
  method: PaymentMethod;
  onMethodChange: (method: PaymentMethod) => void;
  fundSourceId: string;
  onFundSourceChange: (id: string) => void;
  plan: MultiPaymentPlan | null;
  error: string | null;
  submitting: boolean;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
};

export function CadetDuesMultiPaymentModal({
  cadets,
  cadetMap,
  incomeCategories,
  fundSources,
  categoryMap,
  cadetCredits,
  currentUser,
  cadetId,
  onCadetIdChange,
  catIds,
  onCatIdsChange,
  amount,
  onAmountChange,
  method,
  onMethodChange,
  fundSourceId,
  onFundSourceChange,
  plan,
  error,
  submitting,
  onSubmit,
  onClose,
}: Props) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60" role="dialog" aria-modal="true" aria-label="Bayar multi-tagihan dan di muka">
      <div className="w-full max-w-xl bg-white rounded-xl shadow-xl p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-slate-900">Bayar Multi-Tagihan & Di Muka</h3>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-800" aria-label="Tutup">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label htmlFor="multi-cadet" className="block text-xs font-semibold text-slate-700 mb-1.5">Taruna</label>
            <select
              id="multi-cadet"
              required
              value={cadetId}
              onChange={(e) => {
                const cadet = cadets.find((item) => item.id === e.target.value);
                onCadetIdChange(e.target.value);
                if (cadet) {
                  const amountValue = catIds.reduce((sum, categoryId) => {
                    const category = incomeCategories.find((item) => item.id === categoryId);
                    return sum + (category ? getCadetCategoryAmount(category, cadet.entryYear) : 0);
                  }, 0);
                  onAmountChange(String(amountValue));
                }
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            >
              <option value="">— Pilih taruna —</option>
              {cadets.map((c) => (
                <option key={c.id} value={c.id}>{c.fullName} · {c.nisn} · {c.className}</option>
              ))}
            </select>
          </div>
          <fieldset>
            <legend className="text-xs font-semibold text-slate-700 mb-1.5">Pos iuran (berurutan: tunggakan tertua dulu)</legend>
            <div className="space-y-1.5">
              {incomeCategories.map((cat) => (
                <label key={cat.id} className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={catIds.includes(cat.id)}
                    onChange={(e) => {
                      const nextIds = e.target.checked ? [...catIds, cat.id] : catIds.filter((id) => id !== cat.id);
                      onCatIdsChange(nextIds);
                      const cadet = cadetMap.get(cadetId);
                      if (cadet) {
                        const amountValue = nextIds.reduce((sum, id) => {
                          const category = incomeCategories.find((item) => item.id === id);
                          return sum + (category ? getCadetCategoryAmount(category, cadet.entryYear) : 0);
                        }, 0);
                        onAmountChange(String(amountValue));
                      }
                    }}
                  />
                  <span>{cat.name}</span>
                  <span className="text-slate-400">· {formatIDR(cadetId ? getCadetCategoryAmount(cat, cadetMap.get(cadetId)?.entryYear ?? 0) : cat.defaultAmount)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="multi-amount" className="block text-xs font-semibold text-slate-700 mb-1.5">Total pembayaran (Rp) — tunai/transfer sekaligus</label>
            <CurrencyInput
              id="multi-amount"
              required
              value={amount}
              onValueChange={onAmountChange}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="multi-method" className="block text-xs font-semibold text-slate-700 mb-1.5">Metode</label>
              <select
                id="multi-method"
                value={currentUser?.role === 'staf' ? 'tunai' : method}
                disabled={currentUser?.role === 'staf'}
                onChange={(e) => onMethodChange(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="tunai">Tunai</option>
                <option value="transfer">Transfer</option>
                <option value="qris">QRIS</option>
              </select>
            </div>
            <div>
              <label htmlFor="multi-fund" className="block text-xs font-semibold text-slate-700 mb-1.5">Sumber dana</label>
              <select
                id="multi-fund"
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
          {plan && plan.valid && (
            <div className="border border-slate-200 rounded-lg p-3 text-xs space-y-1">
              <p className="font-semibold text-slate-800">Rencana alokasi (FIFO tertua dulu)</p>
              {plan.allocations.length === 0 && <p className="text-slate-500">Tidak ada tunggakan — seluruh nominal menjadi saldo titipan.</p>}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-slate-500 font-semibold">
                      <th className="py-1 pr-2">Periode</th>
                      <th className="py-1 pr-2">Pos</th>
                      <th className="py-1 text-right">Nominal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.allocations.map((a) => (
                      <tr key={a.invoiceId} className="border-t border-slate-100">
                        <td className="py-1 pr-2">{formatMonthLabel(a.periodMonth)}</td>
                        <td className="py-1 pr-2">{a.categoryName}</td>
                        <td className="py-1 text-right num-amount">{formatIDR(a.amount)}</td>
                      </tr>
                    ))}
                    {plan.titipanAmount > 0 && (
                      <tr className="border-t border-slate-100 font-semibold">
                        <td className="py-1 pr-2" colSpan={2}>Sisa → Saldo Titipan</td>
                        <td className="py-1 text-right num-amount">{formatIDR(plan.titipanAmount)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {cadetId && catIds.length > 0 && (() => {
            const credits = cadetCredits.filter((c) => c.cadetId === cadetId && catIds.includes(c.categoryId) && c.balance > 0);
            if (credits.length === 0) return null;
            return (
              <p className="text-xs text-slate-600">
                Saldo titipan tersedia: {credits.map((c) => `${categoryMap.get(c.categoryId)?.name ?? c.categoryId} ${formatIDR(c.balance)}`).join('; ')}
              </p>
            );
          })()}
          {error && <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg">
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || !plan?.valid}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0F3D73] hover:bg-[#0B2F5C] rounded-lg disabled:opacity-50"
            >
              {submitting ? 'Menyimpan…' : 'Simpan Pembayaran Multi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
