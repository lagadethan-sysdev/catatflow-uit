import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = here.replace(/[\\/]src[\\/]services[\\/]cloudErrorGuard\.test\.ts$/, '');
const firebase = readFileSync(`${root}/src/services/firebase.ts`, 'utf8');
const context = readFileSync(`${root}/src/context/FinanceContext.tsx`, 'utf8');

test('S-cloud: handleFirestoreError melaporkan error sebelum melempar', () => {
  const start = firebase.indexOf('export function handleFirestoreError');
  assert.notEqual(start, -1);
  const body = firebase.slice(start, firebase.indexOf('\n}', start));
  assert.ok(body.indexOf('firestoreErrorReporter?.') >= 0);
  assert.ok(body.indexOf('firestoreErrorReporter?.') < body.indexOf('throw operationError'));
});

test('S-cloud: provider memasang reporter dan menyerap rejection yang sudah dilaporkan', () => {
  assert.match(context, /setFirestoreErrorReporter\(\(error\) =>/);
  assert.match(context, /setFirestoreErrorReporter\(null\)/);
  assert.match(context, /unhandledrejection/);
  assert.match(context, /instanceof FirestoreOperationError/);
});
