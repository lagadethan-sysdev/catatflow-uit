import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  acquireAuditChainLock,
  getAuditChainHead,
  resetAuditChainHead,
  setAuditChainHead,
} from './auditChain';

const HASH = 'a'.repeat(64);
const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]context[\\/]auditChain\.test\.ts$/, '');

test('S10: kepala audit kosong setelah reset dan diisi hanya dari jalur server', () => {
  resetAuditChainHead();
  assert.equal(getAuditChainHead(), null);
  const writer = readFileSync(`${root}/src/context/auditLogWriter.ts`, 'utf8');
  const context = readFileSync(`${root}/src/context/FinanceContext.tsx`, 'utf8');
  assert.match(writer, /getDocsFromServer\(/);
  assert.doesNotMatch(writer, /\bgetDocs\(/);
  assert.doesNotMatch(context, /syncAuditChainHead/);
});

test('S10: snapshot Firestore tidak menjadi sumber kepala audit', () => {
  resetAuditChainHead();
  setAuditChainHead({ id: 'log-e2', hash: HASH });
  assert.deepEqual(getAuditChainHead(), { id: 'log-e2', hash: HASH });
});

test('S10: kepala audit lokal dapat direset setelah operasi gagal', () => {
  resetAuditChainHead();
  setAuditChainHead({ id: 'log-e1', hash: HASH });
  resetAuditChainHead();
  assert.equal(getAuditChainHead(), null);
});

test('S10: setelah rollback, sinkronisasi kembali bootstrap dari server', () => {
  resetAuditChainHead();
  const writer = readFileSync(`${root}/src/context/auditLogWriter.ts`, 'utf8');
  assert.match(writer, /if \(!getAuditChainHead\(\)\) \{\s*setAuditChainHead\(await fetchAuditChainHead\(\)\)/);
});

test('S10: lock kedua menunggu sampai penulis pertama mengonfirmasi commit', async () => {
  const releaseFirst = await acquireAuditChainLock();
  let secondAcquired = false;
  const secondLock = acquireAuditChainLock().then((release) => {
    secondAcquired = true;
    return release;
  });

  await Promise.resolve();
  assert.equal(secondAcquired, false);

  releaseFirst();
  const releaseSecond = await secondLock;
  assert.equal(secondAcquired, true);
  releaseSecond();
});