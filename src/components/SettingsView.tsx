import React, { useMemo, useState } from 'react';
import { CurrencyInput } from './CurrencyInput';
import { Check, Copy, Edit3, Landmark, Plus, RefreshCw, Shield, Trash2, UserPlus, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  BillingCycle,
  Category,
  FUND_KIND_LABELS,
  FundSource,
  FundSourceKind,
  ROLE_LABELS,
  TransactionType,
  UserRole,
} from '../types/finance';
import {
  canPerformAction,
  composeFundAccountInfo,
  computeAcademicYearReport,
  computeFundBalances,
  formatAcademicYearPeriod,
  formatCategorySchedule,
  formatIDR,
  splitFundAccountInfo,
} from '../utils/financeRules';

const ROLE_HINTS: Record<UserRole, string> = {
  bendahara: 'Mengelola keuangan harian: arus kas, tagihan taruna, dan anggaran.',
  staf: 'Membantu menerima cicilan taruna, mengirim pengingat WA, dan mencetak kwitansi.',
  auditor: 'Hanya dapat melihat laporan dan riwayat perubahan.',
  admin: 'Mengelola akun staf, data taruna dan kelas, serta kategori keuangan.',
};

/** `accountInfo` disimpan sebagai "Nama Bank · Nomor Rekening" agar data lama tetap terbaca. */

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
    updateCategory,
    toggleCategoryActive,
    deleteCategory,
    syncStandardCadetFeeCategories,
    updateStandardCadetCohortAmount,
    addFundSource,
    updateFundSourceDetails,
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
  const [fundBankName, setFundBankName] = useState('');
  const [fundAccountNumber, setFundAccountNumber] = useState('');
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
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [syncingStandardFees, setSyncingStandardFees] = useState(false);
  const [cohortYear, setCohortYear] = useState(String(new Date().getFullYear()));
  const [cohortAmountDrafts, setCohortAmountDrafts] = useState<Record<string, string>>({});

  // Edit Opening Balance modal state (Admin & Bendahara)
  const [editingFund, setEditingFund] = useState<FundSource | null>(null);
  const [editOpeningValue, setEditOpeningValue] = useState('');
  const [savingOpening, setSavingOpening] = useState(false);

  // Rename Fund Source modal state (Admin)
  const [renamingFund, setRenamingFund] = useState<FundSource | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameDescription, setRenameDescription] = useState('');
  const [renameKind, setRenameKind] = useState<FundSourceKind>('rekening_bank');
  const [renameBankName, setRenameBankName] = useState('');
  const [renameAccountNumber, setRenameAccountNumber] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [copiedFundId, setCopiedFundId] = useState<string | null>(null);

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

  const resetCategoryForm = () => {
    setEditingCategoryId(null);
    setCatName('');
    setCatType('pemasukan');
    setCatCycle('bulanan');
    setCatDueDay('10');
    setCatAmount('');
    setCatDesc('');
  };

  const openAddCategoryModal = () => {
    resetCategoryForm();
    setShowCatModal(true);
  };

  const openEditCategory = (cat: Category) => {
    setEditingCategoryId(cat.id);
    setCatName(cat.name);
    setCatType(cat.type);
    setCatCycle(cat.billingCycle ?? (cat.isRoutine ? 'bulanan' : 'insidental'));
    setCatDueDay(String(cat.dueDay || 10));
    setCatAmount(String(cat.defaultAmount || ''));
    setCatDesc(cat.description);
    setShowCatModal(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const isMonthly = catCycle === 'bulanan';
    const input = {
      name: catName,
      type: catType,
      isRoutine: isMonthly,
      billingCycle: catCycle,
      dueDay: isMonthly ? Number(catDueDay) : 0,
      defaultAmount: Number(catAmount) || 0,
      description: catDesc,
    };
    const ok = editingCategoryId
      ? await updateCategory(editingCategoryId, input)
      : await addCategory(input);
    if (ok) {
      setShowCatModal(false);
      resetCategoryForm();
    }
  };

  const handleSaveCohortAmount = async (categoryId: string, defaultAmount: number) => {
    const amount = Number(cohortAmountDrafts[categoryId] ?? defaultAmount);
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > 10000000000 || !/^\d{4}$/.test(cohortYear) || Number(cohortYear) < 2000 || Number(cohortYear) > 2100) return;
    if (await updateStandardCadetCohortAmount(categoryId, Number(cohortYear), amount)) {
      setCohortAmountDrafts((prev) => ({ ...prev, [categoryId]: String(amount) }));
    }
  };

  const handleSyncStandardFees = async () => {
    const confirmed = window.confirm('Terapkan tarif standar taruna?\n\nSPP: Rp250.000/bulan\nSarpras: Rp450.000/tahun\nKomite: Rp300.000/tahun\nOSIS: Rp100.000/tahun\nAsuransi PKL: Rp75.000\n\nTarif bersama akan ditetapkan ulang. Tarif khusus angkatan dan invoice lama tetap dipertahankan.');
    if (!confirmed) return;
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
      accountInfo: composeFundAccountInfo(fundBankName, fundAccountNumber),
      openingBalance: Number(fundOpeningBalance) || 0,
      description: fundDesc,
    });
    if (ok) {
      setShowFundModal(false);
      setFundName('');
      setFundKind('rekening_bank');
      setFundBankName('');
      setFundAccountNumber('');
      setFundOpeningBalance('');
      setFundDesc('');
    }
  };

  const openEditOpeningModal = (fund: FundSource) => {
    setEditingFund(fund);
    setEditOpeningValue(String(fund.openingBalance));
  };

  const openRenameModal = (fund: FundSource) => {
    const account = splitFundAccountInfo(fund.accountInfo);
    setRenamingFund(fund);
    setRenameValue(fund.name);
    setRenameDescription(fund.description);
    setRenameKind(fund.kind);
    setRenameBankName(account.bankName);
    setRenameAccountNumber(account.accountNumber);
  };

  const handleRenameFund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingFund) return;
    setSavingName(true);
    try {
      const ok = await updateFundSourceDetails(renamingFund.id, {
        name: renameValue,
        description: renameDescription,
        kind: renameKind,
        accountInfo: composeFundAccountInfo(renameBankName, renameAccountNumber),
      });
      if (ok) setRenamingFund(null);
    } finally {
      setSavingName(false);
    }
  };

  const handleCopyAccountNumber = (fundId: string, accountNumber: string) => {
    navigator.clipboard?.writeText(accountNumber).catch(() => {
      const textarea = document.createElement('textarea');
      textarea.value = accountNumber;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    });
    setCopiedFundId(fundId);
    window.setTimeout(() => setCopiedFundId((cur) => (cur === fundId ? null : cur)), 1500);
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
            Anda hanya dapat melihat. Hanya Admin Sistem yang bisa membuat akun dan mengubah peran staf.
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
              Pelaksana keuangan harian: input dan koreksi arus kas, buat tagihan dan cicilan taruna, atur anggaran, kirim WA, dan cetak laporan PDF.
            </p>
          </div>
          <div>
            <p className="font-bold text-slate-900">Admin Sistem</p>
            <p className="text-slate-600 mt-1">
              Membuat akun staf, mengelola data kelas dan taruna, serta menentukan kategori pemasukan dan pengeluaran sekolah.
            </p>
          </div>
          <div>
            <p className="font-bold text-slate-900">Staf Administrasi</p>
            <p className="text-slate-600 mt-1">
              Membantu menerima cicilan taruna, mengirim pengingat WhatsApp ke wali murid, dan mencetak kwitansi pembayaran.
            </p>
          </div>
          <div>
            <p className="font-bold text-slate-900">Auditor Internal</p>
            <p className="text-slate-600 mt-1">
              Hanya dapat melihat dashboard, buku kas, tunggakan, riwayat audit, dan mencetak laporan PDF.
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
                Pisahkan saldo tiap pos dana untuk {formatAcademicYearPeriod(selectedMonth)}. Transaksi sebelum 1 Juli {ayReport.range.startYear} otomatis masuk Saldo Awal Tahun Ajaran.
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
              : 'Anda hanya dapat melihat. Admin Sistem dapat menambah sumber dana, sedangkan Admin dan Bendahara dapat menyesuaikan saldo awal.'}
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
                const account = splitFundAccountInfo(fund.accountInfo);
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
                      {account.bankName && (
                        <p className="text-slate-500 mt-0.5">{account.bankName}</p>
                      )}
                      {account.accountNumber && (
                        <div className="mt-0.5 inline-flex items-center gap-1">
                          <span className="num-account text-[13px] text-slate-800">{account.accountNumber}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopyAccountNumber(fund.id, account.accountNumber)}
                            aria-label={`Salin nomor rekening ${account.bankName || fund.name}`}
                            title="Salin nomor rekening"
                            className="p-0.5 text-slate-400 hover:text-[#0F3D73] rounded"
                          >
                            {copiedFundId === fund.id ? (
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                          {copiedFundId === fund.id && (
                            <span className="text-[10px] font-semibold text-emerald-700">Tersalin</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right num-amount text-xs text-slate-600 whitespace-nowrap">
                      {formatIDR(fund.openingBalance)}
                    </td>
                    <td className="py-3 px-3 text-right num-amount text-xs font-semibold text-[#0F3D73] whitespace-nowrap">
                      {formatIDR(ayRow?.openingBalanceAY ?? fund.openingBalance)}
                    </td>
                    <td className="py-3 px-3 text-right num-amount font-semibold text-slate-900 whitespace-nowrap">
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
                                onClick={() => openRenameModal(fund)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F3D73] hover:underline"
                              >
                                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                                Ubah
                              </button>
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
              Kategori Pemasukan & Pengeluaran
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Atur jenis pemasukan dan pengeluaran sekolah beserta tarif standarnya.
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
                onClick={openAddCategoryModal}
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
            Anda hanya dapat melihat. Hanya Bendahara yang bisa menambah atau mengubah kategori & kantong kas; Saldo Awal diubah Admin Sistem.
          </p>
        )}

        <div className="mt-4 rounded-lg border border-blue-100 bg-blue-50/60 p-4">
          <h3 className="text-sm font-semibold text-slate-900">Tarif iuran per angkatan</h3>
          <p className="mt-1 text-xs text-slate-600">Tarif khusus angkatan mengesampingkan tarif bersama saat menerbitkan invoice baru. Invoice yang sudah dibuat tidak berubah.</p>
          <label htmlFor="cohort-year" className="mt-3 block text-xs font-semibold text-slate-700">Tahun masuk angkatan</label>
          <input id="cohort-year" type="number" min="2000" max="2100" value={cohortYear} onChange={(e) => setCohortYear(e.target.value)} className="mt-1 w-36 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>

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
                  <td className="py-3 px-3 text-right num-amount text-slate-800 whitespace-nowrap">
                    {cat.defaultAmount > 0 ? formatIDR(cat.defaultAmount) : '-'}
                    {canManageCategories && cat.type === 'pemasukan' && cat.id.startsWith('cat-') && !['cat-bantuan', 'cat-pengembalian-panjar', 'cat-pendapatan-lain'].includes(cat.id) && (
                      <div className="mt-2 flex items-center justify-end gap-1.5">
                        <input
                          aria-label={`Tarif ${cat.name} untuk tahun masuk ${cohortYear}`}
                          inputMode="numeric"
                          value={(() => { const raw = cohortAmountDrafts[cat.id] ?? String(cat.cohortAmounts?.[cohortYear] ?? cat.defaultAmount); return raw === '' ? '' : raw.replace(/B(?=(d{3})+(?!d))/g, '.'); })()}
                          onChange={(e) => setCohortAmountDrafts((prev) => ({ ...prev, [cat.id]: e.target.value.replace(/[^0-9]/g, '') }))}
                          className="w-28 rounded border border-slate-300 px-2 py-1 text-right text-xs"
                        />
                        <button type="button" onClick={() => void handleSaveCohortAmount(cat.id, cat.defaultAmount)} className="rounded bg-blue-700 px-2 py-1 text-xs font-semibold text-white">Simpan</button>
                      </div>
                    )}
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
                          onClick={() => openEditCategory(cat)}
                          className="text-xs font-semibold text-[#0F3D73] hover:underline"
                        >
                          Ubah
                        </button>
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
                {editingCategoryId ? 'Ubah Kategori Pemasukan / Pengeluaran' : 'Tambah Kategori Pemasukan / Pengeluaran'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                aria-label="Tutup dialog kategori"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleSaveCategory} className="mt-4 space-y-3.5">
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
                  <CurrencyInput
                    id="cat-amt"
                    value={catAmount}
                    onValueChange={setCatAmount}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="cat-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                  Deskripsi Singkat
                </label>
                <textarea
                  id="cat-desc"
                  rows={3}
                  maxLength={200}
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Keterangan peruntukan pos keuangan (maks. 200 karakter)"
                  className="w-full px-3 py-2.5 text-sm leading-relaxed border border-slate-300 rounded-lg resize-y min-h-[96px] focus:outline-none focus:ring-2 focus:ring-[#0F3D73]/30 focus:border-[#0F3D73]"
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
                  <CurrencyInput
                    id="fund-opening"
                    value={fundOpeningBalance}
                    onValueChange={setFundOpeningBalance}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Transaksi sebelum 1 Juli otomatis masuk Saldo Awal Tahun Ajaran.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="fund-bank-name" className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Bank / Lokasi
                  </label>
                  <input
                    id="fund-bank-name"
                    maxLength={56}
                    value={fundBankName}
                    onChange={(e) => setFundBankName(e.target.value)}
                    placeholder="Mis. Bank NTT"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="fund-account" className="block text-xs font-semibold text-slate-700 mb-1">
                    Nomor Rekening
                  </label>
                  <input
                    id="fund-account"
                    maxLength={40}
                    inputMode="numeric"
                    value={fundAccountNumber}
                    onChange={(e) => setFundAccountNumber(e.target.value)}
                    placeholder="Mis. 20902832382038"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-account"
                  />
                </div>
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
                <CurrencyInput
                  id="settings-edit-opening"
                  required
                  value={editOpeningValue}
                  onValueChange={setEditOpeningValue}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-amount focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
                <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                  Perubahan dicatat di riwayat audit. Estimasi Saldo Awal per 1 Juli{' '}
                  {ayReport.range.startYear}:{' '}
                  <strong className="num-amount text-slate-800">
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

      {/* Rename Fund Source Modal (Admin) */}
      {renamingFund && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-rename-fund-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h3 id="modal-rename-fund-title" className="text-base font-bold text-slate-900">
                  Ubah Sumber Dana
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{renamingFund.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setRenamingFund(null)}
                aria-label="Tutup dialog ubah nama sumber dana"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleRenameFund} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="settings-rename-fund"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Nama Sumber Dana
                </label>
                <input
                  id="settings-rename-fund"
                  required
                  maxLength={80}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>
              <div>
                <label
                  htmlFor="settings-rename-kind"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Jenis Kantong Kas
                </label>
                <select
                  id="settings-rename-kind"
                  value={renameKind}
                  onChange={(e) => setRenameKind(e.target.value as FundSourceKind)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="rekening_bank">Rekening Bank</option>
                  <option value="pos_dana">Pos Dana Khusus</option>
                  <option value="kas_tunai">Kas Tunai</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="settings-rename-bank"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nama Bank / Lokasi
                  </label>
                  <input
                    id="settings-rename-bank"
                    maxLength={56}
                    value={renameBankName}
                    onChange={(e) => setRenameBankName(e.target.value)}
                    placeholder="Mis. Bank NTT"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label
                    htmlFor="settings-rename-account"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nomor Rekening
                  </label>
                  <input
                    id="settings-rename-account"
                    maxLength={40}
                    inputMode="numeric"
                    value={renameAccountNumber}
                    onChange={(e) => setRenameAccountNumber(e.target.value)}
                    placeholder="Mis. 20902832382038"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg num-account"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="settings-rename-desc"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Keterangan
                </label>
                <textarea
                  id="settings-rename-desc"
                  rows={3}
                  maxLength={200}
                  value={renameDescription}
                  onChange={(e) => setRenameDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F3D73]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setRenamingFund(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingName}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] rounded-lg disabled:opacity-60"
                >
                  {savingName ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
