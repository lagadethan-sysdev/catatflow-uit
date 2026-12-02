import { useState } from 'react';
import { Anchor, ArrowRight, Lock, ShieldCheck } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { EMBLEM_IMAGE_PATH, SCHOOL_ADDRESS, SCHOOL_NAME } from '../types/finance';

export function LoginScreen() {
  const { signInWithGoogle, enterDemoMode, errorMessage } = useFinance();
  const [imgError, setImgError] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleGoogle = async () => {
    setBusy(true);
    try {
      await signInWithGoogle();
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async () => {
    setBusy(true);
    try {
      await enterDemoMode('bendahara');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 grid lg:grid-cols-12">
      {/* Left Institutional Brand Column */}
      <section className="lg:col-span-7 bg-[#0B1F3A] text-white p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-lg bg-white p-1.5 flex items-center justify-center shrink-0 border border-slate-200/20">
            {!imgError ? (
              <img
                src={EMBLEM_IMAGE_PATH}
                alt="Lambang SMK Maritim Nusantara Kupang"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-contain"
              />
            ) : (
              <Anchor className="w-7 h-7 text-[#0B1F3A]" aria-hidden="true" />
            )}
          </div>
          <div>
            <p className="text-xs text-slate-300 tracking-wide">Sistem Informasi Keuangan Sekolah</p>
            <p className="text-lg font-bold tracking-tight text-white">{SCHOOL_NAME}</p>
          </div>
        </div>

        <div className="my-12 max-w-xl">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight mb-5">
            Tata kelola arus kas, iuran taruna, dan anggaran sekolah secara real-time.
          </h1>
          <p className="text-base text-slate-300 leading-relaxed mb-8">
            Dirancang khusus untuk Bendahara dan staf administrasi SMK Maritim Nusantara Kupang:
            pencatatan cicilan transparan, verifikasi bebas tunggakan sebelum Ujian Semester, PKL di Kapal,
            maupun Pindah Sekolah, pengingat tagihan WhatsApp, dan cetak laporan resmi PDF.
          </p>

          <div className="grid sm:grid-cols-3 gap-6 pt-6 border-t border-white/15 text-sm">
            <div>
              <p className="font-semibold text-white mb-1">Enkripsi AES-GCM</p>
              <p className="text-xs text-slate-300 leading-relaxed">
                Kontak wali murid terenkripsi dan jejak audit dilindungi hash SHA-256.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white mb-1">Sinkronisasi Cloud</p>
              <p className="text-xs text-slate-300 leading-relaxed">
                Terhubung langsung ke Cloud Firestore real-time di berbagai perangkat.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white mb-1">Hak Akses RBAC</p>
              <p className="text-xs text-slate-300 leading-relaxed">
                Pemisahan peran ketat antara Admin, Bendahara, Staf TU, dan Auditor.
              </p>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-400">{SCHOOL_ADDRESS}</p>
      </section>

      {/* Right Authentication Panel */}
      <section className="lg:col-span-5 flex items-center justify-center p-6 sm:p-12 bg-white">
        <div className="w-full max-w-md">
          <div className="mb-8">
            <p className="text-xs font-medium text-slate-500 mb-2">Portal Bendahara & Administrasi</p>
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight mb-2">Masuk ke SiKeu Maritim</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Gunakan akun Google sekolah untuk sinkronisasi basis data Cloud real-time, atau buka mode pratinjau untuk melihat alur kerja lengkap.
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-6 p-4 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800"
            >
              {errorMessage}
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogle}
              className="w-full flex items-center justify-center gap-3 px-4 py-3 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#142F54] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              Masuk dengan Google (Cloud Real-Time)
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleDemo}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              Buka Mode Pratinjau Bendahara (Data Contoh)
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 flex items-start gap-3 text-xs text-slate-500">
            <ShieldCheck className="w-4 h-4 text-[#0F3D73] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              Pemisahan peran ketat: Admin Sistem membuatkan akun staf sesuai peran &amp; mengelola master data taruna/kelas, sedangkan Bendahara melaksanakan seluruh input keuangan harian.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
