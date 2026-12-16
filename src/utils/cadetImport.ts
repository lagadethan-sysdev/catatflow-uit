import { isValidNisn } from './financeRules.ts';
import { normalizeGuardianPhone, isValidGuardianPhone } from '../services/cadetContacts.ts';
import type { CadetMajor } from '../types/finance.ts';

/** Satu taruna siap-impor hasil validasi (kelas & kompetensi sudah terpetakan). */
export interface CadetImportDraft {
  nisn: string;
  fullName: string;
  classId: string;
  className: string;
  major: CadetMajor;
  guardianName: string;
  /** Digit ternormalisasi; '' bila CSV tidak mengisi nomor wali. */
  guardianPhone: string;
  entryYear?: number;
}

export interface CadetImportError {
  /** Nomor baris file (header = 1, baris data pertama = 2). */
  line: number;
  message: string;
}

export interface CadetImportResult {
  valid: CadetImportDraft[];
  errors: CadetImportError[];
  /** Jumlah baris data (tidak termasuk header). */
  total: number;
}

export interface CadetImportClassRef {
  id: string;
  name: string;
  major: string;
}

type FieldKey = 'nisn' | 'fullName' | 'className' | 'entryYear' | 'guardianName' | 'guardianPhone';

const HEADER_ALIASES: Record<string, FieldKey> = {
  nisn: 'nisn',
  nis: 'nisn',
  nama: 'fullName',
  'nama lengkap': 'fullName',
  'nama taruna': 'fullName',
  'nama lengkap taruna': 'fullName',
  kelas: 'className',
  'nama kelas': 'className',
  'kelas (master data)': 'className',
  'tahun masuk': 'entryYear',
  tahun: 'entryYear',
  wali: 'guardianName',
  'nama wali': 'guardianName',
  'wali murid': 'guardianName',
  'nama orang tua / wali murid': 'guardianName',
  'orang tua': 'guardianName',
  'no whatsapp wali': 'guardianPhone',
  'nomor whatsapp wali': 'guardianPhone',
  whatsapp: 'guardianPhone',
  telepon: 'guardianPhone',
  hp: 'guardianPhone',
  'no wa': 'guardianPhone',
};

const REQUIRED_HEADERS: FieldKey[] = ['nisn', 'fullName', 'className', 'guardianName'];

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells.map((c) => c.trim());
}

/** Parse CSV: delimiter terdeteksi dari baris header (titik koma bila ada, jika tidak koma). */
export function parseCadetCsv(text: string): string[][] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const delimiter = lines[0].includes(';') ? ';' : ',';
  return lines.map((l) => splitCsvLine(l, delimiter));
}

/**
 * Validasi baris CSV terhadap kelas yang ada & NISN terdaftar.
 * Baris yang gagal tidak masuk `valid` (impor hanya menulis baris valid);
 * alasannya dilaporkan per baris agar admin bisa memperbaiki file sumbernya.
 */
export function validateCadetImport(
  rows: string[][],
  classes: CadetImportClassRef[],
  existingNisns: ReadonlySet<string>
): CadetImportResult {
  if (rows.length === 0) {
    return { valid: [], errors: [{ line: 1, message: 'File kosong — tidak ada header dan baris data.' }], total: 0 };
  }

  const headerIndex = new Map<FieldKey, number>();
  rows[0].forEach((cell, idx) => {
    const key = HEADER_ALIASES[cell.trim().toLowerCase().replace(/\s+/g, ' ')];
    if (key && !headerIndex.has(key)) headerIndex.set(key, idx);
  });
  const missing = REQUIRED_HEADERS.filter((k) => !headerIndex.has(k));
  if (missing.length > 0) {
    const labels: Record<FieldKey, string> = {
      nisn: 'NISN', fullName: 'Nama', className: 'Kelas', entryYear: 'Tahun Masuk',
      guardianName: 'Wali', guardianPhone: 'No WhatsApp Wali',
    };
    return {
      valid: [],
      errors: [{ line: 1, message: `Header wajib kurang: ${missing.map((m) => labels[m]).join(', ')}.` }],
      total: Math.max(0, rows.length - 1),
    };
  }

  const classByName = new Map<string, CadetImportClassRef>();
  for (const cls of classes) {
    const key = cls.name.trim().toLowerCase();
    if (!classByName.has(key)) classByName.set(key, cls);
  }

  const cellOf = (row: string[], key: FieldKey): string => {
    const idx = headerIndex.get(key);
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  const valid: CadetImportDraft[] = [];
  const errors: CadetImportError[] = [];
  const seenInFile = new Set<string>();

  for (let i = 1; i < rows.length; i += 1) {
    const line = i + 1;
    const row = rows[i];
    const nisn = cellOf(row, 'nisn').replace(/[\s-]/g, '');
    const fullName = cellOf(row, 'fullName');
    const classNameInput = cellOf(row, 'className');
    const guardianName = cellOf(row, 'guardianName');
    const rawEntryYear = cellOf(row, 'entryYear');
    const rawPhone = cellOf(row, 'guardianPhone');

    if (!isValidNisn(nisn)) {
      errors.push({ line, message: `NISN "${cellOf(row, 'nisn')}" harus tepat 10 digit angka.` });
      continue;
    }
    if (seenInFile.has(nisn)) {
      errors.push({ line, message: `NISN ${nisn} duplikat di dalam file.` });
      continue;
    }
    seenInFile.add(nisn);
    if (existingNisns.has(nisn)) {
      errors.push({ line, message: `NISN ${nisn} sudah terdaftar untuk taruna lain.` });
      continue;
    }
    if (fullName.length < 2) {
      errors.push({ line, message: 'Nama taruna wajib diisi (minimal 2 karakter).' });
      continue;
    }
    const cls = classByName.get(classNameInput.toLowerCase());
    if (!cls) {
      errors.push({ line, message: `Kelas "${classNameInput}" tidak ditemukan di Master Data — tambahkan dulu di tab Kelas.` });
      continue;
    }
    if (guardianName.length < 2) {
      errors.push({ line, message: 'Nama wali wajib diisi.' });
      continue;
    }
    let entryYear: number | undefined;
    if (rawEntryYear !== '') {
      entryYear = Number(rawEntryYear);
      if (!Number.isInteger(entryYear) || entryYear < 2000 || entryYear > 2100) {
        errors.push({ line, message: `Tahun masuk "${rawEntryYear}" harus angka 2000–2100.` });
        continue;
      }
    }
    const guardianPhone = rawPhone !== '' ? normalizeGuardianPhone(rawPhone) : '';
    if (rawPhone !== '' && !isValidGuardianPhone(guardianPhone)) {
      errors.push({ line, message: `No. WhatsApp wali "${rawPhone}" tidak valid (8–20 digit).` });
      continue;
    }

    valid.push({
      nisn,
      fullName,
      classId: cls.id,
      className: cls.name,
      major: cls.major as CadetMajor,
      guardianName,
      guardianPhone,
      entryYear,
    });
  }

  return { valid, errors, total: rows.length - 1 };
}

/** Template CSV siap unduh untuk admin (Excel: simpan sebagai CSV UTF-8). */
export function buildCadetImportTemplate(): string {
  return [
    'NISN,Nama,Kelas,Tahun Masuk,Wali,No WhatsApp Wali',
    '1234567890,Contoh Nama Taruna,XII NKN-A,2024,Bpk. Orang Tua Contoh,081234567890',
  ].join('\n');
}
