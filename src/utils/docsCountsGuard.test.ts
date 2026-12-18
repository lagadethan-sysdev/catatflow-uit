import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guard angka test di dokumen. README, PRD, TECH-STACK, HANDOFF, KONTEKS, dan
 * bagian Snapshot PROGRES menuliskan jumlah test (unit, skenario emulator,
 * Playwright) yang pernah basi tiga kali (160→161→171, 123→125). Log historis
 * PROGRES di bawah Snapshot sengaja tidak dipindai: angka lamanya adalah
 * catatan masa lalu yang benar pada waktunya. Angka dihitung dari sumbernya — daftar file di
 * script `npm test`, file rulesEmulator, jumlah spec × project Playwright —
 * lalu SEMUA kemunculan pola tersebut di dokumen dipaksa sama. Slice yang
 * menambah test tanpa memperbarui dokumen langsung merah di sini.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

function countTests(relPath: string): number {
  const text = readFileSync(join(root, relPath), 'utf8');
  return (text.match(/^\s*(?:await\s+)?test\(/gm) ?? []).length;
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  scripts: { test: string };
};
const unitFiles = pkg.scripts.test.match(/src\/[\w./]+\.test\.ts/g) ?? [];

const unitCount = unitFiles.reduce((n, f) => n + countTests(f), 0);
const emulatorCount = countTests('src/firestore/rulesEmulator.test.ts');
const specFiles = readdirSync(join(root, 'e2e')).filter((f) => f.endsWith('.spec.ts'));
const specTests = specFiles.reduce((n, f) => n + countTests(`e2e/${f}`), 0);
const projectCount = (
  readFileSync(join(root, 'playwright.config.ts'), 'utf8').match(/^\s*\{\s*name: '/gm) ?? []
).length;
// Kasus yang dilaporkan Playwright = deklarasi test × project viewport.
const e2eTotal = specTests * projectCount;

const DOCS = ['README.md', 'PRD.md', 'TECH-STACK.md', 'HANDOFF.md', 'KONTEKS.md'];

/** PROGRES: hanya bagian Snapshot (sebelum "## Sedang berjalan") yang
 *  memindai angka — sisanya log historis yang sah berangka lama. */
function progresSnapshot(): string {
  const text = readFileSync(join(root, 'PROGRES.md'), 'utf8');
  const end = text.indexOf('\n## Sedang berjalan');
  return end === -1 ? text : text.slice(0, end);
}

/** Jumlah kemunculan pola per dokumen + semua angka yang cocok. */
function ambilAngka(polanya: RegExp): Array<{ doc: string; angka: number[] }> {
  const docs = [
    ...DOCS.map((doc) => ({ doc, text: readFileSync(join(root, doc), 'utf8') })),
    { doc: 'PROGRES.md (Snapshot)', text: progresSnapshot() },
  ];
  return docs.map(({ doc, text }) => ({
    doc,
    angka: [...text.matchAll(polanya)].map((m) => Number(m[1])),
  }));
}

test('dokumen: jumlah unit == test di script npm test (semua kemunculan)', () => {
  const temuan = ambilAngka(/(\d+) (?:test unit|unit \+ guard)/g);
  assert.ok(
    temuan.some((t) => t.angka.length > 0),
    'Pola "N test unit"/"N unit + guard" tidak ditemukan di dokumen mana pun; perbaiki pemindai.'
  );
  for (const { doc, angka } of temuan) {
    for (const n of angka) {
      assert.equal(n, unitCount, `${doc}: ${n} != jumlah test npm test (${unitCount}).`);
    }
  }
});

test('dokumen: jumlah skenario emulator == test di rulesEmulator.test.ts', () => {
  const temuan = ambilAngka(/(\d+) skenario/g);
  assert.ok(
    temuan.some((t) => t.angka.length > 0),
    'Pola "N skenario" tidak ditemukan; perbaiki pemindai.'
  );
  for (const { doc, angka } of temuan) {
    for (const n of angka) {
      assert.equal(n, emulatorCount, `${doc}: ${n} != jumlah test rulesEmulator (${emulatorCount}).`);
    }
  }
});

test('dokumen: "N passed + M skipped" Playwright == jumlah spec × jumlah project', () => {
  assert.ok(unitFiles.length > 10, 'Daftar file test di script npm test tidak terbaca.');
  assert.ok(specTests > 5, 'Deklarasi test di e2e/*.spec.ts tidak terbaca.');
  assert.ok(projectCount > 0, 'Project Playwright di playwright.config.ts tidak terbaca.');
  const temuan = [
    ...DOCS.map((doc) => ({ doc, text: readFileSync(join(root, doc), 'utf8') })),
    { doc: 'PROGRES.md (Snapshot)', text: progresSnapshot() },
  ].map(({ doc, text }) => ({ doc, pasangan: [...text.matchAll(/(\d+) passed \+ (\d+) skipped/g)] }));
  assert.ok(
    temuan.some((t) => t.pasangan.length > 0),
    'Pola "N passed + M skipped" tidak ditemukan; perbaiki pemindai.'
  );
  for (const { doc, pasangan } of temuan) {
    for (const m of pasangan) {
      const total = Number(m[1]) + Number(m[2]);
      assert.equal(
        total,
        e2eTotal,
        `${doc}: ${m[0]} = ${total} != ${specTests} test × ${projectCount} project (${e2eTotal}).`
      );
    }
  }
});
