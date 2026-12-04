import { doc, getDoc } from 'firebase/firestore';
import { SCHOOL_ID } from '../types/finance';
import { db } from './firebase';

/**
 * Penyimpanan bukti transaksi di Firestore (bukan Cloud Storage).
 *
 * Alasan: proyek sekolah sering berada di bawah Google Workspace yang memblokir
 * Cloud Storage / tidak punya akun billing sendiri. Dengan menaruh gambar di
 * koleksi terpisah, dokumen transaksi tetap kecil dan daftar transaksi tidak
 * ikut menarik gambar — masalah utama base64 inline — tanpa butuh layanan lain.
 *
 * Nama dokumen = id transaksi, sehingga tidak perlu field tambahan untuk
 * mencocokkan bukti dengan transaksinya. Batas 1 MB per dokumen Firestore,
 * sementara gambar sudah dikompres ke ~185 KB oleh imageProof.ts.
 */
export const PROOF_COLLECTION = 'proofFiles';

/** Batas panjang data URL; selaras dengan firestore.rules. */
export const MAX_PROOF_DATA_URL_LENGTH = 300000;

export interface ProofDocPayload {
  dataUrl: string;
  fileName: string;
  contentType: string;
  schoolId: string;
  uploadedBy: string;
}

export function proofRefPath(txId: string): string {
  return `${PROOF_COLLECTION}/${txId}`;
}

export function isProofRefPath(value: string | undefined): boolean {
  return (value ?? '').trim().startsWith(`${PROOF_COLLECTION}/`);
}

export function isDataUrl(value: string | undefined): boolean {
  return (value ?? '').trim().startsWith('data:');
}

function docIdFromRef(refPath: string): string {
  return refPath.trim().slice(PROOF_COLLECTION.length + 1);
}

/** Bentuk dokumen bukti yang ditulis bersama transaksi dalam satu batch. */
export function buildProofDoc(params: {
  dataUrl: string;
  fileName: string;
  uploadedBy: string;
}): ProofDocPayload {
  return {
    dataUrl: params.dataUrl,
    fileName: params.fileName.slice(0, 120) || 'bukti-transaksi.jpg',
    contentType: 'image/jpeg',
    schoolId: SCHOOL_ID,
    uploadedBy: params.uploadedBy,
  };
}

/** Mengambil data URL bukti saat nota benar-benar dibuka (bukan saat daftar dimuat). */
export async function loadProofDataUrl(refPath: string): Promise<string> {
  if (!isProofRefPath(refPath)) return '';
  const snap = await getDoc(doc(db, PROOF_COLLECTION, docIdFromRef(refPath)));
  if (!snap.exists()) return '';
  const data = snap.data();
  return typeof data.dataUrl === 'string' ? data.dataUrl : '';
}
