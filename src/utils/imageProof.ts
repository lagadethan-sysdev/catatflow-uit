/**
 * Client-side receipt / transfer proof image compression and sample SVG generator.
 * Guarantees Firestore document safety by keeping compressed Data URLs strictly under 180 KB.
 */

/** Batas panjang data URL hasil kompresi (target di bawah batas rules 300.000). */
export const COMPRESS_TARGET_DATA_URL_LENGTH = 185000;

export interface CompressedProofImage {
  dataUrl: string;
  /** Blob siap unggah ke Cloud Storage (tidak disimpan di Firestore). */
  blob: Blob;
  fileName: string;
  sizeBytes: number;
}

/** Mengubah data URL base64 hasil kompresi kanvas menjadi Blob siap unggah. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const trimmed = dataUrl.trim();
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Lampiran bukti tidak dapat dibaca (format data URL tidak valid).');
  }
  const meta = trimmed.slice(0, commaIdx);
  const body = trimmed.slice(commaIdx + 1);
  const contentType = meta.slice(5).split(';')[0] || 'image/jpeg';

  if (!meta.includes(';base64')) {
    return new Blob([decodeURIComponent(body)], { type: contentType });
  }

  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: contentType });
}

/**
 * Compresses an uploaded receipt or transfer slip image via HTML Canvas into a compact JPEG Data URL.
 */
export async function compressProofImage(
  file: File,
  maxDimension = 720,
  initialQuality = 0.65
): Promise<CompressedProofImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File bukti harus berupa gambar (JPG, PNG, atau WebP).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Ukuran file foto terlalu besar (maksimal 15 MB sebelum kompresi).');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar bukti.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Format gambar bukti tidak dapat diproses.'));
    el.src = rawDataUrl;
  });

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  const longest = Math.max(width, height);
  if (longest > maxDimension) {
    const ratio = maxDimension / longest;
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Peramban tidak mendukung kompresi gambar bukti.');
  }

  // Fill white background so transparent PNGs compress cleanly to JPEG
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let quality = initialQuality;
  let resultUrl = canvas.toDataURL('image/jpeg', quality);

  // Progressively lower quality if still above safety cap
  while (resultUrl.length > COMPRESS_TARGET_DATA_URL_LENGTH && quality > 0.25) {
    quality = Math.max(0.25, quality - 0.12);
    resultUrl = canvas.toDataURL('image/jpeg', quality);
  }

  if (resultUrl.length > COMPRESS_TARGET_DATA_URL_LENGTH) {
    // Final downscale pass
    const smallCanvas = document.createElement('canvas');
    smallCanvas.width = Math.max(1, Math.round(width * 0.65));
    smallCanvas.height = Math.max(1, Math.round(height * 0.65));
    const smallCtx = smallCanvas.getContext('2d');
    if (smallCtx) {
      smallCtx.fillStyle = '#FFFFFF';
      smallCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
      smallCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
      resultUrl = smallCanvas.toDataURL('image/jpeg', 0.45);
    }
  }

  if (resultUrl.length > COMPRESS_TARGET_DATA_URL_LENGTH) {
    throw new Error('Gambar terlalu kompleks untuk disimpan. Gunakan foto kuitansi yang lebih sederhana.');
  }

  const safeName = (file.name || 'bukti-transaksi.jpg').replace(/\.[^.]+$/, '.jpg').slice(0, 120);
  return {
    dataUrl: resultUrl,
    blob: dataUrlToBlob(resultUrl),
    fileName: safeName,
    sizeBytes: Math.round((resultUrl.length * 3) / 4),
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toBase64Utf8(str: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf-8').toString('base64');
  }
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Generates a realistic compact base64 SVG receipt/transfer slip preview for demo seed records.
 * Strictly matches Firestore proofDataUrl regex (^data:image/svg+xml;base64,...).
 */
export function buildSampleProofDataUrl(params: {
  kind: 'transfer' | 'kuitansi' | 'faktur';
  title: string;
  refNo: string;
  dateLabel: string;
  amountLabel: string;
  party: string;
}): string {
  const headerColor = params.kind === 'transfer' ? '#0F3D73' : '#0B1F3A';
  const badgeText =
    params.kind === 'transfer'
      ? 'BUKTI TRANSFER BANK'
      : params.kind === 'faktur'
        ? 'FAKTUR / NOTA BELANJA'
        : 'KUITANSI KASIR SEKOLAH';

  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="320" viewBox="0 0 520 320">',
    '<rect width="520" height="320" fill="#F8FAFC"/>',
    '<rect x="16" y="16" width="488" height="288" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5"/>',
    `<rect x="16" y="16" width="488" height="54" rx="10" fill="${headerColor}"/>`,
    `<text x="36" y="42" fill="#FFFFFF" font-family="sans-serif" font-size="13" font-weight="bold">${escapeXml(badgeText)}</text>`,
    `<text x="36" y="58" fill="#CBD5E1" font-family="monospace" font-size="10">SMK MARITIM NUSANTARA KUPANG · ARSIP DIGITAL SPJ</text>`,
    `<text x="36" y="102" fill="#64748B" font-family="sans-serif" font-size="11">NOMOR REFERENSI</text>`,
    `<text x="200" y="102" fill="#0F172A" font-family="monospace" font-size="12" font-weight="bold">${escapeXml(params.refNo)}</text>`,
    `<text x="36" y="128" fill="#64748B" font-family="sans-serif" font-size="11">TANGGAL</text>`,
    `<text x="200" y="128" fill="#0F172A" font-family="monospace" font-size="12">${escapeXml(params.dateLabel)}</text>`,
    `<text x="36" y="154" fill="#64748B" font-family="sans-serif" font-size="11">URAIAN</text>`,
    `<text x="200" y="154" fill="#0F172A" font-family="sans-serif" font-size="12" font-weight="bold">${escapeXml(params.title.slice(0, 36))}</text>`,
    `<text x="36" y="180" fill="#64748B" font-family="sans-serif" font-size="11">PIHAK / KANTONG</text>`,
    `<text x="200" y="180" fill="#334155" font-family="sans-serif" font-size="11">${escapeXml(params.party.slice(0, 38))}</text>`,
    '<line x1="36" y1="202" x2="484" y2="202" stroke="#E2E8F0" stroke-dasharray="4 3"/>',
    '<text x="36" y="232" fill="#64748B" font-family="sans-serif" font-size="11">NOMINAL TERCATAT</text>',
    `<text x="200" y="236" fill="#047857" font-family="monospace" font-size="20" font-weight="bold">${escapeXml(params.amountLabel)}</text>`,
    '<rect x="36" y="256" width="180" height="28" rx="4" fill="#ECFDF5" stroke="#A7F3D0"/>',
    '<text x="48" y="274" fill="#047857" font-family="sans-serif" font-size="11" font-weight="bold">BUKTI SAH TERLAMPIR</text>',
    '</svg>',
  ].join('');

  return `data:image/svg+xml;base64,${toBase64Utf8(svg)}`;
}
