
import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  addDaysISO,
  applyInstallmentPayment,
  formatIDR,
  getCadetCategoryAmount,
  getInvoiceDiscount,
  getInvoiceNetAmount,
  getInvoiceRemaining,
  nextReferenceNo,
  normalizeWhatsAppPhone,
  planMultiPayment,
} from './financeRules';
import { cadetCohortLabel } from '../types/finance';
import type { Invoice } from '../types/finance';

// Composite helper: build a minimal but valid invoice for planner/payment tests.
function makeInvoice(partial: Partial<Invoice> & { id: string }): Invoice {
  return {
    cadetId: 'cadet-uji',
    cadetName: 'Taruna Uji',
    cadetNis: '0001',
    className: 'XII-1',
    categoryId: 'cat-spp',
    categoryName: 'SPP Bulanan Taruna',
    periodMonth: '2026-09',
    totalAmount: 250000,
    discountAmount: 0,
    paidAmount: 0,
    dueDate: '2026-09-10',
    status: 'belum_bayar',
    allowInstallment: true,
    waSentCount: 0,
    lastWaSentAt: '',
    notes: '',
    schoolId: 'SCH-1',
    createdBy: 'uid-uji',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...partial,
  };
}

const arbAmount = () =>
  fc.integer({ min: 0, max: 50_000_000 }).map((n) => n * 1000 + (n % 3) * 100);

const arbYear = () => fc.integer({ min: 2018, max: 2030 });

// ---------------------------------------------------------------------------
// getCadetCategoryAmount — memilih tarif per taruna dari tarif khusus angkatan.
// ---------------------------------------------------------------------------

test('getCadetCategoryAmount: invarian — hasil selalu integer >= 0 dan termasuk himpunan tarif resmi', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 50000000 }),
      fc.dictionary(fc.stringMatching(/^\d{4}$/), fc.integer({ min: 0, max: 50000000 })),
      arbYear(),
      (defaultAmount, cohortAmounts, entryYear) => {
        const result = getCadetCategoryAmount({ defaultAmount, cohortAmounts }, entryYear);
        // Nominal yang dibekukan ke invoice TIDAK BOLEH pecahan / negatif:
        // satu rupiah desimal pun akan membuat saldo kas dan tunggakan meleset.
        assert.ok(Number.isInteger(result) && result >= 0, `hasil kasar: ${result}`);
        const allowed = new Set([defaultAmount, ...Object.values(cohortAmounts)]);
        assert.ok(allowed.has(result), `hasil ${result} di luar himpunan tarif resmi`);
      }
    ),
    { numRuns: 1000 }
  );
});

test('getCadetCategoryAmount: independensi — tarif angkatan lain tidak mengubah hasil untuk tahun ini', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 50_000_000 }),
      fc.dictionary(fc.stringMatching(/^\d{4}$/), fc.integer({ min: 0, max: 50_000_000 })),
      arbYear(),
      fc.integer({ min: 2018, max: 2030 }),
      fc.integer({ min: 0, max: 50_000_000 }),
      (defaultAmount, base, entryYear, otherYear, otherAmount) => {
        // Key "lain" harus benar-benar lain: menambah tarif untuk tahun yang SAMA
        // memang boleh mengubah hasil (itu tujuannya).
        fc.pre(otherYear !== entryYear);
        const before = getCadetCategoryAmount({ defaultAmount, cohortAmounts: base }, entryYear);
        const after = getCadetCategoryAmount(
          { defaultAmount, cohortAmounts: { ...base, [String(otherYear)]: otherAmount } },
          entryYear
        );
        // Tarif 2025 adalah keputusan admin untuk angkatan 2025; ia TIDAK BOLEH
        // menggeser nominal yang sudah dipilih untuk angkatan 2024.
        // (Catatan: tanpa inverse karena resolver ini murni pemetaan; idempotence di sini
        //  menggantikan round-trip.)
        assert.equal(after, before);
      }
    ),
    { numRuns: 1000 }
  );
});

test('getCadetCategoryAmount: boundary — entryYear kosong/rusak fallback ke default; tarif khusus 0 dihormati', () => {
  // Data legacy tanpa entryYear harus tetap tertagih dengan tarif bersama,
  // bukan Rp 0 yang menghapus kewajiban siswa.
  assert.equal(getCadetCategoryAmount({ defaultAmount: 250000 }), 250000);
  assert.equal(
    getCadetCategoryAmount({ defaultAmount: 250000, cohortAmounts: { '2024': 275000 } }, -5),
    250000
  );
  // Tarif khusus 0 adalah keputusan admin (menolak invoice) — JANGAN fallback ke default.
  assert.equal(
    getCadetCategoryAmount({ defaultAmount: 250000, cohortAmounts: { '2024': 0 } }, 2024),
    0
  );
  // Map kosong -> default.
  assert.equal(getCadetCategoryAmount({ defaultAmount: 250000, cohortAmounts: {} }, 2024), 250000);
});

test('cadetCohortLabel: patokan 2024->ke-3, 2025->ke-4, 2026->ke-5 (konsisten dengan key tarif)', () => {
  assert.equal(cadetCohortLabel(2024), 'Angkatan ke-3');
  assert.equal(cadetCohortLabel(2025), 'Angkatan ke-4');
  assert.equal(cadetCohortLabel(2026), 'Angkatan ke-5');
});

test('cadetCohortLabel: monoton — tahun +1 menaikkan nomor angkatan +1', () => {
  fc.assert(
    // Rentang 2022+ agar keduanya berformat "ke-N" (di bawah itu fallback tahun mentah).
    fc.property(fc.integer({ min: 2022, max: 2099 }), (year) => {
      const now = Number(cadetCohortLabel(year).replace(/\D/g, ''));
      const next = Number(cadetCohortLabel(year + 1).replace(/\D/g, ''));
      // Label angkatan dipajang di kartu pembayaran & laporan; ketidakteraturan
      // membuat orang tua salah membaca utang anaknya.
      assert.equal(next, now + 1);
    }),
    { numRuns: 1000 }
  );
});

test('cadetCohortLabel: boundary — luar rentang tetap manusiawi, tanpa NaN', () => {
  // Properti wajib: tidak pernah "ke-NaN" (angka angkatan rusak) untuk input terbatas.
  for (const y of [1999, 2101, 2024.5]) {
    const label = cadetCohortLabel(y);
    assert.ok(!label.includes('ke-NaN'), `label rusak: ${label}`);
    assert.ok(label.startsWith('Angkatan '));
  }
  // Trade-off terdokumentasi: input NaN (bukan nomor tahun) jatuh ke fallback
  // "Angkatan NaN" — format rusak tapi tidak crash; input dari form selalu finite.
});

// ---------------------------------------------------------------------------
// formatIDR — format nominal rupiah untuk seluruh tampilan uang.
// ---------------------------------------------------------------------------

test('formatIDR: invarian — selalu "Rp " + digit ber-titik, tanpa desimal', () => {
  fc.assert(
    fc.property(
      fc.oneof(fc.integer({ min: -999_999_999, max: 999_999_999 }), fc.constant(Number.NaN), fc.constant(0)),
      (amount) => {
        const out = formatIDR(amount);
        // Setiap nominal yang dicetak (kuitansi, laporan, WA) harus terbaca
        // dalam satu baris; pecahan desimal atau format liar merusak kepercayaan
        // orang tua terhadap angka sekolah.
        assert.match(out, /^-?Rp\s\d{1,3}(\.\d{3})*$/, `format liar: ${out}`);
      }
    ),
    { numRuns: 1000 }
  );
});

test('formatIDR: tak-finite & nol -> "Rp 0" (tidak pernah crash di layar)', () => {
  assert.match(formatIDR(Number.NaN), /Rp\s0$/);
  assert.match(formatIDR(Number.POSITIVE_INFINITY), /Rp\s0$/);
  assert.match(formatIDR(0), /Rp\s0$/);
});

test('formatIDR: round-trip digit — angka yang tercetak sama dengan nilai mentah', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 999_999_999 }), (n) => {
      const printed = formatIDR(n).replace(/[^\d]/g, '');
      // Digit hasil cetak harus persis nilai aslinya: tidak ada digit yang
      // hilang/ditambah oleh pemisah ribuan.
      assert.equal(printed, String(n));
    }),
    { numRuns: 1000 }
  );
});

// ---------------------------------------------------------------------------
// addDaysISO — aritmetika tanggal tagihan/jatuh tempo.
// ---------------------------------------------------------------------------

const arbValidDate = () =>
  fc
    .tuple(fc.integer({ min: 2020, max: 2030 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
    .map(([y, m, d]) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);

test('addDaysISO: round-trip — mundur lalu maju mengembalikan tanggal semula', () => {
  fc.assert(
    fc.property(arbValidDate(), fc.integer({ min: -365, max: 365 }), (date, days) => {
      // Jatuh tempo yang dihitung maju lalu dipakai mundur (mis. rekonsiliasi)
      // TIDAK BOLEH bergeser: satu hari saja mengubah status tunggakan.
      assert.equal(addDaysISO(addDaysISO(date, days), -days), date);
    }),
    { numRuns: 1000 }
  );
});

test('addDaysISO: boundary — tanggal rusak / hari non-integer dikembalikan utuh (tidak Invalid Date)', () => {
  assert.equal(addDaysISO('bukan-tanggal', 5), 'bukan-tanggal');
  assert.equal(addDaysISO('2026-13-40', 5), '2026-13-40');
  assert.equal(addDaysISO('2026-09-10', 2.5), '2026-09-10');
});

// ---------------------------------------------------------------------------
// normalizeWhatsAppPhone — nomor wali untuk pengingat WA & kuitansi.
// ---------------------------------------------------------------------------

test('normalizeWhatsAppPhone: idempotence — memformat dua kali sama dengan sekali', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 24 }), (raw) => {
      const once = normalizeWhatsAppPhone(raw);
      // Nomor yang sudah ternormalisasi TIDAK BOLEH berubah saat disimpan lalu
      // dibaca lagi; jika berubah, daftar WA tersimpan campur format dan kiriman
      // bisa gagal / duplikat.
      assert.equal(normalizeWhatsAppPhone(once), once);
    }),
    { numRuns: 1000 }
  );
});

test('normalizeWhatsAppPhone: invarian — hasil hanya digit; input 08xx/8xx selalu berawalan 62', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 24 }), (raw) => {
      const out = normalizeWhatsAppPhone(raw);
      assert.ok(/^\d*$/.test(out), `hasil mengandung non-digit: ${out}`);
      const digits = raw.replace(/\D/g, '');
      if (digits.startsWith('0') || digits.startsWith('8')) {
        // Tanpa prefix 62, WA tidak akan terkirim ke nomor Indonesia.
        assert.ok(out === '' || out.startsWith('62'), `tanpa 62: ${out}`);
      }
    }),
    { numRuns: 1000 }
  );
});

// ---------------------------------------------------------------------------
// getInvoiceDiscount / Net / Remaining — rantai hitung tunggakan.
// ---------------------------------------------------------------------------

test('getInvoiceDiscount/Net/Remaining: invarian — 0 <= discount <= total, remaining konsisten', () => {
  fc.assert(
    fc.property(arbAmount(), arbAmount(), arbAmount(), (total, discount, paid) => {
      const inv = { totalAmount: total, discountAmount: discount, paidAmount: paid };
      const disc = getInvoiceDiscount(inv);
      const net = getInvoiceNetAmount(inv);
      const rem = getInvoiceRemaining(inv);
      // Keringanan tidak boleh melebihi tagihan: uang yang tidak ada tidak
      // boleh "dibayarkan" oleh diskon.
      assert.ok(disc >= 0 && disc <= total, `diskon keluar batas: ${disc}/${total}`);
      assert.equal(net, Math.max(0, total - disc));
      assert.ok(rem >= 0 && rem <= net, `sisa keluar batas: ${rem} > net ${net}`);
    }),
    { numRuns: 1000 }
  );
});

// ---------------------------------------------------------------------------
// applyInstallmentPayment — satu pembayaran cicilan terhadap satu tagihan.
// ---------------------------------------------------------------------------

test('applyInstallmentPayment: invarian — pembayaran valid tidak pernah membuat sisa negatif', () => {
  fc.assert(
    fc.property(arbAmount(), arbAmount(), arbAmount(), (total, discount, paid) => {
      const net = getInvoiceNetAmount({ totalAmount: total, discountAmount: discount });
      fc.pre(net > 0 && paid < net);
      const amount = Math.max(1, Math.min(total, net - paid));
      const res = applyInstallmentPayment(
        {
          totalAmount: total,
          discountAmount: discount,
          paidAmount: paid,
          status: paid > 0 ? 'cicilan' : 'belum_bayar',
          allowInstallment: true,
        },
        amount
      );
      assert.equal(res.valid, true);
      assert.equal(res.newPaidAmount, paid + amount);
      assert.equal(res.remainingAmount, Math.max(0, net - res.newPaidAmount));
      assert.ok(res.remainingAmount >= 0);
    }),
    { numRuns: 1000 }
  );
});

test('applyInstallmentPayment: boundary — nominal rusak / lunas / overpay ditolak tanpa mengubah state', () => {
  const inv = { totalAmount: 250000, discountAmount: 0, paidAmount: 100000, status: 'cicilan' as const, allowInstallment: true };
  for (const bad of [0, -1000, Number.NaN, 151000]) {
    const res = applyInstallmentPayment(inv, bad);
    assert.equal(res.valid, false, `nominal ${bad} seharusnya ditolak`);
    assert.equal(res.newPaidAmount, 100000, 'state tidak boleh berubah saat ditolak');
  }
  const lunas = applyInstallmentPayment({ ...inv, paidAmount: 250000, status: 'lunas' as const }, 1);
  assert.equal(lunas.valid, false);
});

// ---------------------------------------------------------------------------
// planMultiPayment — satu lump sum dipecah ke banyak tagihan + titipan.
// ---------------------------------------------------------------------------

test('planMultiPayment: invarian — allocatedTotal + titipanAmount = totalAmount (uang tidak hilang)', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          id: fc.stringMatching(/^[a-z0-9-]+$/),
          periodMonth: fc.stringMatching(/^\d{4}-(0[1-9]|1[0-2])$/),
          totalAmount: fc.integer({ min: 100000, max: 1000000 }),
          paidAmount: fc.integer({ min: 0, max: 500000 }),
        }),
        { maxLength: 8 }
      ),
      fc.integer({ min: 100000, max: 5_000_000 }),
      (rows, totalAmount) => {
        const invoices = rows.map((r) =>
          makeInvoice({ id: r.id, periodMonth: r.periodMonth, totalAmount: r.totalAmount, paidAmount: r.paidAmount })
        );
        const plan = planMultiPayment({ invoices, cadetId: 'cadet-uji', categoryIds: ['cat-spp'], totalAmount });
        assert.equal(plan.valid, true);
        const sumAlloc = plan.allocations.reduce((s, a) => s + a.amount, 0);
        // Model B: setiap rupiah harus terlacak — ke alokasi tagihan atau ke
        // titipan. Selisih satu rupiah saja menghapus kepercayaan audit.
        assert.equal(plan.allocatedTotal, sumAlloc);
        assert.equal(plan.allocatedTotal + plan.titipanAmount, totalAmount);
      }
    ),
    { numRuns: 1000 }
  );
});

test('planMultiPayment: FIFO — dalam satu kategori, tagihan tertua dilunasi lebih dulu', () => {
  fc.assert(
    fc.property(
      fc.array(fc.stringMatching(/^\d{4}-(0[1-9]|1[0-2])$/), { minLength: 1, maxLength: 6 }),
      fc.integer({ min: 50000, max: 900000 }),
      (months, totalAmount) => {
        const invoices = [...new Set(months)].map((m, i) =>
          makeInvoice({ id: `inv-${i}`, periodMonth: m, totalAmount: 250000, paidAmount: 0 })
        );
        const plan = planMultiPayment({ invoices, cadetId: 'cadet-uji', categoryIds: ['cat-spp'], totalAmount });
        const allocatedMonths = plan.allocations.map((a) => a.periodMonth);
        const sorted = [...allocatedMonths].sort();
        // Alokasi TIDAK BOLEH melewatkan bulan lama demi bulan baru: tunggakan
        // tertua harus selesai sebelum uang mengalir ke bulan berikutnya.
        assert.deepEqual(allocatedMonths, sorted);
      }
    ),
    { numRuns: 1000 }
  );
});

// ---------------------------------------------------------------------------
// nextReferenceNo — nomor kuitansi tidak boleh dipakai ulang.
// ---------------------------------------------------------------------------

test('nextReferenceNo: monoton — hasil selalu lebih besar dari semua nomor sebelumnya', () => {
  fc.assert(
    fc.property(
      // Batas 998 agar max+1 tetap 3 digit (nomor 1000+ di luar format kuitansi).
      fc.array(fc.integer({ min: 1, max: 998 }), { maxLength: 10 }),
      (seqs) => {
        const refs = seqs.map((n) => `KWT-202612-${String(n).padStart(3, '0')}`);
        const next = nextReferenceNo('KWT', '2026-12', refs);
        const num = Number(next.slice('KWT-202612-'.length));
        // Nomor kuitansi ganda = bukti pembayaran tidak sah; hasil wajib
        // selalu melampaui yang sudah terpakai.
        assert.ok(num > Math.max(0, ...seqs), `next ${next} tidak melampaui ${seqs.join(',')}`);
        assert.match(next, /^KWT-202612-\d{3}$/);
      }
    ),
    { numRuns: 1000 }
  );
});
