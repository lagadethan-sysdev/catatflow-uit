import type { FormEvent } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import type { Category, PaymentMethod, ProofStatus, TransactionType } from '../types/finance';
import type { NavSection } from './Sidebar';

/**
 * Dialog pencatatan transaksi arus kas umum (bukan iuran taruna).
 * Dipindah dari CashflowView.tsx (slice refactor presentasional);
 * state form, handler submit/upload, dan pembuka tetap di CashflowView.
 */

type Props = {
  open: boolean;
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
  type: TransactionType;
  onTypeSwitch: (nextType: TransactionType) => void;
  categories: Category[];
  categoryId: string;
  onCategoryChange: (catId: string) => void;
  date: string;
  onDateChange: (value: string) => void;
  amount: string;
  onAmountChange: (value: string) => void;
  method: PaymentMethod;
  onMethodChange: (method: PaymentMethod) => void;
  fundSourceId: string;
  onFundSourceChange: (id: string) => void;
  activeFundSources: { id: string; name: string; accountInfo?: string }[];
  ref_: string;
  onRefChange: (value: string) => void;
  desc: string;
  onDescChange: (value: string) => void;
  proofStatus: ProofStatus;
  onProofStatusChange: (status: ProofStatus) => void;
  proofDataUrl: string;
  onProofDataUrlChange: (url: string) => void;
  proofFileName: string;
  onProofFileNameChange: (name: string) => void;
  proofReason: string;
  onProofReasonChange: (reason: string) => void;
  proofUploading: boolean;
  error: string | null;
  submitting: boolean;
  onProofFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSubmit: (e: FormEvent) => void;
};

export function CashflowAddModal({
  open,
  onClose,
  onNavigate,
  type,
  onTypeSwitch,
  categories,
  categoryId,
  onCategoryChange,
  date,
  onDateChange,
  amount,
  onAmountChange,
  method,
  onMethodChange,
  fundSourceId,
  onFundSourceChange,
  activeFundSources,
  ref_,
  onRefChange,
  desc,
  onDescChange,
  proofStatus,
  onProofStatusChange,
  proofDataUrl,
  onProofDataUrlChange,
  proofFileName,
  onProofFileNameChange,
  proofReason,
  onProofReasonChange,
  proofUploading,
  error,
  submitting,
  onProofFileChange,
  onSubmit,
}: Props) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-cashflow-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h3 id="modal-cashflow-title" className="text-base font-bold text-slate-900">
            Catat Transaksi Arus Kas Sekolah
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup formulir transaksi"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-5 space-y-4">
          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          <div>
            <span className="block text-xs font-semibold text-slate-700 mb-1.5">Jenis Arus Kas</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onTypeSwitch('pemasukan')}
                className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                  type === 'pemasukan'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Pemasukan Sekolah
              </button>
              <button
                type="button"
                onClick={() => onTypeSwitch('pengeluaran')}
                className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                  type === 'pengeluaran'
                    ? 'bg-red-700 text-white border-red-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Pengeluaran Sekolah
              </button>
            </div>
          </div>

          {type === 'pemasukan' && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
              <p className="font-semibold">Iuran taruna dicatat lewat menu Iuran Taruna.</p>
              <p className="mt-1 leading-relaxed">
                SPP, Sarpras, Komite, OSIS, dan Asuransi PKL tidak dicatat di sini agar tagihan
                taruna ikut lunas dan pemasukan tidak terhitung dua kali.
              </p>
              {categories.length === 0 && (
                <p className="mt-1.5 font-medium text-amber-800">
                  Belum ada kategori pemasukan umum. Tambahkan dulu di Akun &amp; Kategori.
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('cadets')}
                  className="px-2.5 py-1.5 font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-md"
                >
                  Buka Iuran Taruna
                </button>
                {categories.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('settings')}
                    className="px-2.5 py-1.5 font-semibold text-[#0F3D73] bg-white hover:bg-slate-100 border border-slate-300 rounded-md"
                  >
                    Tambah Kategori Pemasukan
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="tx-category" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Kategori
              </label>
              <select
                id="tx-category"
                value={categoryId}
                onChange={(e) => onCategoryChange(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              >
                <option value="">-- Pilih Kategori --</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="tx-date" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Tanggal Transaksi
              </label>
              <input
                id="tx-date"
                type="date"
                value={date}
                onChange={(e) => onDateChange(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="tx-amount" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Nominal (Rp)
              </label>
              <CurrencyInput
                id="tx-amount"
                required
                value={amount}
                onValueChange={onAmountChange}
                placeholder="Contoh: 4850000"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
            </div>

            <div>
              <label htmlFor="tx-method" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Metode Pembayaran
              </label>
              <select
                id="tx-method"
                value={method}
                onChange={(e) => onMethodChange(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              >
                <option value="transfer">Transfer Bank</option>
                <option value="tunai">Tunai Kasir</option>
                <option value="qris">QRIS Sekolah</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="tx-fund-source" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Sumber Dana / Kantong Kas
            </label>
            <select
              id="tx-fund-source"
              value={fundSourceId}
              onChange={(e) => onFundSourceChange(e.target.value)}
              required={activeFundSources.length > 0}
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
            <label htmlFor="tx-ref" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Nomor Referensi / Kwitansi (Opsional)
            </label>
            <input
              id="tx-ref"
              type="text"
              maxLength={50}
              value={ref_}
              onChange={(e) => onRefChange(e.target.value)}
              placeholder="Kosongkan untuk nomor urut (mis. KK-202611-003)"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>

          <div>
            <label htmlFor="tx-desc" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Uraian / Keterangan Transaksi
            </label>
            <textarea
              id="tx-desc"
              rows={2}
              maxLength={240}
              value={desc}
              onChange={(e) => onDescChange(e.target.value)}
              placeholder="Mis. Pembayaran BPJS Kesehatan & Ketenagakerjaan bulan berjalan"
              required
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>

          {/* SPJ Proof Attachment Section */}
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Lampiran Foto Kuitansi / Faktur / Bukti Transfer (Wajib SPJ)
              </span>
            </div>

            {(method === 'transfer' || method === 'qris') && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                Transaksi {method.toUpperCase()} memerlukan bukti transfer agar dapat lolos Verifikasi Bank mingguan.
              </p>
            )}

            {proofStatus === 'ada_bukti' && (
              <div className="space-y-2">
                <label className="flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium text-[#0F3D73] bg-white hover:bg-slate-50 border border-dashed border-slate-300 rounded-lg cursor-pointer">
                  <ImagePlus className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {proofUploading
                      ? 'Mengompresi gambar...'
                      : proofDataUrl
                        ? `Ganti Foto (${proofFileName || 'bukti.jpg'})`
                        : 'Unggah Foto Kuitansi / Bukti Transfer (JPG/PNG)'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void onProofFileChange(e)}
                    className="sr-only"
                  />
                </label>

                {proofDataUrl && (
                  <div className="flex items-center justify-between gap-3 p-2 bg-white border border-slate-200 rounded-lg">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={proofDataUrl}
                        alt="Pratinjau lampiran bukti transaksi"
                        className="w-12 h-12 object-cover rounded border border-slate-200 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-800 truncate">{proofFileName}</p>
                        <p className="text-[11px] text-emerald-700">Siap dilampirkan untuk SPJ</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onProofDataUrlChange('');
                        onProofFileNameChange('');
                      }}
                      className="text-xs text-slate-500 hover:text-red-700 px-2 py-1"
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
                onChange={(e) => {
                  if (e.target.checked) {
                    onProofStatusChange('tanpa_bukti');
                  } else {
                    onProofStatusChange('ada_bukti');
                  }
                }}
                className="mt-0.5 rounded border-slate-300"
              />
              <span>
                <strong>Tandai Tanpa Bukti</strong> (agar terpantau saat pemeriksaan SPJ / bukti susulan)
              </span>
            </label>

            {proofStatus === 'tanpa_bukti' && (
              <div>
                <label htmlFor="tx-proof-reason" className="block text-[11px] font-semibold text-amber-900 mb-1">
                  Alasan Tanpa Bukti (Wajib diisi untuk catatan SPJ)
                </label>
                <input
                  id="tx-proof-reason"
                  type="text"
                  maxLength={200}
                  value={proofReason}
                  onChange={(e) => onProofReasonChange(e.target.value)}
                  placeholder="Mis. Nota toko menyusul / menunggu tangkapan layar transfer"
                  required
                  className="w-full px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || proofUploading}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] disabled:opacity-60 rounded-lg"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Transaksi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
