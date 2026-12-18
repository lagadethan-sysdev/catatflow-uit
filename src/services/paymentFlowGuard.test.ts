import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]services[\\/]paymentFlowGuard\.test\.ts$/, '');
// recordInstallment…recordTitipanRefund pindah ke usePaymentMutations.ts
// (split berkas audit); paymentBody membaca berkas itu — assertion tidak
// berubah, hanya sumbernya.
const context =
  readFileSync(`${root}/src/context/FinanceContext.tsx`, 'utf8') +
  readFileSync(`${root}/src/context/usePaymentMutations.ts`, 'utf8');
const component =
  // handlePaySubmit…handleMarkWaSent pindah ke useCadetDuesModals.ts (refactor
  // region modal); component membaca gabungan — assertion tidak berubah.
  readFileSync(`${root}/src/components/CadetDuesView.tsx`, 'utf8') +
  readFileSync(`${root}/src/components/useCadetDuesModals.ts`, 'utf8');
const spec = readFileSync(`${root}/security_spec.md`, 'utf8');

function paymentBody(): string {
  const start = context.indexOf('const recordInstallment = useCallback');
  assert.notEqual(start, -1, 'recordInstallment harus ada');
  // Berkas pembayaran berisi tepat tiga alur; batas akhirnya akhir berkas.
  return context.slice(start);
}

test('pembayaran: satu transaksi membaca tagihan sebelum menulis saldo', () => {
  const body = paymentBody();
  assert.match(body, /runTransaction\(db, async \(transaction\) => \{/);
  const readInvoice = body.indexOf('transaction.get(invoiceRef)');
  const writeInvoice = body.indexOf('transaction.update(invoiceRef');
  assert.ok(readInvoice >= 0, 'tagihan wajib dibaca di dalam transaksi');
  assert.ok(writeInvoice > readInvoice, 'baca tagihan harus mendahului tulis');
  assert.match(body, /fresh\.paidAmount !== inv\.paidAmount/);
  assert.match(body, /applyInstallmentPayment\(fresh, payAmt\)/);
  assert.equal((body.match(/batch\.commit\(/g) ?? []).length, 0, 'pembayaran tidak boleh memakai writeBatch');
});

test('pembayaran: kunci idempotensi membuat retry tidak dobel', () => {
  const body = paymentBody();
  assert.match(body, /params\.idempotencyKey/);
  assert.match(body, /const txId = `tx-\$\{idempotencyKey/);
  const readTx = body.indexOf('transaction.get(txRef)');
  const writeTx = body.indexOf('transaction.set(txRef');
  assert.ok(readTx >= 0, 'dokumen kas hasil pembayaran wajib diperiksa');
  assert.ok(writeTx > readTx, 'pemeriksaan idempotensi harus sebelum tulis');
  assert.match(body, /existing\.exists\(\)/);
  // Kebijakan keputusannya (cocok → replay, beda → conflict) diuji perilaku
  // di idempotency.test.ts; guard ini cukup memastikan alur memang memakainya.
  assert.match(body,
    /decideIdempotentReplay\(data, \{ invoiceId: inv\.id, amount: payAmt \}\)/);
  assert.match(component, /idempotencyKey: payIdempotencyKey/);
  assert.match(spec, /idempotency key/i);
});

test('demo pembayaran: alokasi dan saldo titipan ikut tersimpan', () => {
  const persistLines = paymentBody().split('\n').filter((line) => line.includes('persistDemo('));
  assert.ok(
    persistLines.some((line) => /paymentAllocations: nextAllocations/.test(line) && /cadetCredits: nextCreditsList/.test(line)),
    'Pembayaran multi demo wajib menyimpan alokasi dan saldo titipan.'
  );
  assert.ok(
    persistLines.some((line) => /cadetCredits: nextCredits\b/.test(line)),
    'Refund titipan demo wajib menyimpan saldo kredit yang sudah dikurangi.'
  );
});

test('pembayaran: bukti dan audit ikut commit atomik, kepala rantai setelah sukses', () => {
  const body = paymentBody();
  assert.match(body, /transaction\.set\(doc\(db, PROOF_COLLECTION, txId\)/);
  assert.match(body, /stageAuditLog\(transaction, entry\)/);
  assert.match(body, /if \(!committed\.replay\) \{/);
  assert.match(body, /setAuditChainHead\(\{ id: logId, hash: entry\.integrityHash \}\)/);
});

test('multi & refund: kunci idempotensi dibuat saat dialog dibuka, bukan per submit', () => {
  // Kunci per submit (Date.now() di handler) membuat retry setelah respons
  // hilang mencatat pembayaran kedua. Kunci wajib dari state sesi dialog.
  assert.doesNotMatch(
    component,
    /idempotencyKey:\s*`[^`]*Date\.now\(\)/,
    'kunci pembayaran tidak boleh dibuat di dalam handler submit'
  );
  assert.match(component, /idempotencyKey: multiIdempotencyKey/, 'multi wajib memakai kunci sesi dialog');
  assert.match(component, /idempotencyKey: refundIdempotencyKey/, 'refund wajib memakai kunci sesi dialog');
  assert.match(component, /setRefundIdempotencyKey\(newIdempotencyKey\(\)\)/, 'kunci refund wajib dibuat saat refund dimulai');
  // Hasil transaksi (bukan klaim lokal) dikembalikan ke pemanggil: pada
  // replay, nomor referensi lokal adalah klaim yang terbuang.
  assert.ok(
    (context.match(/finalReferenceNo = result\.referenceNo/g) ?? []).length >= 2,
    'cicilan dan multi wajib mengembalikan referenceNo dari hasil transaksi'
  );
  assert.match(context, /finalNewBalance = result\.newBalance/, 'refund wajib mengembalikan saldo dari hasil transaksi');
});

test('cicilan: tombol Simpan wajib disabled selama submit berjalan (klik panik)', () => {
  // Tanpa state submitting, klik kedua saat permintaan menggantung (jaringan
  // putus) menjadi percobaan nyata kedua; replay menangkapnya hanya bila
  // dialog tidak ditutup-buka. Multi/refund sudah punya pola ini.
  assert.match(component, /const \[paySubmitting, setPaySubmitting\] = useState\(false\)/, 'state submitting cicilan wajib ada.');
  assert.match(component, /setPaySubmitting\(true\)/, 'submit cicilan wajib mengunci tombol.');
  assert.match(component, /finally \{\s*\n\s*setPaySubmitting\(false\)/, 'kunci wajib dilepas di finally.');
  const modal = readFileSync(`${root}/src/components/CadetDuesInstallmentModal.tsx`, 'utf8');
  assert.match(modal, /disabled=\{submitting \|\| proofUploading\}/, 'tombol Simpan cicilan wajib disabled selama submit.');
});
