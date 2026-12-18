import { lazy, Suspense, useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { VersionGuard } from './components/VersionGuard';
import { FinanceProvider, useFinance } from './context/FinanceContext';
import { LoginScreen } from './components/LoginScreen';
import { AccessDeniedScreen } from './components/AccessDeniedScreen';
import { NavSection, Sidebar } from './components/Sidebar';
const DashboardView = lazy(() => import('./components/DashboardView').then((module) => ({ default: module.DashboardView })));
function PrefetchRoutes() {
  useEffect(() => {
    let cancelled = false;
    // Sekuensial saat idle: tidak mengunduh kedelapan chunk sekaligus
    // berebut dengan sinkronisasi Firestore pertama. requestIdleCallback
    // bila tersedia; fallback timeout tetap.
    const loaders = [
      () => import('./components/CashflowView'),
      () => import('./components/ClosingView'),
      () => import('./components/CadetDuesView'),
      () => import('./components/AdvancesCalendarView'),
      () => import('./components/BudgetView'),
      () => import('./components/AuditView'),
      () => import('./components/MasterDataView'),
      () => import('./components/SettingsView'),
    ];
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    let idleId = 0;
    let timerId = 0;
    const runSequential = async () => {
      for (const load of loaders) {
        if (cancelled) return;
        try {
          await load();
        } catch {
          // Prefetch gagal hanya berarti navigasi pertama sedikit lebih lambat.
        }
        await new Promise<void>((resolve) => {
          if (ric) ric(resolve, { timeout: 2000 });
          else window.setTimeout(resolve, 250);
        });
      }
    };
    if (ric) {
      idleId = ric(() => void runSequential(), { timeout: 4000 });
    } else {
      timerId = window.setTimeout(() => void runSequential(), 1500);
    }
    return () => {
      cancelled = true;
      const cic = (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      if (idleId && cic) cic(idleId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, []);
  return null;
}
const CashflowView = lazy(() => import('./components/CashflowView').then((module) => ({ default: module.CashflowView })));
const ClosingView = lazy(() => import('./components/ClosingView').then((module) => ({ default: module.ClosingView })));
const CadetDuesView = lazy(() => import('./components/CadetDuesView').then((module) => ({ default: module.CadetDuesView })));
const AdvancesCalendarView = lazy(() => import('./components/AdvancesCalendarView').then((module) => ({ default: module.AdvancesCalendarView })));
const BudgetView = lazy(() => import('./components/BudgetView').then((module) => ({ default: module.BudgetView })));
const AuditView = lazy(() => import('./components/AuditView').then((module) => ({ default: module.AuditView })));
const MasterDataView = lazy(() => import('./components/MasterDataView').then((module) => ({ default: module.MasterDataView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((module) => ({ default: module.SettingsView })));
import { describeTruncation } from './services/listenerWindow';
import { getAcademicYearRange } from './utils/financeRules';

const SECTION_META: Record<NavSection, { title: string; titleSingkat: string }> = {
  dashboard: { title: 'Dashboard Keuangan', titleSingkat: 'Dashboard' },
  cashflow: { title: 'Arus Kas & Buku Kas Umum', titleSingkat: 'Arus Kas' },
  closing: { title: 'Tutup Buku & Rekonsiliasi Bank', titleSingkat: 'Tutup Buku' },
  cadets: { title: 'Iuran & Kelayakan Taruna', titleSingkat: 'Iuran Taruna' },
  advances: { title: 'Panjar Kegiatan & Kalender Tenggat', titleSingkat: 'Panjar' },
  budgets: { title: 'Pelaporan Anggaran', titleSingkat: 'Anggaran' },
  audit: { title: 'Histori & Audit Internal', titleSingkat: 'Audit' },
  master: { title: 'Master Data Taruna & Kelas', titleSingkat: 'Master Data' },
  settings: { title: 'Akun Pengguna & Kategori', titleSingkat: 'Pengaturan' },
};

function WorkspaceShell() {
  const {
    mode,
    authReady,
    currentUser,
    selectedMonth,
    setSelectedMonth,
    statusMessage,
    clearStatusMessage,
    errorMessage,
    clearErrorMessage,
    demoStorageError,
    clearDemoStorageError,
    dataWindow,
    loadMoreData,
    loadAllData,
  } = useFinance();

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Tab Arus Kas yang dibuka terakhir. Dashboard menunjuk ke Laporan TA, jadi
  // tautannya harus benar-benar membuka laporan itu, bukan daftar transaksi.
  const [tabArusKas, setTabArusKas] = useState<'transaksi' | 'bku' | 'bank' | 'tahun_ajaran'>('transaksi');

  // Pindah section. Arus Kas hanya membuka tab tertentu bila memang diminta
  // (tautan Laporan TA); navigasi lain selalu mendarat di daftar transaksi
  // supaya nama tombol dan isi halaman tidak berbeda.
  const pindahSection = (section: NavSection, tabArusKasTujuan?: 'transaksi' | 'bku' | 'bank' | 'tahun_ajaran') => {
    if (section === 'cashflow') setTabArusKas(tabArusKasTujuan ?? 'transaksi');
    setActiveSection(section);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-600">Memuat sistem keuangan sekolah...</p>
      </div>
    );
  }

  if (mode === 'unregistered') {
    return <AccessDeniedScreen />;
  }

  if (mode === 'unauthenticated' || !currentUser) {
    return <LoginScreen />;
  }

  const meta = SECTION_META[activeSection];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={pindahSection}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Single-Row Top Header Bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden inline-flex min-h-[44px] min-w-[44px] -ml-2 items-center justify-center text-slate-600 hover:text-slate-900 rounded-lg"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                <span className="sm:hidden">{meta.titleSingkat}</span>
                <span className="hidden sm:inline">{meta.title}</span>
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className="hidden md:inline-flex items-center px-2.5 py-2 min-h-[44px] text-xs font-semibold text-[#0F3D73] bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap"
              title="Periode pelaporan keuangan mengikuti Tahun Ajaran (Juli – Juni)"
            >
              TA {getAcademicYearRange(selectedMonth).label}
            </span>

            <label htmlFor="global-period-month" className="sr-only sm:not-sr-only sm:inline-flex sm:items-center text-xs font-medium text-slate-600 whitespace-nowrap">
              Periode
            </label>
            <input
              id="global-period-month"
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                if (e.target.value) setSelectedMonth(e.target.value);
              }}
              className="px-3 py-2 min-h-[44px] text-xs sm:text-sm font-mono font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
            />

          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {dataWindow.truncated.length > 0 && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900"
            >
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold mb-1">
                    Data dimuat sebagian: {describeTruncation(dataWindow.truncated)}
                  </p>
                  <p className="leading-relaxed">
                    {dataWindow.totalsIncomplete
                      ? 'Saldo kantong kas dan laporan tahunan belum dihitung dari seluruh riwayat. Muat seluruh data sebelum membaca angka saldo atau mengunduh laporan.'
                      : dataWindow.truncated.includes('cadets') || dataWindow.truncated.includes('cadetContacts')
                        ? 'Daftar taruna atau kontak wali hanya memuat sebagian data terbaru. Muat seluruh data sebelum mengelola atau memeriksa daftar lengkap.'
                        : 'Daftar dibatasi pada dokumen terbaru untuk menghemat kuota baca. Data lama dapat dimuat bila diperlukan.'}
                  </p>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => dataWindow.truncated.forEach((col) => loadMoreData(col))}
                    className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg whitespace-nowrap"
                  >
                    Muat lebih banyak
                  </button>
                  <button
                    type="button"
                    onClick={loadAllData}
                    title="Memuat seluruh riwayat. Kuota baca Firestore akan terpakai lebih besar."
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg whitespace-nowrap"
                  >
                    Muat semua
                  </button>
                </div>
              </div>
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              className="mb-5 px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900 flex items-center justify-between gap-3"
            >
              <span>{statusMessage}</span>
              <button
                type="button"
                onClick={clearStatusMessage}
                aria-label="Tutup pemberitahuan"
                className="text-emerald-700 hover:text-emerald-950"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-900 flex items-center justify-between gap-3"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={clearErrorMessage}
                aria-label="Tutup pesan kesalahan"
                className="text-red-700 hover:text-red-950"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {demoStorageError && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-900 flex items-center justify-between gap-3"
            >
              <span>{demoStorageError}</span>
              <button
                type="button"
                onClick={clearDemoStorageError}
                aria-label="Tutup peringatan penyimpanan demo"
                className="text-red-700 hover:text-red-950"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <Suspense fallback={<p role="status" className="py-10 text-center text-sm text-slate-500">Memuat bagian aplikasi...</p>}>
            {activeSection === 'dashboard' && (
              <>
                <DashboardView onNavigate={pindahSection} />
                <PrefetchRoutes />
              </>
            )}
            {activeSection === 'cashflow' && <CashflowView onNavigate={pindahSection} tabAwal={tabArusKas} />}
            {activeSection === 'closing' && <ClosingView />}
            {activeSection === 'cadets' && <CadetDuesView />}
            {activeSection === 'advances' && <AdvancesCalendarView />}
            {activeSection === 'budgets' && <BudgetView />}
            {activeSection === 'audit' && <AuditView />}
            {activeSection === 'master' && <MasterDataView />}
            {activeSection === 'settings' && <SettingsView />}
          </Suspense>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FinanceProvider>
        <WorkspaceShell />
        <VersionGuard />
      </FinanceProvider>
    </ErrorBoundary>
  );
}
