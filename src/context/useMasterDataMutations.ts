import { useCallback } from 'react';

import {
  doc,
  deleteField,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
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
  evaluateCadetClearance,
  formatIDR,
  getTodayISO,
  isCadetFeeCategory,
} from '../utils/financeRules';
import { SeedBundle } from '../data/seedData';
import {
  AddCadetInput,
  AddCategoryInput,
  AddFundSourceInput,
  AppMode,
  SchoolClassInput,
  UpdateCadetInput,
} from './financeContextTypes';
import { makeDocId } from './financeContextUtils';
import { buildAuditLogEntry, stageAuditLog } from './auditLogWriter';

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
  cashflows: Cashflow[];
  invoices: Invoice[];
  budgets: Budget[];
  auditLogs: AuditLog[];
  setCategories: Dispatch<SetStateAction<Category[]>>;
  setFundSources: Dispatch<SetStateAction<FundSource[]>>;
  setClasses: Dispatch<SetStateAction<SchoolClass[]>>;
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

export function useMasterDataMutations({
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
}: Props) {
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

  return { updateStandardCadetCohortAmount, addCategory, updateCategory, toggleCategoryActive, deleteCategory, syncStandardCadetFeeCategories, addFundSource, updateFundSourceDetails, updateFundSourceOpeningBalance, toggleFundSourceActive, deleteFundSource, addClass, updateClass, toggleClassActive, deleteClass, renameMajor, addCadet, updateCadet, deleteCadet, updateCadetStatus };
}
