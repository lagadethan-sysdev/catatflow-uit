import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Eye,
  ImagePlus,
  Plus,
  RotateCcw,
  Search,
} from 'lucide-react';
import type { Cashflow, Category, FundSource, ProofStatus } from '../types/finance';
import { formatDateID, formatIDR, formatMonthLabel, hasProofAttachment } from '../utils/financeRules';
import { TableScrollHint } from './TableScrollHint';

/**
 * Tab Transaksi & Koreksi: peringatan SPJ, filter bar, tabel desktop + daftar mobile.
 * Dipindah dari CashflowView.tsx (slice refactor presentasional);
 * state filter, data hasil filter, dan seluruh aksi tetap di CashflowView.
 */

type Props = {
  transactions: Cashflow[];
  categories: Category[];
  fundSources: FundSource[];
  selectedMonth: string;
  monthLocked: boolean;
  missingProofCount: number;
  canRecord: boolean;
  canDelete: boolean;
  isMonthClosed: (periodMonth: string) => boolean;
  typeFilter: 'semua' | Cashflow['type'];
  onTypeFilterChange: (value: 'semua' | Cashflow['type']) => void;
  proofFilter: 'semua' | ProofStatus;
  onProofFilterChange: (value: 'semua' | ProofStatus) => void;
  categoryFilter: string;
  onCategoryFilterChange: (value: string) => void;
  fundFilter: string;
  onFundFilterChange: (value: string) => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onPreviewProof: (tx: Cashflow) => void;
  onAttachProof: (tx: Cashflow) => void;
  onCorrect: (tx: Cashflow) => void;
  onDelete: (txId: string) => void;
  onAddFirst: (type: Cashflow['type']) => void;
};

export function CashflowTransaksiTab({
  transactions,
  categories,
  fundSources,
  selectedMonth,
  monthLocked,
  missingProofCount,
  canRecord,
  canDelete,
  isMonthClosed,
  typeFilter,
  onTypeFilterChange,
  proofFilter,
  onProofFilterChange,
  categoryFilter,
  onCategoryFilterChange,
  fundFilter,
  onFundFilterChange,
  searchQuery,
  onSearchQueryChange,
  onPreviewProof,
  onAttachProof,
  onCorrect,
  onDelete,
  onAddFirst,
}: Props) {
  return (
    <>
      {missingProofCount > 0 && (
        <div className="mt-4 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Terdapat <strong>{missingProofCount} transaksi</strong> pada {formatMonthLabel(selectedMonth)} berstatus{' '}
              <strong>Tanpa Bukti</strong>. Lampirkan foto kuitansi/faktur agar lolos pemeriksaan SPJ.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onProofFilterChange(proofFilter === 'tanpa_bukti' ? 'semua' : 'tanpa_bukti')}
            className="px-2.5 py-1 text-xs font-semibold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-md whitespace-nowrap shrink-0"
          >
            {proofFilter === 'tanpa_bukti' ? 'Tampilkan Semua' : 'Saring Tanpa Bukti'}
          </button>
        </div>
      )}

      {/* Filter Bar: type pills dan dropdown memenuhi lebar satu baris penuh,
          supaya filter bisa dipindai sebagai satu kelompok, bukan kolom yang
          mengambang kanan. */}
      <div className="flex flex-col gap-2.5 py-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['semua', 'pemasukan', 'pengeluaran'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onTypeFilterChange(t)}
              className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                typeFilter === t
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t === 'semua' ? 'Semua Jenis' : t === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <select
            aria-label="Filter kelengkapan bukti SPJ"
            value={proofFilter}
            onChange={(e) => onProofFilterChange(e.target.value as 'semua' | ProofStatus)}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
          >
            <option value="semua">Semua Bukti SPJ</option>
            <option value="ada_bukti">Ada Bukti Foto</option>
            <option value="tanpa_bukti">Tanpa Bukti ({missingProofCount})</option>
          </select>

          <select
            aria-label="Filter sumber dana arus kas"
            value={fundFilter}
            onChange={(e) => onFundFilterChange(e.target.value)}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
          >
            <option value="semua">Semua Sumber Dana</option>
            {fundSources.map((fund) => (
              <option key={fund.id} value={fund.id}>
                {fund.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter kategori arus kas"
            value={categoryFilter}
            onChange={(e) => onCategoryFilterChange(e.target.value)}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
          >
            <option value="semua">Semua Kategori</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>

          <div className="relative flex-[1.3] min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Cari uraian / ref..."
              aria-label="Cari transaksi arus kas"
              className="pl-8 pr-2.5 py-1.5 text-xs w-full bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />
          </div>
        </div>
      </div>

      {/* High-Density Financial Table */}
      <div className="hidden lg:block overflow-x-auto">
        <TableScrollHint hideFrom="2xl" />
        <table className="w-full min-w-[900px] text-left border-collapse">
          <thead>
            <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
              <th className="py-3 px-2 whitespace-nowrap">Tanggal &amp; Ref</th>
              <th className="py-3 px-2 whitespace-nowrap">Sumber Dana</th>
              <th className="py-3 px-2">Kategori &amp; Uraian</th>
              <th className="py-3 px-2 whitespace-nowrap">Metode / Bukti SPJ</th>
              <th className="py-3 px-2 text-right whitespace-nowrap">Pemasukan</th>
              <th className="py-3 px-2 text-right whitespace-nowrap">Pengeluaran</th>
              {(canRecord || canDelete) && <th className="py-3 px-2 text-right whitespace-nowrap">Aksi</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {transactions.map((tx) => {
              const txLocked = isMonthClosed(tx.periodMonth);
              const hasProof = hasProofAttachment(tx);
              return (
                <tr key={tx.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-2 text-xs num-amount whitespace-nowrap">
                    <p className="text-slate-700 font-medium">{formatDateID(tx.date)}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 num-ref">{tx.referenceNo}</p>
                  </td>
                  <td className="py-3 px-2 text-xs font-medium text-slate-800 max-w-[140px]">
                    <span className="block leading-snug">{tx.fundSourceName || 'Kas Umum'}</span>
                  </td>
                  <td className="py-3 px-2 min-w-[180px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-semibold text-slate-900 leading-snug">{tx.categoryName}</p>
                      {tx.isCorrection && (
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                          Jurnal Koreksi
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 leading-snug">{tx.description}</p>
                    {tx.correctionReason && (
                      <p className="text-[11px] text-amber-800 mt-0.5">
                        Catatan koreksi: {tx.correctionReason}
                      </p>
                    )}
                  </td>
                  <td className="py-3 px-2 text-xs whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-slate-700">{tx.paymentMethod.toUpperCase()}</span>
                      {tx.bankReconciled && (
                        <span
                          title={`Cocok Rek. Koran (${tx.bankStatementRef || 'Terverifikasi'})`}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded"
                        >
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          Cocok Bank
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5">
                      {hasProof ? (
                        <button
                          type="button"
                          onClick={() => onPreviewProof(tx)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded transition-colors"
                        >
                          <Eye className="w-3 h-3" aria-hidden="true" />
                          Lihat Bukti
                        </button>
                      ) : (
                        <>
                          <span
                            title={tx.proofReason || 'Belum ada lampiran foto kuitansi/faktur'}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded"
                          >
                            Tanpa Bukti
                          </span>
                          {canRecord && (
                            <button
                              type="button"
                              onClick={() => onAttachProof(tx)}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-medium text-[#0F3D73] hover:underline"
                            >
                              <ImagePlus className="w-3 h-3" aria-hidden="true" />
                              Lampirkan
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-2 text-right num-amount font-semibold text-emerald-700 whitespace-nowrap">
                    {tx.type === 'pemasukan' ? formatIDR(tx.amount) : '-'}
                  </td>
                  <td className="py-3 px-2 text-right num-amount font-semibold text-slate-700 whitespace-nowrap">
                    {tx.type === 'pengeluaran' ? formatIDR(tx.amount) : '-'}
                  </td>
                  {(canRecord || canDelete) && (
                    <td className="py-3 px-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {canRecord && (
                          <button
                            type="button"
                            onClick={() => onCorrect(tx)}
                            aria-label={`Koreksi transaksi ${tx.referenceNo}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#0F3D73] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                            Koreksi
                          </button>
                        )}
                        {canDelete && !txLocked && (
                          <button
                            type="button"
                            onClick={() => onDelete(tx.id)}
                            aria-label={`Buat jurnal pembalikan untuk ${tx.referenceNo}`}
                            title="Balik transaksi — dokumen lama tetap tersimpan"
                            className="p-1.5 text-slate-400 hover:text-[#0F3D73] rounded-md transition-colors"
                          >
                            <RotateCcw className="w-4 h-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
            {transactions.length === 0 && (
              <tr>
                <td colSpan={canRecord || canDelete ? 7 : 6} className="py-10 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    Tidak ada catatan arus kas yang sesuai dengan filter periode {formatMonthLabel(selectedMonth)}.
                  </p>
                  {canRecord && !monthLocked && proofFilter === 'semua' && (
                    <button
                      type="button"
                      onClick={() => onAddFirst('pemasukan')}
                      className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Catat Transaksi Pertama
                    </button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="lg:hidden space-y-2">
        {transactions.map((tx) => {
          const txLocked = isMonthClosed(tx.periodMonth);
          const hasProof = hasProofAttachment(tx);
          return (
            <div key={tx.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 min-w-0">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-semibold text-xs text-slate-900 leading-snug">{tx.categoryName}</p>
                    {tx.isCorrection && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">Jurnal Koreksi</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug">{tx.description}</p>
                  {tx.correctionReason && (
                    <p className="text-[11px] text-amber-800">Catatan koreksi: {tx.correctionReason}</p>
                  )}
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {formatDateID(tx.date)} · {tx.referenceNo}
                  </p>
                  <p className="text-[11px] text-slate-400">{tx.fundSourceName || 'Kas Umum'} · {tx.paymentMethod.toUpperCase()}</p>
                </div>
                <p className={'num-amount text-sm font-bold whitespace-nowrap ' + (tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-slate-700')}>
                  {tx.type === 'pemasukan' ? '+' : '-'}{formatIDR(tx.amount)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {hasProof ? (
                  <button type="button" onClick={() => onPreviewProof(tx)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-[#0F3D73] bg-slate-50 border border-slate-200 rounded min-h-[40px]">
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />Lihat Bukti
                  </button>
                ) : (
                  <>
                    <span className="inline-flex items-center px-2 py-2 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">Tanpa Bukti</span>
                    {canRecord && (
                      <button type="button" onClick={() => onAttachProof(tx)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-[#0F3D73] min-h-[40px]">
                        <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />Lampirkan
                      </button>
                    )}
                  </>
                )}
                {canRecord && (
                  <button type="button" onClick={() => onCorrect(tx)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-[#0F3D73] bg-slate-50 border border-slate-200 rounded min-h-[40px]">
                    <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />Koreksi
                  </button>
                )}
                {canDelete && !txLocked && (
                  <button type="button" onClick={() => onDelete(tx.id)} className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-slate-500 border border-slate-300 rounded min-h-[40px]">
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />Balik
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {transactions.length === 0 && (
          <div className="py-8 text-center">
            <p className="text-xs font-medium text-slate-700">
              Tidak ada catatan arus kas yang sesuai dengan filter periode {formatMonthLabel(selectedMonth)}.
            </p>
            {canRecord && !monthLocked && proofFilter === 'semua' && (
              <button
                type="button"
                onClick={() => onAddFirst('pemasukan')}
                className="mt-3 inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg min-h-[40px]"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />Catat Transaksi Pertama
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
