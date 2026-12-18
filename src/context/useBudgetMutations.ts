import { useCallback } from 'react';

import {
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  Budget,
  Cadet,
  Cashflow,
  Category,
  Invoice,
  SCHOOL_ID,
  UserProfile,
} from '../types/finance';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  canPerformAction,
  formatIDR,
} from '../utils/financeRules';
import { SeedBundle } from '../data/seedData';
import {
  AppMode,
  UpsertBudgetInput,
} from './financeContextTypes';

import { buildAuditLogEntry, confirmAuditLogEntry, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Mutasi pagu anggaran (upsertBudget). Dipindah dari FinanceContext.tsx
 * (slice refactor langkah 6: mutasi domain budget); isi identik byte
 * dengan aslinya.
 */
type Props = {
  mode: AppMode;
  currentUser: UserProfile | null;
  users: UserProfile[];
  cadets: Cadet[];
  categories: Category[];
  cashflows: Cashflow[];
  invoices: Invoice[];
  budgets: Budget[];
  auditLogs: AuditLog[];
  setBudgets: Dispatch<SetStateAction<Budget[]>>;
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

export function useBudgetMutations({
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
}: Props) {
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
          confirmAuditLogEntry(budgetLog);
        } catch (err) {
          rollbackAuditChainHead();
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

  return { upsertBudget };
}
