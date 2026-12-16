import test from 'node:test';
import assert from 'node:assert/strict';
import { Timestamp } from 'firebase/firestore';
import { DEMO_STORAGE_ERROR, DEMO_STORAGE_KEY, makeDocId, toIsoString } from './financeContextUtils';
import { buildInitialSeedData } from '../data/seedData';

/**
 * Characterization test: mengunci perilaku lama FinanceContext.tsx sebelum
 * helper dipindah. Quirk yang tidak ideal sengaja dipertahankan — perbaikan
 * perilaku harus terpisah dari refactor.
 */

const ISO_NOW = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// Kunci hanya boleh naik versi bila bentuk data demo berubah tidak kompatibel
// (v9: field taruna nis -> nisn). Naik versi = data demo lama dibuang & di-seed ulang.
test('kunci penyimpanan demo tidak berubah', () => {
  assert.equal(DEMO_STORAGE_KEY, 'sikeu_maritim_kupang_demo_v9');
  assert.ok(DEMO_STORAGE_ERROR.includes('penyimpanan penuh atau diblokir'));
});

test('seed cloud satu batch: total tulisan aman di bawah batas 500 Firestore', async () => {
  // seedCloudData menulis semua koleksi master dalam SATU batch (+1 entri audit).
  // Batas Firestore 500 tulis/batch: bila seed tumbuh melewati anggaran ini,
  // seedCloudData wajib dipecah per batch (pelajaran importCadets: taruna
  // ber-kontak = 2 tulisan; di sini cadets + cadetContacts dihitung dua-duanya).
  const seed = await buildInitialSeedData('test-uid');
  const totalWrites =
    seed.majors.length +
    seed.classes.length +
    seed.categories.length +
    seed.fundSources.length +
    seed.cadets.length +
    seed.cadetContacts.length +
    1; // entri audit
  assert.ok(totalWrites <= 449, `Seed kini ${totalWrites} tulisan — pecah seedCloudData per batch sebelum melewati 449.`);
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
