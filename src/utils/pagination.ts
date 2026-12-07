/**
 * Paginasi client-side murni. Dipakai oleh tabel besar (Jejak Audit Internal,
 * Histori Pembayaran Taruna) agar hanya halaman aktif yang di-render.
 *
 * Batas jujur: ini mengatur APA yang ditampilkan, bukan SEBERAPA data yang
 * dimuat — jendela listener (`loadMoreData`) tetap menjadi batas pemuatan.
 */
export interface PageSlice<T> {
  /** Total halaman; minimal 1 agar angka tampilan tidak pernah 0. */
  totalPages: number;
  /** Halaman aktif setelah dikunci ke rentang yang valid. */
  page: number;
  /** Indeks awal item di halaman aktif. */
  pageStart: number;
  /** Indeks akhir (eksklusif) item di halaman aktif. */
  pageEnd: number;
  /** Item pada halaman aktif. */
  pageItems: T[];
}

/**
 * Memotong `items` menjadi satu halaman. `page` yang melebihi total halaman
 * dikunci ke halaman terakhir (data bisa mengecil setelah filter berubah), dan
 * `page` di bawah 1 dikunci ke halaman 1.
 */
export function paginate<T>(items: T[], page: number, pageSize: number): PageSlice<T> {
  const size = Math.max(1, Math.floor(pageSize));
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const clamped = Math.min(Math.max(1, Math.floor(page)), totalPages);
  const start = (clamped - 1) * size;
  return {
    totalPages,
    page: clamped,
    pageStart: start,
    pageEnd: Math.min(start + size, items.length),
    pageItems: items.slice(start, start + size),
  };
}
