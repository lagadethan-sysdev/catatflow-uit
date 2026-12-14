import test from 'node:test';
import assert from 'node:assert/strict';
import type { AuditLog } from '../types/finance';
import {
  getAuditChainHead,
  resetAuditChainHead,
  setAuditChainHead,
  syncAuditChainHead,
} from './auditChain';

const HASH = 'a'.repeat(64);

function log(id: string, createdAt: string, hash = HASH): AuditLog {
  return { id, createdAt, integrityHash: hash } as unknown as AuditLog;
}

test('S10: sinkronisasi bootstraps kepala dari server bila belum ada', () => {
  resetAuditChainHead();
  syncAuditChainHead([log('log-2', '2026-11-02T00:00:00.000Z'), log('log-1', '2026-11-01T00:00:00.000Z')]);
  assert.deepEqual(getAuditChainHead(), { id: 'log-2', hash: HASH });
});

test('S10: kepala optimistis TIDAK ditimpa snapshot yang belum memuatnya', () => {
  resetAuditChainHead();
  setAuditChainHead({ id: 'log-e2', hash: HASH });
  // Snapshot lama: hanya berisi entri sampai E1; E2 masih in-flight.
  syncAuditChainHead([log('log-e1', '2026-11-01T00:00:00.000Z')]);
  assert.deepEqual(
    getAuditChainHead(),
    { id: 'log-e2', hash: HASH },
    'menimpa akan membuat mutasi berikutnya bercabang dari E1'
  );
});

test('S10: kepala TETAP maju bila tab lain menulis lebih baru (lintas-tab)', () => {
  resetAuditChainHead();
  setAuditChainHead({ id: 'log-e1', hash: HASH });
  syncAuditChainHead([
    log('log-e9', '2026-11-09T00:00:00.000Z'),
    log('log-e1', '2026-11-01T00:00:00.000Z'),
  ]);
  assert.deepEqual(
    getAuditChainHead(),
    { id: 'log-e9', hash: HASH },
    'kepala lama yang sudah terlihat di data wajib dihitung ulang'
  );
});

test('S10: setelah rollback, sinkronisasi kembali bootstrap dari server', () => {
  resetAuditChainHead();
  syncAuditChainHead([log('log-1', '2026-11-01T00:00:00.000Z')]);
  // Commit gagal → rollbackAuditChainHead() me-reset ke null, lalu snapshot datang.
  resetAuditChainHead();
  syncAuditChainHead([log('log-3', '2026-11-03T00:00:00.000Z')]);
  assert.deepEqual(getAuditChainHead(), { id: 'log-3', hash: HASH });
});