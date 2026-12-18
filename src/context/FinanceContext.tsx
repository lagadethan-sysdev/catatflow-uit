import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { signInWithPopup, signOut, User } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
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
  MasterMajor,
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
  buildCadetContactDoc,
  CADET_CONTACT_COLLECTION,
  canReadGuardianContacts,
  readCadetContactPhone,
} from '../services/cadetContacts';
import {
  createAuditEntry,
  headOf,
  resetAuditChainHead,
  syncAuditChainHead,
} from './auditChain';

import {
  effectiveMajorNames,
  buildCadetClearances,
  getCurrentMonthISO,
  getTodayISO,
} from '../utils/financeRules';
import type { SeedBundle } from '../data/seedData';

// seedData (dataset demo, besar) dimuat lazy: hanya saat masuk mode demo atau
// seed cloud, bukan di bundle awal semua pengguna.
const loadSeedData = () => import('../data/seedData');
import {
  AccessBlockInfo,
  AppMode,
  FinanceContextValue,
} from './financeContextTypes';
import { DEMO_STORAGE_ERROR, DEMO_STORAGE_KEY, makeDocId } from './financeContextUtils';
import { buildAuditLogEntry, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';
import { useFinanceData } from './useFinanceData';
import { useAuthBootstrap } from './useAuthBootstrap';
import { useCashflowMutations } from './useCashflowMutations';
import { useMasterDataMutations } from './useMasterDataMutations';
import { useInvoiceMutations } from './useInvoiceMutations';
import { useAdvanceCalendarMutations } from './useAdvanceCalendarMutations';
import { useClosingMutations } from './useClosingMutations';
import { useSettingsMutations } from './useSettingsMutations';
import { useBudgetMutations } from './useBudgetMutations';
import { useProofBankMutations } from './useProofBankMutations';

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
  const [majors, setMajors] = useState<MasterMajor[]>([]);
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
    // Hanya koleksi berdampak-total yang dinaikkan ke maksimum. Koleksi lain
    // (taruna, kontak, mutasi bank, alokasi, audit) tetap per jendela dan
    // bisa ditambah lewat "Muat lebih banyak" per koleksi — menaikkan semua
    // ke 50.000 dalam sekali klik membakar kuota baca tanpa kebutuhan.
    setWindowLimits((prev) => {
      const next: Record<string, number> = { ...prev };
      for (const [name, cfg] of Object.entries(LISTENER_WINDOW)) {
        if (cfg.affectsTotals) next[name] = MAX_WINDOW_SIZE;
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
          majors: partial.majors ?? majors,
          categories: partial.categories ?? categories,
          fundSources: partial.fundSources ?? fundSources,
          cadets: partial.cadets ?? cadets,
          // Mode demo tidak memakai `cadetContacts`: nomor sudah di `guardianPhonePlain`.
          cadetContacts: partial.cadetContacts ?? [],
          paymentAllocations: partial.paymentAllocations ?? paymentAllocations,
          cadetCredits: partial.cadetCredits ?? cadetCredits,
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
      majors,
      categories,
      fundSources,
      cadets,
      paymentAllocations,
      cadetCredits,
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
        bundle = await (await loadSeedData()).buildInitialSeedData('demo-admin');
      } else {
        bundle = candidate;
      }
      // K-2: setelah enkripsi semu dihapus, tidak ada lagi `guardianPhoneEnc` yang
      // perlu didekripsi. Nomor wali di mode demo sudah berupa plaintext di memori,
      // dan di mode cloud ia hidup di koleksi `cadetContacts`.
      if (!Array.isArray(bundle.staffInvites)) {
        bundle.staffInvites = [];
      }
      // Bundle lama belum menyimpan alokasi/titipan: backfill kosong, jangan
      // membuang seluruh bundle demo yang sudah ada.
      if (!Array.isArray(bundle.paymentAllocations)) {
        bundle.paymentAllocations = [];
      }
      if (!Array.isArray(bundle.cadetCredits)) {
        bundle.cadetCredits = [];
      }
      // Bundle demo lama belum punya registry `majors`: backfill dari bawaan + yang terpakai.
      if (!Array.isArray(bundle.majors)) {
        const nowIso = new Date().toISOString();
        bundle.majors = effectiveMajorNames([], bundle.classes, bundle.cadets)
          .sort()
          .map((name, i) => ({
            id: `major-${i + 1}`,
            name,
            schoolId: SCHOOL_ID,
            createdBy: 'demo-admin',
            createdAt: nowIso,
            updatedAt: nowIso,
          }));
      }

      setUsers(bundle.users);
      setStaffInvites(bundle.staffInvites);
      setClasses(bundle.classes);
      setMajors(bundle.majors);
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
      setPaymentAllocations(bundle.paymentAllocations);
      setCadetCredits(bundle.cadetCredits);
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
    setMajors,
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

  // S7: peran selain admin hanya boleh `get` kontak per taruna. Ambil hanya
  // id yang BELUM pernah dimuat (cache per id di ref) — bukan lewat query
  // `list` yang bisa memanen semua. Sebelumnya seluruh daftar di-fetch ulang
  // setiap kali satu taruna ditambah/dihapus.
  const contactCadetIdsKey = useMemo(
    () => cadets.map((c) => c.id).sort().join(','),
    [cadets]
  );
  const fetchedContactIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (mode !== 'cloud' || !currentUser || currentUser.role === 'admin') return;
    if (!canReadGuardianContacts(currentUser.role)) return;
    const ids = contactCadetIdsKey ? contactCadetIdsKey.split(',') : [];
    const missing = ids.filter((id) => !fetchedContactIdsRef.current.has(id));
    if (missing.length === 0) return;
    // Tandai sekarang agar putaran efek berikutnya tidak mem-fetch ulang id
    // yang sama saat hasilnya belum kembali; kegagalan get ditulis '' dan
    // dicoba lagi hanya bila id itu hilang lalu muncul lagi.
    let cancelled = false;
    void Promise.all(
      missing.map(async (id) => {
        try {
          const snap = await getDoc(doc(db, CADET_CONTACT_COLLECTION, id));
          return [id, snap.exists() ? readCadetContactPhone(snap.data()) : ''] as const;
        } catch {
          return [id, ''] as const;
        }
      })
    ).then((pairs) => {
      for (const [id] of pairs) fetchedContactIdsRef.current.add(id);
      if (cancelled) return;
      const phoneByCadet = new Map(pairs);
      setCadets((prev) =>
        prev.map((c) => {
          const phone = phoneByCadet.get(c.id);
          if (phone === undefined) return c;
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
        // Sesi Google masih aktif: berhenti di sini (tanpa bersihkan cache/reload)
        // agar pengguna tahu ia belum keluar dan bisa mencoba lagi.
        notifyError(`Gagal keluar dari akun: ${err instanceof Error ? err.message : String(err)}`);
        return;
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
  }, [mode, notifyError]);

  const seedCloudData = useCallback(async () => {
    if (mode !== 'cloud' || !currentUser || currentUser.role !== 'admin') {
      notifyError('Hanya Admin Sistem pada mode Cloud yang dapat memuat master data awal sekolah.');
      return;
    }
    setLoadingData(true);
    try {
      const seed = await (await loadSeedData()).buildInitialSeedData(currentUser.uid);

      // Admin seeds master data strictly owned by Admin: classes, majors, categories, fundSources, and cadets
      const batch = writeBatch(db);
      for (const major of seed.majors) {
        const { id, ...rest } = major;
        batch.set(doc(db, 'majors', id), {
          ...rest,
          createdBy: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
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
        'Memuat master data kelas, kompetensi keahlian, kategori, sumber dana/kantong kas, dan data taruna awal SMK Maritim Nusantara Kupang.',
        0
      );
      stageAuditLog(batch, initLog);
      await batch.commit();
      notify('Master data awal (kelas, kompetensi keahlian, kategori, sumber dana, dan taruna) berhasil dimuat ke Cloud Firestore. Bendahara kini siap mencatat transaksi.');
    } catch (err) {
      rollbackAuditChainHead();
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
      paymentAllocations,
      cashAdvances,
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
    addMajor,
    addCadet,
    importCadets,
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
    majors,
    cashflows,
    invoices,
    budgets,
    auditLogs,
    isMonthClosed,
    setCategories,
    setFundSources,
    setClasses,
    setMajors,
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
    isMonthClosed,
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

  const {
    upsertBudget,
  } = useBudgetMutations({
    mode,
    currentUser,
    users,
    cadets,
    categories,
    cashflows,
    invoices,
    budgets,
    auditLogs,
    setBudgets,
    setAuditLogs,
    notify,
    notifyError,
    persistDemo,
    appendDemoAudit,
  });

  const {
    createStaffAccount,
    updateStaffInvite,
    deleteStaffInvite,
    updateUserRole,
  } = useSettingsMutations({
    mode,
    currentUser,
    users,
    staffInvites,
    auditLogs,
    setUsers,
    setStaffInvites,
    setAuditLogs,
    notify,
    notifyError,
    persistDemo,
    appendDemoAudit,
  });

  const {
    saveMonthlyClosing,
  } = useClosingMutations({
    mode,
    currentUser,
    monthlyClosings,
    auditLogs,
    setMonthlyClosings,
    setAuditLogs,
    notify,
    notifyError,
    persistDemo,
    appendDemoAudit,
  });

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

  const {
    updateTransactionProof,
    toggleBankReconciled,
    addBankStatementMutations,
    matchBankStatementToCashflow,
    matchAllBankSuggestions,
    unmatchBankStatement,
    deleteBankStatementMutation,
  } = useProofBankMutations({
    mode,
    currentUser,
    cashflows,
    bankStatements,
    auditLogs,
    isMonthClosed,
    setCashflows,
    setBankStatements,
    setAuditLogs,
    notify,
    notifyError,
    persistDemo,
    appendDemoAudit,
  });

  const clearances = useMemo(() => {
    const today = getTodayISO();
    // Satu lintasan atas semua tagihan (sebelumnya filter O(tagihan) per
    // taruna). Taruna tanpa tagihan tetap dapat entri nol seperti dulu.
    const grouped = buildCadetClearances(invoices, today);
    const map = new Map<string, CadetClearance>();
    for (const c of cadets) {
      map.set(
        c.id,
        grouped.get(c.id) ?? {
          cadetId: c.id,
          totalBilled: 0,
          totalDiscount: 0,
          totalPaid: 0,
          totalArrears: 0,
          unpaidInvoiceCount: 0,
          overdueInvoiceCount: 0,
          canTakeExam: true,
          canJoinShipPKL: true,
          canTransferSchool: true,
          statusLabel: 'Memenuhi Syarat',
        }
      );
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

  const contextValue = useMemo<FinanceContextValue>(() => ({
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
    majors,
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
    addMajor,
    addCadet,
    importCadets,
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
  }), [
    mode, authReady, loadingData, currentUser, accessBlock, selectedMonth,
    users, staffInvites, classes, majors, categories, fundSources, cadets,
    invoices, sortedCashflows, paymentAllocations, cadetCredits,
    sortedBankStatements, budgets, monthlyClosings, cashAdvances,
    calendarDeadlines, sortedAuditLogs, clearances, isMonthClosed,
    dataWindow, loadMoreData, loadAllData, statusMessage, errorMessage,
    demoStorageError, signInWithGoogle, enterDemoMode, switchDemoRole,
    logout, seedCloudData, addCashflow, correctCashflow, createContraCashflow,
    deleteCashflow, updateTransactionProof, toggleBankReconciled,
    addBankStatementMutations, matchBankStatementToCashflow,
    matchAllBankSuggestions, unmatchBankStatement, deleteBankStatementMutation,
    addCategory, updateCategory, toggleCategoryActive, deleteCategory,
    syncStandardCadetFeeCategories, updateStandardCadetCohortAmount,
    addFundSource, updateFundSourceDetails, updateFundSourceOpeningBalance,
    toggleFundSourceActive, deleteFundSource, addClass, updateClass,
    toggleClassActive, deleteClass, renameMajor, addMajor, addCadet,
    importCadets, updateCadet, deleteCadet, updateCadetStatus, addInvoice,
    applyInvoiceDiscount, generateMonthlySppInvoices, generateAnnualCadetInvoices,
    recordInstallment, recordMultiPayment, recordTitipanRefund, logWhatsAppSent,
    upsertBudget, saveMonthlyClosing, createCashAdvance, settleCashAdvance,
    addCalendarDeadline, toggleCalendarDeadline, deleteCalendarDeadline,
    createStaffAccount, updateStaffInvite, deleteStaffInvite, updateUserRole,
  ]);

  return (
    <FinanceContext.Provider value={contextValue}>
      {children}
    </FinanceContext.Provider>
  );
}

export function useFinance() {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider');
  return ctx;
}
