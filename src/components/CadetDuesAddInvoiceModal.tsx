import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import { STAMP_DUTY_THRESHOLD_IDR, type Cadet, type Category } from '../types/finance';
import {
  formatCategorySchedule,
  formatIDR,
  getCategoryBillingCycle,
  getCadetCategoryAmount,
  requiresStampDuty,
} from '../utils/financeRules';

/**
 * Dialog pembuatan tagihan iuran taruna.
 * Dipindah dari CadetDuesView.tsx (slice refactor presentasional);
 * state form, handler submit, dan tombol pembuka tetap di CadetDuesView.
 */

type Props = {
  cadets: Cadet[];
  incomeCategories: Category[];
  cadetId: string;
  onCadetIdChange: (value: string) => void;
  categoryId: string;
  onCategoryIdChange: (value: string) => void;
  period: string;
  onPeriodChange: (value: string) => void;
  dueDate: string;
  onDueDateChange: (value: string) => void;
  amount: string;
  onAmountChange: (value: string) => void;
  discountAmount: string;
  onDiscountAmountChange: (value: string) => void;
  discountReason: string;
  onDiscountReasonChange: (value: string) => void;
  allowInstallment: boolean;
  onAllowInstallmentChange: (value: boolean) => void;
  notes: string;
  onNotesChange: (value: string) => void;
  onAddInvoice: (e: FormEvent) => void;
  onClose: () => void;
};

export function CadetDuesAddInvoiceModal({
  cadets,
  incomeCategories,
  cadetId,
  onCadetIdChange,
  categoryId,
  onCategoryIdChange,
  period,
  onPeriodChange,
  dueDate,
  onDueDateChange,
  amount,
  onAmountChange,
  discountAmount,
  onDiscountAmountChange,
  discountReason,
  onDiscountReasonChange,
  allowInstallment,
  onAllowInstallmentChange,
  notes,
  onNotesChange,
  onAddInvoice,
  onClose,
}: Props) {
  const selectedCadetForInvoice = cadets.find((cadet) => cadet.id === cadetId);
  const selectedCategoryForInvoice = incomeCategories.find((category) => category.id === categoryId);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-inv-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h3 id="modal-inv-title" className="text-base font-bold text-slate-900">
            Buat Tagihan Iuran Taruna
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup formulir buat tagihan"
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <form onSubmit={onAddInvoice} className="mt-4 space-y-3.5">
          <div>
            <label htmlFor="i-cadet" className="block text-xs font-semibold text-slate-700 mb-1">
              Taruna
            </label>
            <select
              id="i-cadet"
              required
              value={cadetId}
              onChange={(e) => {
                onCadetIdChange(e.target.value);
                const selected = cadets.find((cadet) => cadet.id === e.target.value);
                if (selected && selectedCategoryForInvoice) {
                  onAmountChange(String(getCadetCategoryAmount(selectedCategoryForInvoice, selected.entryYear) || 250000));
                }
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {cadets.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} ({c.className}, {c.entryYear ? c.entryYear : 'tahun masuk belum diisi'})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="i-cat" className="block text-xs font-semibold text-slate-700 mb-1">
              Jenis Iuran
            </label>
            <select
              id="i-cat"
              required
              value={categoryId}
              onChange={(e) => {
                onCategoryIdChange(e.target.value);
                const cat = incomeCategories.find((c) => c.id === e.target.value);
                if (cat) {
                  const cadet = cadets.find((item) => item.id === cadetId);
                  const amountValue = cadet ? getCadetCategoryAmount(cat, cadet.entryYear) : cat.defaultAmount;
                  if (amountValue > 0) onAmountChange(String(amountValue));
                  const cycle = getCategoryBillingCycle(cat);
                  if (cycle === 'saat_pkl') {
                    onAllowInstallmentChange(false);
                    onNotesChange('Premi asuransi perlindungan taruna saat pemberangkatan PKL kapal/darat');
                  } else {
                    onAllowInstallmentChange(true);
                    if (notes === 'Premi asuransi perlindungan taruna saat pemberangkatan PKL kapal/darat') {
                      onNotesChange('');
                    }
                  }
                }
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {incomeCategories.map((c) => (
                <option key={c.id} value={c.id}>
                {c.name}
                {(selectedCadetForInvoice ? getCadetCategoryAmount(c, selectedCadetForInvoice.entryYear) : c.defaultAmount) > 0
                  ? ` — ${formatIDR(selectedCadetForInvoice ? getCadetCategoryAmount(c, selectedCadetForInvoice.entryYear) : c.defaultAmount)}`
                  : ''} ({formatCategorySchedule(c)})
              </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="i-period" className="block text-xs font-semibold text-slate-700 mb-1">
                Periode Bulan
              </label>
              <input
                id="i-period"
                type="month"
                required
                value={period}
                onChange={(e) => onPeriodChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label htmlFor="i-due" className="block text-xs font-semibold text-slate-700 mb-1">
                Jatuh Tempo
              </label>
              <input
                id="i-due"
                type="date"
                required
                value={dueDate}
                onChange={(e) => onDueDateChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="i-amount" className="block text-xs font-semibold text-slate-700 mb-1">
                Nominal Tagihan Pokok (Rp)
              </label>
              <CurrencyInput
                id="i-amount"
                required
                value={amount}
                onValueChange={onAmountChange}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
              />
            </div>
            <div>
              <label htmlFor="i-discount" className="block text-xs font-semibold text-slate-700 mb-1">
                Beasiswa / Keringanan (Rp)
              </label>
              <CurrencyInput
                id="i-discount"
                value={discountAmount}
                onValueChange={onDiscountAmountChange}
                placeholder="0"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
              />
            </div>
          </div>
          {requiresStampDuty(Math.max(0, Number(amount || 0) - Number(discountAmount || 0))) && (
            <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Nominal tagihan bersih &gt; {formatIDR(STAMP_DUTY_THRESHOLD_IDR)}: apabila dibayar sekaligus &gt; Rp 5 jt, kuitansi cetak memuat kotak <strong>Meterai Rp 10.000 (UU 10/2020)</strong>.
            </p>
          )}
          {Number(discountAmount || 0) > 0 && (
            <div>
              <label htmlFor="i-discount-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Beasiswa / Keringanan
              </label>
              <input
                id="i-discount-reason"
                type="text"
                maxLength={140}
                value={discountReason}
                onChange={(e) => onDiscountReasonChange(e.target.value)}
                placeholder="Mis. Beasiswa Prestasi / Keringanan Ekonomi"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          )}
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={allowInstallment}
              onChange={(e) => onAllowInstallmentChange(e.target.checked)}
              className="rounded border-slate-300"
            />
            Izinkan pembayaran bertahap (kebijakan cicil biaya)
          </label>
          <div>
            <label htmlFor="i-notes" className="block text-xs font-semibold text-slate-700 mb-1">
              Keterangan
            </label>
            <input
              id="i-notes"
              type="text"
              maxLength={240}
              value={notes}
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder="Mis. Syarat administrasi PKL kapal"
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
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
            >
              Terbitkan Tagihan
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
