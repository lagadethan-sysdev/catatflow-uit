import assert from 'node:assert/strict';
import test from 'node:test';
import { getLabelInterval, pickTickLabels } from './chartTicks';

test('getLabelInterval: lebar belum terukur menampilkan semua label', () => {
  assert.equal(getLabelInterval(12, 0), 0);
  assert.equal(getLabelInterval(6, 0), 0);
});

test('getLabelInterval: lebar cukup berarti tidak ada label yang dilewati', () => {
  assert.equal(getLabelInterval(12, 1200), 0);
  assert.equal(getLabelInterval(6, 240), 0);
});

test('getLabelInterval: 12 bulan di ponsel melewati sebagian label', () => {
  // 236px / 38px = 6 label muat, jadi 12 bulan ditampilkan tiap bulan kedua.
  assert.equal(getLabelInterval(12, 236), 1);
  assert.equal(getLabelInterval(12, 300), 1);
});

test('getLabelInterval: grafik sangat sempit tetap menyisakan dua label', () => {
  assert.equal(getLabelInterval(12, 60), 5);
  assert.equal(getLabelInterval(12, 1), 5);
});

test('getLabelInterval: satu titik tidak pernah butuh interval', () => {
  assert.equal(getLabelInterval(1, 50), 0);
  assert.equal(getLabelInterval(0, 50), 0);
});

test('pickTickLabels: tanpa langkah berarti semua label dipakai', () => {
  assert.deepEqual(pickTickLabels(['Jul', 'Agu', 'Sep'], 1), ['Jul', 'Agu', 'Sep']);
});

test('pickTickLabels: bulan terakhir selalu ikut berlabel', () => {
  const bulan = ['Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun'];
  assert.deepEqual(pickTickLabels(bulan, 2), ['Agu', 'Okt', 'Des', 'Feb', 'Apr', 'Jun']);
  assert.deepEqual(pickTickLabels(bulan, 3), ['Sep', 'Des', 'Mar', 'Jun']);
});

test('pickTickLabels: daftar kosong tidak menghasilkan label', () => {
  assert.deepEqual(pickTickLabels([], 2), []);
});
