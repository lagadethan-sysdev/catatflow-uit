import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]services[\\/]paymentFlowGuard\.test\.ts$/, '');
// recordInstallment…logWhatsAppSent pindah ke useInvoiceMutations.ts (slice
// refactor); paymentBody membaca gabungan — batas & assertion tidak berubah.
const context =
  readFileSync(`${root}/src/context/FinanceContext.tsx`, 'utf8') +
  readFileSync(`${root}/src/context/useInvoiceMutations.ts`, 'utf8');
const component =
  // handlePaySubmit…handleMarkWaSent pindah ke useCadetDuesModals.ts (refactor
  // region modal); component membaca gabungan — assertion tidak berubah.
  readFileSync(`${root}/src/components/CadetDuesView.tsx`, 'utf8') +
  readFileSync(`${root}/src/components/useCadetDuesModals.ts`, 'utf8');
const spec = readFileSync(`${root}/security_spec.md`, 'utf8');

function paymentBody(): string {
  const start = context.indexOf('const recordInstallment = useCallback');
  assert.notEqual(start, -1, 'recordInstallment harus ada');
  const end = context.indexOf('const logWhatsAppSent', start);
  assert.notEqual(end, -1, 'batas recordInstallment harus ketemu');
  return context.slice(start, end);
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

test('pembayaran: bukti dan audit ikut commit atomik, kepala rantai setelah sukses', () => {
  const body = paymentBody();
  assert.match(body, /transaction\.set\(doc\(db, PROOF_COLLECTION, txId\)/);
  assert.match(body, /stageAuditLog\(transaction, entry\)/);
  assert.match(body, /if \(!committed\.replay\) \{/);
  assert.match(body, /setAuditChainHead\(\{ id: logId, hash: entry\.integrityHash \}\)/);
});
