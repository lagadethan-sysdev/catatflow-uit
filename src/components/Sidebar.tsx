import { useMemo, useState } from 'react';
import {
  Anchor,
  ArrowLeftRight,
  BookCheck,
  Building2,
  CalendarClock,
  ClipboardCheck,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  PieChart,
  Settings2,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { EMBLEM_IMAGE_PATH } from '../assets/emblem';
import { ROLE_LABELS, UserRole } from '../types/finance';
import { getRoutineDueReminders, getTodayISO } from '../utils/financeRules';

export type NavSection =
  | 'dashboard'
  | 'cashflow'
  | 'closing'
  | 'cadets'
  | 'advances'
  | 'budgets'
  | 'audit'
  | 'master'
  | 'settings';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const FINANCE_NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'cashflow', label: 'Arus Kas & BKU', icon: ArrowLeftRight },
  { id: 'closing', label: 'Tutup Buku', icon: BookCheck },
  { id: 'cadets', label: 'Iuran Taruna', icon: GraduationCap },
  { id: 'advances', label: 'Panjar & Tenggat', icon: CalendarClock },
  { id: 'budgets', label: 'Anggaran Sekolah', icon: PieChart },
  { id: 'audit', label: 'Histori & Audit', icon: ClipboardCheck },
];

const ADMIN_NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'master', label: 'Master Data', icon: Building2 },
  { id: 'settings', label: 'Akun & Kategori', icon: Settings2 },
];

export function Sidebar({ activeSection, onSelectSection, mobileOpen, onCloseMobile }: SidebarProps) {
  const {
    currentUser,
    mode,
    switchDemoRole,
    logout,
    signInWithGoogle,
    categories,
    cashflows,
    invoices,
    cashAdvances,
  } = useFinance();
  const [imgError, setImgError] = useState(false);
  const reminderCounts = useMemo(() => {
    const today = getTodayISO();
    const reminders = getRoutineDueReminders(categories, cashflows, invoices, today, 10, cashAdvances);
    // Satu sumber kebenaran: badge mengikuti severity dari getRoutineDueReminders, bukan
    // aturan tanggal sendiri, agar angkanya sama dengan panel pengingat di dashboard.
    const countOverdue = (kind: 'iuran_taruna' | 'panjar_kegiatan') =>
      reminders.filter((item) => item.kind === kind && item.severity === 'terlambat').length;
    return { cadets: countOverdue('iuran_taruna'), advances: countOverdue('panjar_kegiatan') };
  }, [categories, cashflows, invoices, cashAdvances]);

  const handleNav = (id: NavSection) => {
    onSelectSection(id);
    onCloseMobile();
  };

  const renderNavGroup = (items: typeof FINANCE_NAV_ITEMS) =>
    items.map((item) => {
      const Icon = item.icon;
      const active = activeSection === item.id;
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => handleNav(item.id)}
          aria-current={active ? 'page' : undefined}
          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
            active
              ? 'bg-white/14 text-white'
              : 'text-slate-300 hover:bg-white/8 hover:text-white'
          }`}
        >
          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{item.label}</span>
          {item.id === 'cadets' && reminderCounts.cadets > 0 && (
            <span aria-label={`${reminderCounts.cadets} tunggakan terlambat`} className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{reminderCounts.cadets}</span>
          )}
          {item.id === 'advances' && reminderCounts.advances > 0 && (
            <span aria-label={`${reminderCounts.advances} panjar terlambat`} className="ml-auto rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">{reminderCounts.advances}</span>
          )}
        </button>
      );
    });

  const sidebarContent = (
    <div className="h-full flex flex-col bg-[#0B1F3A] text-slate-100 w-64 shrink-0">
      {/* Brand Header */}
      <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-white p-1 flex items-center justify-center shrink-0">
            {!imgError ? (
              <img
                src={EMBLEM_IMAGE_PATH}
                alt="Lambang SMK Maritim Nusantara Kupang"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-contain"
              />
            ) : (
              <Anchor className="w-5 h-5 text-[#0B1F3A]" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white tracking-tight truncate">SiKeu Maritim</p>
            <p className="text-xs text-slate-300 truncate">SMK Maritim Kupang</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Tutup menu navigasi"
          className="lg:hidden inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-slate-300 hover:text-white rounded-md"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Menu Utama Keuangan" className="flex-1 px-3 py-5 space-y-5 overflow-y-auto">
        <div>
          <p className="px-3 mb-1.5 text-[11px] font-semibold text-slate-500">
            Keuangan Sekolah
          </p>
          <div className="space-y-1">{renderNavGroup(FINANCE_NAV_ITEMS)}</div>
        </div>

        <div className="pt-3 border-t border-white/10">
          <p className="px-3 mb-1.5 text-[11px] font-semibold text-slate-500">
            Administrasi Sistem
          </p>
          <div className="space-y-1">{renderNavGroup(ADMIN_NAV_ITEMS)}</div>
        </div>
      </nav>

      {/* Role & Account Footer */}
      <div className="p-4 border-t border-white/10 space-y-3">
        {mode === 'demo' && currentUser && (
          <div>
            <label htmlFor="demo-role-select" className="block text-xs text-slate-300 mb-1.5">
              Simulasi Peran (Mode Pratinjau)
            </label>
            <select
              id="demo-role-select"
              value={currentUser.role}
              onChange={(e) => switchDemoRole(e.target.value as UserRole)}
              className="w-full px-2.5 py-2 text-xs font-medium bg-[#132C4E] text-white border border-white/15 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              <option value="bendahara">Bendahara Sekolah</option>
              <option value="admin">Admin Sistem</option>
              <option value="staf">Staf Administrasi</option>
              <option value="auditor">Auditor Internal (Baca Saja)</option>
            </select>
          </div>
        )}

        {currentUser && (
          <div className="pt-1">
            <p className="text-sm font-semibold text-white truncate">{currentUser.displayName}</p>
            <p className="text-xs text-slate-300 truncate">
              {ROLE_LABELS[currentUser.role]}
            </p>
          </div>
        )}

        <div className="flex items-center gap-2 pt-1">
          {mode === 'demo' && (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="flex-1 px-3 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap"
            >
              Hubungkan Cloud
            </button>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/15 rounded-md transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Keluar
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">{sidebarContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/50" onClick={onCloseMobile} aria-hidden="true" />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
