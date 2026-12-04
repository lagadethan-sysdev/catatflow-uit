import { useState } from 'react';
import { ArrowRight, LogOut, ShieldAlert, UserX } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { SCHOOL_NAME } from '../types/finance';

/**
 * Layar ini muncul ketika login Google berhasil tetapi akun tidak punya hak masuk.
 *
 * Sebelum perbaikan K-1, pengguna seperti ini otomatis dibuatkan profil `auditor`
 * aktif dan langsung bisa membaca seluruh data keuangan serta data pribadi taruna.
 * Sekarang akses hanya diberikan lewat undangan yang dibuat Admin Sistem.
 */
export function AccessDeniedScreen() {
  const { accessBlock, logout } = useFinance();
  const [busy, setBusy] = useState(false);

  const reason = accessBlock?.reason ?? 'not_registered';
  const email = accessBlock?.email?.trim();

  const handleLogout = async () => {
    setBusy(true);
    try {
      await logout();
    } finally {
      setBusy(false);
    }
  };

  const isInactive = reason === 'inactive';
  const Icon = isInactive ? UserX : ShieldAlert;

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8 shadow-sm">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-lg bg-red-50 border border-red-100 flex items-center justify-center shrink-0">
            <Icon className="w-6 h-6 text-red-700" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500 mb-1">Portal Bendahara &amp; Administrasi</p>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {isInactive ? 'Akun Anda dinonaktifkan' : 'Akun ini belum terdaftar'}
            </h1>
          </div>
        </div>

        {email && (
          <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <p className="text-xs font-medium text-slate-500 mb-0.5">Akun Google yang dipakai</p>
            <p className="text-sm font-semibold text-slate-900 break-all">{email}</p>
          </div>
        )}

        <div className="mt-6 space-y-3 text-sm text-slate-700 leading-relaxed">
          {isInactive ? (
            <p>
              Profil Anda masih ada, tetapi statusnya tidak aktif sehingga seluruh data keuangan
              ditutup untuk akun ini. Hubungi <strong>Admin Sistem</strong> {SCHOOL_NAME} bila Anda
              masih membutuhkan akses.
            </p>
          ) : (
            <>
              <p>
                Login Google Anda sah, tetapi email ini belum memiliki profil staf di sistem keuangan{' '}
                {SCHOOL_NAME}. Demi keamanan data taruna, akun tidak dibuat otomatis.
              </p>
              <p>
                Mintalah <strong>Admin Sistem</strong> membuat undangan dengan alamat email di atas.
                Setelah undangan tersedia, keluar lalu masuk kembali dengan akun Google yang sama.
              </p>
            </>
          )}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleLogout}
          className="mt-8 w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          Keluar &amp; coba akun Google lain
          <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
        </button>

        <p className="mt-4 text-xs text-slate-500 leading-relaxed">
          Tidak ada data yang ditulis maupun diubah dari perangkat ini selama akses ditolak.
        </p>
      </div>
    </main>
  );
}
