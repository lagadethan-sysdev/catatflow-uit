import React, { useMemo, useState } from 'react';
import { Edit3, Landmark, Plus, RefreshCw, Shield, Trash2, UserPlus, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  BillingCycle,
  FUND_KIND_LABELS,
  FundSource,
  FundSourceKind,
  ROLE_LABELS,
  TransactionType,
  UserRole,
} from '../types/finance';
import {
  canPerformAction,
  computeAcademicYearReport,
  computeFundBalances,
  formatAcademicYearPeriod,
  formatCategorySchedule,
  formatIDR,
} from '../utils/financeRules';

const ROLE_HINTS: Record<UserRole, string> = {
  bendahara: 'Pelaksana operasional keuangan harian: arus kas, tagihan & cicilan taruna, pagu anggaran, dan WA.',
  staf: 'Membantu loket penerimaan cicilan taruna, pengingat WhatsApp wali murid, dan cetak kwitansi.',
  auditor: 'Akses baca-saja penuh atas seluruh laporan, jejak audit SHA-256, dan ekspor PDF.',
  admin: 'Membuat akun staf sesuai peran, mengelola master data taruna & kelas, sumber dana, serta kategori keuangan.',
};

export function SettingsView() {
  const {
    currentUser,
    selectedMonth,
    categories,
    fundSources,
    cashflows,
    users,
    staffInvites,
    addCategory,
    toggleCategoryActive,
    deleteCategory,
    syncStandardCadetFeeCategories,
    addFundSource,
    updateFundSourceOpeningBalance,
    toggleFundSourceActive,
    deleteFundSource,
    createStaffAccount,
    updateStaffInvite,
    deleteStaffInvite,
    updateUserRole,
  } = useFinance();

  // Create Staff Account modal state
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [accName, setAccName] = useState('');
  const [accEmail, setAccEmail] = useState('');
  const [accRole, setAccRole] = useState<UserRole>('bendahara');

  // Add Fund Source modal state
  const [showFundModal, setShowFundModal] = useState(false);
  const [fundName, setFundName] = useState('');
  const [fundKind, setFundKind] = useState<FundSourceKind>('rekening_bank');
  const [fundAccountInfo, setFundAccountInfo] = useState('');
  const [fundOpeningBalance, setFundOpeningBalance] = useState('');
  const [fundDesc, setFundDesc] = useState('');

  // Add Category modal state
  const [showCatModal, setShowCatModal] = useState(false);
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<TransactionType>('pemasukan');
  const [catCycle, setCatCycle] = useState<BillingCycle>('bulanan');
  const [catDueDay, setCatDueDay] = useState('10');
  const [catAmount, setCatAmount] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [syncingStandardFees, setSyncingStandardFees] = useState(false);

  // Edit Opening Balance modal state (Admin & Bendahara)
  const [editingFund, setEditingFund] = useState<FundSource | null>(null);
  const [editOpeningValue, setEditOpeningValue] = useState('');
  const [savingOpening, setSavingOpening] = useState(false);

  const canManageCategories = currentUser
    ? canPerformAction(currentUser.role, 'manage_categories')
    : false;
  const canManageRoles = currentUser ? canPerformAction(currentUser.role, 'manage_roles') : false;
  const canManageOpeningBalance = currentUser
    ? canPerformAction(currentUser.role, 'manage_opening_balance')
    : false;

  const fundBalanceMap = useMemo(() => {
    const list = computeFundBalances(fundSources, cashflows, selectedMonth);
    return new Map(list.map((b) => [b.fundId, b]));
  }, [fundSources, cashflows, selectedMonth]);

  const ayReport = useMemo(
    () => computeAcademicYearReport(cashflows, fundSources, selectedMonth),
    [cashflows, fundSources, selectedMonth]
  );

  const ayFundMap = useMemo(
    () => new Map(ayReport.fundRows.map((row) => [row.fundId, row])),
    [ayReport.fundRows]
  );

  const pendingInvites = useMemo(
    () => staffInvites.filter((inv) => !inv.claimed),
    [staffInvites]
  );

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await createStaffAccount({
      displayName: accName,
      email: accEmail,
      role: accRole,
    });
    if (ok) {
      setShowAccountModal(false);
      setAccName('');
      setAccEmail('');
      setAccRole('bendahara');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const isMonthly = catCycle === 'bulanan';
    const ok = await addCategory({
      name: catName,
      type: catType,
      isRoutine: isMonthly,
      billingCycle: catCycle,
      dueDay: isMonthly ? Number(catDueDay) : 0,
      defaultAmount: Number(catAmount) || 0,
      description: catDesc,
    });
    if (ok) {
      setShowCatModal(false);
      setCatName('');
      setCatCycle('bulanan');
      setCatAmount('');
      setCatDesc('');
    }
  };

  const handleSyncStandardFees = async () => {
    setSyncingStandardFees(true);
    try {
      await syncStandardCadetFeeCategories();
    } finally {
      setSyncingStandardFees(false);
    }
  };

  const handleAddFundSource = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await addFundSource({
      name: fundName,
      kind: fundKind,
      accountInfo: fundAccountInfo,
      openingBalance: Number(fundOpeningBalance) || 0,
      description: fundDesc,
    });
    if (ok) {
      setShowFundModal(false);
      setFundName('');
      setFundKind('rekening_bank');
      setFundAccountInfo('');
      setFundOpeningBalance('');
      setFundDesc('');
    }
  };

  const openEditOpeningModal = (fund: FundSource) => {
    setEditingFund(fund);
    setEditOpeningValue(String(fund.openingBalance));
  };

  const handleSaveOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFund) return;
    const numericVal = Number(editOpeningValue);
    if (!Number.isFinite(numericVal) || numericVal < 0) return;
    setSavingOpening(true);
    try {
      const ok = await updateFundSourceOpeningBalance(editingFund.id, Math.round(numericVal));
      if (ok) {
        setEditingFund(null);
      }
    } finally {
      setSavingOpening(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Staff Account Creation & RBAC Management (Primary Admin Duty) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex items-start gap-3">
            <Shield className="w-5 h-5 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Manajemen Akun Pengguna & Peran (RBAC)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Admin Sistem membuatkan akun staf sekolah sesuai perannya masing-masing. Saat staf login Google untuk pertama kali, peran otomatis aktif sesuai penetapan Admin.
              </p>
            </div>
          </div>
          {canManageRoles && (
            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              Buat Akun Baru
            </button>
          )}
        </div>

        {!canManageRoles && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mt-4">
            Mode baca-saja: hanya Admin Sistem yang berwenang membuat akun pengguna baru dan mengubah hak akses peran staf.
          </p>
        )}

        {/* Pre-Registered / Pending Login Staff Accounts */}
        {canManageRoles && (
          <div className="mt-5">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Akun Baru Dibuat (Siap Login Google · {pendingInvites.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Nama Staf</th>
                    <th className="py-2.5 px-3">Email Google Terdaftar</th>
                    <th className="py-2.5 px-3">Peran Ditugaskan</th>
                    <th className="py-2.5 px-3">Status Aktivasi</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {pendingInvites.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        {inv.displayName}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono text-slate-600 whitespace-nowrap">
                        {inv.email}
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        <select
                          aria-label={`Ubah peran pra-registrasi ${inv.displayName}`}
                          value={inv.role}
                          onChange={(e) =>
                            void updateStaffInvite(inv.id, e.target.value as UserRole, inv.active)
                          }
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-800"
                        >
                          <option value="bendahara">Bendahara Sekolah</option>
                          <option value="staf">Staf Administrasi</option>
                          <option value="auditor">Auditor Internal (Baca Saja)</option>
                          <option value="admin">Admin Sistem</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void updateStaffInvite(inv.id, inv.role, !inv.active)}
                          className={`font-semibold hover:underline ${
                            inv.active ? 'text-[#0F3D73]' : 'text-red-700'
                          }`}
                        >
                          {inv.active ? 'Siap Login (Nonaktifkan)' : 'Dinonaktifkan (Aktifkan)'}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void deleteStaffInvite(inv.id)}
                          aria-label={`Hapus akun pra-registrasi ${inv.displayName}`}
                          className="p-1 text-slate-400 hover:text-red-700 rounded transition-colors"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {pendingInvites.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-xs text-slate-500">
                        Belum ada akun pra-registrasi yang menunggu login. Klik &ldquo;Buat Akun Baru&rdquo; untuk mendaftarkan Bendahara, Staf TU, atau Auditor.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Active Signed-In Staff Accounts */}
        <div className="mt-6">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">
            Akun Aktif Terverifikasi ({users.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-3">Nama Staf</th>
                  <th className="py-3 px-3">Email Terverifikasi</th>
                  <th className="py-3 px-3">Peran Akses</th>
                  <th className="py-3 px-3">Status Akun</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {users.map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      {u.displayName}
                      {currentUser?.uid === u.uid && (
                        <span className="text-xs font-normal text-slate-500 ml-1.5">(Anda)</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono text-slate-600 whitespace-nowrap">
                      {u.email}
                    </td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      {canManageRoles && currentUser?.uid !== u.uid ? (
                        <select
                          aria-label={`Ubah peran untuk ${u.displayName}`}
                          value={u.role}
                          onChange={(e) => void updateUserRole(u.uid, e.target.value as UserRole, u.active)}
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-800"
                        >
                          <option value="bendahara">Bendahara Sekolah</option>
                          <option value="staf">Staf Administrasi</option>
                          <option value="auditor">Auditor Internal (Baca Saja)</option>
                          <option value="admin">Admin Sistem</option>
                        </select>
                      ) : (
                        <span className="font-semibold text-slate-800">{ROLE_LABELS[u.role]}</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      {canManageRoles && currentUser?.uid !== u.uid ? (
                        <button
                          type="button"
                          onClick={() => void updateUserRole(u.uid, u.role, !u.active)}
                          className={`font-semibold hover:underline ${
                            u.active ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {u.active ? 'Aktif (Nonaktifkan)' : 'Nonaktif (Aktifkan)'}
                        </button>
                      ) : (
                        <span className={u.active ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                          {u.active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Strict Segregation of Duties Matrix */}
        <div className="mt-6 pt-5 border-t border-slate-200 grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <p className="font-bold text-slate-900">Bendahara Sekolah</p>
            <p className="text-slate-600 mt-1">
              Pelaksana penuh keuangan harian: input & koreksi arus kas, buat tagihan & cicilan taruna, atur pagu anggaran, kirim WA, dan cetak laporan PDF.
            </p>
          </div>
          <div>
            <p className="font-bold text-slate-900">Admin Sistem</p>
            <p className="text-slate-600 mt-1">
              Membuat akun pengguna baru sesuai peran, mengelola master data kelas & taruna, serta menentukan kategori pemasukan dan pengeluaran sekolah.
            </p>
          </div>
          <div>
            <p className="font-bold text-slate-900">Staf Administrasi</p>
            <p className="text-slate-600 mt-1">
              Membantu loket penerimaan cicilan taruna, mengirim pengingat WhatsApp ke wali murid, dan mencetak kwitansi pembayaran.
            </p>
          </div>
          <div>
            <p className="font-bold text-slate-900">Auditor Internal</p>
            <p className="text-slate-600 mt-1">
              Akses baca-saja penuh atas dashboard, buku kas, tunggakan, jejak audit SHA-256, serta cetak laporan PDF.
            </p>
          </div>
        </div>
      </section>

      {/* Fund Sources / Kantong Kas Sekolah (Admin Controlled) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex items-start gap-3">
            <Landmark className="w-5 h-5 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Sumber Dana / Kantong Kas Sekolah
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Pisahkan pencatatan saldo berdasarkan pos dana dan periode {formatAcademicYearPeriod(selectedMonth)}. Mutasi sebelum 1 Juli {ayReport.range.startYear} otomatis ditambahkan ke Saldo Awal Tahun Ajaran.
              </p>
            </div>
          </div>
          {canManageCategories && (
            <button
              type="button"
              onClick={() => setShowFundModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Tambah Sumber Dana
            </button>
          )}
        </div>

        {!canManageCategories && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mt-4">
            {canManageOpeningBalance
              ? 'Bendahara Sekolah dapat menyesuaikan Saldo Awal setiap kantong kas. Penambahan atau penghapusan master sumber dana dilakukan oleh Admin Sistem.'
              : 'Mode baca-saja: hanya Admin Sistem yang berwenang menambah sumber dana dan Admin/Bendahara yang berwenang menyesuaikan saldo awal.'}
          </p>
        )}

        <div className="overflow-x-auto mt-4">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-3 px-3">Nama Sumber Dana</th>
                <th className="py-3 px-3">Jenis & Info Rekening</th>
                <th className="py-3 px-3 text-right">Saldo Awal Basis</th>
                <th className="py-3 px-3 text-right">Saldo Awal 1 Jul {ayReport.range.startYear}</th>
                <th className="py-3 px-3 text-right">Saldo Saat Ini</th>
                <th className="py-3 px-3">Status</th>
                {(canManageCategories || canManageOpeningBalance) && (
                  <th className="py-3 px-3 text-right">Aksi</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {fundSources.map((fund) => {
                const bal = fundBalanceMap.get(fund.id);
                const ayRow = ayFundMap.get(fund.id);
                return (
                  <tr key={fund.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 min-w-[200px]">
                      <p className="font-semibold text-slate-900">{fund.name}</p>
                      {fund.description && (
                        <p className="text-xs text-slate-500 mt-0.5">{fund.description}</p>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-700 whitespace-nowrap">
                      <p className="font-medium text-slate-900">{FUND_KIND_LABELS[fund.kind]}</p>
                      <p className="text-slate-500 mt-0.5">{fund.accountInfo || '-'}</p>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatIDR(fund.openingBalance)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs font-semibold text-[#0F3D73] whitespace-nowrap">
                      {formatIDR(ayRow?.openingBalanceAY ?? fund.openingBalance)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatIDR(bal?.currentBalance ?? fund.openingBalance)}
                    </td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      <span className={fund.active ? 'text-emerald-700 font-semibold' : 'text-slate-400 font-medium'}>
                        {fund.active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    {(canManageCategories || canManageOpeningBalance) && (
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          {canManageOpeningBalance && (
                            <button
                              type="button"
                              onClick={() => openEditOpeningModal(fund)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F3D73] hover:underline"
                            >
                              <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                              Ubah Saldo Awal
                            </button>
                          )}
                          {canManageCategories && (
                            <>
                              <button
                                type="button"
                                onClick={() => void toggleFundSourceActive(fund.id)}
                                className="text-xs font-semibold text-slate-700 hover:underline"
                              >
                                {fund.active ? 'Nonaktifkan' : 'Aktifkan'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteFundSource(fund.id)}
                                aria-label={`Hapus sumber dana ${fund.name}`}
                                className="p-1 text-slate-400 hover:text-red-700 rounded transition-colors"
                              >
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {fundSources.length === 0 && (
                <tr>
                  <td
                    colSpan={canManageCategories || canManageOpeningBalance ? 7 : 6}
                    className="py-8 text-center text-xs text-slate-500"
                  >
                    Belum ada sumber dana / kantong kas yang terdaftar.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Dynamic Income & Expense Categories (Admin Controlled) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Kategori Pemasukan & Pengeluaran Dinamis
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Khusus pengelolaan keuangan sekolah mandiri — atur tarif resmi pemasukan taruna (SPP bulanan Rp 250rb, Sarpras tahunan Rp 450rb, Komite tahunan Rp 300rb, OSIS tahunan Rp 100rb, Asuransi PKL kapal/darat Rp 75rb) dan pos pengeluaran operasional.
            </p>
          </div>
          {canManageCategories && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={syncingStandardFees}
                onClick={() => void handleSyncStandardFees()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F3D73] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingStandardFees ? 'animate-spin' : ''}`} aria-hidden="true" />
                {syncingStandardFees ? 'Menerapkan...' : 'Terapkan Tarif Standar Taruna'}
              </button>
              <button
                type="button"
                onClick={() => setShowCatModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Tambah Kategori
              </button>
            </div>
          )}
        </div>

        {!canManageCategories && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mt-4">
            Mode baca-saja: hanya Admin Sistem yang berwenang menambah atau mengubah kategori pemasukan dan pengeluaran.
          </p>
        )}

        <div className="overflow-x-auto mt-4">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-3 px-3">Nama Kategori</th>
                <th className="py-3 px-3">Jenis</th>
                <th className="py-3 px-3">Siklus & Jadwal Tagihan</th>
                <th className="py-3 px-3 text-right">Tarif Standar</th>
                <th className="py-3 px-3">Status</th>
                {canManageCategories && <th className="py-3 px-3 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {categories.map((cat) => (
                <tr key={cat.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-3 min-w-[220px]">
                    <p className="font-semibold text-slate-900">{cat.name}</p>
                    {cat.description && <p className="text-xs text-slate-500 mt-0.5">{cat.description}</p>}
                  </td>
                  <td className="py-3 px-3 text-xs whitespace-nowrap">
                    <span className={cat.type === 'pemasukan' ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                      {cat.type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                    {formatCategorySchedule(cat)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                    {cat.defaultAmount > 0 ? formatIDR(cat.defaultAmount) : '-'}
                  </td>
                  <td className="py-3 px-3 text-xs whitespace-nowrap">
                    <span className={cat.active ? 'text-emerald-700 font-semibold' : 'text-slate-400 font-medium'}>
                      {cat.active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  {canManageCategories && (
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void toggleCategoryActive(cat.id)}
                          className="text-xs font-semibold text-[#0F3D73] hover:underline"
                        >
                          {cat.active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteCategory(cat.id)}
                          aria-label={`Hapus kategori ${cat.name}`}
                          className="p-1 text-slate-400 hover:text-red-700 rounded transition-colors"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Create Staff Account Modal */}
      {showAccountModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-account-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-account-title" className="text-base font-bold text-slate-900">
                Buat Akun Pengguna Baru
              </h3>
              <button
                type="button"
                onClick={() => setShowAccountModal(false)}
                aria-label="Tutup dialog buat akun baru"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleCreateAccount} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="acc-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Lengkap Staf
                </label>
                <input
                  id="acc-name"
                  required
                  maxLength={100}
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder="Mis. Maria Fransiska L., S.E."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="acc-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  Email Akun Google
                </label>
                <input
                  id="acc-email"
                  type="email"
                  required
                  maxLength={120}
                  value={accEmail}
                  onChange={(e) => setAccEmail(e.target.value)}
                  placeholder="bendahara@smkmaritimkupang.sch.id"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label htmlFor="acc-role" className="block text-xs font-semibold text-slate-700 mb-1">
                  Peran Akses
                </label>
                <select
                  id="acc-role"
                  value={accRole}
                  onChange={(e) => setAccRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="bendahara">Bendahara Sekolah</option>
                  <option value="staf">Staf Administrasi</option>
                  <option value="auditor">Auditor Internal (Baca Saja)</option>
                  <option value="admin">Admin Sistem</option>
                </select>
                <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                  {ROLE_HINTS[accRole]}
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAccountModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                >
                  Simpan Akun
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Category Modal */}
      {showCatModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-cat-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-cat-title" className="text-base font-bold text-slate-900">
                Tambah Kategori Pemasukan / Pengeluaran
              </h3>
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                aria-label="Tutup dialog tambah kategori"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleAddCategory} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="cat-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Kategori
                </label>
                <input
                  id="cat-name"
                  required
                  maxLength={80}
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Mis. Pemeliharaan Simulator Navigasi"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="cat-type" className="block text-xs font-semibold text-slate-700 mb-1">
                  Jenis Arus Kas
                </label>
                <select
                  id="cat-type"
                  value={catType}
                  onChange={(e) => setCatType(e.target.value as TransactionType)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="pemasukan">Pemasukan Sekolah</option>
                  <option value="pengeluaran">Pengeluaran Sekolah</option>
                </select>
              </div>
              <div>
                <label htmlFor="cat-cycle" className="block text-xs font-semibold text-slate-700 mb-1">
                  Siklus Tagihan / Jadwal
                </label>
                <select
                  id="cat-cycle"
                  value={catCycle}
                  onChange={(e) => setCatCycle(e.target.value as BillingCycle)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="bulanan">Per Bulan (Rutin · Pengingat Jatuh Tempo)</option>
                  <option value="tahunan">Per Tahun (Tahun Ajaran Jul–Jun)</option>
                  <option value="saat_pkl">Saat PKL Kapal / Darat</option>
                  <option value="insidental">Insidental / Non-Rutin</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {catCycle === 'bulanan' && (
                  <div>
                    <label htmlFor="cat-due" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tanggal Jatuh Tempo (1–28)
                    </label>
                    <input
                      id="cat-due"
                      type="number"
                      min={1}
                      max={28}
                      value={catDueDay}
                      onChange={(e) => setCatDueDay(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                )}
                <div className={catCycle === 'bulanan' ? '' : 'col-span-2'}>
                  <label htmlFor="cat-amt" className="block text-xs font-semibold text-slate-700 mb-1">
                    Tarif Standar (Rp)
                  </label>
                  <input
                    id="cat-amt"
                    type="number"
                    min={0}
                    step={1}
                    value={catAmount}
                    onChange={(e) => setCatAmount(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="cat-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                  Deskripsi Singkat
                </label>
                <input
                  id="cat-desc"
                  maxLength={200}
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Keterangan peruntukan pos keuangan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCatModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                >
                  Simpan Kategori
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Fund Source Modal */}
      {showFundModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-fund-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 id="modal-fund-title" className="text-base font-bold text-slate-900">
                Tambah Sumber Dana / Kantong Kas
              </h3>
              <button
                type="button"
                onClick={() => setShowFundModal(false)}
                aria-label="Tutup dialog tambah sumber dana"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleAddFundSource} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="fund-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Sumber Dana / Kantong Kas
                </label>
                <input
                  id="fund-name"
                  required
                  maxLength={80}
                  value={fundName}
                  onChange={(e) => setFundName(e.target.value)}
                  placeholder="Mis. Rekening Bank BRI Sekolah"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="fund-kind" className="block text-xs font-semibold text-slate-700 mb-1">
                    Jenis Kantong Kas
                  </label>
                  <select
                    id="fund-kind"
                    value={fundKind}
                    onChange={(e) => setFundKind(e.target.value as FundSourceKind)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="rekening_bank">Rekening Bank</option>
                    <option value="pos_dana">Pos Dana Khusus</option>
                    <option value="kas_tunai">Kas Tunai</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="fund-opening" className="block text-xs font-semibold text-slate-700 mb-1">
                    Saldo Awal Basis (Rp)
                  </label>
                  <input
                    id="fund-opening"
                    type="number"
                    min={0}
                    step={1}
                    value={fundOpeningBalance}
                    onChange={(e) => setFundOpeningBalance(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Mutasi sebelum 1 Juli otomatis diakumulasi menjadi Saldo Awal Tahun Ajaran.
                  </p>
                </div>
              </div>
              <div>
                <label htmlFor="fund-account" className="block text-xs font-semibold text-slate-700 mb-1">
                  Info Rekening / Lokasi Brankas (Opsional)
                </label>
                <input
                  id="fund-account"
                  maxLength={100}
                  value={fundAccountInfo}
                  onChange={(e) => setFundAccountInfo(e.target.value)}
                  placeholder="Mis. Bank BRI · 0039-01-005512 atau Brankas Bendahara"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="fund-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                  Peruntukan / Keterangan Singkat
                </label>
                <input
                  id="fund-desc"
                  maxLength={200}
                  value={fundDesc}
                  onChange={(e) => setFundDesc(e.target.value)}
                  placeholder="Keterangan penggunaan dana pada kantong kas ini"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowFundModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg"
                >
                  Simpan Sumber Dana
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Opening Balance Modal (Admin & Bendahara) */}
      {editingFund && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-settings-opening-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h3 id="modal-settings-opening-title" className="text-base font-bold text-slate-900">
                  Ubah Saldo Awal Basis
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{editingFund.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingFund(null)}
                aria-label="Tutup dialog ubah saldo awal"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleSaveOpeningBalance} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="settings-edit-opening"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Saldo Awal Basis (Rp)
                </label>
                <input
                  id="settings-edit-opening"
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={editOpeningValue}
                  onChange={(e) => setEditOpeningValue(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
                <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                  Perubahan dicatat ke jejak audit SHA-256. Estimasi Saldo Awal per 1 Juli{' '}
                  {ayReport.range.startYear}:{' '}
                  <strong className="font-mono text-slate-800">
                    {formatIDR(
                      (Number.isFinite(Number(editOpeningValue)) ? Math.round(Number(editOpeningValue)) : 0) +
                        (ayFundMap.get(editingFund.id)?.priorNetBeforeAY ?? 0)
                    )}
                  </strong>
                  .
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingFund(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingOpening}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {savingOpening ? 'Menyimpan...' : 'Simpan Saldo Awal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
