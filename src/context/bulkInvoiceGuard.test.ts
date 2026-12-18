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
const credit = (creditId: string) => ({ creditId, newBalance: 1, deductAmount: 1 });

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
  // Commit per chunk wajib transaksi baca-ulang saldo titipan (bukan batch
  // absolut): dua sesi konkuren tidak boleh membelanjakan titipan yang sama.
  const chunkStart = invoiceSource.indexOf('async function commitBulkInvoiceChunks');
  const hookStart = invoiceSource.indexOf('export function useInvoiceMutations');
  assert.ok(chunkStart > -1 && hookStart > chunkStart, 'commitBulkInvoiceChunks harus tetap ada sebelum hook.');
  const chunkBody = invoiceSource.slice(chunkStart, hookStart);
  assert.match(chunkBody, /runTransaction\(db, async \(transaction\)/, 'chunk massal wajib commit via transaksi.');
  assert.doesNotMatch(chunkBody, /const batch = writeBatch\(db\)/, 'chunk massal tidak boleh memakai batch absolut.');
  assert.match(chunkBody, /deductAmount/, 'saldo titipan wajib dikurangi dari saldo segar hasil baca transaksi.');
  assert.match(chunkBody, /existingInvoiceIds/, 'invoice deterministik yang sudah ada wajib dilewati, bukan ditulis ulang.');
  // Id invoice massal deterministik per taruna+kategori+periode agar
  // retry/run konkuren tidak membuat duplikat tagihan.
  assert.match(invoiceSource, /inv-\$\{periodMonth\}-\$\{sppCat\.id\}-\$\{c\.id\}/, 'id tagihan SPP massal wajib deterministik.');
  assert.match(invoiceSource, /inv-\$\{d\.periodMonth\}-\$\{d\.categoryId\}-\$\{d\.cadetId\}/, 'id tagihan tahunan massal wajib deterministik.');
  // Urutan transaksi chunk: baca invoice (getAll) HARUS mendahului
  // validasi saldo titipan — retry setelah chunk ter-commit tidak boleh
  // gagal "saldo berubah" padahal tidak ada yang perlu dikurangi lagi.
  // Baca massal wajib paralel (Promise.all di dalam transaksi); baca
  // berurutan satu per satu menembus latensi jaringan sekolah (finding #10).
  const invoiceReadAt = chunkBody.indexOf('Promise.all(');
  const validateAt = chunkBody.indexOf('Saldo titipan sudah berubah');
  assert.ok(
    invoiceReadAt > -1 && validateAt > invoiceReadAt,
    'validasi titipan wajib SETELAH cek keberadaan invoice deterministik'
  );
  assert.equal(
    (chunkBody.match(/Promise\.all\(/g) ?? []).length,
    2,
    'kedua fase baca chunk wajib paralel (invoice + kredit)'
  );
  assert.doesNotMatch(
    chunkBody,
    /for \(const group of chunk\) \{\s*\n\s*const snap = await transaction\.get/,
    'chunk tidak boleh membaca invoice satu per satu secara berurutan'
  );
  assert.match(
    chunkBody,
    /writtenGroups\.length > 0[\s\S]*?stageAuditLog\(transaction, entry\)/,
    'audit chunk wajib hanya di-stage bila ada invoice tertulis'
  );
  assert.match(
    chunkBody,
    /writtenCount === 0\) rollbackAuditChainHead\(\)/,
    'kepala rantai wajib direset bila chunk nol tulisan (retry penuh)'
  );
});
