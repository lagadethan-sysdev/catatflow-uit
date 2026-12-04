import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptGuardianPhoneWithKey,
  encryptGuardianPhoneWithKey,
} from './contactCrypto';

const key = Uint8Array.from(Buffer.from('0123456789abcdef0123456789abcdef', 'utf8'));
const otherKey = Uint8Array.from(Buffer.from('fedcba9876543210fedcba9876543210', 'utf8'));

test('enkripsi kontak: ciphertext tidak mengandung nomor plaintext', async () => {
  const phone = '081234567890';
  const fields = await encryptGuardianPhoneWithKey(phone, key);

  assert.equal(fields.phoneAlg, 'AES-GCM:v1');
  assert.ok(fields.phoneEnc.length >= 16);
  assert.ok(fields.phoneIv.length >= 16);
  assert.equal(fields.phoneEnc.includes(phone), false);
  assert.equal(Buffer.from(fields.phoneEnc, 'base64').toString('utf8').includes(phone), false);
});

test('enkripsi kontak: dekripsi dengan kunci sama mengembalikan nomor', async () => {
  const phone = '080000000006';
  const fields = await encryptGuardianPhoneWithKey(phone, key);
  assert.equal(await decryptGuardianPhoneWithKey(fields, key), phone);
});

test('enkripsi kontak: kunci salah dan ciphertext diubah ditolak', async () => {
  const fields = await encryptGuardianPhoneWithKey('081234567890', key);

  await assert.rejects(() => decryptGuardianPhoneWithKey(fields, otherKey));
  await assert.rejects(() =>
    decryptGuardianPhoneWithKey({ ...fields, phoneEnc: `${fields.phoneEnc.slice(0, -4)}AAAA` }, key)
  );
});
