# Prompt Property-Based Test — SiKeu Maritim

Versi terisi dari lampiran `property-based.md` yang sudah diselaraskan dengan repo ini.
Placeholder `[NAMA FUNGSI]` dan `[INPUT → OUTPUT]` dipertahankan supaya bisa dipakai ulang;
blok konteks di bawah sudah final — jangan diubah lagi.

> **Status (diperbarui):** fast-check **sudah terpasang** (`devDependency ^4.11.0`) dan contoh
> terisi `getCadetCategoryAmount` sudah diimplementasikan di
> `src/utils/financeRules.property.test.ts` (terdaftar di skrip `npm test`). Baris
> “belum terpasang / minta izin install” di bawah adalah sisa konteks historis — abaikan.

---

## Blok prompt siap pakai

Buatkan property-based test untuk fungsi/modul **[NAMA FUNGSI]** menggunakan **fast-check**.

Konteks:

- **Proyek:** SiKeu Maritim — sistem keuangan SMK Maritim Nusantara Kupang (React + TypeScript strict, dilarang `any`).
- **Fungsi signature:** [INPUT → OUTPUT] — salin persis dari deklarasi asli.
- **Bahasa:** TypeScript (ESM). Test runner: `node:test` via `tsx --test`, sama seperti skrip `npm test` yang sudah ada.
- **Lokasi file tes:** satu file `<namaFungsi>.test.ts` di folder yang sama dengan file sumbernya, lalu **daftarkan namanya ke skrip `test` di `package.json`** (daftar itu eksplisit, tidak auto-discovery).
- **Library PBT:** fast-check (sudah terpasang, `^4.11.0`).
- **Sumber fungsi:** `src/utils/financeRules.ts`, `src/types/finance.ts`, `src/services/*.ts`.
- **Gaya:** komentar tiap properti dalam Bahasa Indonesia dan menjelaskan *mengapa properti itu wajib benar* (menyangkut uang, invoice, atau jejak audit). Nama variabel/fungsi Inggris. Tidak ada `console.log`.

Identifikasi dan uji properti-properti berikut:

1. **Invarian:** [SIFAT YANG SELALU BENAR, misal "output selalu sorted", "hasil selalu integer ≥ 0"]
2. **Round-trip:** [encode(decode(x)) === x atau sebaliknya — kosongkan bila fungsi tidak punya pasangan inverse, sebutkan penggantinya (idempotence) dan trade-off-nya]
3. **Boundary:** [PERILAKU PADA INPUT EKSTREM/EMPTY/NULL, misal entryYear tak terdefinisi, amount 0, string kosong]
4. **Monotonicity/symmetry:** [HUBUNGAN ANTAR INPUT-OUTPUT YANG KONSISTEN, misal "entryYear naik 1 → nomor angkatan naik 1"]

Requirements:

- Generate minimal **1000 kasus acak**: `fc.assert(fc.property(...), { numRuns: 1000 })`.
- Sertakan **shrinker** agar failure case mudah dibaca — pakai shrinker bawaan fast-check; bila perlu bentuk kustom, gunakan `fc.letrec`.
- Tambahkan **preconditions** untuk input valid dengan `fc.pre(...)` (misal tanggal valid, integer non-negatif).
- Dokumentasikan **setiap properti** dengan komentar JELAS mengapa itu harus benar.
- Jika ada properti yang sulit diformulasikan, jelaskan **trade-off**-nya.

---

## Contoh terisi penuh: `getCadetCategoryAmount`

```text
Buatkan property-based test untuk fungsi/modul getCadetCategoryAmount menggunakan fast-check.

Konteks:
- Fungsi signature:
  getCadetCategoryAmount(category: Pick<Category, 'defaultAmount' | 'cohortAmounts'>, entryYear?: number): number
  — sumber: src/utils/financeRules.ts
- Bahasa: TypeScript, test di src/utils/financeRules.test.ts (sudah ada, tambahkan blok baru)
  dan daftarkan bila file baru dipisah.

Identifikasi dan uji properti-properti berikut:

1. Invarian:
   - Untuk kategori valid (defaultAmount integer ≥ 0) hasil SELALU integer ≥ 0 —
     ini nominal rupiah yang langsung dibekukan ke invoice; pecahan/keluaran negatif
     akan merusak saldo kas.
   - Hasil selalu berada di himpunan { defaultAmount } ∪ nilai(cohortAmounts) —
     resolver tarif tidak boleh menghasilkan angka di luar yang admin tetapkan.

2. Round-trip / pengganti: fungsi ini tidak punya inverse → pakai IDEMPOTENCE:
   getCadetCategoryAmount(category, entryYear) tidak berubah saat key map
   cohortAmounts lain diubah/dihapus/ditambah, dan tidak berubah saat urutan
   key objek berubah. Alasan: tarif angkatan lain harus benar-benar independen —
   perubahan tarif 2025 tidak boleh mengubah nominal yang dipilih untuk 2024.

3. Boundary:
   - entryYear undefined (data legacy) → defaultAmount.
   - entryYear ≤ 0 atau bukan integer → defaultAmount (guard falsy pada implementasi).
   - entryYear ada di cohortAmounts dengan nilai 0 → hasil 0, BUKAN defaultAmount
     (tarif 0 khusus adalah keputusan admin: menolak pembuatan invoice).
   - cohortAmounts kosong/tak terdefinisi → defaultAmount.

4. Monotonicity/symmetry:
   - Menambah entryYear baru yang tidak punya tarif khusus tidak mengubah hasil
     untuk tahun lain maupun tahun itu sendiri (fallback ke default).
   - Patokan angkatan di cadetCohortLabel konsisten: 2024→ke-3, 2025→ke-4, 2026→ke-5;
     resolver tarif memakai key tahun yang sama dengan label angkatan.

Requirements:
- Generate minimal 1000 kasus acak.
- Sertakan shrinker agar failure case mudah dibaca.
- Tambahkan preconditions/filter untuk input valid.
- Dokumentasikan setiap properti dengan komentar JELAS mengapa itu harus benar.
- Jika ada properti yang sulit diformulasikan, jelaskan trade-off-nya.
```

---

## Kandidat fungsi lain + properti awal

| Fungsi (sumber) | Properti utama |
|---|---|
| `cadetCohortLabel(entryYear)` (`src/types/finance.ts`) | Invarian: valid 2000–2100 → `Angkatan ke-N`; patokan 2024→3, 2025→4, 2026→5. Monoton: tahun +1 → N +1. Boundary: non-integer/luar rentang → fallback `Angkatan ${entryYear}`, tanpa `ke-NaN`. |
| `formatIDR(amount)` | Invarian: output selalu `Rp ` + digit + titik ribuan, tanpa desimal; amount tak-finite → `Rp 0`. Trade-off: round-trip parser tidak ada — diganti idempotence format ulang. |
| `addDaysISO(isoDate, days)` | Round-trip: `addDaysISO(addDaysISO(d, n), -n) === d` untuk tanggal valid. Boundary: tanggal tak valid / `days` bukan integer → input dikembalikan utuh (tidak pernah `Invalid Date`). |
| `normalizeWhatsAppPhone(phone)` | Idempotence: `f(f(x)) === f(x)`. Invarian: hasil hanya digit dan diawali `62` bila input masuk akal. |
| `getInvoiceDiscount/NetAmount/Remaining` | Invarian: `0 ≤ discount ≤ total`, `net ≥ 0`, `remaining ≥ 0`, `remaining ≤ net`. |
| `applyInstallmentPayment(inv, amount)` | Invarian: hasil valid → `paidAmount` naik, `remaining` turun, tak pernah negatif. Boundary: nominal ≤ 0 / melebihi sisa / cicilan tak diizinkan → `valid: false` tanpa mengubah state. |
| `planMultiPayment(...)` | Invarian: `allocatedTotal + titipanAmount === totalAmount` (uang tidak hilang/muncul). FIFO: invoice lama dilunasi sebelum baru dalam kategori yang sama. |
| `nextReferenceNo(prefix, month, refs)` | Monoton: hasil selalu > semua nomor sebelumnya dengan prefix sama; idempotence pada kumpulan referensi yang tak berubah. Catatan: jalur cloud kini memakai `claimReferenceNo` (dokumen counter server, `src/services/referenceCounter.ts`); fungsi murni ini adalah fallback mode demo. |

---

## Prasyarat & trade-off

- **fast-check sudah terpasang** (`devDependency ^4.11.0`) dan dipakai `src/utils/financeRules.property.test.ts`. Generator + shrinker bawaan menulis property test 1000 kasus jauh lebih pendek dan terbaca daripada PRNG manual.
- **Alternatif lama (tidak dipakai):** PRNG ber-seed (mis. mulberry32) dengan 100 kasus dan cetak seed saat gagal — trade-off: tanpa shrinker, failure case harus diselidiki manual.
- **Round-trip** tidak berlaku untuk resolver tarif & formatter tanpa inverse → eksplisit diganti idempotence/independensi (tercatat di tiap contoh).
- **Properti yang tidak diformulasikan:** kebocoran uang lintas fungsi (mis. `planMultiPayment` vs saldo titipan di Firestore) — sifatnya integrasi, diuji di tes emulator, bukan PBT murni.
