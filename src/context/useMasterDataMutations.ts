import { useCallback } from 'react';

import {
  doc,
  deleteField,
  getDocsFromServer,
  collection,
  query,
  where,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import type { WriteBatch } from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  BillingCycle,
  Budget,
  Cadet,
  CadetStatus,
  Cashflow,
  Category,
  FundSource,
  FundSourceKind,
  Invoice,
  MasterMajor,
  SCHOOL_ID,
  SchoolClass,
  cadetCohortLabel,
  STANDARD_CADET_FEE_PRESETS,
  UserProfile,
} from '../types/finance';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  buildCadetContactDoc,
  CADET_CONTACT_COLLECTION,
  isValidGuardianPhone,
  normalizeGuardianPhone,
} from '../services/cadetContacts';

import {
  canPerformAction,
  chunkArray,
  evaluateCadetClearance,
  formatIDR,
  getTodayISO,
  isCadetFeeCategory,
  isKnownMajor,
  isValidNisn,
} from '../utils/financeRules';
import { SeedBundle } from '../data/seedData';
import type { CadetImportDraft } from '../utils/cadetImport';
import {
  AddCadetInput,
  AddCategoryInput,
  AddFundSourceInput,
  AppMode,
  SchoolClassInput,
  UpdateCadetInput,
} from './financeContextTypes';
import { makeDocId } from './financeContextUtils';
import { buildAuditLogEntry, confirmAuditLogEntry, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Mutasi data induk: kategori, sumber dana, kelas/jurusan, dan taruna
 * (termasuk sinkronisasi kategori iuran standar & status taruna).
 * Dipindah dari FinanceContext.tsx (slice refactor langkah 6: mutasi
 * domain master data); isi identik byte dengan aslinya.
 */
type Props = {
  mode: AppMode;
  currentUser: UserProfile | null;
  users: UserProfile[];
  cadets: Cadet[];
  categories: Category[];
  fundSources: FundSource[];
  classes: SchoolClass[];
  majors: MasterMajor[];
  cashflows: Cashflow[];
  invoices: Invoice[];
  budgets: Budget[];
  auditLogs: AuditLog[];
  monthlyClosings: Array<{ periodMonth: string; status: string }>;
  isMonthClosed: (periodMonth: string) => boolean;
  setCategories: Dispatch<SetStateAction<Category[]>>;
  setFundSources: Dispatch<SetStateAction<FundSource[]>>;
  setClasses: Dispatch<SetStateAction<SchoolClass[]>>;
  setMajors: Dispatch<SetStateAction<MasterMajor[]>>;
  setCadets: Dispatch<SetStateAction<Cadet[]>>;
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

/** Field audit bersama untuk jalur cloud dan demo (disebut sekali, dipakai dua). */
type MasterAuditSpec = {
  action: AuditAction;
  entityType: string;
  entityId: string;
  summary: string;
  amount: number;
};

type CloudAuditSpec = MasterAuditSpec & {
  actor: UserProfile;
  operation: OperationType;
  errorPath: string;
  writes: (batch: WriteBatch) => void;
};
export function useMasterDataMutations({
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
  monthlyClosings,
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
}: Props) {
  // shortcut: lookup dari server per bulan tertutup dengan limit(1) (≤ belasan
  // query kecil), bukan satu query seluruh histori dana. Upgrade ke satu
  // query dengan indeks komposit bila jumlah bulan tertutup tumbuh besar.
  const findClosedPeriodTx = useCallback(
    async (fundId: string): Promise<string | null> => {
      if (mode !== 'cloud') {
        return cashflows.find((tx) => tx.fundSourceId === fundId && isMonthClosed(tx.periodMonth))?.periodMonth ?? null;
      }
      try {
        const closedMonths = [...new Set(monthlyClosings.filter((c) => c.status === 'closed').map((c) => c.periodMonth))];
        for (const periodMonth of closedMonths) {
          const snap = await getDocsFromServer(
            query(
              collection(db, 'cashflows'),
              where('schoolId', '==', SCHOOL_ID),
              where('fundSourceId', '==', fundId),
              where('periodMonth', '==', periodMonth)
            )
          );
          if (!snap.empty) return periodMonth;
        }
        return null;
      } catch (err) {
        notifyError(`Gagal memeriksa transaksi periode tertutup: ${err instanceof Error ? err.message : 'jaringan/cloud tidak tersedia.'}`);
        return '__error__';
      }
    },
    [mode, cashflows, monthlyClosings, isMonthClosed, notifyError]
  );
  /**
   * Pintu tulis cloud beraudit di hook ini — menggantikan 16 salinan skeleton
   * `try { batch + buildAuditLogEntry + stageAuditLog + commit } catch {
   * rollbackAuditChainHead + handleFirestoreError }` yang identik.
   * Gagal di tahap mana pun: reset kepala rantai optimistis lalu LEMPAR
   * (`handleFirestoreError` selalu melempar) — sama persis dengan pola lama,
   * sehingga pemanggil menolak (bukan `return false` yang tak terjangkau).
   */
  const commitCloudAudit = useCallback(async (spec: CloudAuditSpec): Promise<void> => {
    try {
      const batch = writeBatch(db);
      spec.writes(batch);
      const entry = await buildAuditLogEntry(
        spec.actor,
        spec.action,
        spec.entityType,
        spec.entityId,
        spec.summary,
        spec.amount
      );
      stageAuditLog(batch, entry);
      await batch.commit();
      confirmAuditLogEntry(entry);
    } catch (err) {
      rollbackAuditChainHead();
      handleFirestoreError(err, spec.operation, spec.errorPath);
    }
  }, []);

  /**
   * Ekor demo: entri audit lokal + set state + simpan ke localStorage.
   * Menggantikan 20 salinan `appendDemoAudit + setX + setAuditLogs +
   * persistDemo`. `persist` hanya berisi field berubah — `persistDemo` meng-
   * merge dengan state saat ini, jadi hasil tersimpan identik dengan pola lama.
   */
  const commitDemoAudit = useCallback(
    async (spec: MasterAuditSpec & { persist: Partial<SeedBundle>; apply: () => void }): Promise<void> => {
      const nextLogs = await appendDemoAudit(
        auditLogs,
        spec.action,
        spec.entityType,
        spec.entityId,
        spec.summary,
        spec.amount
      );
      spec.apply();
      setAuditLogs(nextLogs);
      persistDemo({ ...spec.persist, auditLogs: nextLogs });
    },
    [auditLogs, appendDemoAudit, setAuditLogs, persistDemo]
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
      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kategori',
        entityType: 'category',
        entityId: categoryId,
        summary: `Mengubah tarif ${category.name} untuk ${cadetCohortLabel(entryYear)} (${entryYear}) menjadi ${formatIDR(amount)}. Invoice lama tidak diubah.`,
        amount,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `categories/${categoryId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'categories', categoryId), { cohortAmounts, updatedAt: serverTimestamp() });
          },
        });
      } else {
        const nextCategories = categories.map((item) => item.id === categoryId ? { ...item, cohortAmounts, updatedAt } : item);
        await commitDemoAudit({
          ...auditSpec,
          persist: { categories: nextCategories },
          apply: () => setCategories(nextCategories),
        });
      }

      notify(`Tarif ${category.name} untuk ${cadetCohortLabel(entryYear)} diperbarui.`);
      return true;
    },
    [currentUser, categories, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kategori',
        entityType: 'category',
        entityId: id,
        summary: `Menambahkan kategori ${input.type} baru: ${name}`,
        amount: newCat.defaultAmount,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.CREATE,
          errorPath: `categories/${id}`,
          ...auditSpec,
          writes: (batch) => {
            const { id: _id, ...payload } = newCat;
            batch.set(doc(db, 'categories', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextCategories = [...categories, newCat];
        await commitDemoAudit({
          ...auditSpec,
          persist: { categories: nextCategories },
          apply: () => setCategories(nextCategories),
        });
      }

      notify(`Kategori "${name}" berhasil ditambahkan.`);
      return true;
    },
    [currentUser, mode, categories, users, cadets, invoices, cashflows, budgets, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kategori',
        entityType: 'category',
        entityId: categoryId,
        summary: summaryText,
        amount: defaultAmount,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `categories/${categoryId}`,
          ...auditSpec,
          writes: (batch) => {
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
          },
        });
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
        await commitDemoAudit({
          ...auditSpec,
          persist: { categories: nextCategories },
          apply: () => setCategories(nextCategories),
        });
      }

      notify(`Kategori "${name}" berhasil diperbarui.`);
      return true;
    },
    [currentUser, mode, categories, users, cadets, invoices, cashflows, budgets, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kategori',
        entityType: 'category',
        entityId: categoryId,
        summary: `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} kategori ${target.name}`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `categories/${categoryId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'categories', categoryId), {
              active: nextActive,
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextCategories = categories.map((c) =>
          c.id === categoryId ? { ...c, active: nextActive, updatedAt: new Date().toISOString() } : c
        );
        await commitDemoAudit({
          ...auditSpec,
          persist: { categories: nextCategories },
          apply: () => setCategories(nextCategories),
        });
      }

      notify(`Kategori "${target.name}" ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    },
    [currentUser, categories, mode, users, cadets, invoices, cashflows, budgets, commitCloudAudit, commitDemoAudit, notify, notifyError]
  );

  const deleteCategory = useCallback(
    async (categoryId: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_categories')) {
        notifyError('Hanya Admin Keuangan yang dapat menghapus kategori.');
        return false;
      }
      const target = categories.find((c) => c.id === categoryId);
      if (!target) return false;
      // Kategori yang masih dirujuk transaksi/tagihan/anggaran tidak boleh
      // dihapus: rules menolak pembayaran baru untuk kategori yang hilang
      // (exists categories) dengan error mentah, dan histori menggantung.
      // Nonaktifkan saja — sama seperti guard deleteFundSource.
      const linkedCount =
        invoices.filter((i) => i.categoryId === categoryId).length +
        cashflows.filter((tx) => tx.categoryId === categoryId).length +
        budgets.filter((b) => b.categoryId === categoryId).length;
      if (linkedCount > 0) {
        notifyError(
          `Kategori "${target.name}" masih dipakai ${linkedCount} catatan (tagihan/transaksi/anggaran) dan tidak dapat dihapus. Nonaktifkan saja agar histori tetap utuh.`
        );
        return false;
      }

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kategori',
        entityType: 'category',
        entityId: categoryId,
        summary: `Menghapus kategori ${target.type}: ${target.name}`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.DELETE,
          errorPath: `categories/${categoryId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.delete(doc(db, 'categories', categoryId));
          },
        });
      } else {
        const nextCategories = categories.filter((c) => c.id !== categoryId);
        await commitDemoAudit({
          ...auditSpec,
          persist: { categories: nextCategories },
          apply: () => setCategories(nextCategories),
        });
      }

      notify(`Kategori "${target.name}" berhasil dihapus.`);
      return true;
    },
    [currentUser, categories, mode, users, cadets, invoices, cashflows, budgets, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

    const auditSpec: MasterAuditSpec = {
      action: 'kelola_kategori',
      entityType: 'category',
      entityId: 'tarif-standar-taruna',
      summary: 'Menerapkan 5 tarif resmi pemasukan taruna (SPP 250rb, Sarpras 450rb, Komite 300rb, OSIS 100rb, Asuransi PKL 75rb).',
      amount: 1175000,
    };
    if (mode === 'cloud') {
      await commitCloudAudit({
        actor: currentUser,
        operation: OperationType.WRITE,
        errorPath: 'categories/tarif-standar-taruna',
        ...auditSpec,
        writes: (batch) => {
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
        },
      });
    } else {
      const presetIds = new Set(upsertedList.map((c) => c.id));
      const others = categories.filter((c) => !presetIds.has(c.id));
      const nextCategories = [...upsertedList, ...others];
      await commitDemoAudit({
        ...auditSpec,
        persist: { categories: nextCategories },
        apply: () => setCategories(nextCategories),
      });
    }

    notify('Tarif standar taruna (SPP Rp 250rb, Sarpras Rp 450rb, Komite Rp 300rb, OSIS Rp 100rb, Asuransi PKL Rp 75rb) berhasil diterapkan.');
    return true;
  }, [currentUser, categories, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]);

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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_sumber_dana',
        entityType: 'fundSource',
        entityId: id,
        summary: `Menambahkan sumber dana baru: ${name} (Saldo awal ${formatIDR(openingBalance)})`,
        amount: openingBalance,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.CREATE,
          errorPath: `fundSources/${id}`,
          ...auditSpec,
          writes: (batch) => {
            const { id: _id, ...payload } = newFund;
            batch.set(doc(db, 'fundSources', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextFunds = [...fundSources, newFund];
        await commitDemoAudit({
          ...auditSpec,
          persist: { fundSources: nextFunds },
          apply: () => setFundSources(nextFunds),
        });
      }

      notify(`Sumber dana "${name}" berhasil ditambahkan.`);
      return true;
    },
    [currentUser, fundSources, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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
      // Ganti kind memindahkan SELURUH histori dana antar klasifikasi
      // (kas tunai ↔ rekening bank) — pada periode yang sudah ditutup itu
      // menulis ulang angka yang sudah ditandatangani. Tolak bila dana ini
      // punya transaksi di periode tertutup; perubahan nama/keterangan
      // lain tetap boleh.
      if (input.kind !== target.kind) {
        const closedPeriod = await findClosedPeriodTx(fundId);
        if (closedPeriod) {
          notifyError(
            `Jenis sumber dana "${target.name}" tidak dapat diubah: sudah ada transaksi pada periode tertutup (${closedPeriod === '__error__' ? 'tidak dapat diperiksa' : closedPeriod}). Buat sumber dana baru untuk klasifikasi berbeda.`
          );
          return false;
        }
      }

      const kindChangeText =
        input.kind !== target.kind ? ` (jenis ${target.kind} menjadi ${input.kind})` : '';
      const summaryText =
        name.toLowerCase() === target.name.toLowerCase()
          ? `Mengubah keterangan sumber dana ${target.name}${kindChangeText}`
          : `Mengubah nama sumber dana ${target.name} menjadi ${name}${kindChangeText}`;
      const safeSummary = summaryText.slice(0, 300);

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_sumber_dana',
        entityType: 'fundSource',
        entityId: fundId,
        summary: safeSummary,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `fundSources/${fundId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'fundSources', fundId), {
              name,
              description,
              kind: input.kind,
              accountInfo,
              updatedAt: serverTimestamp(),
            });
          },
        });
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
        await commitDemoAudit({
          ...auditSpec,
          persist: { fundSources: nextFunds },
          apply: () => setFundSources(nextFunds),
        });
      }

      notify(`Sumber dana "${target.name}" berhasil diperbarui.`);
      return true;
    },
    [currentUser, fundSources, findClosedPeriodTx, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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
      // Saldo awal adalah basis SEMUA saldo berjalan; mengubahnya setelah
      // ada transaksi pada periode yang sudah ditutup buku akan membuat
      // laporan berjalan tidak sama lagi dengan berita acara tutup buku
      // yang sudah ditandatangani. Tolak dengan arah perbaikan yang benar:
      // jurnal penyesuaian pada periode terbuka.
      if (openingBalance !== target.openingBalance) {
        const closedPeriod = await findClosedPeriodTx(fundId);
        if (closedPeriod) {
          notifyError(
            `Saldo awal "${target.name}" tidak dapat diubah: sudah ada transaksi pada periode tertutup (${closedPeriod === '__error__' ? 'tidak dapat diperiksa' : closedPeriod}). Buat jurnal penyesuaian pada periode terbuka sebagai gantinya.`
          );
          return false;
        }
      }

      const summaryText = `Menyesuaikan saldo awal ${target.name} dari ${formatIDR(target.openingBalance)} menjadi ${formatIDR(openingBalance)}`.slice(
        0,
        300
      );

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_sumber_dana',
        entityType: 'fundSource',
        entityId: fundId,
        summary: summaryText,
        amount: openingBalance,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `fundSources/${fundId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'fundSources', fundId), {
              openingBalance,
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextFunds = fundSources.map((f) =>
          f.id === fundId ? { ...f, openingBalance, updatedAt: new Date().toISOString() } : f
        );
        await commitDemoAudit({
          ...auditSpec,
          persist: { fundSources: nextFunds },
          apply: () => setFundSources(nextFunds),
        });
      }

      notify(`Saldo awal "${target.name}" berhasil diperbarui menjadi ${formatIDR(openingBalance)}.`);
      return true;
    },
    [currentUser, fundSources, findClosedPeriodTx, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_sumber_dana',
        entityType: 'fundSource',
        entityId: fundId,
        summary: `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} sumber dana ${target.name}`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `fundSources/${fundId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'fundSources', fundId), {
              active: nextActive,
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextFunds = fundSources.map((f) =>
          f.id === fundId ? { ...f, active: nextActive, updatedAt: new Date().toISOString() } : f
        );
        await commitDemoAudit({
          ...auditSpec,
          persist: { fundSources: nextFunds },
          apply: () => setFundSources(nextFunds),
        });
      }

      notify(`Sumber dana "${target.name}" ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    },
    [currentUser, fundSources, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_sumber_dana',
        entityType: 'fundSource',
        entityId: fundId,
        summary: `Menghapus sumber dana ${target.name}`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.DELETE,
          errorPath: `fundSources/${fundId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.delete(doc(db, 'fundSources', fundId));
          },
        });
      } else {
        const nextFunds = fundSources.filter((f) => f.id !== fundId);
        await commitDemoAudit({
          ...auditSpec,
          persist: { fundSources: nextFunds },
          apply: () => setFundSources(nextFunds),
        });
      }

      notify(`Sumber dana "${target.name}" berhasil dihapus.`);
      return true;
    },
    [currentUser, fundSources, cashflows, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
  );

  /**
   * Tambah kompetensi keahlian ke registry `majors` — prasyarat membuat kelas.
   * Nama yang sudah sah (registry/bawaan/legacy terpakai) ditolak sebagai duplikat.
   */
  const addMajor = useCallback(
    async (rawName: string): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang berwenang menambah kompetensi keahlian.');
        return false;
      }
      const name = rawName.trim().replace(/\s+/g, ' ').slice(0, 60);
      if (name.length < 2) {
        notifyError('Nama kompetensi keahlian wajib diisi (minimal 2 karakter).');
        return false;
      }
      if (isKnownMajor(name, majors, classes, cadets)) {
        notifyError(`Kompetensi keahlian "${name}" sudah terdaftar.`);
        return false;
      }

      const id = makeDocId('major');
      const nowIso = new Date().toISOString();
      const newMajor: MasterMajor = {
        id,
        name,
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kelas',
        entityType: 'major',
        entityId: id,
        summary: `Menambahkan kompetensi keahlian "${name}"`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.CREATE,
          errorPath: `majors/${id}`,
          ...auditSpec,
          writes: (batch) => {
            const { id: _id, ...payload } = newMajor;
            batch.set(doc(db, 'majors', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextMajors = [newMajor, ...majors];
        await commitDemoAudit({
          ...auditSpec,
          persist: { majors: nextMajors },
          apply: () => setMajors(nextMajors),
        });
      }

      notify(`Kompetensi keahlian "${name}" berhasil ditambahkan. Kelas kini dapat memakai kompetensi ini.`);
      return true;
    },
    [currentUser, majors, classes, cadets, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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
      const major = input.major.trim().slice(0, 60);
      if (!isKnownMajor(major, majors, classes, cadets)) {
        notifyError(`Kompetensi keahlian "${major}" belum terdaftar. Tambahkan dulu di tab Kompetensi Keahlian, lalu buat kelasnya.`);
        return false;
      }

      const id = makeDocId('cls');
      const nowIso = new Date().toISOString();
      const newClass: SchoolClass = {
        id,
        name,
        gradeLevel: input.gradeLevel,
        major,
        homeroomTeacher,
        academicYear,
        active: true,
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kelas',
        entityType: 'class',
        entityId: id,
        summary: `Menambahkan master kelas ${name} (${major}, TA ${academicYear})`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.CREATE,
          errorPath: `classes/${id}`,
          ...auditSpec,
          writes: (batch) => {
            const { id: _id, ...payload } = newClass;
            batch.set(doc(db, 'classes', id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextClasses = [newClass, ...classes];
        await commitDemoAudit({
          ...auditSpec,
          persist: { classes: nextClasses },
          apply: () => setClasses(nextClasses),
        });
      }

      notify(`Master kelas "${name}" berhasil ditambahkan.`);
      return true;
    },
    [currentUser, classes, majors, cadets, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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
      const major = input.major.trim().slice(0, 60);
      if (!isKnownMajor(major, majors, classes, cadets)) {
        notifyError(`Kompetensi keahlian "${major}" belum terdaftar. Tambahkan dulu di tab Kompetensi Keahlian.`);
        return false;
      }

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kelas',
        entityType: 'class',
        entityId: classId,
        summary: `Memperbarui master kelas ${name} (Wali Kelas: ${homeroomTeacher || '-'})`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `classes/${classId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'classes', classId), {
              name,
              gradeLevel: input.gradeLevel,
              major,
              homeroomTeacher,
              academicYear,
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextClasses = classes.map((c) =>
          c.id === classId
            ? {
                ...c,
                name,
                gradeLevel: input.gradeLevel,
                major,
                homeroomTeacher,
                academicYear,
                updatedAt: new Date().toISOString(),
              }
            : c
        );
        await commitDemoAudit({
          ...auditSpec,
          persist: { classes: nextClasses },
          apply: () => setClasses(nextClasses),
        });
      }

      notify(`Master kelas "${name}" berhasil diperbarui.`);
      return true;
    },
    [currentUser, classes, majors, cadets, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kelas',
        entityType: 'class',
        entityId: classId,
        summary: `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} kelas ${target.name}`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `classes/${classId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'classes', classId), {
              active: nextActive,
              updatedAt: serverTimestamp(),
            });
          },
        });
      } else {
        const nextClasses = classes.map((c) =>
          c.id === classId ? { ...c, active: nextActive, updatedAt: new Date().toISOString() } : c
        );
        await commitDemoAudit({
          ...auditSpec,
          persist: { classes: nextClasses },
          apply: () => setClasses(nextClasses),
        });
      }

      notify(`Kelas "${target.name}" ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    },
    [currentUser, classes, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kelas',
        entityType: 'class',
        entityId: classId,
        summary: `Menghapus master kelas ${target.name}`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.DELETE,
          errorPath: `classes/${classId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.delete(doc(db, 'classes', classId));
          },
        });
      } else {
        const nextClasses = classes.filter((c) => c.id !== classId);
        await commitDemoAudit({
          ...auditSpec,
          persist: { classes: nextClasses },
          apply: () => setClasses(nextClasses),
        });
      }

      notify(`Master kelas "${target.name}" berhasil dihapus.`);
      return true;
    },
    [currentUser, classes, cadets, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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
      const known = new Set([
        ...majors.map((m) => m.name),
        ...classes.map((c) => c.major),
        ...cadets.map((c) => c.major),
      ]);
      if (known.has(to)) {
        notifyError(`Kompetensi keahlian "${to}" sudah ada. Pilih nama lain.`);
        return false;
      }

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_kelas',
        entityType: 'class',
        entityId: `kompetensi-${from}`,
        summary: `Mengganti nama kompetensi keahlian "${from}" menjadi "${to}" pada ${classes.filter((c) => c.major === from).length} kelas dan ${cadets.filter((c) => c.major === from).length} taruna.`,
        amount: 0,
      };
      if (mode === 'cloud') {
        // Pakai data yang sudah dimuat; tidak perlu query list yang bisa gagal
        // karena satu dokumen lama di luar cakupan aturan.
        const classTargets = classes.filter((c) => c.major === from);
        const cadetTargets = cadets.filter((c) => c.major === from);
        const registryDoc = majors.find((m) => m.name === from);
        const writeRegistry = (batch: WriteBatch) => {
          // Sinkronkan registry: update dokumen lama, atau buat baru untuk nama
          // bawaan/legacy yang belum punya dokumen.
          if (registryDoc) {
            batch.update(doc(db, 'majors', registryDoc.id), { name: to, updatedAt: serverTimestamp() });
          } else {
            batch.set(doc(db, 'majors', makeDocId('major')), {
              name: to,
              schoolId: SCHOOL_ID,
              createdBy: currentUser.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        };
        // Batch Firestore maks 500 tulis: potong 450/batch. Batch pertama (berisi
        // audit + registry) lewat commitCloudAudit; sisanya batch biasa berurutan.
        // Bila batch lanjutan gagal, rename berhenti di tengah — entri audit batch
        // pertama sudah mencatat maksud rename untuk ditelusuri manual.
        const targets = [
          ...classTargets.map((c) => ({ collection: 'classes', id: c.id })),
          ...cadetTargets.map((c) => ({ collection: 'cadets', id: c.id })),
        ];
        const chunks = chunkArray(targets, 450);
        const [firstChunk = [], ...restChunks] = chunks;
        const writeTargets = (batch: WriteBatch, list: typeof targets) => {
          list.forEach((t) =>
            batch.update(doc(db, t.collection, t.id), { major: to, updatedAt: serverTimestamp() })
          );
        };
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: 'classes/cadets (kompetensi keahlian)',
          ...auditSpec,
          writes: (batch) => {
            writeTargets(batch, firstChunk);
            writeRegistry(batch);
          },
        });
        for (const chunk of restChunks) {
          const batch = writeBatch(db);
          writeTargets(batch, chunk);
          try {
            await batch.commit();
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, 'classes/cadets (kompetensi keahlian)');
          }
        }
      } else {
        const nowIso = new Date().toISOString();
        const nextClasses = classes.map((c) =>
          c.major === from ? { ...c, major: to, updatedAt: nowIso } : c
        );
        const nextCadets = cadets.map((c) =>
          c.major === from ? { ...c, major: to, updatedAt: nowIso } : c
        );
        const registryDoc = majors.find((m) => m.name === from);
        const nextMajors: MasterMajor[] = registryDoc
          ? majors.map((m) => (m.id === registryDoc.id ? { ...m, name: to, updatedAt: nowIso } : m))
          : [
              ...majors,
              {
                id: makeDocId('major'),
                name: to,
                schoolId: SCHOOL_ID,
                createdBy: currentUser.uid,
                createdAt: nowIso,
                updatedAt: nowIso,
              },
            ];
        await commitDemoAudit({
          ...auditSpec,
          summary: `Mengganti nama kompetensi keahlian "${from}" menjadi "${to}".`,
          persist: { classes: nextClasses, cadets: nextCadets, majors: nextMajors },
          apply: () => { setClasses(nextClasses); setCadets(nextCadets); setMajors(nextMajors); },
        });
      }

      notify(`Kompetensi keahlian "${from}" diubah menjadi "${to}".`);
      return true;
    },
    [currentUser, classes, majors, cadets, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
  );

  const addCadet = useCallback(
    async (input: AddCadetInput): Promise<boolean> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang berwenang mengelola master data taruna.');
        return false;
      }
      const nisn = input.nisn.trim().slice(0, 30);
      const fullName = input.fullName.trim().slice(0, 100);
      const selectedClass = input.classId ? classes.find((c) => c.id === input.classId) : undefined;
      const classId = selectedClass?.id ?? (input.classId?.trim() || '');
      const className = (selectedClass?.name ?? input.className).trim().slice(0, 30);
      const major = selectedClass?.major ?? input.major;
      const guardianName = input.guardianName.trim().slice(0, 100);
      const entryYear = Number(input.entryYear);
      const guardianPhone = input.guardianPhone.trim();
      const normalizedPhone = normalizeGuardianPhone(guardianPhone);

      if (!isValidNisn(nisn) || fullName.length < 2 || className.length < 2 || guardianName.length < 2 || !Number.isInteger(entryYear) || entryYear < 2000 || entryYear > 2100 || !isValidGuardianPhone(normalizedPhone)) {
        notifyError('Lengkapi NISN (10 digit angka), Nama Taruna, Kelas, Wali Murid, Tahun Masuk (2000–2100), dan No. WhatsApp yang valid (8–20 digit).');
        return false;
      }
      if (cadets.some((c) => c.nisn === nisn)) {
        notifyError(`NISN ${nisn} sudah terdaftar untuk taruna lain.`);
        return false;
      }

      const id = makeDocId('cadet');
      const nowIso = new Date().toISOString();

      const newCadet: Cadet = {
        id,
        nisn,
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_taruna',
        entityType: 'cadet',
        entityId: id,
        summary: `Mendaftarkan Taruna ${fullName} (NISN ${nisn}, Kelas ${className}); kontak wali disimpan terpisah di cadetContacts`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.CREATE,
          errorPath: `cadets/${id}`,
          ...auditSpec,
          writes: (batch) => {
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
          },
        });
      } else {
        const nextCadets = [newCadet, ...cadets];
        await commitDemoAudit({
          ...auditSpec,
          summary: `Mendaftarkan Taruna ${fullName} (NISN ${nisn}, Kelas ${className}); kontak wali disimpan di koleksi terpisah`,
          persist: { cadets: nextCadets },
          apply: () => setCadets(nextCadets),
        });
      }

      notify(`Master Taruna ${fullName} (${className}) berhasil disimpan.`);
      return true;
    },
    [currentUser, classes, mode, cadets, commitCloudAudit, commitDemoAudit, notify, notifyError]
  );

  /**
   * Impor massal taruna dari CSV terverifikasi UI (`validateCadetImport`).
   * Divalidasi ulang di sini (NISN 10 digit + duplikat) agar pemanggil lain
   * tidak bisa melewati gerbang. Cloud: batch berisi maks 449 tulisan
   * (taruna ber-kontak wali dihitung 2: cadets + cadetContacts; sisa slot
   * untuk entri audit) — batas aman di bawah 500 tulis/batch Firestore.
   * Kegagalan di tengah jalan berhenti dan melaporkan jumlah yang sudah
   * masuk. Demo: satu entri audit lokal.
   */
  const importCadets = useCallback(
    async (drafts: CadetImportDraft[]): Promise<number> => {
      if (!currentUser || !canPerformAction(currentUser.role, 'manage_master_data')) {
        notifyError('Akses ditolak: hanya Admin Sistem yang berwenang mengimpor master data taruna.');
        return 0;
      }
      if (drafts.length === 0) return 0;
      const seen = new Set<string>();
      const offender = drafts.find((d) => {
        if (!isValidNisn(d.nisn) || seen.has(d.nisn) || cadets.some((c) => c.nisn === d.nisn)) return true;
        seen.add(d.nisn);
        return false;
      });
      if (offender) {
        notifyError(`Impor dibatalkan: NISN ${offender.nisn} tidak valid (10 digit) atau sudah terdaftar.`);
        return 0;
      }

      const nowIso = new Date().toISOString();
      const newCadets: Cadet[] = drafts.map((draft) => ({
        id: makeDocId('cadet'),
        nisn: draft.nisn,
        fullName: draft.fullName,
        classId: draft.classId,
        className: draft.className,
        major: draft.major,
        guardianName: draft.guardianName,
        guardianPhonePlain: draft.guardianPhone,
        ...(draft.entryYear !== undefined ? { entryYear: draft.entryYear } : {}),
        status: 'aktif',
        schoolId: SCHOOL_ID,
        createdBy: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));

      if (mode === 'demo') {
        const nextCadets = [...newCadets, ...cadets];
        await commitDemoAudit({
          action: 'kelola_taruna',
          entityType: 'cadet',
          entityId: newCadets[0].id,
          summary: `Impor massal ${newCadets.length} taruna dari CSV`,
          amount: 0,
          persist: { cadets: nextCadets },
          apply: () => setCadets(nextCadets),
        });
        notify(`Impor massal berhasil: ${newCadets.length} taruna ditambahkan.`);
        return newCadets.length;
      }

      const chunks: Cadet[][] = [];
      let currentChunk: Cadet[] = [];
      let plannedWrites = 0;
      for (const cadet of newCadets) {
        const writes = cadet.guardianPhonePlain ? 2 : 1;
        if (plannedWrites + writes > 449 && currentChunk.length > 0) {
          chunks.push(currentChunk);
          currentChunk = [];
          plannedWrites = 0;
        }
        currentChunk.push(cadet);
        plannedWrites += writes;
      }
      if (currentChunk.length > 0) chunks.push(currentChunk);
      let imported = 0;
      try {
        for (let i = 0; i < chunks.length; i += 1) {
          const chunk = chunks[i];
          const batch = writeBatch(db);
          for (const cadet of chunk) {
            const { id: _id, guardianPhonePlain: plain, ...payload } = cadet;
            batch.set(doc(db, 'cadets', cadet.id), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            if (plain) {
              batch.set(doc(db, CADET_CONTACT_COLLECTION, cadet.id), {
                ...buildCadetContactDoc(plain, currentUser.uid),
                updatedAt: serverTimestamp(),
              });
            }
          }
          const entry = await buildAuditLogEntry(
            currentUser,
            'kelola_taruna',
            'cadet',
            chunk[0].id,
            `Impor massal taruna: ${chunk.length} data (batch ${i + 1}/${chunks.length})`,
            0
          );
          stageAuditLog(batch, entry);
          await batch.commit();
          confirmAuditLogEntry(entry);
          imported += chunk.length;
        }
      } catch (err) {
        rollbackAuditChainHead();
        // handleFirestoreError melempar (never): kode setelahnya tidak pernah
        // jalan, jadi jumlah yang sudah masuk wajib ikut di pesan errornya.
        handleFirestoreError(err, OperationType.CREATE, `cadets (impor parsial: ${imported} dari ${newCadets.length} taruna sudah masuk sebelum gagal)`);
      }
      notify(`Impor massal berhasil: ${imported} taruna ditambahkan.`);
      return imported;
    },
    [currentUser, mode, cadets, commitDemoAudit, notify, notifyError]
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

      const nisn = input.nisn.trim().slice(0, 30);
      const fullName = input.fullName.trim().slice(0, 100);
      const selectedClass = input.classId ? classes.find((c) => c.id === input.classId) : undefined;
      const classId = selectedClass?.id ?? (input.classId?.trim() || existingCadet.classId || '');
      const className = (selectedClass?.name ?? input.className).trim().slice(0, 30);
      const major = selectedClass?.major ?? input.major;
      const guardianName = input.guardianName.trim().slice(0, 100);
      const entryYear = Number(input.entryYear);
      const newPhone = input.guardianPhone?.trim() || '';

      if (!isValidNisn(nisn) || fullName.length < 2 || className.length < 2 || guardianName.length < 2 || !Number.isInteger(entryYear) || entryYear < 2000 || entryYear > 2100) {
        notifyError('Lengkapi NISN (10 digit angka), Nama Taruna, Kelas, Nama Wali Murid, dan Tahun Masuk (2000–2100) dengan benar.');
        return false;
      }
      if (cadets.some((c) => c.id !== cadetId && c.nisn === nisn)) {
        notifyError(`NISN ${nisn} sudah terdaftar untuk taruna lain.`);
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_taruna',
        entityType: 'cadet',
        entityId: cadetId,
        summary: `Memperbarui master data Taruna ${fullName} (NISN ${nisn}, Kelas ${className})`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `cadets/${cadetId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'cadets', cadetId), {
              nisn,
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
          },
        });
      } else {
        const nextCadets = cadets.map((c) =>
          c.id === cadetId
            ? {
                ...c,
                nisn,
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
        await commitDemoAudit({
          ...auditSpec,
          persist: { cadets: nextCadets },
          apply: () => setCadets(nextCadets),
        });
      }

      notify(`Data Taruna ${fullName} berhasil diperbarui.`);
      return true;
    },
    [currentUser, cadets, classes, invoices, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_taruna',
        entityType: 'cadet',
        entityId: cadetId,
        summary: `Menghapus master data Taruna ${target.fullName} (NISN ${target.nisn})`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.DELETE,
          errorPath: `cadets/${cadetId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.delete(doc(db, 'cadets', cadetId));
            // K-2: hapus juga dokumen kontak wali agar PII tidak tertinggal yatim.
            batch.delete(doc(db, CADET_CONTACT_COLLECTION, cadetId));
          },
        });
      } else {
        const nextCadets = cadets.filter((c) => c.id !== cadetId);
        await commitDemoAudit({
          ...auditSpec,
          persist: { cadets: nextCadets },
          apply: () => setCadets(nextCadets),
        });
      }

      notify(`Data Taruna ${target.fullName} berhasil dihapus.`);
      return true;
    },
    [currentUser, cadets, invoices, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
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

      const auditSpec: MasterAuditSpec = {
        action: 'kelola_taruna',
        entityType: 'cadet',
        entityId: cadetId,
        summary: `Memperbarui status akademik ${cadet.fullName} menjadi ${status}`,
        amount: 0,
      };
      if (mode === 'cloud') {
        await commitCloudAudit({
          actor: currentUser,
          operation: OperationType.UPDATE,
          errorPath: `cadets/${cadetId}`,
          ...auditSpec,
          writes: (batch) => {
            batch.update(doc(db, 'cadets', cadetId), { status, updatedAt: serverTimestamp() });
          },
        });
      } else {
        const nextCadets = cadets.map((c) =>
          c.id === cadetId ? { ...c, status, updatedAt: new Date().toISOString() } : c
        );
        await commitDemoAudit({
          ...auditSpec,
          persist: { cadets: nextCadets },
          apply: () => setCadets(nextCadets),
        });
      }

      notify(`Status Taruna ${cadet.fullName} diperbarui menjadi ${status.replace('_', ' ').toUpperCase()}.`);
      return true;
    },
    [currentUser, cadets, invoices, mode, commitCloudAudit, commitDemoAudit, notify, notifyError]
  );

  return { updateStandardCadetCohortAmount, addCategory, updateCategory, toggleCategoryActive, deleteCategory, syncStandardCadetFeeCategories, addFundSource, updateFundSourceDetails, updateFundSourceOpeningBalance, toggleFundSourceActive, deleteFundSource, addClass, updateClass, toggleClassActive, deleteClass, renameMajor, addMajor, addCadet, importCadets, updateCadet, deleteCadet, updateCadetStatus };
}
