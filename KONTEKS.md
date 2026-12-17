# KONTEKS — SiKeu Maritim (audit-catatflow)

Konteks stabil proyek. Dibaca di awal setiap sesi, bersama `PROGRES.md`
(status hidup) dan `AGENTS.md` (protokol kerja). File ini hanya berubah bila
arsitektur, invarian, atau perintah berubah. `HANDOFF.md` adalah arsip sesi
lama — bukan sumber status live. Kebutuhan produk (as-is) ada di `PRD.md`;
acuan layout/ukuran layar ada di `DESAIN.md`; peta teknologi ada di `TECH-STACK.md`.

## Identitas

- Aplikasi web pencatatan keuangan sekolah: arus kas/BKU, iuran taruna (SPP),
  panjar & tenggat, anggaran, tutup buku, histori & audit, master data.
- Repo: `D:/ALL_DEV/Uit/audit-catatflow`, branch `main`, tidak pernah push.
- Live: https://sikeu-maritim-kupang.web.app (stamp build di `/version.json`).
- Satu sekolah, sedikit staf, puluhan–ratusan taruna. Bukan multi-tenant.

## Stack & deploy

- Rincian versi, lapisan, dan yang sengaja tidak dipakai: `TECH-STACK.md`.
- React 19 + Vite + TypeScript; Firebase Auth (Google) + Firestore.
- Dependency runtime hanya: firebase, jspdf, jspdf-autotable, lucide-react,
  react, react-dom, react-is, recharts. Tanpa library lain.
- Build: `npm run build` (vite + cek ukuran bundle + stamp versi dari HEAD).
- Deploy (perlu izin eksplisit user): `npx --yes firebase-tools@15.37.0 deploy --only hosting,firestore:rules`

## Peta arsitektur

- `src/context/FinanceContext.tsx` — fasad kompatibilitas; state & wiring.
- `src/context/useFinanceData.ts` — semua listener Firestore (`subscribeCol`),
  dengan jendela data (`LISTENER_WINDOW`) untuk koleksi besar.
- `src/context/use*Mutations.ts` — mutasi per domain (master data, pembayaran,
  kas, invoice, panjar/kalender, penutup, pengaturan, anggaran, bukti bank).
- `src/types/finance.ts` — tipe domain; `src/utils/financeRules.ts` — aturan
  murni (tanpa Firebase, mudah dites).
- `src/data/seedData.ts` — `buildInitialSeedData` untuk demo & tombol seed cloud.
- `src/utils/cadetImport.ts` — parse/validasi impor massal taruna CSV (murni, tanpa Firebase; mengimpor helper `cadetContacts.ts` yang juga tanpa Firebase).
- `src/components/*View.tsx` — layar per fitur. `MasterDataView` = taruna/kelas/kompetensi.
- `firestore.rules` — satu sekolah (`schoolId`); jangan tambah blok >1000 ekspresi.
- Test guard membaca sumber: `src/context/regressionClassGuard.test.ts` (pemindai kelas bug seluruh `src/`), `src/context/deleteAuditGuard.test.ts`,
  `src/context/bulkInvoiceGuard.test.ts`, `src/services/*Guard.test.ts`. Guard per-fungsi hanya mengunci yang ia assert; kelas bug berulang wajib naik jadi guard pemindai seluruh `src/`.

## Koleksi Firestore

`users, staffInvites, classes, majors, categories, fundSources, cadets,
cadetContacts, invoices, cashflows, paymentAllocations, cadetCredits,
bankStatements, budgets, monthlyClosings, cashAdvances, calendarDeadlines,
auditLogs, clearances, counters, meta, proofFiles`.

## Invarian penting (pelajaran dari bug nyata)

1. **Setiap tulis cloud wajib satu batch berisi audit log** — lewat
   `commitCloudAudit` atau `buildAuditLogEntry + stageAuditLog`. Dilarang
   `updateDoc`/`setDoc`/`deleteDoc` telanjang (dikunci guard).
2. `claimReferenceNo` hanya di dalam `try` yang catch-nya `notifyError` + return gagal.
3. Transaksi payment: cek replay idempotensi SEBELUM freshness tagihan.
4. Counter nomor referensi: hanya peran operasional, `seq` naik tepat satu.
5. **Kompetensi dulu, baru kelas**: `addClass`/`updateClass` menolak nama di luar
   `effectiveMajorNames` (registry `majors` ∪ nama yang sudah terpakai kelas/taruna;
   bawaan `DEFAULT_CADET_MAJORS` hanya selama registry kosong). Kelas/taruna tetap menyimpan string `major`.
6. Transaksi uang tidak dihapus; pembalikan lewat `createContraCashflow`.
7. Mode demo harus berperilaku sama dengan cloud (termasuk audit) agar guard/contoh tidak menipu: setiap setter state di jalur demo wajib dipanggil setelah `await` dan ikut disimpan lewat `persistDemo`, serta setiap field `SeedBundle` wajib dipulihkan & punya backfill untuk bundle lama (dikunci `regressionClassGuard`).
8. **NISN 10 digit Dapodik**: field `cadets.nisn` wajib `^[0-9]{10}$` (divalidasi
   `isValidNisn` di mutasi + rules); duplikat NISN antar-taruna ditolak. Impor massal
   (`importCadets`) hanya menerima baris hasil `validateCadetImport` dan memvalidasi ulang.
9. **Batch Firestore ≤500 tulisan — hitung tulisan, bukan dokumen**: taruna
   ber-kontak wali = 2 tulisan (`cadets` + `cadetContacts`); cocokkan rekening
   koran massal = 3 tulisan/pasangan (`bankStatements` + `cashflows` + `auditLogs`).
   Gunakan `chunkByWrites` (maks 449 + 1 audit). Semua loop `writeBatch(db)` di `src/`
   dikunci `regressionClassGuard`; seed cloud satu batch dijaga test ≤449
   (`financeContextUtils.test`). Setiap loop penulis baru wajib dipotong per tulisan.

## Perintah verifikasi

```bash
npm run lint                 # tsc --noEmit + eslint (src + firestore.rules)
npm test                     # unit + guard tests (tsx --test)
npm run build                # bundle check + stamp versi
npm run test:rules:emulator  # rules di emulator (butuh Java 21)
npm run test:e2e             # Playwright
```

Hitungan terakhir selalu ada di `PROGRES.md`, bukan di sini.

## Aturan kerja

- Protokol lengkap: `AGENTS.md` (evidence rules, definition of done, stop conditions).
- Commit hanya bila user mengizinkan secara eksplisit untuk tugas itu; deploy/push tidak pernah tanpa instruksi.
- Gaya: CRLF, 2 spasi, tanpa formatter, tanpa `any`/`console.log`, komentar alasan Bahasa Indonesia, teks UI sentence case Bahasa Indonesia.
