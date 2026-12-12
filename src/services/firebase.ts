import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const firebaseApp = initializeApp(firebaseConfig);

/**
 * TEMUAN T-5 — App Check.
 *
 * `firebase-applet-config.json` dulu memuat `recaptchaSiteKey: ""`, jadi tidak
 * ada attestation sama sekali. Inisialisasi kini dibuat lebih awal daripada
 * `getAuth()`/`initializeFirestore()` sesuai panduan Firebase, dan memakai
 * reCAPTCHA Enterprise (score-based, Google Cloud Fraud Defense — reCAPTCHA
 * Classic sudah tidak didukung). Site key publik; secret key tetap di konsol.
 *
 * Kunci harus dibuat di Google Cloud Console → Fraud Defense lalu didaftarkan
 * di Firebase Console → Security → App Check. Selama kosong,
 * aplikasi sengaja berjalan tanpa App Check dan `isAppCheckConfigured` false —
 * tidak ada provider dengan site key palsu yang bisa menggagalkan boot.
 * Enforcement Firestore juga HARUS ditekan manual di konsol setelah metrik
 * menunjukkan semua klien sah mengirim token; kode tidak bisa melakukan itu.
 *
 * Local development: App Check sengaja TIDAK diinisialisasi. Site key produksi
 * terdaftar hanya untuk domain produksi (sikeu-maritim-kupang.web.app), jadi
 * attestation gagal di localhost dan semua request Firestore dicatat sebagai
 * "Unverified: invalid requests". Di build produksi App Check tetap aktif;
 * enforcement tetap dijaga manual di konsol.
 */
const appCheckSiteKey = String(
  import.meta.env.VITE_APPCHECK_SITE_KEY ?? firebaseConfig.recaptchaSiteKey ?? ''
).trim();

export const isAppCheckConfigured = appCheckSiteKey.length > 0;

export const appCheckEnabled = !import.meta.env.DEV && isAppCheckConfigured;

export const appCheck = appCheckEnabled
  ? initializeAppCheck(firebaseApp, {
      provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true,
    })
  : null;

export const auth = getAuth(firebaseApp);
export const googleProvider = new GoogleAuthProvider();

/**
 * Cache lokal persisten (IndexedDB).
 *
 * Dokumen yang sudah pernah dibaca tidak ditagih ulang saat aplikasi dibuka lagi
 * di perangkat yang sama, dan aplikasi tetap terbuka saat internet sekolah
 * terputus. Ini penghemat biaya baca terbesar untuk pola pemakaian
 * "buka-tutup beberapa kali sehari".
 */
const firestoreSettings = {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
};

const configuredDatabaseId = String(firebaseConfig.firestoreDatabaseId ?? '').trim();
const databaseId =
  configuredDatabaseId && configuredDatabaseId !== '(default)' ? configuredDatabaseId : undefined;

// Database default dipanggil tanpa argumen ketiga; named database butuh Blaze.
export const db = databaseId
  ? initializeFirestore(firebaseApp, firestoreSettings, databaseId)
  : initializeFirestore(firebaseApp, firestoreSettings);

/**
 * S8 — hapus cache IndexedDB saat logout. Cache persisten menyimpan dokumen
 * keuangan yang sudah dibaca; di perangkat sekolah yang dipakai bergantian,
 * pengguna berikutnya tidak boleh bisa membacanya dari cache offline.
 *
 * Firebase mewajibkan instance di-terminate dulu, jadi pemanggil harus reload
 * halaman setelah fungsi ini. Bila tab lain masih membuka database, clear bisa
 * gagal; hasilnya dikembalikan agar UI bisa memberi tahu, bukan hilang diam-diam.
 */
export async function clearFirestoreLocalCache(): Promise<{ ok: boolean; error?: string }> {
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('Gagal membersihkan cache Firestore:', message);
    return { ok: false, error: message };
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

/**
 * R-4 — laporkan hanya konteks operasi dan pesan error. Info auth (uid, email,
 * status verifikasi, provider) sengaja tidak dimasukkan: sebelumnya data itu
 * tercetak di konsol dan ikut dilempar sebagai JSON, sehingga PII bocor ke log.
 */
export class FirestoreOperationError extends Error {
  readonly operationType: OperationType;
  readonly path: string | null;

  constructor(operationType: OperationType, path: string | null, message: string) {
    super(message);
    this.name = 'FirestoreOperationError';
    this.operationType = operationType;
    this.path = path;
  }
}

type FirestoreErrorReporter = (error: FirestoreOperationError) => void;

let firestoreErrorReporter: FirestoreErrorReporter | null = null;

/** Dipasang FinanceProvider agar kegagalan tulis async tidak hilang tanpa pesan. */
export function setFirestoreErrorReporter(reporter: FirestoreErrorReporter | null) {
  firestoreErrorReporter = reporter;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Firestore Error:', operationType, path ?? '(unknown)', message);
  const operationError = new FirestoreOperationError(operationType, path, message);
  firestoreErrorReporter?.(operationError);
  throw operationError;
}
