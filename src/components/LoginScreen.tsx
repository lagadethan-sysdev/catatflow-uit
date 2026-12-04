import { useState } from 'react';
import { Anchor, ArrowRight, Lock } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { EMBLEM_IMAGE_PATH } from '../assets/emblem';
import { SCHOOL_NAME } from '../types/finance';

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
      <section className="lg:col-span-7 bg-[#0B1F3A] text-white p-8 sm:p-12 lg:p-16 flex flex-col justify-center">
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
      </section>

      {/* Right Authentication Panel */}
      <section className="lg:col-span-5 flex items-center justify-center p-6 sm:p-12 bg-white">
        <div className="w-full max-w-md">
          <div className="mb-8">
            <p className="text-xs font-medium text-slate-500 mb-2">Portal Bendahara & Administrasi</p>
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Masuk ke SiKeu Maritim</h2>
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
              Masuk dengan Google
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleDemo}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              Buka Mode Pratinjau
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
