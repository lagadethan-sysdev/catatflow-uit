import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { signInWithPopup, signOut, User } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  BankStatementMutation,
  Budget,
  Cadet,
  CadetClearance,
  CalendarDeadline,
  CashAdvance,
  Cashflow,
  Category,
  FundSource,
  Invoice,
  MonthlyClosing,
  CadetCredit,
  PaymentAllocation,
  SCHOOL_ID,
  SchoolClass,
  StaffInvite,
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
  computeClosingDigest,
} from '../services/integrity';
import {
  canPerformAction,
  canMatchBankStatement,
  canVerifyBankTransfer,
  emailToInviteId,
  evaluateCadetClearance,
  formatIDR,
  getCurrentMonthISO,
  getTodayISO,
  ParsedBankStatementDraft,
  validateTransactionProof,
} from '../utils/financeRules';
import { buildInitialSeedData, SeedBundle } from '../data/seedData';
import {
  AccessBlockInfo,
  AppMode,
  CreateStaffAccountInput,
  FinanceContextValue,
  SaveMonthlyClosingInput,
  UpdateTransactionProofInput,
  UpsertBudgetInput,
} from './financeContextTypes';
import { DEMO_STORAGE_ERROR, DEMO_STORAGE_KEY, makeDocId } from './financeContextUtils';
import { buildAuditLogEntry, fetchAuditChainHead, stageAuditLog } from './auditLogWriter';
import { useFinanceData } from './useFinanceData';
import { useAuthBootstrap } from './useAuthBootstrap';
import { useCashflowMutations } from './useCashflowMutations';
import { useMasterDataMutations } from './useMasterDataMutations';
import { useInvoiceMutations } from './useInvoiceMutations';
import { useAdvanceCalendarMutations } from './useAdvanceCalendarMutations';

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

  useAuthBootstrap({
    setFbUser,
    setLoadingData,
    setMode,
    setAuthReady,
    setAccessBlock,
    setCurrentUser,
    enterDemoMode,
    notifyError,
  });

  // Attach real-time Firestore listeners only when authenticated in cloud mode
  useFinanceData({
    mode,
    fbUser,
    currentUser,
    windowLimits,
    setUsers,
    setStaffInvites,
    setClasses,
    setCategories,
    setFundSources,
    setCadets,
    setCashflows,
    setInvoices,
    setAuditLogs,
    setBankStatements,
    setMonthlyClosings,
    setCashAdvances,
    setBudgets,
    setCalendarDeadlines,
    setCadetCredits,
    setPaymentAllocations,
    setLoadedCounts,
    setTruncatedCols,
  });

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

  const { addCashflow, correctCashflow, createContraCashflow, deleteCashflow } =
    useCashflowMutations({
      mode,
      currentUser,
      cashflows,
      categories,
      fundSources,
      invoices,
      auditLogs,
      setCashflows,
      setInvoices,
      setAuditLogs,
      isMonthClosed,
      notify,
      notifyError,
      persistDemo,
      appendDemoAudit,
    });

  const {
    updateStandardCadetCohortAmount,
    addCategory,
    updateCategory,
    toggleCategoryActive,
    deleteCategory,
    syncStandardCadetFeeCategories,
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
  } = useMasterDataMutations({
    mode,
    currentUser,
    users,
    cadets,
    categories,
    fundSources,
    classes,
    cashflows,
    invoices,
    budgets,
    auditLogs,
    setCategories,
    setFundSources,
    setClasses,
    setCadets,
    setAuditLogs,
    notify,
    notifyError,
    persistDemo,
    appendDemoAudit,
  });

  const {
    addInvoice,
    applyInvoiceDiscount,
    generateMonthlySppInvoices,
    generateAnnualCadetInvoices,
    recordInstallment,
    recordMultiPayment,
    recordTitipanRefund,
    logWhatsAppSent,
  } = useInvoiceMutations({
    mode,
    currentUser,
    users,
    cadets,
    categories,
    fundSources,
    cashflows,
    invoices,
    cadetCredits,
    paymentAllocations,
    budgets,
    auditLogs,
    setInvoices,
    setCashflows,
    setCadetCredits,
    setPaymentAllocations,
    setAuditLogs,
    notify,
    notifyError,
    persistDemo,
    appendDemoAudit,
  });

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

  const {
    createCashAdvance,
    settleCashAdvance,
    addCalendarDeadline,
    toggleCalendarDeadline,
    deleteCalendarDeadline,
  } = useAdvanceCalendarMutations({
    mode,
    currentUser,
    cashflows,
    categories,
    fundSources,
    cashAdvances,
    calendarDeadlines,
    auditLogs,
    setCashflows,
    setCashAdvances,
    setCalendarDeadlines,
    setAuditLogs,
    isMonthClosed,
    notify,
    notifyError,
    persistDemo,
    appendDemoAudit,
  });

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
