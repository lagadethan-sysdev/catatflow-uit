import { X } from 'lucide-react';
import type { Cashflow } from '../types/finance';
import { formatDateID, formatIDR } from '../utils/financeRules';
import { ProofImage } from './ProofImage';

/**
 * Lightbox pratinjau bukti/kuitansi transaksi.
 * Dipindah dari CashflowView.tsx (slice refactor presentasional);
 * state target pratinjau dan aksi lampirkan tetap di CashflowView.
 */

type Props = {
  tx: Cashflow;
  canRecord: boolean;
  onAttach: (tx: Cashflow) => void;
  onClose: () => void;
};

export function CashflowProofPreview({ tx, canRecord, onAttach, onClose }: Props) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-proof-preview-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 id="modal-proof-preview-title" className="text-sm font-bold text-slate-900 truncate">
              Bukti Transaksi — {tx.referenceNo}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {tx.categoryName} · {formatIDR(tx.amount)} · {tx.proofFileName || 'Lampiran SPJ'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau bukti"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto bg-slate-50 flex items-center justify-center">
          <ProofImage
            tx={tx}
            alt={`Bukti kuitansi ${tx.referenceNo}`}
            className="max-w-full max-h-[58vh] rounded-lg border border-slate-200 bg-white"
          />
        </div>
        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between gap-2 bg-white">
          <span className="text-[11px] text-slate-500">
            Dicatat oleh {tx.recordedByName} ({formatDateID(tx.date)})
          </span>
          <div className="flex items-center gap-2">
            {canRecord && (
              <button
                type="button"
                onClick={() => onAttach(tx)}
                className="px-3 py-1.5 text-xs font-semibold text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg"
              >
                Ganti Lampiran
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
