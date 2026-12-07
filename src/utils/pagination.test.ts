import test from 'node:test';
import assert from 'node:assert/strict';
import { paginate } from './pagination';

test('paginate: memotong daftar menjadi halaman yang benar', () => {
  const items = Array.from({ length: 60 }, (_, i) => `item-${i + 1}`);

  const first = paginate(items, 1, 25);
  assert.equal(first.page, 1);
  assert.equal(first.pageStart, 0);
  assert.equal(first.pageEnd, 25);
  assert.equal(first.pageItems.length, 25);
  assert.equal(first.pageItems[0], 'item-1');
  assert.equal(first.pageItems[24], 'item-25');

  const last = paginate(items, 3, 25);
  assert.equal(last.page, 3);
  assert.equal(last.pageStart, 50);
  assert.equal(last.pageEnd, 60);
  assert.equal(last.pageItems.length, 10);
  assert.equal(last.pageItems[0], 'item-51');
});

test('paginate: halaman yang di luar rentang dikunci ke halaman terakhir', () => {
  const items = Array.from({ length: 30 }, (_, i) => i + 1);
  const slice = paginate(items, 99, 25);
  assert.equal(slice.page, 2);
  assert.equal(slice.pageStart, 25);
  assert.equal(slice.pageItems.length, 5);
});

test('paginate: halaman 0 atau negatif dikunci ke halaman 1', () => {
  const items = ['a', 'b', 'c'];
  assert.equal(paginate(items, 0, 2).page, 1);
  assert.equal(paginate(items, -4, 2).page, 1);
  assert.deepEqual(paginate(items, 0, 2).pageItems, ['a', 'b']);
});

test('paginate: daftar kosong tetap satu halaman tanpa item', () => {
  const slice = paginate([], 3, 25);
  assert.equal(slice.totalPages, 1);
  assert.equal(slice.page, 1);
  assert.equal(slice.pageStart, 0);
  assert.equal(slice.pageEnd, 0);
  assert.deepEqual(slice.pageItems, []);
});

test('paginate: pageSize di bawah 1 dinormalisasi ke 1', () => {
  const slice = paginate(['a', 'b'], 1, 0);
  assert.equal(slice.totalPages, 2);
  assert.equal(slice.pageItems.length, 1);
});
