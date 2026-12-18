import test from 'node:test';
import assert from 'node:assert/strict';

import { buildBankBookRows, buildBankStatementRows } from './pdfReports';
import type { BankStatementMutation, Cashflow } from '../types/finance';

const tx = (over: Partial<Cashflow>): Cashflow =>
  ({
    id: 'tx-1',
    type: 'pemasukan',
    categoryId: 'cat-1',
    categoryName: 'Iuran SPP',
    amount: 250000,
    date: '2026-12-04',
    periodMonth: '2026-12',
    description: 'Cicilan SPP',
    referenceNo: 'KM-202612-001',
    paymentMethod: 'transfer',
    fundSourceId: 'fund-1',
    fundSourceName: 'Bank Operasional',
    proofStatus: 'ada_bukti',
    proofDataUrl: '',
    proofFileName: '',
    proofRefPath: 'proofFiles/tx-1',
    proofReason: '',
    bankReconciled: true,
    bankStatementRef: 'RK-001',
    bankReconciledAt: '2026-12-05',
    bankReconciledBy: 'Bendahara Uji',
    isCorrection: false,
    correctionOfId: '',
    correctionReason: '',
    invoiceId: 'inv-1',
    cadetId: 'cadet-1',
    recordedBy: 'bendahara_uid',
    recordedByName: 'Bendahara Uji',
    integrityHash: '',
    hashVersion: 3,
    schoolId: 'SMK-MARITIM-KUPANG',
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
    ...over,
  }) as Cashflow;

const stmt = (over: Partial<BankStatementMutation>): BankStatementMutation =>
  ({
    id: 'stmt-1',
    date: '2026-12-04',
    periodMonth: '2026-12',
    fundSourceId: 'fund-1',
    fundSourceName: 'Bank Operasional',
    type: 'pemasukan',
    amount: 250000,
    description: 'TRF SPP',
    statementRef: 'RK-001',
    matchedCashflowId: 'tx-1',
    schoolId: 'SMK-MARITIM-KUPANG',
    createdBy: 'bendahara_uid',
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
    ...over,
  }) as BankStatementMutation;

test('buildBankBookRows: kolom masuk/keluar dan status dari data transaksi', () => {
  const rows = buildBankBookRows([
    tx({}),
    tx({ id: 'tx-2', type: 'pengeluaran', proofStatus: 'tanpa_bukti', bankReconciled: false, bankStatementRef: '', amount: 75000 }),
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0][3], 'Ada Bukti');
  assert.equal(rows[0][4], 'Cocok (RK-001)');
  assert.match(rows[0][5], /Rp\s250\.000/);
  assert.equal(rows[0][6], '-');
  assert.equal(rows[1][3], 'TANPA BUKTI');
  assert.equal(rows[1][4], 'Belum Cocok');
  assert.equal(rows[1][5], '-');
  assert.match(rows[1][6], /Rp\s75\.000/);
  assert.deepEqual(buildBankBookRows([]), [['-', '-', 'Tidak ada mutasi buku bank pada periode ini', '-', '-', '-', '-']]);
});

test('buildBankStatementRows: tanda nominal mengikuti arah dan status pencocokan', () => {
  const rows = buildBankStatementRows([
    stmt({}),
    stmt({ id: 'stmt-2', type: 'pengeluaran', amount: 50000, matchedCashflowId: '' }),
  ]);
  assert.equal(rows[0][4], 'Sudah Cocok Buku');
  assert.match(rows[0][5], /^\+Rp\s250\.000/);
  assert.equal(rows[1][4], 'Belum Tercatat di Buku');
  assert.match(rows[1][5], /^-Rp\s50\.000/);
  assert.deepEqual(buildBankStatementRows([]), [['-', '-', '-', 'Belum ada baris mutasi rekening koran diinput', '-', '-']]);
});
