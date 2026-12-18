import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chunkByWrites, MAX_DATA_WRITES_PER_BATCH } from '../utils/financeRules';

/**
 * Guard KELAS bug (AGENTS.md "Review completeness protocol" poin 6): bukan
 * per fungsi, tetapi memindai SELURUH `src/`. Fungsi baru yang mengulang pola
 * bug lama langsung membuat test ini merah, tanpa perlu ada yang ingat
 * menambah assertion khusus. Batas: pemindaian berbasis teks — loop tulis yang
 * disembunyikan di helper terpisah (mis. `writeTargets` di `renameMajor`) tidak
 * terlihat; helper seperti itu wajib menerima daftar yang SUDAH dipotong.
 */

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(here, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts') ? [full] : [];
  });
}

const files = sourceFiles(srcRoot).map((path) => ({
  path: relative(srcRoot, path).replace(/\\/g, '/'),
  lines: readFileSync(path, 'utf8').split(/\r?\n/),
}));

function enclosingFunction(lines: string[], index: number): { name: string; start: number } {
  for (let i = index; i >= 0; i -= 1) {
    const m = lines[i].match(/const (\w+) = useCallback\(|function (\w+)\s*[<(]/);
    if (m) return { name: m[1] ?? m[2], start: i };
  }
  return { name: '(top-level)', start: 0 };
}

// ---------------------------------------------------------------------------
// Kelas bug 1: batch Firestore dihitung per dokumen / tidak dipotong sama sekali.
// Riwayat: importCadets (001a442), tagihan massal (97e2be3), impor & cocokkan
// rekening koran (slice ini). Batas 500 tulis/batch; anggaran 449 + 1 audit.
// ---------------------------------------------------------------------------

const CHUNKED = /chunkByWrites\(|buildBulkInvoiceWriteChunks\(|chunkArray\(|> 449\b/;

/** Loop tulis yang TERBUKTI kecil. Tambah entri hanya dengan alasan + bukti. */
const BOUNDED_LOOP_WRITERS: Record<string, string> = {
  'context/FinanceContext.tsx#seedCloudData': 'total tulisan seed dikunci <=449 oleh financeContextUtils.test',
  'context/useProofBankMutations.ts#toggleBankReconciled': 'hanya mutasi bank yang tertaut ke satu transaksi',
};

function loopWriteBatchSites(): Array<{ key: string; region: string }> {
  const sites: Array<{ key: string; region: string }> = [];
  for (const { path, lines } of files) {
    lines.forEach((line, i) => {
      if (!line.includes('writeBatch(db)')) return;
      let end = i;
      while (end < lines.length - 1 && !lines[end].includes('.commit()')) end += 1;
      const body = lines.slice(i, end + 1).join('\n');
      if (!/for \(|\.forEach\(|while \(/.test(body)) return;
      if (!/batch\.(set|update|delete)\(/.test(body)) return;
      const fn = enclosingFunction(lines, i);
      sites.push({ key: `${path}#${fn.name}`, region: lines.slice(fn.start, i + 1).join('\n') });
    });
  }
  return sites;
}

test('kelas bug batch: setiap writeBatch yang menulis dalam loop wajib dipotong per tulisan', () => {
  const sites = loopWriteBatchSites();
  const keys = sites.map((s) => s.key);
  // Bukti pemindai bekerja: situs yang diketahui harus terdeteksi.
  // (commitBulkInvoiceChunks & addInvoice tidak lagi di daftar ini: keduanya
  // kini commit via transaksi baca-ulang saldo titipan, dikunci
  // bulkInvoiceGuard — tidak ada writeBatch loop di sana untuk discan.)
  for (const known of [
    'context/useMasterDataMutations.ts#importCadets',
    'context/useProofBankMutations.ts#addBankStatementMutations',
    'context/useProofBankMutations.ts#matchAllBankSuggestions',
  ]) {
    assert.ok(keys.includes(known), `Pemindai tidak lagi menemukan ${known}; perbaiki pemindai, jangan hapus assertion.`);
  }
  const unchunked = sites.filter((s) => !CHUNKED.test(s.region)).map((s) => s.key).sort();
  assert.deepEqual(
    unchunked,
    Object.keys(BOUNDED_LOOP_WRITERS).sort(),
    'Loop tulis batch baru tanpa chunkByWrites (atau daftar terbatas basi). Potong per tulisan (maks 449 + 1 audit) — KONTEKS invarian 9.'
  );
});

test('chunkByWrites: tiap potongan <= 449 tulisan, urutan & isi utuh', () => {
  assert.deepEqual(chunkByWrites([], () => 1), []);
  const rows = Array.from({ length: 450 }, (_, i) => i);
  const byRow = chunkByWrites(rows, () => 1);
  assert.deepEqual(byRow.map((c) => c.length), [449, 1]);
  // Kasus nyata pencocokan rekening koran: 3 tulisan per pasangan.
  const pairs = Array.from({ length: 167 }, (_, i) => i);
  const byPair = chunkByWrites(pairs, () => 3);
  assert.ok(byPair.every((c) => c.length * 3 <= MAX_DATA_WRITES_PER_BATCH));
  assert.deepEqual(byPair.flat(), pairs);
  // Tulisan campuran 1..3 per item.
  const mixed = Array.from({ length: 1000 }, (_, i) => (i % 3) + 1);
  const chunks = chunkByWrites(mixed, (w) => w);
  assert.ok(chunks.every((c) => c.reduce((s, w) => s + w, 0) <= MAX_DATA_WRITES_PER_BATCH));
  assert.deepEqual(chunks.flat(), mixed);
});

// ---------------------------------------------------------------------------
// Kelas bug 2: state demo diubah tetapi tidak ikut `persistDemo` (hilang saat
// reload) — riwayat 3f9c8c8 (alokasi & saldo titipan). Juga: setter sebelum
// `await` membuat state setengah jadi bila audit demo gagal.
// ---------------------------------------------------------------------------

const IGNORED_SETTERS = new Set([
  'setDemoStorageError',
  'setLoadingData',
  'setStatusMessage',
  'setErrorMessage',
  'setAuditChainHead',
  'setCurrentUser',
  'setMode',
]);
const keyOfSetter = (setter: string) => setter.charAt(3).toLowerCase() + setter.slice(4);

test('kelas bug demo: setiap setter di blok demo ikut persistDemo dan dipanggil setelah await', () => {
  let sites = 0;
  const problems: string[] = [];
  for (const { path, lines } of files) {
    lines.forEach((line, i) => {
      if (!/\bpersistDemo\(\{/.test(line)) return;
      sites += 1;
      let start = i;
      while (start > 0 && i - start < 120 && !/\} else \{|if \(mode === 'demo'\)|async \(spec/.test(lines[start])) start -= 1;
      assert.ok(i - start < 120, `${path}:${i + 1}: awal blok demo tidak ditemukan.`);
      let end = i;
      while (!lines[end].includes(');')) end += 1;
      const persistText = lines.slice(i, end + 1).join(' ');
      let lastAwait = -1;
      for (let j = start; j < i; j += 1) {
        if (/\bawait\b/.test(lines[j])) lastAwait = j;
      }
      for (let j = start; j < i; j += 1) {
        for (const m of lines[j].matchAll(/\b(set[A-Z]\w*)\(/g)) {
          const setter = m[1];
          if (IGNORED_SETTERS.has(setter)) continue;
          const key = keyOfSetter(setter);
          if (!new RegExp(`\\b${key}\\b`).test(persistText)) {
            problems.push(`${path}:${j + 1}: ${setter} tanpa '${key}' di persistDemo (baris ${i + 1}).`);
          }
          if (j < lastAwait) {
            problems.push(`${path}:${j + 1}: ${setter} dipanggil sebelum await (baris ${lastAwait + 1}).`);
          }
        }
      }
    });
  }
  assert.ok(sites > 20, `Pemindai hanya menemukan ${sites} persistDemo; perbaiki pemindai.`);
  assert.deepEqual(problems, []);
});

test('kelas bug demo: commitDemoAudit — setter di apply wajib ada di persist', () => {
  let sites = 0;
  const problems: string[] = [];
  for (const { path, lines } of files) {
    lines.forEach((line, i) => {
      if (!/^\s*apply: \(\) =>/.test(line)) return;
      sites += 1;
      const persistLine = lines.slice(Math.max(0, i - 3), i).find((l) => /^\s*persist: \{/.test(l));
      if (!persistLine) {
        problems.push(`${path}:${i + 1}: apply tanpa persist di dekatnya.`);
        return;
      }
      for (const m of line.matchAll(/\b(set[A-Z]\w*)\(/g)) {
        const key = keyOfSetter(m[1]);
        if (!new RegExp(`\\b${key}\\b`).test(persistLine)) {
          problems.push(`${path}:${i + 1}: ${m[1]} tanpa '${key}' di persist.`);
        }
      }
    });
  }
  assert.ok(sites > 10, `Pemindai hanya menemukan ${sites} apply; perbaiki pemindai.`);
  assert.deepEqual(problems, []);
});

test('kelas bug demo: setiap field SeedBundle disimpan, dipulihkan, dan punya backfill', () => {
  const seed = readFileSync(join(srcRoot, 'data/seedData.ts'), 'utf8');
  const ifaceStart = seed.indexOf('export interface SeedBundle {');
  assert.notEqual(ifaceStart, -1);
  const iface = seed.slice(ifaceStart, seed.indexOf('\n}', ifaceStart));
  const keys = [...iface.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
  assert.ok(keys.includes('paymentAllocations') && keys.includes('cadetCredits'));

  const ctx = readFileSync(join(here, 'FinanceContext.tsx'), 'utf8');
  const between = (from: string, to: string) => {
    const a = ctx.indexOf(from);
    assert.notEqual(a, -1, `${from} harus ada.`);
    return ctx.slice(a, ctx.indexOf(to, a));
  };
  const persistBody = between('const persistDemo = useCallback(', 'const enterDemoMode');
  const enterBody = between('const enterDemoMode = useCallback(', 'const switchDemoRole');
  const required = between('const requiredArrays = [', '] as const');

  for (const key of keys) {
    assert.match(persistBody, new RegExp(`${key}: partial\\.${key} \\?\\?`), `persistDemo wajib menyimpan '${key}'.`);
    // Mode demo tidak memakai cadetContacts (nomor sudah di guardianPhonePlain).
    if (key === 'cadetContacts') continue;
    assert.match(persistBody, new RegExp(`^\\s+${key},\\s*$`, 'm'), `'${key}' wajib di dependency persistDemo (cegah closure basi).`);
    const setter = `set${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    assert.match(enterBody, new RegExp(`${setter}\\(bundle\\.${key}\\b`), `enterDemoMode wajib memulihkan '${key}'.`);
    assert.ok(
      required.includes(`'${key}'`) || enterBody.includes(`Array.isArray(bundle.${key})`),
      `'${key}' wajib di requiredArrays atau punya backfill untuk bundle demo lama.`
    );
  }
});

// ---------------------------------------------------------------------------
// Kelas bug 3: kode setelah `handleFirestoreError` (bertipe never, selalu
// melempar) tidak pernah jalan — riwayat: pesan "impor parsial" importCadets
// tidak pernah tampil. Info yang perlu dilihat pengguna wajib masuk argumennya.
// ---------------------------------------------------------------------------

test('kelas bug never: tidak ada kode bermakna setelah handleFirestoreError', () => {
  const problems: string[] = [];
  for (const { path, lines } of files) {
    lines.forEach((line, i) => {
      if (!/^\s*handleFirestoreError\(/.test(line)) return;
      let end = i;
      while (!lines[end].includes(');')) end += 1;
      let next = end + 1;
      while (next < lines.length && lines[next].trim() === '') next += 1;
      const text = (lines[next] ?? '').trim();
      if (!/^(\}|return\b)/.test(text)) problems.push(`${path}:${next + 1}: '${text}' tidak pernah jalan.`);
    });
  }
  assert.deepEqual(problems, []);
});

// ---------------------------------------------------------------------------
// Kelas bug 4: mutasi uang pada periode tertutup lolos di klien. Cloud
// ditahan rules, tetapi demo tidak punya rules — tanpa cek klien, demo
// berperilaku berbeda dari cloud dan pengguna cloud hanya melihat error
// permission mentah. Hook kas & panjar sudah memeriksa sejak lama; tiga
// hook uang lain (payment, invoice, proof-bank) wajib ikut.
// ---------------------------------------------------------------------------

test('kelas bug periode tertutup: hook payment, invoice, dan proof-bank wajib memeriksa isMonthClosed', () => {
  const byPath = new Map(files.map((f) => [f.path, f.lines.join('\n')]));
  for (const p of [
    'context/usePaymentMutations.ts',
    'context/useInvoiceMutations.ts',
    'context/useProofBankMutations.ts',
  ]) {
    const text = byPath.get(p) ?? '';
    assert.ok(text.length > 0, `${p} tidak ditemukan pemindai.`);
    assert.match(
      text,
      /isMonthClosed\(/,
      `${p} wajib memeriksa periode tertutup sebelum menulis (demo harus sama dengan cloud).`
    );
  }
  const ctx = byPath.get('context/FinanceContext.tsx') ?? '';
  const wiring = (ctx.match(/isMonthClosed,/g) ?? []).length;
  assert.ok(
    wiring >= 5,
    `FinanceContext wajib meneruskan isMonthClosed ke hook kas, panjar, invoice(+payment), dan proof-bank (saat ini ${wiring} kemunculan).`
  );

  // Per-fungsi, bukan per-file: file yang sama memuat banyak callback;
  // satu cek di fungsi lain tidak boleh menutupi fungsi bank yang belum
  // diperiksa (match-all/unmatch/delete/import terlewat pada audit ulang).
  const bankText = byPath.get('context/useProofBankMutations.ts') ?? '';
  const marks: Array<{ name: string; start: number }> = [];
  for (const m of bankText.matchAll(/const\s+(\w+)\s*=\s*useCallback\(/g)) {
    marks.push({ name: m[1], start: m.index });
  }
  assert.ok(marks.length >= 7, `Pemindai callback proof-bank hanya menemukan ${marks.length}; perbaiki pemindai.`);
  for (const name of [
    'updateTransactionProof',
    'toggleBankReconciled',
    'addBankStatementMutations',
    'matchBankStatementToCashflow',
    'matchAllBankSuggestions',
    'unmatchBankStatement',
    'deleteBankStatementMutation',
  ]) {
    const idx = marks.findIndex((m) => m.name === name);
    assert.ok(idx >= 0, `${name} tidak ditemukan pemindai callback.`);
    const end = idx + 1 < marks.length ? marks[idx + 1].start : bankText.length;
    const body = bankText.slice(marks[idx].start, end);
    assert.match(body, /isMonthClosed\(/, `${name} wajib memeriksa periode tertutup sebelum menulis.`);
  }
});

// ---------------------------------------------------------------------------
// Kelas bug 5: koleksi berjendela tanpa indeks komposit. Query listener
// where(schoolId)+orderBy tanpa indeks = FAILED_PRECONDITION di produksi
// pada setiap login (emulator tidak menegakkan indeks, jadi hanya scan
// struktur ini yang menangkapnya sebelum deploy).
// ---------------------------------------------------------------------------

test('kelas bug indeks listener: setiap koleksi berjendela wajib punya indeks komposit schoolId + kolom orderBy', () => {
  const lwPath = join(srcRoot, 'services/listenerWindow.ts');
  const lw = readFileSync(lwPath, 'utf8');
  const entries: Array<[string, string]> = [];
  for (const m of lw.matchAll(/(\w+): \{\s*\n\s*limit: \d+,\s*\n\s*orderBy: '(\w+)',/g)) {
    entries.push([m[1], m[2]]);
  }
  assert.ok(entries.length >= 6, `Pemindai LISTENER_WINDOW hanya menemukan ${entries.length} entri; perbaiki pemindai.`);
  const indexes = JSON.parse(readFileSync(join(srcRoot, '..', 'firestore.indexes.json'), 'utf8')) as {
    indexes: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string; order: string }> }>;
  };
  const byColl = new Map(indexes.indexes.map((i) => [i.collectionGroup, i.fields]));
  for (const [name, orderBy] of entries) {
    const fields = byColl.get(name);
    assert.ok(fields, `${name} berjendela tetapi tidak ada indeks komposit di firestore.indexes.json — listener cloud akan gagal FAILED_PRECONDITION. Deploy indeksnya sebelum hosting.`);
    assert.equal(fields[0].fieldPath, 'schoolId', `${name}: field indeks pertama wajib schoolId.`);
    assert.equal(fields[1].fieldPath, orderBy, `${name}: field kedua indeks wajib ${orderBy}.`);
    // cadets adalah satu-satunya jendela ascending (query tanpa 'desc').
    assert.equal(fields[1].order, name === 'cadets' ? 'ASCENDING' : 'DESCENDING', `${name}: arah indeks tidak cocok dengan query listener.`);
  }
});

// ---------------------------------------------------------------------------
// Kelas bug 6: nilai limit query Firestore melebihi batas keras server
// (10.000). Listener kita selalu meminta windowSize+1 (sentinel
// keterpotongan), jadi jendela efektif tidak boleh melebihi 9.999 —
// limit 10.000/12.000 di config dan kenaikan "muat semua" ke 50.000
// membuat listener cashflows/invoices gagal total di setiap login cloud.
// ---------------------------------------------------------------------------

test('kelas bug batas limit server: jendela listener ter-clamp sehingga limit+1 tidak pernah melebihi 10000', () => {
  const lw = readFileSync(join(srcRoot, 'services/listenerWindow.ts'), 'utf8');
  assert.match(lw, /MAX_LISTENER_LIMIT = 10000/, 'batas keras server wajib tercatat di listenerWindow.');
  assert.match(lw, /MAX_WINDOW_SIZE = MAX_LISTENER_LIMIT - 1/, 'jendela efektif wajib 9999 agar sentinel +1 tetap sah.');
  const data = readFileSync(join(srcRoot, 'context/useFinanceData.ts'), 'utf8');
  assert.equal(
    (data.match(/Math\.min\(MAX_WINDOW_SIZE,/g) ?? []).length,
    3,
    'ketiga titik query berjendela (subscribeCol, cadets, cadetContacts) wajib ter-clamp'
  );
  const ctx = readFileSync(join(srcRoot, 'context/FinanceContext.tsx'), 'utf8');
  assert.match(ctx, /if \(cfg\.affectsTotals\) next\[name\] = MAX_WINDOW_SIZE;/, 'loadAllData wajib hanya menaikkan koleksi berdampak-total ke maksimum (bukan semua koleksi).');
});
