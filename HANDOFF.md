# HANDOFF — SiKeu Maritim (audit-catatflow)

Terakhir diperbarui: 2026-12-17 (sinkronisasi 186 unit, 38+4 Playwright, 125 emulator, stamp live `6cff2e3`); sebelumnya sesi guard + UI (fix review ulang #2 + #3 di `1d8dadb`,
guard `mutationFlowGuard`, evidence rules di `AGENTS.md`, slider tab arus kas
+ label "Laporan Tahun Ajaran" tanpa kurung di `e92bbc6`) — **sudah
ter-deploy live** (lihat Status rilis). Sesi master data sesudahnya menambah
registry kompetensi keahlian (`majors`), fix audit cloud + guard diperluas,
dan fix audit ponytail — semua **sudah ter-deploy live** di `4f3a86c`.
Sesi terakhir: NISN 10 digit Dapodik (`d6f742c`) + impor massal taruna CSV
(ter-deploy di `2afee78`), lalu audit ponytail (`001a442`: batch impor dihitung
dari tulisan) ter-deploy hosting di `4f06122`.

## Status rilis

- **Live**: `https://sikeu-maritim-kupang.web.app` — stamp
  `6cff2e3-1867420861495` (terverifikasi dari `/version.json` produksi pada
  2026-12-17; deploy terakhir membawa header bersih tanpa breadcrumb kecil).
  Stamp menunjuk **commit kode yang ter-deploy**; commit docs setelahnya
  (termasuk dokumen ini) memang membuat HEAD != stamp live dan tidak perlu deploy.
- **Sudah ter-deploy live**: `7c27212`, `d1d9b8b`, `1d8dadb`, `f58ec6c`
  s.d. `659e7ee` (deploy penuh hosting + rules: registry `majors`, fix tombol Ubah Nama,
  fix audit cloud, guard diperluas, signOut terlihat, `makeDocId` crypto, seed
  lazy, rename batch), `e92bbc6` (deploy hosting), dan `d6f742c` (deploy penuh:
  NISN 10 digit di field/rules/seed/label + impor massal CSV `importCadets`) dan
  `001a442` (deploy hosting: chunk impor dihitung dari tulisan, maks 449/batch).
  Fix rules `/counters`
  (`d1d9b8b`) dan rules `majors` kini **efektif di produksi**. Deploy kode baru
  berikutnya tetap perlu izin eksplisit pengguna.
- Git: `main` belum pernah push. Jumlah ahead sengaja tidak ditulis di sini
  (angka itu basi oleh commit docs itu sendiri) — hitung via
  `git rev-list --count origin/main..HEAD`.
- **Database produksi: KOSONG kecuali `users`** (wipe berizin "hapus semua
  kecuali users" sudah dijalankan & diverifikasi via REST). `auditLogs` dan
  `counters` kosong → rantai audit bootstrapped dari genesis, counter mulai
  dari 001.

## Status temuan audit ponytail

| Temuan | Status |
|---|---|
| Must #1 rollback rantai audit di 42 catch + guard S6 | ✅ `d6aa384` |
| Must #2 gate `?autostart=1` (evaluasi URL) ke mode DEV | ✅ `d6aa384` |
| Should #1 `syncAuditChainHead` tertimpa lintas-tab | ✅ `d6aa384` (guard di `auditChain.ts`) |
| Should #2 guard tes perilaku idempotensi (bukan cuma regex) | ✅ `d6aa384` (`services/idempotency.ts` + tes) |
| Should #3 `useMasterDataMutations` duplikasi 44× (helper `commitCloudAudit`/`commitDemoAudit`) | ✅ `d6aa384` |
| Should #4 split `useInvoiceMutations` (4 alur keuangan jadi 1 file) | ✅ `7c27212` |
| Should #5 `ClosingView` recompute saldo per klik | ✅ `7c27212` (`fundBalancesByMonth`) |
| Nomor referensi atomic (`claimReferenceNo`) | ✅ `d6aa384` + rules `/counters` |

## Review ulang (ponytail-review `8fd4f79..e90aa72`)

| # | Temuan | Status |
|---|---|---|
| 1 | Must: rules `/counters` — auditor bisa menulis (`isAuthorizedStaff` meloloskan auditor) & `seq` bisa diset sembarang (reset ke 1 → nomor kuitansi dobel) | ✅ `d1d9b8b`: tulis `isOperationalActor()`, create `seq == 1`, update `seq == lama + 1`, id wajib = `ref-{prefix}-{yyyymm}`; +3 tes emulator, guard `counterGuard` diperketat |
| 2 | Should: `await claimReferenceNo(...)` berada DI LUAR `try` di 7 situs (cashflow, advance, payment) → gagal offline/permission tanpa `notifyError`, fungsi tak mengembalikan nilai gagal | ✅ `1d8dadb`: ketujuh claim dibungkus `try`/`catch` di tempat + `notifyError` + return gagal (`false` / `{ ok: false, error }`); dikunci guard AST `mutationFlowGuard` (tes gagal bila ada claim di luar `try`, harus tepat 7 situs) |
| 3 | Should: alur cicilan cek freshness tagihan SEBELUM cek replay idempotensi → retry setelah commit sukses selalu error "Tagihan berubah" (cabang replay mati). Alur multi & refund sudah benar | ✅ `1d8dadb`: di cicilan, `transaction.get(txRef)` + `decideIdempotentReplay` kini SEBELUM cek freshness (tagihan segar tetap dibaca lebih dulu untuk `updatedInvoice` jalur replay); dikunci guard urutan di `mutationFlowGuard` untuk ketiga transaksi payment |

### Nice-to-have BELUM dikerjakan (keterbatasan jujur, jangan dilupakan)

1. **#6** `isCadetFeeCategory` mengenali kategori iuran taruna dari ID preset
   resmi — rename kategori aman (ID preset stabil), tetapi kategori iuran
   taruna buatan admin dengan ID lain tidak dikenali (diperlakukan pemasukan
   umum). Ganti ke flag kategori bila itu dibutuhkan.
2. ~~**#7** `makeDocId` keamanan acak lemah~~ ✅ `1c0a258`: `makeDocId` memakai
   `crypto.randomUUID`.
3. ~~**#8** `signOut` gagal tanpa user feedback~~ ✅ `164b8a6`: `signOut` kini
   `notifyError` + berhenti (tidak reload diam-diam).
4. **#9** Nomor referensi bisa "terbakar" bila transaksi setelah claim
   gagal (tradeoff terdokumentasi: claim terpisah vs payload rebuild).
5. **Enforcement rantai audit server-side** (`meta/chainHead` + rules) sudah
   dicoba dan DITINGGALKAN: `exists()` tidak melihat dokumen tertulis dalam
   batch atomik yang sama → 14 tes emulator gagal; juga melewati batas
   1000-ekspresi rules. Deteksi forsa tetap di laporan klien
   (`verifyAuditChain` → verdict "bercabang"). Solusi sejati = transaksi
   server penuh di ~93 situs tulis batch (perlu izin, perubahan besar).

## Arsitektur & pola penting

- **Registry kompetensi keahlian (`majors`)**: kompetensi harus terdaftar dulu
  baru boleh dipakai kelas baru. Daftar sah = `effectiveMajorNames`
  (registry `majors` ∪ `major` yang sudah terpakai kelas/taruna — legacy
  grandfathered; bawaan hanya selama registry kosong) di `src/utils/financeRules.ts`;
  `addClass`/`updateClass` menolak nama tak dikenal. Kelas/taruna tetap
  menyimpan string `major`; `renameMajor` menyinkronkan registry (update
  dokumen lama, atau buat baru untuk nama bawaan/legacy). Rules `majors`
  admin-only seperti `classes`. Belum ada `deleteMajor` (disengaja: rename
  sudah menutup kebutuhan ganti nama; major tak terpakai tidak berbahaya).
- **NISN & impor massal taruna**: field `cadets.nisn` wajib tepat 10 digit
  (`isValidNisn` di mutasi + regex `^[0-9]{10}$` di rules); duplikat NISN ditolak.
  Impor massal CSV lewat util murni `src/utils/cadetImport.ts` (`parseCadetCsv` +
  `validateCadetImport`) dan mutasi `importCadets` — **chunk dihitung dari jumlah
  tulisan, bukan dokumen** (taruna ber-kontak wali = 2 tulisan; maks 449/batch +
  entri audit), dikunci `deleteAuditGuard`. Seed cloud satu batch dijaga test
  total tulisan ≤449 di `financeContextUtils.test`.
- **Slider tab arus kas**: `CashflowToolbar` memakai grid hanya di `xl:`;
  di bawah `xl` tab Eksekutif/Umum/Bulanan/Tahunan menjadi slider
  `overflow-x-auto` satu baris (`e92bbc6`). Label tab tahunan persis
  "Laporan Tahun Ajaran" tanpa kurung; label periode aktual di tempat lain
  (mis. `formatAcademicYearPeriod`, label anggaran) tidak diubah.
- **Evidence rules**: `AGENTS.md` kini mewajibkan bukti untuk klaim selesai
  (perintah/observasi aktual) dan protokol kelengkapan review — klaim tanpa
  bukti dianggap belum terverifikasi.
- **Komposisi hook mutasi**: `useInvoiceMutations` memanggil
  `usePaymentMutations` lalu spread hasilnya ke `return` → `FinanceContext`
  tetap memanggil satu hook dengan destruktur sama. Kontrak input gabungan:
  `InvoiceMutationsProps` di `context/financeContextTypes.ts`.
- **Guard tes membaca sumber** (regex terhadap file): bila fungsi pindah
  berkas, perbarui jalur baca di guard — `paymentFlowGuard` (FinanceContext +
  `usePaymentMutations`), `integrity.test` (daftar semua `use*Mutations`).
  Jangan sekadar menghapus assertion.
- **Berkas tes kecil buatan sesi audit/guard** (ikut `npm test`):
  `counterGuard`, `idempotency`, `referenceCounter`, `auditChain` — plus
  `deleteAuditGuard` yang menuntut `stageAuditLog(` tetap muncul, dan
  `mutationFlowGuard` (AST: claim di dalam `try`; urutan replay vs freshness).
- **`firestore.rules`**: jangan tambah `exists()` pada dokumen batch yang
  sama; jangan tulis blok >1000 ekspresi.
- CRLF wajib; tanpa formatter; tanpa `any`/`console.log`; komentar alasan
  dalam Bahasa Indonesia.

## Perintah verifikasi (semua wajib hijau sebelum klaim selesai)

```bash
npm run lint                 # tsc --noEmit + eslint
npm test                     # 186 unit (186 pass, 0 fail; dijalankan 2026-12-17, tsx --test) — termasuk guard regressionClassGuard, mutationFlowGuard, effectiveMajorNames, cadetImport
npx playwright test          # 53 passed + 4 skipped (dijalankan 2026-12-17)
npm run build                # bundle check + stamp versi
npm run test:rules:emulator  # 125 (butuh Java 21:
  # /c/Program Files/Eclipse Adoptium/jdk-21.0.13.10002-hotspot/bin/java)
```

Deploy (perlu izin): `npx --yes firebase-tools@15.37.0 deploy --only
hosting,firestore:rules` — stempel build harus berubah ke commit terbaru.

## Langkah berikutnya yang masuk akal

1. Seed produksi via tombol "Muat Master Data Awal" (kini ada dialog
   konfirmasi; seed juga menulis registry `majors`) — produksi masih kosong
   kecuali `users`.
2. Jangan sentuh enforcement rantai audit server-side tanpa persetujuan
   eksplisit; jalur pengganti yang disepakati adalah transaksi server penuh.