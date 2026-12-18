import type { AuditAction, AuditLog, UserProfile } from '../types/finance';
import { computeAuditLogHash, HASH_VERSION, isVerifiableHash } from '../services/integrity';

/**
 * Logika rantai audit yang murni: kepala terakhir, serialisasi build, dan
 * pembentukan dokumen. Dipisahkan dari `FinanceContext` agar cloud dan demo
 * memakai builder yang sama serta bisa diuji tanpa Firebase.
 */
export interface AuditChainHead {
  id: string;
  hash: string;
}

export function latestAuditLog(logs: AuditLog[]): AuditLog | undefined {
  let latest: AuditLog | undefined;
  for (const log of logs) {
    if (
      !latest ||
      log.createdAt > latest.createdAt ||
      (log.createdAt === latest.createdAt && log.id > latest.id)
    ) {
      latest = log;
    }
  }
  return latest;
}

export function headOf(logs: AuditLog[]): AuditChainHead | null {
  const latest = latestAuditLog(logs);
  // Entri lama tanpa SHA-256 yang sah tidak bisa menjadi pendahulu rantai.
  return latest && isVerifiableHash(latest.integrityHash)
    ? { id: latest.id, hash: latest.integrityHash }
    : null;
}

// shortcut: commit tetap di luar antrean, jadi commit yang datang tidak berurutan
// bisa ditolak rules `exists(prevLogId)`; pengguna melihat error lalu mengulang.
// Upgrade ke backend transaksional bila ini terjadi sering.
let chainHead: AuditChainHead | null = null;
let chainQueue: Promise<void> = Promise.resolve();

export async function acquireAuditChainLock(): Promise<() => void> {
  const previous = chainQueue;
  let release!: () => void;
  chainQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  return release;
}

export function getAuditChainHead(): AuditChainHead | null {
  return chainHead;
}

export function setAuditChainHead(head: AuditChainHead | null): void {
  chainHead = head;
}

export function resetAuditChainHead(): void {
  chainHead = null;
}

export function withAuditChainLock<T>(work: () => Promise<T>): Promise<T> {
  return acquireAuditChainLock().then(async (release) => {
    try {
      return await work();
    } finally {
      release();
    }
  });
}

export interface AuditEntryInput {
  logId: string;
  actor: Pick<UserProfile, 'uid' | 'email' | 'displayName' | 'role'>;
  action: AuditAction;
  entityType: string;
  entityId: string;
  summary: string;
  amount: number;
  prevLogId: string;
  prevHash: string;
  schoolId: string;
  createdAt: unknown;
}

/**
 * Membentuk field `auditLogs` dengan hash kanonik tunggal. `createdAt` dibiarkan
 * generik karena jalur cloud memakai `serverTimestamp()` dan demo memakai ISO.
 */
export async function createAuditEntry(params: AuditEntryInput): Promise<{
  logId: string;
  integrityHash: string;
  data: Record<string, unknown>;
}> {
  const summary = params.summary.slice(0, 300);
  const integrityHash = await computeAuditLogHash({
    id: params.logId,
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorName: params.actor.displayName,
    actorRole: params.actor.role,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    summary,
    amount: params.amount,
    prevLogId: params.prevLogId,
    prevHash: params.prevHash,
    hashVersion: HASH_VERSION,
  });
  return {
    logId: params.logId,
    integrityHash,
    data: {
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorName: params.actor.displayName,
      actorRole: params.actor.role,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      summary,
      amount: params.amount,
      integrityHash,
      prevLogId: params.prevLogId,
      prevHash: params.prevHash,
      hashVersion: HASH_VERSION,
      schoolId: params.schoolId,
      createdAt: params.createdAt,
    },
  };
}
