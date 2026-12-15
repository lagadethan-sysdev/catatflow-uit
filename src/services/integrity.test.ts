import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildAuditAnchor,
  buildAuditLogHashInput,
  buildCashflowHashInput,
  computeAuditLogHash,
  computeClosingDigest,
  computeCashflowHash,
  HASH_VERSION,
  INTEGRITY_LABELS,
  isVerifiableHash,
  summarizeVerdicts,
  verifyAuditChain,
  verifyAuditLogIntegrity,
  verifyCashflowIntegrity,
  verifyClosingIntegrity,
} from './integrity';

const tx = {
  id: 'tx-k4-01',
  type: 'pemasukan' as const,
  amount: 450000,
  date: '2026-12-02',
  referenceNo: 'KM-12-001',
  categoryId: 'cat-spp',
  fundSourceId: 'fund-spp',
  hashVersion: HASH_VERSION,
};

const log = {
  id: 'log-k4-01',
  actorUid: 'uid-admin',
  actorEmail: 'admin@sekolah.id',
  actorName: 'Admin Uji',
  actorRole: 'admin',
  action: 'catat_transaksi',
  entityType: 'cashflow',
  entityId: tx.id,
  summary: 'Mencatat penerimaan SPP taruna',
  amount: tx.amount,
  hashVersion: HASH_VERSION,
};

test('K-4: hash cashflow diverifikasi cocok setelah ditulis, dan gagal bila nominal diubah', async () => {
  const integrityHash = await computeCashflowHash(tx);
  assert.match(integrityHash, /^[0-9a-f]{64}$/);

  const verdict = await verifyCashflowIntegrity({ ...tx, integrityHash });
  assert.equal(verdict.status, 'cocok');
  assert.equal(verdict.computed, integrityHash);

  const tampered = await verifyCashflowIntegrity({ ...tx, amount: 999999, integrityHash });
  assert.equal(tampered.status, 'tidak_cocok');
  assert.notEqual(tampered.computed, integrityHash);
});

test('K-4: perubahan field yang memang diizinkan berubah tidak memicu alarm palsu', async () => {
  const integrityHash = await computeCashflowHash(tx);
  const changedAfterReconciliation = {
    ...tx,
    bankReconciled: true,
    proofStatus: 'ada_bukti' as const,
    proofRefPath: 'proofFiles/tx-k4-01',
    correctionReason: 'koreksi tanpa mengubah identitas finansial',
    integrityHash,
  };
  const verdict = await verifyCashflowIntegrity(changedAfterReconciliation);
  assert.equal(verdict.status, 'cocok');
});

test('K-4: hash audit log diverifikasi cocok, dan gagal bila uraian diubah', async () => {
  const integrityHash = await computeAuditLogHash(log);
  const verdict = await verifyAuditLogIntegrity({ ...log, integrityHash });
  assert.equal(verdict.status, 'cocok');

  const tampered = await verifyAuditLogIntegrity({
    ...log,
    summary: 'Mencatat penerimaan SPP taruna (disunting diam-diam)',
    integrityHash,
  });
  assert.equal(tampered.status, 'tidak_cocok');
});

test('K-4: hash lama/asing diberi status tanpa_hash, bukan dianggap cocok', async () => {
  assert.equal(isVerifiableHash(undefined), false);
  assert.equal(isVerifiableHash('abc123'), false);
  assert.equal(isVerifiableHash(`x${'a'.repeat(63)}`), false);
  assert.equal(isVerifiableHash('a'.repeat(64)), true);

  const legacy = await verifyCashflowIntegrity({ ...tx, integrityHash: 'legacy-checksum' });
  assert.equal(legacy.status, 'tanpa_hash');
  assert.equal(INTEGRITY_LABELS[legacy.status], 'Tanpa Hash');
});

test('K-4: hash 64-hex dari skema lama tanpa hashVersion tidak dilabeli "Tidak Cocok"', async () => {
  const oldStyleHash = 'a'.repeat(64);
  const cash = await verifyCashflowIntegrity({
    ...tx,
    hashVersion: undefined,
    integrityHash: oldStyleHash,
  });
  assert.equal(cash.status, 'tanpa_hash');

  const audit = await verifyAuditLogIntegrity({
    ...log,
    hashVersion: undefined,
    integrityHash: oldStyleHash,
  });
  assert.equal(audit.status, 'tanpa_hash');
});

test('K-4: kanonikalisasi urutan field tidak mengubah hash', async () => {
  assert.deepEqual(buildCashflowHashInput(tx), {
    id: tx.id,
    type: tx.type,
    amount: tx.amount,
    date: tx.date,
    referenceNo: tx.referenceNo,
    categoryId: tx.categoryId,
    fundSourceId: tx.fundSourceId,
    hashVersion: HASH_VERSION,
  });
  assert.deepEqual(buildAuditLogHashInput(log), {
    id: log.id,
    actorUid: log.actorUid,
    actorEmail: log.actorEmail,
    actorName: log.actorName,
    actorRole: log.actorRole,
    action: log.action,
    entityType: log.entityType,
    entityId: log.entityId,
    summary: log.summary,
    amount: log.amount,
    prevLogId: '',
    prevHash: '',
    hashVersion: HASH_VERSION,
  });
});

test('K-4: identitas pelaku ikut di-hash, bukan hanya actorUid', async () => {
  const integrityHash = await computeAuditLogHash(log);
  const tampered = await verifyAuditLogIntegrity({
    ...log,
    actorName: 'Nama Lain',
    integrityHash,
  });
  assert.equal(tampered.status, 'tidak_cocok');
});

test('K-4: ringkasan verifikasi menghitung persentase hanya dari entri yang dapat diverifikasi', async () => {
  const hash = await computeCashflowHash(tx);
  const verdicts = [
    await verifyCashflowIntegrity({ ...tx, integrityHash: hash }),
    await verifyCashflowIntegrity({ ...tx, id: 'tx-k4-02', amount: 1, integrityHash: hash }),
    await verifyCashflowIntegrity({ ...tx, id: 'tx-k4-03', integrityHash: 'lama' }),
  ];
  const summary = summarizeVerdicts(verdicts);
  assert.deepEqual(summary, {
    total: 3,
    cocok: 1,
    tidakCocok: 1,
    tanpaHash: 1,
    gagal: 0,
    persenCocok: 50,
  });
  assert.equal(summarizeVerdicts([]).persenCocok, 0);
});

test('K-4: seluruh penulis hash memakai kanonikalisasi tunggal', () => {
  const here = fileURLToPath(import.meta.url);
  const root = here.replace(/[\\/]src[\\/]services[\\/]integrity\.test\.ts$/, '');
  const context = readFileSync(`${root}/src/context/FinanceContext.tsx`, 'utf8');
  // Mutasi domain pindah ke hook terpisah (slice refactor); seluruh pembacaan
  // sumber di bawah memakai gabungan FinanceContext + semua file mutasi —
  // cakupan diperluas, tidak dilemahkan.
  const mutasiSrc = [
    'useCashflowMutations',
    'useMasterDataMutations',
    'useInvoiceMutations',
    'usePaymentMutations',
    'useAdvanceCalendarMutations',
    'useClosingMutations',
    'useSettingsMutations',
    'useBudgetMutations',
    'useProofBankMutations',
  ]
    .map((f) => readFileSync(`${root}/src/context/${f}.ts`, 'utf8'))
    .join('');
  // Tulisan `auditLogs` kini berada di auditLogWriter.ts (slice refactor).
  const writer = readFileSync(`${root}/src/context/auditLogWriter.ts`, 'utf8');
  const auditChain = readFileSync(`${root}/src/context/auditChain.ts`, 'utf8');
  const seed = readFileSync(`${root}/src/data/seedData.ts`, 'utf8');

  // Pemanggilan langsung ke hash mentah hanya boleh ada di dalam layer `integrity.ts`.
  assert.equal(`${context}${mutasiSrc}`.includes('computeIntegrityHash'), false);
  assert.equal(writer.includes('computeIntegrityHash'), false);
  assert.equal(auditChain.includes('computeIntegrityHash'), false);
  assert.equal(seed.includes('computeIntegrityHash'), false);

  // Semua tulisan `auditLogs` harus lewat `stageAuditLog`, sehingga tidak ada
  // jalur yang bisa menulis audit tanpa hash/rantai dari `buildAuditLogEntry`.
  // Dihitung gabungan FinanceContext + helper: total harus tepat 1 (milik helper).
  const directLogWrites = `${context}${mutasiSrc}${writer}`.match(/\.set\(doc\(db, 'auditLogs'/g) ?? [];
  const stageCalls = `${context}${mutasiSrc}`.match(/stageAuditLog\((batch|transaction),/g) ?? [];
  assert.equal(directLogWrites.length, 1, 'hanya helper stageAuditLog yang boleh menulis auditLogs langsung');
  assert.ok(stageCalls.length >= 20, 'semua jalur tulis audit harus memakai stageAuditLog');
  assert.match(`${context}${mutasiSrc}`, /stageAuditLog\(transaction, entry\)/, 'transaksi bayar wajib menulis audit');
  assert.equal((`${context}${mutasiSrc}${writer}`.match(/setDoc\(doc\(db, 'auditLogs'/g) ?? []).length, 0);

  assert.match(auditChain, /computeAuditLogHash/);
  assert.match(`${context}${mutasiSrc}`, /computeCashflowHash/);
  assert.match(seed, /computeAuditLogHash/);
  assert.match(seed, /computeCashflowHash/);
});

// Rantai hash: `prevHash` ikut di-hash, sehingga perubahan tautan mengubah sidik.
test('K-4: entri berantai mengikat prevHash', async () => {
  const legacy = await computeAuditLogHash(log);
  const chained = await computeAuditLogHash({ ...log, prevLogId: 'log-prev', prevHash: 'a'.repeat(64) });
  assert.notEqual(legacy, chained);

  const verdict = await verifyAuditLogIntegrity({
    ...log,
    prevLogId: 'log-prev',
    prevHash: 'a'.repeat(64),
    integrityHash: chained,
  });
  assert.equal(verdict.status, 'cocok');

  const tamperedLink = await verifyAuditLogIntegrity({
    ...log,
    prevLogId: 'log-prev',
    prevHash: 'b'.repeat(64),
    integrityHash: chained,
  });
  assert.equal(tamperedLink.status, 'tidak_cocok');
});

test('K-4: verifikasi rantai menerima rantai utuh dan menolak tautan yang diputus', async () => {
  const firstHash = await computeAuditLogHash({ ...log, id: 'log-chain-1' });
  const secondHash = await computeAuditLogHash({
    ...log,
    id: 'log-chain-2',
    prevLogId: 'log-chain-1',
    prevHash: firstHash,
  });
  const first = {
    id: 'log-chain-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    integrityHash: firstHash,
    prevLogId: '',
    prevHash: '',
  };
  const second = {
    id: 'log-chain-2',
    createdAt: '2026-12-02T00:00:00.000Z',
    integrityHash: secondHash,
    prevLogId: first.id,
    prevHash: firstHash,
  };

  assert.equal(verifyAuditChain([first, second]).status, 'utuh');
  assert.equal(verifyAuditChain([]).status, 'tanpa_rantai');
  assert.equal(verifyAuditChain([{ ...first, prevHash: '' }]).status, 'tanpa_rantai');

  // Akar baru yang dibuat setelah rantai berjalan = tautan dilewati.
  const rogueRootHash = await computeAuditLogHash({ ...log, id: 'log-chain-3' });
  const rogueRoot = {
    id: 'log-chain-3',
    createdAt: '2026-12-03T00:00:00.000Z',
    integrityHash: rogueRootHash,
    prevLogId: '',
    prevHash: '',
  };
  const bypass = verifyAuditChain([first, second, rogueRoot]);
  assert.equal(bypass.status, 'putus');
  assert.equal(bypass.brokenAt, 'log-chain-3');

  const broken = verifyAuditChain([first, { ...second, prevHash: 'c'.repeat(64) }]);
  assert.equal(broken.status, 'putus');
  assert.equal(broken.brokenAt, 'log-chain-2');

  const forked = verifyAuditChain([
    first,
    second,
    {
      id: 'log-chain-3',
      createdAt: '2026-12-03T00:00:00.000Z',
      integrityHash: await computeAuditLogHash({
        ...log,
        id: 'log-chain-3',
        prevLogId: 'log-chain-1',
        prevHash: firstHash,
      }),
      prevLogId: 'log-chain-1',
      prevHash: firstHash,
    },
  ]);
  assert.equal(forked.status, 'bercabang');
});

test('K-4: jangkar audit memilih kepala terbaru yang ber-hash dan melewati entri tanpa hash', () => {
  const anchor = buildAuditAnchor([
    { id: 'log-lama', createdAt: '2026-12-01T00:00:00.000Z', integrityHash: 'a'.repeat(64) },
    { id: 'log-baru', createdAt: '2026-12-03T00:00:00.000Z', integrityHash: 'b'.repeat(64) },
    { id: 'log-tanpa-hash', createdAt: '2026-12-04T00:00:00.000Z', integrityHash: '' },
  ]);
  assert.equal(anchor.headId, 'log-baru');
  assert.equal(anchor.headHash, 'b'.repeat(64));
  assert.equal(anchor.entryCount, 3);
  assert.equal(anchor.verifiableCount, 2);

  const empty = buildAuditAnchor([]);
  assert.equal(empty.headId, '');
  assert.equal(empty.headHash, '');
});

test('Opsi 2: digest tutup buku stabil dan gagal bila saldo diubah', async () => {
  const base = {
    id: 'close-2026-12',
    periodMonth: '2026-12',
    closingDate: '2026-12-31',
    bookCashBalance: 1000000,
    physicalCashCount: 1000000,
    cashVariance: 0,
    bookBankBalance: 2000000,
    bankStatementBalance: 2000000,
    bankVariance: 0,
    varianceNotes: 'Saldo kas fisik di brankas cocok dengan buku.',
    principalName: 'Kepala Uji',
    treasurerName: 'Bendahara Uji',
    auditChainHeadId: 'log-head-1',
    auditChainHeadHash: 'a'.repeat(64),
  };
  const digest = await computeClosingDigest(base);
  assert.match(digest, /^[0-9a-f]{64}$/);

  const same = await computeClosingDigest({ ...base });
  assert.equal(same, digest);

  // Urutan field tidak boleh mengubah hash.
  const reordered = await computeClosingDigest({
    auditChainHeadHash: base.auditChainHeadHash,
    auditChainHeadId: base.auditChainHeadId,
    treasurerName: base.treasurerName,
    principalName: base.principalName,
    varianceNotes: base.varianceNotes,
    bankVariance: base.bankVariance,
    bankStatementBalance: base.bankStatementBalance,
    bookBankBalance: base.bookBankBalance,
    cashVariance: base.cashVariance,
    physicalCashCount: base.physicalCashCount,
    bookCashBalance: base.bookCashBalance,
    closingDate: base.closingDate,
    periodMonth: base.periodMonth,
    id: base.id,
  });
  assert.equal(reordered, digest);

  const tampered = await computeClosingDigest({ ...base, physicalCashCount: 1000001 });
  assert.notEqual(tampered, digest);
});

test('Opsi 2: verifikasi tutup buku — utuh, isi berubah, jangkar hilang, jangkar tidak cocok', async () => {
  const base = {
    id: 'close-2026-12',
    status: 'closed',
    periodMonth: '2026-12',
    closingDate: '2026-12-31',
    bookCashBalance: 1000000,
    physicalCashCount: 1000000,
    cashVariance: 0,
    bookBankBalance: 2000000,
    bankStatementBalance: 2000000,
    bankVariance: 0,
    varianceNotes: 'Saldo kas fisik di brankas cocok dengan buku.',
    principalName: 'Kepala Uji',
    treasurerName: 'Bendahara Uji',
    auditChainHeadId: 'log-head-1',
    auditChainHeadHash: 'a'.repeat(64),
  };
  const contentDigest = await computeClosingDigest(base);
  const logs = [
    { id: 'log-head-1', integrityHash: 'a'.repeat(64) },
    { id: 'log-head-2', integrityHash: 'b'.repeat(64) },
  ];

  const ok = await verifyClosingIntegrity({ ...base, contentDigest }, logs);
  assert.equal(ok.status, 'utuh');
  assert.equal(ok.computedDigest, contentDigest);

  const changed = await verifyClosingIntegrity(
    { ...base, physicalCashCount: 999, contentDigest },
    logs
  );
  assert.equal(changed.status, 'isi_berubah');

  const missing = await verifyClosingIntegrity({ ...base, contentDigest }, []);
  assert.equal(missing.status, 'jangkar_hilang');

  const wrong = await verifyClosingIntegrity({ ...base, contentDigest }, [
    { id: 'log-head-1', integrityHash: 'f'.repeat(64) },
  ]);
  assert.equal(wrong.status, 'jangkar_tidak_cocok');
});

test('Opsi 2: tutup buku akar rantai (tanpa entri sebelumnya) tetap utuh', async () => {
  const base = {
    id: 'close-2026-11',
    status: 'closed',
    periodMonth: '2026-11',
    closingDate: '2026-11-30',
    bookCashBalance: 0,
    physicalCashCount: 0,
    cashVariance: 0,
    bookBankBalance: 0,
    bankStatementBalance: 0,
    bankVariance: 0,
    varianceNotes: '',
    principalName: 'Kepala Uji',
    treasurerName: 'Bendahara Uji',
    auditChainHeadId: '',
    auditChainHeadHash: '',
  };
  const contentDigest = await computeClosingDigest(base);
  const verdict = await verifyClosingIntegrity({ ...base, contentDigest }, []);
  assert.equal(verdict.status, 'utuh');
  assert.match(verdict.detail, /akar rantai/);
});

test('Opsi 2: draft dan dokumen tanpa sidik dilaporkan tanpa jangkar', async () => {
  const base = {
    id: 'close-2026-10',
    status: 'draft',
    periodMonth: '2026-10',
    closingDate: '2026-10-31',
    bookCashBalance: 1,
    physicalCashCount: 1,
    cashVariance: 0,
    bookBankBalance: 1,
    bankStatementBalance: 1,
    bankVariance: 0,
    varianceNotes: '',
    principalName: 'Kepala Uji',
    treasurerName: 'Bendahara Uji',
  };
  const draft = await verifyClosingIntegrity(base, []);
  assert.equal(draft.status, 'tanpa_jangkar');

  const closedWithoutDigest = await verifyClosingIntegrity({ ...base, status: 'closed' }, []);
  assert.equal(closedWithoutDigest.status, 'tanpa_jangkar');
});
