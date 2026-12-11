import test from 'node:test';
import assert from 'node:assert/strict';
import { Timestamp } from 'firebase/firestore';
import { DEMO_STORAGE_ERROR, DEMO_STORAGE_KEY, makeDocId, toIsoString } from './financeContextUtils';

/**
 * Characterization test: mengunci perilaku lama FinanceContext.tsx sebelum
 * helper dipindah. Quirk yang tidak ideal sengaja dipertahankan — perbaikan
 * perilaku harus terpisah dari refactor.
 */

const ISO_NOW = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

test('kunci penyimpanan demo tidak berubah', () => {
  assert.equal(DEMO_STORAGE_KEY, 'sikeu_maritim_kupang_demo_v8');
  assert.ok(DEMO_STORAGE_ERROR.includes('penyimpanan penuh atau diblokir'));
});

test('toIsoString meneruskan string apa adanya', () => {
  assert.equal(toIsoString('2026-12-01T00:00:00.000Z'), '2026-12-01T00:00:00.000Z');
});

test('toIsoString mengubah Timestamp Firestore dan objek toDate ke ISO', () => {
  const d = new Date('2026-11-05T08:15:00.000Z');
  assert.equal(toIsoString(Timestamp.fromDate(d)), d.toISOString());
  assert.equal(toIsoString({ toDate: () => d }), d.toISOString());
});

test('toIsoString jatuh ke waktu sekarang untuk nilai kosong atau tak dikenal', () => {
  // Quirk lama: falsy (null/undefined/0/'') dan tipe tak dikenal → waktu sekarang.
  for (const v of [null, undefined, 0, '', 12345, {}, { toDate: 5 }]) {
    assert.match(toIsoString(v), ISO_NOW, `input ${String(v)}`);
  }
});

test('makeDocId memakai pola prefix-waktu-acak dan tidak pernah sama', () => {
  const a = makeDocId('tx');
  const b = makeDocId('tx');
  assert.match(a, /^tx-[a-z0-9]+-[a-z0-9]{6}$/);
  assert.match(b, /^tx-[a-z0-9]+-[a-z0-9]{6}$/);
  assert.notEqual(a, b);
});
