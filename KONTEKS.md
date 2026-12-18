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

- Sumber tunggal teknologi: `TECH-STACK.md` — daftar dependency, pipeline
  build, dan yang sengaja tidak dipakai TIDAK diduplikasi di sini (agar tidak
  basi berdua; lihat temuan drift dokumen). Perintah deploy juga ada di
  `AGENTS.md` (selalu butuh izin eksplisit user).
- Ringkas: React 19 + Vite + TypeScript; Firebase Auth (Google) + Firestore;
  tanpa server backend. Build: `npm run build` (menulis stamp versi ke
  `dist/version.json`).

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
   Penerbitan tagihan memakai saldo titipan hanya lewat transaksi yang membaca ulang
   `cadetCredits` di server (`addInvoice` dan per chunk massal): dua sesi konkuren tidak
   bisa membelanjakan titipan yang sama, dan id invoice massal deterministik
   (taruna+kategori+periode) membuat retry/run konkuren melewati invoice yang sudah
   ada, bukan menduplikatnya.
   **Transaksi massal BERBEDA dari batch**: satu transaksi juga membaca, dan rules
   mengevaluasi validator per dokumen (batas 1.000 ekspresi/request, 20 panggilan
   dokumen per operasi atomik — docs resmi `quotas`). Chunk tagihan massal karena
   itu dibatasi 100 tulisan (`BULK_INVOICE_WRITES_PER_CHUNK`), bukan 449: total
   operasi (baca+tulis) per chunk ≤ ±171, jauh di bawah kedua batas. Bila validator
   invoice dipangkas kelak, cap ini boleh dinaikkan HANYA setelah diukur di emulator
   pada skala 450 grup (bukan hanya dihitung).
10. **ID closing & seed cloud**: id dokumen `monthlyClosings` wajib `close-<periodMonth>`
   di create dan update (rules menegakkan; klien di demo memakai konvensi yang sama) —
   kunci periode membaca id itu, jadi id lain tidak boleh menjadi celah. Seed cloud
   berjalan sebagai admin: admin boleh *create* `categories`/`fundSources` hanya untuk
   batch seed awal itu, sedangkan update/delete tetap bendahara (admin hanya
   penyesuaian saldo awal). Alokasi titipan untuk invoice yang lahir di batch yang sama
   dikecualikan dari cek `exists(invoice)` hanya untuk bendahara + `source: 'titipan'`.
11. **Batas limit query 10.000**: nilai `limit` Firestore maks 10.000 dan listener selalu
    meminta jendela+1 (sentinel), jadi jendela efektif ter-clamp di 9.999
    (`MAX_WINDOW_SIZE`) di semua titik query — melebihinya membuat listener gagal total
    di setiap login. Jendela config 10.000/12.000 adalah target tampilan; clamp yang
    menegakkannya (dikunci `regressionClassGuard` kelas 6).
12. **Anti-circular debug**: bila gejala yang sama muncul lagi (listener gagal, chunk
    macet, rules menolak), urutan debugnya selalu: (1) baca pesan error server apa
    adanya — jangan simpulkan dari teks UI; (2) bedakan batas yang mana (limit query
    10.000 vs ekspresi rules 1.000 vs ukuran request 10 MiB vs waktu transaksi 270s/20s
    lock); (3) reproduksi di emulator dengan skala produksi (450 taruna), bukan demo
    kecil; (4) perbaiki di titik bersama (`chunkByWrites`/clamp/helper), bukan di
    pemanggil; (5) kunci dengan guard kelas barunya di `regressionClassGuard` atau
    guard domainnya, lalu catat invarian di file ini dalam slice yang sama. Gejala
    yang "sudah diperbaiki" tapi muncul lagi hampir selalu berarti guard-nya belum
    mengunci kelasnya, bukan instance-nya.
13. **Rantai audit lintas-tab & lintas-commit**: di tahap klien saat ini, kepala
    rantai tidak boleh dimajukan sebelum commit berhasil. Setelah commit sukses,
    kepala diperbarui dari entri yang benar-benar tersimpan. Bila commit gagal,
    kepala direset lalu dibaca ulang dari server; jangan mempertahankan entri yang
    tidak pernah tersimpan sebagai pendahulu. Kepala awal untuk audit baru harus
    dibaca langsung dari server (`getDocsFromServer`), bukan hanya cache jendela/
    listener. Keadaan offline atau gagal memperoleh kepala harus membuat operasi
    gagal dengan pesan jaringan yang jelas — jangan membuat akar baru atau cabang
    diam-diam. Draf backend masa depan harus memakai satu transaksi server untuk
    data domain + audit + pembaruan kepala; Firestore Rules/klien saja tidak bisa
    menjamin serialisasi lintas-tab. Setiap perubahan audit berikutnya wajib
    memiliki kelas guard untuk dua commit bersamaan, commit sukses-respons hilang,
    retry, offline, snapshot listener basi, dan kegagalan setelah build entry.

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
