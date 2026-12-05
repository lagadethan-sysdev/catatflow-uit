
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]services[\\/]t2InvoiceGuard\.test\.ts$/, '');
const rules = readFileSync(`${root}/firestore.rules`, 'utf8');
const spec = readFileSync(`${root}/security_spec.md`, 'utf8');

function cashflowCreateBlock(): string {
  const start = rules.indexOf('match /cashflows/{txId}');
  assert.notEqual(start, -1, 'blok cashflows harus ada');
  const end = rules.indexOf('allow update:', start);
  assert.notEqual(end, -1, 'blok create cashflows harus tertutup sebelum allow update');
  return rules.slice(start, end);
}

test('T-2: staf Wakil Bendahara hanya tunai (transfer eksklusif bendahara)', () => {
  const block = cashflowCreateBlock();
  // Staf boleh menulis penerimaan TUNAI; transfer/QRIS ditolak.
  assert.match(block, /isStaf\(\)/);
  assert.match(block, /incoming\(\)\.paymentMethod == 'tunai'/);
  assert.match(block, /incoming\(\)\.cadetId\.size\(\) > 0/);
  assert.match(block, /isBendahara\(\)/);
  // Helper relasional lama tidak dipakai lagi setelah jalur staf dibuka (tunai).
  assert.equal(rules.includes('isLinkedInvoiceValidForReceipt'), false);
  assert.equal(rules.includes('isLinkedInvoiceDataValid'), false);
});

test('T-2: jalur bendahara dan validasi kategori tetap utuh', () => {
  const block = cashflowCreateBlock();
  assert.match(block, /isBendahara\(\)/);
  assert.match(block, /exists\(\/databases\/\$\(database\)\/documents\/categories\/\$\(incoming\(\)\.categoryId\)\)/);
  assert.match(block, /isValidCashflow\(incoming\(\)\)/);
  assert.match(block, /incoming\(\)\.recordedBy == request\.auth\.uid/);
});

test('T-2: spek keamanan menyebutkan invarians relasional yang baru', () => {
  assert.match(spec, /status == 'lunas'/);
  assert.match(spec, /\/cashflows\/\{txId\}/);
  assert.match(spec, /invoice/);
});
