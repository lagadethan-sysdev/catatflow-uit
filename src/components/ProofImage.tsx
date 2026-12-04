import { useEffect, useState } from 'react';
import type { Cashflow } from '../types/finance';
import { loadProofDataUrl } from '../services/proofStore';

/**
 * Menampilkan gambar bukti transaksi.
 *
 * Gambar tidak lagi menempel di dokumen transaksi, jadi untuk transaksi mode
 * cloud gambarnya baru diambil saat pratinjau dibuka — bukan saat daftar dimuat.
 */
export function ProofImage({
  tx,
  alt,
  className,
}: {
  tx: Cashflow;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string>(tx.proofDataUrl ?? '');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);

    if (tx.proofDataUrl) {
      setSrc(tx.proofDataUrl);
      return () => {
        active = false;
      };
    }

    if (!tx.proofRefPath) {
      setSrc('');
      return () => {
        active = false;
      };
    }

    setLoading(true);
    loadProofDataUrl(tx.proofRefPath)
      .then((url) => {
        if (!active) return;
        setSrc(url);
        if (!url) setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [tx.proofDataUrl, tx.proofRefPath]);

  if (loading) {
    return <p className="text-xs text-slate-500">Memuat gambar bukti…</p>;
  }

  if (!src || failed) {
    return <p className="text-xs text-slate-500">Gambar bukti tidak tersedia.</p>;
  }

  return <img src={src} alt={alt} className={className} />;
}
