import { computeIntegrityHash } from '../utils/crypto';

/**
 * TEMUAN K-4 — mengapa modul ini ada.
 *
 * Versi sebelumnya menghitung `integrityHash` di 30+ tempat, tetapi tidak ada
 * satu pun fungsi yang menghitung ulang nilainya untuk dibandingkan. Hash hanya
 * ditampilkan 12 karakter pertamanya sebagai hiasan di `AuditView`. Klaim
 * "tamper-evident / Jejak SHA-256" tidak punya fungsi nyata.
 *
 * MODUL INI MENJAWAB DUA MASALAH
 *
 * 1. **Kanonikalisasi tunggal.** Sebelumnya setiap pemanggil memilih sendiri
 *    field apa yang masuk ke hash (`{ id, type, amount, date, referenceNo }`,
 *    `{ id, action, entityId }`, dst). Field yang di-hash saat MENULIS berbeda
 *    dengan field yang tersedia saat MEMBACA, sehingga verifikasi mustahil.
 *    Sekarang `buildCashflowHashInput` dan `buildAuditLogHashInput` menjadi
 *    satu-satunya sumber kebenaran, dipakai baik saat menulis maupun menguji.
 *
 * 2. **Verifikasi yang benar-benar bisa gagal.** `verify*Integrity` menghitung
 *    ulang lalu membandingkan, dan mengembalikan status yang bisa ditampilkan
 *    ke auditor.
 *
 * BATAS YANG HARUS JUJUR DISEBUT
 *
 * Ini **bukan** tanda tangan kriptografis. Hash adalah checksum deterministik
 * tanpa secret, jadi orang yang bisa MENULIS juga bisa menghitung ulang hash
 * yang cocok setelah mengubah data. Karena itu hasil verifikasi dibagi tiga,
 * bukan dua:
 *
 *   - `cocok`      — hash tersimpan sama dengan hasil hitung ulang.
 *   - `tidak_cocok`— hash tersimpan berbeda → bukti nyata adanya perubahan data
 *                    di luar jalur aplikasi (mis. lewat konsol Firestore).
 *   - `tanpa_hash` — entri lama tanpa `hashVersion` yang dikenal, atau hash kosong/asing.
 *
 * Status `cocok` berarti "konsisten", BUKAN "asli dan tidak tersentuh". Untuk
 * jaminan asli dibutuhkan rantai hash + penandatanganan di server, yang butuh
 * Cloud Function (Blaze) dan belum tersedia untuk proyek ini. Bedanya penting
 * dan tidak boleh dikaburkan di UI.
 */

/**
 * Versi skema hash. Dokumen baru menulis field `hashVersion` dan memasukkannya
 * ke hash. Dokumen lama (tanpa versi) tidak dihitung ulang dengan rumus baru:
 * hash lamanya memang memakai field berbeda per jalur, jadi statusnya
 * `tanpa_hash` — jujur "tidak dapat diverifikasi", bukan "telah diubah".
 */
export const HASH_VERSION = 3;

export type IntegrityStatus = 'cocok' | 'tidak_cocok' | 'tanpa_hash' | 'gagal';

export interface IntegrityVerdict {
  status: IntegrityStatus;
  /** Hash yang tersimpan di dokumen (bisa kosong). */
  stored: string;
  /** Hash hasil hitung ulang; kosong bila tidak dapat dihitung. */
  computed: string;
}

/**
 * Field `Cashflow` yang ikut di-hash.
 *
 * Sengaja TIDAK menyertakan `updatedAt`, `proof*`, `bankReconciled*`, maupun
 * `correctionReason`: aturan Firestore mengizinkan field-field itu berubah tanpa
 * menulis ulang `integrityHash` (lihat `isValidCashflow` update rule —
 * affectedKeys untuk aksi lampir bukti dan rekonsiliasi bank tidak memuat
 * `integrityHash`). Kalau field tersebut ikut di-hash, setiap rekonsiliasi bank
 * akan membuat hash lama langsung "tidak cocok" — alarm palsu yang justru
 * melatih auditor untuk mengabaikan peringatan.
 *
 * Yang di-hash adalah identitas finansial transaksi: nominal, jenis, tanggal,
 * nomor bukti, kategori, dan sumber dana. Itu bagian yang tidak boleh berubah
 * diam-diam. Perubahan pada bagian ini memang menulis ulang hash (lihat
 * `updateCashflow`, aksi koreksi).
 */
export function buildCashflowHashInput(tx: {
  id: string;
  type: string;
  amount: number;
  date: string;
  referenceNo: string;
  categoryId?: string;
  fundSourceId?: string;
  hashVersion?: number;
}): Record<string, string | number> {
  return {
    id: tx.id,
    type: tx.type,
    amount: tx.amount,
    date: tx.date,
    referenceNo: tx.referenceNo,
    categoryId: tx.categoryId ?? '',
    fundSourceId: tx.fundSourceId ?? '',
    hashVersion: tx.hashVersion ?? HASH_VERSION,
  };
}

/**
 * Field `AuditLog` yang ikut di-hash.
 *
 * `createdAt` tidak diikutkan karena saat menulis nilainya adalah
 * `serverTimestamp()` — sentinel yang belum punya nilai, sehingga tidak bisa
 * dimasukkan ke hash saat `batch.set`. Kalau `createdAt` diikutkan, hash saat
 * tulis dan saat verifikasi akan selalu berbeda.
 */
export function buildAuditLogHashInput(log: {
  id: string;
  actorUid: string;
  actorEmail?: string;
  actorName?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  amount: number;
  prevLogId?: string;
  prevHash?: string;
  hashVersion?: number;
}): Record<string, string | number> {
  return {
    id: log.id,
    actorUid: log.actorUid,
    // Identitas pelaku ikut di-hash agar nama/peran/email tidak bisa diganti
    // lewat konsol sementara hash tetap terlihat "cocok".
    actorEmail: log.actorEmail ?? '',
    actorName: log.actorName ?? '',
    actorRole: log.actorRole ?? '',
    action: log.action,
    entityType: log.entityType,
    entityId: log.entityId,
    summary: log.summary,
    amount: log.amount,
    // Tautan rantai selalu ikut di-hash, termasuk saat masih kosong (akar),
    // sehingga field rantai tidak bisa ditambah/diubah tanpa memutus hash.
    prevLogId: log.prevLogId ?? '',
    prevHash: log.prevHash ?? '',
    hashVersion: log.hashVersion ?? HASH_VERSION,
  };
}

const HEX_64 = /^[0-9a-f]{64}$/;

/** Hash lama/asing (bukan SHA-256 hex 64 karakter) dianggap tidak terverifikasi. */
export function isVerifiableHash(value: string | undefined): boolean {
  return typeof value === 'string' && HEX_64.test(value);
}

function verdict(stored: string, computed: string): IntegrityVerdict {
  if (!isVerifiableHash(stored)) return { status: 'tanpa_hash', stored, computed };
  return { status: stored === computed ? 'cocok' : 'tidak_cocok', stored, computed };
}

export async function verifyCashflowIntegrity(tx: {
  id: string;
  type: string;
  amount: number;
  date: string;
  referenceNo: string;
  categoryId?: string;
  fundSourceId?: string;
  integrityHash?: string;
  hashVersion?: number;
}): Promise<IntegrityVerdict> {
  const stored = tx.integrityHash ?? '';
  // Hash lama memakai rumus berbeda; jangan dihitung ulang dan dilabeli palsu.
  if (tx.hashVersion !== HASH_VERSION) return { status: 'tanpa_hash', stored, computed: '' };
  const computed = await computeIntegrityHash(buildCashflowHashInput(tx));
  return verdict(stored, computed);
}

export async function verifyAuditLogIntegrity(log: {
  id: string;
  actorUid: string;
  actorEmail?: string;
  actorName?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  amount: number;
  integrityHash?: string;
  prevLogId?: string;
  prevHash?: string;
  hashVersion?: number;
}): Promise<IntegrityVerdict> {
  const stored = log.integrityHash ?? '';
  if (log.hashVersion !== HASH_VERSION) return { status: 'tanpa_hash', stored, computed: '' };
  const computed = await computeIntegrityHash(buildAuditLogHashInput(log));
  return verdict(stored, computed);
}

export type AuditChainStatus = 'utuh' | 'putus' | 'bercabang' | 'tanpa_rantai';

export interface AuditChainVerdict {
  status: AuditChainStatus;
  /** Jumlah entri berantai yang diperiksa. */
  checked: number;
  /** Jumlah entri lama tanpa `prevHash` (tidak dapat dirantai). */
  legacy: number;
  /** id entri pertama yang rantainya putus/bercabang. */
  brokenAt?: string;
  detail: string;
}

/**
 * Memeriksa rantai `prevHash` di antara entri audit yang sedang dimuat.
 *
 * Batas jujur: jendela listener hanya memuat 400 entri terbaru, jadi pendahulu
 * entri tertua bisa berada di luar jendela. Tautan itu tidak dianggap putus.
 * Rantai ini juga belum ditandatangani server; lihat catatan di atas modul.
 */
export function verifyAuditChain(
  logs: Array<{
    id: string;
    createdAt: string;
    integrityHash?: string;
    prevLogId?: string;
    prevHash?: string;
  }>
): AuditChainVerdict {
  const linked = logs.filter((log) => Boolean(log.prevLogId));
  const legacy = logs.length - linked.length;
  if (linked.length === 0) {
    return {
      status: 'tanpa_rantai',
      checked: 0,
      legacy,
      detail: 'Belum ada entri berantai yang dapat diperiksa (entri lama tanpa prevLogId).',
    };
  }

  // Akar baru di tengah rantai = upaya melewati tautan tanpa terdeteksi.
  // Akar yang sah (entri pertama) selalu lebih tua dari seluruh entri berantai.
  const earliestLinked = linked.reduce(
    (min, log) => (log.createdAt < min ? log.createdAt : min),
    linked[0].createdAt
  );
  const unexpectedRoot = logs
    .filter((log) => !log.prevLogId && log.createdAt > earliestLinked)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  if (unexpectedRoot) {
    return {
      status: 'putus',
      checked: linked.length,
      legacy,
      brokenAt: unexpectedRoot.id,
      detail: `Rantai putus pada ${unexpectedRoot.id}: entri tanpa prevLogId dibuat setelah rantai dimulai.`,
    };
  }

  const byId = new Map(logs.map((log) => [log.id, log]));
  // Dua entri yang menunjuk pendahulu sama berarti rantai bercabang.
  const childByPrev = new Map<string, string>();
  const missingPrev: typeof linked = [];
  let brokenAt: string | undefined;

  for (const log of linked) {
    const prevId = log.prevLogId as string;
    const existing = childByPrev.get(prevId);
    if (existing && existing !== log.id) {
      return {
        status: 'bercabang',
        checked: linked.length,
        legacy,
        brokenAt: log.id,
        detail: `Rantai bercabang: ${existing} dan ${log.id} sama-sama menunjuk ${prevId} (bisa terjadi bila dua entri ditulis bersamaan).`,
      };
    }
    childByPrev.set(prevId, log.id);

    const prev = byId.get(prevId);
    if (!prev) {
      missingPrev.push(log);
      continue;
    }
    if (prev.integrityHash !== log.prevHash) {
      brokenAt ??= log.id;
    }
  }

  if (brokenAt) {
    return {
      status: 'putus',
      checked: linked.length,
      legacy,
      brokenAt,
      detail: `Rantai putus pada ${brokenAt}: hash pendahulu tidak cocok.`,
    };
  }

  // Satu tautan boleh menunjuk ke luar jendela listener (entri tertua).
  const oldest = [...linked].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  const unexpectedMissing = missingPrev.filter((log) => log.id !== oldest?.id);
  if (unexpectedMissing.length > 0) {
    return {
      status: 'putus',
      checked: linked.length,
      legacy,
      brokenAt: unexpectedMissing[0].id,
      detail: `Rantai putus pada ${unexpectedMissing[0].id}: entri pendahulu tidak ditemukan.`,
    };
  }

  return {
    status: 'utuh',
    checked: linked.length,
    legacy,
    detail: `${linked.length} entri berantai konsisten${legacy > 0 ? `, ${legacy} entri tanpa tautan` : ''}.`,
  };
}

/**
 * Menghitung hash untuk dokumen `cashflows` yang akan ditulis.
 * Dipakai `addCashflow` dan `updateCashflow` agar keduanya memakai input yang
 * persis sama dengan yang nanti dipakai verifikasi.
 */
export async function computeCashflowHash(tx: Parameters<typeof buildCashflowHashInput>[0]): Promise<string> {
  return computeIntegrityHash(buildCashflowHashInput(tx));
}

export async function computeAuditLogHash(log: Parameters<typeof buildAuditLogHashInput>[0]): Promise<string> {
  return computeIntegrityHash(buildAuditLogHashInput(log));
}

/**
 * OPSI 2 — jangkar rantai audit pada dokumen tutup buku.
 *
 * Sebelumnya `monthlyClosings` hanya berisi angka saldo dan status `closed`.
 * Angka itu bisa diubah lewat konsol Firestore tanpa ada yang sadar, karena
 * tidak ada sidik yang dihitung ulang. Dua hal ditambahkan:
 *
 * 1. `contentDigest` — SHA-256 atas isi berita acara (periode, tanggal periksa,
 *    saldo buku/fisik kas & bank, selisih, catatan, nama penandatangan). Nilai
 *    ini juga disalin ke dalam `summary` entri audit `tutup_buku`, sehingga ikut
 *    ter-hash di dalam rantai. Konsol tidak bisa mengubah saldo tanpa memutus
 *    kecocokan digest, dan tidak bisa mengganti digest tanpa memutus rantai.
 *
 * 2. `auditChainHeadId` + `auditChainHeadHash` — identitas entri audit terakhir
 *    SEBELUM entri `tutup_buku` periode ini. Menjadi bukti tertulis pada dokumen
 *    (dan pada PDF berita acara) bahwa tutup buku terjadi pada posisi rantai
 *    tertentu. Rules memverifikasi entri jangkar benar-benar ada dan hash-nya
 *    cocok; entri `tutup_buku` sendiri menaut lewat `prevHash`.
 *
 * Batas jujur: digest dihitung klien, bukan ditandatangani server. Penulis yang
 * sah (bendahara) tetap bisa membuat tutup buku baru; yang dicegah adalah
 * perubahan diam-diam pada dokumen yang SUDAH ditutup.
 */
export function buildClosingDigestInput(closing: {
  id: string;
  periodMonth: string;
  closingDate: string;
  bookCashBalance: number;
  physicalCashCount: number;
  cashVariance: number;
  bookBankBalance: number;
  bankStatementBalance: number;
  bankVariance: number;
  varianceNotes: string;
  principalName: string;
  treasurerName: string;
  auditChainHeadId?: string;
  auditChainHeadHash?: string;
}): Record<string, string | number> {
  return {
    id: closing.id,
    periodMonth: closing.periodMonth,
    closingDate: closing.closingDate,
    bookCashBalance: closing.bookCashBalance,
    physicalCashCount: closing.physicalCashCount,
    cashVariance: closing.cashVariance,
    bookBankBalance: closing.bookBankBalance,
    bankStatementBalance: closing.bankStatementBalance,
    bankVariance: closing.bankVariance,
    varianceNotes: closing.varianceNotes,
    principalName: closing.principalName,
    treasurerName: closing.treasurerName,
    // Jangkar ikut di-hash sehingga digest juga mengikat posisi rantai.
    auditChainHeadId: closing.auditChainHeadId ?? '',
    auditChainHeadHash: closing.auditChainHeadHash ?? '',
  };
}

export async function computeClosingDigest(
  closing: Parameters<typeof buildClosingDigestInput>[0]
): Promise<string> {
  return computeIntegrityHash(buildClosingDigestInput(closing));
}

export type ClosingAnchorStatus =
  | 'utuh'
  | 'isi_berubah'
  | 'jangkar_hilang'
  | 'jangkar_tidak_cocok'
  | 'tanpa_jangkar';

export interface ClosingIntegrityVerdict {
  status: ClosingAnchorStatus;
  storedDigest: string;
  computedDigest: string;
  detail: string;
}

/**
 * Memverifikasi dokumen tutup buku yang sudah `closed`.
 *
 * `logs` adalah entri audit yang sedang dimuat aplikasi (jendela listener).
 * Entri jangkar bisa berada di luar jendela pada instalasi besar; kasus itu
 * dilaporkan sebagai `jangkar_hilang` dengan keterangan jujur, bukan sebagai
 * bukti manipulasi.
 */
export async function verifyClosingIntegrity(
  closing: {
    id: string;
    status: string;
    periodMonth: string;
    closingDate: string;
    bookCashBalance: number;
    physicalCashCount: number;
    cashVariance: number;
    bookBankBalance: number;
    bankStatementBalance: number;
    bankVariance: number;
    varianceNotes: string;
    principalName: string;
    treasurerName: string;
    auditChainHeadId?: string;
    auditChainHeadHash?: string;
    contentDigest?: string;
  },
  logs: Array<{ id: string; integrityHash?: string }>
): Promise<ClosingIntegrityVerdict> {
  const storedDigest = closing.contentDigest ?? '';
  if (closing.status !== 'closed') {
    return {
      status: 'tanpa_jangkar',
      storedDigest,
      computedDigest: '',
      detail: 'Draft belum ditutup resmi; digest baru dihitung saat tutup buku.',
    };
  }
  if (!isVerifiableHash(storedDigest)) {
    return {
      status: 'tanpa_jangkar',
      storedDigest,
      computedDigest: '',
      detail: 'Tutup buku lama tanpa digest isi; tidak dapat diverifikasi ulang.',
    };
  }

  const computedDigest = await computeClosingDigest(closing);
  if (computedDigest !== storedDigest) {
    return {
      status: 'isi_berubah',
      storedDigest,
      computedDigest,
      detail: 'Isi berita acara (saldo/selisih/catatan/penandatangan) berbeda dari sidik tersimpan.',
    };
  }

  const headId = closing.auditChainHeadId ?? '';
  const headHash = closing.auditChainHeadHash ?? '';
  if (!headId) {
    // Rantai memang belum punya entri apa pun saat tutup buku pertama.
    return {
      status: 'utuh',
      storedDigest,
      computedDigest,
      detail: 'Isi cocok dengan sidik; tutup buku ini adalah akar rantai audit.',
    };
  }
  const anchor = logs.find((log) => log.id === headId);
  if (!anchor) {
    return {
      status: 'jangkar_hilang',
      storedDigest,
      computedDigest,
      detail: `Entri jangkar ${headId} tidak ada di jendela audit yang dimuat; muat lebih banyak entri untuk memastikan.`,
    };
  }
  if (anchor.integrityHash !== headHash) {
    return {
      status: 'jangkar_tidak_cocok',
      storedDigest,
      computedDigest,
      detail: `Hash entri jangkar ${headId} berbeda dari yang tercatat pada dokumen tutup buku.`,
    };
  }
  return {
    status: 'utuh',
    storedDigest,
    computedDigest,
    detail: `Isi cocok dengan sidik dan jangkar rantai ${headId} ditemukan dengan hash yang sama.`,
  };
}

export interface IntegritySummary {
  total: number;
  cocok: number;
  tidakCocok: number;
  tanpaHash: number;
  /** Entri yang gagal diverifikasi karena error (bukan karena hash salah). */
  gagal: number;
  /** Persentase entri yang lolos verifikasi terhadap total yang dapat diverifikasi. */
  persenCocok: number;
}

export function summarizeVerdicts(verdicts: IntegrityVerdict[]): IntegritySummary {
  let cocok = 0;
  let tidakCocok = 0;
  let tanpaHash = 0;
  let gagal = 0;
  for (const v of verdicts) {
    if (v.status === 'cocok') cocok += 1;
    else if (v.status === 'tidak_cocok') tidakCocok += 1;
    else if (v.status === 'gagal') gagal += 1;
    else tanpaHash += 1;
  }
  const verifiable = cocok + tidakCocok;
  return {
    total: verdicts.length,
    cocok,
    tidakCocok,
    tanpaHash,
    gagal,
    persenCocok: verifiable === 0 ? 0 : Math.round((cocok / verifiable) * 100),
  };
}

export interface AuditAnchor {
  headId: string;
  headHash: string;
  headCreatedAt: string;
  entryCount: number;
  verifiableCount: number;
}

/**
 * Titik jangkar untuk bukti eksternal: entri ber-hash terbaru yang bisa
 * dibandingkan lagi nanti. Entri terbaru tanpa hash dilewati agar yang
 * dicetak benar-benar dapat diverifikasi.
 */
export function buildAuditAnchor(
  logs: Array<{ id: string; createdAt: string; integrityHash?: string }>
): AuditAnchor {
  const sorted = [...logs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const head = sorted.find((log) => isVerifiableHash(log.integrityHash ?? '')) ?? sorted[0];
  return {
    headId: head?.id ?? '',
    headHash: head?.integrityHash ?? '',
    headCreatedAt: head?.createdAt ?? '',
    entryCount: logs.length,
    verifiableCount: logs.filter((log) => isVerifiableHash(log.integrityHash ?? '')).length,
  };
}

export const INTEGRITY_LABELS: Record<IntegrityStatus, string> = {
  // Label sengaja tidak "Sah"/"Asli": SHA-256 hanya membuktikan isi konsisten
  // dengan sidik tersimpan, bukan keaslian yang ditandatangani server.
  cocok: 'Konsisten',
  tidak_cocok: 'Tidak Cocok',
  tanpa_hash: 'Tanpa Hash',
  gagal: 'Gagal',
};
