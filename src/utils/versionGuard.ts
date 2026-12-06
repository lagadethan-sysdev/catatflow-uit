// Deteksi build lama: aplikasi membandingkan stempel build yang sedang dimuat
// (meta "x-build" di index.html) dengan version.json terbaru di server.
// Bila berbeda, pengguna diminta memuat ulang agar tidak menjalankan bundle lawas
// (penyebab request App Check invalid 14% pada grafis Firebase).

export interface BuildInfo {
  v: string;
  builtAt?: string;
}

/** Kembalikan true bila build yang sedang dimuat bukan build terbaru. */
export function isStaleBuild(current: string | null, latest: string | null): boolean {
  if (!current || !latest) return false;
  return current !== latest;
}

/** Ambil version.json dari server. Gagal (404/offline/dev) → null, diam saja. */
export async function fetchLatestBuild(signal?: AbortSignal): Promise<BuildInfo | null> {
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', signal });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<BuildInfo>;
    return typeof data.v === 'string' && data.v !== '' ? { v: data.v, builtAt: data.builtAt } : null;
  } catch {
    return null;
  }
}

/** Stempel build halaman yang sedang dimuat (dari dist/index.html). */
export function getCurrentBuildId(doc: Document = document): string | null {
  return doc.querySelector('meta[name="x-build"]')?.getAttribute('content') ?? null;
}
