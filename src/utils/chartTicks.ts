/** Lebar minimum satu label sumbu, cukup untuk "Jul 26" pada font 11px. */
const LABEL_SLOT_PX = 38;

/**
 * Berapa label sumbu yang boleh dilewati supaya tulisannya tidak bertumpuk.
 * Mengembalikan nilai `interval` Recharts: 0 berarti semua label tampil.
 *
 * Lebar 0 dipakai sebelum container terukur, dan sengaja menampilkan semua
 * label: angka yang salah sesaat lebih buruk daripada label yang menyusut
 * sepersekian detik.
 */
export function getLabelInterval(pointCount: number, widthPx: number, slotPx = LABEL_SLOT_PX): number {
  if (pointCount <= 1 || widthPx <= 0) return 0;
  const maxLabels = Math.max(2, Math.floor(widthPx / slotPx));
  if (maxLabels >= pointCount) return 0;
  return Math.ceil(pointCount / maxLabels) - 1;
}

/**
 * Memilih label yang benar-benar ditampilkan pada sumbu.
 *
 * Recharts melewati label dari kiri, sehingga bulan terakhir (periode yang
 * sedang berjalan) sering kehilangan labelnya. Di sini pemilihan dimulai dari
 * ujung kanan supaya bulan terakhir selalu berlabel.
 */
export function pickTickLabels(labels: string[], step: number): string[] {
  if (step <= 1 || labels.length === 0) return labels;
  const picked: string[] = [];
  for (let index = labels.length - 1; index >= 0; index -= step) picked.unshift(labels[index]);
  return picked;
}
