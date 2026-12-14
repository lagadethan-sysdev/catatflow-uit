import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReferenceNo, referenceCounterId } from '../utils/financeRules';

test('referenceCounterId: prefix + bulan tanpa tanda hubung', () => {
  assert.equal(referenceCounterId('KM', '2026-11'), 'ref-KM-202611');
  assert.equal(referenceCounterId('KWT', '2026-01'), 'ref-KWT-202601');
});

test('formatReferenceNo: nomor urut 3 digit', () => {
  assert.equal(formatReferenceNo('KM', '2026-11', 1), 'KM-202611-001');
  assert.equal(formatReferenceNo('KWT', '2026-11', 42), 'KWT-202611-042');
  assert.equal(formatReferenceNo('PJR', '2026-11', 1000), 'PJR-202611-1000');
});
