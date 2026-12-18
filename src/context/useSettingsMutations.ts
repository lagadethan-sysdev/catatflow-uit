import { useCallback } from 'react';

import {
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AuditAction,
  AuditLog,
  SCHOOL_ID,
  StaffInvite,
  UserProfile,
  UserRole,
} from '../types/finance';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';

import {
  canPerformAction,
  emailToInviteId,
} from '../utils/financeRules';
import { SeedBundle } from '../data/seedData';
import {
  AppMode,
  CreateStaffAccountInput,
} from './financeContextTypes';

import { buildAuditLogEntry, confirmAuditLogEntry, rollbackAuditChainHead, stageAuditLog } from './auditLogWriter';

import type { Dispatch, SetStateAction } from 'react';

/**
 * Mutasi pengaturan akun & peran staf: buat akun, undangan (ubah/hapus),
 * dan ubah peran. Dipindah dari FinanceContext.tsx (slice refactor
 * langkah 6: mutasi domain settings/users); isi identik byte dengan
 * aslinya.
 */
type Props = {
  mode: AppMode;
  currentUser: UserProfile | null;
  users: UserProfile[];
  staffInvites: StaffInvite[];
  auditLogs: AuditLog[];
  setUsers: Dispatch<SetStateAction<UserProfile[]>>;
  setStaffInvites: Dispatch<SetStateAction<StaffInvite[]>>;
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

export function useSettingsMutations({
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
}: Props) {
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
          confirmAuditLogEntry(inviteLog);
        } catch (err) {
          rollbackAuditChainHead();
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
          const entry = await buildAuditLogEntry(
            currentUser,
            'ubah_peran',
            'staffInvite',
            inviteId,
            `Memperbarui akun pra-registrasi ${target.displayName} (${target.email}) menjadi ${role} (${active ? 'Aktif' : 'Nonaktif'})`,
            0
          );
          const batch = writeBatch(db);
          batch.update(doc(db, 'staffInvites', inviteId), {
            role,
            active,
            updatedAt: serverTimestamp(),
          });
          stageAuditLog(batch, entry);
          await batch.commit();
          confirmAuditLogEntry(entry);
        } catch (err) {
          rollbackAuditChainHead();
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
          confirmAuditLogEntry(entry);
        } catch (err) {
          rollbackAuditChainHead();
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
          confirmAuditLogEntry(roleLog);
        } catch (err) {
          rollbackAuditChainHead();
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

  return { createStaffAccount, updateStaffInvite, deleteStaffInvite, updateUserRole };
}
