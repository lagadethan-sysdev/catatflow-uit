import { SCHOOL_ID } from '../types/finance';

export const CONTACT_CIPHER_ALG = 'AES-GCM:v1';
const IV_BYTES = 12;
const KEY_BYTES = 32;

export interface EncryptedContactFields {
  phoneEnc: string;
  phoneIv: string;
  phoneAlg: typeof CONTACT_CIPHER_ALG;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.trim());
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto tidak tersedia pada lingkungan ini.');
  }
  return subtle;
}

async function importKey(rawKey: Uint8Array): Promise<CryptoKey> {
  if (rawKey.length !== KEY_BYTES) {
    throw new Error(`Kunci enkripsi kontak harus ${KEY_BYTES} byte.`);
  }
  const rawBuffer = new Uint8Array(rawKey.length);
  rawBuffer.set(rawKey);
  return getSubtle().importKey('raw', rawBuffer, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/** Kunci dibaca dari environment, bukan dari source code. */
function configuredKey(): Uint8Array {
  const configured = import.meta.env?.VITE_CADET_CONTACT_KEY;
  if (!configured) {
    throw new Error('VITE_CADET_CONTACT_KEY belum diisi. Isi dengan base64 kunci 32 byte.');
  }
  const raw = base64ToBytes(configured);
  if (raw.length !== KEY_BYTES) {
    throw new Error(`VITE_CADET_CONTACT_KEY harus base64 dari ${KEY_BYTES} byte.`);
  }
  return raw;
}

async function encryptWithKey(phone: string, rawKey: Uint8Array): Promise<EncryptedContactFields> {
  const key = await importKey(rawKey);
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(iv);
  const additionalData = new TextEncoder().encode(SCHOOL_ID);
  const ciphertext = await getSubtle().encrypt(
    { name: 'AES-GCM', iv, additionalData, tagLength: 128 },
    key,
    new TextEncoder().encode(phone)
  );
  return {
    phoneEnc: bytesToBase64(new Uint8Array(ciphertext)),
    phoneIv: bytesToBase64(iv),
    phoneAlg: CONTACT_CIPHER_ALG,
  };
}

async function decryptWithKey(fields: EncryptedContactFields, rawKey: Uint8Array): Promise<string> {
  if (fields.phoneAlg !== CONTACT_CIPHER_ALG) {
    throw new Error('Algoritma enkripsi kontak tidak dikenal.');
  }
  const key = await importKey(rawKey);
  const additionalData = new TextEncoder().encode(SCHOOL_ID);
  const plaintext = await getSubtle().decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(fields.phoneIv),
      additionalData,
      tagLength: 128,
    },
    key,
    base64ToBytes(fields.phoneEnc)
  );
  return new TextDecoder().decode(plaintext);
}

/** Dipakai aplikasi: kunci berasal dari environment. */
export function encryptGuardianPhone(phone: string): Promise<EncryptedContactFields> {
  return encryptWithKey(phone, configuredKey());
}

/** Dipakai aplikasi saat membaca dokumen Firestore. */
export function decryptGuardianPhone(fields: EncryptedContactFields): Promise<string> {
  return decryptWithKey(fields, configuredKey());
}

/** Dipakai test unit dengan kunci buatan, tanpa environment Vite. */
export function encryptGuardianPhoneWithKey(
  phone: string,
  rawKey: Uint8Array
): Promise<EncryptedContactFields> {
  return encryptWithKey(phone, rawKey);
}

/** Dipakai test unit dengan kunci buatan, tanpa environment Vite. */
export function decryptGuardianPhoneWithKey(
  fields: EncryptedContactFields,
  rawKey: Uint8Array
): Promise<string> {
  return decryptWithKey(fields, rawKey);
}
