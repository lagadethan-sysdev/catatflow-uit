import { useEffect } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  BankStatementMutation,
  BillingCycle,
  Budget,
  Cadet,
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
  MasterMajor,
  SchoolClass,
  StaffInvite,
  TransactionType,
  UserProfile,
  UserRole,
} from '../types/finance';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';
import {
  LISTENER_WINDOW,
  MAX_WINDOW_SIZE,
} from '../services/listenerWindow';

import {
  CADET_CONTACT_COLLECTION,
  readCadetContactPhone,
} from '../services/cadetContacts';

import {
  AppMode,
} from './financeContextTypes';
import { toIsoString } from './financeContextUtils';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Subscripsi koleksi Firestore + bootstrap autentikasi (onAuthStateChanged).
 * Dipindah dari FinanceContext.tsx (slice refactor langkah 5: data/subscription);
 * isi effect identik byte dengan aslinya — state, setter, dan jendela data
 * tetap dimiliki FinanceProvider.
 */
type Props = {
  mode: AppMode;
  fbUser: User | null;
  currentUser: UserProfile | null;
  windowLimits: Record<string, number>;
  setUsers: Dispatch<SetStateAction<UserProfile[]>>;
  setStaffInvites: Dispatch<SetStateAction<StaffInvite[]>>;
  setClasses: Dispatch<SetStateAction<SchoolClass[]>>;
  setMajors: Dispatch<SetStateAction<MasterMajor[]>>;
  setCategories: Dispatch<SetStateAction<Category[]>>;
  setFundSources: Dispatch<SetStateAction<FundSource[]>>;
  setCadets: Dispatch<SetStateAction<Cadet[]>>;
  setCashflows: Dispatch<SetStateAction<Cashflow[]>>;
  setInvoices: Dispatch<SetStateAction<Invoice[]>>;
  setAuditLogs: Dispatch<SetStateAction<AuditLog[]>>;
  setBankStatements: Dispatch<SetStateAction<BankStatementMutation[]>>;
  setMonthlyClosings: Dispatch<SetStateAction<MonthlyClosing[]>>;
  setCashAdvances: Dispatch<SetStateAction<CashAdvance[]>>;
  setBudgets: Dispatch<SetStateAction<Budget[]>>;
  setCalendarDeadlines: Dispatch<SetStateAction<CalendarDeadline[]>>;
  setCadetCredits: Dispatch<SetStateAction<CadetCredit[]>>;
  setPaymentAllocations: Dispatch<SetStateAction<PaymentAllocation[]>>;
  setLoadedCounts: Dispatch<SetStateAction<Record<string, number>>>;
  setTruncatedCols: Dispatch<SetStateAction<Record<string, boolean>>>;
};

export function useFinanceData({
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
}: Props) {
  useEffect(() => {
    if (mode !== 'cloud' || !fbUser || !currentUser) return;

    const unsubs: Array<() => void> = [];

    const subscribeCol = <T,>(
      colName: string,
      mapper: (id: string, data: Record<string, unknown>) => T,
      setter: (items: T[]) => void
    ) => {
      const cfg = LISTENER_WINDOW[colName];
      // Clamp ke batas keras server: query selalu +1 sentinel, jadi jendela
      // efektif tidak boleh melebihi MAX_WINDOW_SIZE (9.999) — nilai config
      // 10.000/12.000 atau hasil "muat semua" akan ditolak FAILED_PRECONDITION.
      const windowSize = cfg
        ? Math.min(MAX_WINDOW_SIZE, Math.max(1, windowLimits[colName] ?? cfg.limit))
        : 0;

      const baseQuery = query(collection(db, colName), where('schoolId', '==', SCHOOL_ID));
      // Ambil satu dokumen ekstra untuk mendeteksi apakah masih ada data di luar jendela.
      const q = cfg
        ? query(baseQuery, orderBy(cfg.orderBy, 'desc'), limit(windowSize + 1))
        : baseQuery;

      // Cache objek hasil mapper per id dokumen: snapshot berikutnya hanya
      // memetakan ulang dokumen yang berubah (docChanges), dokumen lain
      // mempertahankan referensi objek yang sama sehingga memo konsumen
      // (clearances, recap, derived) tidak ikut invalid. Sebelumnya setiap
      // snapshot — termasuk perubahan 1 dokumen — memetakan ulang seluruh
      // jendela (hingga 12.000 dokumen).
      let cache = new Map<string, T>();
      const u = onSnapshot(
        q,
        (snap) => {
          const hasMore = cfg ? snap.docs.length > windowSize : false;
          const visible = hasMore ? snap.docs.slice(0, windowSize) : snap.docs;
          // Dokumen yang berubah/dihapus di snapshot ini dibuang dari cache
          // agar pemetaan ulang hanya terjadi untuk dokumen itu.
          for (const change of snap.docChanges()) {
            if (change.type !== 'added') cache.delete(change.doc.id);
          }
          const visibleIds = new Set<string>();
          const items: T[] = [];
          for (const d of visible) {
            visibleIds.add(d.id);
            const cachedItem = cache.get(d.id);
            if (cachedItem !== undefined) {
              items.push(cachedItem);
            } else {
              const mapped = mapper(d.id, d.data() as Record<string, unknown>);
              cache.set(d.id, mapped);
              items.push(mapped);
            }
          }
          // Buang entri di luar jendela agar cache tidak tumbuh tanpa batas
          // (jendela bergeser saat dokumen baru masuk / batas berubah).
          if (cache.size > visibleIds.size) {
            const next = new Map<string, T>();
            for (const id of visibleIds) {
              const v = cache.get(id);
              if (v !== undefined) next.set(id, v);
            }
            cache = next;
          }
          setter(items);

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

    subscribeCol<MasterMajor>(
      'majors',
      (id, d) => ({
        id,
        name: String(d.name ?? ''),
        schoolId: String(d.schoolId ?? SCHOOL_ID),
        createdBy: String(d.createdBy ?? ''),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      }),
      setMajors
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

    const cadetWindow = Math.min(MAX_WINDOW_SIZE, windowLimits.cadets ?? LISTENER_WINDOW.cadets.limit);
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
              nisn: String(d.nisn ?? ''),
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
      const contactWindow = Math.min(MAX_WINDOW_SIZE, windowLimits.cadetContacts ?? LISTENER_WINDOW.cadetContacts.limit);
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
}
