import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import type { TransactionType } from '../types/finance';

/**
 * Dialog input 1 baris manual / tempel CSV mutasi rekening koran bank.
 * Dipindah dari CashflowView.tsx (slice refactor presentasional);
 * state stmt*, handler submit, dan pembuka tetap di CashflowView.
 */

type FundOption = { id: string; name: string; accountInfo?: string };

type Props = {
  open: boolean;
  onClose: () => void;
  mode: 'manual' | 'csv';
  onModeChange: (mode: 'manual' | 'csv') => void;
  bankFundSources: FundOption[];
  activeFundSources: FundOption[];
  fundId: string;
  onFundIdChange: (id: string) => void;
  date: string;
  onDateChange: (value: string) => void;
  type: TransactionType;
  onTypeChange: (type: TransactionType) => void;
  amount: string;
  onAmountChange: (value: string) => void;
  ref_: string;
  onRefChange: (value: string) => void;
  desc: string;
  onDescChange: (value: string) => void;
  csvText: string;
  onCsvTextChange: (value: string) => void;
  error: string | null;
  submitting: boolean;
  onSubmit: (e: FormEvent) => void;
};

export function CashflowStatementModal({
  open,
  onClose,
  mode,
  onModeChange,
  bankFundSources,
  activeFundSources,
  fundId,
  onFundIdChange,
  date,
  onDateChange,
  type,
  onTypeChange,
  amount,
  onAmountChange,
  ref_,
  onRefChange,
  desc,
  onDescChange,
  csvText,
  onCsvTextChange,
  error,
  submitting,
  onSubmit,
}: Props) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-stmt-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h3 id="modal-stmt-title" className="text-base font-bold text-slate-900">
            Input / Impor Mutasi Rekening Koran Bank
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog mutasi rekening koran"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onModeChange('manual')}
            className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
              mode === 'manual'
                ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            Input 1 Baris Manual
          </button>
          <button
            type="button"
            onClick={() => onModeChange('csv')}
            className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
              mode === 'csv'
                ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            Tempel CSV Rekening Koran
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-4 space-y-3.5">
          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="stmt-fund" className="block text-xs font-semibold text-slate-700 mb-1">
              Rekening Bank
            </label>
            <select
              id="stmt-fund"
              value={fundId}
              onChange={(e) => onFundIdChange(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            >
              {(bankFundSources.length > 0 ? bankFundSources : activeFundSources).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}{f.accountInfo ? ` (${f.accountInfo})` : ''}
                </option>
              ))}
            </select>
          </div>

          {mode === 'manual' ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stmt-date" className="block text-xs font-semibold text-slate-700 mb-1">
                    Tanggal Mutasi
                  </label>
                  <input
                    id="stmt-date"
                    type="date"
                    required
                    value={date}
                    onChange={(e) => onDateChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="stmt-type" className="block text-xs font-semibold text-slate-700 mb-1">
                    Arah Mutasi
                  </label>
                  <select
                    id="stmt-type"
                    value={type}
                    onChange={(e) => onTypeChange(e.target.value as TransactionType)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="pemasukan">Kredit / Uang Masuk (+)</option>
                    <option value="pengeluaran">Debit / Uang Keluar (-)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stmt-amount" className="block text-xs font-semibold text-slate-700 mb-1">
                    Nominal Mutasi (Rp)
                  </label>
                  <CurrencyInput
                    id="stmt-amount"
                    required
                    value={amount}
                    onValueChange={onAmountChange}
                    placeholder="Contoh: 15000"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                  />
                </div>
                <div>
                  <label htmlFor="stmt-ref" className="block text-xs font-semibold text-slate-700 mb-1">
                    No. Referensi Bank
                  </label>
                  <input
                    id="stmt-ref"
                    type="text"
                    maxLength={80}
                    value={ref_}
                    onChange={(e) => onRefChange(e.target.value)}
                    placeholder="Mis. BNTT-ADM-01"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="stmt-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                  Uraian pada Rekening Koran
                </label>
                <input
                  id="stmt-desc"
                  type="text"
                  required
                  maxLength={240}
                  value={desc}
                  onChange={(e) => onDescChange(e.target.value)}
                  placeholder="Mis. TRF MASUK SPP / BIAYA ADMIN REKENING"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </>
          ) : (
            <div>
              <label htmlFor="stmt-csv" className="block text-xs font-semibold text-slate-700 mb-1">
                Tempel Baris Mutasi (Format: YYYY-MM-DD, Keterangan, Nominal +/-, NoRef)
              </label>
              <textarea
                id="stmt-csv"
                rows={6}
                value={csvText}
                onChange={(e) => onCsvTextChange(e.target.value)}
                placeholder={`2026-12-01, TRF SPP TARUNA, +250000, BNTT-101\n2026-12-01, BIAYA ADMIN BULANAN, -15000, ADM-12`}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50"
              />

            </div>
          )}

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
              {submitting ? 'Menyimpan...' : 'Simpan Mutasi Rek. Koran'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
