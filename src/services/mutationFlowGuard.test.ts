import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]services[\\/]mutationFlowGuard\.test\.ts$/, '');

const MUTATION_FILES = [
  'src/context/useCashflowMutations.ts',
  'src/context/useAdvanceCalendarMutations.ts',
  'src/context/usePaymentMutations.ts',
] as const;

// Jumlah review ulang #2: `await claimReferenceNo(...)` yang berada DI LUAR
// `try` membuat kegagalan offline/permission meledak tanpa notifyError dan
// tanpa nilai return gagal ke pemanggil. Guard ini memakai AST (bukan regex)
// agar posisi kurung/`try` tidak menipu: setiap panggilan claim harus berada
// di dalam blok `try` yang catch-nya memberi notifyError + return gagal.
test('guard: semua claimReferenceNo berada di dalam try dengan catch notifyError + return', () => {
  let totalCalls = 0;
  for (const rel of MUTATION_FILES) {
    const text = readFileSync(`${root}/${rel}`, 'utf8');
    const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const tryBlocks: { start: number; end: number; node: ts.TryStatement }[] = [];
    const calls: ts.CallExpression[] = [];
    const walk = (node: ts.Node): void => {
      if (ts.isTryStatement(node)) {
        tryBlocks.push({ start: node.tryBlock.getStart(source), end: node.tryBlock.getEnd(), node });
      }
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'claimReferenceNo'
      ) {
        calls.push(node);
      }
      ts.forEachChild(node, walk);
    };
    walk(source);
    totalCalls += calls.length;
    for (const call of calls) {
      const start = call.getStart(source);
      const hit = tryBlocks.find((b) => start >= b.start && call.getEnd() <= b.end);
      assert.ok(hit, `${rel}: claimReferenceNo harus di dalam blok try — kegagalan claim tidak boleh lolos tanpa notifyError + return gagal`);
      const catchText = hit.node.catchClause?.block.getText(source) ?? '';
      assert.match(catchText, /notifyError/, `${rel}: catch claimReferenceNo harus memberi tahu pengguna`);
      assert.match(catchText, /\breturn\b/, `${rel}: catch claimReferenceNo harus mengembalikan nilai gagal`);
    }
  }
  // 2 cashflow (umum + koreksi) + 2 advance (panjar + LPJ) + 3 payment
  // (cicilan, multi, refund). Situs baru wajib masuk hitungan ini secara sadar.
  assert.equal(totalCalls, 7, 'jumlah situs claimReferenceNo berubah — perbarui guard ini dengan sadar');
});

// Jumlah review ulang #3: pada alur cicilan, cek freshness tagihan berjalan
// SEBELUM cek replay idempotensi, sehingga retry setelah commit sukses selalu
// gagal "Tagihan berubah" dan cabang replay tidak pernah tercapai. Guard ini
// mengunci urutan di ketiga transaksi payment: baca dokumen kas (txRef) dan
// putuskan replay SEBELUM throw freshness apa pun.
test('guard: replay idempotensi diputuskan sebelum cek freshness di semua transaksi payment', () => {
  const rel = 'src/context/usePaymentMutations.ts';
  const text = readFileSync(`${root}/${rel}`, 'utf8');
  const segments = text.split('runTransaction(db, async (transaction) => {').slice(1);
  const relevant = segments.filter((s) => s.includes('decideIdempotentReplay('));
  assert.equal(relevant.length, 3, 'diharapkan tepat 3 transaksi payment berreplay (cicilan, multi, refund)');
  for (const [i, seg] of relevant.entries()) {
    const getTx = seg.indexOf('await transaction.get(txRef)');
    const decide = seg.indexOf('decideIdempotentReplay(');
    assert.ok(getTx !== -1 && decide !== -1, `segmen transaksi #${i + 1} harus membaca txRef lalu memanggil decideIdempotentReplay`);
    assert.ok(getTx < decide, `segmen #${i + 1}: transaction.get(txRef) harus sebelum decideIdempotentReplay`);
    const freshnessThrow = seg.indexOf('Tagihan berubah sejak dialog dibuka');
    if (freshnessThrow !== -1) {
      assert.ok(
        decide < freshnessThrow,
        `segmen #${i + 1}: decideIdempotentReplay harus SEBELUM throw freshness — retry setelah commit sukses wajib mencapai cabang replay`
      );
    }
  }
});
