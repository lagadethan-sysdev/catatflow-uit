import { Check, Copy, MessageCircle, X } from 'lucide-react';
import type { Cadet, Invoice } from '../types/finance';

/**
 * Dialog notifikasi/kuitansi WhatsApp ke wali murid.
 * Dipindah dari CadetDuesView.tsx (slice refactor presentasional);
 * state, handler pembuka, dan pemanggil tetap di CadetDuesView.
 */

export type WaModalData = {
  cadet: Cadet;
  invoice?: Invoice;
  mode: 'single_invoice' | 'periodic_arrears' | 'receipt';
  phone: string;
  message: string;
};

type Props = {
  data: WaModalData;
  copied: boolean;
  onClose: () => void;
  onMessageChange: (message: string) => void;
  onCopy: () => void;
  onMarkSent: () => void;
};

export function CadetDuesWaModal({ data, copied, onClose, onMessageChange, onCopy, onMarkSent }: Props) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-wa-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h3 id="modal-wa-title" className="text-base font-bold text-slate-900">
            {data.mode === 'receipt'
              ? 'Kirim Kuitansi Pembayaran via WhatsApp'
              : 'Notifikasi Tagihan WhatsApp ke Wali Murid'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog WhatsApp"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <span className="font-semibold text-slate-900">{data.cadet.guardianName}</span> · Wali dari{' '}
              <span className="font-semibold text-slate-900">{data.cadet.fullName}</span>
            </div>
            <span className="font-mono text-slate-700">WA: +{data.phone || 'Belum diisi'}</span>
          </div>

          <div>
            <label htmlFor="wa-message-box" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Pratinjau Pesan (Dapat disunting sebelum dikirim)
            </label>
            <textarea
              id="wa-message-box"
              rows={11}
              value={data.message}
              onChange={(e) => onMessageChange(e.target.value)}
              className="w-full px-3 py-2.5 text-xs leading-relaxed bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => void onCopy()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Pesan Disalin' : 'Salin Teks'}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Tutup
              </button>
              <a
                href={`https://wa.me/${data.phone}?text=${encodeURIComponent(data.message)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void onMarkSent()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4" aria-hidden="true" />
                Buka WhatsApp & Catat Log
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
