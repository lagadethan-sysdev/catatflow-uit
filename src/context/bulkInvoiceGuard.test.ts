import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  buildBulkInvoiceWriteChunks,
  BULK_INVOICE_WRITES_PER_CHUNK,
} from '../utils/financeRules';

const here = dirname(fileURLToPath(import.meta.url));
const invoiceSource = readFileSync(join(here, 'useInvoiceMutations.ts'), 'utf8');

const invoice = (id: string) => ({ id, cadetId: `cadet-${id}`, categoryId: 'cat-spp' }) as never;
const allocation = (invoiceId: string) => ({ id: `alloc-${invoiceId}`, invoiceId }) as never;
const credit = (creditId: string) => ({ creditId, newBalance: 1 }) as never;

test('tagihan massal di-chunk per tulisan, bukan per jumlah invoice', () => {
  const ids = Array.from({ length: 200 }, (_, i) => `inv-${i}`);
  const chunks = buildBulkInvoiceWriteChunks({
    invoices: ids.map(invoice),
    allocations: ids.map(allocation),
    creditUpdates: ids.map((id) => credit(`cadet-${id}__cat-spp`)),
  });

  assert.equal(chunks.length, 2);
  const writesPerChunk = chunks.map((chunk) =>
    chunk.reduce((total, group) => total + 1 + (group.allocation ? 1 : 0) + (group.creditUpdate ? 1 : 0), 0)
  );
  assert.ok(writesPerChunk.every((writes) => writes <= BULK_INVOICE_WRITES_PER_CHUNK));
  assert.equal(chunks.flat().length, ids.length);
  assert.equal(new Set(chunks.flat().map((group) => group.invoice.id)).size, ids.length);
});

test('demo tagihan menyimpan alokasi dan saldo titipan, bukan hanya state', () => {
  for (const name of ['addInvoice', 'generateMonthlySppInvoices', 'generateAnnualCadetInvoices']) {
    const start = invoiceSource.indexOf(`const ${name} = useCallback(`);
    assert.notEqual(start, -1, `Fungsi ${name} harus tetap ada.`);
    const next = invoiceSource.indexOf('\n  const ', start + 1);
    const body = invoiceSource.slice(start, next === -1 ? undefined : next);
    const persistLine = body.split('\n').find((line) => line.includes('persistDemo('));
    assert.match(persistLine ?? '', /paymentAllocations: nextAllocations/, `${name}: alokasi titipan wajib tersimpan di demo.`);
    assert.match(persistLine ?? '', /cadetCredits: nextCredits/, `${name}: saldo titipan wajib tersimpan di demo.`);
  }
});

test('kedua jalur tagihan massal memakai helper chunk beraudit', () => {
  for (const name of ['generateMonthlySppInvoices', 'generateAnnualCadetInvoices']) {
    const start = invoiceSource.indexOf(`const ${name} = useCallback(`);
    assert.notEqual(start, -1, `Fungsi ${name} harus tetap ada.`);
    const next = invoiceSource.indexOf('\n  const ', start + 1);
    const body = invoiceSource.slice(start, next === -1 ? undefined : next);
    assert.match(body, /commitBulkInvoiceChunks\(/, `${name} wajib lewat helper chunk beraudit.`);
    assert.doesNotMatch(body, /const batch = writeBatch\(db\);/, `${name} tidak boleh membuka batch tak terchunk.`);
  }
});
