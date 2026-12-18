import type {
  AuditAction,
  AuditLog,
  BankStatementMutation,
  BillingCycle,
  Budget,
  Cadet,
  CadetClearance,
  CadetMajor,
  CadetStatus,
  CalendarDeadline,
  CalendarDeadlineCategory,
  CashAdvance,
  Cashflow,
  Category,
  FundSource,
  FundSourceKind,
  GradeLevel,
  Invoice,
  MonthlyClosing,
  PaymentAllocation,
  CadetCredit,
  MonthlyClosingStatus,
  PaymentMethod,
  ProofStatus,
  MasterMajor,
  SchoolClass,
  StaffInvite,
  UserProfile,
  UserRole,
} from '../types/finance';
import type { DataWindowState } from '../services/listenerWindow';
import type { SeedBundle } from '../data/seedData';
import type { Dispatch, SetStateAction } from 'react';
import type { ParsedBankStatementDraft } from '../utils/financeRules';
import type { CadetImportDraft } from '../utils/cadetImport';

/**
 * `unregistered` = pengguna berhasil login Google tetapi TIDAK punya profil staf
 * (atau profilnya dinonaktifkan). Mode ini sengaja terpisah dari `unauthenticated`
 * agar aplikasi tidak pernah mencoba membuat profil sendiri (lihat temuan K-1).
 */
export type AppMode = 'unauthenticated' | 'unregistered' | 'demo' | 'cloud';

export type AccessBlockReason = 'not_registered' | 'inactive';

export interface AccessBlockInfo {
  reason: AccessBlockReason;
  email: string;
}

export interface AddCashflowInput {
  type: Cashflow['type'];
  categoryId: string;
  amount: number;
  date: string;
  description: string;
  paymentMethod: PaymentMethod;
  fundSourceId?: string;
  referenceNo?: string;
  proofStatus?: ProofStatus;
  proofDataUrl?: string;
  proofFileName?: string;
  proofReason?: string;
}

export interface UpdateTransactionProofInput {
  proofStatus: ProofStatus;
  proofDataUrl: string;
  proofFileName: string;
  proofReason: string;
}

export interface AddCategoryInput {
  name: string;
  type: Cashflow['type'];
  isRoutine: boolean;
  billingCycle?: BillingCycle;
  dueDay: number;
  defaultAmount: number;
  description: string;
}

export interface AddFundSourceInput {
  name: string;
  kind: FundSourceKind;
  accountInfo: string;
  openingBalance: number;
  description: string;
}

export interface AddCadetInput {
  nisn: string;
  fullName: string;
  classId?: string;
  className: string;
  major: CadetMajor;
  guardianName: string;
  guardianPhone: string;
  entryYear: number;
  status: CadetStatus;
}

export interface UpdateCadetInput {
  nisn: string;
  fullName: string;
  classId?: string;
  className: string;
  major: CadetMajor;
  guardianName: string;
  guardianPhone?: string;
  entryYear: number;
  status: CadetStatus;
}

export interface SchoolClassInput {
  name: string;
  gradeLevel: GradeLevel;
  major: CadetMajor;
  homeroomTeacher: string;
  academicYear: string;
}

export interface CreateStaffAccountInput {
  displayName: string;
  email: string;
  role: UserRole;
}

export interface AddInvoiceInput {
  cadetId: string;
  categoryId: string;
  periodMonth: string;
  totalAmount: number;
  discountAmount?: number;
  discountReason?: string;
  dueDate: string;
  allowInstallment: boolean;
  notes: string;
}

export interface CorrectCashflowInput {
  description: string;
  paymentMethod: PaymentMethod;
  referenceNo: string;
  correctionReason: string;
}

export interface SaveMonthlyClosingInput {
  periodMonth: string;
  closingDate: string;
  bookCashBalance: number;
  physicalCashCount: number;
  bookBankBalance: number;
  bankStatementBalance: number;
  varianceNotes: string;
  status: MonthlyClosingStatus;
  principalName: string;
  treasurerName: string;
}

export interface CreateCashAdvanceInput {
  activityName: string;
  recipientName: string;
  fundSourceId: string;
  categoryId: string;
  disbursementDate: string;
  dueDate: string;
  advanceAmount: number;
  paymentMethod: PaymentMethod;
  notes?: string;
}

export interface SettleCashAdvanceInput {
  realizedAmount: number;
  settlementDate: string;
  settlementNotes: string;
}

export interface AddCalendarDeadlineInput {
  title: string;
  category: CalendarDeadlineCategory;
  dueDate: string;
  notes: string;
}

export interface UpsertBudgetInput {
  periodMonth: string;
  categoryId: string;
  allocatedAmount: number;
  notes: string;
}

export interface FinanceContextValue {
  mode: AppMode;
  authReady: boolean;
  loadingData: boolean;
  currentUser: UserProfile | null;
  /** Terisi bila login berhasil tetapi akun tidak berhak masuk (K-1). */
  accessBlock: AccessBlockInfo | null;
  selectedMonth: string;
  setSelectedMonth: (month: string) => void;
  users: UserProfile[];
  staffInvites: StaffInvite[];
  classes: SchoolClass[];
  majors: MasterMajor[];
  categories: Category[];
  fundSources: FundSource[];
  cadets: Cadet[];
  invoices: Invoice[];
  cashflows: Cashflow[];
  paymentAllocations: PaymentAllocation[];
  cadetCredits: CadetCredit[];
  bankStatements: BankStatementMutation[];
  budgets: Budget[];
  monthlyClosings: MonthlyClosing[];
  cashAdvances: CashAdvance[];
  calendarDeadlines: CalendarDeadline[];
  auditLogs: AuditLog[];
  clearances: Map<string, CadetClearance>;
  isMonthClosed: (periodMonth: string) => boolean;
  /** Status keterpotongan data realtime (batas listener) — wajib ditampilkan ke pengguna. */
  dataWindow: DataWindowState;
  /** Menambah jendela data satu koleksi sebesar PAGE_STEP. */
  loadMoreData: (colName: string) => void;
  /** Memuat seluruh koleksi yang dibatasi (biaya baca lebih tinggi, atas permintaan pengguna). */
  loadAllData: () => void;
  statusMessage: string | null;
  clearStatusMessage: () => void;
  errorMessage: string | null;
  clearErrorMessage: () => void;
  /** Kegagalan menyimpan data demo; terpisah agar tidak terhapus oleh toast sukses. */
  demoStorageError: string | null;
  clearDemoStorageError: () => void;
  signInWithGoogle: () => Promise<void>;
  /** Ambil nomor WA wali satu taruna (lazy, sekali per id) dan kembalikan nomornya. */
  ensureGuardianPhone: (cadetId: string) => Promise<string>;
  enterDemoMode: (role?: UserRole) => Promise<void>;
  switchDemoRole: (role: UserRole) => void;
  logout: () => Promise<void>;
  seedCloudData: () => Promise<void>;
  addCashflow: (input: AddCashflowInput) => Promise<boolean>;
  correctCashflow: (txId: string, input: CorrectCashflowInput) => Promise<boolean>;
  createContraCashflow: (txId: string, reason: string, date?: string) => Promise<boolean>;
  deleteCashflow: (txId: string) => Promise<boolean>;
  updateTransactionProof: (txId: string, input: UpdateTransactionProofInput) => Promise<boolean>;
  toggleBankReconciled: (txId: string, reconciled: boolean, bankStatementRef?: string) => Promise<boolean>;
  addBankStatementMutations: (items: ParsedBankStatementDraft[]) => Promise<number>;
  matchBankStatementToCashflow: (statementId: string, cashflowId: string) => Promise<boolean>;
  matchAllBankSuggestions: (
    pairs: Array<{ statementId: string; cashflowId: string }>
  ) => Promise<number>;
  unmatchBankStatement: (statementId: string) => Promise<boolean>;
  deleteBankStatementMutation: (statementId: string) => Promise<boolean>;
  addCategory: (input: AddCategoryInput) => Promise<boolean>;
  updateCategory: (categoryId: string, input: AddCategoryInput) => Promise<boolean>;
  toggleCategoryActive: (categoryId: string) => Promise<boolean>;
  deleteCategory: (categoryId: string) => Promise<boolean>;
  syncStandardCadetFeeCategories: () => Promise<boolean>;
  updateStandardCadetCohortAmount: (categoryId: string, entryYear: number, amount: number) => Promise<boolean>;
  addFundSource: (input: AddFundSourceInput) => Promise<boolean>;
  updateFundSourceDetails: (
    fundId: string,
    input: { name: string; description: string; kind: FundSourceKind; accountInfo: string }
  ) => Promise<boolean>;
  updateFundSourceOpeningBalance: (fundId: string, openingBalance: number) => Promise<boolean>;
  toggleFundSourceActive: (fundId: string) => Promise<boolean>;
  deleteFundSource: (fundId: string) => Promise<boolean>;
  addClass: (input: SchoolClassInput) => Promise<boolean>;
  updateClass: (classId: string, input: SchoolClassInput) => Promise<boolean>;
  toggleClassActive: (classId: string) => Promise<boolean>;
  deleteClass: (classId: string) => Promise<boolean>;
  renameMajor: (oldMajor: string, newMajor: string) => Promise<boolean>;
  addMajor: (name: string) => Promise<boolean>;
  addCadet: (input: AddCadetInput) => Promise<boolean>;
  importCadets: (drafts: CadetImportDraft[]) => Promise<number>;
  updateCadet: (cadetId: string, input: UpdateCadetInput) => Promise<boolean>;
  deleteCadet: (cadetId: string) => Promise<boolean>;
  updateCadetStatus: (cadetId: string, status: CadetStatus) => Promise<boolean>;
  addInvoice: (input: AddInvoiceInput) => Promise<boolean>;
  applyInvoiceDiscount: (invoiceId: string, discountAmount: number, discountReason: string) => Promise<boolean>;
  generateMonthlySppInvoices: (periodMonth: string) => Promise<number>;
  generateAnnualCadetInvoices: (periodMonth: string) => Promise<number>;
  recordInstallment: (params: {
    invoiceId: string;
    amount: number;
    paymentMethod: PaymentMethod;
    fundSourceId?: string;
    notes?: string;
    proofStatus?: ProofStatus;
    proofDataUrl?: string;
    proofFileName?: string;
    proofReason?: string;
    /** Kunci tetap untuk satu percobaan bayar; kiriman ulang tidak dobel. */
    idempotencyKey?: string;
  }) => Promise<{ ok: boolean; referenceNo?: string; updatedInvoice?: Invoice; error?: string }>;
  logWhatsAppSent: (invoiceId: string, recipientName: string) => Promise<boolean>;
  recordTitipanRefund: (params: {
    cadetId: string;
    categoryId: string;
    amount: number;
    paymentMethod: PaymentMethod;
    fundSourceId?: string;
    notes?: string;
    idempotencyKey?: string;
  }) => Promise<{ ok: boolean; referenceNo?: string; newBalance?: number; error?: string }>;
  recordMultiPayment: (params: {
    cadetId: string;
    categoryIds: string[];
    amount: number;
    paymentMethod: PaymentMethod;
    fundSourceId?: string;
    notes?: string;
    proofStatus?: ProofStatus;
    proofDataUrl?: string;
    proofFileName?: string;
    proofReason?: string;
    idempotencyKey?: string;
  }) => Promise<{ ok: boolean; referenceNo?: string; titipanAmount?: number; allocatedCount?: number; error?: string }>;
  upsertBudget: (input: UpsertBudgetInput) => Promise<boolean>;
  saveMonthlyClosing: (input: SaveMonthlyClosingInput) => Promise<MonthlyClosing | null>;
  createCashAdvance: (input: CreateCashAdvanceInput) => Promise<boolean>;
  settleCashAdvance: (advanceId: string, input: SettleCashAdvanceInput) => Promise<boolean>;
  addCalendarDeadline: (input: AddCalendarDeadlineInput) => Promise<boolean>;
  toggleCalendarDeadline: (deadlineId: string) => Promise<boolean>;
  deleteCalendarDeadline: (deadlineId: string) => Promise<boolean>;
  createStaffAccount: (input: CreateStaffAccountInput) => Promise<boolean>;
  updateStaffInvite: (inviteId: string, role: UserRole, active: boolean) => Promise<boolean>;
  deleteStaffInvite: (inviteId: string) => Promise<boolean>;
  updateUserRole: (targetUid: string, role: UserRole, active: boolean) => Promise<boolean>;
}

/**
 * Props bersama hook mutasi tagihan: alur tagihan/penerbitan dan alur
 * pembayaran dipisah ke dua berkas, tetapi kontrak inputnya satu — sehingga
 * FinanceContext tidak perlu berubah saat alur dipindah.
 */
export type InvoiceMutationsProps = {
  mode: AppMode;
  currentUser: UserProfile | null;
  users: UserProfile[];
  cadets: Cadet[];
  categories: Category[];
  fundSources: FundSource[];
  cashflows: Cashflow[];
  invoices: Invoice[];
  cadetCredits: CadetCredit[];
  paymentAllocations: PaymentAllocation[];
  budgets: Budget[];
  auditLogs: AuditLog[];
  isMonthClosed: (periodMonth: string) => boolean;
  setInvoices: Dispatch<SetStateAction<Invoice[]>>;
  setCashflows: Dispatch<SetStateAction<Cashflow[]>>;
  setCadetCredits: Dispatch<SetStateAction<CadetCredit[]>>;
  setPaymentAllocations: Dispatch<SetStateAction<PaymentAllocation[]>>;
  setAuditLogs: Dispatch<SetStateAction<AuditLog[]>>;
  notify: (msg: string) => void;
  notifyError: (msg: string) => void;
  persistDemo: (partial: Partial<SeedBundle>) => void;
  appendDemoAudit: (
    prevLogs: AuditLog[],
    action: AuditAction,
    entityType: string,
    entityId: string,
    summary: string,
    amount: number
  ) => Promise<AuditLog[]>;
};
