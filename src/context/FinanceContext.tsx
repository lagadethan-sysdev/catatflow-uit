import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  deleteField,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  Transaction,
  updateDoc,
  where,
  writeBatch,
  WriteBatch,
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
  CadetCredit,
  PaymentAllocation,
  PaymentMethod,
  ProofStatus,
  SCHOOL_ID,
  SchoolClass,
  cadetCohortLabel,
  StaffInvite,
  STANDARD_CADET_FEE_PRESETS,
  TransactionType,
  UserProfile,
  UserRole,
} from '../types/finance';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  FirestoreOperationError,
  setFirestoreErrorReporter,
  clearFirestoreLocalCache,
} from '../services/firebase';
import {
  buildDataWindowState,
  initialWindowLimits,
  LISTENER_WINDOW,
  MAX_WINDOW_SIZE,
  PAGE_STEP,
} from '../services/listenerWindow';
import {
  buildProofDoc,
  isDataUrl,
  isProofRefPath,
  PROOF_COLLECTION,
  proofRefPath,
} from '../services/proofStore';
import {
  buildCadetContactDoc,
  CADET_CONTACT_COLLECTION,
  canReadGuardianContacts,
  isValidGuardianPhone,
  normalizeGuardianPhone,
  readCadetContactPhone,
} from '../services/cadetContacts';
import {
  createAuditEntry,
  getAuditChainHead,
  headOf,
  resetAuditChainHead,
  setAuditChainHead,
  syncAuditChainHead,
  withAuditChainLock,
} from './auditChain';
import {
  computeCashflowHash,
  computeClosingDigest,
  HASH_VERSION,
  isVerifiableHash,
} from '../services/integrity';
import {
  applyInstallmentPayment,
  planMultiPayment,
  statusAfterTitipan,
  titipanForInvoice,
  validateTitipanRefund,
  reverseInstallmentPayment,
  buildAnnualFeeInvoiceDrafts,
  calculateAdvanceSettlement,
  canPerformAction,
  canMatchBankStatement,
  canVerifyBankTransfer,
  emailToInviteId,
  evaluateCadetClearance,
  formatIDR,
  getAcademicYearLabel,
  getCadetCategoryAmount,
  getCategoryBillingCycle,
  getCurrentMonthISO,
  getInvoiceRemaining,
  getTodayISO,
  isCadetFeeCategory,
  nextReferenceNo,
  ParsedBankStatementDraft,
  suggestFundSourceForCategory,
  validateTransactionProof,
} from '../utils/financeRules';
import { buildInitialSeedData, SeedBundle } from '../data/seedData';
import {
  AccessBlockInfo,
  AddCadetInput,
  AddCalendarDeadlineInput,
  AddCashflowInput,
  AddCategoryInput,
  AddFundSourceInput,
  AddInvoiceInput,
  AppMode,
  CorrectCashflowInput,
  CreateCashAdvanceInput,
  CreateStaffAccountInput,
  FinanceContextValue,
  SaveMonthlyClosingInput,
  SchoolClassInput,
  SettleCashAdvanceInput,
  UpdateCadetInput,
  UpdateTransactionProofInput,
  UpsertBudgetInput,
} from './financeContextTypes';

const DEMO_STORAGE_KEY = 'sikeu_maritim_kupang_demo_v8';
const DEMO_STORAGE_ERROR =
  'Data demo gagal disimpan di browser (penyimpanan penuh atau diblokir). Perubahan tetap ada selama tab ini terbuka; ekspor data penting sebelum menutup tab.';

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

/**
 * Ambil kepala rantai langsung dari server saat snapshot listener belum tiba.
 * Tanpa ini, tulisan pertama setelah reload (jaringan lambat) bisa menjadi akar
 * kedua padahal rantai sudah berjalan.
 */
async function fetchAuditChainHead(): Promise<{ id: string; hash: string } | null> {
  const snapshot = await getDocs(
    query(
      collection(db, 'auditLogs'),
      where('schoolId', '==', SCHOOL_ID),
      orderBy('createdAt', 'desc'),
      limit(1)
    )
  );
  const latest = snapshot.docs[0];
  if (!latest) return null;
  const hash = String(latest.data().integrityHash ?? '');
  return isVerifiableHash(hash) ? { id: latest.id, hash } : null;
}

/**
 * Membangun dokumen `auditLogs` untuk ditulis di dalam batch yang sama dengan
 * operasi yang dicatat — termasuk operasi HAPUS.
 *
 * Temuan K-3: sebelumnya tujuh jalur hapus memakai `deleteDoc` telanjang tanpa
 * menulis jejak apa pun, sehingga transaksi pengeluaran bisa hilang tanpa bukti.
 * Karena `auditLogs` bersifat `allow update, delete: if false`, satu-satunya cara
 * menghilangkan jejak adalah tidak pernah menulisnya — dan itu yang ditutup di sini.
 *
 * `actor` dioper eksplisit (bukan dari closure) supaya tidak menambah dependensi
 * pada setiap `useCallback`. Kepala rantai dibaca dari modul dan diambil langsung
 * dari server bila listener belum sempat mengisinya.
 */
async function buildAuditLogEntry(
  actor: UserProfile,
  action: AuditAction,
  entityType: string,
  entityId: string,
  summary: string,
  amount: number
): Promise<AuditLogEntry> {
  return withAuditChainLock(async () => {
    const logId = makeDocId('log');
    // Rantai hash: tautkan ke entri terakhir yang sudah diketahui. Bila listener
    // belum mengisi kepala rantai, ambil dulu dari server agar tidak membuat akar kedua.
    if (!getAuditChainHead()) {
      setAuditChainHead(await fetchAuditChainHead());
    }
    const head = getAuditChainHead();
    const entry = await createAuditEntry({
      logId,
      actor,
      action,
      entityType,
      entityId,
      summary,
      amount,
      prevLogId: head?.id ?? '',
      prevHash: head?.hash ?? '',
      schoolId: SCHOOL_ID,
      createdAt: serverTimestamp(),
    });
    // Majukan kepala sekarang agar build berikutnya (yang sudah menunggu antrean)
    // tidak memakai prevHash lama. Bila commit gagal, reporter mereset ke null.
    setAuditChainHead({ id: entry.logId, hash: entry.integrityHash });
    return {
      logId: entry.logId,
      data: entry.data,
      prevLogId: head?.id ?? '',
      prevHash: head?.hash ?? '',
    };
  });
}

/**
 * Satu-satunya pintu penulisan `auditLogs` di jalur cloud. Dipisahkan agar
 * test penjaga bisa memastikan tidak ada batch yang menulis audit langsung
 * tanpa hash/rantai dari `buildAuditLogEntry`.
 */
function stageAuditLog(writer: WriteBatch, entry: AuditLogEntry): void;
function stageAuditLog(writer: Transaction, entry: AuditLogEntry): void;
function stageAuditLog(writer: WriteBatch | Transaction, entry: AuditLogEntry): void {
  (writer as WriteBatch).set(doc(db, 'auditLogs', entry.logId), entry.data);
}
type AuditLogEntry = {
  logId: string;
  data: Record<string, unknown>;
  /**
   * Kepala rantai SEBELUM entri ini. Hanya diisi oleh `buildAuditLogEntry`
   * dan jalur tutup buku (Opsi 2); pemanggil transaksi lain membangun entri
   * langsung dari `createAuditEntry` sehingga field ini opsional.
   */
  prevLogId?: string;
  prevHash?: string;
};

const FinanceContext = createContext<FinanceContextValue | null>(null);

export function FinanceProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<AppMode>('unauthenticated');
  const [accessBlock, setAccessBlock] = useState<AccessBlockInfo | null>(null);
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
  const [paymentAllocations, setPaymentAllocations] = useState<PaymentAllocation[]>([]);
  const [cadetCredits, setCadetCredits] = useState<CadetCredit[]>([]);
  const [bankStatements, setBankStatements] = useState<BankStatementMutation[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [monthlyClosings, setMonthlyClosings] = useState<MonthlyClosing[]>([]);
  const [cashAdvances, setCashAdvances] = useState<CashAdvance[]>([]);
  const [calendarDeadlines, setCalendarDeadlines] = useState<CalendarDeadline[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  // Pesan kegagalan logout (mis. cache tidak bisa dibersihkan) bertahan satu reload.
  const [errorMessage, setErrorMessage] = useState<string | null>(() => {
    const warning =
      typeof sessionStorage === 'undefined'
        ? null
        : sessionStorage.getItem('catatflow:cacheClearWarning');
    if (warning && typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('catatflow:cacheClearWarning');
    }
    return warning;
  });
  const [demoStorageError, setDemoStorageError] = useState<string | null>(null);

  // Jendela listener realtime: batas jumlah dokumen per koleksi besar.
  const [windowLimits, setWindowLimits] = useState<Record<string, number>>(initialWindowLimits);
  const [truncatedCols, setTruncatedCols] = useState<Record<string, boolean>>({});
  const [loadedCounts, setLoadedCounts] = useState<Record<string, number>>({});

  const dataWindow = useMemo(
    () => buildDataWindowState(truncatedCols, loadedCounts),
    [truncatedCols, loadedCounts]
  );

  // Sinkronkan kepala rantai audit dengan data terbaru yang sudah dimuat.
  useEffect(() => {
    syncAuditChainHead(auditLogs);
  }, [auditLogs]);

  const loadMoreData = useCallback((colName: string) => {
    const cfg = LISTENER_WINDOW[colName];
    if (!cfg) return;
    setWindowLimits((prev) => ({
      ...prev,
      [colName]: Math.min((prev[colName] ?? cfg.limit) + PAGE_STEP, MAX_WINDOW_SIZE),
    }));
  }, []);

  const loadAllData = useCallback(() => {
    setWindowLimits((prev) => {
      const next: Record<string, number> = { ...prev };
      for (const name of Object.keys(LISTENER_WINDOW)) {
        next[name] = MAX_WINDOW_SIZE;
      }
      return next;
    });
  }, []);

  const notify = useCallback((msg: string) => {
    setStatusMessage(msg);
    setErrorMessage(null);
  }, []);

  const notifyError = useCallback((msg: string) => {
    setErrorMessage(msg);
  }, []);

  // Banyak operasi tulis berjalan dari event handler async. `handleFirestoreError`
  // sengaja melempar agar jalur sukses tidak ikut berjalan; tanpa penangkap global
  // kegagalan itu hanya jadi unhandled rejection dan pengguna tidak melihat apa pun.
  useEffect(() => {
    setFirestoreErrorReporter((error) => {
      // Build sudah memajukan kepala secara optimistis. Bila commit gagal,
      // entri itu tidak ada di server; paksa build berikutnya membaca ulang.
      resetAuditChainHead();
      notifyError(
        `Operasi ${error.operationType} gagal pada ${error.path ?? 'dokumen'}: ${error.message}`
      );
    });
    const suppressHandledRejection = (event: PromiseRejectionEvent) => {
      if (event.reason instanceof FirestoreOperationError) event.preventDefault();
    };
    window.addEventListener('unhandledrejection', suppressHandledRejection);
    return () => {
      setFirestoreErrorReporter(null);
      window.removeEventListener('unhandledrejection', suppressHandledRejection);
    };
  }, [notifyError]);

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
          // Mode demo tidak memakai `cadetContacts`: nomor sudah di `guardianPhonePlain`.
          cadetContacts: partial.cadetContacts ?? [],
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
        setDemoStorageError(null);
      } catch {
        // Jangan diam: pengguna harus tahu data demo tidak tersimpan permanen.
        // State terpisah agar toast sukses (`notify`) tidak menghapus peringatan ini.
        setDemoStorageError(DEMO_STORAGE_ERROR);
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
      let bundle: SeedBundle | null = null;
      if (savedRaw) {
        try {
          bundle = JSON.parse(savedRaw) as SeedBundle;
        } catch {
          // localStorage adalah input tidak tepercaya; data rusak mulai bersih.
          localStorage.removeItem(DEMO_STORAGE_KEY);
        }
      }
      const requiredArrays = [
        'users',
        'classes',
        'categories',
        'fundSources',
        'cadets',
        'invoices',
        'cashflows',
        'bankStatements',
        'budgets',
        'monthlyClosings',
        'cashAdvances',
        'calendarDeadlines',
        'auditLogs',
      ] as const satisfies ReadonlyArray<keyof SeedBundle>;
      const candidate = bundle;
      const isComplete =
        candidate !== null &&
        requiredArrays.every((key) => Array.isArray(candidate[key])) &&
        candidate.users.length > 0 &&
        candidate.categories.length > 0 &&
        candidate.fundSources.length > 0;
      if (!isComplete) {
        bundle = await buildInitialSeedData('demo-admin');
      } else {
        bundle = candidate;
      }
      // K-2: setelah enkripsi semu dihapus, tidak ada lagi `guardianPhoneEnc` yang
      // perlu didekripsi. Nomor wali di mode demo sudah berupa plaintext di memori,
      // dan di mode cloud ia hidup di koleksi `cadetContacts`.
      if (!Array.isArray(bundle.staffInvites)) {
        bundle.staffInvites = [];
      }

      setUsers(bundle.users);
      setStaffInvites(bundle.staffInvites);
      setClasses(bundle.classes);
      setCategories(bundle.categories.map((category) => {
        const cohortAmounts = category.cohortAmounts && typeof category.cohortAmounts === 'object'
          ? Object.fromEntries(Object.entries(category.cohortAmounts).filter(([year, amount]) => /^\d{4}$/.test(year) && Number(year) >= 2000 && Number(year) <= 2100 && Number.isSafeInteger(amount) && amount >= 0 && amount <= 10000000000))
          : undefined;
        return { ...category, cohortAmounts };
      }));
      setFundSources(bundle.fundSources);
      setCadets(bundle.cadets.map((cadet) => ({
        ...cadet,
        entryYear: Number.isInteger(cadet.entryYear) && Number(cadet.entryYear) >= 2000 && Number(cadet.entryYear) <= 2100 ? Number(cadet.entryYear) : undefined,
      })));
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
      try {
        localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(bundle));
        setDemoStorageError(null);
      } catch {
        setDemoStorageError(DEMO_STORAGE_ERROR);
      }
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
            // --- TEMUAN K-1: TIDAK ADA LAGI PENDAFTARAN MANDIRI ---
            // Dulu blok ini membuat profil `auditor` aktif untuk siapa pun yang
            // berhasil login Google, sehingga orang luar bisa membaca seluruh
            // data keuangan dan PII taruna. Sekarang satu-satunya jalan masuk
            // adalah undangan yang dibuat Admin Sistem di /staffInvites.
            let assignedName = (user.displayName || user.email?.split('@')[0] || 'Staf Sekolah').slice(0, 100);
            let claimedInviteId = '';
            let invitedRole: UserRole | null = null;

            if (!isBootAdmin && user.email) {
              const candidateId = emailToInviteId(user.email);
              try {
                const inviteSnap = await getDoc(doc(db, 'staffInvites', candidateId));
                if (inviteSnap.exists()) {
                  const invData = inviteSnap.data();
                  if (invData.active === true && invData.claimed === false) {
                    invitedRole = invData.role as UserRole;
                    if (typeof invData.displayName === 'string' && invData.displayName.trim().length >= 2) {
                      assignedName = invData.displayName.trim().slice(0, 100);
                    }
                    claimedInviteId = candidateId;
                  }
                }
              } catch {
                // Undangan tidak terbaca / tidak ada — diperlakukan sebagai belum terdaftar.
              }
            }

            const effectiveRole: UserRole | null = isBootAdmin ? 'admin' : invitedRole;

            if (!effectiveRole) {
              // Login Google sah, tetapi tidak ada undangan yang bisa diklaim.
              // Jangan menulis apa pun ke Firestore; cukup tampilkan penjelasan.
              setCurrentUser(null);
              setAccessBlock({ reason: 'not_registered', email: user.email ?? '' });
              setMode('unregistered');
              return;
            }

            const batch = writeBatch(db);
            batch.set(userRef, {
              uid: user.uid,
              email: user.email ?? '',
              displayName: assignedName,
              role: effectiveRole,
              active: true,
              inviteId: claimedInviteId,
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            if (claimedInviteId) {
              batch.update(doc(db, 'staffInvites', claimedInviteId), {
                claimed: true,
                claimedByUid: user.uid,
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();

            setCurrentUser({
              id: user.uid,
              uid: user.uid,
              email: user.email ?? '',
              displayName: assignedName,
              role: effectiveRole,
              active: true,
              inviteId: claimedInviteId,
              schoolId: SCHOOL_ID,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            });
            setAccessBlock(null);
            setMode('cloud');
          } else {
            const d = snap.data();

            // Profil ada tetapi dinonaktifkan Admin: aturan Firestore menolak
            // seluruh pembacaan, jadi jangan lanjut ke mode cloud.
            if (!isBootAdmin && d.active !== true) {
              setCurrentUser(null);
              setAccessBlock({ reason: 'inactive', email: String(d.email ?? user.email ?? '') });
              setMode('unregistered');
              return;
            }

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
            setAccessBlock(null);
            setMode('cloud');
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
        } finally {
          setLoadingData(false);
          setAuthReady(true);
        }
      } else {
        setAuthReady(true);
        if (shouldAutostart) {
          void enterDemoMode(initialDemoRole).catch((err) => {
            notifyError(
              `Gagal membuka mode demo: ${err instanceof Error ? err.message : 'data demo rusak'}`
            );
          });
        }
      }
    });

    return () => unsub();
  }, [enterDemoMode, notifyError]);

  // Attach real-time Firestore listeners only when authenticated in cloud mode
  useEffect(() => {
    if (mode !== 'cloud' || !fbUser || !currentUser) return;

    const unsubs: Array<() => void> = [];

    const subscribeCol = <T,>(
      colName: string,
      mapper: (id: string, data: Record<string, unknown>) => T,
      setter: (items: T[]) => void
    ) => {
      const cfg = LISTENER_WINDOW[colName];
      const windowSize = cfg ? Math.max(1, windowLimits[colName] ?? cfg.limit) : 0;

      const baseQuery = query(collection(db, colName), where('schoolId', '==', SCHOOL_ID));
      // Ambil satu dokumen ekstra untuk mendeteksi apakah masih ada data di luar jendela.
      const q = cfg
        ? query(baseQuery, orderBy(cfg.orderBy, 'desc'), limit(windowSize + 1))
        : baseQuery;

      const u = onSnapshot(
        q,
        (snap) => {
          const hasMore = cfg ? snap.docs.length > windowSize : false;
          const visible = hasMore ? snap.docs.slice(0, windowSize) : snap.docs;
          setter(visible.map((d) => mapper(d.id, d.data() as Record<string, unknown>)));

          if (cfg) {
            setTruncatedCols((prev) =>
              prev[colName] === hasMore ? prev : { ...prev, [colName]: hasMore }
            );
            setLoadedCounts((prev) =>
              prev[colName] === visible.length ? prev : { ...prev, [colName]: visible.length }
            );
          }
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
        cohortAmounts: d.cohortAmounts && typeof d.cohortAmounts === 'object' ? d.cohortAmounts as Record<string, number> : undefined,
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

    // Dua listener (`cadets` & `cadetContacts`) berlomba. Simpan nomor di map
    // terpisah agar snapshot yang datang lebih dulu tidak menghapus nomor.
    let guardianPhones = new Map<string, string>();
    let contactRequestSeq = 0;

    const cadetWindow = windowLimits.cadets ?? LISTENER_WINDOW.cadets.limit;
    const cadetsQuery = query(
      collection(db, 'cadets'),
      where('schoolId', '==', SCHOOL_ID),
      orderBy(LISTENER_WINDOW.cadets.orderBy),
      limit(cadetWindow + 1)
    );
    unsubs.push(
      onSnapshot(
        cadetsQuery,
        (snap) => {
          // K-2: dokumen `cadets` tidak lagi memuat nomor wali. Nomor diambil dari
          // koleksi `cadetContacts` dan hanya untuk peran yang berhak membacanya.
          const cadetsTruncated = snap.docs.length > cadetWindow;
          const visibleCadets = cadetsTruncated ? snap.docs.slice(0, cadetWindow) : snap.docs;
          setTruncatedCols((prev) =>
            prev.cadets === cadetsTruncated ? prev : { ...prev, cadets: cadetsTruncated }
          );
          setLoadedCounts((prev) =>
            prev.cadets === visibleCadets.length ? prev : { ...prev, cadets: visibleCadets.length }
          );
          const decoded = visibleCadets.map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              nis: String(d.nis ?? ''),
              fullName: String(d.fullName ?? ''),
              classId: String(d.classId ?? ''),
              className: String(d.className ?? ''),
              major: d.major as CadetMajor,
              guardianName: String(d.guardianName ?? ''),
              entryYear: Number.isInteger(d.entryYear) && Number(d.entryYear) >= 2000 && Number(d.entryYear) <= 2100 ? Number(d.entryYear) : undefined,
              status: d.status as CadetStatus,
              schoolId: String(d.schoolId ?? SCHOOL_ID),
              createdBy: String(d.createdBy ?? ''),
              createdAt: toIsoString(d.createdAt),
              updatedAt: toIsoString(d.updatedAt),
            } as Cadet;
          });
          setCadets((prev) => {
            const phoneById = new Map(prev.map((c) => [c.id, c.guardianPhonePlain ?? '']));
            return decoded.map((c) => {
              const phone = guardianPhones.has(c.id)
                ? guardianPhones.get(c.id) ?? ''
                : phoneById.get(c.id) ?? '';
              return { ...c, guardianPhonePlain: phone };
            });
          });
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'cadets')
      )
    );

    // K-2/S7: nomor wali hidup di koleksi terpisah yang menolak `auditor`.
    // Hanya admin yang boleh `list`; peran lain memakai `get` per taruna di
    // effect terpisah agar tidak bisa mengunduh seluruh nomor dengan satu query.
    const readerRole = (currentUser?.role as string | undefined) ?? '';
    if (readerRole === 'admin') {
      const contactWindow = windowLimits.cadetContacts ?? LISTENER_WINDOW.cadetContacts.limit;
      const contactsQuery = query(
        collection(db, CADET_CONTACT_COLLECTION),
        where('schoolId', '==', SCHOOL_ID),
        orderBy(LISTENER_WINDOW.cadetContacts.orderBy, 'desc'),
        limit(contactWindow + 1)
      );
      unsubs.push(
        onSnapshot(
          contactsQuery,
          (snap) => {
            const requestId = ++contactRequestSeq;
            const contactsTruncated = snap.docs.length > contactWindow;
            const visibleContacts = contactsTruncated
              ? snap.docs.slice(0, contactWindow)
              : snap.docs;
            setTruncatedCols((prev) =>
              prev.cadetContacts === contactsTruncated
                ? prev
                : { ...prev, cadetContacts: contactsTruncated }
            );
            setLoadedCounts((prev) =>
              prev.cadetContacts === visibleContacts.length
                ? prev
                : { ...prev, cadetContacts: visibleContacts.length }
            );
            const phoneByCadet = new Map<string, string>();
            for (const docSnap of visibleContacts) {
              phoneByCadet.set(docSnap.id, readCadetContactPhone(docSnap.data()));
            }
            // Hasil snapshot lama tidak boleh menimpa snapshot yang lebih baru.
            if (requestId !== contactRequestSeq) return;
            guardianPhones = phoneByCadet;
            setCadets((prev) =>
              prev.map((c) => {
                const phone = phoneByCadet.get(c.id) ?? '';
                return phone === (c.guardianPhonePlain ?? '')
                  ? c
                  : { ...c, guardianPhonePlain: phone };
              })
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, CADET_CONTACT_COLLECTION)
        )
      );
    }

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
        proofRefPath: typeof d.proofRefPath === 'string' ? d.proofRefPath : '',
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
        hashVersion: Number(d.hashVersion ?? 0),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setCashflows
    );

    subscribeCol<PaymentAllocation>(
      'paymentAllocations',
      (id, d) => ({
        id,
        cashflowId: String(d.cashflowId ?? ''),
        invoiceId: String(d.invoiceId ?? ''),
        cadetId: String(d.cadetId ?? ''),
        categoryId: String(d.categoryId ?? ''),
        periodMonth: String(d.periodMonth ?? ''),
        amount: Number(d.amount ?? 0),
        source: (d.source === 'titipan' ? 'titipan' : 'tunai') as PaymentAllocation['source'],
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setPaymentAllocations
    );

    subscribeCol<CadetCredit>(
      'cadetCredits',
      (id, d) => ({
        id,
        cadetId: String(d.cadetId ?? ''),
        categoryId: String(d.categoryId ?? ''),
        balance: Number(d.balance ?? 0),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setCadetCredits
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
        // Entri lama belum punya field rantai; biarkan kosong.
        prevLogId: String(d.prevLogId ?? ''),
        prevHash: String(d.prevHash ?? ''),
        hashVersion: Number(d.hashVersion ?? 0),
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
      contactRequestSeq++;
      unsubs.forEach((u) => u());
    };
    // windowLimits ikut jadi dependensi: menaikkan batas = langganan ulang dengan limit baru.
  }, [mode, fbUser, currentUser, windowLimits]);

  // S7: peran selain admin hanya boleh `get` kontak per taruna. Ambil sekali
  // saat daftar taruna berubah, bukan lewat query `list` yang bisa memanen semua.
  const contactCadetIdsKey = useMemo(
    () => cadets.map((c) => c.id).sort().join(','),
    [cadets]
  );
  useEffect(() => {
    if (mode !== 'cloud' || !currentUser || currentUser.role === 'admin') return;
    if (!canReadGuardianContacts(currentUser.role)) return;
    const ids = contactCadetIdsKey ? contactCadetIdsKey.split(',') : [];
    if (ids.length === 0) return;
    let cancelled = false;
    void Promise.all(
      ids.map(async (id) => {
        try {
          const snap = await getDoc(doc(db, CADET_CONTACT_COLLECTION, id));
          return [id, snap.exists() ? readCadetContactPhone(snap.data()) : ''] as const;
        } catch {
          return [id, ''] as const;
        }
      })
    ).then((pairs) => {
      if (cancelled) return;
      const phoneByCadet = new Map(pairs);
      setCadets((prev) =>
        prev.map((c) => {
          const phone = phoneByCadet.get(c.id) ?? '';
          return phone === (c.guardianPhonePlain ?? '')
            ? c
            : { ...c, guardianPhonePlain: phone };
        })
      );
    });
    return () => {
      cancelled = true;
    };
  }, [mode, currentUser, contactCadetIdsKey]);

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
    if (mode === 'cloud' || mode === 'unregistered') {
      try {
        await signOut(auth);
      } catch (err) {
        console.error('Gagal sign out:', err instanceof Error ? err.message : String(err));
      }
      // S8: cache Firestore berisi dokumen keuangan yang sudah dibaca. Hapus
      // sebelum halaman di-reload agar pengguna berikutnya tidak membacanya.
      const cleared = await clearFirestoreLocalCache();
      if (!cleared.ok) {
        sessionStorage.setItem(
          'catatflow:cacheClearWarning',
          `Cache lokal mungkin belum terhapus: ${cleared.error ?? 'penyebab tidak diketahui'}`
        );
      }
      window.location.reload();
      return;
    }
    setCurrentUser(null);
    setAccessBlock(null);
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
      // K-2: nomor wali punya dokumen sendiri agar `auditor` tidak bisa membacanya.
      for (const contact of seed.cadetContacts) {
        batch.set(doc(db, CADET_CONTACT_COLLECTION, contact.cadetId), {
          ...buildCadetContactDoc(contact.phone, currentUser.uid),
          updatedAt: serverTimestamp(),
        });
      }
      const initLog = await buildAuditLogEntry(
        currentUser,
        'kelola_kelas',
        'system',
        'seed-master',
        'Memuat master data kelas, kategori, sumber dana/kantong kas, dan data taruna awal SMK Maritim Nusantara Kupang.',
        0
      );
      stageAuditLog(batch, initLog);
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
      const head = headOf(prevLogs);
      const entry = await createAuditEntry({
        logId: makeDocId('log'),
        actor: currentUser,
        action,
        entityType,
        entityId,
        summary,
        amount,
        prevLogId: head?.id ?? '',
        prevHash: head?.hash ?? '',
        schoolId: SCHOOL_ID,
        createdAt: new Date().toISOString(),
      });
      return [{ ...entry.data, id: entry.logId } as unknown as AuditLog, ...prevLogs];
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
      if (input.type === 'pemasukan' && isCadetFeeCategory(cat.id)) {
        notifyError(
          'Iuran taruna dicatat lewat menu Iuran Taruna agar tagihan taruna ikut lunas dan tidak terhitung dua kali.'
        );
        return false;
      }
      if (!Number.isFinite(input.amount) || input.amount <= 0 || !Number.isSafeInteger(Math.round(input.amount)) || Math.round(input.amount) > 10_000_000_000) {
        notifyError('Nominal transaksi harus berupa bilangan bulat antara Rp 1 dan Rp 10.000.000.000.');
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
        input.referenceNo?.trim() ||
        nextReferenceNo(
          refPrefix,
          periodMonth,
          cashflows.map((c) => c.referenceNo)
        )
      ).slice(0, 50);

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

      // K-4: hash dihitung setelah kategori & sumber dana ditentukan, memakai
      // kanonikalisasi yang sama dengan verifikasi (services/integrity.ts).
      const integrityHash = await computeCashflowHash({
        id,
        type: input.type,
        amount: Math.round(input.amount),
        date: input.date,
        referenceNo,
        categoryId: cat.id,
        fundSourceId: selectedFund?.id ?? '',
      });

      // Di mode cloud, gambar disimpan di dokumen terpisah `proofFiles/{id}`
      // dan ditulis dalam batch yang sama — jadi transaksi & buktinya selalu
      // konsisten, tanpa langkah unggah terpisah yang bisa gagal separuh jalan.
      const storeProofInCloud = mode === 'cloud' && proofStatus === 'ada_bukti' && isDataUrl(proofDataUrl);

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
        proofDataUrl: proofStatus === 'ada_bukti' && !storeProofInCloud ? proofDataUrl : '',
        proofRefPath: storeProofInCloud ? proofRefPath(id) : '',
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
        hashVersion: HASH_VERSION,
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
          if (storeProofInCloud) {
            batch.set(doc(db, PROOF_COLLECTION, id), {
              ...buildProofDoc({
                dataUrl: proofDataUrl,
                fileName: proofFileName,
                uploadedBy: currentUser.uid,
              }),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const txLog = await buildAuditLogEntry(
            currentUser,
            'catat_transaksi',
            'cashflow',
            id,
            `Mencatat ${input.type} ${cat.name}${fundLabel} (${referenceNo}) sebesar ${formatIDR(newTx.amount)}`,
            newTx.amount
          );
          stageAuditLog(batch, txLog);
          await batch.commit();
        } catch (err) {
          // Batch bersifat atomik: bila gagal, transaksi maupun buktinya
          // sama-sama tidak tersimpan — tidak ada berkas yatim.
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
      // T-7: sumber dana TIDAK bisa diubah lewat koreksi — pemindahan uang antar-akun
      // harus lewat jurnal pembalikan. Target tetap memakai dana sumber aslinya.
      const fundSourceId = target.fundSourceId ?? '';
      const integrityHash = await computeCashflowHash({
        id: target.id,
        type: target.type,
        amount: target.amount,
        date: target.date,
        referenceNo: refNo,
        categoryId: target.categoryId,
        fundSourceId,
      });

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'cashflows', txId), {
            description: desc,
            paymentMethod: input.paymentMethod,
            referenceNo: refNo,
            correctionReason: reason,
            integrityHash,
            hashVersion: HASH_VERSION,
            updatedAt: serverTimestamp(),
          });
          const correctionLog = await buildAuditLogEntry(
            currentUser,
            'koreksi_transaksi',
            'cashflow',
            txId,
            `Koreksi catatan ${refNo} (${target.categoryName}): ${reason}`,
            target.amount
          );
          stageAuditLog(batch, correctionLog);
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
                referenceNo: refNo,
                correctionReason: reason,
                integrityHash,
                hashVersion: HASH_VERSION,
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

      // Penerimaan cicilan menaikkan paidAmount invoice. Membalik kasnya saja
      // membuat piutang tetap "lunas"; keduanya harus bergerak bersama.
      const linkedInvoice =
        target.type === 'pemasukan' && target.invoiceId
          ? invoices.find((i) => i.id === target.invoiceId)
          : undefined;
      let invoiceReversal: ReturnType<typeof reverseInstallmentPayment> | null = null;
      if (linkedInvoice) {
        if (isMonthClosed(linkedInvoice.periodMonth)) {
          notifyError(
            `Invoice ${linkedInvoice.cadetName} - ${linkedInvoice.categoryName} berada pada periode ${linkedInvoice.periodMonth} yang sudah ditutup. Pembalikan kas tidak boleh mengubah piutang periode tertutup.`
          );
          return false;
        }
        invoiceReversal = reverseInstallmentPayment(linkedInvoice, target.amount);
        if (!invoiceReversal.valid) {
          notifyError(invoiceReversal.error ?? 'Pembalikan cicilan tidak valid.');
          return false;
        }
      }

      const id = makeDocId('kor');
      const contraType: TransactionType = target.type === 'pemasukan' ? 'pengeluaran' : 'pemasukan';
      const referenceNo = nextReferenceNo(
        'KOR',
        periodMonth,
        cashflows.map((c) => c.referenceNo)
      );
      const desc = `[JURNAL KOREKSI ${target.referenceNo}] ${target.description}`.slice(0, 240);
      const nowIso = new Date().toISOString();
      const integrityHash = await computeCashflowHash({
        id,
        type: contraType,
        amount: target.amount,
        date: txDate,
        referenceNo,
        categoryId: target.categoryId,
        fundSourceId: target.fundSourceId ?? '',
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
        hashVersion: HASH_VERSION,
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
          if (linkedInvoice && invoiceReversal) {
            batch.update(doc(db, 'invoices', linkedInvoice.id), {
              paidAmount: invoiceReversal.newPaidAmount,
              status: invoiceReversal.newStatus,
              updatedAt: serverTimestamp(),
            });
          }
          const reversalSummary = `Jurnal pembalikan ${referenceNo} terhadap ${target.referenceNo} (${formatIDR(target.amount)}): ${cleanReason}` +
            (linkedInvoice && invoiceReversal
              ? ` — invoice ${linkedInvoice.cadetName} ${linkedInvoice.categoryName} kembali ${formatIDR(invoiceReversal.remainingAmount)}`
              : '');
          const reversalLog = await buildAuditLogEntry(
            currentUser,
            'koreksi_transaksi',
            'cashflow',
            id,
            reversalSummary,
            target.amount
          );
          stageAuditLog(batch, reversalLog);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `cashflows/${id}`);
        }
      } else {
        const nextCashflows = [contraTx, ...cashflows];
        const nextInvoices =
          linkedInvoice && invoiceReversal
            ? invoices.map((i) =>
                i.id === linkedInvoice.id
                  ? {
                      ...i,
                      paidAmount: invoiceReversal!.newPaidAmount,
                      status: invoiceReversal!.newStatus,
                      updatedAt: new Date().toISOString(),
                    }
                  : i
              )
            : invoices;
        const reversalSummary = `Jurnal pembalikan ${referenceNo} terhadap ${target.referenceNo} (${formatIDR(target.amount)}): ${cleanReason}` +
          (linkedInvoice && invoiceReversal
            ? ` — invoice ${linkedInvoice.cadetName} ${linkedInvoice.categoryName} kembali ${formatIDR(invoiceReversal.remainingAmount)}`
            : '');
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'koreksi_transaksi',
          'cashflow',
          id,
          reversalSummary,
          target.amount
        );
        setCashflows(nextCashflows);
        if (linkedInvoice && invoiceReversal) setInvoices(nextInvoices);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, invoices: nextInvoices, auditLogs: nextLogs });
      }
      notify(`Jurnal koreksi ${referenceNo} berhasil dibukukan (${contraType} ${formatIDR(target.amount)}).`);
      return true;
    },
    [currentUser, cashflows, invoices, isMonthClosed, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  /**
   * Kompatibilitas UI: tombol lama "hapus" kini tidak menghapus dokumen.
   * Transaksi keuangan bersifat permanen; pembatalan dilakukan dengan
   * membukukan jurnal pembalikan ber-`isCorrection: true`.
   */
  const deleteCashflow = useCallback(
    async (txId: string): Promise<boolean> => {
      return createContraCashflow(
        txId,
        'Pembalikan dari tombol hapus: transaksi lama tetap disimpan sebagai jejak audit.',
        getTodayISO()
      );
    },
    [createContraCashflow]
  );

  const updateStandardCadetCohortAmount = useCallback(
    async (categoryId: string, entryYear: number, amount: number): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang dapat mengubah tarif angkatan.');
        return false;
      }
      if (!isCadetFeeCategory(categoryId) || !Number.isInteger(entryYear) || entryYear < 2000 || entryYear > 2100 || !Number.isSafeInteger(amount) || amount < 0 || amount > 10000000000) {
        notifyError('Tarif atau tahun masuk tidak valid.');
        return false;
      }
      const category = categories.find((item) => item.id === categoryId);
      if (!category) return false;
      const cohortAmounts = { ...(category.cohortAmounts ?? {}), [String(entryYear)]: amount };
      if (Object.keys(cohortAmounts).some((year) => !/^\d{4}$/.test(year) || Number(year) < 2000 || Number(year) > 2100)) {
        notifyError('Daftar tarif angkatan tidak valid.');
        return false;
      }
      const cohortValues = Object.values(cohortAmounts);
      if (cohortValues.some((value) => !Number.isSafeInteger(value) || value < 0 || value > 10000000000)) {
        notifyError('Daftar tarif angkatan tidak valid.');
        return false;
      }
      const updatedAt = new Date().toISOString();
      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'categories', categoryId), { cohortAmounts, updatedAt: serverTimestamp() });
          const log = await buildAuditLogEntry(currentUser, 'kelola_kategori', 'category', categoryId, `Mengubah tarif ${category.name} untuk ${cadetCohortLabel(entryYear)} (${entryYear}) menjadi ${formatIDR(amount)}. Invoice lama tidak diubah.`, amount);
          stageAuditLog(batch, log);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `categories/${categoryId}`);
          return false;
        }
      } else {
        const nextCategories = categories.map((item) => item.id === categoryId ? { ...item, cohortAmounts, updatedAt } : item);
        const nextLogs = await appendDemoAudit(auditLogs, 'kelola_kategori', 'category', categoryId, `Mengubah tarif ${category.name} untuk ${cadetCohortLabel(entryYear)} (${entryYear}) menjadi ${formatIDR(amount)}. Invoice lama tidak diubah.`, amount);
        setCategories(nextCategories);
        setAuditLogs(nextLogs);
        persistDemo({ categories: nextCategories, auditLogs: nextLogs });
      }
      notify(`Tarif ${category.name} untuk ${cadetCohortLabel(entryYear)} diperbarui.`);
      return true;
    },
    [currentUser, categories, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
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
          const catLog = await buildAuditLogEntry(
            currentUser,
            'kelola_kategori',
            'category',
            id,
            `Menambahkan kategori ${input.type} baru: ${name}`,
            newCat.defaultAmount
          );
          stageAuditLog(batch, catLog);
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

  const updateCategory = useCallback(
    async (categoryId: string, input: AddCategoryInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Akses ditolak: hanya Admin Keuangan yang dapat mengatur kategori.');
        return false;
      }
      const target = categories.find((c) => c.id === categoryId);
      if (!target) {
        notifyError('Kategori tidak ditemukan.');
        return false;
      }
      const name = input.name.trim().slice(0, 80);
      if (name.length < 2) {
        notifyError('Nama kategori wajib diisi minimal 2 karakter.');
        return false;
      }
      if (categories.some((c) => c.id !== categoryId && c.name.toLowerCase() === name.toLowerCase())) {
        notifyError(`Kategori "${name}" sudah terdaftar.`);
        return false;
      }
      const resolvedCycle: BillingCycle =
        input.billingCycle ?? (input.isRoutine ? 'bulanan' : 'insidental');
      const resolvedRoutine = resolvedCycle === 'bulanan' ? true : Boolean(input.isRoutine);
      const dueDay = resolvedRoutine ? Math.max(1, Math.min(28, Math.round(input.dueDay || 10))) : 0;
      const defaultAmount = Math.max(
        0,
        Math.min(10_000_000_000, Math.round(input.defaultAmount || 0))
      );
      const description = input.description.trim().slice(0, 200);
      const summaryText = `Mengubah kategori ${target.name} menjadi ${name} (tarif ${formatIDR(defaultAmount)})`.slice(
        0,
        300
      );

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'categories', categoryId), {
            name,
            type: input.type,
            isRoutine: resolvedRoutine,
            billingCycle: resolvedCycle,
            dueDay,
            defaultAmount,
            description,
            updatedAt: serverTimestamp(),
          });
          const catLog = await buildAuditLogEntry(
            currentUser,
            'kelola_kategori',
            'category',
            categoryId,
            summaryText,
            defaultAmount
          );
          stageAuditLog(batch, catLog);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `categories/${categoryId}`);
        }
      } else {
        const nextCategories = categories.map((c) =>
          c.id === categoryId
            ? {
                ...c,
                name,
                type: input.type,
                isRoutine: resolvedRoutine,
                billingCycle: resolvedCycle,
                dueDay,
                defaultAmount,
                description,
                updatedAt: new Date().toISOString(),
              }
            : c
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kategori',
          'category',
          categoryId,
          summaryText,
          defaultAmount
        );
        setCategories(nextCategories);
        setAuditLogs(nextLogs);
        persistDemo({ users, categories: nextCategories, cadets, invoices, cashflows, budgets, auditLogs: nextLogs });
      }

      notify(`Kategori "${name}" berhasil diperbarui.`);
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
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_kategori',
            'category',
            categoryId,
            `Menghapus kategori ${target.type}: ${target.name}`,
            0
          );
          const batch = writeBatch(db);
          batch.delete(doc(db, 'categories', categoryId));
          stageAuditLog(batch, entry);
          await batch.commit();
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
        cohortAmounts: prev?.cohortAmounts,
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
              ...(payload.cohortAmounts ? { cohortAmounts: payload.cohortAmounts } : { cohortAmounts: deleteField() }),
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
        const presetLog = await buildAuditLogEntry(
          currentUser,
          'kelola_kategori',
          'category',
          'tarif-standar-taruna',
          'Menerapkan 5 tarif resmi pemasukan taruna (SPP 250rb, Sarpras 450rb, Komite 300rb, OSIS 100rb, Asuransi PKL 75rb).',
          1175000
        );
        stageAuditLog(batch, presetLog);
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
      const openingBalance = Math.min(10_000_000_000, Math.max(0, Math.round(Number(input.openingBalance) || 0)));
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
          const fundLog = await buildAuditLogEntry(
            currentUser,
            'kelola_sumber_dana',
            'fundSource',
            id,
            `Menambahkan sumber dana baru: ${name} (Saldo awal ${formatIDR(openingBalance)})`,
            openingBalance
          );
          stageAuditLog(batch, fundLog);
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

  const updateFundSourceDetails = useCallback(
    async (
      fundId: string,
      input: {
        name: string;
        description: string;
        kind: FundSourceKind;
        accountInfo: string;
      }
    ): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang dapat mengubah sumber dana.');
        return false;
      }
      const target = fundSources.find((f) => f.id === fundId);
      if (!target) {
        notifyError('Sumber dana tidak ditemukan.');
        return false;
      }
      const name = input.name.trim().slice(0, 80);
      const description = input.description.trim().slice(0, 200);
      const accountInfo = input.accountInfo.trim().slice(0, 100);
      if (name.length < 2) {
        notifyError('Nama sumber dana wajib diisi minimal 2 karakter.');
        return false;
      }
      if (
        name.toLowerCase() === target.name.toLowerCase() &&
        description === target.description &&
        accountInfo === target.accountInfo &&
        input.kind === target.kind
      ) {
        return true;
      }
      if (fundSources.some((f) => f.id !== fundId && f.name.toLowerCase() === name.toLowerCase())) {
        notifyError(`Sumber dana "${name}" sudah terdaftar.`);
        return false;
      }

      const summaryText =
        name.toLowerCase() === target.name.toLowerCase()
          ? `Mengubah keterangan sumber dana ${target.name}`
          : `Mengubah nama sumber dana ${target.name} menjadi ${name}`;
      const safeSummary = summaryText.slice(0, 300);

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'fundSources', fundId), {
            name,
            description,
            kind: input.kind,
            accountInfo,
            updatedAt: serverTimestamp(),
          });
          const fundUpdateLog = await buildAuditLogEntry(
            currentUser,
            'kelola_sumber_dana',
            'fundSource',
            fundId,
            safeSummary,
            0
          );
          stageAuditLog(batch, fundUpdateLog);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `fundSources/${fundId}`);
        }
      } else {
        const nextFunds = fundSources.map((f) =>
          f.id === fundId
            ? {
                ...f,
                name,
                description,
                kind: input.kind,
                accountInfo,
                updatedAt: new Date().toISOString(),
              }
            : f
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_sumber_dana',
          'fundSource',
          fundId,
          safeSummary,
          0
        );
        setFundSources(nextFunds);
        setAuditLogs(nextLogs);
        persistDemo({ fundSources: nextFunds, auditLogs: nextLogs });
      }
      notify(`Sumber dana "${target.name}" berhasil diperbarui.`);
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
          const fundUpdateLog = await buildAuditLogEntry(
            currentUser,
            'kelola_sumber_dana',
            'fundSource',
            fundId,
            summaryText,
            openingBalance
          );
          stageAuditLog(batch, fundUpdateLog);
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
        notifyError('Hanya Bendahara yang dapat mengubah status sumber dana.');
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
        notifyError('Hanya Bendahara yang dapat menghapus sumber dana.');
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
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_sumber_dana',
            'fundSource',
            fundId,
            `Menghapus sumber dana ${target.name}`,
            0
          );
          const batch = writeBatch(db);
          batch.delete(doc(db, 'fundSources', fundId));
          stageAuditLog(batch, entry);
          await batch.commit();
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
          const classLog = await buildAuditLogEntry(
            currentUser,
            'kelola_kelas',
            'class',
            id,
            `Menambahkan master kelas ${name} (${input.major}, TA ${academicYear})`,
            0
          );
          stageAuditLog(batch, classLog);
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
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_kelas',
            'class',
            classId,
            `Menghapus master kelas ${target.name}`,
            0
          );
          const batch = writeBatch(db);
          batch.delete(doc(db, 'classes', classId));
          stageAuditLog(batch, entry);
          await batch.commit();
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

  const renameMajor = useCallback(
    async (oldMajor: string, newMajor: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Hanya Admin Sistem yang dapat mengubah nama kompetensi keahlian.');
        return false;
      }
      const from = oldMajor.trim();
      const to = newMajor.trim().slice(0, 60);
      if (from === to) return true;
      if (to.length < 2) {
        notifyError('Nama kompetensi keahlian wajib diisi (minimal 2 karakter).');
        return false;
      }
      const known = new Set([...classes.map((c) => c.major), ...cadets.map((c) => c.major)]);
      if (known.has(to)) {
        notifyError(`Kompetensi keahlian "${to}" sudah ada. Pilih nama lain.`);
        return false;
      }

      if (mode === 'cloud') {
        // Pakai data yang sudah dimuat; tidak perlu query list yang bisa gagal
        // karena satu dokumen lama di luar cakupan aturan.
        const classTargets = classes.filter((c) => c.major === from);
        const cadetTargets = cadets.filter((c) => c.major === from);
        // shortcut: satu batch; cukup untuk skala sekolah. Pecah bila data > 500 dokumen.
        const batch = writeBatch(db);
        classTargets.forEach((c) =>
          batch.update(doc(db, 'classes', c.id), { major: to, updatedAt: serverTimestamp() })
        );
        cadetTargets.forEach((c) =>
          batch.update(doc(db, 'cadets', c.id), { major: to, updatedAt: serverTimestamp() })
        );
        let entry;
        try {
          entry = await buildAuditLogEntry(
            currentUser,
            'kelola_kelas',
            'class',
            `kompetensi-${from}`,
            `Mengganti nama kompetensi keahlian "${from}" menjadi "${to}" pada ${classTargets.length} kelas dan ${cadetTargets.length} taruna.`,
            0
          );
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, 'auditLogs (kompetensi keahlian)');
          return false;
        }
        stageAuditLog(batch, entry);
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, 'classes/cadets (kompetensi keahlian)');
          return false;
        }
      } else {
        const nowIso = new Date().toISOString();
        const nextClasses = classes.map((c) =>
          c.major === from ? { ...c, major: to, updatedAt: nowIso } : c
        );
        const nextCadets = cadets.map((c) =>
          c.major === from ? { ...c, major: to, updatedAt: nowIso } : c
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_kelas',
          'class',
          `kompetensi-${from}`,
          `Mengganti nama kompetensi keahlian "${from}" menjadi "${to}".`,
          0
        );
        setClasses(nextClasses);
        setCadets(nextCadets);
        setAuditLogs(nextLogs);
        persistDemo({ classes: nextClasses, cadets: nextCadets, auditLogs: nextLogs });
      }
      notify(`Kompetensi keahlian "${from}" diubah menjadi "${to}".`);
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
      const entryYear = Number(input.entryYear);
      const guardianPhone = input.guardianPhone.trim();
      const normalizedPhone = normalizeGuardianPhone(guardianPhone);

      if (nis.length < 4 || fullName.length < 2 || className.length < 2 || guardianName.length < 2 || !Number.isInteger(entryYear) || entryYear < 2000 || entryYear > 2100 || !isValidGuardianPhone(normalizedPhone)) {
        notifyError('Lengkapi NIS, Nama Taruna, Kelas, Wali Murid, Tahun Masuk (2000–2100), dan No. WhatsApp yang valid (8–20 digit).');
        return false;
      }

      const id = makeDocId('cadet');
      const nowIso = new Date().toISOString();

      const newCadet: Cadet = {
        id,
        nis,
        fullName,
        classId,
        className,
        major,
        guardianName,
        guardianPhonePlain: normalizedPhone,
        entryYear,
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
          // K-2: nomor wali disimpan di koleksi terpisah yang menolak peran `auditor`.
          batch.set(doc(db, CADET_CONTACT_COLLECTION, id), {
            ...buildCadetContactDoc(normalizedPhone, currentUser.uid),
            updatedAt: serverTimestamp(),
          });
          const cadetLog = await buildAuditLogEntry(
            currentUser,
            'kelola_taruna',
            'cadet',
            id,
            `Mendaftarkan Taruna ${fullName} (NIS ${nis}, Kelas ${className}); kontak wali disimpan terpisah di cadetContacts`,
            0
          );
          stageAuditLog(batch, cadetLog);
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
          `Mendaftarkan Taruna ${fullName} (NIS ${nis}, Kelas ${className}); kontak wali disimpan di koleksi terpisah`,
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
      const entryYear = Number(input.entryYear);
      const newPhone = input.guardianPhone?.trim() || '';

      if (nis.length < 4 || fullName.length < 2 || className.length < 2 || guardianName.length < 2 || !Number.isInteger(entryYear) || entryYear < 2000 || entryYear > 2100) {
        notifyError('Lengkapi NIS, Nama Taruna, Kelas, Nama Wali Murid, dan Tahun Masuk (2000–2100) dengan benar.');
        return false;
      }

      const guardianPhonePlain = newPhone
        ? normalizeGuardianPhone(newPhone)
        : existingCadet.guardianPhonePlain || '';
      if (newPhone && !isValidGuardianPhone(guardianPhonePlain)) {
        notifyError('No. WhatsApp wali harus 8–20 digit angka.');
        return false;
      }
      // Nomor kosong pada form edit berarti "tidak diubah", bukan "hapus".
      // Jangan menulis kontak invalid yang memblokir edit nama/kelas.
      const contactPatch = newPhone
        ? buildCadetContactDoc(guardianPhonePlain, currentUser.uid)
        : null;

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
            entryYear,
            status: input.status,
            updatedAt: serverTimestamp(),
          });
          // K-2: nomor wali diperbarui di koleksi terpisah, bukan di dokumen `cadets`.
          if (contactPatch) {
            batch.set(
              doc(db, CADET_CONTACT_COLLECTION, cadetId),
              {
                ...contactPatch,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          }
          const cadetUpdateLog = await buildAuditLogEntry(
            currentUser,
            'kelola_taruna',
            'cadet',
            cadetId,
            `Memperbarui master data Taruna ${fullName} (NIS ${nis}, Kelas ${className})`,
            0
          );
          stageAuditLog(batch, cadetUpdateLog);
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
                guardianPhonePlain,
                entryYear,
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
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_taruna',
            'cadet',
            cadetId,
            `Menghapus master data Taruna ${target.fullName} (NIS ${target.nis})`,
            0
          );
          const batch = writeBatch(db);
          batch.delete(doc(db, 'cadets', cadetId));
          // K-2: hapus juga dokumen kontak wali agar PII tidak tertinggal yatim.
          batch.delete(doc(db, CADET_CONTACT_COLLECTION, cadetId));
          stageAuditLog(batch, entry);
          await batch.commit();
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
          const batch = writeBatch(db);
          batch.update(doc(db, 'cadets', cadetId), { status, updatedAt: serverTimestamp() });
          const statusLog = await buildAuditLogEntry(
            currentUser,
            'kelola_taruna',
            'cadet',
            cadetId,
            `Memperbarui status akademik ${cadet.fullName} menjadi ${status}`,
            0
          );
          stageAuditLog(batch, statusLog);
          await batch.commit();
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

  /**
   * Terapkan saldo titipan yang tersedia ke invoice yang baru dibuat.
   * Mengembalikan invoice dengan paidAmount/status ter-update, daftar
   * alokasi titipan, dan daftar saldo titipan baru per (taruna, kategori).
   * Dipakai bersama oleh addInvoice, penerbitan massal bulanan SPP, dan
   * penerbitan iuran tahunan.
   */
  const applyTitipanToInvoices = useCallback(
    (newInvoices: Invoice[]) => {
      const creditByKey = new Map<string, number>();
      for (const c of cadetCredits) {
        creditByKey.set(`${c.cadetId}__${c.categoryId}`, c.balance);
      }
      const updated: Invoice[] = [];
      const allocations: PaymentAllocation[] = [];
      const nowIso = new Date().toISOString();
      for (const inv of newInvoices) {
        const creditKey = `${inv.cadetId}__${inv.categoryId}`;
        const balance = creditByKey.get(creditKey) ?? 0;
        if (balance <= 0) {
          updated.push(inv);
          continue;
        }
        const useAmount = titipanForInvoice(balance, inv);
        if (useAmount <= 0) {
          updated.push(inv);
          continue;
        }
        creditByKey.set(creditKey, balance - useAmount);
        const nextPaid = inv.paidAmount + useAmount;
        const nextStatus = statusAfterTitipan(inv, useAmount);
        updated.push({
          ...inv,
          paidAmount: nextPaid,
          status: nextStatus,
          notes: `${inv.notes || `Tagihan ${inv.categoryName} (${inv.periodMonth}).`} — dibayar titipan ${formatIDR(useAmount)}`.slice(0, 300),
          updatedAt: nowIso,
        });
        allocations.push({
          id: `titipan-${inv.id}`.slice(0, 128),
          cashflowId: '',
          invoiceId: inv.id,
          cadetId: inv.cadetId,
          categoryId: inv.categoryId,
          periodMonth: inv.periodMonth,
          amount: useAmount,
          source: 'titipan',
          schoolId: SCHOOL_ID,
          createdBy: currentUser?.uid ?? '',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      const creditUpdates: Array<{ creditId: string; cadetId: string; categoryId: string; newBalance: number }> = [];
      for (const [key, newBalance] of creditByKey) {
        const original = cadetCredits.find((c) => c.id === key);
        if (original && original.balance !== newBalance) {
          creditUpdates.push({
            creditId: key,
            cadetId: original.cadetId,
            categoryId: original.categoryId,
            newBalance,
          });
        }
      }
      return { invoices: updated, allocations, creditUpdates };
    },
    [cadetCredits, currentUser]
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
      if (!isCadetFeeCategory(cat.id)) {
        notifyError('Kategori tagihan harus berupa iuran taruna (SPP, Sarpras, Komite, OSIS, atau Asuransi PKL).');
        return false;
      }
      if (!Number.isFinite(input.totalAmount) || input.totalAmount <= 0) {
        notifyError('Nominal tagihan harus lebih besar dari Rp 0.');
        return false;
      }
      if (!Number.isSafeInteger(input.totalAmount) || input.totalAmount > 10000000000) {
        notifyError('Nominal tagihan tidak valid.');
        return false;
      }
      if (cadet.entryYear === undefined || !Number.isInteger(cadet.entryYear) || cadet.entryYear < 2000 || cadet.entryYear > 2100) {
        notifyError(`Tahun masuk ${cadet.fullName} belum valid. Admin harus melengkapi tahun masuk di Master Data sebelum membuat tagihan.`);
        return false;
      }
      const cohortAmount = getCadetCategoryAmount(cat, cadet.entryYear);
      if (cohortAmount === 0 && cat.cohortAmounts?.[String(cadet.entryYear)] !== undefined) {
        notifyError(`Tarif ${cat.name} untuk angkatan ${cadet.entryYear} adalah Rp0. Perbarui tarif sebelum membuat tagihan.`);
        return false;
      }

      const totalAmount = Math.round(cohortAmount > 0 ? cohortAmount : input.totalAmount);
      if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0 || totalAmount > 10000000000) {
        notifyError('Nominal tarif menghasilkan tagihan yang tidak valid.');
        return false;
      }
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
      // Saldo titipan langsung dipakai untuk invoice baru (pemakaian di muka).
      const titipanApplied = applyTitipanToInvoices([newInv]);
      const appliedInv = titipanApplied.invoices[0] ?? newInv;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          const { id: _id, ...payload } = appliedInv;
          batch.set(doc(db, 'invoices', id), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          for (const alloc of titipanApplied.allocations) {
            const { id: allocId, ...allocPayload } = alloc;
            batch.set(doc(db, 'paymentAllocations', allocId), {
              ...allocPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const upd of titipanApplied.creditUpdates) {
            batch.update(doc(db, 'cadetCredits', upd.creditId), {
              balance: upd.newBalance,
              updatedAt: serverTimestamp(),
            });
          }
          const invoiceLog = await buildAuditLogEntry(
            currentUser,
            'buat_tagihan',
            'invoice',
            id,
            `Membuat tagihan ${cat.name} (${input.periodMonth}) untuk ${cadet.fullName} sebesar ${formatIDR(totalAmount)}${discountAmount > 0 ? ` (keringanan ${formatIDR(discountAmount)})` : ''}`,
            netAmount
          );
          stageAuditLog(batch, invoiceLog);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `invoices/${id}`);
        }
      } else {
        const nextInvoices = [appliedInv, ...invoices];
        if (titipanApplied.allocations.length > 0) setPaymentAllocations((prev) => [...titipanApplied.allocations, ...prev]);
        if (titipanApplied.creditUpdates.length > 0) setCadetCredits((prev) => prev.map((c) => titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance !== undefined ? { ...c, balance: (titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance ?? c.balance) } : c));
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
          const discountLog = await buildAuditLogEntry(
            currentUser,
            'keringanan_tagihan',
            'invoice',
            invoiceId,
            `Menetapkan beasiswa/keringanan ${formatIDR(discountAmount)} untuk ${inv.cadetName} (${inv.categoryName} ${inv.periodMonth}): ${discountReason || 'Reset keringanan'}`,
            discountAmount
          );
          stageAuditLog(batch, discountLog);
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
        categories.find((c) => c.type === 'pemasukan' && isCadetFeeCategory(c.id) && getCategoryBillingCycle(c) === 'bulanan' && c.active) ??
        categories.find((c) => c.type === 'pemasukan' && isCadetFeeCategory(c.id) && c.isRoutine && c.active) ??
        categories.find((c) => c.type === 'pemasukan' && isCadetFeeCategory(c.id) && c.active);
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

      // Saldo titipan langsung dipakai untuk tagihan baru.
      const titipanApplied = applyTitipanToInvoices(created);
      const appliedCreated = titipanApplied.invoices;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          for (const inv of appliedCreated) {
            const { id, ...payload } = inv;
            batch.set(doc(db, 'invoices', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const alloc of titipanApplied.allocations) {
            const { id: allocId, ...allocPayload } = alloc;
            batch.set(doc(db, 'paymentAllocations', allocId), {
              ...allocPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const upd of titipanApplied.creditUpdates) {
            batch.update(doc(db, 'cadetCredits', upd.creditId), {
              balance: upd.newBalance,
              updatedAt: serverTimestamp(),
            });
          }
          const bulkLog = await buildAuditLogEntry(
            currentUser,
            'buat_tagihan',
            'invoice',
            `bulk-${periodMonth}`,
            `Menerbitkan ${created.length} tagihan massal ${sppCat.name} periode ${periodMonth}`,
            created.length * amount
          );
          stageAuditLog(batch, bulkLog);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'invoices/bulk');
        }
      } else {
        const nextInvoices = [...appliedCreated, ...invoices];
        if (titipanApplied.allocations.length > 0) setPaymentAllocations((prev) => [...titipanApplied.allocations, ...prev]);
        if (titipanApplied.creditUpdates.length > 0) setCadetCredits((prev) => prev.map((c) => titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance !== undefined ? { ...c, balance: (titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance ?? c.balance) } : c));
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
      const legacyCadets = cadets.filter((cadet) => cadet.status === 'aktif' && (cadet.entryYear === undefined || !Number.isInteger(cadet.entryYear) || cadet.entryYear < 2000 || cadet.entryYear > 2100));
      if (legacyCadets.length > 0) {
        notifyError(`${legacyCadets.length} taruna aktif belum memiliki tahun masuk yang valid. Lengkapi di Master Data sebelum menerbitkan iuran tahunan massal.`);
        return 0;
      }
      const validCadets = cadets.map((cadet) => ({ ...cadet, entryYear: cadet.entryYear ?? 0 }));
      const drafts = buildAnnualFeeInvoiceDrafts(validCadets, categories, invoices, periodMonth);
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

      // Saldo titipan langsung dipakai untuk tagihan baru.
      const titipanApplied = applyTitipanToInvoices(created);
      const appliedCreated = titipanApplied.invoices;

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          for (const inv of appliedCreated) {
            const { id, ...payload } = inv;
            batch.set(doc(db, 'invoices', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const alloc of titipanApplied.allocations) {
            const { id: allocId, ...allocPayload } = alloc;
            batch.set(doc(db, 'paymentAllocations', allocId), {
              ...allocPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const upd of titipanApplied.creditUpdates) {
            batch.update(doc(db, 'cadetCredits', upd.creditId), {
              balance: upd.newBalance,
              updatedAt: serverTimestamp(),
            });
          }
          const annualLog = await buildAuditLogEntry(
            currentUser,
            'buat_tagihan',
            'invoice',
            `bulk-annual-${ayLabel.replace('/', '-')}`,
            `Menerbitkan ${created.length} tagihan iuran tahunan (Sarpras, Komite, OSIS) TA ${ayLabel}`,
            totalIssued
          );
          stageAuditLog(batch, annualLog);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'invoices/bulk-annual');
          return 0;
        }
      } else {
        const nextInvoices = [...appliedCreated, ...invoices];
        if (titipanApplied.allocations.length > 0) setPaymentAllocations((prev) => [...titipanApplied.allocations, ...prev]);
        if (titipanApplied.creditUpdates.length > 0) setCadetCredits((prev) => prev.map((c) => titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance !== undefined ? { ...c, balance: (titipanApplied.creditUpdates.find((u) => u.creditId === c.id)?.newBalance ?? c.balance) } : c));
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
      /** Kunci tetap untuk satu percobaan bayar; kiriman ulang tidak dobel. */
      idempotencyKey?: string;
    }): Promise<{ ok: boolean; referenceNo?: string; updatedInvoice?: Invoice; error?: string }> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_installment')) {
        const err = 'Akses ditolak: peran Anda tidak memiliki izin mencatat pembayaran iuran.';
        notifyError(err);
        return { ok: false, error: err };
      }
      if (currentUser.role === 'staf' && params.paymentMethod !== 'tunai') {
        const err = 'Staf Wakil Bendahara hanya boleh menerima tunai di loket. Transfer/QRIS dicatat Bendahara.';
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
      const payAmt = Math.round(params.amount);
      const nowIso = new Date().toISOString();
      // Idempotensi: id dokumen kas diturunkan dari kunci pembayaran, jadi klik
      // ganda atau retry tidak membuat dua penerimaan. Bila pemanggil tidak
      // mengirim kunci, kunci diturunkan dari tagihan + saldo saat ini (berubah
      // setelah pembayaran tercatat, sehingga cicilan berikutnya tetap unik).
      const idempotencyKey = (
        params.idempotencyKey?.trim() ||
        `${inv.id}-${inv.paidAmount}-${payAmt}-${params.paymentMethod}-${today}`
      )
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 100);
      const txId = `tx-${idempotencyKey || makeDocId('pay')}`;
      // Satu id log per pembayaran agar retry transaksi menulis dokumen audit
      // yang sama, bukan cabang rantai baru.
      const logId = `log-${txId}`.slice(0, 128);
      const referenceNo = nextReferenceNo(
        'KWT',
        periodMonth,
        cashflows.map((c) => c.referenceNo)
      );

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

      const integrityHash = await computeCashflowHash({
        id: txId,
        type: 'pemasukan',
        amount: payAmt,
        date: today,
        referenceNo,
        categoryId: inv.categoryId,
        fundSourceId: selectedFund?.id ?? '',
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
        hashVersion: HASH_VERSION,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Bukti cicilan disimpan di dokumen terpisah, ditulis dalam batch yang sama.
      if (mode === 'cloud' && proofStatus === 'ada_bukti' && isDataUrl(proofDataUrl)) {
        newCashflow.proofDataUrl = '';
        newCashflow.proofRefPath = proofRefPath(txId);
      }

      const fundLabel = selectedFund ? ` ke ${selectedFund.name}` : '';

      let finalReferenceNo = referenceNo;
      let finalInvoice = updatedInvoice;

      if (mode === 'cloud') {
        try {
          const { id: _id, ...txPayload } = newCashflow;
          const result = await withAuditChainLock(async () => {
            // Rantai hash dibaca sekali di dalam antrean; commit di bawah masih
            // bisa gagal, tetapi kepala baru dimajukan setelah transaksi sukses.
            if (!getAuditChainHead()) {
              setAuditChainHead(await fetchAuditChainHead());
            }
            const head = getAuditChainHead();
            const entry = await createAuditEntry({
              logId,
              actor: currentUser,
              action: 'bayar_cicilan',
              entityType: 'invoice',
              entityId: inv.id,
              summary: `${calc.newStatus === 'lunas' ? 'Pelunasan' : 'Cicilan'} ${inv.categoryName} ${inv.cadetName} sebesar ${formatIDR(payAmt)}${fundLabel} (${referenceNo})`,
              amount: payAmt,
              prevLogId: head?.id ?? '',
              prevHash: head?.hash ?? '',
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
            });

            const invoiceRef = doc(db, 'invoices', inv.id);
            const txRef = doc(db, 'cashflows', txId);
            return runTransaction(db, async (transaction) => {
              // Baca ulang tagihan di server: status & saldo yang dipakai
              // adalah versi terkini, bukan snapshot listener yang mungkin
              // tertinggal. Semua read harus selesai sebelum write.
              const freshSnap = await transaction.get(invoiceRef);
              if (!freshSnap.exists()) {
                throw new Error('Tagihan tidak ditemukan atau sudah dihapus.');
              }
              const fresh = freshSnap.data() as Invoice;
              if (
                fresh.paidAmount !== inv.paidAmount ||
                fresh.status !== inv.status ||
                fresh.totalAmount !== inv.totalAmount ||
                (fresh.discountAmount ?? 0) !== (inv.discountAmount ?? 0)
              ) {
                throw new Error(
                  'Tagihan berubah sejak dialog dibuka. Muat ulang data lalu coba lagi.'
                );
              }
              const freshCalc = applyInstallmentPayment(fresh, payAmt);
              if (!freshCalc.valid) {
                throw new Error(freshCalc.error ?? 'Pembayaran tidak valid.');
              }

              // Replay idempotensi: dokumen kas sudah ada berarti transaksi
              // sebelumnya sudah commit utuh (invoice + kas + audit).
              const existing = await transaction.get(txRef);
              if (existing.exists()) {
                const data = existing.data();
                if (data.invoiceId !== inv.id || data.amount !== payAmt) {
                  throw new Error(
                    'Kunci idempotensi bentrok dengan pembayaran lain. Muat ulang data lalu coba lagi.'
                  );
                }
                return {
                  replay: true,
                  referenceNo: String(data.referenceNo ?? referenceNo),
                  updatedInvoice: { ...fresh, id: inv.id },
                };
              }

              transaction.update(invoiceRef, {
                paidAmount: freshCalc.newPaidAmount,
                status: freshCalc.newStatus,
                notes: updatedNotes,
                updatedAt: serverTimestamp(),
              });
              transaction.set(txRef, {
                ...txPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              if (isProofRefPath(newCashflow.proofRefPath)) {
                transaction.set(doc(db, PROOF_COLLECTION, txId), {
                  ...buildProofDoc({
                    dataUrl: proofDataUrl,
                    fileName: proofFileName,
                    uploadedBy: currentUser.uid,
                  }),
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              stageAuditLog(transaction, entry);
              return {
                replay: false,
                referenceNo,
                updatedInvoice: {
                  ...fresh,
                  id: inv.id,
                  paidAmount: freshCalc.newPaidAmount,
                  status: freshCalc.newStatus,
                  notes: updatedNotes,
                  updatedAt: nowIso,
                },
              };
            }).then((committed) => {
              if (!committed.replay) {
                setAuditChainHead({ id: logId, hash: entry.integrityHash });
              }
              return committed;
            });
          });
          finalReferenceNo = result.referenceNo;
          finalInvoice = result.updatedInvoice;
        } catch (err) {
          // Transaksi atomik: tagihan, kas, bukti, dan audit commit bersama.
          // Error dikembalikan ke dialog supaya pengguna melihat alasannya.
          const detail = err instanceof Error ? err.message : String(err);
          console.error('Firestore Error: ', detail);
          const message = `Gagal menyimpan pembayaran: ${detail}`;
          notifyError(message);
          return { ok: false, error: message };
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

      const finalRemaining = getInvoiceRemaining(finalInvoice);
      notify(
        `Pembayaran ${formatIDR(payAmt)} untuk ${inv.cadetName} berhasil dicatat${fundLabel} (${finalInvoice.status === 'lunas' ? 'LUNAS' : `Sisa ${formatIDR(finalRemaining)}`}).`
      );
      return { ok: true, referenceNo: finalReferenceNo, updatedInvoice: finalInvoice };
    },
    [currentUser, invoices, cashflows, fundSources, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
  );

  /**
   * Pembayaran Multi-Tagihan & Di Muka (Model B + saldo titipan).
   *
   * Satu kas masuk tunai/transfer dipecah FIFO ke invoice belum-lunas
   * (semua pos yang dipilih, tertua dulu). Sisa yang tidak habis menjadi
   * saldo titipan pada pos pertama terpilih. Alokasi per invoice disimpan
   * di koleksi paymentAllocations; saldo titipan di cadetCredits.
   */
  const recordMultiPayment = useCallback(
    async (params: {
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
    }): Promise<{ ok: boolean; referenceNo?: string; titipanAmount?: number; allocatedCount?: number; error?: string }> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_installment')) {
        const err = 'Akses ditolak: peran Anda tidak memiliki izin mencatat pembayaran iuran.';
        notifyError(err);
        return { ok: false, error: err };
      }
      if (currentUser.role === 'staf' && params.paymentMethod !== 'tunai') {
        const err = 'Staf Wakil Bendahara hanya boleh menerima tunai di loket (multi lump sum tunai). Transfer/QRIS dicatat Bendahara.';
        notifyError(err);
        return { ok: false, error: err };
      }
      const cadet = cadets.find((c) => c.id === params.cadetId);
      if (!cadet) return { ok: false, error: 'Taruna tidak ditemukan.' };
      const categoryIds = [...new Set(params.categoryIds.map((c) => c.trim()).filter(Boolean))];
      if (categoryIds.length === 0) return { ok: false, error: 'Pilih minimal satu pos iuran.' };
      for (const catId of categoryIds) {
        const cat = categories.find((c) => c.id === catId);
        if (!cat || !isCadetFeeCategory(catId)) return { ok: false, error: `Kategori ${catId} bukan pos iuran taruna.` };
      }
      const totalAmt = Math.round(Number(params.amount) || 0);
      const plan = planMultiPayment({ invoices, cadetId: cadet.id, categoryIds, totalAmount: totalAmt });
      if (!plan.valid) {
        notifyError(plan.error ?? 'Rencana pembayaran tidak valid.');
        return { ok: false, error: plan.error };
      }
      const cadetInvoices = invoices.filter((i) => i.cadetId === cadet.id);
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
      const nowIso = new Date().toISOString();
      const idempotencyKey = (
        params.idempotencyKey?.trim() ||
        `multi-${cadet.id}-${totalAmt}-${params.paymentMethod}-${today}-${categoryIds.join('_')}`
      )
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 100);
      const txId = `tx-${idempotencyKey || makeDocId('pay')}`;
      const logId = `log-${txId}`.slice(0, 128);
      const referenceNo = nextReferenceNo(
        'KWT',
        periodMonth,
        cashflows.map((c) => c.referenceNo)
      );
      const primaryCategoryId = plan.titipanCategoryId || categoryIds[0];
      const primaryCategory = categories.find((c) => c.id === primaryCategoryId);
      const primaryInvoiceId = plan.allocations[0]?.invoiceId ?? '';
      const allocationSummary = plan.allocations
        .map((a) => `${a.categoryName} ${a.periodMonth} ${formatIDR(a.amount)}`)
        .join('; ');
      const description = (`Pembayaran Multi ${primaryCategory?.name ?? categoryIds.join(', ')} — ${cadet.fullName} (${cadet.className}) — ${plan.allocations.length} tagihan${plan.titipanAmount > 0 ? ` + titipan ${formatIDR(plan.titipanAmount)}` : ''}`).slice(0, 240);

      const resolvedFundId =
        params.fundSourceId ||
        (params.paymentMethod === 'tunai'
          ? fundSources.find((f) => f.active && f.kind === 'kas_tunai')?.id ||
            suggestFundSourceForCategory(primaryCategoryId, fundSources)
          : suggestFundSourceForCategory(primaryCategoryId, fundSources));
      const selectedFund = fundSources.find((f) => f.id === resolvedFundId);
      const fundLabel = selectedFund ? ` ke ${selectedFund.name}` : '';

      const updatedInvoiceById = new Map<string, Invoice>();
      for (const alloc of plan.allocations) {
        const inv = cadetInvoices.find((i) => i.id === alloc.invoiceId);
        if (!inv) continue;
        const calc = applyInstallmentPayment(inv, alloc.amount);
        if (!calc.valid) continue;
        updatedInvoiceById.set(inv.id, {
          ...inv,
          paidAmount: calc.newPaidAmount,
          status: calc.newStatus,
          notes: (`Pembayaran multi ${formatIDR(alloc.amount)} (${params.paymentMethod.toUpperCase()}) tgl ${today} — ${params.notes?.trim() ?? ''}`).slice(0, 300),
          updatedAt: nowIso,
        });
      }
      const nextCredits = new Map(cadetCredits.map((c) => [c.id, c]));
      if (plan.titipanAmount > 0) {
        const creditId = `${cadet.id}__${primaryCategoryId}`;
        const existingCredit = nextCredits.get(creditId);
        nextCredits.set(creditId, {
          id: creditId,
          cadetId: cadet.id,
          categoryId: primaryCategoryId,
          balance: (existingCredit?.balance ?? 0) + plan.titipanAmount,
          schoolId: SCHOOL_ID,
          createdBy: existingCredit?.createdBy ?? currentUser.uid,
          createdAt: existingCredit?.createdAt ?? nowIso,
          updatedAt: nowIso,
        });
      }
      const newAllocations: PaymentAllocation[] = plan.allocations.map((alloc) => ({
        id: `${txId}__${alloc.invoiceId}`.slice(0, 128),
        cashflowId: txId,
        invoiceId: alloc.invoiceId,
        cadetId: cadet.id,
        categoryId: alloc.categoryId,
        periodMonth: alloc.periodMonth,
        amount: alloc.amount,
        source: 'tunai',
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));

      const integrityHash = await computeCashflowHash({
        id: txId,
        type: 'pemasukan',
        amount: totalAmt,
        date: today,
        referenceNo,
        categoryId: primaryCategoryId,
        fundSourceId: selectedFund?.id ?? '',
      });
      const newCashflow: Cashflow = {
        id: txId,
        type: 'pemasukan',
        categoryId: primaryCategoryId,
        categoryName: primaryCategory?.name ?? primaryCategoryId,
        amount: totalAmt,
        date: today,
        periodMonth,
        description,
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
        invoiceId: primaryInvoiceId,
        cadetId: cadet.id,
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        hashVersion: HASH_VERSION,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (mode === 'cloud' && proofStatus === 'ada_bukti' && isDataUrl(proofDataUrl)) {
        newCashflow.proofDataUrl = '';
        newCashflow.proofRefPath = proofRefPath(txId);
      }

      if (mode === 'cloud') {
        try {
          const { id: _id, ...txPayload } = newCashflow;
          const result = await withAuditChainLock(async () => {
            if (!getAuditChainHead()) {
              setAuditChainHead(await fetchAuditChainHead());
            }
            const head = getAuditChainHead();
            const entry = await createAuditEntry({
              logId,
              actor: currentUser,
              action: 'bayar_multi',
              entityType: 'cashflow',
              entityId: txId,
              summary: (`Pembayaran multi ${formatIDR(totalAmt)} untuk ${cadet.fullName}${fundLabel} (${referenceNo}) — dialokasikan ke ${plan.allocations.length} tagihan${plan.titipanAmount > 0 ? ` + titipan ${formatIDR(plan.titipanAmount)} (${primaryCategory?.name ?? ''})` : ''}${allocationSummary ? `: ${allocationSummary}` : ''}`).slice(0, 500),
              amount: totalAmt,
              prevLogId: head?.id ?? '',
              prevHash: head?.hash ?? '',
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
            });
            const txRef = doc(db, 'cashflows', txId);
            const creditRef = doc(db, 'cadetCredits', `${cadet.id}__${primaryCategoryId}`);
            return runTransaction(db, async (transaction) => {
              // Fase baca SEMPURNA dulu: Firestore mewajibkan semua read
              // selesai sebelum write pertama. Snapshot segar invoice &
              // saldo titipan dikumpulkan, divalidasi, lalu tulis (fase tulis).
              const existing = await transaction.get(txRef);
              if (existing.exists()) {
                const data = existing.data();
                if (data.cadetId !== cadet.id || data.amount !== totalAmt) {
                  throw new Error('Kunci idempotensi bentrok dengan pembayaran lain. Muat ulang data lalu coba lagi.');
                }
                return { replay: true, referenceNo: String(data.referenceNo ?? referenceNo) };
              }
              const freshById = new Map();
              for (const alloc of plan.allocations) {
                const snap = await transaction.get(doc(db, 'invoices', alloc.invoiceId));
                if (!snap.exists()) throw new Error(`Tagihan ${alloc.invoiceId} tidak ditemukan.`);
                const fresh = snap.data() as Invoice;
                const snapshot = cadetInvoices.find((i) => i.id === alloc.invoiceId);
                if (
                  snapshot &&
                  (fresh.paidAmount !== snapshot.paidAmount ||
                    fresh.status !== snapshot.status ||
                    fresh.totalAmount !== snapshot.totalAmount ||
                    (fresh.discountAmount ?? 0) !== (snapshot.discountAmount ?? 0))
                ) {
                  throw new Error('Ada tagihan yang berubah sejak rencana dibuat. Muat ulang data lalu coba lagi.');
                }
                const freshCalc = applyInstallmentPayment(fresh, alloc.amount);
                if (!freshCalc.valid) throw new Error(freshCalc.error ?? 'Alokasi tidak valid.');
                freshById.set(alloc.invoiceId, freshCalc);
              }
              const creditSnap = plan.titipanAmount > 0 ? await transaction.get(creditRef) : null;
              const baseBalance = creditSnap && creditSnap.exists() ? Number(creditSnap.data().balance ?? 0) : 0;
              // Fase tulis: tanpa read lagi sampai commit.
              for (const alloc of plan.allocations) {
                const freshCalc = freshById.get(alloc.invoiceId);
                if (!freshCalc) throw new Error(`Tagihan ${alloc.invoiceId} tidak ditemukan.`);
                transaction.update(doc(db, 'invoices', alloc.invoiceId), {
                  paidAmount: freshCalc.newPaidAmount,
                  status: freshCalc.newStatus,
                  notes: (`Pembayaran multi ${formatIDR(alloc.amount)} (${params.paymentMethod.toUpperCase()}) tgl ${today} — ${params.notes?.trim() ?? ''}`).slice(0, 300),
                  updatedAt: serverTimestamp(),
                });
              }
              for (const alloc of newAllocations) {
                const { id: allocId, ...allocPayload } = alloc;
                transaction.set(doc(db, 'paymentAllocations', allocId), {
                  ...allocPayload,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              if (plan.titipanAmount > 0 && creditSnap) {
                if (creditSnap.exists()) {
                  transaction.update(creditRef, {
                    balance: baseBalance + plan.titipanAmount,
                    updatedAt: serverTimestamp(),
                  });
                } else {
                  transaction.set(creditRef, {
                    cadetId: cadet.id,
                    categoryId: primaryCategoryId,
                    balance: plan.titipanAmount,
                    schoolId: SCHOOL_ID,
                    createdBy: currentUser.uid,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }
              }
              transaction.set(txRef, {
                ...txPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              if (isProofRefPath(newCashflow.proofRefPath)) {
                transaction.set(doc(db, PROOF_COLLECTION, txId), {
                  ...buildProofDoc({
                    dataUrl: proofDataUrl,
                    fileName: proofFileName,
                    uploadedBy: currentUser.uid,
                  }),
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              stageAuditLog(transaction, entry);
              return { replay: false, referenceNo };
            }).then((committed) => {
              if (!committed.replay) {
                setAuditChainHead({ id: logId, hash: entry.integrityHash });
              }
              return committed;
            });
          });
          void result;
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          console.error('Firestore Error: ', detail);
          const message = `Gagal menyimpan pembayaran multi: ${detail}`;
          notifyError(message);
          return { ok: false, error: message };
        }
      } else {
        const nextInvoices = invoices.map((i) => updatedInvoiceById.get(i.id) ?? i);
        const nextCashflows = [newCashflow, ...cashflows];
        const nextAllocations = [...newAllocations, ...paymentAllocations];
        const nextCreditsList = [...nextCredits.values()];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'bayar_multi',
          'cashflow',
          txId,
          (`Pembayaran multi ${formatIDR(totalAmt)} untuk ${cadet.fullName}${fundLabel} (${referenceNo}) — ${plan.allocations.length} tagihan${plan.titipanAmount > 0 ? ` + titipan ${formatIDR(plan.titipanAmount)}` : ''}`).slice(0, 500),
          totalAmt
        );
        setInvoices(nextInvoices);
        setCashflows(nextCashflows);
        setPaymentAllocations(nextAllocations);
        setCadetCredits(nextCreditsList);
        setAuditLogs(nextLogs);
        persistDemo({ invoices: nextInvoices, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(
        `Pembayaran multi ${formatIDR(totalAmt)} untuk ${cadet.fullName} berhasil dicatat${fundLabel}: ${plan.allocations.length} tagihan dilunasi${plan.titipanAmount > 0 ? `, titipan ${formatIDR(plan.titipanAmount)} masuk saldo` : ''}.`
      );
      return { ok: true, referenceNo, titipanAmount: plan.titipanAmount, allocatedCount: plan.allocations.length };
    },
    [currentUser, cadets, categories, invoices, cadetCredits, cashflows, fundSources, mode, auditLogs, paymentAllocations, appendDemoAudit, persistDemo, notify, notifyError]
  );

  /**
   * Refund Saldo Titipan (uang titipan kembali ke wali).
   * Mengurangi cadetCredits via satu cashflow PENGELUARAN — saldo kas dan
   * bank tetap reconciliable. Semua tulis atomik dalam satu transaksi.
   */
  const recordTitipanRefund = useCallback(
    async (params: {
      cadetId: string;
      categoryId: string;
      amount: number;
      paymentMethod: PaymentMethod;
      fundSourceId?: string;
      notes?: string;
      idempotencyKey?: string;
    }): Promise<{ ok: boolean; referenceNo?: string; newBalance?: number; error?: string }> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        const err = 'Akses ditolak: peran Anda tidak memiliki izin pengeluaran kas.';
        notifyError(err);
        return { ok: false, error: err };
      }
      const cadet = cadets.find((c) => c.id === params.cadetId);
      const cat = categories.find((c) => c.id === params.categoryId);
      if (!cadet || !cat) return { ok: false, error: 'Taruna atau kategori tidak ditemukan.' };
      if (!isCadetFeeCategory(params.categoryId)) return { ok: false, error: 'Saldo titipan hanya untuk pos iuran taruna.' };
      const creditId = `${cadet.id}__${params.categoryId}`;
      const credit = cadetCredits.find((c) => c.id === creditId);
      const balance = credit?.balance ?? 0;
      const amount = Math.round(Number(params.amount) || 0);
      const check = validateTitipanRefund(balance, amount);
      if (!check.valid) {
        notifyError(check.error ?? 'Nominal refund tidak valid.');
        return { ok: false, error: check.error };
      }
      const notes = (params.notes ?? '').trim();
      if (notes.length < 3) {
        const err = 'Keterangan refund wajib diisi (minimal 3 karakter).';
        notifyError(err);
        return { ok: false, error: err };
      }
      const today = getTodayISO();
      const periodMonth = today.slice(0, 7);
      const nowIso = new Date().toISOString();
      const idempotencyKey = (
        params.idempotencyKey?.trim() ||
        `refund-${cadet.id}-${params.categoryId}-${amount}-${today}-${notes.slice(0, 40)}`
      )
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 100);
      const txId = `tx-${idempotencyKey || makeDocId('refund')}`;
      const logId = `log-${txId}`.slice(0, 128);
      const referenceNo = nextReferenceNo(
        'KWT',
        periodMonth,
        cashflows.map((c) => c.referenceNo)
      );
      const resolvedFundId =
        params.fundSourceId ||
        (params.paymentMethod === 'tunai'
          ? fundSources.find((f) => f.active && f.kind === 'kas_tunai')?.id ||
            suggestFundSourceForCategory(params.categoryId, fundSources)
          : suggestFundSourceForCategory(params.categoryId, fundSources));
      const selectedFund = fundSources.find((f) => f.id === resolvedFundId);
      const fundLabel = selectedFund ? ` dari ${selectedFund.name}` : '';
      const newBalance = balance - amount;

      const integrityHash = await computeCashflowHash({
        id: txId,
        type: 'pengeluaran',
        amount,
        date: today,
        referenceNo,
        categoryId: params.categoryId,
        fundSourceId: selectedFund?.id ?? '',
      });
      const newCashflow: Cashflow = {
        id: txId,
        type: 'pengeluaran',
        categoryId: params.categoryId,
        categoryName: 'Pengembalian Saldo Titipan',
        amount,
        date: today,
        periodMonth,
        description: (`Refund Saldo Titipan ${cat.name} — ${cadet.fullName} (${cadet.className}) — ${notes}`).slice(0, 240),
        referenceNo,
        paymentMethod: params.paymentMethod,
        fundSourceId: selectedFund?.id ?? '',
        fundSourceName: selectedFund?.name ?? '',
        proofStatus: 'tanpa_bukti',
        proofReason: 'Pengembalian titipan kepada wali murid (kuitansi refund terbit sistem)',
        bankReconciled: false,
        bankStatementRef: '',
        bankReconciledAt: '',
        bankReconciledBy: '',
        invoiceId: '',
        cadetId: cadet.id,
        recordedBy: currentUser.uid,
        recordedByName: currentUser.displayName,
        integrityHash,
        hashVersion: HASH_VERSION,
        schoolId: SCHOOL_ID,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'cloud') {
        try {
          const { id: _id, ...txPayload } = newCashflow;
          const result = await withAuditChainLock(async () => {
            if (!getAuditChainHead()) {
              setAuditChainHead(await fetchAuditChainHead());
            }
            const head = getAuditChainHead();
            const entry = await createAuditEntry({
              logId,
              actor: currentUser,
              action: 'refund_titipan',
              entityType: 'cashflow',
              entityId: txId,
              summary: `Refund titipan ${cat.name} ${cadet.fullName} sebesar ${formatIDR(amount)}${fundLabel} (${referenceNo}) — sisa ${formatIDR(newBalance)}. ${notes}`.slice(0, 500),
              amount,
              prevLogId: head?.id ?? '',
              prevHash: head?.hash ?? '',
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
            });
            const txRef = doc(db, 'cashflows', txId);
            const creditRef = doc(db, 'cadetCredits', creditId);
            return runTransaction(db, async (transaction) => {
              const existing = await transaction.get(txRef);
              if (existing.exists()) {
                const data = existing.data();
                if (data.cadetId !== cadet.id || data.amount !== amount || data.type !== 'pengeluaran') {
                  throw new Error('Kunci idempotensi bentrok dengan transaksi lain. Muat ulang data lalu coba lagi.');
                }
                return { replay: true, referenceNo: String(data.referenceNo ?? referenceNo), newBalance };
              }
              const creditSnap = await transaction.get(creditRef);
              if (!creditSnap.exists()) {
                throw new Error('Saldo titipan tidak ditemukan. Muat ulang data lalu coba lagi.');
              }
              const freshBalance = Number(creditSnap.data().balance ?? 0);
              const freshCheck = validateTitipanRefund(freshBalance, amount);
              if (!freshCheck.valid) {
                throw new Error(freshCheck.error ?? 'Saldo titipan berubah. Muat ulang data lalu coba lagi.');
              }
              transaction.update(creditRef, {
                balance: freshBalance - amount,
                updatedAt: serverTimestamp(),
              });
              transaction.set(txRef, {
                ...txPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              stageAuditLog(transaction, entry);
              return { replay: false, referenceNo, newBalance: freshBalance - amount };
            }).then((committed) => {
              if (!committed.replay) {
                setAuditChainHead({ id: logId, hash: entry.integrityHash });
              }
              return committed;
            });
          });
          void result;
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          console.error('Firestore Error: ', detail);
          const message = `Gagal menyimpan refund titipan: ${detail}`;
          notifyError(message);
          return { ok: false, error: message };
        }
      } else {
        const nextCredits = cadetCredits.map((c) =>
          c.id === creditId ? { ...c, balance: newBalance, updatedAt: nowIso } : c
        );
        const nextCashflows = [newCashflow, ...cashflows];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'refund_titipan',
          'cashflow',
          txId,
          `Refund titipan ${cat.name} ${cadet.fullName} sebesar ${formatIDR(amount)}${fundLabel} (${referenceNo}) — sisa ${formatIDR(newBalance)}. ${notes}`,
          amount
        );
        setCadetCredits(nextCredits);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(
        `Refund titipan ${formatIDR(amount)} untuk ${cadet.fullName} (${cat.name}) berhasil dicatat${fundLabel}. Sisa titipan: ${formatIDR(newBalance)}.`
      );
      return { ok: true, referenceNo, newBalance };
    },
    [currentUser, cadets, categories, cadetCredits, cashflows, fundSources, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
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
          const waLog = await buildAuditLogEntry(
            currentUser,
            'kirim_wa',
            'invoice',
            inv.id,
            `Mengirim pengingat tagihan WhatsApp ke ${recipientName} untuk ${inv.cadetName} (sisa ${formatIDR(remaining)})`,
            remaining
          );
          stageAuditLog(batch, waLog);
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
      const amount = Math.min(10_000_000_000, Math.max(0, Math.round(input.allocatedAmount)));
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
          const budgetLog = await buildAuditLogEntry(
            currentUser,
            'ubah_anggaran',
            'budget',
            id,
            `${existing ? 'Memperbarui' : 'Menetapkan'} pagu anggaran ${cat.name} (${input.periodMonth}) menjadi ${formatIDR(amount)}`,
            amount
          );
          stageAuditLog(batch, budgetLog);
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
          const inviteLog = await buildAuditLogEntry(
            currentUser,
            'buat_akun',
            'staffInvite',
            inviteId,
            `Membuat akun baru untuk ${displayName} (${email}) dengan peran ${input.role}`,
            0
          );
          stageAuditLog(batch, inviteLog);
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
      notify(`Akun baru untuk ${displayName} (${email}) berhasil dibuat. Saat masuk dengan Google, peran ${input.role.toUpperCase()} akan langsung aktif.`);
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
          const entry = await buildAuditLogEntry(
            currentUser,
            'buat_akun',
            'staffInvite',
            inviteId,
            `Membatalkan akun pra-registrasi ${target.displayName} (${target.email})`,
            0
          );
          const batch = writeBatch(db);
          batch.delete(doc(db, 'staffInvites', inviteId));
          stageAuditLog(batch, entry);
          await batch.commit();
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
          const roleLog = await buildAuditLogEntry(
            currentUser,
            'ubah_peran',
            'user',
            targetUid,
            `Mengubah peran ${target.displayName} (${target.email}) menjadi ${role} (${active ? 'Aktif' : 'Nonaktif'})`,
            0
          );
          stageAuditLog(batch, roleLog);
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
      // Diisi ulang dengan jangkar + digest saat periode berpindah ke `closed`,
      // baik di jalur cloud maupun demo, agar nilai yang dikembalikan ke UI
      // sudah membawa sidik yang sama dengan yang tersimpan.
      let finalRecord: MonthlyClosing;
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
          const isClosingNow = record.status === 'closed';
          const amount = Math.abs(cashVariance) + Math.abs(bankVariance);

          // Opsi 2: jangkar rantai + sidik isi harus diketahui SEBELUM dokumen
          // closing ditulis, karena keduanya disimpan di dalam dokumen closing
          // itu sendiri. Satu lock menjamin head tidak berubah di tengah jalan.
          const staged = await withAuditChainLock(async () => {
            if (!getAuditChainHead()) {
              setAuditChainHead(await fetchAuditChainHead());
            }
            const head = getAuditChainHead();
            const anchorId = head?.id ?? '';
            const anchorHash = head?.hash ?? '';

            // Digest hanya dihitung sekali, saat periode berpindah ke `closed`.
            // Draft tidak punya digest agar bisa terus diubah tanpa alarm palsu.
            const digest = isClosingNow
              ? await computeClosingDigest({
                  ...record,
                  auditChainHeadId: anchorId,
                  auditChainHeadHash: anchorHash,
                })
              : '';

            const summary =
              `${isClosingNow ? 'Menutup buku resmi' : 'Menyimpan draft rekonsiliasi'} periode ${record.periodMonth} ` +
              `(Selisih kas: ${formatIDR(cashVariance)}, bank: ${formatIDR(bankVariance)})` +
              (isClosingNow ? ` | Sidik isi: ${digest}` : '');

            const entry = await createAuditEntry({
              logId: makeDocId('log'),
              actor: currentUser,
              action: 'tutup_buku',
              entityType: 'monthlyClosing',
              entityId: id,
              summary,
              amount,
              prevLogId: anchorId,
              prevHash: anchorHash,
              schoolId: SCHOOL_ID,
              createdAt: serverTimestamp(),
            });
            // Majukan kepala secara optimistis; reporter mereset bila commit gagal.
            setAuditChainHead({ id: entry.logId, hash: entry.integrityHash });
            return { entry, anchorId, anchorHash, digest };
          });

          const closingFields: Record<string, unknown> = {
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
          };
          if (isClosingNow) {
            closingFields.auditChainHeadId = staged.anchorId;
            closingFields.auditChainHeadHash = staged.anchorHash;
            closingFields.contentDigest = staged.digest;
            finalRecord = {
              ...record,
              auditChainHeadId: staged.anchorId,
              auditChainHeadHash: staged.anchorHash,
              contentDigest: staged.digest,
            };
          } else {
            finalRecord = record;
          }

          const batch = writeBatch(db);
          if (existing) {
            batch.update(doc(db, 'monthlyClosings', id), closingFields);
          } else {
            batch.set(doc(db, 'monthlyClosings', id), {
              ...closingFields,
              periodMonth: record.periodMonth,
              schoolId: SCHOOL_ID,
              createdBy: record.createdBy,
              createdAt: serverTimestamp(),
            });
          }
          stageAuditLog(batch, {
            logId: staged.entry.logId,
            data: staged.entry.data,
            prevLogId: staged.anchorId,
            prevHash: staged.anchorHash,
          });
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `monthlyClosings/${id}`);
        }
      } else {
        // Mode demo memakai kepala rantai dari log yang sudah dimuat, sama
        // seperti jalur cloud, agar PDF berita acara juga membawa jangkar.
        const demoHead = headOf(auditLogs);
        const demoAnchorId = demoHead?.id ?? '';
        const demoAnchorHash = demoHead?.hash ?? '';
        const isClosingNow = record.status === 'closed';
        const demoDigest = isClosingNow
          ? await computeClosingDigest({
              ...record,
              auditChainHeadId: demoAnchorId,
              auditChainHeadHash: demoAnchorHash,
            })
          : '';
        finalRecord = isClosingNow
          ? {
              ...record,
              auditChainHeadId: demoAnchorId,
              auditChainHeadHash: demoAnchorHash,
              contentDigest: demoDigest,
            }
          : record;
        const nextClosings = existing
          ? monthlyClosings.map((c) => (c.id === id ? finalRecord : c))
          : [finalRecord, ...monthlyClosings];
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'tutup_buku',
          'monthlyClosing',
          id,
          `${isClosingNow ? 'Menutup buku resmi' : 'Menyimpan draft rekonsiliasi'} periode ${record.periodMonth} (Selisih kas: ${formatIDR(cashVariance)}, bank: ${formatIDR(bankVariance)})${isClosingNow ? ` | Sidik isi: ${demoDigest}` : ''}`,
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
      return finalRecord;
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
      const referenceNo = nextReferenceNo(
        'PJR',
        periodMonth,
        cashflows.map((c) => c.referenceNo)
      );
      const nowIso = new Date().toISOString();
      const integrityHash = await computeCashflowHash({
        id: txId,
        type: 'pengeluaran',
        amount: advanceAmount,
        date: input.disbursementDate,
        referenceNo,
        categoryId: cat.id,
        fundSourceId: fund?.id ?? '',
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
        hashVersion: HASH_VERSION,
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
          const advanceLog = await buildAuditLogEntry(
            currentUser,
            'kelola_panjar',
            'cashAdvance',
            advId,
            `Mencairkan panjar "${activityName}" (PJ: ${recipientName}) sebesar ${formatIDR(advanceAmount)} — Status: Belum Dipertanggungjawabkan`,
            advanceAmount
          );
          stageAuditLog(batch, advanceLog);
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
        const refNo = nextReferenceNo(
          'LPJ',
          periodMonth,
          cashflows.map((c) => c.referenceNo)
        );
        const hash = await computeCashflowHash({
          id: txId,
          type: isReturn ? 'pemasukan' : 'pengeluaran',
          amount: adjAmount,
          date: settlementDate,
          referenceNo: refNo,
          categoryId: adv.categoryId,
          fundSourceId: adv.fundSourceId,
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
          hashVersion: HASH_VERSION,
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
          const settlementLog = await buildAuditLogEntry(
            currentUser,
            'kelola_panjar',
            'cashAdvance',
            advanceId,
            summaryText,
            realizedAmount
          );
          stageAuditLog(batch, settlementLog);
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
          const deadlineLog = await buildAuditLogEntry(
            currentUser,
            'kelola_tenggat',
            'calendarDeadline',
            id,
            `Menambahkan agenda tenggat "${title}" (JT: ${input.dueDate})`,
            0
          );
          stageAuditLog(batch, deadlineLog);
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

      const summaryText = `Menandai tenggat ${target.title} ${nextCompleted ? 'selesai' : 'belum selesai'}`;

      if (mode === 'cloud') {
        try {
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_tenggat',
            'calendarDeadline',
            deadlineId,
            summaryText,
            0
          );
          const batch = writeBatch(db);
          batch.update(doc(db, 'calendarDeadlines', deadlineId), {
            completed: nextCompleted,
            completedAt,
            updatedAt: serverTimestamp(),
          });
          stageAuditLog(batch, entry);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `calendarDeadlines/${deadlineId}`);
        }
      } else {
        const nextDeadlines = calendarDeadlines.map((d) =>
          d.id === deadlineId
            ? { ...d, completed: nextCompleted, completedAt, updatedAt: new Date().toISOString() }
            : d
        );
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_tenggat',
          'calendarDeadline',
          deadlineId,
          summaryText,
          0
        );
        setCalendarDeadlines(nextDeadlines);
        setAuditLogs(nextLogs);
        persistDemo({ calendarDeadlines: nextDeadlines, auditLogs: nextLogs });
      }
      notify(`Tenggat "${target.title}" ditandai ${nextCompleted ? 'SELESAI' : 'BELUM SELESAI'}.`);
      return true;
    },
    [currentUser, calendarDeadlines, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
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
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_tenggat',
            'calendarDeadline',
            deadlineId,
            `Menghapus tenggat ${target.title} (${target.category})`,
            0
          );
          const batch = writeBatch(db);
          batch.delete(doc(db, 'calendarDeadlines', deadlineId));
          stageAuditLog(batch, entry);
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `calendarDeadlines/${deadlineId}`);
        }
      } else {
        const nextDeadlines = calendarDeadlines.filter((d) => d.id !== deadlineId);
        // Sebelumnya jalur demo pun tidak menulis audit di sini — sekarang disamakan.
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'kelola_tenggat',
          'calendarDeadline',
          deadlineId,
          `Menghapus tenggat ${target.title} (${target.category})`,
          0
        );
        setCalendarDeadlines(nextDeadlines);
        setAuditLogs(nextLogs);
        persistDemo({ calendarDeadlines: nextDeadlines, auditLogs: nextLogs });
      }
      notify(`Tenggat "${target.title}" dihapus.`);
      return true;
    },
    [currentUser, calendarDeadlines, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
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
        // Bila pengguna menyimpan ulang tanpa mengganti gambar, rujukan bukti
        // yang sudah tersimpan dipakai sebagai dasar validasi.
        proofDataUrl: input.proofDataUrl || target.proofRefPath || target.proofDataUrl,
        proofReason: input.proofReason,
      });
      if (!proofCheck.valid) {
        notifyError(proofCheck.error ?? 'Lampiran bukti tidak valid.');
        return false;
      }

      const proofInputUrl = input.proofDataUrl.trim();
      // Bukti baru (data URL dari form) disimpan ke dokumen terpisah. Kalau
      // pengguna hanya menyimpan ulang tanpa mengganti gambar, rujukan lama
      // dipertahankan supaya tidak perlu menulis ulang.
      const storeProofInCloud =
        mode === 'cloud' && input.proofStatus === 'ada_bukti' && isDataUrl(proofInputUrl);
      const keepExistingRef =
        input.proofStatus === 'ada_bukti' && !storeProofInCloud && isProofRefPath(target.proofRefPath);

      const proofDataUrl =
        input.proofStatus === 'ada_bukti' && !storeProofInCloud ? proofInputUrl : '';
      const proofFileName = input.proofStatus === 'ada_bukti' ? input.proofFileName.trim().slice(0, 120) : '';
      const proofReason = input.proofStatus === 'tanpa_bukti' ? input.proofReason.trim().slice(0, 200) : '';
      const proofRefPathValue = storeProofInCloud
        ? proofRefPath(txId)
        : keepExistingRef
          ? (target.proofRefPath ?? '')
          : '';
      const dropExistingProof =
        mode === 'cloud' && input.proofStatus !== 'ada_bukti' && isProofRefPath(target.proofRefPath);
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
            proofRefPath: proofRefPathValue,
            proofFileName,
            proofReason,
            updatedAt: serverTimestamp(),
          });
          if (storeProofInCloud) {
            batch.set(doc(db, PROOF_COLLECTION, txId), {
              ...buildProofDoc({
                dataUrl: proofInputUrl,
                fileName: proofFileName,
                uploadedBy: currentUser.uid,
              }),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else if (dropExistingProof) {
            batch.delete(doc(db, PROOF_COLLECTION, txId));
          }
          const proofLog = await buildAuditLogEntry(
            currentUser,
            'unggah_bukti',
            'cashflow',
            txId,
            summaryText,
            target.amount
          );
          stageAuditLog(batch, proofLog);
          await batch.commit();
        } catch (err) {
          // Batch atomik: dokumen transaksi dan dokumen bukti tersimpan
          // atau gagal bersama-sama, tidak ada keadaan setengah jadi.
          handleFirestoreError(err, OperationType.UPDATE, `cashflows/${txId}`);
        }
      } else {
        const nextCashflows = cashflows.map((t) =>
          t.id === txId
            ? { ...t, proofStatus: input.proofStatus, proofDataUrl, proofRefPath: '', proofFileName, proofReason, updatedAt: nowIso }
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
        const linkedStatement = bankStatements.find((s) => s.matchedCashflowId === txId);
        if (linkedStatement) {
          const matchCheck = canMatchBankStatement(linkedStatement, target);
          if (!matchCheck.ok) {
            notifyError(matchCheck.error ?? 'Mutasi bank dan transaksi tidak dapat dicocokkan.');
            return false;
          }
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
          const reconLog = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'cashflow',
            txId,
            summaryText,
            target.amount
          );
          stageAuditLog(batch, reconLog);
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
          const importLog = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'bankStatement',
            created[0].id,
            summaryText,
            totalNominal
          );
          stageAuditLog(batch, importLog);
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
      const matchCheck = canMatchBankStatement(stmt, tx);
      if (!matchCheck.ok) {
        notifyError(matchCheck.error ?? 'Mutasi bank dan transaksi tidak dapat dicocokkan.');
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
          const matchLog = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'bankStatement',
            statementId,
            summaryText,
            stmt.amount
          );
          stageAuditLog(batch, matchLog);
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

  const matchAllBankSuggestions = useCallback(
    async (pairs: Array<{ statementId: string; cashflowId: string }>): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'record_cashflow')) {
        notifyError('Hanya Bendahara Sekolah yang berwenang mencocokkan mutasi rekening koran.');
        return 0;
      }
      const validated: Array<{ stmt: BankStatementMutation; tx: Cashflow }> = [];
      const seenStatements = new Set<string>();
      const seenCashflows = new Set<string>();
      for (const pair of pairs) {
        const stmt = bankStatements.find((s) => s.id === pair.statementId);
        const tx = cashflows.find((t) => t.id === pair.cashflowId);
        if (!stmt || !tx) {
          notifyError('Data mutasi rekening koran atau transaksi buku bank tidak ditemukan.');
          return 0;
        }
        if (seenStatements.has(stmt.id) || seenCashflows.has(tx.id)) {
          notifyError('Saran pencocokan berisi mutasi atau transaksi yang sama lebih dari sekali.');
          return 0;
        }
        const proof = canVerifyBankTransfer(tx);
        if (!proof.ok) {
          notifyError(
            proof.error ??
              'Bukti transfer wajib dilampirkan terlebih dahulu sebelum pencocokan rekening koran.'
          );
          return 0;
        }
        const matchCheck = canMatchBankStatement(stmt, tx);
        if (!matchCheck.ok) {
          notifyError(matchCheck.error ?? 'Mutasi bank dan transaksi tidak dapat dicocokkan.');
          return 0;
        }
        seenStatements.add(stmt.id);
        seenCashflows.add(tx.id);
        validated.push({ stmt, tx });
      }
      if (validated.length === 0) return 0;

      const today = getTodayISO();
      const nowIso = new Date().toISOString();

      if (mode === 'cloud') {
        try {
          const batch = writeBatch(db);
          for (const { stmt, tx } of validated) {
            batch.update(doc(db, 'bankStatements', stmt.id), {
              matchedCashflowId: tx.id,
              updatedAt: serverTimestamp(),
            });
            batch.update(doc(db, 'cashflows', tx.id), {
              bankReconciled: true,
              bankStatementRef: stmt.statementRef,
              bankReconciledAt: today,
              bankReconciledBy: currentUser.displayName,
              updatedAt: serverTimestamp(),
            });
            const matchLog = await buildAuditLogEntry(
              currentUser,
              'rekonsiliasi_bank',
              'bankStatement',
              stmt.id,
              `Mencocokkan mutasi rek. koran ${stmt.statementRef} (${formatIDR(stmt.amount)}) dengan buku bank ${tx.referenceNo}`,
              stmt.amount
            );
            stageAuditLog(batch, matchLog);
          }
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, 'bankStatements');
          return 0;
        }
      } else {
        const statementById = new Map(validated.map((v) => [v.stmt.id, v]));
        const cashflowById = new Map(validated.map((v) => [v.tx.id, v]));
        const nextStatements = bankStatements.map((s) => {
          const match = statementById.get(s.id);
          return match ? { ...s, matchedCashflowId: match.tx.id, updatedAt: nowIso } : s;
        });
        const nextCashflows = cashflows.map((t) => {
          const match = cashflowById.get(t.id);
          return match
            ? {
                ...t,
                bankReconciled: true,
                bankStatementRef: match.stmt.statementRef,
                bankReconciledAt: today,
                bankReconciledBy: currentUser.displayName,
                updatedAt: nowIso,
              }
            : t;
        });
        let nextLogs = auditLogs;
        for (const { stmt, tx } of validated) {
          nextLogs = await appendDemoAudit(
            nextLogs,
            'rekonsiliasi_bank',
            'bankStatement',
            stmt.id,
            `Mencocokkan mutasi rek. koran ${stmt.statementRef} (${formatIDR(stmt.amount)}) dengan buku bank ${tx.referenceNo}`,
            stmt.amount
          );
        }
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`${validated.length} mutasi berhasil dicocokkan.`);
      return validated.length;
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
          const unmatchLog = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'bankStatement',
            statementId,
            summaryText,
            stmt.amount
          );
          stageAuditLog(batch, unmatchLog);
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
          const entry = await buildAuditLogEntry(
            currentUser,
            'rekonsiliasi_bank',
            'bankStatement',
            statementId,
            linkedTx
              ? `Menghapus baris mutasi ${stmt.statementRef} dan melepas verifikasi bank transaksi ${linkedTx.referenceNo}`
              : `Menghapus baris mutasi rekening koran ${stmt.statementRef}`,
            stmt.amount
          );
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
          stageAuditLog(batch, entry);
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
        const nextLogs = await appendDemoAudit(
          auditLogs,
          'rekonsiliasi_bank',
          'bankStatement',
          statementId,
          linkedTx
            ? `Menghapus baris mutasi ${stmt.statementRef} dan melepas verifikasi bank transaksi ${linkedTx.referenceNo}`
            : `Menghapus baris mutasi rekening koran ${stmt.statementRef}`,
          stmt.amount
        );
        setBankStatements(nextStatements);
        setCashflows(nextCashflows);
        setAuditLogs(nextLogs);
        persistDemo({ bankStatements: nextStatements, cashflows: nextCashflows, auditLogs: nextLogs });
      }

      notify(`Baris mutasi rekening koran ${stmt.statementRef} dihapus.`);
      return true;
    },
    [currentUser, bankStatements, cashflows, mode, auditLogs, appendDemoAudit, persistDemo, notify, notifyError]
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
        accessBlock,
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
        paymentAllocations,
        cadetCredits,
        bankStatements: sortedBankStatements,
        budgets,
        monthlyClosings,
        cashAdvances,
        calendarDeadlines,
        auditLogs: sortedAuditLogs,
        clearances,
        isMonthClosed,
        dataWindow,
        loadMoreData,
        loadAllData,
        statusMessage,
        clearStatusMessage: () => setStatusMessage(null),
        errorMessage,
        demoStorageError,
        clearDemoStorageError: () => setDemoStorageError(null),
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
        matchAllBankSuggestions,
        unmatchBankStatement,
        deleteBankStatementMutation,
        addCategory,
        updateCategory,
        toggleCategoryActive,
        deleteCategory,
        syncStandardCadetFeeCategories,
        updateStandardCadetCohortAmount,
        addFundSource,
        updateFundSourceDetails,
        updateFundSourceOpeningBalance,
        toggleFundSourceActive,
        deleteFundSource,
        addClass,
        updateClass,
        toggleClassActive,
        deleteClass,
        renameMajor,
        addCadet,
        updateCadet,
        deleteCadet,
        updateCadetStatus,
        addInvoice,
        applyInvoiceDiscount,
        generateMonthlySppInvoices,
        generateAnnualCadetInvoices,
        recordInstallment,
        recordMultiPayment,
        recordTitipanRefund,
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
