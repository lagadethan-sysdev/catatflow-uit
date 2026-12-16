export const SCHOOL_ID = 'SMK-MARITIM-KUPANG';
export const SCHOOL_NAME = 'SMK Maritim Nusantara Kupang';
export const SCHOOL_ADDRESS = 'Jl. Timor Raya KM 12, Kel. Lasiana, Kec. Kelapa Lima, Kota Kupang, NTT';
export const BOOTSTRAP_ADMIN_EMAIL = 'lagadethan@gmail.com';

export type UserRole = 'admin' | 'bendahara' | 'auditor' | 'staf';

export type TransactionType = 'pemasukan' | 'pengeluaran';
export type PaymentMethod = 'tunai' | 'transfer' | 'qris';
export type InvoiceStatus = 'belum_bayar' | 'cicilan' | 'lunas';
export type GradeLevel = 'X' | 'XI' | 'XII';
export type CadetMajor = string;

/** Nama bawaan untuk saran dropdown; Admin dapat mengganti/menambah lewat master data. */
export const DEFAULT_CADET_MAJORS: readonly string[] = [
  'Nautika Kapal Niaga',
  'Teknika Kapal Niaga',
  'Agribisnis Perikanan',
];
export type CadetStatus = 'aktif' | 'pkl_kapal' | 'pindah' | 'lulus';
export type FundSourceKind = 'pos_dana' | 'rekening_bank' | 'kas_tunai';
export type ProofStatus = 'ada_bukti' | 'tanpa_bukti';
export type BillingCycle = 'bulanan' | 'tahunan' | 'saat_pkl' | 'insidental';

export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  bulanan: 'Per Bulan',
  tahunan: 'Per Tahun (TA Jul–Jun)',
  saat_pkl: 'Saat PKL Kapal/Darat',
  insidental: 'Insidental',
};

export interface StandardCadetFeePreset {
  id: string;
  name: string;
  defaultAmount: number;
  billingCycle: BillingCycle;
  isRoutine: boolean;
  dueDay: number;
  description: string;
}

/** Tarif resmi pemasukan dari taruna SMK Maritim Nusantara Kupang */
export const STANDARD_CADET_ENTRY_YEAR_BASE = 2024;
export const STANDARD_CADET_COHORT_BASE = 3;

export function cadetCohortLabel(entryYear: number): string {
  const cohortNumber = entryYear - STANDARD_CADET_ENTRY_YEAR_BASE + STANDARD_CADET_COHORT_BASE;
  return Number.isInteger(entryYear) && entryYear >= 2000 && entryYear <= 2100 && cohortNumber > 0
    ? `Angkatan ke-${cohortNumber}`
    : `Angkatan ${entryYear}`;
}

export const STANDARD_CADET_FEE_PRESETS: readonly StandardCadetFeePreset[] = [
  {
    id: 'cat-spp',
    name: 'SPP Bulanan Taruna',
    defaultAmount: 250000,
    billingCycle: 'bulanan',
    isRoutine: true,
    dueDay: 10,
    description: 'Iuran wajib SPP pendidikan taruna Rp 250.000 per bulan (jatuh tempo tanggal 10).',
  },
  {
    id: 'cat-sarpras',
    name: 'Sarana & Prasarana (Sarpras)',
    defaultAmount: 450000,
    billingCycle: 'tahunan',
    isRoutine: false,
    dueDay: 0,
    description: 'Iuran pemeliharaan dan pengembangan sarana prasarana sekolah Rp 450.000 per tahun ajaran.',
  },
  {
    id: 'cat-komite',
    name: 'Iuran Komite Sekolah',
    defaultAmount: 300000,
    billingCycle: 'tahunan',
    isRoutine: false,
    dueDay: 0,
    description: 'Sumbangan dukungan operasional komite sekolah Rp 300.000 per tahun ajaran.',
  },
  {
    id: 'cat-osis',
    name: 'Iuran OSIS',
    defaultAmount: 100000,
    billingCycle: 'tahunan',
    isRoutine: false,
    dueDay: 0,
    description: 'Iuran pembinaan kesiswaan, ekstrakurikuler, dan kegiatan OSIS Rp 100.000 per tahun ajaran.',
  },
  {
    id: 'cat-asuransi-pkl',
    name: 'Premi Asuransi PKL (Kapal/Darat)',
    defaultAmount: 75000,
    billingCycle: 'saat_pkl',
    isRoutine: false,
    dueDay: 0,
    description: 'Premi asuransi perlindungan keselamatan taruna Rp 75.000 dibayar saat pemberangkatan PKL kapal/darat.',
  },
] as const;

/**
 * Kategori pemasukan umum, bukan tagihan taruna. Pemasukan taruna wajib lewat
 * menu Iuran Taruna agar invoice ikut lunas dan tidak tercatat dua kali.
 */
export const GENERAL_INCOME_CATEGORY_PRESETS: readonly StandardCadetFeePreset[] = [
  {
    id: 'cat-bantuan',
    name: 'Bantuan & Donasi',
    defaultAmount: 0,
    billingCycle: 'insidental',
    isRoutine: false,
    dueDay: 0,
    description: 'Penerimaan bantuan, hibah, atau donasi yang tidak terikat tagihan taruna.',
  },
  {
    id: 'cat-pengembalian-panjar',
    name: 'Pengembalian Sisa Panjar',
    defaultAmount: 0,
    billingCycle: 'insidental',
    isRoutine: false,
    dueDay: 0,
    description: 'Pengembalian sisa uang panjar kegiatan yang disetor kembali ke kas sekolah.',
  },
  {
    id: 'cat-pendapatan-lain',
    name: 'Pendapatan Lain-lain',
    defaultAmount: 0,
    billingCycle: 'insidental',
    isRoutine: false,
    dueDay: 0,
    description: 'Penerimaan lain di luar iuran taruna, misalnya bunga bank atau sewa aset.',
  },
] as const;

/** UU No. 10 Tahun 2020 tentang Bea Meterai: kuitansi > Rp 5.000.000 wajib meterai Rp 10.000 */
export const STAMP_DUTY_THRESHOLD_IDR = 5_000_000;
export const STAMP_DUTY_AMOUNT_IDR = 10_000;

export const FUND_KIND_LABELS: Record<FundSourceKind, string> = {
  pos_dana: 'Pos Dana Khusus',
  rekening_bank: 'Rekening Bank',
  kas_tunai: 'Kas Tunai',
};

export type AuditAction =
  | 'catat_transaksi'
  | 'koreksi_transaksi'
  | 'unggah_bukti'
  | 'rekonsiliasi_bank'
  | 'bayar_cicilan'
  | 'bayar_multi'
  | 'refund_titipan'
  | 'buat_tagihan'
  | 'keringanan_tagihan'
  | 'kirim_wa'
  | 'ubah_anggaran'
  | 'tutup_buku'
  | 'kelola_panjar'
  | 'kelola_tenggat'
  | 'kelola_kategori'
  | 'kelola_sumber_dana'
  | 'kelola_taruna'
  | 'kelola_kelas'
  | 'buat_akun'
  | 'ubah_peran';

export type MonthlyClosingStatus = 'draft' | 'closed';
export type CashAdvanceStatus = 'belum_dipertanggungjawabkan' | 'selesai_lpj' | 'dibatalkan';
export type CalendarDeadlineCategory =
  | 'tutup_buku'
  | 'setor_rutin'
  | 'lapor_bulanan'
  | 'panjar'
  | 'lainnya';
export type ArrearsAgingBucket = 'lancar' | '1_bulan' | '2_3_bulan' | 'lebih_3_bulan';

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  inviteId?: string;
  schoolId: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffInvite {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  claimed: boolean;
  claimedByUid: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SchoolClass {
  id: string;
  name: string;
  gradeLevel: GradeLevel;
  major: CadetMajor;
  homeroomTeacher: string;
  academicYear: string;
  active: boolean;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Registry kompetensi keahlian (koleksi `majors`). Kompetensi harus terdaftar di sini
 * (atau bawaan/legacy terpakai) sebelum boleh dipakai kelas baru; kelas/taruna tetap
 * menyimpan string `major` untuk kompatibilitas rename lama.
 */
export interface MasterMajor {
  id: string;
  name: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  isRoutine: boolean;
  dueDay: number; // 0 if non-routine, 1..28 for monthly due day
  defaultAmount: number;
  cohortAmounts?: Record<string, number>;
  billingCycle?: BillingCycle;
  active: boolean;
  description: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface FundSource {
  id: string;
  name: string;
  kind: FundSourceKind;
  accountInfo: string;
  openingBalance: number;
  active: boolean;
  description: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface FundBalanceSummary {
  fundId: string;
  fundName: string;
  kind: FundSourceKind;
  accountInfo: string;
  active: boolean;
  openingBalance: number;
  monthIncome: number;
  monthExpense: number;
  cumulativeIncome: number;
  cumulativeExpense: number;
  currentBalance: number;
  transactionCount: number;
}

export interface Cadet {
  id: string;
  nisn: string;
  fullName: string;
  classId?: string;
  className: string;
  major: CadetMajor;
  guardianName: string;
  entryYear?: number;
  /**
   * Nomor WhatsApp wali murid.
   *
   * TEMUAN K-2: nomor ini sengaja TIDAK lagi disimpan di dokumen `cadets`.
   * Sebelumnya ia dienkripsi AES-GCM dengan kunci yang diturunkan dari konstanta
   * publik di bundle, sehingga siapa pun yang bisa membaca koleksi (termasuk
   * peran `auditor`) juga bisa mendekripsinya — enkripsi itu hanya kamuflase.
   *
   * Sekarang nomor disimpan sebagai digit plaintext di koleksi terpisah
   * `cadetContacts/{cadetId}` yang aturan Firestore-nya hanya mengizinkan Admin,
   * Bendahara, dan Staf TU membaca. Kunci kripto dihapus dari bundle (temuan
   * K-5): kunci yang ter-bundle bersifat publik, jadi perlindungan nyata adalah
   * aturan Firestore, bukan kripto klien.
   * Field ini hanya terisi di memori setelah kontak dimuat, atau di mode demo.
   */
  guardianPhonePlain?: string;
  status: CadetStatus;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Invoice {
  id: string;
  cadetId: string;
  cadetName: string;
  cadetNis: string;
  className: string;
  categoryId: string;
  categoryName: string;
  periodMonth: string; // YYYY-MM
  totalAmount: number;
  discountAmount?: number; // Beasiswa / keringanan biaya
  discountReason?: string;
  paidAmount: number;
  dueDate: string; // YYYY-MM-DD
  status: InvoiceStatus;
  allowInstallment: boolean;
  waSentCount: number;
  lastWaSentAt: string;
  notes: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Cashflow {
  id: string;
  type: TransactionType;
  categoryId: string;
  categoryName: string;
  amount: number;
  date: string; // YYYY-MM-DD
  periodMonth: string; // YYYY-MM
  description: string;
  referenceNo: string;
  paymentMethod: PaymentMethod;
  fundSourceId?: string;
  fundSourceName?: string;
  isCorrection?: boolean;
  correctionOfId?: string;
  correctionReason?: string;
  proofStatus?: ProofStatus;
  /**
   * Data URL gambar bukti. Hanya dipakai mode demo (localStorage) dan data lama.
   * Di mode cloud nilainya kosong dan gambarnya ada di `proofRefPath`.
   */
  proofDataUrl?: string;
  /** Rujukan dokumen bukti, mis. `proofFiles/tx-abc123`. */
  proofRefPath?: string;
  proofFileName?: string;
  proofReason?: string;
  bankReconciled?: boolean;
  bankStatementRef?: string;
  bankReconciledAt?: string;
  bankReconciledBy?: string;
  invoiceId: string;
  cadetId: string;
  recordedBy: string;
  recordedByName: string;
  integrityHash: string;
  /** Versi skema hash; 0/kosong berarti dokumen lama yang tidak dapat diverifikasi ulang. */
  hashVersion?: number;
  schoolId: string;
  createdAt: string;
  updatedAt: string;
}

export interface BankStatementMutation {
  id: string;
  date: string; // YYYY-MM-DD
  periodMonth: string; // YYYY-MM
  fundSourceId: string;
  fundSourceName: string;
  type: TransactionType;
  amount: number;
  description: string;
  statementRef: string;
  matchedCashflowId: string; // '' if unmatched
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface BankMatchSuggestion {
  statementId: string;
  cashflowId: string;
  dateDiffDays: number;
}

export interface WeeklyBankReconciliationSummary {
  totalBookCount: number;
  totalBookNet: number;
  reconciledBookCount: number;
  unreconciledBookCount: number;
  unreconciledBookNet: number;
  transferMissingProofCount: number;
  totalStatementCount: number;
  totalStatementNet: number;
  matchedStatementCount: number;
  unmatchedStatementCount: number;
  unmatchedStatementNet: number;
  netDifference: number; // totalStatementNet - totalBookNet
  suggestions: BankMatchSuggestion[];
}

export interface Budget {
  id: string;
  periodMonth: string; // YYYY-MM
  categoryId: string;
  categoryName: string;
  type: TransactionType;
  allocatedAmount: number;
  notes: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  actorRole: UserRole;
  action: AuditAction;
  entityType: string;
  entityId: string;
  summary: string;
  amount: number;
  integrityHash: string;
  /** Rantai hash: id entri sebelumnya; kosong untuk entri pertama. */
  prevLogId: string;
  /** Rantai hash: `integrityHash` entri sebelumnya; kosong untuk entri pertama. */
  prevHash: string;
  /** Versi skema hash; 0/kosong berarti entri lama yang tidak dapat diverifikasi ulang. */
  hashVersion?: number;
  schoolId: string;
  createdAt: string;
}

export interface MonthlyClosing {
  id: string;
  periodMonth: string; // YYYY-MM
  closingDate: string; // YYYY-MM-DD
  bookCashBalance: number;
  physicalCashCount: number;
  cashVariance: number;
  bookBankBalance: number;
  bankStatementBalance: number;
  bankVariance: number;
  varianceNotes: string;
  status: MonthlyClosingStatus;
  principalName: string;
  treasurerName: string;
  // Jangkar rantai audit (Opsi 2): identitas entri audit terakhir SEBELUM
  // entri `tutup_buku` periode ini ditulis. Firestore rules `get()` tidak bisa
  // melihat dokumen dalam batch yang sama, jadi jangkar harus menunjuk entri
  // yang sudah tersimpan; kesinambungannya dibuktikan oleh `prevHash` entri
  // `tutup_buku`. Kosong berarti belum ada entri audit sama sekali (rantai baru).
  auditChainHeadId?: string;
  auditChainHeadHash?: string;
  // Sidik SHA-256 isi berita acara (saldo buku/fisik, selisih, catatan,
  // penandatangan). Hanya diisi saat status berubah menjadi `closed`, agar
  // saldo yang diubah lewat konsol terdeteksi oleh `verifyClosingIntegrity`.
  contentDigest?: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CashAdvance {
  id: string;
  activityName: string;
  recipientName: string;
  fundSourceId: string;
  fundSourceName: string;
  categoryId: string;
  categoryName: string;
  disbursementDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  advanceAmount: number;
  realizedAmount: number;
  returnAmount: number; // Sisa panjar dikembalikan ke kas sekolah
  reimburseAmount: number; // Kekurangan diganti sekolah
  status: CashAdvanceStatus;
  disbursementTxId: string;
  settlementTxId: string;
  settlementDate: string;
  settlementNotes: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarDeadline {
  id: string;
  title: string;
  category: CalendarDeadlineCategory;
  dueDate: string; // YYYY-MM-DD
  periodMonth: string; // YYYY-MM
  completed: boolean;
  completedAt: string;
  notes: string;
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ArrearsAgingInfo {
  bucket: ArrearsAgingBucket;
  overdueDays: number;
  label: string;
}

export interface ArrearsAgingSummary {
  bucket1Count: number;
  bucket1Amount: number;
  bucket2to3Count: number;
  bucket2to3Amount: number;
  bucketOver3Count: number;
  bucketOver3Amount: number;
  totalOverdueCount: number;
  totalOverdueAmount: number;
}

export interface LedgerRow {
  tx: Cashflow;
  debit: number; // Pemasukan
  credit: number; // Pengeluaran
  runningBalance: number;
}

export interface GeneralLedgerResult {
  periodMonth: string;
  openingBalance: number;
  rows: LedgerRow[];
  totalIncome: number;
  totalExpense: number;
  closingBalance: number;
}

export interface AcademicYearRange {
  label: string; // e.g. '2026/2027'
  startYear: number; // e.g. 2026
  endYear: number; // e.g. 2027
  startMonth: string; // e.g. '2026-07'
  endMonth: string; // e.g. '2027-06'
  openingDateISO: string; // e.g. '2026-07-01'
  closingDateISO: string; // e.g. '2027-06-30'
  months: string[]; // 12 months: ['2026-07', ..., '2027-06']
}

export interface AcademicYearMonthRow {
  periodMonth: string;
  monthLabel: string; // e.g. 'Juli 2026'
  shortLabel: string; // e.g. 'Jul 26'
  income: number;
  expense: number;
  net: number;
  runningBalance: number;
  transactionCount: number;
}

export interface AcademicYearFundRow {
  fundId: string;
  fundName: string;
  kind: FundSourceKind;
  accountInfo: string;
  active: boolean;
  baseOpeningBalance: number; // Raw FundSource.openingBalance
  priorNetBeforeAY: number; // Net cashflows strictly before startMonth (< YYYY-07)
  openingBalanceAY: number; // Saldo Awal per 1 Juli (baseOpeningBalance + priorNetBeforeAY)
  incomeAY: number;
  expenseAY: number;
  netAY: number;
  closingBalanceAY: number;
  transactionCountAY: number;
}

export interface AcademicYearReport {
  range: AcademicYearRange;
  asOfMonth: string; // Either range.endMonth (full AY) or a specific cutoff month within the AY
  openingBalance: number; // Total Saldo Awal per 1 Juli
  totalIncome: number;
  totalExpense: number;
  netMutation: number;
  closingBalance: number; // openingBalance + totalIncome - totalExpense
  monthRows: AcademicYearMonthRow[]; // Always 12 rows Jul..Jun
  fundRows: AcademicYearFundRow[];
}

export interface DeadlineCalendarItem {
  id: string;
  source: 'custom' | 'rutin_sekolah' | 'iuran_spp' | 'panjar' | 'tutup_buku';
  category: CalendarDeadlineCategory;
  title: string;
  subtitle: string;
  dueDate: string;
  daysDiff: number;
  completed: boolean;
  amount?: number;
  customDeadlineId?: string;
}

export interface CadetClearance {
  cadetId: string;
  totalBilled: number;
  totalDiscount: number;
  totalPaid: number;
  totalArrears: number;
  unpaidInvoiceCount: number;
  overdueInvoiceCount: number;
  canTakeExam: boolean; // Ujian Semester
  canJoinShipPKL: boolean; // PKL di Kapal
  canTransferSchool: boolean; // Pindah Sekolah
  statusLabel: 'Memenuhi Syarat' | 'Tertahan (Belum Lunas)';
}

export interface DueReminder {
  id: string;
  kind: 'rutin_sekolah' | 'iuran_taruna' | 'panjar_kegiatan';
  title: string;
  subtitle: string;
  dueDate: string;
  daysDiff: number; // negative = overdue, 0 = due today, positive = upcoming
  amount: number;
  severity: 'terlambat' | 'segera';
  categoryId?: string;
  invoiceId?: string;
  cadetId?: string;
  advanceId?: string;
}

/** Alokasi satu pembayaran ke satu invoice. Satu cashflow boleh punya banyak alokasi (multi-bulan/multi-pos). */
export interface PaymentAllocation {
  id: string;
  /** Cashflow asal pembayaran; kosong bila alokasi dari pemakaian saldo titipan. */
  cashflowId: string;
  invoiceId: string;
  cadetId: string;
  categoryId: string;
  periodMonth: string; // YYYY-MM (bulan SPP/tagihan yang dibayar)
  amount: number; // nominal yang dialokasikan ke invoice ini (int)
  source: 'tunai' | 'titipan';
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Saldo titipan (uang titipan) per taruna per pos/kategori. Sisa pembayaran di muka yang belum dipakai. */
export interface CadetCredit {
  id: string; // cadetId__categoryId
  cadetId: string;
  categoryId: string;
  balance: number; // int >= 0
  schoolId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Rencana satu baris alokasi untuk dialog multi-bayar (hasil planMultiPayment). */
export interface MultiAllocationPlan {
  invoiceId: string;
  periodMonth: string;
  categoryId: string;
  categoryName: string;
  amount: number;
}

export interface MultiPaymentPlan {
  allocations: MultiAllocationPlan[];
  /** Sisa uang yang menjadi saldo titipan (per kategori pemisah bukan; disimpan per kategori pertama) */
  titipanAmount: number;
  titipanCategoryId: string;
  allocatedTotal: number;
  valid: boolean;
  error?: string;
}

export type PermissionKey =
  | 'view_all'
  | 'record_cashflow'
  | 'record_installment'
  | 'manage_invoices'
  | 'manage_budgets'
  | 'send_wa_reminder'
  | 'export_pdf'
  | 'manage_master_data'
  | 'manage_categories'
  | 'manage_opening_balance'
  | 'manage_roles'
  | 'delete_records';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin Sistem',
  bendahara: 'Bendahara Sekolah',
  staf: 'Staf Administrasi (Wakil Bendahara)',
  auditor: 'Auditor Internal',
};

/**
 * Strict Segregation of Duties:
 * - Admin Sistem: creates staff accounts by role, manages master data (kelas & taruna) and Saldo Awal kantong kas.
 * - Bendahara Sekolah: executes all daily financial input (arus kas, tagihan/cicilan taruna, pagu anggaran, WA, koreksi kas)
 *   plus manages Kategori Pemasukan/Pengeluaran and Sumber Dana / Kantong Kas Sekolah.
 * - Staf Administrasi (Wakil Bendahara): menerima pembayaran TUNAI dari orang tua
 *   (cicilan per-tagihan maupun multi-tagihan lump sum) saat bendahara berhalangan,
 *   kirim WA pengingat/kuitansi, dan cetak PDF. Transfer/QRIS, refund titipan,
 *   koreksi, dan kelola master tetap eksklusif Bendahara.
 * - Auditor Internal: full read-only audit & PDF reporting access.
 */
export const ROLE_PERMISSIONS: Record<UserRole, Record<PermissionKey, boolean>> = {
  admin: {
    view_all: true,
    record_cashflow: false,
    record_installment: false,
    manage_invoices: false,
    manage_budgets: false,
    send_wa_reminder: false,
    export_pdf: true,
    manage_master_data: true,
    manage_categories: false,
    manage_opening_balance: true,
    manage_roles: true,
    delete_records: false,
  },
  bendahara: {
    view_all: true,
    record_cashflow: true,
    record_installment: true,
    manage_invoices: true,
    manage_budgets: true,
    send_wa_reminder: true,
    export_pdf: true,
    manage_master_data: false,
    manage_categories: true,
    manage_opening_balance: false,
    manage_roles: false,
    delete_records: true,
  },
  staf: {
    view_all: true,
    record_cashflow: false,
    // Staf = Wakil Bendahara (kasir tunai): menerima tunai + multi tunai
    // dari orang tua saat bendahara berhalangan (sakit/kegiatan luar).
    // Transfer/QRIS, refund, koreksi, dan kelola master tetap Bendahara.
    record_installment: true,
    manage_invoices: false,
    manage_budgets: false,
    send_wa_reminder: true,
    export_pdf: true,
    manage_master_data: false,
    manage_categories: false,
    manage_opening_balance: false,
    manage_roles: false,
    delete_records: false,
  },
  auditor: {
    view_all: true,
    record_cashflow: false,
    record_installment: false,
    manage_invoices: false,
    manage_budgets: false,
    send_wa_reminder: false,
    export_pdf: true,
    manage_master_data: false,
    manage_categories: false,
    manage_opening_balance: false,
    manage_roles: false,
    delete_records: false,
  },
};
