import { useMemo, useState } from 'react';
import { Lock, Search, ShieldCheck } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { AuditAction, ROLE_LABELS } from '../types/finance';
import { formatDateID, formatIDR } from '../utils/financeRules';

const ACTION_LABELS: Record<AuditAction, string> = {
  catat_transaksi: 'Transaksi Arus Kas',
  koreksi_transaksi: 'Koreksi / Jurnal Pembalikan',
  unggah_bukti: 'Lampiran Bukti / Status SPJ',
  rekonsiliasi_bank: 'Verifikasi Transfer & Rekonsiliasi Bank',
  bayar_cicilan: 'Pembayaran / Cicilan',
  buat_tagihan: 'Penerbitan Tagihan',
  keringanan_tagihan: 'Beasiswa / Keringanan',
  kirim_wa: 'Notifikasi WhatsApp',
  ubah_anggaran: 'Pagu Anggaran',
  tutup_buku: 'Tutup Buku & Rekonsiliasi',
  kelola_panjar: 'Uang Muka / Panjar',
  kelola_tenggat: 'Kalender Tenggat',
  kelola_kategori: 'Kategori Keuangan',
  kelola_sumber_dana: 'Sumber Dana / Kantong Kas',
  kelola_taruna: 'Master Data Taruna',
  kelola_kelas: 'Master Data Kelas',
  buat_akun: 'Pembuatan Akun Staf',
  ubah_peran: 'Hak Akses RBAC',
};

export function AuditView() {
  const { auditLogs, cashflows } = useFinance();
  const [viewMode, setViewMode] = useState<'audit' | 'pembayaran'>('audit');
  const [actionFilter, setActionFilter] = useState<'semua' | AuditAction>('semua');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (actionFilter !== 'semua' && log.action !== actionFilter) return false;
      if (
        q &&
        !log.summary.toLowerCase().includes(q) &&
        !log.actorName.toLowerCase().includes(q) &&
        !log.actorEmail.toLowerCase().includes(q) &&
        !log.integrityHash.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [auditLogs, actionFilter, searchQuery]);

  const paymentHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cashflows.filter((tx) => {
      if (!tx.invoiceId && !tx.cadetId) return false;
      if (
        q &&
        !tx.description.toLowerCase().includes(q) &&
        !tx.referenceNo.toLowerCase().includes(q) &&
        !tx.recordedByName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [cashflows, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Encryption & Immutable Audit Trust Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Transparansi Audit Internal & Integritas Data Terenkripsi
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Setiap transaksi dan perubahan dicatat permanen (immutable — tidak dapat dihapus atau diubah melalui aturan keamanan Cloud Firestore) dengan sidik hash SHA-256 dan enkripsi AES-GCM untuk data sensitif wali murid.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono text-slate-600 shrink-0">
          <Lock className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          <span>AES-GCM-256 · SHA-256</span>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setViewMode('audit')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Jejak Audit Internal ({auditLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('pembayaran')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'pembayaran' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Histori Pembayaran Taruna ({paymentHistory.length})
            </button>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            {viewMode === 'audit' && (
              <select
                aria-label="Filter jenis aktivitas audit"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value as 'semua' | AuditAction)}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
              >
                <option value="semua">Semua Aktivitas</option>
                {Object.entries(ACTION_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            )}

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari uraian, petugas, hash..."
                aria-label="Cari catatan audit"
                className="pl-9 pr-3 py-2 text-xs w-full sm:w-64 bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
            </div>
          </div>
        </div>

        {viewMode === 'audit' ? (
          <div className="overflow-x-auto mt-4">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-3">Waktu</th>
                  <th className="py-3 px-3">Petugas & Peran</th>
                  <th className="py-3 px-3">Aktivitas & Rincian</th>
                  <th className="py-3 px-3 text-right">Nominal</th>
                  <th className="py-3 px-3 text-right">Sidik SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateID(log.createdAt)} · {log.createdAt.slice(11, 16)}
                    </td>
                    <td className="py-3 px-3 min-w-[170px]">
                      <p className="font-semibold text-slate-900 text-xs">{log.actorName}</p>
                      <p className="text-xs text-slate-500">{ROLE_LABELS[log.actorRole]}</p>
                    </td>
                    <td className="py-3 px-3 min-w-[260px]">
                      <p className="text-xs font-semibold text-[#0F3D73]">{ACTION_LABELS[log.action]}</p>
                      <p className="text-xs text-slate-700 mt-0.5">{log.summary}</p>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {log.amount > 0 ? formatIDR(log.amount) : '-'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-500 whitespace-nowrap">
                      {log.integrityHash.slice(0, 12)}…
                    </td>
                  </tr>
                ))}
                {filteredLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                      Belum ada catatan audit yang cocok.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto mt-4">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-3">Tanggal</th>
                  <th className="py-3 px-3">No. Kwitansi</th>
                  <th className="py-3 px-3">Rincian Pembayaran Taruna</th>
                  <th className="py-3 px-3">Metode · Penerima</th>
                  <th className="py-3 px-3 text-right">Nominal</th>
                  <th className="py-3 px-3 text-right">Hash Integritas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {paymentHistory.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateID(tx.date)}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono text-slate-800 whitespace-nowrap">
                      {tx.referenceNo}
                    </td>
                    <td className="py-3 px-3 min-w-[240px]">
                      <p className="font-semibold text-slate-900 text-xs">{tx.categoryName}</p>
                      <p className="text-xs text-slate-600 mt-0.5">{tx.description}</p>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                      {tx.paymentMethod.toUpperCase()} · {tx.recordedByName}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                      {formatIDR(tx.amount)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-500 whitespace-nowrap">
                      {tx.integrityHash.slice(0, 12)}…
                    </td>
                  </tr>
                ))}
                {paymentHistory.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      Belum ada histori pembayaran iuran taruna.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
