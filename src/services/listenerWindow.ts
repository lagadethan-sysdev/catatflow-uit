/**
 * Batas jendela listener realtime.
 *
 * Latar belakang: setiap login sebelumnya menarik SELURUH isi koleksi tanpa batas,
 * sehingga biaya baca Firestore tumbuh linear terhadap riwayat sekolah dan menembus
 * kuota harian setelah beberapa tahun ajaran.
 *
 * Koleksi yang tidak memengaruhi perhitungan uang (master data kecil) sengaja
 * dibiarkan tanpa batas. Koleksi besar dibatasi, dan keterpotongan datanya
 * DILAPORKAN ke UI — bukan disembunyikan — karena saldo kumulatif
 * (computeFundBalances) menjumlahkan seluruh transaksi sampai periode terpilih.
 */
export interface ListenerWindowConfig {
  /** Jumlah dokumen awal yang dilanggan. */
  limit: number;
  /** Field pengurutan menurun; wajib punya composite index dengan schoolId. */
  orderBy: string;
  /** Label manusiawi untuk pesan di UI. */
  label: string;
  /**
   * true bila keterpotongan data membuat angka keuangan menjadi tidak akurat
   * (mis. saldo kumulatif). UI wajib menampilkan peringatan keras.
   */
  affectsTotals: boolean;
}

export const LISTENER_WINDOW: Record<string, ListenerWindowConfig> = {
  // ±450 taruna: tagihan SPP ±5.400/tahun (12.000 ≈ 2 tahun); arus kas
  // (pembayaran + pengeluaran) ±7.400/tahun asumsi sekolah (10.000 ≈ 16 bulan).
  // Bila terpotong, banner memperingatkan dan "Muat semua" hanya menaikkan
  // dua koleksi berdampak-total ini.
  // BATAS KERAS SERVER: nilai limit query Firestore maks 10.000, dan kode
  // selalu meminta windowSize+1 (deteksi keterpotongan) — jendela efektif
  // dibatasi 9.999 oleh clampListenerLimit() di useFinanceData. Nilai di
  // sini tetap 10.000/12.000 sebagai target tampilan; clamp yang menegakkannya.
  cashflows: {
    limit: 10000,
    orderBy: 'date',
    label: 'transaksi arus kas',
    affectsTotals: true,
  },
  invoices: {
    limit: 12000,
    orderBy: 'periodMonth',
    label: 'tagihan taruna',
    affectsTotals: true,
  },
  auditLogs: {
    limit: 400,
    orderBy: 'createdAt',
    label: 'jejak audit',
    affectsTotals: false,
  },
  cadets: {
    // createdAt ASC (bukan fullName): jendela 1.000 pertama yang terpotong
    // adalah taruna TERTUA (umumnya sudah lulus), bukan aktif yang namanya
    // terakhir secara alfabet. Butuh indeks schoolId+createdAt ASC.
    limit: 1000,
    orderBy: 'createdAt',
    label: 'data taruna',
    affectsTotals: false,
  },
  cadetContacts: {
    limit: 1000,
    orderBy: 'updatedAt',
    label: 'kontak wali taruna',
    affectsTotals: false,
  },
  bankStatements: {
    limit: 1000,
    orderBy: 'date',
    label: 'mutasi bank',
    affectsTotals: false,
  },
  // Riwayat alokasi tumbuh per pembayaran; hanya jendela terbaru yang
  // dimuat. Pemeriksaan contra memakai query terarah per cashflowId, bukan
  // daftar jendela ini, jadi keterpotongan tidak membuka celah pembalikan.
  paymentAllocations: {
    limit: 1000,
    orderBy: 'createdAt',
    label: 'alokasi pembayaran',
    affectsTotals: false,
  },
};

/** Tambahan dokumen setiap kali pengguna menekan "muat lebih banyak". */
export const PAGE_STEP = 1000;
/**
 * Batas keras server Firestore untuk nilai `limit` pada satu query: 10.000.
 * Query kita selalu meminta windowSize+1, jadi jendela efektif tidak boleh
 * melebihi 9.999 — melebihinya membuat seluruh listener gagal (FAILED_PRECONDITION
 * limit) di setiap login. `loadAllData`/`loadMoreData` TIDAK boleh menaikkan
 * jendela melewati batas ini; "muat semua" mentok di 9.999 dan banner tetap jujur.
 */
export const MAX_LISTENER_LIMIT = 10000;
export const MAX_WINDOW_SIZE = MAX_LISTENER_LIMIT - 1;

export function initialWindowLimits(): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [name, cfg] of Object.entries(LISTENER_WINDOW)) {
    result[name] = cfg.limit;
  }
  return result;
}

export interface DataWindowState {
  /** Nama koleksi yang datanya terpotong. */
  truncated: string[];
  /** true bila ada koleksi yang memengaruhi total dan datanya terpotong. */
  totalsIncomplete: boolean;
  /** Jumlah dokumen yang sedang dimuat per koleksi. */
  loaded: Record<string, number>;
}

export function buildDataWindowState(
  truncatedMap: Record<string, boolean>,
  loadedMap: Record<string, number>
): DataWindowState {
  const truncated = Object.entries(truncatedMap)
    .filter(([, isTruncated]) => isTruncated)
    .map(([name]) => name);

  const totalsIncomplete = truncated.some((name) => LISTENER_WINDOW[name]?.affectsTotals === true);

  return { truncated, totalsIncomplete, loaded: loadedMap };
}

export function describeTruncation(names: string[]): string {
  return names
    .map((name) => LISTENER_WINDOW[name]?.label ?? name)
    .join(', ');
}
