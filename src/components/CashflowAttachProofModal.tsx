import type { FormEvent } from 'react';
import { ImagePlus, X } from 'lucide-react';
import type { Cashflow, ProofStatus } from '../types/finance';
import { formatIDR } from '../utils/financeRules';

/**
 * Dialog lampiran / penggantian bukti SPJ & transfer per transaksi.
 * Dipindah dari CashflowView.tsx (slice refactor presentasional);
 * state att*, handler upload/submit, dan target tetap di CashflowView.
 */

type Props = {
  target: Cashflow;
  error: string | null;
  proofStatus: ProofStatus;
  onProofStatusChange: (status: ProofStatus) => void;
  proofDataUrl: string;
  hasExistingProof: boolean;
  proofFileName: string;
  proofReason: string;
  onProofReasonChange: (value: string) => void;
  uploading: boolean;
  submitting: boolean;
  onProofFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
};

export function CashflowAttachProofModal({
  target,
  error,
  proofStatus,
  onProofStatusChange,
  proofDataUrl,
  hasExistingProof,
  proofFileName,
  proofReason,
  onProofReasonChange,
  uploading,
  submitting,
  onProofFileChange,
  onSubmit,
  onClose,
}: Props) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-attach-proof-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h3 id="modal-attach-proof-title" className="text-base font-bold text-slate-900">
            Lampiran Bukti SPJ / Transfer
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog lampiran bukti"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-4 space-y-4">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-0.5">
            <p className="font-bold text-slate-900">
              {target.referenceNo} · {target.categoryName}
            </p>
            <p className="text-slate-600">{target.description}</p>
            <p className="num-amount text-slate-800">
              {formatIDR(target.amount)} · {target.paymentMethod.toUpperCase()}
            </p>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          {proofStatus === 'ada_bukti' && (
            <div className="space-y-2.5">
              <label className="flex items-center justify-center gap-2 px-3 py-3 text-xs font-semibold text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-dashed border-slate-300 rounded-lg cursor-pointer">
                <ImagePlus className="w-4 h-4" aria-hidden="true" />
                <span>
                  {uploading
                    ? 'Mengompresi gambar...'
                    : proofDataUrl
                      ? `Ganti Foto (${proofFileName || 'bukti.jpg'})`
                      : hasExistingProof
                        ? `Ganti Foto (${proofFileName || 'bukti tersimpan'})`
                        : 'Pilih Foto Kuitansi / Bukti Transfer'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => void onProofFileChange(e)}
                  className="sr-only"
                />
              </label>
              {hasExistingProof && !proofDataUrl && (
                <p className="text-[11px] text-emerald-700">
                  Bukti sudah terlampir dan tersimpan. Pilih foto baru hanya bila ingin mengganti.
                </p>
              )}
              {proofDataUrl && (
                <div className="p-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-3">
                  <img
                    src={proofDataUrl}
                    alt="Pratinjau bukti baru"
                    className="w-16 h-16 object-cover rounded border border-slate-200 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">{proofFileName}</p>
                    <p className="text-[11px] text-emerald-700">Foto terkompresi siap disimpan</p>
                  </div>
                </div>
              )}
            </div>
          )}

          <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={proofStatus === 'tanpa_bukti'}
              onChange={(e) => onProofStatusChange(e.target.checked ? 'tanpa_bukti' : 'ada_bukti')}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>Tandai sebagai Tanpa Bukti (terpantau saat pemeriksaan SPJ)</span>
          </label>

          {proofStatus === 'tanpa_bukti' && (
            <div>
              <label htmlFor="att-proof-reason" className="block text-xs font-semibold text-amber-900 mb-1">
                Alasan Tanpa Bukti
              </label>
              <input
                id="att-proof-reason"
                type="text"
                required
                maxLength={200}
                value={proofReason}
                onChange={(e) => onProofReasonChange(e.target.value)}
                placeholder="Mis. Menunggu nota asli / bukti transfer wali murid"
                className="w-full px-3 py-2 text-xs border border-amber-300 rounded-lg"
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
              disabled={submitting || uploading}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Bukti'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
