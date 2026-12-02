import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  BankStatementMutation,
  BillingCycle,
  BOOTSTRAP_ADMIN_EMAIL,
  Budget,
  Cadet,
  CadetClearance,
  CadetMajor,
  CadetStatus,
  CalendarDeadline,
  CalendarDeadlineCategory,
  CashAdvance,
  CashAdvanceStatus,
  Cashflow,
  Category,
  FundSource,
  FundSourceKind,
  GradeLevel,
  Invoice,
  MonthlyClosing,
  MonthlyClosingStatus,
  PaymentMethod,
  ProofStatus,
  SCHOOL_ID,
  SchoolClass,
  StaffInvite,
  STANDARD_CADET_FEE_PRESETS,
  TransactionType,
  UserProfile,
  UserRole,
} from '../types/finance';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../services/firebase';
import { computeIntegrityHash, decryptSensitiveField, encryptSensitiveField } from '../utils/crypto';
import {
  applyInstallmentPayment,
  buildAnnualFeeInvoiceDrafts,
  calculateAdvanceSettlement,
  canPerformAction,
  canVerifyBankTransfer,
  emailToInviteId,
  evaluateCadetClearance,
  formatIDR,
  getAcademicYearLabel,
  getCategoryBillingCycle,
  getCurrentMonthISO,
  getInvoiceRemaining,
  getTodayISO,
  ParsedBankStatementDraft,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { buildInitialSeedData, SeedBundle } from '../data/seedData';

export type AppMode = 'unauthenticated' | 'demo' | 'cloud';

const DEMO_STORAGE_KEY = 'sikeu_maritim_kupang_demo_v8';

function toIsoString(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export interface AddCashflowInput {
  type: TransactionType;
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
  type: TransactionType;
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
  nis: string;
  fullName: string;
  classId?: string;
  className: string;
  major: CadetMajor;
  guardianName: string;
  guardianPhone: string;
  status: CadetStatus;
}

export interface UpdateCadetInput {
  nis: string;
  fullName: string;
  classId?: string;
  className: string;
  major: CadetMajor;
  guardianName: string;
  guardianPhone?: string;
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
  fundSourceId: string;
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

interface FinanceContextValue {
  mode: AppMode;
  authReady: boolean;
  loadingData: boolean;
  currentUser: UserProfile | null;
  selectedMonth: string;
  setSelectedMonth: (month: string) => void;
  users: UserProfile[];
  staffInvites: StaffInvite[];
  classes: SchoolClass[];
  categories: Category[];
  fundSources: FundSource[];
  cadets: Cadet[];
  invoices: Invoice[];
  cashflows: Cashflow[];
  bankStatements: BankStatementMutation[];
  budgets: Budget[];
  monthlyClosings: MonthlyClosing[];
  cashAdvances: CashAdvance[];
  calendarDeadlines: CalendarDeadline[];
  auditLogs: AuditLog[];
  clearances: Map<string, CadetClearance>;
  isMonthClosed: (periodMonth: string) => boolean;
  statusMessage: string | null;
  clearStatusMessage: () => void;
  errorMessage: string | null;
  clearErrorMessage: () => void;
  signInWithGoogle: () => Promise<void>;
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
  unmatchBankStatement: (statementId: string) => Promise<boolean>;
  deleteBankStatementMutation: (statementId: string) => Promise<boolean>;
  addCategory: (input: AddCategoryInput) => Promise<boolean>;
  toggleCategoryActive: (categoryId: string) => Promise<boolean>;
  deleteCategory: (categoryId: string) => Promise<boolean>;
  syncStandardCadetFeeCategories: () => Promise<boolean>;
  addFundSource: (input: AddFundSourceInput) => Promise<boolean>;
  updateFundSourceOpeningBalance: (fundId: string, openingBalance: number) => Promise<boolean>;
  toggleFundSourceActive: (fundId: string) => Promise<boolean>;
  deleteFundSource: (fundId: string) => Promise<boolean>;
  addClass: (input: SchoolClassInput) => Promise<boolean>;
  updateClass: (classId: string, input: SchoolClassInput) => Promise<boolean>;
  toggleClassActive: (classId: string) => Promise<boolean>;
  deleteClass: (classId: string) => Promise<boolean>;
  addCadet: (input: AddCadetInput) => Promise<boolean>;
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
  }) => Promise<{ ok: boolean; referenceNo?: string; updatedInvoice?: Invoice; error?: string }>;
  logWhatsAppSent: (invoiceId: string, recipientName: string) => Promise<boolean>;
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

const FinanceContext = createContext<FinanceContextValue | null>(null);

export function FinanceProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<AppMode>('unauthenticated');
  const [authReady, setAuthReady] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthISO());

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [staffInvites, setStaffInvites] = useState<StaffInvite[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [fundSources, setFundSources] = useState<FundSource[]>([]);
  const [cadets, setCadets] = useState<Cadet[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [cashflows, setCashflows] = useState<Cashflow[]>([]);
  const [bankStatements, setBankStatements] = useState<BankStatementMutation[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [monthlyClosings, setMonthlyClosings] = useState<MonthlyClosing[]>([]);
  const [cashAdvances, setCashAdvances] = useState<CashAdvance[]>([]);
  const [calendarDeadlines, setCalendarDeadlines] = useState<CalendarDeadline[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setStatusMessage(msg);
    setErrorMessage(null);
  }, []);

  const notifyError = useCallback((msg: string) => {
    setErrorMessage(msg);
  }, []);

  const isMonthClosed = useCallback(
    (periodMonth: string) =>
      monthlyClosings.some((c) => c.periodMonth === periodMonth && c.status === 'closed'),
    [monthlyClosings]
  );

  const persistDemo = useCallback(
    (partial: Partial<SeedBundle>) => {
      try {
        const merged: SeedBundle = {
          users: partial.users ?? users,
          staffInvites: partial.staffInvites ?? staffInvites,
          classes: partial.classes ?? classes,
          categories: partial.categories ?? categories,
          fundSources: partial.fundSources ?? fundSources,
          cadets: partial.cadets ?? cadets,
          invoices: partial.invoices ?? invoices,
          cashflows: partial.cashflows ?? cashflows,
          bankStatements: partial.bankStatements ?? bankStatements,
          budgets: partial.budgets ?? budgets,
          monthlyClosings: partial.monthlyClosings ?? monthlyClosings,
          cashAdvances: partial.cashAdvances ?? cashAdvances,
          calendarDeadlines: partial.calendarDeadlines ?? calendarDeadlines,
          auditLogs: partial.auditLogs ?? auditLogs,
        };
        localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(merged));
      } catch {
        // Ignore storage quota errors in sandboxed iframes
      }
    },
    [
      users,
      staffInvites,
      classes,
      categories,
      fundSources,
      cadets,
      invoices,
      cashflows,
      bankStatements,
      budgets,
      monthlyClosings,
      cashAdvances,
      calendarDeadlines,
      auditLogs,
    ]
  );

  const enterDemoMode = useCallback(async (role: UserRole = 'bendahara') => {
    setLoadingData(true);
    try {
      const savedRaw = localStorage.getItem(DEMO_STORAGE_KEY);
      let bundle = savedRaw ? (JSON.parse(savedRaw) as SeedBundle) : null;
      if (
        !bundle ||
        !Array.isArray(bundle.categories) ||
        bundle.categories.length === 0 ||
        !Array.isArray(bundle.classes) ||
        !Array.isArray(bundle.fundSources) ||
        bundle.fundSources.length === 0 ||
        !Array.isArray(bundle.monthlyClosings) ||
        !Array.isArray(bundle.cashAdvances) ||
        !Array.isArray(bundle.calendarDeadlines) ||
        !Array.isArray(bundle.bankStatements)
      ) {
        bundle = await buildInitialSeedData('demo-admin');
      } else {
        // Ensure decrypted plain phone numbers are hydrated
        bundle.cadets = await Promise.all(
          bundle.cadets.map(async (c) => ({
            ...c,
            guardianPhonePlain: c.guardianPhonePlain || (await decryptSensitiveField(c.guardianPhoneEnc)),
          }))
        );
        if (!Array.isArray(bundle.staffInvites)) {
          bundle.staffInvites = [];
        }
      }

      setUsers(bundle.users);
      setStaffInvites(bundle.staffInvites);
      setClasses(bundle.classes);
      setCategories(bundle.categories);
      setFundSources(bundle.fundSources);
      setCadets(bundle.cadets);
      setInvoices(bundle.invoices);
      setCashflows(bundle.cashflows);
      setBankStatements(bundle.bankStatements);
      setBudgets(bundle.budgets);
      setMonthlyClosings(bundle.monthlyClosings);
      setCashAdvances(bundle.cashAdvances);
      setCalendarDeadlines(bundle.calendarDeadlines);
      setAuditLogs(bundle.auditLogs);

      const matched = bundle.users.find((u) => u.role === role) ?? bundle.users[0];
      setCurrentUser({ ...matched, role });
      setMode('demo');
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(bundle));
    } finally {
      setLoadingData(false);
    }
  }, []);

  const switchDemoRole = useCallback(
    (role: UserRole) => {
      if (mode !== 'demo') return;
      const matched = users.find((u) => u.role === role);
      if (matched) {
        setCurrentUser(matched);
      } else if (currentUser) {
        setCurrentUser({ ...currentUser, role });
      }
      notify(`Peran simulasi diubah ke ${role.toUpperCase()}.`);
    },
    [mode, users, currentUser, notify]
  );

  // Check ?autostart=1 for immediate interactive preview / verification
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shouldAutostart = params.get('autostart') === '1';
    const requestedRole = params.get('role') as UserRole | null;
    const validRoles: UserRole[] = ['admin', 'bendahara', 'staf', 'auditor'];
    const initialDemoRole: UserRole =
      requestedRole && validRoles.includes(requestedRole) ? requestedRole : 'bendahara';

    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      if (user) {
        try {
          setLoadingData(true);
          const userRef = doc(db, 'users', user.uid);
          const snap = await getDoc(userRef);
          const isBootAdmin =
            user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() && user.emailVerified;

          if (!snap.exists()) {
            let assignedRole: UserRole = isBootAdmin ? 'admin' : 'auditor';
            let assignedName = (user.displayName || user.email?.split('@')[0] || 'Staf Sekolah').slice(0, 100);
            let claimedInviteId = '';

            if (!isBootAdmin && user.email) {
              const candidateId = emailToInviteId(user.email);
              try {
                const inviteRef = doc(db, 'staffInvites', candidateId);
                const inviteSnap = await getDoc(inviteRef);
                if (inviteSnap.exists()) {
                  const invData = inviteSnap.data();
                  if (invData.active === true && invData.claimed === false) {
                    assignedRole = invData.role as UserRole;
                    if (typeof invData.displayName === 'string' && invData.displayName.trim().length >= 2) {
                      assignedName = invData.displayName.trim().slice(0, 100);
                    }
                    claimedInviteId = candidateId;
                  }
                }
              } catch {
                // No valid pre-registered invite; fall back to read-only auditor
              }
            }

            if (claimedInviteId) {
              const batch = writeBatch(db);
              batch.set(userRef, {
                uid: user.uid,
                email: user.email ?? '',
                displayName: assignedName,
                role: assignedRole,
                active: true,
                inviteId: claimedInviteId,
                schoolId: SCHOOL_ID,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              batch.update(doc(db, 'staffInvites', claimedInviteId), {
                claimed: true,
                claimedByUid: user.uid,
                updatedAt: serverTimestamp(),
              });
              await batch.commit();
            } else {
              await setDoc(userRef, {
                uid: user.uid,
                email: user.email ?? '',
                displayName: assignedName,
                role: assignedRole,
                active: true,
                inviteId: '',
                schoolId: SCHOOL_ID,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }

            setCurrentUser({
              id: user.uid,
              uid: user.uid,
              email: user.email ?? '',
              displayName: assignedName,
              role: assignedRole,
              active: true,
              inviteId: claimedInviteId,
              schoolId: SCHOOL_ID,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            });
          } else {
            const d = snap.data();
            setCurrentUser({
              id: snap.id,
              uid: d.uid,
              email: d.email,
              displayName: d.displayName,
              role: isBootAdmin ? 'admin' : (d.role as UserRole),
              active: Boolean(d.active),
              inviteId: String(d.inviteId ?? ''),
              schoolId: d.schoolId,
              createdAt: toIsoString(d.createdAt),
              updatedAt: toIsoString(d.updatedAt),
            });
          }
          setMode('cloud');
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
        } finally {
          setLoadingData(false);
          setAuthReady(true);
        }
      } else {
        setAuthReady(true);
        if (shouldAutostart) {
          void enterDemoMode(initialDemoRole);
        }
      }
    });

    return () => unsub();
  }, [enterDemoMode]);

  // Attach real-time Firestore listeners only when authenticated in cloud mode
  useEffect(() => {
    if (mode !== 'cloud' || !fbUser || !currentUser) return;

    const unsubs: Array<() => void> = [];

    const subscribeCol = <T,>(
      colName: string,
      mapper: (id: string, data: Record<string, unknown>) => T,
      setter: (items: T[]) => void
    ) => {
      const q = query(collection(db, colName), where('schoolId', '==', SCHOOL_ID));
      const u = onSnapshot(
        q,
        (snap) => {
          const items = snap.docs.map((d) => mapper(d.id, d.data() as Record<string, unknown>));
          setter(items);
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      );
      unsubs.push(u);
    };

    subscribeCol<SchoolClass>(
      'classes',
      (id, d) => ({
        id,
        name: String(d.name ?? ''),
        gradeLevel: (d.gradeLevel as GradeLevel) || 'X',
        major: d.major as CadetMajor,
        homeroomTeacher: String(d.homeroomTeacher ?? ''),
        academicYear: String(d.academicYear ?? '2026/2027'),
        active: Boolean(d.active),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setClasses
    );

    subscribeCol<Category>(
      'categories',
      (id, d) => ({
        id,
        name: String(d.name ?? ''),
        type: d.type as TransactionType,
        isRoutine: Boolean(d.isRoutine),
        billingCycle:
          d.billingCycle === 'bulanan' ||
          d.billingCycle === 'tahunan' ||
          d.billingCycle === 'saat_pkl' ||
          d.billingCycle === 'insidental'
            ? (d.billingCycle as BillingCycle)
            : undefined,
        dueDay: Number(d.dueDay ?? 0),
        defaultAmount: Number(d.defaultAmount ?? 0),
        active: Boolean(d.active),
        description: String(d.description ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setCategories
    );

    subscribeCol<FundSource>(
      'fundSources',
      (id, d) => ({
        id,
        name: String(d.name ?? ''),
        kind: (d.kind as FundSourceKind) || 'pos_dana',
        accountInfo: String(d.accountInfo ?? ''),
        openingBalance: Number(d.openingBalance ?? 0),
        active: Boolean(d.active),
        description: String(d.description ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setFundSources
    );

    const cadetsQuery = query(collection(db, 'cadets'), where('schoolId', '==', SCHOOL_ID));
    unsubs.push(
      onSnapshot(
        cadetsQuery,
        async (snap) => {
          const decoded = await Promise.all(
            snap.docs.map(async (docSnap) => {
              const d = docSnap.data();
              const enc = String(d.guardianPhoneEnc ?? '');
              const plain = await decryptSensitiveField(enc);
              return {
                id: docSnap.id,
                nis: String(d.nis ?? ''),
                fullName: String(d.fullName ?? ''),
                classId: String(d.classId ?? ''),
                className: String(d.className ?? ''),
                major: d.major as CadetMajor,
                guardianName: String(d.guardianName ?? ''),
                guardianPhoneEnc: enc,
                guardianPhonePlain: plain,
                status: d.status as CadetStatus,
                schoolId: String(d.schoolId ?? SCHOOL_ID),
                createdBy: String(d.createdBy ?? ''),
                createdAt: toIsoString(d.createdAt),
                updatedAt: toIsoString(d.updatedAt),
              } as Cadet;
            })
          );
          setCadets(decoded);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'cadets')
      )
    );

    subscribeCol<Invoice>(
      'invoices',
      (id, d) => ({
        id,
        cadetId: String(d.cadetId ?? ''),
        cadetName: String(d.cadetName ?? ''),
        cadetNis: String(d.cadetNis ?? ''),
        className: String(d.className ?? ''),
        categoryId: String(d.categoryId ?? ''),
        categoryName: String(d.categoryName ?? ''),
        periodMonth: String(d.periodMonth ?? ''),
        totalAmount: Number(d.totalAmount ?? 0),
        discountAmount: typeof d.discountAmount === 'number' ? d.discountAmount : 0,
        discountReason: typeof d.discountReason === 'string' ? d.discountReason : '',
        paidAmount: Number(d.paidAmount ?? 0),
        dueDate: String(d.dueDate ?? ''),
        status: d.status as Invoice['status'],
        allowInstallment: Boolean(d.allowInstallment),
        waSentCount: Number(d.waSentCount ?? 0),
        lastWaSentAt: String(d.lastWaSentAt ?? ''),
        notes: String(d.notes ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setInvoices
    );

    subscribeCol<Cashflow>(
      'cashflows',
      (id, d) => ({
        id,
        type: d.type as TransactionType,
        categoryId: String(d.categoryId ?? ''),
        categoryName: String(d.categoryName ?? ''),
        amount: Number(d.amount ?? 0),
        date: String(d.date ?? ''),
        periodMonth: String(d.periodMonth ?? ''),
        description: String(d.description ?? ''),
        referenceNo: String(d.referenceNo ?? ''),
        paymentMethod: d.paymentMethod as PaymentMethod,
        fundSourceId: typeof d.fundSourceId === 'string' ? d.fundSourceId : '',
        fundSourceName: typeof d.fundSourceName === 'string' ? d.fundSourceName : '',
        proofStatus: (d.proofStatus === 'ada_bukti' || d.proofStatus === 'tanpa_bukti'
          ? d.proofStatus
          : undefined) as ProofStatus | undefined,
        proofDataUrl: typeof d.proofDataUrl === 'string' ? d.proofDataUrl : '',
        proofFileName: typeof d.proofFileName === 'string' ? d.proofFileName : '',
        proofReason: typeof d.proofReason === 'string' ? d.proofReason : '',
        bankReconciled: Boolean(d.bankReconciled),
        bankStatementRef: typeof d.bankStatementRef === 'string' ? d.bankStatementRef : '',
        bankReconciledAt: typeof d.bankReconciledAt === 'string' ? d.bankReconciledAt : '',
        bankReconciledBy: typeof d.bankReconciledBy === 'string' ? d.bankReconciledBy : '',
        isCorrection: Boolean(d.isCorrection),
        correctionOfId: typeof d.correctionOfId === 'string' ? d.correctionOfId : '',
        correctionReason: typeof d.correctionReason === 'string' ? d.correctionReason : '',
        invoiceId: String(d.invoiceId ?? ''),
        cadetId: String(d.cadetId ?? ''),
        recordedBy: String(d.recordedBy ?? ''),
        recordedByName: String(d.recordedByName ?? ''),
        integrityHash: String(d.integrityHash ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setCashflows
    );

    subscribeCol<BankStatementMutation>(
      'bankStatements',
      (id, d) => ({
        id,
        date: String(d.date ?? ''),
        periodMonth: String(d.periodMonth ?? ''),
        fundSourceId: String(d.fundSourceId ?? ''),
        fundSourceName: String(d.fundSourceName ?? ''),
        type: d.type as TransactionType,
        amount: Number(d.amount ?? 0),
        description: String(d.description ?? ''),
        statementRef: String(d.statementRef ?? ''),
        matchedCashflowId: typeof d.matchedCashflowId === 'string' ? d.matchedCashflowId : '',
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setBankStatements
    );

    subscribeCol<Budget>(
      'budgets',
      (id, d) => ({
        id,
        periodMonth: String(d.periodMonth ?? ''),
        categoryId: String(d.categoryId ?? ''),
        categoryName: String(d.categoryName ?? ''),
        type: d.type as TransactionType,
        allocatedAmount: Number(d.allocatedAmount ?? 0),
        notes: String(d.notes ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setBudgets
    );

    subscribeCol<MonthlyClosing>(
      'monthlyClosings',
      (id, d) => ({
        id,
        periodMonth: String(d.periodMonth ?? ''),
        closingDate: String(d.closingDate ?? ''),
        bookCashBalance: Number(d.bookCashBalance ?? 0),
        physicalCashCount: Number(d.physicalCashCount ?? 0),
        cashVariance: Number(d.cashVariance ?? 0),
        bookBankBalance: Number(d.bookBankBalance ?? 0),
        bankStatementBalance: Number(d.bankStatementBalance ?? 0),
        bankVariance: Number(d.bankVariance ?? 0),
        varianceNotes: String(d.varianceNotes ?? ''),
        status: (d.status as MonthlyClosingStatus) || 'draft',
        principalName: String(d.principalName ?? ''),
        treasurerName: String(d.treasurerName ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setMonthlyClosings
    );

    subscribeCol<CashAdvance>(
      'cashAdvances',
      (id, d) => ({
        id,
        activityName: String(d.activityName ?? ''),
        recipientName: String(d.recipientName ?? ''),
        fundSourceId: String(d.fundSourceId ?? ''),
        fundSourceName: String(d.fundSourceName ?? ''),
        categoryId: String(d.categoryId ?? ''),
        categoryName: String(d.categoryName ?? ''),
        disbursementDate: String(d.disbursementDate ?? ''),
        dueDate: String(d.dueDate ?? ''),
        advanceAmount: Number(d.advanceAmount ?? 0),
        realizedAmount: Number(d.realizedAmount ?? 0),
        returnAmount: Number(d.returnAmount ?? 0),
        reimburseAmount: Number(d.reimburseAmount ?? 0),
        status: (d.status as CashAdvanceStatus) || 'belum_dipertanggungjawabkan',
        disbursementTxId: String(d.disbursementTxId ?? ''),
        settlementTxId: String(d.settlementTxId ?? ''),
        settlementDate: String(d.settlementDate ?? ''),
        settlementNotes: String(d.settlementNotes ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setCashAdvances
    );

    subscribeCol<CalendarDeadline>(
      'calendarDeadlines',
      (id, d) => ({
        id,
        title: String(d.title ?? ''),
        category: (d.category as CalendarDeadlineCategory) || 'lainnya',
        dueDate: String(d.dueDate ?? ''),
        periodMonth: String(d.periodMonth ?? ''),
        completed: Boolean(d.completed),
        completedAt: String(d.completedAt ?? ''),
        notes: String(d.notes ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setCalendarDeadlines
    );

    subscribeCol<AuditLog>(
      'auditLogs',
      (id, d) => ({
        id,
        actorUid: String(d.actorUid ?? ''),
        actorEmail: String(d.actorEmail ?? ''),
        actorName: String(d.actorName ?? ''),
        actorRole: d.actorRole as UserRole,
        action: d.action as AuditAction,
        entityType: String(d.entityType ?? ''),
        entityId: String(d.entityId ?? ''),
        summary: String(d.summary ?? ''),
        amount: Number(d.amount ?? 0),
        integrityHash: String(d.integrityHash ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdAt: toIsoString(d.createdAt),
      }),
      setAuditLogs
    );

    // Users & pre-created staff invites lists are strictly admin-only per PII isolation rules
    if (currentUser.role === 'admin') {
      subscribeCol<UserProfile>(
        'users',
        (id, d) => ({
          id,
          uid: String(d.uid ?? id),
          email: String(d.email ?? ''),
          displayName: String(d.displayName ?? ''),
          role: d.role as UserRole,
          active: Boolean(d.active),
          inviteId: String(d.inviteId ?? ''),
          schoolId: String(d.schoolId ?? SCHOOL_ID),
          createdAt: toIsoString(d.createdAt),
          updatedAt: toIsoString(d.updatedAt),
        }),
        setUsers
      );
      subscribeCol<StaffInvite>(
        'staffInvites',
        (id, d) => ({
          id,
          email: String(d.email ?? ''),
          displayName: String(d.displayName ?? ''),
          role: d.role as UserRole,
          active: Boolean(d.active),
          claimed: Boolean(d.claimed),
          claimedByUid: String(d.claimedByUid ?? ''),
          schoolId: String(d.schoolId ?? SCHOOL_ID),
          createdBy: String(d.createdBy ?? ''),
          createdAt: toIsoString(d.createdAt),
          updatedAt: toIsoString(d.updatedAt),
        }),
        setStaffInvites
      );
    } else {
      setUsers([currentUser]);
      setStaffInvites([]);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [mode, fbUser, currentUser]);

  const signInWithGoogle = useCallback(async () => {
    try {
      setErrorMessage(null);
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan Google.';
      notifyError(`Autentikasi Google dibatalkan atau gagal: ${msg}`);
    }
  }, [notifyError]);

  const logout = useCallback(async () => {
    if (mode === 'cloud') {
      await signOut(auth);
    }
    setCurrentUser(null);
    setMode('unauthenticated');
    setStatusMessage(null);
  }, [mode]);

  const seedCloudData = useCallback(async () => {
    if (mode !== 'cloud' || !currentUser || currentUser.role !== 'admin') {
      notifyError('Hanya Admin Sistem pada mode Cloud yang dapat memuat master data awal sekolah.');
      return;
    }
    setLoadingData(true);
    try {
      const seed = await buildInitialSeedData(currentUser.uid);

      // Admin seeds master data strictly owned by Admin: classes, categories, fundSources, and cadets
      const batch = writeBatch(db);
      for (const cls of seed.classes) {
        const { id, ...rest } = cls;
        batch.set(doc(db, 'classes', id), {
          ...rest,
          createdBy: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const cat of seed.categories) {
        const { id, ...rest } = cat;
        batch.set(doc(db, 'categories', id), {
          ...rest,
          createdBy: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const fund of seed.fundSources) {
        const { id, ...rest } = fund;
        batch.set(doc(db, 'fundSources', id), {
          ...rest,
          createdBy: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const c of seed.cadets) {
        const { id, guardianPhonePlain: _omit, ...rest } = c;
        batch.set(doc(db, 'cadets', id), {
          ...rest,
          createdBy: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      const logId = makeDocId('log');
      const initHash = await computeIntegrityHash({
        id: logId,
        actorUid: currentUser.uid,
        action: 'kelola_kelas',
        amount: 0,
      });
      batch.set(doc(db, 'auditLogs', logId), {
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorName: currentUser.displayName,
        actorRole: currentUser.role,
        action: 'kelola_kelas',
        entityType: 'system',
        entityId: 'seed-master',
        summary: 'Memuat master data kelas, kategori, sumber dana/kantong kas, dan data taruna awal SMK Maritim Nusantara Kupang.',
        amount: 0,
        integrityHash: initHash,
        schoolId: SCHOOL_ID,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      notify('Master data awal (kelas, kategori, sumber dana, dan taruna) berhasil dimuat ke Cloud Firestore. Bendahara kini siap mencatat transaksi.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'seedCloudData');
    } finally {
      setLoadingData(false);
    }
  }, [mode, currentUser, notify, notifyError]);

  const appendDemoAudit = useCallback(
    async (
      prevLogs: AuditLog[],
      action: AuditAction,
      entityType: string,
      entityId: string,
      summary: string,
      amount: number
    ): Promise<AuditLog[]> => {
      if (!currentUser) return prevLogs;
      const id = makeDocId('log');
      const hash = await computeIntegrityHash({
        id,
        actorUid: currentUser.uid,
        action,
        entityId,
        amount,
      });
      const log: AuditLog = {
        id,
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorName: currentUser.displayName,
        actorRole: currentUser.role,
        action,
        entityType,
        entityId,
        summary: summary.slice(0, 300),
        amount,
        integrityHash: hash,
        schoolId: SCHOOL_ID,
        createdAt: new Date().toISOString(),
      };
      return [log, ...prevLogs];
    },
    [currentUser]
  );

  const addCashflow = useCallback(
    async (input: AddCashflowInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Akses ditolak: peran Anda tidak memiliki izin mencatat arus kas umum.');
        return false;
      }
      const cat = categories.find((c) => c.id === input.categoryId);
      if (!cat) {
        notifyError('Kategori transaksi tidak ditemukan.');
        return false;
      }
      if (!Number.isFinite(input.amount) || input.amount <= 0) {
        notifyError('Nominal transaksi harus lebih dari Rp 0.');
        return false;
      }
      const desc = input.description.trim().slice(0, 240);
      if (desc.length < 2) {
        notifyError('Uraian transaksi wajib diisi (minimal 2 karakter).');
        return false;
      }

      const id = makeDocId('tx');
      const periodMonth = input.date.slice(0, 7);
      if (isMonthClosed(periodMonth)) {
        notifyError(
          `Periode ${periodMonth} sudah ditutup buku (locked). Gunakan tanggal di bulan berjalan yang masih terbuka atau buat Jurnal Koreksi.`
        );
        return false;
      }
      const refPrefix = input.type === 'pemasukan' ? 'KM' : 'KK';
      const referenceNo = (
        input.referenceNo?.trim() || `${refPrefix}-${periodMonth.replace('-', '')}-${String(cashflows.length + 1).padStart(3, '0')}`
      ).slice(0, 50);

      const integrityHash = await computeIntegrityHash({
        id,
        type: input.type,
        amount: input.amount,
        date: input.date,
        referenceNo,
      });
      const nowIso = new Date().toISOString();

      const proofStatus: ProofStatus = input.proofStatus ?? 'tanpa_bukti';
      const proofDataUrl = (input.proofDataUrl ?? '').trim();
      const proofFileName = (input.proofFileName ?? '').trim().slice(0, 120);
      const proofReason =
        proofStatus === 'tanpa_bukti'
          ? (input.proofReason?.trim() || 'Belum melampirkan bukti fisik saat pencatatan').slice(0, 200)
          : '';

      if (input.proofStatus) {
        const proofCheck = validateTransactionProof({
          paymentMethod: input.paymentMethod,
          proofStatus,
          proofDataUrl,
          proofReason: input.proofReason,
        });
        if (!proofCheck.valid) {
          notifyError(proofCheck.error ?? 'Status bukti transaksi tidak valid.');
          return false;
        }
      }

      const resolvedFundId =
        input.fundSourceId || suggestFundSourceForCategory(cat.id, fundSources);
      const selectedFund = fundSources.find((f) => f.id === resolvedFundId);

      const newTx: Cashflow = {
        id,
        type: input.type,
        categoryId: cat.id,
        categoryName: cat.name,
        amount: Math.round(input.amount),
        date: input.date,
        periodMonth,
        description: desc,
        referenceNo,
        paymentMethod: input.paymentMethod,
        fundSourceId: selectedFund?.id ?? '',
        fundSourceName: selectedFund?.name ?? '',
        proofStatus,
        proofDataUrl: proofStatus === 'ada_bukti' ? proofDataUrl : '',
        proofFileName: proofStatus === 'ada_bukti' ? proofFileName : '',
        proofReason,
        bankReconciled: false,
        bankStatementRef: '',
        bankReconciledAt: '',
        bankReconciledBy: '',
        invoiceId: '',
        cadetId: '',
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const fundLabel = selectedFund ? ` [${selectedFund.name}]` : '';

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newTx;
          batch.set(doc(db, 'cashflows', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'catat_transaksi',
            entityType: 'cashflow',
            entityId: id,
            summary: `Mencatat ${input.type} ${cat.name}${fundLabel} (${referenceNo}) sebesar ${formatIDR(newTx.amount)}`.slice(0, 300),
            amount: newTx.amount,
            integrityHash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `cashflows/${id}`);
        }
      } else {
        const nextCashflows = [newTx, ...cashflows];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'catat_transaksi',
          'cashflow',
          id,
          `Mencatat ${input.type} ${cat.name}${fundLabel} (${referenceNo}) sebesar ${formatIDR(newTx.amount)}`,
          newTx.amount
        );
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`Transaksi ${referenceNo} sebesar ${formatIDR(newTx.amount)}${fundLabel} berhasil dicatat.`);
      return true;
    },
    [currentUser, categories, fundSources, cashflows, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const correctCashflow = useCallback(
    async (txId: string, input: CorrectCashflowInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang melakukan koreksi transaksi.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;
      if (isMonthClosed(target.periodMonth)) {
        notifyError(
          `Periode ${target.periodMonth} sudah ditutup buku. Gunakan jalur Jurnal Koreksi / Pembalikan pada bulan aktif agar jejak audit tetap utuh.`
        );
        return false;
      }
      const desc = input.description.trim().slice(0, 240);
      const refNo = input.referenceNo.trim().slice(0, 50);
      const reason = input.correctionReason.trim().slice(0, 240);
      if (desc.length < 2 || refNo.length < 3) {
        notifyError('Uraian (min 2 karakter) dan No. Bukti (min 3 karakter) wajib diisi.');
        return false;
      }
      if (reason.length < 5) {
        notifyError('Alasan koreksi wajib diisi (minimal 5 karakter) demi transparansi audit.');
        return false;
      }
      const selectedFund = fundSources.find((f) => f.id === input.fundSourceId);
      const fundSourceId = selectedFund?.id ?? target.fundSourceId ?? '';
      const fundSourceName = selectedFund?.name ?? target.fundSourceName ?? '';
      const integrityHash = await computeIntegrityHash({
        id: target.id,
        type: target.type,
        amount: target.amount,
        date: target.date,
        referenceNo: refNo,
        correctionReason: reason,
      });

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashflows', txId), {
            description: desc,
            paymentMethod: input.paymentMethod,
            fundSourceId,
            fundSourceName,
            referenceNo: refNo,
            correctionReason: reason,
            integrityHash,
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'koreksi_transaksi',
            entityType: 'cashflow',
            entityId: txId,
            summary: `Koreksi catatan ${refNo} (${target.categoryName}): ${reason}`.slice(0, 300),
            amount: target.amount,
            integrityHash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `cashflows/${txId}`);
        }
      } else {
        const nextCashflows = cashflows.map((t) =>
          t.id === txId
            ? {
                ...t,
                description: desc,
                paymentMethod: input.paymentMethod,
                fundSourceId,
                fundSourceName,
                referenceNo: refNo,
                correctionReason: reason,
                integrityHash,
                updatedAt: new Date().toISOString(),
              }
            : t
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'koreksi_transaksi',
          'cashflow',
          txId,
          `Koreksi catatan ${refNo} (${target.categoryName}): ${reason}`,
          target.amount
        );
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }
      notify(`Koreksi transaksi ${refNo} berhasil disimpan dan tercatat di audit log.`);
      return true;
    },
    [currentUser, cashflows, fundSources, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const createContraCashflow = useCallback(
    async (txId: string, reason: string, date?: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang membuat jurnal koreksi / pembalikan.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;
      const cleanReason = reason.trim().slice(0, 240);
      if (cleanReason.length < 5) {
        notifyError('Alasan jurnal koreksi wajib diisi (minimal 5 karakter).');
        return false;
      }
      const txDate = date || getTodayISO();
      const periodMonth = txDate.slice(0, 7);
      if (isMonthClosed(periodMonth)) {
        notifyError(`Periode ${periodMonth} sudah ditutup buku. Pilih tanggal pada bulan yang masih terbuka.`);
        return false;
      }

      const id = makeDocId('kor');
      const contraType: TransactionType = target.type === 'pemasukan' ? 'pengeluaran' : 'pemasukan';
      const referenceNo = `KOR-${periodMonth.replace('-', '')}-${String(cashflows.length + 1).padStart(3, '0')}`;
      const desc = `[JURNAL KOREKSI ${target.referenceNo}] ${target.description}`.slice(0, 240);
      const nowIso = new Date().toISOString();
      const integrityHash = await computeIntegrityHash({
        id,
        type: contraType,
        amount: target.amount,
        date: txDate,
        referenceNo,
        correctionOfId: target.id,
      });

      const contraTx: Cashflow = {
        id,
        type: contraType,
        categoryId: target.categoryId,
        categoryName: target.categoryName,
        amount: target.amount,
        date: txDate,
        periodMonth,
        description: desc,
        referenceNo,
        paymentMethod: target.paymentMethod,
        fundSourceId: target.fundSourceId ?? '',
        fundSourceName: target.fundSourceName ?? '',
        isCorrection: true,
        correctionOfId: target.id,
        correctionReason: cleanReason,
        invoiceId: '',
        cadetId: target.cadetId ?? '',
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = contraTx;
          batch.set(doc(db, 'cashflows', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'koreksi_transaksi',
            entityType: 'cashflow',
            entityId: id,
            summary: `Jurnal pembalikan ${referenceNo} terhadap ${target.referenceNo} (${formatIDR(target.amount)}): ${cleanReason}`.slice(0, 300),
            amount: target.amount,
            integrityHash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `cashflows/${id}`);
        }
      } else {
        const nextCashflows = [contraTx, ...cashflows];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'koreksi_transaksi',
          'cashflow',
          id,
          `Jurnal pembalikan ${referenceNo} terhadap ${target.referenceNo} (${formatIDR(target.amount)}): ${cleanReason}`,
          target.amount
        );
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }
      notify(`Jurnal koreksi ${referenceNo} berhasil dibukukan (${contraType} ${formatIDR(target.amount)}).`);
      return true;
    },
    [currentUser, cashflows, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteCashflow = useCallback(
    async (txId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'delete_records')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menghapus catatan arus kas.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;
      if (isMonthClosed(target.periodMonth)) {
        notifyError(
          `Transaksi pada periode ${target.periodMonth} tidak dapat dihapus karena buku sudah ditutup. Gunakan Jurnal Koreksi / Pembalikan.`
        );
        return false;
      }

      if (mode === 'cloud') {
        try {
          await deleteDoc(doc(db, 'cashflows', txId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `cashflows/${txId}`);
        }
      } else {
        const nextCashflows = cashflows.filter((t) => t.id !== txId);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'koreksi_transaksi',
          'cashflow',
          txId,
          `Menghapus transaksi ${target.referenceNo} (${target.categoryName}) sebesar ${formatIDR(target.amount)}`,
          target.amount
        );
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }
      notify(`Transaksi ${target.referenceNo} telah dihapus.`);
      return true;
    },
    [currentUser, cashflows, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const addCategory = useCallback(
    async (input: AddCategoryInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Akses ditolak: hanya Admin Keuangan yang dapat mengatur kategori.');
        return false;
      }
      const name = input.name.trim().slice(0, 80);
      if (name.length < 2) {
        notifyError('Nama kategori wajib diisi minimal 2 karakter.');
        return false;
      }
      const id = makeDocId('cat');
      const nowIso = new Date().toISOString();
      const resolvedCycle: BillingCycle =
        input.billingCycle ?? (input.isRoutine ? 'bulanan' : 'insidental');
      const resolvedRoutine = resolvedCycle === 'bulanan' ? true : Boolean(input.isRoutine);
      const newCat: Category = {
        id,
        name,
        type: input.type,
        isRoutine: resolvedRoutine,
        billingCycle: resolvedCycle,
        dueDay: resolvedRoutine ? Math.max(1, Math.min(28, Math.round(input.dueDay || 10))) : 0,
        defaultAmount: Math.max(0, Math.round(input.defaultAmount || 0)),
        active: true,
        description: input.description.trim().slice(0, 200),
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newCat;
          batch.set(doc(db, 'categories', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'kelola_kategori', entityId: id });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_kategori',
            entityType: 'category',
            entityId: id,
            summary: `Menambahkan kategori ${input.type} baru: ${name}`.slice(0, 300),
            amount: newCat.defaultAmount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `categories/${id}`);
        }
      } else {
        const nextCategories = [...categories, newCat];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kategori',
          'category',
          id,
          `Menambahkan kategori ${input.type} baru: ${name}`,
          newCat.defaultAmount
        );
        setCategories(nextCategories);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories: nextCategories, cadets, invoices, cashflows, budgets, auditLogs: nextLogs });
      }

      notify(`Kategori "${name}" berhasil ditambahkan.`);
      return true;
    },
    [currentUser, mode, categories, auditLogs, users, cadets, invoices, cashflows, budgets, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const toggleCategoryActive = useCallback(
    async (categoryId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Hanya Admin Keuangan yang dapat mengubah status kategori.');
        return false;
      }
      const target = categories.find((c) => c.id === categoryId);
      if (!target) return false;
      const nextActive = !target.active;

      if (mode === 'cloud') {
        try {
          await updateDoc(doc(db, 'categories', categoryId), {
            active: nextActive,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `categories/${categoryId}`);
        }
      } else {
        const nextCategories = categories.map((c) =>
          c.id === categoryId ? { ...c, active: nextActive, updatedAt: new Date().toISOString() } : c
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kategori',
          'category',
          categoryId,
          `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} kategori ${target.name}`,
          0
        );
        setCategories(nextCategories);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories: nextCategories, cadets, invoices, cashflows, budgets, auditLogs: nextLogs });
      }
      notify(`Kategori "${target.name}" ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    },
    [currentUser, categories, mode, auditLogs, users, cadets, invoices, cashflows, budgets, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteCategory = useCallback(
    async (categoryId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Hanya Admin Keuangan yang dapat menghapus kategori.');
        return false;
      }
      const target = categories.find((c) => c.id === categoryId);
      if (!target) return false;

      if (mode === 'cloud') {
        try {
          await deleteDoc(doc(db, 'categories', categoryId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `categories/${categoryId}`);
        }
      } else {
        const nextCategories = categories.filter((c) => c.id !== categoryId);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kategori',
          'category',
          categoryId,
          `Menghapus kategori ${target.type}: ${target.name}`,
          0
        );
        setCategories(nextCategories);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories: nextCategories, cadets, invoices, cashflows, budgets, auditLogs: nextLogs });
      }
      notify(`Kategori "${target.name}" berhasil dihapus.`);
      return true;
    },
    [currentUser, categories, mode, auditLogs, users, cadets, invoices, cashflows, budgets, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const syncStandardCadetFeeCategories = useCallback(async (): Promise<boolean> => {
    if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
      notifyError('Akses ditolak: hanya Admin Sistem yang dapat menerapkan tarif standar taruna.');
      return false;
    }

    const nowIso = new Date().toISOString();
    const existingById = new Map(categories.map((c) => [c.id, c]));

    const upsertedList: Category[] = STANDARD_CADET_FEE_PRESETS.map((preset) => {
      const prev = existingById.get(preset.id);
      return {
        id: preset.id,
        name: preset.name,
        type: 'pemasukan',
        isRoutine: preset.isRoutine,
        billingCycle: preset.billingCycle,
        dueDay: preset.dueDay,
        defaultAmount: preset.defaultAmount,
        active: true,
        description: preset.description,
        schoolId: SCHOOL_ID,
        createdBy: prev?.createdBy || currentUser.uid,
        createdAt: prev?.createdAt || nowIso,
        updatedAt: nowIso,
      };
    });

    if (mode === 'cloud') {
      try {
        const batch = writeBatch(db);
        for (const cat of upsertedList) {
          const prev = existingById.get(cat.id);
          const { id, ...payload } = cat;
          if (prev) {
            batch.update(doc(db, 'categories', id), {
              name: payload.name,
              isRoutine: payload.isRoutine,
              billingCycle: payload.billingCycle,
              dueDay: payload.dueDay,
              defaultAmount: payload.defaultAmount,
              active: true,
              description: payload.description,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(doc(db, 'categories', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        const logId = makeDocId('log');
        const hash = await computeIntegrityHash({ id: logId, action: 'kelola_kategori', entityId: 'tarif-standar-taruna' });
        batch.set(doc(db, 'auditLogs', logId), {
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorName: currentUser.displayName,
          actorRole: currentUser.role,
          action: 'kelola_kategori',
          entityType: 'category',
          entityId: 'tarif-standar-taruna',
          summary: 'Menerapkan 5 tarif resmi pemasukan taruna (SPP 250rb, Sarpras 450rb, Komite 300rb, OSIS 100rb, Asuransi PKL 75rb).',
          amount: 1175000,
          integrityHash: hash,
          schoolId: SCHOOL_ID,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'categories/tarif-standar-taruna');
        return false;
      }
    } else {
      const presetIds = new Set(upsertedList.map((c) => c.id));
      const others = categories.filter((c) => !presetIds.has(c.id));
      const nextCategories = [...upsertedList, ...others];
      const nextLogs = await appendDemoAudit(
        auditLogs,
        'kelola_kategori',
        'category',
        'tarif-standar-taruna',
        'Menerapkan 5 tarif resmi pemasukan taruna (SPP 250rb, Sarpras 450rb, Komite 300rb, OSIS 100rb, Asuransi PKL 75rb).',
        1175000
      );
      setCategories(nextCategories);
      setAuditLogs(nextLogs);
      persistDemo({ categories: nextCategories, auditLogs: nextLogs });
    }

    notify('Tarif standar taruna (SPP Rp 250rb, Sarpras Rp 450rb, Komite Rp 300rb, OSIS Rp 100rb, Asuransi PKL Rp 75rb) berhasil diterapkan.');
    return true;
  }, [currentUser, categories, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]);

  const addFundSource = useCallback(
    async (input: AddFundSourceInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang dapat mengelola sumber dana / kantong kas.');
        return false;
      }
      const name = input.name.trim().slice(0, 80);
      if (name.length < 2) {
        notifyError('Nama sumber dana wajib diisi minimal 2 karakter.');
        return false;
      }
      if (fundSources.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
        notifyError(`Sumber dana "${name}" sudah terdaftar.`);
        return false;
      }
      const openingBalance = Math.max(0, Math.round(Number(input.openingBalance) || 0));
      const id = makeDocId('fund');
      const nowIso = new Date().toISOString();
      const newFund: FundSource = {
        id,
        name,
        kind: input.kind,
        accountInfo: input.accountInfo.trim().slice(0, 100),
        openingBalance,
        active: true,
        description: input.description.trim().slice(0, 200),
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newFund;
          batch.set(doc(db, 'fundSources', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'kelola_sumber_dana', entityId: id });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_sumber_dana',
            entityType: 'fundSource',
            entityId: id,
            summary: `Menambahkan sumber dana baru: ${name} (Saldo awal ${formatIDR(openingBalance)})`.slice(0, 300),
            amount: openingBalance,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `fundSources/${id}`);
        }
      } else {
        const nextFunds = [...fundSources, newFund];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_sumber_dana',
          'fundSource',
          id,
          `Menambahkan sumber dana baru: ${name} (Saldo awal ${formatIDR(openingBalance)})`,
          openingBalance
        );
        setFundSources(nextFunds);
        setAuditLogs(nextLogs);
        persistDemo({ fundSources: nextFunds, auditLogs: nextLogs });
      }
      notify(`Sumber dana "${name}" berhasil ditambahkan.`);
      return true;
    },
    [currentUser, fundSources, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const updateFundSourceOpeningBalance = useCallback(
    async (fundId: string, rawOpeningBalance: number): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_opening_balance')) {
        notifyError('Akses ditolak: hanya Bendahara Sekolah atau Admin Sistem yang dapat mengatur saldo awal.');
        return false;
      }
      const target = fundSources.find((f) => f.id === fundId);
      if (!target) {
        notifyError('Sumber dana tidak ditemukan.');
        return false;
      }
      const openingBalance = Math.round(Number(rawOpeningBalance));
      if (!Number.isFinite(openingBalance) || openingBalance < 0 || openingBalance > 10_000_000_000) {
        notifyError('Saldo awal harus berupa angka valid antara Rp 0 hingga Rp 10.000.000.000.');
        return false;
      }

      const summaryText = `Menyesuaikan saldo awal ${target.name} dari ${formatIDR(target.openingBalance)} menjadi ${formatIDR(openingBalance)}`.slice(
        0,
        300
      );

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'fundSources', fundId), {
            openingBalance,
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({
            id: logId,
            action: 'kelola_sumber_dana',
            entityId: fundId,
            openingBalance,
          });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_sumber_dana',
            entityType: 'fundSource',
            entityId: fundId,
            summary: summaryText,
            amount: openingBalance,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `fundSources/${fundId}`);
        }
      } else {
        const nextFunds = fundSources.map((f) =>
          f.id === fundId ? { ...f, openingBalance, updatedAt: new Date().toISOString() } : f
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_sumber_dana',
          'fundSource',
          fundId,
          summaryText,
          openingBalance
        );
        setFundSources(nextFunds);
        setAuditLogs(nextLogs);
        persistDemo({ fundSources: nextFunds, auditLogs: nextLogs });
      }
      notify(`Saldo awal "${target.name}" berhasil diperbarui menjadi ${formatIDR(openingBalance)}.`);
      return true;
    },
    [currentUser, fundSources, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const toggleFundSourceActive = useCallback(
    async (fundId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Hanya Admin Sistem yang dapat mengubah status sumber dana.');
        return false;
      }
      const target = fundSources.find((f) => f.id === fundId);
      if (!target) return false;
      const nextActive = !target.active;

      if (mode === 'cloud') {
        try {
          await updateDoc(doc(db, 'fundSources', fundId), {
            active: nextActive,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `fundSources/${fundId}`);
        }
      } else {
        const nextFunds = fundSources.map((f) =>
          f.id === fundId ? { ...f, active: nextActive, updatedAt: new Date().toISOString() } : f
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_sumber_dana',
          'fundSource',
          fundId,
          `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} sumber dana ${target.name}`,
          0
        );
        setFundSources(nextFunds);
        setAuditLogs(nextLogs);
        persistDemo({ fundSources: nextFunds, auditLogs: nextLogs });
      }
      notify(`Sumber dana "${target.name}" ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    },
    [currentUser, fundSources, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteFundSource = useCallback(
    async (fundId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Hanya Admin Sistem yang dapat menghapus sumber dana.');
        return false;
      }
      const target = fundSources.find((f) => f.id === fundId);
      if (!target) return false;
      const linkedTxCount = cashflows.filter((tx) => tx.fundSourceId === fundId).length;
      if (linkedTxCount > 0) {
        notifyError(
          `Sumber dana "${target.name}" memiliki ${linkedTxCount} transaksi tercatat dan tidak dapat dihapus. Nonaktifkan saja agar histori saldo tetap utuh.`
        );
        return false;
      }

      if (mode === 'cloud') {
        try {
          await deleteDoc(doc(db, 'fundSources', fundId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `fundSources/${fundId}`);
        }
      } else {
        const nextFunds = fundSources.filter((f) => f.id !== fundId);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_sumber_dana',
          'fundSource',
          fundId,
          `Menghapus sumber dana ${target.name}`,
          0
        );
        setFundSources(nextFunds);
        setAuditLogs(nextLogs);
        persistDemo({ fundSources: nextFunds, auditLogs: nextLogs });
      }
      notify(`Sumber dana "${target.name}" berhasil dihapus.`);
      return true;
    },
    [currentUser, fundSources, cashflows, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const addClass = useCallback(
    async (input: SchoolClassInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang berwenang mengelola master data kelas.');
        return false;
      }
      const name = input.name.trim().slice(0, 30);
      const homeroomTeacher = input.homeroomTeacher.trim().slice(0, 100);
      const academicYear = (input.academicYear.trim() || '2026/2027').slice(0, 20);
      if (name.length < 2) {
        notifyError('Nama kelas wajib diisi (minimal 2 karakter, mis. X NKN-A).');
        return false;
      }
      if (classes.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
        notifyError(`Kelas "${name}" sudah terdaftar di master data.`);
        return false;
      }

      const id = makeDocId('cls');
      const nowIso = new Date().toISOString();
      const newClass: SchoolClass = {
        id,
        name,
        gradeLevel: input.gradeLevel,
        major: input.major,
        homeroomTeacher,
        academicYear,
        active: true,
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newClass;
          batch.set(doc(db, 'classes', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'kelola_kelas', entityId: id });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_kelas',
            entityType: 'class',
            entityId: id,
            summary: `Menambahkan master kelas ${name} (${input.major}, TA ${academicYear})`.slice(0, 300),
            amount: 0,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `classes/${id}`);
        }
      } else {
        const nextClasses = [newClass, ...classes];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kelas',
          'class',
          id,
          `Menambahkan master kelas ${name} (${input.major}, TA ${academicYear})`,
          0
        );
        setClasses(nextClasses);
        setAuditLogs(nextLogs);
        persistDemo({ classes: nextClasses, auditLogs: nextLogs });
      }
      notify(`Master kelas "${name}" berhasil ditambahkan.`);
      return true;
    },
    [currentUser, classes, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const updateClass = useCallback(
    async (classId: string, input: SchoolClassInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Hanya Admin Sistem yang dapat mengubah master data kelas.');
        return false;
      }
      const target = classes.find((c) => c.id === classId);
      if (!target) return false;
      const name = input.name.trim().slice(0, 30);
      const homeroomTeacher = input.homeroomTeacher.trim().slice(0, 100);
      const academicYear = (input.academicYear.trim() || '2026/2027').slice(0, 20);
      if (name.length < 2) {
        notifyError('Nama kelas wajib diisi (minimal 2 karakter).');
        return false;
      }

      if (mode === 'cloud') {
        try {
          await updateDoc(doc(db, 'classes', classId), {
            name,
            gradeLevel: input.gradeLevel,
            major: input.major,
            homeroomTeacher,
            academicYear,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `classes/${classId}`);
        }
      } else {
        const nextClasses = classes.map((c) =>
          c.id === classId
            ? {
                ...c,
                name,
                gradeLevel: input.gradeLevel,
                major: input.major,
                homeroomTeacher,
                academicYear,
                updatedAt: new Date().toISOString(),
              }
            : c
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kelas',
          'class',
          classId,
          `Memperbarui master kelas ${name} (Wali Kelas: ${homeroomTeacher || '-'})`,
          0
        );
        setClasses(nextClasses);
        setAuditLogs(nextLogs);
        persistDemo({ classes: nextClasses, auditLogs: nextLogs });
      }
      notify(`Master kelas "${name}" berhasil diperbarui.`);
      return true;
    },
    [currentUser, classes, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const toggleClassActive = useCallback(
    async (classId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Hanya Admin Sistem yang dapat mengubah status kelas.');
        return false;
      }
      const target = classes.find((c) => c.id === classId);
      if (!target) return false;
      const nextActive = !target.active;

      if (mode === 'cloud') {
        try {
          await updateDoc(doc(db, 'classes', classId), {
            active: nextActive,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `classes/${classId}`);
        }
      } else {
        const nextClasses = classes.map((c) =>
          c.id === classId ? { ...c, active: nextActive, updatedAt: new Date().toISOString() } : c
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kelas',
          'class',
          classId,
          `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} kelas ${target.name}`,
          0
        );
        setClasses(nextClasses);
        setAuditLogs(nextLogs);
        persistDemo({ classes: nextClasses, auditLogs: nextLogs });
      }
      notify(`Kelas "${target.name}" ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    },
    [currentUser, classes, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteClass = useCallback(
    async (classId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Hanya Admin Sistem yang dapat menghapus master kelas.');
        return false;
      }
      const target = classes.find((c) => c.id === classId);
      if (!target) return false;
      const assignedCadets = cadets.filter((c) => c.classId === classId || c.className === target.name);
      if (assignedCadets.length > 0) {
        notifyError(`Kelas "${target.name}" masih memiliki ${assignedCadets.length} taruna terdaftar. Pindahkan taruna terlebih dahulu sebelum menghapus kelas.`);
        return false;
      }

      if (mode === 'cloud') {
        try {
          await deleteDoc(doc(db, 'classes', classId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `classes/${classId}`);
        }
      } else {
        const nextClasses = classes.filter((c) => c.id !== classId);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kelas',
          'class',
          classId,
          `Menghapus master kelas ${target.name}`,
          0
        );
        setClasses(nextClasses);
        setAuditLogs(nextLogs);
        persistDemo({ classes: nextClasses, auditLogs: nextLogs });
      }
      notify(`Master kelas "${target.name}" berhasil dihapus.`);
      return true;
    },
    [currentUser, classes, cadets, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const addCadet = useCallback(
    async (input: AddCadetInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang berwenang mengelola master data taruna.');
        return false;
      }
      const nis = input.nis.trim().slice(0, 30);
      const fullName = input.fullName.trim().slice(0, 100);
      const selectedClass = input.classId ? classes.find((c) => c.id === input.classId) : undefined;
      const classId = selectedClass?.id ?? (input.classId?.trim() || '');
      const className = (selectedClass?.name ?? input.className).trim().slice(0, 30);
      const major = selectedClass?.major ?? input.major;
      const guardianName = input.guardianName.trim().slice(0, 100);
      const guardianPhone = input.guardianPhone.trim();

      if (nis.length < 4 || fullName.length < 2 || className.length < 2 || guardianName.length < 2 || guardianPhone.length < 8) {
        notifyError('Lengkapi NIS (min 4 karakter), Nama Taruna, Kelas, Wali Murid, dan No. WhatsApp yang valid.');
        return false;
      }

      const id = makeDocId('cadet');
      const nowIso = new Date().toISOString();
      const guardianPhoneEnc = await encryptSensitiveField(guardianPhone);

      const newCadet: Cadet = {
        id,
        nis,
        fullName,
        classId,
        className,
        major,
        guardianName,
        guardianPhoneEnc,
        guardianPhonePlain: guardianPhone,
        status: input.status,
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, guardianPhonePlain: _plain, ...payload } = newCadet;
          batch.set(doc(db, 'cadets', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'kelola_taruna', entityId: id });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_taruna',
            entityType: 'cadet',
            entityId: id,
            summary: `Mendaftarkan Taruna ${fullName} (NIS ${nis}, Kelas ${className}) dengan nomor wali terenkripsi AES-GCM`.slice(0, 300),
            amount: 0,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `cadets/${id}`);
        }
      } else {
        const nextCadets = [newCadet, ...cadets];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_taruna',
          'cadet',
          id,
          `Mendaftarkan Taruna ${fullName} (NIS ${nis}, Kelas ${className}) dengan kontak wali terenkripsi`,
          0
        );
        setCadets(nextCadets);
        setAuditLogs(nextLogs);
        persistDemo({ cadets: nextCadets, auditLogs: nextLogs });
      }
      notify(`Master Taruna ${fullName} (${className}) berhasil disimpan.`);
      return true;
    },
    [currentUser, classes, mode, cadets, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const updateCadet = useCallback(
    async (cadetId: string, input: UpdateCadetInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang dapat mengubah master data taruna.');
        return false;
      }
      const existingCadet = cadets.find((c) => c.id === cadetId);
      if (!existingCadet) return false;

      if (input.status === 'pkl_kapal' || input.status === 'pindah') {
        const cl = evaluateCadetClearance(cadetId, invoices, getTodayISO());
        if (cl.totalArrears > 0) {
          notifyError(
            `Kebijakan Sekolah: ${existingCadet.fullName} masih memiliki tunggakan ${formatIDR(cl.totalArrears)}. Wajib lunas sebelum ${input.status === 'pkl_kapal' ? 'PKL di Kapal' : 'Pindah Sekolah'}.`
          );
          return false;
        }
      }

      const nis = input.nis.trim().slice(0, 30);
      const fullName = input.fullName.trim().slice(0, 100);
      const selectedClass = input.classId ? classes.find((c) => c.id === input.classId) : undefined;
      const classId = selectedClass?.id ?? (input.classId?.trim() || existingCadet.classId || '');
      const className = (selectedClass?.name ?? input.className).trim().slice(0, 30);
      const major = selectedClass?.major ?? input.major;
      const guardianName = input.guardianName.trim().slice(0, 100);
      const newPhone = input.guardianPhone?.trim() || '';

      if (nis.length < 4 || fullName.length < 2 || className.length < 2 || guardianName.length < 2) {
        notifyError('Lengkapi NIS, Nama Taruna, Kelas, dan Nama Wali Murid dengan benar.');
        return false;
      }

      const guardianPhonePlain = newPhone.length >= 8 ? newPhone : existingCadet.guardianPhonePlain || '';
      const guardianPhoneEnc =
        newPhone.length >= 8 ? await encryptSensitiveField(newPhone) : existingCadet.guardianPhoneEnc;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cadets', cadetId), {
            nis,
            fullName,
            classId,
            className,
            major,
            guardianName,
            guardianPhoneEnc,
            status: input.status,
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'kelola_taruna', entityId: cadetId });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_taruna',
            entityType: 'cadet',
            entityId: cadetId,
            summary: `Memperbarui master data Taruna ${fullName} (NIS ${nis}, Kelas ${className})`.slice(0, 300),
            amount: 0,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `cadets/${cadetId}`);
        }
      } else {
        const nextCadets = cadets.map((c) =>
          c.id === cadetId
            ? {
                ...c,
                nis,
                fullName,
                classId,
                className,
                major,
                guardianName,
                guardianPhoneEnc,
                guardianPhonePlain,
                status: input.status,
                updatedAt: new Date().toISOString(),
              }
            : c
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_taruna',
          'cadet',
          cadetId,
          `Memperbarui master data Taruna ${fullName} (NIS ${nis}, Kelas ${className})`,
          0
        );
        setCadets(nextCadets);
        setAuditLogs(nextLogs);
        persistDemo({ cadets: nextCadets, auditLogs: nextLogs });
      }
      notify(`Data Taruna ${fullName} berhasil diperbarui.`);
      return true;
    },
    [currentUser, cadets, classes, invoices, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteCadet = useCallback(
    async (cadetId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Hanya Admin Sistem yang dapat menghapus data taruna.');
        return false;
      }
      const target = cadets.find((c) => c.id === cadetId);
      if (!target) return false;

      const hasInvoices = invoices.some((inv) => inv.cadetId === cadetId);
      if (hasInvoices) {
        notifyError(`Taruna "${target.fullName}" sudah memiliki histori tagihan keuangan dan tidak dapat dihapus demi integritas audit. Ubah statusnya jika sudah lulus/pindah.`);
        return false;
      }

      if (mode === 'cloud') {
        try {
          await deleteDoc(doc(db, 'cadets', cadetId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `cadets/${cadetId}`);
        }
      } else {
        const nextCadets = cadets.filter((c) => c.id !== cadetId);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_taruna',
          'cadet',
          cadetId,
          `Menghapus master data Taruna ${target.fullName} (NIS ${target.nis})`,
          0
        );
        setCadets(nextCadets);
        setAuditLogs(nextLogs);
        persistDemo({ cadets: nextCadets, auditLogs: nextLogs });
      }
      notify(`Data Taruna ${target.fullName} berhasil dihapus.`);
      return true;
    },
    [currentUser, cadets, invoices, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const updateCadetStatus = useCallback(
    async (cadetId: string, status: CadetStatus): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Hanya Admin Sistem yang dapat memperbarui status master taruna.');
        return false;
      }
      const cadet = cadets.find((c) => c.id === cadetId);
      if (!cadet) return false;

      // Enforce strict school policy before moving status to PKL di Kapal or Pindah Sekolah
      if (status === 'pkl_kapal' || status === 'pindah') {
        const cl = evaluateCadetClearance(cadetId, invoices, getTodayISO());
        if (cl.totalArrears > 0) {
          notifyError(
            `Kebijakan Sekolah: ${cadet.fullName} masih memiliki tunggakan ${formatIDR(cl.totalArrears)}. Wajib lunas sebelum ${status === 'pkl_kapal' ? 'PKL di Kapal' : 'Pindah Sekolah'}.`
          );
          return false;
        }
      }

      if (mode === 'cloud') {
        try {
          await updateDoc(doc(db, 'cadets', cadetId), { status, updatedAt: serverTimestamp() });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `cadets/${cadetId}`);
        }
      } else {
        const nextCadets = cadets.map((c) =>
          c.id === cadetId ? { ...c, status, updatedAt: new Date().toISOString() } : c
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_taruna',
          'cadet',
          cadetId,
          `Memperbarui status akademik ${cadet.fullName} menjadi ${status}`,
          0
        );
        setCadets(nextCadets);
        setAuditLogs(nextLogs);
        persistDemo({ cadets: nextCadets, auditLogs: nextLogs });
      }
      notify(`Status Taruna ${cadet.fullName} diperbarui menjadi ${status.replace('_', ' ').toUpperCase()}.`);
      return true;
    },
    [currentUser, cadets, invoices, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const addInvoice = useCallback(
    async (input: AddInvoiceInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Akses ditolak: hanya Bendahara Sekolah yang berwenang membuat tagihan taruna.');
        return false;
      }
      const cadet = cadets.find((c) => c.id === input.cadetId);
      const cat = categories.find((c) => c.id === input.categoryId);
      if (!cadet || !cat) {
        notifyError('Pilih Taruna dan Kategori iuran yang valid.');
        return false;
      }
      if (!Number.isFinite(input.totalAmount) || input.totalAmount <= 0) {
        notifyError('Nominal tagihan harus lebih besar dari Rp 0.');
        return false;
      }

      const totalAmount = Math.round(input.totalAmount);
      const discountAmount = Math.max(0, Math.min(totalAmount, Math.round(Number(input.discountAmount) || 0)));
      const discountReason = (input.discountReason ?? '').trim().slice(0, 160);
      const netAmount = Math.max(0, totalAmount - discountAmount);
      const initialStatus: Invoice['status'] = netAmount === 0 ? 'lunas' : 'belum_bayar';

      const id = makeDocId('inv');
      const nowIso = new Date().toISOString();
      const newInv: Invoice = {
        id,
        cadetId: cadet.id,
        cadetName: cadet.fullName,
        cadetNis: cadet.nis,
        className: cadet.className,
        categoryId: cat.id,
        categoryName: cat.name,
        periodMonth: input.periodMonth,
        totalAmount,
        discountAmount,
        discountReason,
        paidAmount: 0,
        dueDate: input.dueDate,
        status: initialStatus,
        allowInstallment: input.allowInstallment,
        waSentCount: 0,
        lastWaSentAt: '',
        notes: input.notes.trim().slice(0, 300),
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newInv;
          batch.set(doc(db, 'invoices', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'buat_tagihan', entityId: id, amount: netAmount });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'buat_tagihan',
            entityType: 'invoice',
            entityId: id,
            summary: `Membuat tagihan ${cat.name} (${input.periodMonth}) untuk ${cadet.fullName} sebesar ${formatIDR(totalAmount)}${discountAmount > 0 ? ` (keringanan ${formatIDR(discountAmount)})` : ''}`.slice(0, 300),
            amount: netAmount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `invoices/${id}`);
        }
      } else {
        const nextInvoices = [newInv, ...invoices];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          id,
          `Membuat tagihan ${cat.name} (${input.periodMonth}) untuk ${cadet.fullName} sebesar ${formatIDR(totalAmount)}${discountAmount > 0 ? ` (keringanan ${formatIDR(discountAmount)})` : ''}`,
          netAmount
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, auditLogs: nextLogs });
      }
      notify(`Tagihan ${cat.name} untuk ${cadet.fullName} berhasil dibuat.`);
      return true;
    },
    [currentUser, cadets, categories, mode, invoices, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const applyInvoiceDiscount = useCallback(
    async (invoiceId: string, discountAmountRaw: number, discountReasonRaw: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menetapkan beasiswa atau keringanan tagihan.');
        return false;
      }
      const inv = invoices.find((i) => i.id === invoiceId);
      if (!inv) return false;

      const discountAmount = Math.max(0, Math.round(discountAmountRaw));
      const maxAllowedDiscount = Math.max(0, inv.totalAmount - inv.paidAmount);
      if (discountAmount > maxAllowedDiscount) {
        notifyError(
          `Nominal keringanan maksimal ${formatIDR(maxAllowedDiscount)} (tagihan pokok dikurangi yang sudah dibayar).`
        );
        return false;
      }
      const discountReason = discountReasonRaw.trim().slice(0, 160);
      if (discountAmount > 0 && discountReason.length < 3) {
        notifyError('Isi keterangan beasiswa/keringanan (minimal 3 karakter).');
        return false;
      }

      const netAmount = Math.max(0, inv.totalAmount - discountAmount);
      const nextStatus: Invoice['status'] =
        inv.paidAmount >= netAmount ? 'lunas' : inv.paidAmount > 0 ? 'cicilan' : 'belum_bayar';

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'invoices', invoiceId), {
            discountAmount,
            discountReason,
            status: nextStatus,
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({
            id: logId,
            action: 'keringanan_tagihan',
            entityId: invoiceId,
            amount: discountAmount,
          });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'keringanan_tagihan',
            entityType: 'invoice',
            entityId: invoiceId,
            summary: `Menetapkan beasiswa/keringanan ${formatIDR(discountAmount)} untuk ${inv.cadetName} (${inv.categoryName} ${inv.periodMonth}): ${discountReason || 'Reset keringanan'}`.slice(0, 300),
            amount: discountAmount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoiceId}`);
        }
      } else {
        const nextInvoices = invoices.map((i) =>
          i.id === invoiceId
            ? {
                ...i,
                discountAmount,
                discountReason,
                status: nextStatus,
                updatedAt: new Date().toISOString(),
              }
            : i
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'keringanan_tagihan',
          'invoice',
          invoiceId,
          `Menetapkan beasiswa/keringanan ${formatIDR(discountAmount)} untuk ${inv.cadetName} (${inv.categoryName} ${inv.periodMonth}): ${discountReason || 'Reset keringanan'}`,
          discountAmount
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, auditLogs: nextLogs });
      }
      notify(
        `Keringanan ${formatIDR(discountAmount)} untuk ${inv.cadetName} diterapkan. Sisa tagihan kini ${formatIDR(Math.max(0, netAmount - inv.paidAmount))}.`
      );
      return true;
    },
    [currentUser, invoices, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const generateMonthlySppInvoices = useCallback(
    async (periodMonth: string): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menerbitkan tagihan SPP massal.');
        return 0;
      }
      const sppCat =
        categories.find((c) => c.id === 'cat-spp' && c.active) ??
        categories.find((c) => c.type === 'pemasukan' && getCategoryBillingCycle(c) === 'bulanan' && c.active) ??
        categories.find((c) => c.type === 'pemasukan' && c.isRoutine && c.active) ??
        categories.find((c) => c.type === 'pemasukan' && c.active);
      if (!sppCat) {
        notifyError('Belum ada kategori pemasukan SPP aktif.');
        return 0;
      }

      const activeCadets = cadets.filter((c) => c.status === 'aktif');
      const existingCadetIds = new Set(
        invoices
          .filter((i) => i.periodMonth === periodMonth && i.categoryId === sppCat.id)
          .map((i) => i.cadetId)
      );
      const targets = activeCadets.filter((c) => !existingCadetIds.has(c.id));
      if (targets.length === 0) {
        notify(`Seluruh taruna aktif sudah memiliki tagihan ${sppCat.name} untuk periode ${periodMonth}.`);
        return 0;
      }

      const dueDay = String(Math.max(1, Math.min(28, sppCat.dueDay || 10))).padStart(2, '0');
      const dueDate = `${periodMonth}-${dueDay}`;
      const amount = sppCat.defaultAmount > 0 ? sppCat.defaultAmount : 250000;
      const nowIso = new Date().toISOString();

      const created: Invoice[] = targets.map((c) => ({
        id: makeDocId('inv'),
        cadetId: c.id,
        cadetName: c.fullName,
        cadetNis: c.nis,
        className: c.className,
        categoryId: sppCat.id,
        categoryName: sppCat.name,
        periodMonth,
        totalAmount: amount,
        paidAmount: 0,
        dueDate,
        status: 'belum_bayar',
        allowInstallment: true,
        waSentCount: 0,
        lastWaSentAt: '',
        notes: `Tagihan rutin bulanan ${sppCat.name} (mendukung cicilan).`,
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          for (const inv of created) {
            const { id, ...payload } = inv;
            batch.set(doc(db, 'invoices', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'buat_tagihan', count: created.length });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'buat_tagihan',
            entityType: 'invoice',
            entityId: `bulk-${periodMonth}`,
            summary: `Menerbitkan ${created.length} tagihan massal ${sppCat.name} periode ${periodMonth}`.slice(0, 300),
            amount: created.length * amount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'invoices/bulk');
        }
      } else {
        const nextInvoices = [...created, ...invoices];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          `bulk-${periodMonth}`,
          `Menerbitkan ${created.length} tagihan massal ${sppCat.name} periode ${periodMonth}`,
          created.length * amount
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories, cadets, invoices: nextInvoices, cashflows, budgets, auditLogs: nextLogs });
      }

      notify(`${created.length} tagihan ${sppCat.name} (${formatIDR(amount)}) untuk periode ${periodMonth} berhasil diterbitkan.`);
      return created.length;
    },
    [currentUser, categories, cadets, invoices, mode, auditLogs, users, cashflows, budgets, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const generateAnnualCadetInvoices = useCallback(
    async (periodMonth: string): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_invoices')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menerbitkan tagihan iuran tahunan massal.');
        return 0;
      }

      const ayLabel = getAcademicYearLabel(periodMonth);
      const drafts = buildAnnualFeeInvoiceDrafts(cadets, categories, invoices, periodMonth);
      if (drafts.length === 0) {
        notify(`Seluruh taruna aktif sudah memiliki tagihan iuran tahunan (Sarpras, Komite, OSIS) untuk TA ${ayLabel}.`);
        return 0;
      }

      const nowIso = new Date().toISOString();
      const created: Invoice[] = drafts.map((d) => ({
        id: makeDocId('inv'),
        cadetId: d.cadetId,
        cadetName: d.cadetName,
        cadetNis: d.cadetNis,
        className: d.className,
        categoryId: d.categoryId,
        categoryName: d.categoryName,
        periodMonth: d.periodMonth,
        totalAmount: d.totalAmount,
        paidAmount: 0,
        dueDate: d.dueDate,
        status: 'belum_bayar',
        allowInstallment: true,
        waSentCount: 0,
        lastWaSentAt: '',
        notes: d.notes,
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));
      const totalIssued = created.reduce((sum, inv) => sum + inv.totalAmount, 0);

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          for (const inv of created) {
            const { id, ...payload } = inv;
            batch.set(doc(db, 'invoices', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'buat_tagihan', count: created.length, ayLabel });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'buat_tagihan',
            entityType: 'invoice',
            entityId: `bulk-annual-${ayLabel.replace('/', '-')}`,
            summary: `Menerbitkan ${created.length} tagihan iuran tahunan (Sarpras, Komite, OSIS) TA ${ayLabel}`.slice(0, 300),
            amount: totalIssued,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'invoices/bulk-annual');
          return 0;
        }
      } else {
        const nextInvoices = [...created, ...invoices];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_tagihan',
          'invoice',
          `bulk-annual-${ayLabel.replace('/', '-')}`,
          `Menerbitkan ${created.length} tagihan iuran tahunan (Sarpras, Komite, OSIS) TA ${ayLabel}`,
          totalIssued
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, auditLogs: nextLogs });
      }

      notify(`${created.length} tagihan iuran tahunan TA ${ayLabel} (${formatIDR(totalIssued)}) berhasil diterbitkan.`);
      return created.length;
    },
    [currentUser, cadets, categories, invoices, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const recordInstallment = useCallback(
    async (params: {
      invoiceId: string;
      amount: number;
      paymentMethod: PaymentMethod;
      fundSourceId?: string;
      notes?: string;
      proofStatus?: ProofStatus;
      proofDataUrl?: string;
      proofFileName?: string;
      proofReason?: string;
    }): Promise<{ ok: boolean; referenceNo?: string; updatedInvoice?: Invoice; error?: string }> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_installment')) {
        const err = 'Akses ditolak: peran Anda tidak memiliki izin mencatat pembayaran iuran.';
        notifyError(err);
        return { ok: false, error: err };
      }
      const inv = invoices.find((i) => i.id === params.invoiceId);
      if (!inv) return { ok: false, error: 'Tagihan tidak ditemukan.' };

      const calc = applyInstallmentPayment(inv, Math.round(params.amount));
      if (!calc.valid) {
        notifyError(calc.error ?? 'Pembayaran tidak valid.');
        return { ok: false, error: calc.error };
      }

      const proofStatus: ProofStatus = params.proofStatus ?? 'tanpa_bukti';
      const proofDataUrl = (params.proofDataUrl ?? '').trim();
      const proofFileName = (params.proofFileName ?? '').trim().slice(0, 120);
      const proofReason =
        proofStatus === 'tanpa_bukti'
          ? (
              params.proofReason?.trim() ||
              (params.paymentMethod === 'tunai'
                ? 'Penerimaan tunai loket — kuitansi cetak diterbitkan sistem'
                : 'Belum melampirkan bukti transfer saat pencatatan')
            ).slice(0, 200)
          : '';

      if (params.proofStatus) {
        const proofCheck = validateTransactionProof({
          paymentMethod: params.paymentMethod,
          proofStatus,
          proofDataUrl,
          proofReason: params.proofReason,
        });
        if (!proofCheck.valid) {
          const err = proofCheck.error ?? 'Lampiran bukti pembayaran belum valid.';
          notifyError(err);
          return { ok: false, error: err };
        }
      }

      const today = getTodayISO();
      const periodMonth = today.slice(0, 7);
      const txId = makeDocId('tx');
      const referenceNo = `KWT-${periodMonth.replace('-', '')}-${String(cashflows.length + 1).padStart(3, '0')}`;
      const payAmt = Math.round(params.amount);
      const nowIso = new Date().toISOString();

      const resolvedFundId =
        params.fundSourceId ||
        (params.paymentMethod === 'tunai'
          ? fundSources.find((f) => f.active && f.kind === 'kas_tunai')?.id ||
            suggestFundSourceForCategory(inv.categoryId, fundSources)
          : suggestFundSourceForCategory(inv.categoryId, fundSources));
      const selectedFund = fundSources.find((f) => f.id === resolvedFundId);

      const updatedNotes = (
        params.notes?.trim() ||
        `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${formatIDR(payAmt)} (${params.paymentMethod.toUpperCase()}) tgl ${today}`
      ).slice(0, 300);

      const updatedInvoice: Invoice = {
        ...inv,
        paidAmount: calc.newPaidAmount,
        status: calc.newStatus,
        notes: updatedNotes,
        updatedAt: nowIso,
      };

      const integrityHash = await computeIntegrityHash({
        id: txId,
        type: 'pemasukan',
        amount: payAmt,
        invoiceId: inv.id,
        referenceNo,
      });

      const newCashflow: Cashflow = {
        id: txId,
        type: 'pemasukan',
        categoryId: inv.categoryId,
        categoryName: inv.categoryName,
        amount: payAmt,
        date: today,
        periodMonth,
        description: `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${inv.categoryName} — ${inv.cadetName} (${inv.className})`.slice(0, 240),
        referenceNo,
        paymentMethod: params.paymentMethod,
        fundSourceId: selectedFund?.id ?? '',
        fundSourceName: selectedFund?.name ?? '',
        proofStatus,
        proofDataUrl: proofStatus === 'ada_bukti' ? proofDataUrl : '',
        proofFileName: proofStatus === 'ada_bukti' ? proofFileName : '',
        proofReason,
        bankReconciled: false,
        bankStatementRef: '',
        bankReconciledAt: '',
        bankReconciledBy: '',
        invoiceId: inv.id,
        cadetId: inv.cadetId,
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const fundLabel = selectedFund ? ` ke ${selectedFund.name}` : '';

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'invoices', inv.id), {
            paidAmount: calc.newPaidAmount,
            status: calc.newStatus,
            notes: updatedNotes,
            updatedAt: serverTimestamp(),
          });
          const { id: _id, ...txPayload } = newCashflow;
          batch.set(doc(db, 'cashflows', txId), {
            ...txPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'bayar_cicilan',
            entityType: 'invoice',
            entityId: inv.id,
            summary: `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${inv.categoryName} ${inv.cadetName} sebesar ${formatIDR(payAmt)}${fundLabel} (${referenceNo})`.slice(0, 300),
            amount: payAmt,
            integrityHash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `invoices/${inv.id}`);
        }
      } else {
        const nextInvoices = invoices.map((i) => (i.id === inv.id ? updatedInvoice : i));
        const nextCashflows = [newCashflow, ...cashflows];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'bayar_cicilan',
          'invoice',
          inv.id,
          `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${inv.categoryName} ${inv.cadetName} sebesar ${formatIDR(payAmt)}${fundLabel} (${referenceNo})`,
          payAmt
        );
        setInvoices(nextInvoices);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(
        `Pembayaran ${formatIDR(payAmt)} untuk ${inv.cadetName} berhasil dicatat${fundLabel} (${calc.newStatus === 'lunas' ? 'LUNAS' : `Sisa ${formatIDR(calc.remainingAmount)}`}).`
      );
      return { ok: true, referenceNo, updatedInvoice };
    },
    [currentUser, invoices, cashflows, fundSources, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const logWhatsAppSent = useCallback(
    async (invoiceId: string, recipientName: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'send_wa_reminder')) {
        notifyError('Peran Anda tidak memiliki izin mengirim notifikasi tagihan WhatsApp.');
        return false;
      }
      const inv = invoices.find((i) => i.id === invoiceId);
      if (!inv) return false;
      const today = getTodayISO();
      const nextCount = inv.waSentCount + 1;
      const remaining = getInvoiceRemaining(inv);

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'invoices', inv.id), {
            waSentCount: nextCount,
            lastWaSentAt: today,
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'kirim_wa', entityId: inv.id, count: nextCount });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kirim_wa',
            entityType: 'invoice',
            entityId: inv.id,
            summary: `Mengirim pengingat tagihan WhatsApp ke ${recipientName} untuk ${inv.cadetName} (sisa ${formatIDR(remaining)})`.slice(0, 300),
            amount: remaining,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `invoices/${inv.id}`);
        }
      } else {
        const nextInvoices = invoices.map((i) =>
          i.id === inv.id ? { ...i, waSentCount: nextCount, lastWaSentAt: today, updatedAt: new Date().toISOString() } : i
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kirim_wa',
          'invoice',
          inv.id,
          `Mengirim pengingat tagihan WhatsApp ke ${recipientName} untuk ${inv.cadetName} (sisa ${formatIDR(remaining)})`,
          remaining
        );
        setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories, cadets, invoices: nextInvoices, cashflows, budgets, auditLogs: nextLogs });
      }
      notify(`Pengiriman notifikasi WhatsApp untuk ${inv.cadetName} tercatat di histori audit.`);
      return true;
    },
    [currentUser, invoices, mode, auditLogs, users, categories, cadets, cashflows, budgets, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const upsertBudget = useCallback(
    async (input: UpsertBudgetInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_budgets')) {
        notifyError('Akses ditolak: hanya Admin atau Bendahara yang dapat mengelola anggaran sekolah.');
        return false;
      }
      const cat = categories.find((c) => c.id === input.categoryId);
      if (!cat) {
        notifyError('Kategori anggaran tidak ditemukan.');
        return false;
      }
      if (!Number.isFinite(input.allocatedAmount) || input.allocatedAmount < 0) {
        notifyError('Nominal pagu anggaran tidak valid.');
        return false;
      }

      const existing = budgets.find(
        (b) => b.periodMonth === input.periodMonth && b.categoryId === input.categoryId
      );
      const id = existing ? existing.id : `bdg-${input.periodMonth}-${input.categoryId}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
      const amount = Math.round(input.allocatedAmount);
      const notes = input.notes.trim().slice(0, 240);
      const nowIso = new Date().toISOString();

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          if (existing) {
            batch.update(doc(db, 'budgets', id), {
              allocatedAmount: amount,
              notes,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(doc(db, 'budgets', id), {
              periodMonth: input.periodMonth,
              categoryId: cat.id,
              categoryName: cat.name,
              type: cat.type,
              allocatedAmount: amount,
              notes,
              schoolId: SCHOOL_ID,
              createdBy: currentUser.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'ubah_anggaran', entityId: id, amount });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'ubah_anggaran',
            entityType: 'budget',
            entityId: id,
            summary: `${existing ? 'Memperbarui' : 'Menetapkan'} pagu anggaran ${cat.name} (${input.periodMonth}) menjadi ${formatIDR(amount)}`.slice(0, 300),
            amount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, `budgets/${id}`);
        }
      } else {
        const nextBudget: Budget = existing
          ? { ...existing, allocatedAmount: amount, notes, updatedAt: nowIso }
          : {
              id,
              periodMonth: input.periodMonth,
              categoryId: cat.id,
              categoryName: cat.name,
              type: cat.type,
              allocatedAmount: amount,
              notes,
              schoolId: SCHOOL_ID,
              createdBy: currentUser.uid,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
        const nextBudgets = existing
          ? budgets.map((b) => (b.id === id ? nextBudget : b))
          : [...budgets, nextBudget];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'ubah_anggaran',
          'budget',
          id,
          `${existing ? 'Memperbarui' : 'Menetapkan'} pagu anggaran ${cat.name} (${input.periodMonth}) menjadi ${formatIDR(amount)}`,
          amount
        );
        setBudgets(nextBudgets);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories, cadets, invoices, cashflows, budgets: nextBudgets, auditLogs: nextLogs });
      }
      notify(`Pagu anggaran ${cat.name} berhasil disimpan (${formatIDR(amount)}).`);
      return true;
    },
    [currentUser, categories, budgets, mode, auditLogs, users, cadets, invoices, cashflows, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const createStaffAccount = useCallback(
    async (input: CreateStaffAccountInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_roles')) {
        notifyError('Hanya Admin Sistem yang berwenang membuat akun staf baru.');
        return false;
      }
      const displayName = input.displayName.trim().slice(0, 100);
      const email = input.email.trim().toLowerCase().slice(0, 160);
      if (displayName.length < 2 || !email.includes('@') || email.length < 5) {
        notifyError('Isi Nama Lengkap (min 2 karakter) dan alamat Email Google yang valid.');
        return false;
      }
      if (users.some((u) => u.email.toLowerCase() === email)) {
        notifyError(`Email "${email}" sudah memiliki akun aktif. Ubah perannya langsung pada daftar akun aktif.`);
        return false;
      }

      const inviteId = emailToInviteId(email);
      const nowIso = new Date().toISOString();
      const newInvite: StaffInvite = {
        id: inviteId,
        email,
        displayName,
        role: input.role,
        active: true,
        claimed: false,
        claimedByUid: '',
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newInvite;
          batch.set(doc(db, 'staffInvites', inviteId), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'buat_akun', entityId: inviteId, role: input.role });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'buat_akun',
            entityType: 'staffInvite',
            entityId: inviteId,
            summary: `Membuat akun baru untuk ${displayName} (${email}) dengan peran ${input.role}`.slice(0, 300),
            amount: 0,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `staffInvites/${inviteId}`);
        }
      } else {
        const nextInvites = [newInvite, ...staffInvites.filter((i) => i.id !== inviteId)];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_akun',
          'staffInvite',
          inviteId,
          `Membuat akun baru untuk ${displayName} (${email}) dengan peran ${input.role}`,
          0
        );
        setStaffInvites(nextInvites);
        setAuditLogs(nextLogs);
        persistDemo({ staffInvites: nextInvites, auditLogs: nextLogs });
      }
      notify(`Akun baru untuk ${displayName} (${email}) berhasil dibuat. Saat masuk dengan Google, peran ${input.role.toUpperCase()} akan otomatis aktif.`);
      return true;
    },
    [currentUser, users, staffInvites, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const updateStaffInvite = useCallback(
    async (inviteId: string, role: UserRole, active: boolean): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_roles')) {
        notifyError('Hanya Admin Sistem yang dapat mengubah pra-registrasi akun.');
        return false;
      }
      const target = staffInvites.find((i) => i.id === inviteId);
      if (!target) return false;

      if (mode === 'cloud') {
        try {
          await updateDoc(doc(db, 'staffInvites', inviteId), {
            role,
            active,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `staffInvites/${inviteId}`);
        }
      } else {
        const nextInvites = staffInvites.map((i) =>
          i.id === inviteId ? { ...i, role, active, updatedAt: new Date().toISOString() } : i
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'ubah_peran',
          'staffInvite',
          inviteId,
          `Memperbarui akun pra-registrasi ${target.displayName} (${target.email}) menjadi ${role} (${active ? 'Aktif' : 'Nonaktif'})`,
          0
        );
        setStaffInvites(nextInvites);
        setAuditLogs(nextLogs);
        persistDemo({ staffInvites: nextInvites, auditLogs: nextLogs });
      }
      notify(`Pengaturan akun pra-registrasi ${target.displayName} diperbarui.`);
      return true;
    },
    [currentUser, staffInvites, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteStaffInvite = useCallback(
    async (inviteId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_roles')) {
        notifyError('Hanya Admin Sistem yang dapat menghapus akun pra-registrasi.');
        return false;
      }
      const target = staffInvites.find((i) => i.id === inviteId);
      if (!target) return false;

      if (mode === 'cloud') {
        try {
          await deleteDoc(doc(db, 'staffInvites', inviteId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `staffInvites/${inviteId}`);
        }
      } else {
        const nextInvites = staffInvites.filter((i) => i.id !== inviteId);
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'buat_akun',
          'staffInvite',
          inviteId,
          `Membatalkan akun pra-registrasi ${target.displayName} (${target.email})`,
          0
        );
        setStaffInvites(nextInvites);
        setAuditLogs(nextLogs);
        persistDemo({ staffInvites: nextInvites, auditLogs: nextLogs });
      }
      notify(`Akun pra-registrasi ${target.email} telah dihapus.`);
      return true;
    },
    [currentUser, staffInvites, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const updateUserRole = useCallback(
    async (targetUid: string, role: UserRole, active: boolean): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_roles')) {
        notifyError('Hanya Admin Sistem yang berwenang mengatur hak akses staf.');
        return false;
      }
      const target = users.find((u) => u.uid === targetUid);
      if (!target) return false;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', targetUid), {
            role,
            active,
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'ubah_peran', entityId: targetUid, role });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'ubah_peran',
            entityType: 'user',
            entityId: targetUid,
            summary: `Mengubah peran ${target.displayName} (${target.email}) menjadi ${role} (${active ? 'Aktif' : 'Nonaktif'})`.slice(0, 300),
            amount: 0,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${targetUid}`);
        }
      } else {
        const nextUsers = users.map((u) =>
          u.uid === targetUid ? { ...u, role, active, updatedAt: new Date().toISOString() } : u
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'ubah_peran',
          'user',
          targetUid,
          `Mengubah peran ${target.displayName} menjadi ${role} (${active ? 'Aktif' : 'Nonaktif'})`,
          0
        );
        setUsers(nextUsers);
        setAuditLogs(nextLogs);
        persistDemo({ users: nextUsers, auditLogs: nextLogs });
      }
      notify(`Hak akses ${target.displayName} diperbarui.`);
      return true;
    },
    [currentUser, users, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const saveMonthlyClosing = useCallback(
    async (input: SaveMonthlyClosingInput): Promise<MonthlyClosing | null> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang melaksanakan tutup buku bulanan & rekonsiliasi.');
        return null;
      }
      const existing = monthlyClosings.find((c) => c.periodMonth === input.periodMonth);
      if (existing && existing.status === 'closed') {
        notifyError(`Periode ${input.periodMonth} sudah ditutup buku secara resmi dan terkunci.`);
        return null;
      }

      const bookCashBalance = Math.round(input.bookCashBalance);
      const physicalCashCount = Math.max(0, Math.round(input.physicalCashCount));
      const cashVariance = physicalCashCount - bookCashBalance;
      const bookBankBalance = Math.round(input.bookBankBalance);
      const bankStatementBalance = Math.round(input.bankStatementBalance);
      const bankVariance = bankStatementBalance - bookBankBalance;
      const varianceNotes = input.varianceNotes.trim().slice(0, 500);

      if (input.status === 'closed' && (cashVariance !== 0 || bankVariance !== 0) && varianceNotes.length < 5) {
        notifyError('Terdapat selisih kas atau bank. Wajib mengisi penjelasan selisih (minimal 5 karakter) sebelum tutup buku.');
        return null;
      }

      const id = existing ? existing.id : `close-${input.periodMonth}`;
      const nowIso = new Date().toISOString();
      const record: MonthlyClosing = {
        id,
        periodMonth: input.periodMonth,
        closingDate: input.closingDate || getTodayISO(),
        bookCashBalance,
        physicalCashCount,
        cashVariance,
        bookBankBalance,
        bankStatementBalance,
        bankVariance,
        varianceNotes,
        status: input.status,
        principalName: (input.principalName.trim() || 'Capt. Hendra L. Ndoen, M.Mar').slice(0, 100),
        treasurerName: (input.treasurerName.trim() || currentUser.displayName).slice(0, 100),
        schoolId: SCHOOL_ID,
        createdBy: existing?.createdBy ?? currentUser.uid,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          if (existing) {
            batch.update(doc(db, 'monthlyClosings', id), {
              closingDate: record.closingDate,
              bookCashBalance: record.bookCashBalance,
              physicalCashCount: record.physicalCashCount,
              cashVariance: record.cashVariance,
              bookBankBalance: record.bookBankBalance,
              bankStatementBalance: record.bankStatementBalance,
              bankVariance: record.bankVariance,
              varianceNotes: record.varianceNotes,
              status: record.status,
              principalName: record.principalName,
              treasurerName: record.treasurerName,
              updatedAt: serverTimestamp(),
            });
          } else {
            const { id: _id, ...payload } = record;
            batch.set(doc(db, 'monthlyClosings', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({
            id: logId,
            action: 'tutup_buku',
            periodMonth: record.periodMonth,
            status: record.status,
          });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'tutup_buku',
            entityType: 'monthlyClosing',
            entityId: id,
            summary: `${record.status === 'closed' ? 'Menutup buku resmi' : 'Menyimpan draft rekonsiliasi'} periode ${record.periodMonth} (Selisih kas: ${formatIDR(cashVariance)}, bank: ${formatIDR(bankVariance)})`.slice(0, 300),
            amount: Math.abs(cashVariance) + Math.abs(bankVariance),
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `monthlyClosings/${id}`);
        }
      } else {
        const nextClosings = existing
          ? monthlyClosings.map((c) => (c.id === id ? record : c))
          : [record, ...monthlyClosings];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'tutup_buku',
          'monthlyClosing',
          id,
          `${record.status === 'closed' ? 'Menutup buku resmi' : 'Menyimpan draft rekonsiliasi'} periode ${record.periodMonth} (Selisih kas: ${formatIDR(cashVariance)}, bank: ${formatIDR(bankVariance)})`,
          Math.abs(cashVariance) + Math.abs(bankVariance)
        );
        setMonthlyClosings(nextClosings);
        setAuditLogs(nextLogs);
        persistDemo({ monthlyClosings: nextClosings, auditLogs: nextLogs });
      }
      notify(
        record.status === 'closed'
          ? `Tutup buku periode ${record.periodMonth} resmi dikunci. Berita Acara Pemeriksaan Kas siap dicetak.`
          : `Draft pemeriksaan kas & rekonsiliasi periode ${record.periodMonth} tersimpan.`
      );
      return record;
    },
    [currentUser, monthlyClosings, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const createCashAdvance = useCallback(
    async (input: CreateCashAdvanceInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang mencairkan uang muka kegiatan (panjar).');
        return false;
      }
      const activityName = input.activityName.trim().slice(0, 140);
      const recipientName = input.recipientName.trim().slice(0, 100);
      if (activityName.length < 2 || recipientName.length < 2) {
        notifyError('Nama kegiatan dan nama penanggung jawab panjar wajib diisi.');
        return false;
      }
      const advanceAmount = Math.round(input.advanceAmount);
      if (!Number.isFinite(advanceAmount) || advanceAmount <= 0) {
        notifyError('Nominal panjar harus lebih besar dari Rp 0.');
        return false;
      }
      const periodMonth = input.disbursementDate.slice(0, 7);
      if (isMonthClosed(periodMonth)) {
        notifyError(`Periode ${periodMonth} sudah ditutup buku. Pilih tanggal pencairan di bulan aktif.`);
        return false;
      }

      const cat =
        categories.find((c) => c.id === input.categoryId) ??
        categories.find((c) => c.type === 'pengeluaran' && c.active);
      if (!cat) {
        notifyError('Kategori pengeluaran tidak ditemukan.');
        return false;
      }
      const fund =
        fundSources.find((f) => f.id === input.fundSourceId) ??
        fundSources.find((f) => f.active);

      const advId = makeDocId('adv');
      const txId = makeDocId('tx');
      const referenceNo = `PJR-${periodMonth.replace('-', '')}-${String(cashflows.length + 1).padStart(3, '0')}`;
      const nowIso = new Date().toISOString();
      const integrityHash = await computeIntegrityHash({
        id: txId,
        type: 'pengeluaran',
        amount: advanceAmount,
        date: input.disbursementDate,
        referenceNo,
      });

      const disbursementTx: Cashflow = {
        id: txId,
        type: 'pengeluaran',
        categoryId: cat.id,
        categoryName: cat.name,
        amount: advanceAmount,
        date: input.disbursementDate,
        periodMonth,
        description: `Panjar Kegiatan: ${activityName} (PJ: ${recipientName} — Belum LPJ)`.slice(0, 240),
        referenceNo,
        paymentMethod: input.paymentMethod,
        fundSourceId: fund?.id ?? '',
        fundSourceName: fund?.name ?? '',
        proofStatus: 'tanpa_bukti',
        proofDataUrl: '',
        proofFileName: '',
        proofReason: 'Uang muka panjar kegiatan — nota menyusul saat LPJ',
        bankReconciled: false,
        bankStatementRef: '',
        bankReconciledAt: '',
        bankReconciledBy: '',
        invoiceId: '',
        cadetId: '',
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const newAdvance: CashAdvance = {
        id: advId,
        activityName,
        recipientName,
        fundSourceId: fund?.id ?? '',
        fundSourceName: fund?.name ?? '',
        categoryId: cat.id,
        categoryName: cat.name,
        disbursementDate: input.disbursementDate,
        dueDate: input.dueDate,
        advanceAmount,
        realizedAmount: 0,
        returnAmount: 0,
        reimburseAmount: 0,
        status: 'belum_dipertanggungjawabkan',
        disbursementTxId: txId,
        settlementTxId: '',
        settlementDate: '',
        settlementNotes: (input.notes ?? '').trim().slice(0, 300),
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _txId, ...txPayload } = disbursementTx;
          batch.set(doc(db, 'cashflows', txId), {
            ...txPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const { id: _advId, ...advPayload } = newAdvance;
          batch.set(doc(db, 'cashAdvances', advId), {
            ...advPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_panjar',
            entityType: 'cashAdvance',
            entityId: advId,
            summary: `Mencairkan panjar "${activityName}" (PJ: ${recipientName}) sebesar ${formatIDR(advanceAmount)} — Status: Belum Dipertanggungjawabkan`.slice(0, 300),
            amount: advanceAmount,
            integrityHash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `cashAdvances/${advId}`);
        }
      } else {
        const nextCashflows = [disbursementTx, ...cashflows];
        const nextAdvances = [newAdvance, ...cashAdvances];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_panjar',
          'cashAdvance',
          advId,
          `Mencairkan panjar "${activityName}" (PJ: ${recipientName}) sebesar ${formatIDR(advanceAmount)} — Status: Belum Dipertanggungjawabkan`,
          advanceAmount
        );
        setCashflows(nextCashflows);
        setCashAdvances(nextAdvances);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, cashAdvances: nextAdvances, auditLogs: nextLogs });
      }
      notify(`Panjar "${activityName}" (${formatIDR(advanceAmount)}) dicairkan dan tercatat belum dipertanggungjawabkan.`);
      return true;
    },
    [currentUser, categories, fundSources, cashflows, cashAdvances, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const settleCashAdvance = useCallback(
    async (advanceId: string, input: SettleCashAdvanceInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menyelesaikan LPJ panjar kegiatan.');
        return false;
      }
      const adv = cashAdvances.find((a) => a.id === advanceId);
      if (!adv) return false;
      if (adv.status !== 'belum_dipertanggungjawabkan') {
        notifyError('Panjar ini sudah selesai dipertanggungjawabkan atau dibatalkan.');
        return false;
      }
      const calc = calculateAdvanceSettlement(adv.advanceAmount, input.realizedAmount);
      if (!calc.valid) {
        notifyError(calc.error ?? 'Nominal realisasi tidak valid.');
        return false;
      }
      const settlementDate = input.settlementDate || getTodayISO();
      const periodMonth = settlementDate.slice(0, 7);
      if (isMonthClosed(periodMonth)) {
        notifyError(`Periode ${periodMonth} sudah ditutup buku. Pilih tanggal LPJ pada bulan terbuka.`);
        return false;
      }

      const realizedAmount = Math.round(input.realizedAmount);
      const settlementNotes = input.settlementNotes.trim().slice(0, 300);
      const nowIso = new Date().toISOString();

      let adjustmentTx: Cashflow | null = null;
      if (calc.returnAmount > 0 || calc.reimburseAmount > 0) {
        const txId = makeDocId('tx');
        const isReturn = calc.returnAmount > 0;
        const adjAmount = isReturn ? calc.returnAmount : calc.reimburseAmount;
        const refNo = `LPJ-${periodMonth.replace('-', '')}-${String(cashflows.length + 1).padStart(3, '0')}`;
        const hash = await computeIntegrityHash({
          id: txId,
          type: isReturn ? 'pemasukan' : 'pengeluaran',
          amount: adjAmount,
          date: settlementDate,
          referenceNo: refNo,
        });
        adjustmentTx = {
          id: txId,
          type: isReturn ? 'pemasukan' : 'pengeluaran',
          categoryId: adv.categoryId,
          categoryName: adv.categoryName,
          amount: adjAmount,
          date: settlementDate,
          periodMonth,
          description: isReturn
            ? `Pengembalian Sisa Panjar: ${adv.activityName} (PJ: ${adv.recipientName})`.slice(0, 240)
            : `Penggantian Kekurangan LPJ Panjar: ${adv.activityName} (PJ: ${adv.recipientName})`.slice(0, 240),
          referenceNo: refNo,
          paymentMethod: 'tunai',
          fundSourceId: adv.fundSourceId,
          fundSourceName: adv.fundSourceName,
          invoiceId: '',
          cadetId: '',
          recordedBy: currentUser.uid,
          recordedByName: currentUser.displayName,
          integrityHash: hash,
          schoolId: SCHOOL_ID,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }

      const summaryText =
        calc.returnAmount > 0
          ? `LPJ Panjar "${adv.activityName}" selesai: realisasi ${formatIDR(realizedAmount)}, sisa dikembalikan ${formatIDR(calc.returnAmount)}`
          : calc.reimburseAmount > 0
            ? `LPJ Panjar "${adv.activityName}" selesai: realisasi ${formatIDR(realizedAmount)}, penggantian kekurangan ${formatIDR(calc.reimburseAmount)}`
            : `LPJ Panjar "${adv.activityName}" selesai pas sesuai panjar (${formatIDR(realizedAmount)})`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashAdvances', advanceId), {
            realizedAmount,
            returnAmount: calc.returnAmount,
            reimburseAmount: calc.reimburseAmount,
            status: 'selesai_lpj',
            settlementTxId: adjustmentTx?.id ?? '',
            settlementDate,
            settlementNotes,
            updatedAt: serverTimestamp(),
          });
          if (adjustmentTx) {
            const { id: adjId, ...txPayload } = adjustmentTx;
            batch.set(doc(db, 'cashflows', adjId), {
              ...txPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'kelola_panjar', entityId: advanceId, realizedAmount });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_panjar',
            entityType: 'cashAdvance',
            entityId: advanceId,
            summary: summaryText.slice(0, 300),
            amount: realizedAmount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `cashAdvances/${advanceId}`);
        }
      } else {
        const nextAdvances = cashAdvances.map((a) =>
          a.id === advanceId
            ? {
                ...a,
                realizedAmount,
                returnAmount: calc.returnAmount,
                reimburseAmount: calc.reimburseAmount,
                status: 'selesai_lpj' as CashAdvanceStatus,
                settlementTxId: adjustmentTx?.id ?? '',
                settlementDate,
                settlementNotes,
                updatedAt: nowIso,
              }
            : a
        );
        const nextCashflows = adjustmentTx ? [adjustmentTx, ...cashflows] : cashflows;
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_panjar',
          'cashAdvance',
          advanceId,
          summaryText,
          realizedAmount
        );
        setCashAdvances(nextAdvances);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashAdvances: nextAdvances, cashflows: nextCashflows, auditLogs: nextLogs });
      }
      notify(summaryText);
      return true;
    },
    [currentUser, cashAdvances, cashflows, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const addCalendarDeadline = useCallback(
    async (input: AddCalendarDeadlineInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menambah tenggat keuangan.');
        return false;
      }
      const title = input.title.trim().slice(0, 140);
      if (title.length < 2 || !input.dueDate) {
        notifyError('Judul agenda tenggat dan tanggal wajib diisi.');
        return false;
      }
      const id = makeDocId('dl');
      const nowIso = new Date().toISOString();
      const newDl: CalendarDeadline = {
        id,
        title,
        category: input.category,
        dueDate: input.dueDate,
        periodMonth: input.dueDate.slice(0, 7),
        completed: false,
        completedAt: '',
        notes: input.notes.trim().slice(0, 240),
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = newDl;
          batch.set(doc(db, 'calendarDeadlines', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'kelola_tenggat', entityId: id });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'kelola_tenggat',
            entityType: 'calendarDeadline',
            entityId: id,
            summary: `Menambahkan agenda tenggat "${title}" (JT: ${input.dueDate})`.slice(0, 300),
            amount: 0,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `calendarDeadlines/${id}`);
        }
      } else {
        const nextDeadlines = [...calendarDeadlines, newDl];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_tenggat',
          'calendarDeadline',
          id,
          `Menambahkan agenda tenggat "${title}" (JT: ${input.dueDate})`,
          0
        );
        setCalendarDeadlines(nextDeadlines);
        setAuditLogs(nextLogs);
        persistDemo({ calendarDeadlines: nextDeadlines, auditLogs: nextLogs });
      }
      notify(`Tenggat "${title}" berhasil ditambahkan ke kalender.`);
      return true;
    },
    [currentUser, calendarDeadlines, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const toggleCalendarDeadline = useCallback(
    async (deadlineId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menandai penyelesaian tenggat.');
        return false;
      }
      const target = calendarDeadlines.find((d) => d.id === deadlineId);
      if (!target) return false;
      const nextCompleted = !target.completed;
      const completedAt = nextCompleted ? getTodayISO() : '';

      if (mode === 'cloud') {
        try {
          await updateDoc(doc(db, 'calendarDeadlines', deadlineId), {
            completed: nextCompleted,
            completedAt,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `calendarDeadlines/${deadlineId}`);
        }
      } else {
        const nextDeadlines = calendarDeadlines.map((d) =>
          d.id === deadlineId
            ? { ...d, completed: nextCompleted, completedAt, updatedAt: new Date().toISOString() }
            : d
        );
        setCalendarDeadlines(nextDeadlines);
        persistDemo({ calendarDeadlines: nextDeadlines });
      }
      notify(`Tenggat "${target.title}" ditandai ${nextCompleted ? 'SELESAI' : 'BELUM SELESAI'}.`);
      return true;
    },
    [currentUser, calendarDeadlines, mode, persistDemo, notify, notifyError]
  );

  const deleteCalendarDeadline = useCallback(
    async (deadlineId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menghapus tenggat.');
        return false;
      }
      const target = calendarDeadlines.find((d) => d.id === deadlineId);
      if (!target) return false;

      if (mode === 'cloud') {
        try {
          await deleteDoc(doc(db, 'calendarDeadlines', deadlineId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `calendarDeadlines/${deadlineId}`);
        }
      } else {
        const nextDeadlines = calendarDeadlines.filter((d) => d.id !== deadlineId);
        setCalendarDeadlines(nextDeadlines);
        persistDemo({ calendarDeadlines: nextDeadlines });
      }
      notify(`Tenggat "${target.title}" dihapus.`);
      return true;
    },
    [currentUser, calendarDeadlines, mode, persistDemo, notify, notifyError]
  );

  const updateTransactionProof = useCallback(
    async (txId: string, input: UpdateTransactionProofInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang memperbarui lampiran bukti transaksi.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;

      if (
        target.bankReconciled &&
        (target.paymentMethod === 'transfer' || target.paymentMethod === 'qris') &&
        input.proofStatus !== 'ada_bukti'
      ) {
        notifyError(
          'Transaksi transfer ini sudah diverifikasi bank. Lepas verifikasi bank terlebih dahulu sebelum menghapus bukti transfer.'
        );
        return false;
      }

      const proofCheck = validateTransactionProof({
        paymentMethod: target.paymentMethod,
        proofStatus: input.proofStatus,
        proofDataUrl: input.proofDataUrl,
        proofReason: input.proofReason,
      });
      if (!proofCheck.valid) {
        notifyError(proofCheck.error ?? 'Lampiran bukti tidak valid.');
        return false;
      }

      const proofDataUrl = input.proofStatus === 'ada_bukti' ? input.proofDataUrl.trim() : '';
      const proofFileName = input.proofStatus === 'ada_bukti' ? input.proofFileName.trim().slice(0, 120) : '';
      const proofReason = input.proofStatus === 'tanpa_bukti' ? input.proofReason.trim().slice(0, 200) : '';
      const nowIso = new Date().toISOString();
      const summaryText =
        input.proofStatus === 'ada_bukti'
          ? `Melampirkan bukti kuitansi/transfer (${proofFileName || 'foto'}) pada ${target.referenceNo}`
          : `Menandai ${target.referenceNo} sebagai Tanpa Bukti (SPJ): ${proofReason}`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashflows', txId), {
            proofStatus: input.proofStatus,
            proofDataUrl,
            proofFileName,
            proofReason,
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'unggah_bukti', entityId: txId, proofStatus: input.proofStatus });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'unggah_bukti',
            entityType: 'cashflow',
            entityId: txId,
            summary: summaryText.slice(0, 300),
            amount: target.amount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `cashflows/${txId}`);
        }
      } else {
        const nextCashflows = cashflows.map((t) =>
          t.id === txId
            ? { ...t, proofStatus: input.proofStatus, proofDataUrl, proofFileName, proofReason, updatedAt: nowIso }
            : t
        );
        const nextLogs = await appendDemoAudit(auditLogs, 'unggah_bukti', 'cashflow', txId, summaryText, target.amount);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(
        input.proofStatus === 'ada_bukti'
          ? `Bukti transaksi ${target.referenceNo} berhasil dilampirkan.`
          : `Transaksi ${target.referenceNo} ditandai Tanpa Bukti (terpantau di SPJ).`
      );
      return true;
    },
    [currentUser, cashflows, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const toggleBankReconciled = useCallback(
    async (txId: string, reconciled: boolean, bankStatementRef?: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang memverifikasi mutasi transfer bank.');
        return false;
      }
      const target = cashflows.find((t) => t.id === txId);
      if (!target) return false;

      if (reconciled) {
        const check = canVerifyBankTransfer(target);
        if (!check.ok) {
          notifyError(check.error ?? 'Bukti transfer wajib dilampirkan sebelum verifikasi bank.');
          return false;
        }
      }

      const today = getTodayISO();
      const nowIso = new Date().toISOString();
      const refVal = reconciled ? (bankStatementRef?.trim() || target.bankStatementRef || `VER-${target.referenceNo}`).slice(0, 80) : '';
      const reconAt = reconciled ? today : '';
      const reconBy = reconciled ? currentUser.displayName : '';
      const summaryText = reconciled
        ? `Memverifikasi transfer ${target.referenceNo} sesuai mutasi bank (${refVal})`
        : `Melepas status verifikasi bank pada ${target.referenceNo}`;

      // Also unlink any bankStatement pointing to this tx if unreconciling
      const linkedStmts = !reconciled ? bankStatements.filter((s) => s.matchedCashflowId === txId) : [];

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashflows', txId), {
            bankReconciled: reconciled,
            bankStatementRef: refVal,
            bankReconciledAt: reconAt,
            bankReconciledBy: reconBy,
            updatedAt: serverTimestamp(),
          });
          for (const st of linkedStmts) {
            batch.update(doc(db, 'bankStatements', st.id), {
              matchedCashflowId: '',
              updatedAt: serverTimestamp(),
            });
          }
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'rekonsiliasi_bank', entityId: txId, reconciled });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'rekonsiliasi_bank',
            entityType: 'cashflow',
            entityId: txId,
            summary: summaryText.slice(0, 300),
            amount: target.amount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `cashflows/${txId}`);
        }
      } else {
        const nextCashflows = cashflows.map((t) =>
          t.id === txId
            ? {
                ...t,
                bankReconciled: reconciled,
                bankStatementRef: refVal,
                bankReconciledAt: reconAt,
                bankReconciledBy: reconBy,
                updatedAt: nowIso,
              }
            : t
        );
        const nextStatements =
          linkedStmts.length > 0
            ? bankStatements.map((s) =>
                s.matchedCashflowId === txId ? { ...s, matchedCashflowId: '', updatedAt: nowIso } : s
              )
            : bankStatements;
        const nextLogs = await appendDemoAudit(auditLogs, 'rekonsiliasi_bank', 'cashflow', txId, summaryText, target.amount);
        setCashflows(nextCashflows);
        if (linkedStmts.length > 0) setBankStatements(nextStatements);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, bankStatements: nextStatements, auditLogs: nextLogs });
      }

      notify(
        reconciled
          ? `Transfer ${target.referenceNo} berhasil diverifikasi cocok dengan mutasi bank.`
          : `Status verifikasi bank untuk ${target.referenceNo} dilepas.`
      );
      return true;
    },
    [currentUser, cashflows, bankStatements, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const addBankStatementMutations = useCallback(
    async (items: ParsedBankStatementDraft[]): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menginput mutasi rekening koran bank.');
        return 0;
      }
      if (items.length === 0) return 0;

      const nowIso = new Date().toISOString();
      const created: BankStatementMutation[] = items.map((item) => ({
        id: makeDocId('stmt'),
        date: item.date,
        periodMonth: item.periodMonth || item.date.slice(0, 7),
        fundSourceId: item.fundSourceId,
        fundSourceName: item.fundSourceName,
        type: item.type,
        amount: Math.round(item.amount),
        description: item.description.trim().slice(0, 240),
        statementRef: item.statementRef.trim().slice(0, 80),
        matchedCashflowId: '',
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));

      const totalNominal = created.reduce((sum, s) => sum + s.amount, 0);
      const summaryText = `Mengimpor ${created.length} baris mutasi rekening koran bank (${created[0].fundSourceName}) untuk rekonsiliasi mingguan`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          for (const st of created) {
            const { id: stId, ...payload } = st;
            batch.set(doc(db, 'bankStatements', stId), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'rekonsiliasi_bank', count: created.length });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'rekonsiliasi_bank',
            entityType: 'bankStatement',
            entityId: created[0].id,
            summary: summaryText.slice(0, 300),
            amount: totalNominal,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'bankStatements');
        }
      } else {
        const nextStatements = [...created, ...bankStatements];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'rekonsiliasi_bank',
          'bankStatement',
          created[0].id,
          summaryText,
          totalNominal
        );
        setBankStatements(nextStatements);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, auditLogs: nextLogs });
      }

      notify(`${created.length} baris mutasi rekening koran berhasil ditambahkan.`);
      return created.length;
    },
    [currentUser, bankStatements, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const matchBankStatementToCashflow = useCallback(
    async (statementId: string, cashflowId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang mencocokkan mutasi rekening koran.');
        return false;
      }
      const stmt = bankStatements.find((s) => s.id === statementId);
      const tx = cashflows.find((t) => t.id === cashflowId);
      if (!stmt || !tx) {
        notifyError('Data mutasi rekening koran atau transaksi buku bank tidak ditemukan.');
        return false;
      }
      const check = canVerifyBankTransfer(tx);
      if (!check.ok) {
        notifyError(check.error ?? 'Bukti transfer wajib dilampirkan terlebih dahulu sebelum pencocokan rekening koran.');
        return false;
      }

      const today = getTodayISO();
      const nowIso = new Date().toISOString();
      const summaryText = `Mencocokkan mutasi rek. koran ${stmt.statementRef} (${formatIDR(stmt.amount)}) dengan buku bank ${tx.referenceNo}`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'bankStatements', statementId), {
            matchedCashflowId: cashflowId,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'cashflows', cashflowId), {
            bankReconciled: true,
            bankStatementRef: stmt.statementRef,
            bankReconciledAt: today,
            bankReconciledBy: currentUser.displayName,
            updatedAt: serverTimestamp(),
          });
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'rekonsiliasi_bank', statementId, cashflowId });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'rekonsiliasi_bank',
            entityType: 'bankStatement',
            entityId: statementId,
            summary: summaryText.slice(0, 300),
            amount: stmt.amount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `bankStatements/${statementId}`);
        }
      } else {
        const nextStatements = bankStatements.map((s) =>
          s.id === statementId ? { ...s, matchedCashflowId: cashflowId, updatedAt: nowIso } : s
        );
        const nextCashflows = cashflows.map((t) =>
          t.id === cashflowId
            ? {
                ...t,
                bankReconciled: true,
                bankStatementRef: stmt.statementRef,
                bankReconciledAt: today,
                bankReconciledBy: currentUser.displayName,
                updatedAt: nowIso,
              }
            : t
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'rekonsiliasi_bank',
          'bankStatement',
          statementId,
          summaryText,
          stmt.amount
        );
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`Mutasi ${stmt.statementRef} berhasil dicocokkan dengan ${tx.referenceNo}.`);
      return true;
    },
    [currentUser, bankStatements, cashflows, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const unmatchBankStatement = useCallback(
    async (statementId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang melepas pencocokan mutasi bank.');
        return false;
      }
      const stmt = bankStatements.find((s) => s.id === statementId);
      if (!stmt || !stmt.matchedCashflowId) return false;
      const linkedTxId = stmt.matchedCashflowId;
      const linkedTx = cashflows.find((t) => t.id === linkedTxId);
      const nowIso = new Date().toISOString();
      const summaryText = `Melepas pencocokan mutasi rek. koran ${stmt.statementRef} dari buku bank ${linkedTx?.referenceNo || linkedTxId}`;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'bankStatements', statementId), {
            matchedCashflowId: '',
            updatedAt: serverTimestamp(),
          });
          if (linkedTx) {
            batch.update(doc(db, 'cashflows', linkedTxId), {
              bankReconciled: false,
              bankStatementRef: '',
              bankReconciledAt: '',
              bankReconciledBy: '',
              updatedAt: serverTimestamp(),
            });
          }
          const logId = makeDocId('log');
          const hash = await computeIntegrityHash({ id: logId, action: 'rekonsiliasi_bank', statementId, unmatch: true });
          batch.set(doc(db, 'auditLogs', logId), {
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorName: currentUser.displayName,
            actorRole: currentUser.role,
            action: 'rekonsiliasi_bank',
            entityType: 'bankStatement',
            entityId: statementId,
            summary: summaryText.slice(0, 300),
            amount: stmt.amount,
            integrityHash: hash,
            schoolId: SCHOOL_ID,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `bankStatements/${statementId}`);
        }
      } else {
        const nextStatements = bankStatements.map((s) =>
          s.id === statementId ? { ...s, matchedCashflowId: '', updatedAt: nowIso } : s
        );
        const nextCashflows = linkedTx
          ? cashflows.map((t) =>
              t.id === linkedTxId
                ? {
                    ...t,
                    bankReconciled: false,
                    bankStatementRef: '',
                    bankReconciledAt: '',
                    bankReconciledBy: '',
                    updatedAt: nowIso,
                  }
                : t
            )
          : cashflows;
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'rekonsiliasi_bank',
          'bankStatement',
          statementId,
          summaryText,
          stmt.amount
        );
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`Pencocokan mutasi ${stmt.statementRef} dilepas.`);
      return true;
    },
    [currentUser, bankStatements, cashflows, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  const deleteBankStatementMutation = useCallback(
    async (statementId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang menghapus baris mutasi rekening koran.');
        return false;
      }
      const stmt = bankStatements.find((s) => s.id === statementId);
      if (!stmt) return false;
      const linkedTx = stmt.matchedCashflowId ? cashflows.find((t) => t.id === stmt.matchedCashflowId) : undefined;
      const nowIso = new Date().toISOString();

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          if (linkedTx) {
            batch.update(doc(db, 'cashflows', linkedTx.id), {
              bankReconciled: false,
              bankStatementRef: '',
              bankReconciledAt: '',
              bankReconciledBy: '',
              updatedAt: serverTimestamp(),
            });
          }
          batch.delete(doc(db, 'bankStatements', statementId));
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `bankStatements/${statementId}`);
        }
      } else {
        const nextStatements = bankStatements.filter((s) => s.id !== statementId);
        const nextCashflows = linkedTx
          ? cashflows.map((t) =>
              t.id === linkedTx.id
                ? {
                    ...t,
                    bankReconciled: false,
                    bankStatementRef: '',
                    bankReconciledAt: '',
                    bankReconciledBy: '',
                    updatedAt: nowIso,
                  }
                : t
            )
          : cashflows;
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows });
      }

      notify(`Baris mutasi rekening koran ${stmt.statementRef} dihapus.`);
      return true;
    },
    [currentUser, bankStatements, cashflows, mode, persistDemo, notify, notifyError]
  );

  const clearances = useMemo(() => {
    const today = getTodayISO();
    const map = new Map<string, CadetClearance>();
    for (const c of cadets) {
      map.set(c.id, evaluateCadetClearance(c.id, invoices, today));
    }
    return map;
  }, [cadets, invoices]);

  const sortedAuditLogs = useMemo(
    () => [...auditLogs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [auditLogs]
  );

  const sortedCashflows = useMemo(
    () => [...cashflows].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [cashflows]
  );

  const sortedBankStatements = useMemo(
    () => [...bankStatements].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [bankStatements]
  );

  return (
    <FinanceContext.Provider
      value={{
        mode,
        authReady,
        loadingData,
        currentUser,
        selectedMonth,
        setSelectedMonth,
        users,
        staffInvites,
        classes,
        categories,
        fundSources,
        cadets,
        invoices,
        cashflows: sortedCashflows,
        bankStatements: sortedBankStatements,
        budgets,
        monthlyClosings,
        cashAdvances,
        calendarDeadlines,
        auditLogs: sortedAuditLogs,
        clearances,
        isMonthClosed,
        statusMessage,
        clearStatusMessage: () => setStatusMessage(null),
        errorMessage,
        clearErrorMessage: () => setErrorMessage(null),
        signInWithGoogle,
        enterDemoMode,
        switchDemoRole,
        logout,
        seedCloudData,
        addCashflow,
        correctCashflow,
        createContraCashflow,
        deleteCashflow,
        updateTransactionProof,
        toggleBankReconciled,
        addBankStatementMutations,
        matchBankStatementToCashflow,
        unmatchBankStatement,
        deleteBankStatementMutation,
        addCategory,
        toggleCategoryActive,
        deleteCategory,
        syncStandardCadetFeeCategories,
        addFundSource,
        updateFundSourceOpeningBalance,
        toggleFundSourceActive,
        deleteFundSource,
        addClass,
        updateClass,
        toggleClassActive,
        deleteClass,
        addCadet,
        updateCadet,
        deleteCadet,
        updateCadetStatus,
        addInvoice,
        applyInvoiceDiscount,
        generateMonthlySppInvoices,
        generateAnnualCadetInvoices,
        recordInstallment,
        logWhatsAppSent,
        upsertBudget,
        saveMonthlyClosing,
        createCashAdvance,
        settleCashAdvance,
        addCalendarDeadline,
        toggleCalendarDeadline,
        deleteCalendarDeadline,
        createStaffAccount,
        updateStaffInvite,
        deleteStaffInvite,
        updateUserRole,
      }}
    >
      {children}
    </FinanceContext.Provider>
  );
}

export function useFinance() {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider');
  return ctx;
}
