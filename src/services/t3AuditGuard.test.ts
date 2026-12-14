import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAuditEntry } from '../context/auditChain';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]services[\\/]t3AuditGuard\.test\.ts$/, '');
const rules = readFileSync(`${root}/firestore.rules`, 'utf8');
const spec = readFileSync(`${root}/security_spec.md`, 'utf8');

function auditLogBlock(): string {
  const start = rules.indexOf('match /auditLogs/{logId}');
  assert.notEqual(start, -1);
  return rules.slice(start);
}

test('T-3: create auditLogs memakai validasi identitas, bukan hanya actorUid', () => {
  const block = auditLogBlock();
  assert.match(block, /incoming\(\)\.actorUid == request\.auth\.uid/);
  assert.match(block, /auditActorIdentityValid\(\)/);
});

test('T-3: actorRole dan actorEmail cocok dengan profil penulis', () => {
  const start = rules.indexOf('function auditActorMatchesProfile');
  assert.notEqual(start, -1);
  const helper = rules.slice(start, rules.indexOf('\n    }', start));
  assert.match(helper, /incoming\(\)\.actorRole == profile\.role/);
  assert.match(helper, /incoming\(\)\.actorEmail == profile\.email/);
  assert.equal((helper.match(/get\(/g) ?? []).length, 0, 'helper menerima profil, bukan memanggil get() berulang');
});

test('T-3: admin bootstrap tanpa profil tetap punya jalur sah', () => {
  const start = rules.indexOf('function auditActorIdentityValid');
  assert.notEqual(start, -1);
  const helper = rules.slice(start, rules.indexOf('\n    }', start));
  assert.match(helper, /isBootstrappedAdmin\(\)/);
  assert.match(helper, /incoming\(\)\.actorRole == 'admin'/);
  assert.match(helper, /request\.auth\.token\.email/);
  assert.match(helper, /hasStaffProfile\(\) && auditActorMatchesProfile\(getStaffData\(\)\)/);
  assert.equal((helper.match(/getStaffData\(\)/g) ?? []).length, 1);
});

test('T-3: spek keamanan menyatakan identitas audit berasal dari server', () => {
  assert.match(spec, /actorRole/);
  assert.match(spec, /token|profil|profile|server/i);
});

test('S3: spek jujur bahwa rules tidak bisa memaksa audit untuk direct REST', () => {
  assert.match(spec, /operations performed through this application are audited/i);
  assert.match(spec, /cannot require that a financial write also creates an audit document/i);
  assert.match(spec, /Cloud Functions|backend/i);
});

test('S6: builder audit tunggal menyalin identitas aktor, ringkasan, dan hash', async () => {
  const entry = await createAuditEntry({
    logId: 'log-audit-1',
    actor: {
      uid: 'uid-bendahara',
      email: 'bendahara@sekolah.id',
      displayName: 'Bendahara Sekolah',
      role: 'bendahara',
    },
    action: 'kelola_taruna',
    entityType: 'cadet',
    entityId: 'cadet-1',
    summary: 'x'.repeat(400),
    amount: 0,
    prevLogId: '',
    prevHash: '',
    schoolId: 'SMK-MARITIM-KUPANG',
    createdAt: '2026-12-04T00:00:00.000Z',
  });
  assert.equal(entry.data.actorUid, 'uid-bendahara');
  assert.equal(entry.data.actorRole, 'bendahara');
  assert.equal((entry.data.summary as string).length, 300);
  assert.equal(entry.data.prevLogId, '');
  assert.match(entry.integrityHash, /^[a-f0-9]{64}$/);
  assert.equal(entry.data.integrityHash, entry.integrityHash);
});

test('S6: build audit diserialkan dan kepala rantai dimajukan sebelum build berikutnya', () => {
  const chain = readFileSync(`${root}/src/context/auditChain.ts`, 'utf8');
  const context = readFileSync(`${root}/src/context/FinanceContext.tsx`, 'utf8');
  // buildAuditLogEntry dipindah ke auditLogWriter.ts (slice refactor); assertion tidak diubah.
  const writer = readFileSync(`${root}/src/context/auditLogWriter.ts`, 'utf8');
  assert.match(chain, /let chainQueue: Promise<void> = Promise\.resolve\(\);/);
  assert.match(chain, /chainQueue = run\.then\(/);
  const start = writer.indexOf('async function buildAuditLogEntry');
  assert.notEqual(start, -1);
  const body = writer.slice(start, writer.indexOf('\n}', start));
  assert.match(body, /return withAuditChainLock\(async \(\) => \{/);
  const advance = body.indexOf('setAuditChainHead({ id: entry.logId, hash: entry.integrityHash })');
  assert.ok(advance >= 0, 'kepala rantai harus dimajukan setelah hash dihitung');
  assert.ok(body.indexOf('return {', advance) > advance, 'kepala dimajukan sebelum entry dikembalikan');
  assert.match(context, /await batch\.commit\(\);[\s\S]*?\} catch \(err\) \{[\s\S]*?rollbackAuditChainHead\(\)/, 'kegagalan commit harus mereset kepala rantai');
});
