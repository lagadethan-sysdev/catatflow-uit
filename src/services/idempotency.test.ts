import test from 'node:test';
import assert from 'node:assert/strict';
import { decideIdempotentReplay, deriveIdempotencyKey } from './idempotency';

const KEY_INPUT = 'in-v01-100000-50000-tunai-2026-11-14';

test('S11: kunci eksplisit identik → dokumen kas sama → retry tidak dobel', () => {
  // Klik ganda / retry membawa kunci yang sama; kunci sama berarti dokumen kas
  // yang sama, dan decideIdempotentReplay di bawah akan memakannya sebagai replay.
  const first = deriveIdempotencyKey(KEY_INPUT, 'fallback-cadet-x');
  const second = deriveIdempotencyKey(KEY_INPUT, 'berbeda-totalnya');
  assert.equal(first, second, 'retry dengan kunci sama wajib menghasilkan kunci sama');
});

test('S11: kunci eksplisit dibersihkan & dibatasi 100 karakter', () => {
  assert.equal(deriveIdempotencyKey('a b/c:d!', 'x'), 'abcd');
  assert.equal(
    deriveIdempotencyKey(undefined, 'x'.repeat(300)).length,
    100,
    'id dokumen wajib tetap wajar'
  );
  assert.equal(deriveIdempotencyKey('   ', 'fallback-kunci'), 'fallback-kunci', 'kunci kosong → fallback');
});

test('S11: fallback cicilan berubah setelah saldo berubah → pembayaran berikut unik', () => {
  // Kunci fallback turun dari paidAmount: begitu pembayaran pertama tercatat,
  // fallback berikutnya beda → tidak ikut terkena replay.
  const keyBefore = deriveIdempotencyKey(undefined, `inv-1-0-50000-tunai-2026-11-14`);
  const keyAfter = deriveIdempotencyKey(undefined, `inv-1-50000-50000-tunai-2026-11-14`);
  assert.notEqual(keyBefore, keyAfter, 'cicilan kedua wajib dapat dokumen kas baru');
});

test('S11: replay — dokumen cocok, tidak diproses ulang', () => {
  assert.equal(decideIdempotentReplay(undefined, { invoiceId: 'inv-1', amount: 50000 }), 'new');
  assert.equal(
    decideIdempotentReplay(
      { invoiceId: 'inv-1', amount: 50000, referenceNo: 'KWT-202611-001' },
      { invoiceId: 'inv-1', amount: 50000 }
    ),
    'replay'
  );
});

test('S11: conflict — dokumen berisi pembayaran berbeda wajib gagal', () => {
  const existing = { invoiceId: 'inv-1', amount: 75000 };
  assert.equal(decideIdempotentReplay(existing, { invoiceId: 'inv-2', amount: 75000 }), 'conflict');
  assert.equal(decideIdempotentReplay(existing, { invoiceId: 'inv-1', amount: 50000 }), 'conflict');
  // Kasus refund: wajib sama pada ketiga field sekaligus (cadet, nominal, type).
  assert.equal(
    decideIdempotentReplay(
      { cadetId: 'cat-1', amount: 250000, type: 'pengeluaran' },
      { cadetId: 'cat-1', amount: 250000, type: 'pengeluaran' }
    ),
    'replay'
  );
  assert.equal(
    decideIdempotentReplay(
      { cadetId: 'cat-1', amount: 250000, type: 'pemasukan' },
      { cadetId: 'cat-1', amount: 250000, type: 'pengeluaran' }
    ),
    'conflict',
    'kas dengan tipe berbeda tidak boleh dianggap pembayaran yang sama'
  );
});