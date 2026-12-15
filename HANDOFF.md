# HANDOFF — SiKeu Maritim (audit-catatflow)

Terakhir diperbarui: sesi setelah commit `d1d9b8b` (review ulang + fix rules counter).

## Status rilis

- **Live**: `https://sikeu-maritim-kupang.web.app` — stamp `f8118e1-1797240653587`
  (Firestore rules sudah termasuk blok `/counters`).
- **Commit `7c27212` (refactor pisah alur pembayaran) dan `d1d9b8b` (fix
  rules counter) BELUM di-deploy** — deploy perlu izin eksplisit pengguna.
  Selama belum deploy, rules `/counters` produksi masih versi lama yang
  bolong (lihat Review ulang #1).
- Git: `main` ahead `origin/main` 69 commit (tidak pernah push).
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
| 2 | Should: `await claimReferenceNo(...)` berada DI LUAR `try` di 7 situs (cashflow L145/L426, advance L138/L293, payment L167/L474/L786) → gagal offline/permission tanpa `notifyError`, fungsi tak mengembalikan nilai gagal | ❌ BELUM — pindahkan claim ke dalam `try` yang ada atau bungkus try/catch + `notifyError` + return gagal |
| 3 | Should: alur cicilan (`usePaymentMutations` ~L279-L311) cek freshness tagihan SEBELUM cek replay idempotensi → retry setelah commit sukses selalu error "Tagihan berubah" (cabang replay mati). Alur multi (L609) & refund (L861) sudah benar | ❌ BELUM — pindahkan `transaction.get(txRef)` + `decideIdempotentReplay` ke atas cek freshness |

### Nice-to-have BELUM dikerjakan (keterbatasan jujur, jangan dilupakan)

1. **#6** `isCadetFeeCategory` masih deteksi lewat preset category — kena
   rename kategori (belum ada mekanisme ID-stabil untuk preset).
2. **#7** `makeDocId` keamanan acak lemah untuk ID dokumen kecil (bukan
   token rahasia).
3. **#8** 6× `console.error` tanpa user feedback — khususnya `signOut`
   gagal = admin tak tahu sesi masih aktif (perbaikan kecil, layak).
4. **#9** Nomor referensi bisa "terbakar" bila transaksi setelah claim
   gagal (tradeoff terdokumentasi: claim terpisah vs payload rebuild).
5. **Enforcement rantai audit server-side** (`meta/chainHead` + rules) sudah
   dicoba dan DITINGGALKAN: `exists()` tidak melihat dokumen tertulis dalam
   batch atomik yang sama → 14 tes emulator gagal; juga melewati batas
   1000-ekspresi rules. Deteksi forsa tetap di laporan klien
   (`verifyAuditChain` → verdict "bercabang"). Solusi sejati = transaksi
   server penuh di ~93 situs tulis batch (perlu izin, perubahan besar).

## Arsitektur & pola penting

- **Komposisi hook mutasi**: `useInvoiceMutations` memanggil
  `usePaymentMutations` lalu spread hasilnya ke `return` → `FinanceContext`
  tetap memanggil satu hook dengan destruktur sama. Kontrak input gabungan:
  `InvoiceMutationsProps` di `context/financeContextTypes.ts`.
- **Guard tes membaca sumber** (regex terhadap file): bila fungsi pindah
  berkas, perbarui jalur baca di guard — `paymentFlowGuard` (FinanceContext +
  `usePaymentMutations`), `integrity.test` (daftar semua `use*Mutations`).
  Jangan sekadar menghapus assertion.
- **Empat berkas tes kecil buatan sesi ini** (ikut `npm test`):
  `counterGuard`, `idempotency`, `referenceCounter`, `auditChain` — plus
  `deleteAuditGuard` yang menuntut `stageAuditLog(` tetap muncul.
- **`firestore.rules`**: jangan tambah `exists()` pada dokumen batch yang
  sama; jangan tulis blok >1000 ekspresi.
- CRLF wajib; tanpa formatter; tanpa `any`/`console.log`; komentar alasan
  dalam Bahasa Indonesia.

## Perintah verifikasi (semua wajib hijau sebelum klaim selesai)

```bash
npm run lint                 # tsc --noEmit + eslint
npm test                     # 138 unit (tsx --test)
npx playwright test          # 26 passed + 4 skipped bawaan
npm run build                # bundle check + stamp versi
npm run test:rules:emulator  # 121 (butuh Java 21:
  # /c/Program Files/Eclipse Adoptium/jdk-21.0.13.10002-hotspot/bin/java)
```

Deploy (perlu izin): `npx --yes firebase-tools@15.37.0 deploy --only
hosting,firestore:rules` — stempel build harus berubah ke commit terbaru.

## Langkah berikutnya yang masuk akal

1. **Deploy `d1d9b8b`** (hosting + rules) bila user mengizinkan — fix rules
   counter baru efektif setelah deploy.
2. Review ulang #2 dan #3 (kecil, sudah jelas perbaikannya).
3. Nice-to-have #8 (signOut gagal tak terlihat) — kecil, berdampak nyata.
4. Seed data awal via tombol "Muat Master Data Awal" (kini ada dialog
   konfirmasi) — produksi masih kosong.
5. Jangan sentuh enforcement rantai audit server-side tanpa persetujuan
   eksplisit; jalur pengganti yang disepakati adalah transaksi server penuh.