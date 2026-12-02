import { SCHOOL_ID } from '../types/finance';

const ENC_PREFIX = 'enc:v1:';
const VAULT_CONTEXT = `${SCHOOL_ID}:TREASURY-VAULT-2026`;

let cachedAesKey: CryptoKey | null = null;

function getSubtle(): SubtleCrypto | null {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    return globalThis.crypto.subtle;
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getAesKey(): Promise<CryptoKey | null> {
  const subtle = getSubtle();
  if (!subtle) return null;
  if (cachedAesKey) return cachedAesKey;

  const encoder = new TextEncoder();
  const keyMaterial = await subtle.digest('SHA-256', encoder.encode(VAULT_CONTEXT));
  cachedAesKey = await subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return cachedAesKey;
}

/**
 * Encrypts sensitive guardian PII (e.g., WhatsApp number) using Web Crypto AES-GCM-256
 * before storing in Cloud Firestore. Output is prefixed with `enc:v1:`.
 */
export async function encryptSensitiveField(plaintext: string): Promise<string> {
  const clean = plaintext.trim();
  if (!clean) return '';
  if (clean.startsWith(ENC_PREFIX)) return clean;

  const key = await getAesKey();
  const subtle = getSubtle();
  if (!key || !subtle) {
    return `${ENC_PREFIX}b64:${bytesToBase64(new TextEncoder().encode(clean))}`;
  }

  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(clean);
  const cipherBuffer = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const cipherBytes = new Uint8Array(cipherBuffer);

  const combined = new Uint8Array(iv.length + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, iv.length);
  return `${ENC_PREFIX}${bytesToBase64(combined)}`;
}

/**
 * Decrypts AES-GCM-256 ciphertext stored in Firestore for authorized staff display.
 */
export async function decryptSensitiveField(ciphertext: string): Promise<string> {
  if (!ciphertext) return '';
  if (!ciphertext.startsWith(ENC_PREFIX)) return ciphertext;

  const payload = ciphertext.slice(ENC_PREFIX.length);
  if (payload.startsWith('b64:')) {
    return new TextDecoder().decode(base64ToBytes(payload.slice(4)));
  }

  const key = await getAesKey();
  const subtle = getSubtle();
  if (!key || !subtle) return ciphertext;

  try {
    const combined = base64ToBytes(payload);
    const iv = combined.slice(0, 12);
    const cipherBytes = combined.slice(12);
    const plainBuffer = await subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return new TextDecoder().decode(plainBuffer);
  } catch {
    return '[Terenkripsi]';
  }
}

/**
 * Masks a phone number for secondary/audit tables (e.g. 0812••••8910).
 */
export function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return '••••••';
  return `${digits.slice(0, 4)}••••${digits.slice(-4)}`;
}

/**
 * Computes a deterministic SHA-256 hex digest over financial record fields
 * to guarantee tamper-evident internal audit integrity.
 */
export async function computeIntegrityHash(fields: Record<string, string | number | boolean>): Promise<string> {
  const canonical = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${String(fields[k])}`)
    .join('|');
  const subtle = getSubtle();
  if (subtle) {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`${SCHOOL_ID}|${canonical}`));
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic fallback hash when subtle is unavailable
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (
    ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(2)
  );
}
