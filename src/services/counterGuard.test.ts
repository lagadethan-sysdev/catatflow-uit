import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]services[\\/]counterGuard\.test\.ts$/, '');
const rules = readFileSync(`${root}/firestore.rules`, 'utf8');

function blockOf(startMarker: string) {
  const start = rules.indexOf(startMarker);
  assert.notEqual(start, -1, `blok ${startMarker} harus ada`);
  const end = rules.indexOf('\n    }', start);
  assert.notEqual(end, -1);
  return rules.slice(start, end);
}

test('S9: counters terlindungi aturan — tulis hanya peran operasional, naik tepat satu, tidak bisa dihapus', () => {
  const block = blockOf('match /counters/{counterId}');
  assert.match(block, /allow get, list: if isAuthorizedStaff\(\)/);
  assert.match(block, /allow create: if isOperationalActor\(\)[\s\S]*?incoming\(\)\.seq == 1;/);
  assert.match(block, /allow update: if isOperationalActor\(\)[\s\S]*?incoming\(\)\.seq == existing\(\)\.seq \+ 1;/);
  assert.doesNotMatch(block, /allow (create|update)[^;]*isAuthorizedStaff/);
  assert.match(block, /allow delete: if false/);
  assert.match(rules, /function isValidCounter/);
  assert.match(rules, /data\.seq is int && data\.seq >= 1/);
  // Id dokumen closing wajib cocok dengan periodenya di create DAN update —
  // tanpa ini, kunci periode (isPeriodOpen membaca close-<periodMonth>)
  // bisa dilewati dengan membuat dokumen closing ber-id lain.
  const closing = blockOf('match /monthlyClosings/{closingId}');
  assert.equal(
    (closing.match(/closingId == 'close-' \+ incoming\(\)\.periodMonth/g) ?? []).length,
    2,
    'format id closing wajib ditegakkan di create dan update'
  );
});
