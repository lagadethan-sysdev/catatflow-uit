import type { ChangeEvent, FormEvent } from 'react';
import { FileDown, ImagePlus, MessageCircle, X } from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import {
  STAMP_DUTY_AMOUNT_IDR,
  STAMP_DUTY_THRESHOLD_IDR,
  type Cadet,
  type FundSource,
  type Invoice,
  type PaymentMethod,
  type ProofStatus,
  type UserProfile,
} from '../types/finance';
import {
  formatIDR,
  formatMonthLabel,
  getInvoiceDiscount,
  getInvoiceNetAmount,
  getInvoiceRemaining,
  requiresStampDuty,
} from '../utils/financeRules';

/**
 * Dialog pencatatan pembayaran / cicilan iuran (termasuk layar kuitansi sukses).
 * Dipindah dari CadetDuesView.tsx (slice refactor presentasional);
 * state form, handler submit/upload, dan pembuka tetap di CadetDuesView.
 */

export type PaymentReceipt = {
  invoice: Invoice;
  amount: number;
  referenceNo: string;
  method: PaymentMethod;
};

type Props = {
  invoice: Invoice;
  receipt: PaymentReceipt | null;
  cadetMap: Map<string, Cadet>;
  currentUser: UserProfile | null;
  canSendWa: boolean;
  activeFundSources: FundSource[];
  error: string | null;
  amount: string;
  onAmountChange: (value: string) => void;
  method: PaymentMethod;
  onMethodChange: (method: PaymentMethod) => void;
  fundSourceId: string;
  onFundSourceChange: (id: string) => void;
  notes: string;
  onNotesChange: (value: string) => void;
  proofStatus: ProofStatus;
  onProofStatusChange: (status: ProofStatus) => void;
  proofDataUrl: string;
  onProofDataUrlChange: (url: string) => void;
  proofFileName: string;
  onProofFileNameChange: (name: string) => void;
  proofReason: string;
  onProofReasonChange: (reason: string) => void;
  proofUploading: boolean;
  submitting: boolean;
  onSubmit: (e: FormEvent) => void;
  onProofFileChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onPrintReceipt: (receipt: PaymentReceipt) => void;
  onSendReceiptWa: (receipt: PaymentReceipt) => void;
  onClose: () => void;
};

export function CadetDuesInstallmentModal({
  invoice,
  receipt,
  cadetMap,
  canSendWa,
  activeFundSources,
  error,
  amount,
  onAmountChange,
  method,
  onMethodChange,
  fundSourceId,
  onFundSourceChange,
  notes,
  onNotesChange,
  proofStatus,
  onProofStatusChange,
  proofDataUrl,
  onProofDataUrlChange,
  proofFileName,
  onProofFileNameChange,
  proofReason,
  onProofReasonChange,
  proofUploading,
  submitting,
  onSubmit,
  onProofFileChange,
  onPrintReceipt,
  onSendReceiptWa,
  onClose,
}: Props) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-installment-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h3 id="modal-installment-title" className="text-base font-bold text-slate-900">
            Catat Pembayaran / Cicilan Iuran
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog pembayaran cicilan"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {receipt ? (
          <div className="mt-5 space-y-4">
            <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
              <p className="font-bold">Pembayaran Berhasil Dicatat</p>
              <p className="text-xs mt-1">
                No. Kwitansi: <span className="font-mono font-semibold">{receipt.referenceNo}</span> ·
                Nominal: <span className="num-amount font-semibold">{formatIDR(receipt.amount)}</span> ·
                Status Tagihan:{' '}
                <strong className="uppercase">{receipt.invoice.status}</strong>
              </p>
            </div>
            {requiresStampDuty(receipt.amount) && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <strong>Wajib Bea Meterai {formatIDR(STAMP_DUTY_AMOUNT_IDR)} (UU No. 10/2020):</strong> Nominal
                penerimaan melebihi {formatIDR(STAMP_DUTY_THRESHOLD_IDR)}. Kuitansi cetak PDF menyertakan
                kolom Bea Meterai &amp; kotak tempel Meterai Rp 10.000.
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => onPrintReceipt(receipt)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
              >
                <FileDown className="w-4 h-4" aria-hidden="true" />
                Cetak Kwitansi PDF
              </button>
              {canSendWa && cadetMap.get(receipt.invoice.cadetId) && (
                <button
                  type="button"
                  onClick={() => onSendReceiptWa(receipt)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                >
                  <MessageCircle className="w-4 h-4" aria-hidden="true" />
                  Kirim Kuitansi WA
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Selesai
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="mt-5 space-y-4">
            <div className="text-xs text-slate-600 space-y-1 pb-3 border-b border-slate-100">
              <p className="text-sm font-bold text-slate-900">{invoice.cadetName}</p>
              <p>
                {invoice.categoryName} · {formatMonthLabel(invoice.periodMonth)}
              </p>
              <p className="num-amount">
                Tagihan Bersih: {formatIDR(getInvoiceNetAmount(invoice))}
                {getInvoiceDiscount(invoice) > 0
                  ? ` (Keringanan -${formatIDR(getInvoiceDiscount(invoice))})`
                  : ''}{' '}
                · Terbayar: {formatIDR(invoice.paidAmount)} · Sisa:{' '}
                <strong className="text-slate-900">{formatIDR(getInvoiceRemaining(invoice))}</strong>
              </p>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {error}
              </div>
            )}

            <div>
              <label htmlFor="pay-amount" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Nominal Pembayaran / Cicilan (Rp)
              </label>
              <CurrencyInput
                id="pay-amount"
                required
                value={amount}
                onValueChange={onAmountChange}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
              {requiresStampDuty(Number(amount)) && (
                <div className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                  <strong>Ketentuan Bea Meterai (UU No. 10/2020):</strong> Nominal pembayaran &gt;{' '}
                  {formatIDR(STAMP_DUTY_THRESHOLD_IDR)} — kuitansi cetak untuk orang tua dilengkapi kotak{' '}
                  <strong>Meterai {formatIDR(STAMP_DUTY_AMOUNT_IDR)}</strong>.
                </div>
              )}
              {invoice.allowInstallment && (
                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={() =>
                      onAmountChange(String(Math.ceil(getInvoiceRemaining(invoice) / 2)))
                    }
                    className="text-xs text-[#0F3D73] hover:underline font-medium"
                  >
                    Bayar 50% (Cicilan)
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => onAmountChange(String(getInvoiceRemaining(invoice)))}
                    className="text-xs text-[#0F3D73] hover:underline font-medium"
                  >
                    Lunasi Sisa Penuh
                  </button>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="pay-method" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Metode Pembayaran
              </label>
              <select
                id="pay-method"
                value={method}
                onChange={(e) => onMethodChange(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              >
                <option value="tunai">Tunai Loket Bendahara</option>
                <option value="transfer">Transfer Bank NTT / BRI</option>
                <option value="qris">QRIS Sekolah</option>
              </select>
            </div>

            <div>
              <label htmlFor="pay-fund-source" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Masuk ke Sumber Dana / Kantong Kas
              </label>
              <select
                id="pay-fund-source"
                value={fundSourceId}
                onChange={(e) => onFundSourceChange(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              >
                {activeFundSources.length === 0 && <option value="">Kas Umum</option>}
                {activeFundSources.map((fund) => (
                  <option key={fund.id} value={fund.id}>
                    {fund.name}{fund.accountInfo ? ` (${fund.accountInfo})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="pay-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Catatan Pembayaran (Opsional)
              </label>
              <input
                id="pay-notes"
                type="text"
                maxLength={240}
                value={notes}
                onChange={(e) => onNotesChange(e.target.value)}
                placeholder="Mis. Cicilan tahap 2 oleh orang tua taruna"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
            </div>

            {/* SPJ / Transfer Proof Attachment */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
              <span className="block text-xs font-semibold text-slate-800">
                Lampiran Bukti Pembayaran / Transfer (Wajib SPJ)
              </span>
              {(method === 'transfer' || method === 'qris') && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                  Verifikasi bank mingguan menuntut bukti transfer/QRIS dilampirkan.
                </p>
              )}
              {proofStatus === 'ada_bukti' && (
                <div className="space-y-2">
                  <label className="flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#0F3D73] bg-white hover:bg-slate-50 border border-dashed border-slate-300 rounded-lg cursor-pointer">
                    <ImagePlus className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {proofUploading
                        ? 'Mengompresi gambar...'
                        : proofDataUrl
                          ? `Ganti Foto (${proofFileName || 'bukti.jpg'})`
                          : 'Unggah Foto Bukti Transfer / Kuitansi'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => void onProofFileChange(e)}
                      className="sr-only"
                    />
                  </label>
                  {proofDataUrl && (
                    <div className="flex items-center justify-between gap-2 p-2 bg-white border border-slate-200 rounded-lg">
                      <div className="flex items-center gap-2 min-w-0">
                        <img
                          src={proofDataUrl}
                          alt="Pratinjau bukti pembayaran"
                          className="w-10 h-10 object-cover rounded border border-slate-200 shrink-0"
                        />
                        <p className="text-xs text-slate-800 truncate">{proofFileName}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onProofDataUrlChange('');
                          onProofFileNameChange('');
                        }}
                        className="text-xs text-slate-500 hover:text-red-700 px-1.5"
                      >
                        Hapus
                      </button>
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
                <span>
                  <strong>Tandai Tanpa Bukti</strong> (terpantau saat SPJ)
                </span>
              </label>
              {proofStatus === 'tanpa_bukti' && (
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={proofReason}
                  onChange={(e) => onProofReasonChange(e.target.value)}
                  placeholder="Alasan tanpa bukti (mis. Tunai loket — kuitansi cetak menyusul)"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                />
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting || proofUploading}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
              >
                {submitting ? 'Menyimpan…' : 'Simpan Pembayaran'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
