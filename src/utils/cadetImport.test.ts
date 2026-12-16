import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCadetCsv,
  validateCadetImport,
  buildCadetImportTemplate,
} from './cadetImport.ts';

const CLASSES = [
  { id: 'cls-1', name: 'XII NKN-A', major: 'Nautika Kapal Niaga' },
  { id: 'cls-2', name: 'X TK-B', major: 'Teknika Kapal Niaga' },
];

test('parseCadetCsv: delimiter koma, header NISN/nama/kelas', () => {
  const rows = parseCadetCsv(
    'NISN,Nama,Kelas,Tahun Masuk,Wali,No WhatsApp Wali\n1234567890,Budi Santoso,XII NKN-A,2024,Bpk. Anton,081234567890'
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[1][0], '1234567890');
  assert.equal(rows[1][1], 'Budi Santoso');
});

test('parseCadetCsv: delimiter titik koma khas Excel Indonesia + alias NIS', () => {
  const rows = parseCadetCsv('NIS;Nama Lengkap;Kelas;Wali\n1234567890;Budi;X TK-B;Anton');
  assert.equal(rows.length, 2);
  assert.equal(rows[1][1], 'Budi');
});

test('parseCadetCsv: field berkuote berisi koma tidak terpotong', () => {
  const rows = parseCadetCsv('NISN,Nama,Kelas,Wali\n1234567890,"Santoso, Budi",XII NKN-A,Anton');
  assert.equal(rows[1][1], 'Santoso, Budi');
});

test('validateCadetImport: baris valid terpetakan ke kelas & kompetensi', () => {
  const rows = parseCadetCsv(
    'NISN,Nama,Kelas,Tahun Masuk,Wali,No WhatsApp Wali\n1234567890,Budi Santoso,xii nkn-a,2024,Bpk. Anton,0812-3456-7890'
  );
  const { valid, errors, total } = validateCadetImport(rows, CLASSES, new Set());
  assert.equal(total, 1);
  assert.deepEqual(errors, []);
  assert.equal(valid.length, 1);
  assert.equal(valid[0].classId, 'cls-1');
  assert.equal(valid[0].major, 'Nautika Kapal Niaga');
  assert.equal(valid[0].entryYear, 2024);
  assert.equal(valid[0].guardianPhone, '081234567890');
});

test('validateCadetImport: NISN bukan 10 digit = error baris', () => {
  const rows = parseCadetCsv('NISN,Nama,Kelas,Wali\n12345,Budi,XII NKN-A,Anton');
  const { valid, errors } = validateCadetImport(rows, CLASSES, new Set());
  assert.equal(valid.length, 0);
  assert.match(errors[0].message, /10 digit/);
  assert.equal(errors[0].line, 2);
});

test('validateCadetImport: kelas tak dikenal, duplikat file, duplikat existing, telepon invalid', () => {
  const text = [
    'NISN,Nama,Kelas,Wali,No WhatsApp Wali',
    '1234567890,Budi,Kelas Fiktif,Anton,081234567890',
    '1234567891,Citra,XII NKN-A,Wati,telepon-rusak',
    '1234567891,Duplikat,XII NKN-A,Wati,081200000000',
    '1234567892,Sudah Ada,XII NKN-A,Wati,081200000001',
  ].join('\n');
  const { valid, errors } = validateCadetImport(parseCadetCsv(text), CLASSES, new Set(['1234567892']));
  assert.equal(valid.length, 0);
  assert.equal(errors.length, 4);
  assert.match(errors[0].message, /tidak ditemukan/);
  assert.match(errors[1].message, /WhatsApp/);
  assert.match(errors[2].message, /duplikat/);
  assert.match(errors[3].message, /sudah terdaftar/);
});

test('validateCadetImport: telepon kosong diterima (kontak menyusul), tahun kosong diterima', () => {
  const rows = parseCadetCsv('NISN,Nama,Kelas,Wali\n1234567890,Budi,XII NKN-A,Anton');
  const { valid, errors } = validateCadetImport(rows, CLASSES, new Set());
  assert.deepEqual(errors, []);
  assert.equal(valid[0].guardianPhone, '');
  assert.equal(valid[0].entryYear, undefined);
});

test('validateCadetImport: header wajib hilang = satu error global', () => {
  const rows = parseCadetCsv('NISN,Nama\n1234567890,Budi');
  const { valid, errors } = validateCadetImport(rows, CLASSES, new Set());
  assert.equal(valid.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /Header wajib/);
});

test('parseCadetCsv: BOM UTF-8 dari Excel tidak merusak header pertama', () => {
  const rows = parseCadetCsv('\uFEFFNISN,Nama,Kelas,Wali\n1234567890,Budi,X TK-B,Anton');
  const { valid, errors } = validateCadetImport(rows, CLASSES, new Set());
  assert.deepEqual(errors, []);
  assert.equal(valid.length, 1);
});

test('buildCadetImportTemplate: header + contoh baris NISN 10 digit', () => {
  const tpl = buildCadetImportTemplate();
  assert.match(tpl, /NISN,Nama,Kelas/);
  assert.match(tpl, /1234567890/);
});
