import type { FormEvent } from 'react';
import { Edit3, RotateCcw, X } from 'lucide-react';
import type { Cashflow, PaymentMethod } from '../types/finance';
import { formatDateID, formatIDR } from '../utils/financeRules';

/**
 * Dialog jalur koreksi transaksi (perbaiki catatan / jurnal pembalikan contra).
 * Dipindah dari CashflowView.tsx (slice refactor presentasional);
 * state form, handler submit, dan pemilih target tetap di CashflowView.
 */

export type CorrectionMode = 'edit' | 'contra';

type Props = {
  target: Cashflow;
  isMonthClosed: (periodMonth: string) => boolean;
  mode: CorrectionMode;
  onModeChange: (mode: CorrectionMode) => void;
  desc: string;
  onDescChange: (value: string) => void;
  ref_: string;
  onRefChange: (value: string) => void;
  method: PaymentMethod;
  onMethodChange: (method: PaymentMethod) => void;
  reason: string;
  onReasonChange: (value: string) => void;
  contraDate: string;
  onContraDateChange: (value: string) => void;
  error: string | null;
  submitting: boolean;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
};

export function CashflowCorrectionModal({
  target,
  isMonthClosed,
  mode,
  onModeChange,
  desc,
  onDescChange,
  ref_,
  onRefChange,
  method,
  onMethodChange,
  reason,
  onReasonChange,
  contraDate,
  onContraDateChange,
  error,
  submitting,
  onSubmit,
  onClose,
}: Props) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-correct-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h3 id="modal-correct-title" className="text-base font-bold text-slate-900">
            Jalur Koreksi Transaksi (Bendahara)
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog koreksi transaksi"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
          <p className="font-semibold text-slate-900">
            {target.referenceNo} · {target.categoryName}
          </p>
          <p className="text-slate-600">{target.description}</p>
          <p className="num-amount text-slate-800">
            {formatDateID(target.date)} ·{' '}
            <strong className={target.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700'}>
              {target.type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} {formatIDR(target.amount)}
            </strong>
          </p>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={isMonthClosed(target.periodMonth)}
            onClick={() => onModeChange('edit')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-50 ${
              mode === 'edit'
                ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
            Perbaiki Catatan
          </button>
          <button
            type="button"
            onClick={() => onModeChange('contra')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
              mode === 'contra'
                ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Jurnal Pembalikan (Contra)
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-4 space-y-3.5">
          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          {mode === 'edit' ? (
            <>
              <p className="text-[11px] text-slate-500">
                Perbaikan keterangan, no. referensi, dan metode pembayaran tercatat permanen di Histori Audit. (Untuk mengubah nominal atau sumber dana, gunakan Jurnal Pembalikan lalu catat dengan benar.)
              </p>
              <div>
                <label htmlFor="corr-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                  Uraian Transaksi Diperbaiki
                </label>
                <input
                  id="corr-desc"
                  type="text"
                  required
                  maxLength={240}
                  value={desc}
                  onChange={(e) => onDescChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="corr-ref" className="block text-xs font-semibold text-slate-700 mb-1">
                    Nomor Referensi / Bukti
                  </label>
                  <input
                    id="corr-ref"
                    type="text"
                    required
                    maxLength={50}
                    value={ref_}
                    onChange={(e) => onRefChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="corr-method" className="block text-xs font-semibold text-slate-700 mb-1">
                    Metode Pembayaran
                  </label>
                  <select
                    id="corr-method"
                    value={method}
                    onChange={(e) => onMethodChange(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="transfer">Transfer Bank</option>
                    <option value="tunai">Tunai Kasir</option>
                    <option value="qris">QRIS Sekolah</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Sumber Dana / Kantong Kas
                </label>
                <p className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-700">
                  {target.fundSourceName || '—'}{' '}
                  <span className="text-xs text-slate-500">(tidak bisa diubah — pemindahan uang antar-akun harus lewat jurnal pembalikan)</span>
                </p>
              </div>
            </>
          ) : (
            <>
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Sistem akan menerbitkan transaksi lawan (<strong>{target.type === 'pemasukan' ? 'Pengeluaran' : 'Pemasukan'}</strong> sebesar <strong className="num-amount">{formatIDR(target.amount)}</strong>) dengan referensi <span className="font-mono">KOR-{target.referenceNo}</span> untuk membatalkan dampak saldo tanpa menghapus jejak lama. Berlaku juga untuk bulan yang sudah tutup buku.
              </div>
              <div>
                <label htmlFor="contra-date" className="block text-xs font-semibold text-slate-700 mb-1">
                  Tanggal Jurnal Pembalikan (Harus pada bulan terbuka)
                </label>
                <input
                  id="contra-date"
                  type="date"
                  required
                  value={contraDate}
                  onChange={(e) => onContraDateChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="corr-reason" className="block text-xs font-semibold text-slate-700 mb-1">
              Alasan Koreksi (Wajib untuk Audit Internal)
            </label>
            <textarea
              id="corr-reason"
              rows={2}
              required
              maxLength={240}
              value={reason}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="Mis. Salah pilih kantong kas / salah ketik nominal, diganti jurnal koreksi sesuai bukti transfer."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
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
              {submitting
                ? 'Memproses...'
                : mode === 'edit'
                  ? 'Simpan Perbaikan'
                  : 'Terbitkan Jurnal Pembalikan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
