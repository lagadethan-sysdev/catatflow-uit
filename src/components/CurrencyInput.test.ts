import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyDigits, formatCurrencyDigits } from './CurrencyInput';

test('input nominal menyimpan digit mentah dan menampilkan titik ribuan', () => {
  assert.equal(currencyDigits('1.234.567'), '1234567');
  assert.equal(currencyDigits('Rp 2.500.000'), '2500000');
  assert.equal(currencyDigits(''), '');
  assert.equal(currencyDigits('000'), '0');
  assert.equal(currencyDigits('000250'), '250');
  assert.equal(formatCurrencyDigits('1234567'), '1.234.567');
  assert.equal(formatCurrencyDigits('250000'), '250.000');
  assert.equal(formatCurrencyDigits(''), '');
});
