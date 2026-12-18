import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Penjaga regresi untuk temuan K-3.
 *
 * K-3 terjadi karena tujuh jalur hapus memakai `deleteDoc` telanjang tanpa
 * menulis `auditLogs`, sehingga transaksi bisa hilang tanpa jejak. Karena
 * `auditLogs` bersifat `allow update, delete: if false`, satu-satunya cara
 * menghilangkan jejak adalah tidak pernah menulisnya.
 *
 * Test ini membaca sumber `FinanceContext.tsx` dan menegakkan tiga aturan:
 *   1. tidak boleh ada `deleteDoc(...)` — semua hapus wajib lewat batch;
 *   2. setiap blok `useCallback` yang menghapus dokumen koleksi wajib juga
 *      membangun entri audit (`buildAuditLogEntry`);
 *   3. `deleteCashflow` tidak lagi menghapus cashflows — ia mendelegasikan ke
 *      `createContraCashflow` karena transaksi keuangan hanya boleh dibalik.
 *
 * Pendekatan statis dipilih karena modul ini mengimpor Firebase dan tidak bisa
 * dijalankan di Node tanpa emulator.
 */

const here = dirname(fileURLToPath(import.meta.url));
// Jalur cashflow (add/correct/contra/delete) pindah ke useCashflowMutations.ts
// (slice refactor); seluruh assertion di bawah berlaku untuk gabungan kedua
// sumber — cakupan diperluas, tidak dilemahkan.
const source =
  readFileSync(join(here, 'FinanceContext.tsx'), 'utf8') +
  readFileSync(join(here, 'useCashflowMutations.ts'), 'utf8') +
  readFileSync(join(here, 'useMasterDataMutations.ts'), 'utf8') +
  readFileSync(join(here, 'useAdvanceCalendarMutations.ts'), 'utf8') +
  readFileSync(join(here, 'useSettingsMutations.ts'), 'utf8') +
  readFileSync(join(here, 'useProofBankMutations.ts'), 'utf8');

interface CallbackBlock {
  name: string;
  body: string;
}

function callbackBlocks(src: string): CallbackBlock[] {
  const marks: Array<{ name: string; start: number }> = [];
  const pattern = /const\s+(\w+)\s*=\s*useCallback\(/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(src)) !== null) {
    marks.push({ name: match[1], start: match.index });
  }
  return marks.map((mark, index) => ({
    name: mark.name,
    body: src.slice(mark.start, index + 1 < marks.length ? marks[index + 1].start : src.length),
  }));
}

// Hanya penghapusan dokumen koleksi nyata. `batch.delete(doc(db, PROOF_COLLECTION, ...))`
// sengaja dikecualikan karena selalu bagian dari operasi yang sudah diaudit
// (penggantian lampiran bukti pada `updateTransactionProof`).
const DELETES_COLLECTION_DOC = /batch\.delete\(doc\(db,\s*'/;
const CLOUD_WITH_AUDIT = /commitCloudAudit\(|buildAuditLogEntry\(/;


const blocks = callbackBlocks(source);
const deletingBlocks = blocks.filter((b) => DELETES_COLLECTION_DOC.test(b.body));

test('tidak ada deleteDoc telanjang di FinanceContext', () => {
  assert.equal(
    /(^|[^.\w])deleteDoc\s*\(/.test(source),
    false,
    'Semua penghapusan harus lewat writeBatch agar bisa menulis audit log dalam transaksi yang sama.'
  );
});

test('setiap jalur hapus membangun entri audit log', () => {
  const offenders = deletingBlocks
    .filter((b) => !CLOUD_WITH_AUDIT.test(b.body))
    .map((b) => b.name);
  assert.deepEqual(
    offenders,
    [],
    `Fungsi berikut menghapus dokumen tanpa menulis audit log: ${offenders.join(', ')}`
  );
});

test('helper commitCloudAudit menulis entri audit di batch yang sama & rollback saat gagal', () => {
  // Invarian "stage + commit dalam satu batch" kini hidup SATU kali di helper;
  // jalur hapus cukup memanggilnya (test pertama) — cakupan tidak dilemahkan.
  const start = source.indexOf('const commitCloudAudit = useCallback(');
  const end = source.indexOf('const updateStandardCadetCohortAmount = useCallback(');
  assert.ok(start >= 0 && end > start, 'helper commitCloudAudit harus ada');
  const helper = source.slice(start, end);
  assert.match(helper, /buildAuditLogEntry\(/, 'helper wajib membangun entri audit');
  assert.match(helper, /stageAuditLog\(batch, entry\)/, 'entri wajib distaging ke batch');
  assert.match(helper, /await batch\.commit\(\)/, 'batch wajib di-commit atomik');
  assert.match(helper, /rollbackAuditChainHead\(\)/, 'kegagalan commit wajib mereset kepala rantai');
  // Jalur hapus yang belum lewat helper (file lain) tetap wajib stage sendiri.
  const legacy = deletingBlocks.filter(
    (b) => /buildAuditLogEntry\(/.test(b.body) && !/commitCloudAudit\(/.test(b.body)
  );
  const legacyOffenders = legacy
    .filter((b) => !/stageAuditLog\(batch,/.test(b.body))
    .map((b) => b.name);
  assert.deepEqual(
    legacyOffenders,
    [],
    `Jalur hapus pola lama tanpa stageAuditLog: ${legacyOffenders.join(', ')}`
  );
});

test('jumlah jalur hapus terkunci di 7 — jalur baru wajib ditambahkan ke audit', () => {
  assert.deepEqual(
    deletingBlocks.map((b) => b.name).sort(),
    [
      'deleteBankStatementMutation',
      'deleteCadet',
      'deleteCalendarDeadline',
      'deleteCategory',
      'deleteClass',
      'deleteFundSource',
      'deleteStaffInvite',
    ],
    'Jika ada jalur hapus baru, tambahkan audit log-nya lalu perbarui daftar ini.'
  );
});

test('deleteCashflow tidak menghapus dokumen, melainkan memanggil jurnal pembalikan', () => {
  const block = blocks.find((b) => b.name === 'deleteCashflow');
  assert.ok(block, 'Fungsi deleteCashflow harus tetap ada sebagai kompatibilitas UI.');
  assert.match(block.body, /createContraCashflow\(/, 'Tombol hapus wajib membuat jurnal pembalikan.');
  assert.doesNotMatch(block.body, /batch\.delete\(doc\(db,\s*'cashflows'/, 'Transaksi tidak boleh dihapus.');
});

test('createContraCashflow ikut membalik paidAmount invoice penerimaan', () => {
  const block = blocks.find((b) => b.name === 'createContraCashflow');
  assert.ok(block, 'Fungsi createContraCashflow harus tetap ada.');
  assert.match(block.body, /reverseInstallmentPayment\(/, 'Pembalikan kas wajib menghitung pembalikan piutang.');
  assert.match(block.body, /persistDemo\(\{[^}]*invoices/, 'Mode demo wajib menyimpan invoice yang dibalik.');
  assert.match(block.body, /isMonthClosed\(linkedInvoice\.periodMonth\)/, 'Invoice periode tertutup tidak boleh diubah.');
  // Cloud wajib transaksi baca-segar: nilai absolut dari snapshot lokal
  // menimpa pembayaran konkuren (temuan audit). Batch lama dilarang di sini.
  assert.match(block.body, /runTransaction\(db, async \(transaction\)/, 'Contra cloud wajib commit via transaksi.');
  assert.match(block.body, /transaction\.get\(korRef\)/, 'Contra wajib abort bila dokumen kor-<txId> sudah ada.');
  assert.match(block.body, /transaction\.update\(invoiceRef/, 'Pembalikan invoice wajib dari baca segar transaksi.');
  assert.doesNotMatch(block.body, /batch\.update\(doc\(db,\s*'invoices'/, 'Contra tidak boleh menulis paidAmount absolut dari snapshot.');
  assert.match(block.body, /getDocsFromServer\(/, 'Pemeriksaan alokasi cloud wajib dari server, bukan cache lokal.');
  // Kelengkapan contra (temuan audit): presence di atas tidak cukup — contra
  // wajib menolak transaksi yang tidak bisa dibalik utuh hanya dengan kas.
  assert.match(block.body, /target\.isCorrection/, 'Jurnal koreksi tidak boleh dibalik lagi.');
  assert.match(block.body, /c\.correctionOfId === txId/, 'Transaksi yang sudah punya jurnal pembalik wajib ditolak (klik ganda/tab kedua).');
  assert.match(block.body, /linkedAllocationCount > 0/, 'Transaksi beralokasi pembayaran multi wajib ditolak, bukan dibalik sebagian.');
  assert.match(block.body, /isCadetFeeCategory\(target\.categoryId\)/, 'Refund titipan (pengeluaran kategori iuran) wajib ditolak — saldo titipan tidak pulih dari jurnal kas.');
  assert.match(block.body, /disbursementTxId === target\.id/, 'Transaksi panjar wajib ditolak — koreksi lewat data panjar.');
  assert.match(block.body, /kor-\$\{txId\}/, 'Id jurnal pembalik wajib deterministik dari id sasaran agar dobel klik menimpa dokumen yang sama.');
});

test('deleteCategory wajib menolak kategori yang masih dirujuk catatan keuangan', () => {
  const block = blocks.find((b) => b.name === 'deleteCategory');
  assert.ok(block, 'Fungsi deleteCategory harus tetap ada.');
  assert.match(block.body, /linkedCount/, 'deleteCategory wajib menghitung catatan terkait sebelum menghapus.');
  assert.match(block.body, /i\.categoryId === categoryId/, 'tagihan terkait wajib dihitung.');
  assert.match(block.body, /tx\.categoryId === categoryId/, 'transaksi terkait wajib dihitung.');
  assert.match(block.body, /b\.categoryId === categoryId/, 'anggaran terkait wajib dihitung.');
  assert.match(block.body, /tidak dapat dihapus/, 'penolakan harus memberi tahu pengguna.');
});

test('updateCadetStatus cloud menulis perubahan status dan audit dalam satu batch', () => {
  const block = blocks.find((b) => b.name === 'updateCadetStatus');
  assert.ok(block, 'Fungsi updateCadetStatus harus tetap ada.');
  assert.match(block.body, /batch\.update\(doc\(db,\s*'cadets'/, 'Perubahan status wajib lewat batch.');
  assert.match(block.body, /commitCloudAudit\(/, 'Perubahan status wajib lewat helper beraudit.');
});

test('updateFundSourceDetails cloud menulis nama/keterangan dan audit dalam satu batch', () => {
  const block = blocks.find((b) => b.name === 'updateFundSourceDetails');
  assert.ok(block, 'Fungsi updateFundSourceDetails harus tetap ada.');
  assert.match(block.body, /batch\.update\(doc\(db,\s*'fundSources'/, 'Perubahan detail wajib lewat batch.');
  assert.match(block.body, /commitCloudAudit\(/, 'Perubahan detail wajib lewat helper beraudit.');
});

// Audit ponytail sesi registry kompetensi: lima jalur cloud menulis perubahan
// master data dengan updateDoc telanjang (demo-nya beraudit, cloud tidak),
// lolos karena guard ini semula hanya mengunci jalur hapus. Aturan diperluas:
// tidak boleh ada updateDoc/setDoc telanjang di semua sumber mutasi, dan
// jalur ubah master-data wajib lewat batch beraudit.
test('tidak ada updateDoc/setDoc telanjang di sumber mutasi', () => {
  assert.equal(
    /(^|[^.\w])(updateDoc|setDoc)\s*\(/.test(source),
    false,
    'Semua tulis cloud wajib lewat writeBatch + audit log (commitCloudAudit / stageAuditLog), bukan updateDoc/setDoc telanjang.'
  );
});

test('jalur ubah master-data cloud wajib batch beraudit (commitCloudAudit)', () => {
  for (const name of ['toggleCategoryActive', 'toggleFundSourceActive', 'toggleClassActive', 'updateClass']) {
    const block = blocks.find((b) => b.name === name);
    assert.ok(block, `Fungsi ${name} harus tetap ada.`);
    assert.match(block.body, /commitCloudAudit\(/, `${name}: perubahan cloud wajib lewat helper beraudit.`);
    assert.match(block.body, /batch\.(update|set)\(doc\(db,/, `${name}: perubahan cloud wajib lewat batch.`);
  }
});

test('updateStaffInvite cloud menulis invite dan audit dalam satu batch', () => {
  const block = blocks.find((b) => b.name === 'updateStaffInvite');
  assert.ok(block, 'Fungsi updateStaffInvite harus tetap ada.');
  assert.match(block.body, /buildAuditLogEntry\(/, 'updateStaffInvite wajib membangun entri audit.');
  assert.match(block.body, /stageAuditLog\(batch,/, 'Entri audit wajib distaging ke batch yang sama.');
});

test('renameMajor cloud memecah batch besar via chunkArray (batas 500 tulis Firestore)', () => {
  const block = blocks.find((b) => b.name === 'renameMajor');
  assert.ok(block, 'Fungsi renameMajor harus tetap ada.');
  assert.match(block.body, /chunkArray\(targets, 450\)/, 'Rename kompetensi wajib memotong target per batch.');
  assert.match(block.body, /commitCloudAudit\(/, 'Batch pertama rename wajib beraudit.');
});

test('gate kompetensi: addClass & updateClass wajib menolak major tak terdaftar', () => {
  for (const name of ['addClass', 'updateClass']) {
    const block = blocks.find((b) => b.name === name);
    assert.ok(block, `Fungsi ${name} harus tetap ada.`);
    assert.match(
      block.body,
      /isKnownMajor\(major, majors, classes, cadets\)/,
      `${name}: kelas hanya boleh memakai kompetensi yang sudah terdaftar (tab Kompetensi Keahlian).`
    );
  }
});

test('importCadets: NISN divalidasi ulang, batch di-chunk, cloud beraudit per batch', () => {
  const block = blocks.find((b) => b.name === 'importCadets');
  assert.ok(block, 'Fungsi importCadets harus tetap ada.');
  assert.match(block.body, /isValidNisn\(d\.nisn\)/, 'Impor wajib menolak NISN bukan 10 digit di server/layer mutasi.');
  assert.match(block.body, /guardianPhonePlain \? 2 : 1/, 'Taruna ber-kontak wali = 2 tulisan Firestore; chunk impor wajib menghitungnya.');
  assert.match(block.body, /plannedWrites \+ writes > 449/, 'Batch impor wajib berhenti sebelum batas 500 tulis Firestore (449 + 1 entri audit).');
  assert.doesNotMatch(block.body, /chunkArray\(newCadets, 450\)/, 'Chunk 450 taruna bisa 900 tulisan — melebihi batas batch Firestore.');
  assert.match(block.body, /buildAuditLogEntry\(/, 'Setiap batch impor cloud wajib membangun entri audit.');
  assert.match(block.body, /stageAuditLog\(batch, entry\)/, 'Entri audit impor wajib distaging ke batch yang sama.');
});

test('guard dana periode tertutup wajib dari server, bukan jendela listener', () => {
  assert.match(source, /findClosedPeriodTx/, 'helper pemeriksaan transaksi periode tertutup wajib ada.');
  assert.match(source, /getDocsFromServer\(/, 'pemeriksaan cloud wajib dari server (bukan cache/jendela).');
  for (const name of ['updateFundSourceDetails', 'updateFundSourceOpeningBalance']) {
    const block = blocks.find((b) => b.name === name);
    assert.ok(block, `Fungsi ${name} harus tetap ada.`);
    assert.match(block.body, /findClosedPeriodTx\(fundId\)/, `${name} wajib memeriksa transaksi periode tertutup lewat helper server.`);
    assert.doesNotMatch(
      block.body,
      /cashflows\.find\(\(tx\) => tx\.fundSourceId/,
      `${name} tidak boleh hanya membaca state jendela untuk guard periode tertutup.`
    );
  }
});

// SARAN #5 (kelas regresi): membaca seluruh roster `cadetContacts` saat login
// membuat biaya baca linear semua taruna termasuk alumni yang tidak pernah
// dihubungi. Kontak wali hanya boleh diambil lazy per id (getDoc tunggal);
// listener `list` admin tetap di useFinanceData dan dijaga rules.
test('kontak wali: FinanceContext hanya akses doc tunggal, tanpa fetch roster', () => {
  const ctx = readFileSync(join(here, 'FinanceContext.tsx'), 'utf8')
    // Buang blok import: CADET_CONTACT_COLLECTION diimpor multi-baris di sana.
    .replace(/import[\s\S]*?from '[^']*';/g, '');
  const situs = [...ctx.matchAll(/.{0,14}CADET_CONTACT_COLLECTION/g)].map((m) => m[0]);
  assert.ok(situs.length >= 2, 'Pemakaian CADET_CONTACT_COLLECTION tidak terbaca; perbaiki pola pemindai guard.');
  for (const s of situs) {
    assert.match(
      s,
      /doc\(db,\s*CADET_CONTACT_COLLECTION$/,
      `Setiap akses cadetContacts di FinanceContext wajib lewat doc tunggal, bukan collection/getDocs massal: "...${s}"`
    );
  }
  const block = blocks.find((b) => b.name === 'ensureGuardianPhone');
  assert.ok(block, 'ensureGuardianPhone harus tetap ada (kontak wali lazy per id).');
  assert.match(
    block.body,
    /getDoc\(doc\(db,\s*CADET_CONTACT_COLLECTION,\s*cadetId\)/,
    'ensureGuardianPhone wajib mengambil kontak per id lewat getDoc tunggal.'
  );
  assert.doesNotMatch(
    block.body,
    /getDocs\(|collection\(db,/,
    'ensureGuardianPhone tidak boleh membaca roster (getDocs/collection).'
  );
});
