import { useEffect, useState } from 'react';
import { fetchLatestBuild, getCurrentBuildId, isStaleBuild } from '../utils/versionGuard';

const CHECK_INTERVAL_MS = 60_000;

/**
 * Banner "versi lama, mohon muat ulang": memeriksa version.json di server
 * setiap 60 detik dan setiap tab kembali terlihat. Bila build yang sedang
 * dimuat bukan yang terbaru, pengguna diminta memuat ulang agar tidak
 * menjalankan bundle usang (token App Check lama → request invalid).
 */
export function VersionGuard() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      const latest = await fetchLatestBuild();
      if (cancelled) return;
      if (isStaleBuild(getCurrentBuildId(), latest?.v ?? null)) setStale(true);
    };

    void check();
    const id = window.setInterval(check, CHECK_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (!stale) return null;

  const reload = () => {
    // Query unik memotong cache index.html; server menyajikan shell + bundle terbaru.
    window.location.href = `${window.location.pathname}?v=${Date.now()}`;
  };

  return (
    <div
      role="alert"
      className="fixed bottom-4 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 flex-col items-stretch gap-2 rounded-xl bg-[#0F3D73] px-4 py-3 text-white shadow-xl sm:flex-row sm:items-center"
    >
      <span className="text-sm font-medium">Versi aplikasi telah diperbarui — mohon muat ulang untuk menggunakan versi terbaru.</span>
      <button
        type="button"
        onClick={reload}
        className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#0F3D73] hover:bg-slate-100"
      >
        Muat Ulang
      </button>
    </div>
  );
}
