import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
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

function contextSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return contextSourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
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

test('S6: kepala audit dimajukan hanya setelah commit dikonfirmasi', () => {
  const chain = readFileSync(`${root}/src/context/auditChain.ts`, 'utf8');
  const writer = readFileSync(`${root}/src/context/auditLogWriter.ts`, 'utf8');
  assert.match(chain, /let chainQueue: Promise<void> = Promise\.resolve\(\);/);
  assert.match(chain, /chainQueue = new Promise<void>/);
  const buildStart = writer.indexOf('export async function buildAuditLogEntries');
  const confirmStart = writer.indexOf('export function confirmAuditLogEntries');
  const rollbackStart = writer.indexOf('export function rollbackAuditChainHead');
  assert.ok(buildStart >= 0 && confirmStart > buildStart && rollbackStart > confirmStart);
  const buildBody = writer.slice(buildStart, confirmStart);
  const confirmBody = writer.slice(confirmStart, rollbackStart);
  const rollbackBody = writer.slice(rollbackStart, writer.indexOf('/**', rollbackStart));
  assert.match(buildBody, /acquireAuditChainLock\(\)/);
  assert.match(buildBody, /setAuditChainHead\(await fetchAuditChainHead\(\)\)/, 'bootstrap awal wajib berasal dari server');
  assert.doesNotMatch(buildBody, /setAuditChainHead\(\{/, 'membangun entry tidak boleh memajukan kepala');
  assert.match(confirmBody, /setAuditChainHead\(\{ id: pending\.logId, hash: pending\.integrityHash \}\)/);
  assert.match(confirmBody, /pending\.release\(\)/);
  assert.match(rollbackBody, /resetAuditChainHead\(\)/);
  assert.match(rollbackBody, /pending\?\.release\(\)/);

  let auditedBuilderSites = 0;
  for (const path of contextSourceFiles(join(root, 'src', 'context'))) {
    if (path.endsWith('auditLogWriter.ts')) continue;
    let inImport = false;
    const source = readFileSync(path, 'utf8')
      .split(/\r?\n/)
      .filter((line) => {
        if (!inImport && /^\s*import\b/.test(line)) {
          inImport = !/;\s*$/.test(line);
          return false;
        }
        if (inImport) {
          if (/;\s*$/.test(line)) inImport = false;
          return false;
        }
        return true;
      })
      .join('\n');
    const builds = (source.match(/\bawait\s+buildAuditLogEntr(?:y|ies)\(/g) ?? []).length;
    if (builds === 0) continue;
    auditedBuilderSites += builds;
    const confirmations = (source.match(/\bconfirmAuditLogEntr(?:y|ies)\(/g) ?? []).length;
    assert.equal(
      confirmations,
      builds,
      `${path}: setiap builder audit harus punya konfirmasi pasca-commit; jangan biarkan lock tertahan.`
    );
  }
  assert.ok(auditedBuilderSites > 10, `Pemindai harus menemukan semua pemanggil builder audit (found ${auditedBuilderSites}).`);

  const closing = readFileSync(`${root}/src/context/useClosingMutations.ts`, 'utf8');
  const commit = closing.indexOf('await batch.commit();');
  const advance = closing.indexOf('setAuditChainHead({', commit);
  const release = closing.indexOf('releaseAuditLock();', advance);
  assert.ok(commit >= 0 && advance > commit && release > advance, 'tutup buku mengonfirmasi head dan melepas lock setelah commit');
  assert.match(closing.slice(closing.indexOf('} catch (err) {', release)), /rollbackAuditChainHead\(\);[\s\S]*?releaseAuditLock\?\.\(\)/);
});
