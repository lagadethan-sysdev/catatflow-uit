/**
 * Helper tanggal & format Indonesia (zona aplikasi Asia/Makassar).
 * Dipindah dari financeRules.ts (slice seam graphify: blok tanggal/format
 * yang berurutan dan hanya bergantung pada konstanta formatter lokal).
 * financeRules.ts tetap mengekspor ulang semua nama di sini, sehingga
 * import path lama tidak berubah. Modul ini murni: tanpa Firebase.
 */

export const APP_TIME_ZONE = 'Asia/Makassar';

const appDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const appTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

// Hanya string dengan zona eksplisit yang dianggap instant. Datetime tanpa
// zona tidak boleh digeser karena artinya bergantung pada browser pemakai.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i;

function dateISOInAppZone(date: Date): string {
  const parts = appDateFormatter.formatToParts(date);
  const part = (type: 'year' | 'month' | 'day') =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export function formatMonthLabel(periodMonth: string): string {
  const parts = periodMonth.split('-');
  if (parts.length !== 2) return periodMonth;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(year)) return periodMonth;
  return `${MONTH_NAMES_ID[monthIdx]} ${year}`;
}

export function formatDateID(value: string): string {
  if (!value) return '-';
  const text = value.trim();
  let isoDate = text.slice(0, 10);
  if (ISO_INSTANT.test(text)) {
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) isoDate = dateISOInAppZone(parsed);
  }
  const parts = isoDate.split('-');
  if (parts.length !== 3) return value;
  const monthIdx = Number(parts[1]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return value;
  return `${Number(parts[2])} ${MONTH_NAMES_ID[monthIdx].slice(0, 3)} ${parts[0]}`;
}

export function formatTimeID(value: string): string {
  const text = value.trim();
  if (!ISO_INSTANT.test(text)) return '--:--';
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '--:--';
  const parts = appTimeFormatter.formatToParts(parsed);
  const part = (type: 'hour' | 'minute') =>
    parts.find((item) => item.type === type)?.value ?? '00';
  return `${part('hour')}:${part('minute')}`;
}

export function getTodayISO(now: Date = new Date()): string {
  return dateISOInAppZone(now);
}

export function addDaysISO(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match || !Number.isInteger(days)) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) return isoDate;
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function getCurrentMonthISO(): string {
  return getTodayISO().slice(0, 7);
}
