import { useEffect, useMemo, useState } from 'react';
import { paginate } from '../utils/pagination';
import { Download, Search, ShieldCheck } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { TableScrollHint } from './TableScrollHint';
import {
  INTEGRITY_LABELS,
  IntegrityVerdict,
  summarizeVerdicts,
  verifyAuditChain,
  verifyAuditLogIntegrity,
  verifyCashflowIntegrity,
} from '../services/integrity';
import { AuditAction, ROLE_LABELS } from '../types/finance';
import { formatDateID, formatIDR, formatTimeID } from '../utils/financeRules';
const loadPdfReports = () => import('../utils/pdfReports');

const ACTION_LABELS: Record<AuditAction, string> = {
  catat_transaksi: 'Transaksi Arus Kas',
  koreksi_transaksi: 'Koreksi / Jurnal Pembalikan',
  unggah_bukti: 'Lampiran Bukti / Status SPJ',
  rekonsiliasi_bank: 'Verifikasi Transfer & Rekonsiliasi Bank',
  bayar_cicilan: 'Pembayaran / Cicilan',
  bayar_multi: 'Pembayaran Multi / Di Muka',
  refund_titipan: 'Refund Saldo Titipan',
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
  ubah_peran: 'Ubah Peran Pengguna',
};

const INTEGRITY_STYLES: Record<string, string> = {
  cocok: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  tidak_cocok: 'bg-red-50 text-red-800 border-red-200',
  tanpa_hash: 'bg-amber-50 text-amber-800 border-amber-200',
  gagal: 'bg-slate-100 text-slate-700 border-slate-300',
};

function IntegrityCell({
  verdict,
  verifying,
}: {
  verdict: IntegrityVerdict | undefined;
  verifying: boolean;
}) {
  if (verifying || !verdict) {
    return <span className="text-slate-400">memeriksa…</span>;
  }
  const status = verdict.status;
  const title =
    status === 'cocok'
      ? `Sidik tersimpan sama dengan hitung ulang: ${verdict.computed}`
      : status === 'tidak_cocok'
        ? `Tersimpan: ${verdict.stored}\nHitung ulang: ${verdict.computed}`
        : status === 'gagal'
          ? 'Verifikasi entri ini gagal dijalankan. Coba buka ulang halaman ini.'
          : 'Entri lama tidak memiliki sidik SHA-256 yang dapat diverifikasi.';
  return (
    <span className="inline-flex flex-col items-end gap-0.5" title={title}>
      <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold ${INTEGRITY_STYLES[status]}`}>
        {INTEGRITY_LABELS[status]}
      </span>
      <span className="text-[10px] text-slate-400">{verdict.stored.slice(0, 12) || '—'}…</span>
    </span>
  );
}

export function AuditView() {
  const { auditLogs, cashflows, dataWindow, currentUser } = useFinance();
  const [viewMode, setViewMode] = useState<'audit' | 'pembayaran'>('audit');
  const [actionFilter, setActionFilter] = useState<'semua' | AuditAction>('semua');
  const [searchQuery, setSearchQuery] = useState('');
  const [verifiedLogs, setVerifiedLogs] = useState<Record<string, IntegrityVerdict>>({});
  const [verifiedPayments, setVerifiedPayments] = useState<Record<string, IntegrityVerdict>>({});
  const [verifying, setVerifying] = useState(true);
  const [verifyProgress, setVerifyProgress] = useState({ done: 0, total: 0 });
  const [exportingAnchor, setExportingAnchor] = useState(false);

  // Paginasi client-side untuk tab Jejak Audit Internal: render hanya 25 entri
  // per halaman agar tabel tidak memuat seluruh jendela listener (hingga 400)
  // sekaligus. Jendela data (loadMoreData) tetap mengatur seberapa banyak dokumen
  // yang dimuat; paginasi mengatur seberapa banyak yang ditampilkan per halaman.
  const AUDIT_PAGE_SIZE = 25;
  const [auditPage, setAuditPage] = useState(1);
  const PAYMENT_PAGE_SIZE = 25;
  const [paymentPage, setPaymentPage] = useState(1);

  // Reset ke halaman 1 bila filter atau pencarian berubah. Halaman yang lebih
  // besar dari total saat data menipis ditangani oleh clamp di bawah.
  useEffect(() => {
    setAuditPage(1);
    setPaymentPage(1);
  }, [actionFilter, searchQuery, viewMode]);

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

  const auditPageSlice = paginate(filteredLogs, auditPage, AUDIT_PAGE_SIZE);
  const totalAuditPages = auditPageSlice.totalPages;
  const clampedAuditPage = auditPageSlice.page;
  const auditPageStart = auditPageSlice.pageStart;
  const auditPageLogs = auditPageSlice.pageItems;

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

  const paymentPageSlice = paginate(paymentHistory, paymentPage, PAYMENT_PAGE_SIZE);
  const totalPaymentPages = paymentPageSlice.totalPages;
  const clampedPaymentPage = paymentPageSlice.page;
  const paymentPageStart = paymentPageSlice.pageStart;
  const paymentPageTxs = paymentPageSlice.pageItems;

  // K-4: hitung ulang sidik untuk halaman yang TAMPIL saja (log halaman audit
  // + pembayaran halaman pembayaran). Cache verdict dikunci per id+hash
  // tersimpan: entri yang sidiknya berubah di bawah id yang sama (kasus
  // tamper) dianggap basi dan diverifikasi ulang — kunci-id-saja akan
  // terus menampilkan verdict lama selamanya. Pindah halaman/search pada
  // item yang sudah diperiksa tidak menghitung ulang, dan data baru hanya
  // memicu item barunya. Sebelumnya seluruh jendela (hingga ±8.400 sidik
  // SHA-256) diverifikasi ulang pada setiap perubahan, dengan render per
  // 25 entri di atas daftar 16.000 baris.
  useEffect(() => {
    let cancelled = false;
    const staleLogs = auditPageLogs.filter((log) => {
      const v = verifiedLogs[log.id];
      return !v || v.stored !== log.integrityHash;
    });
    const staleTxs = paymentPageTxs.filter((tx) => {
      const v = verifiedPayments[tx.id];
      return !v || v.stored !== tx.integrityHash;
    });
    if (staleLogs.length === 0 && staleTxs.length === 0) return;
    setVerifying(true);
    const total = staleLogs.length + staleTxs.length;
    setVerifyProgress({ done: 0, total });
    const logVerdicts: Record<string, IntegrityVerdict> = {};
    const txVerdicts: Record<string, IntegrityVerdict> = {};
    const tasks: Array<() => Promise<void>> = [
      ...staleLogs.map((log) => async () => {
        try {
          logVerdicts[log.id] = await verifyAuditLogIntegrity(log);
        } catch {
          logVerdicts[log.id] = { status: 'gagal', stored: log.integrityHash, computed: '' };
        }
      }),
      ...staleTxs.map((tx) => async () => {
        try {
          txVerdicts[tx.id] = await verifyCashflowIntegrity(tx);
        } catch {
          txVerdicts[tx.id] = { status: 'gagal', stored: tx.integrityHash, computed: '' };
        }
      }),
    ];
    const CHUNK = 25;
    const run = async () => {
      for (let i = 0; i < tasks.length; i += CHUNK) {
        await Promise.all(tasks.slice(i, i + CHUNK).map((task) => task()));
        if (cancelled) return;
        if (Object.keys(logVerdicts).length > 0) {
          setVerifiedLogs((prev) => ({ ...prev, ...logVerdicts }));
        }
        if (Object.keys(txVerdicts).length > 0) {
          setVerifiedPayments((prev) => ({ ...prev, ...txVerdicts }));
        }
        setVerifyProgress({ done: Math.min(i + CHUNK, tasks.length), total });
      }
      if (!cancelled) setVerifying(false);
    };
    void run();
    return () => {
      cancelled = true;
    };
    // verifiedLogs/verifiedPayments adalah cache yang dibaca untuk
    // menyaring item basi di awal efek; sengaja tidak ada di deps agar
    // menulis hasil tidak memicu putaran baru.
  }, [auditPageLogs, paymentPageTxs]);

  const checkedAuditCount = useMemo(
    () => auditLogs.filter((log) => verifiedLogs[log.id]).length,
    [auditLogs, verifiedLogs]
  );
  const integritySummary = useMemo(
    () =>
      summarizeVerdicts(
        auditLogs
          .filter((log) => verifiedLogs[log.id])
          .map((log) => verifiedLogs[log.id])
      ),
    [auditLogs, verifiedLogs]
  );

  const chainVerdict = useMemo(() => verifyAuditChain(auditLogs), [auditLogs]);

  const handleExportAnchor = async () => {
    setExportingAnchor(true);
    try {
      await (await loadPdfReports()).exportAuditChainAnchorPDF({
        logs: auditLogs,
        chainStatus: chainVerdict.status,
        chainDetail: chainVerdict.detail,
        windowTruncated: dataWindow.truncated.includes('auditLogs'),
        signerName: currentUser?.displayName ?? '',
      });
    } finally {
      setExportingAnchor(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Transparansi Audit Internal & Integritas Data
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Setiap transaksi tercatat permanen dan tidak dapat diubah atau dihapus. Sidik SHA-256 diperiksa saat halaman dibuka: <b>Konsisten</b> berarti isi dokumen masih sesuai sidik tersimpan — bukan tanda tangan digital. Kontak wali murid tersimpan terpisah dan tidak dapat dibaca Auditor.
            </p>
            <p className="text-[11px] text-slate-500 mt-1.5">
              Rantai diperiksa ulang di sini, tetapi belum ditandatangani server. Pengguna berakses tulis masih dapat menambah entri baru; mengubah atau menghapus entri lama akan terdeteksi. Simpan hasil <b>Unduh Bukti Rantai</b> secara berkala di luar aplikasi.
            </p>
            <p className="text-xs text-slate-700 mt-2 font-semibold" aria-live="polite">
              {verifying
                ? `Memeriksa sidik halaman tampil… (${verifyProgress.done}/${verifyProgress.total})`
                : `Jejak audit (sudah diperiksa ${checkedAuditCount} dari ${auditLogs.length} entri termuat): ${integritySummary.cocok} cocok · ${integritySummary.tidakCocok} tidak cocok · ${integritySummary.tanpaHash} tanpa hash${integritySummary.gagal > 0 ? ` · ${integritySummary.gagal} gagal diperiksa` : ''} (${integritySummary.persenCocok}% dari yang dapat diverifikasi)`}
            </p>
            <p
              className={`text-[11px] mt-1 ${
                chainVerdict.status === 'putus'
                  ? 'text-red-700 font-semibold'
                  : chainVerdict.status === 'bercabang'
                    ? 'text-amber-700 font-semibold'
                    : 'text-slate-500'
              }`}
            >
              Rantai hash: {chainVerdict.status.replace('_', ' ')} — {chainVerdict.detail}
            </p>
            {dataWindow.truncated.includes('auditLogs') && (
              <p className="text-[11px] text-amber-700 mt-1">
                Hanya {dataWindow.loaded.auditLogs ?? 400} entri audit terbaru yang dimuat. Tautan ke entri di luar jendela ini tidak dapat diperiksa, jadi status “utuh” berlaku untuk jendela tersebut — bukan seluruh riwayat.
              </p>
            )}
          </div>
        </div>

      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col gap-3 pb-5 border-b border-slate-200">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('audit')}
              className={`w-full px-3 py-2 text-center text-xs font-semibold rounded-md transition-colors ${
                viewMode === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Jejak Audit Internal ({auditLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('pembayaran')}
              className={`w-full px-3 py-2 text-center text-xs font-semibold rounded-md transition-colors ${
                viewMode === 'pembayaran' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Histori Pembayaran Taruna ({paymentHistory.length})
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            {viewMode === 'audit' && (
              <select
                aria-label="Filter jenis aktivitas audit"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value as 'semua' | AuditAction)}
                className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
              >
                <option value="semua">Semua Aktivitas</option>
                {Object.entries(ACTION_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            )}

            <div className="relative flex-[1.3] min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari uraian, petugas, hash..."
                aria-label="Cari catatan audit"
                className="pl-9 pr-3 py-2 text-xs w-full bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
              />
            </div>

            {viewMode === 'audit' && (
              <button
                type="button"
                onClick={() => void handleExportAnchor()}
                disabled={exportingAnchor || auditLogs.length === 0}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                {exportingAnchor ? 'Menyiapkan...' : 'Unduh Bukti Rantai'}
              </button>
            )}
          </div>
        </div>

        {viewMode === 'audit' ? (
          <>
          <div className="hidden xl:block overflow-x-auto mt-4">
            <TableScrollHint hideFrom="xl" />
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-3">Waktu</th>
                  <th className="py-3 px-3">Petugas & Peran</th>
                  <th className="py-3 px-3">Aktivitas & Rincian</th>
                  <th className="py-3 px-3 text-right">Nominal</th>
                  <th className="py-3 px-3 text-right">Verifikasi Sidik</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {auditPageLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 text-xs num-amount text-slate-600 whitespace-nowrap">
                      {formatDateID(log.createdAt)} · {formatTimeID(log.createdAt)}
                    </td>
                    <td className="py-3 px-3 min-w-[170px]">
                      <p className="font-semibold text-slate-900 text-xs">{log.actorName}</p>
                      <p className="text-xs text-slate-500">{ROLE_LABELS[log.actorRole]}</p>
                    </td>
                    <td className="py-3 px-3 min-w-[260px]">
                      <p className="text-xs font-semibold text-[#0F3D73]">{ACTION_LABELS[log.action]}</p>
                      <p className="text-xs text-slate-700 mt-0.5">{log.summary}</p>
                    </td>
                    <td className="py-3 px-3 text-right num-amount text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {log.amount > 0 ? formatIDR(log.amount) : '-'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs whitespace-nowrap">
                      <IntegrityCell verdict={verifiedLogs[log.id]} verifying={verifying} />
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
          <div className="xl:hidden space-y-2 mt-4">
            {auditPageLogs.map((log) => (
              <div key={log.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#0F3D73] leading-snug">{ACTION_LABELS[log.action]}</p>
                    <p className="text-[11px] text-slate-600 leading-snug">{log.summary}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {log.actorName} · {ROLE_LABELS[log.actorRole]}
                    </p>
                    <p className="text-[11px] num-amount text-slate-400">{formatDateID(log.createdAt)} · {formatTimeID(log.createdAt)}</p>
                  </div>
                  <div className="text-right shrink-0">
                    {log.amount > 0 && <p className="num-amount text-sm font-bold text-slate-900">{formatIDR(log.amount)}</p>}
                    <IntegrityCell verdict={verifiedLogs[log.id]} verifying={verifying} />
                  </div>
                </div>
              </div>
            ))}
            {filteredLogs.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-500">Belum ada catatan audit yang cocok.</p>
            )}
          </div>

          {totalAuditPages > 1 && (
            <nav
              aria-label="Paginasi jejak audit"
              className="mt-4 pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3"
            >
              <p className="text-xs text-slate-500 num-amount">
                Menampilkan {auditPageStart + 1}–{auditPageSlice.pageEnd} dari {filteredLogs.length} entri
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAuditPage(clampedAuditPage - 1)}
                  disabled={clampedAuditPage <= 1}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Sebelumnya
                </button>
                <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Halaman {clampedAuditPage} dari {totalAuditPages}
                </span>
                <button
                  type="button"
                  onClick={() => setAuditPage(clampedAuditPage + 1)}
                  disabled={clampedAuditPage >= totalAuditPages}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Selanjutnya
                </button>
              </div>
            </nav>
          )}
          </>
        ) : (
          <>
          <div className="hidden sm:block overflow-x-auto mt-4">
            <TableScrollHint hideFrom="2xl" />
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-3">Tanggal</th>
                  <th className="py-3 px-3">No. Kwitansi</th>
                  <th className="py-3 px-3">Rincian Pembayaran Taruna</th>
                  <th className="py-3 px-3">Metode · Penerima</th>
                  <th className="py-3 px-3 text-right">Nominal</th>
                  <th className="py-3 px-3 text-right">Verifikasi Sidik</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {paymentPageTxs.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 text-xs num-amount text-slate-600 whitespace-nowrap">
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
                    <td className="py-3 px-3 text-right num-amount font-semibold text-emerald-700 whitespace-nowrap">
                      {formatIDR(tx.amount)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs whitespace-nowrap">
                      <IntegrityCell verdict={verifiedPayments[tx.id]} verifying={verifying} />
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
          <div className="sm:hidden space-y-2 mt-4">
            {paymentHistory.map((tx) => (
              <div key={tx.id} className="rounded-lg border border-slate-200 bg-white p-3 min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="font-semibold text-xs text-slate-900 leading-snug">{tx.categoryName}</p>
                    <p className="text-[11px] text-slate-600 leading-snug">{tx.description}</p>
                    <p className="text-[11px] font-mono text-slate-400 mt-0.5">{formatDateID(tx.date)} · {tx.referenceNo}</p>
                    <p className="text-[11px] uppercase text-slate-400">{tx.paymentMethod} · {tx.recordedByName}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="num-amount text-sm font-bold text-emerald-700">{formatIDR(tx.amount)}</p>
                    <IntegrityCell verdict={verifiedPayments[tx.id]} verifying={verifying} />
                  </div>
                </div>
              </div>
            ))}
            {paymentHistory.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-500">Belum ada histori pembayaran iuran taruna.</p>
            )}
          </div>
          {totalPaymentPages > 1 && (
            <nav
              aria-label="Paginasi histori pembayaran"
              className="mt-4 pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3"
            >
              <p className="text-xs text-slate-500 num-amount">
                Menampilkan {paymentPageStart + 1}–{paymentPageSlice.pageEnd} dari {paymentHistory.length} pembayaran
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentPage(clampedPaymentPage - 1)}
                  disabled={clampedPaymentPage <= 1}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Sebelumnya
                </button>
                <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Halaman {clampedPaymentPage} dari {totalPaymentPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPaymentPage(clampedPaymentPage + 1)}
                  disabled={clampedPaymentPage >= totalPaymentPages}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Selanjutnya
                </button>
              </div>
            </nav>
          )}
          </>
        )}
      </section>
    </div>
  );
}
