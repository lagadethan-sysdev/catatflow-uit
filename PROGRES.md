# PROGRES — SiKeu Maritim (status hidup, anti putaran)

Dibaca di awal sesi (bersama `KONTEKS.md` + `AGENTS.md`), diperbarui di akhir
setiap slice sebelum laporan final. Isi wajib: snapshot git, yang sedang
berjalan, yang selesai, antrean, keputusan. Bila dokumen bertentangan dengan
kode/`git status`, percaya kode lalu perbaiki dokumen ini pada slice yang sama.

## Snapshot (2026-12-17, audit TECH-STACK + penyelarasan dokumen)

- Git: working tree bersih (`git status --porcelain` kosong); tanpa divergence dari `origin/main` (`git rev-list --count HEAD..origin/main` = 0); belum pernah push. HEAD dan jumlah commit di depan `origin/main` sengaja tidak dicatat: keduanya berubah saat commit dokumen ini mendarat (AGENTS.md evidence rule 6). Ukur ulang di awal sesi dengan `git rev-parse --short HEAD` dan `git rev-list --count origin/main..HEAD`.
- Live: stamp `6cff2e3-1797420861495` (terverifikasi dari `/version.json` produksi pada 2026-12-17; `builtAt` 2026-12-16T11:34:21.495Z).
- Verifikasi di sesi ini (perubahan: helper chunk tagihan massal, persist demo alokasi/titipan, guard test, dokumen; `firestore.rules` tidak berubah): `npm run lint` exit 0; `npm test` **165 pass, 0 fail** (1x dijalankan di sesi ini, output langsung); `npm run test:e2e` **38 passed, 4 skipped** (2x dijalankan di sesi ini — sebelum dan sesudah perubahan demo, hasil sama); `npm run test:rules:emulator` **125 pass, 0 fail** (1x dijalankan di sesi ini); `npm run build` exit 0, chunk utama 1.077,76 kB < 1100 KiB.

## Sedang berjalan

Tidak ada. Audit TECH-STACK selesai (verdict: stack sesuai konteks; temuan hanya drift dokumen, sudah diselaraskan). Berikutnya antrean #1 (seed produksi).

## Selesai (terbaru dulu)

- Must fix #2 ponytail: mode demo kini menyimpan `paymentAllocations` dan `cadetCredits` di `SeedBundle`/`localStorage`, tidak hanya di state. Backfill aman untuk bundle lama (kosong, bukan reset). Semua jalur yang memakai titipan (`addInvoice`, SPP massal, iuran tahunan, bayar multi, refund) ikut menulis kedua koleksi; guard baru mengunci kelima jalur. Lint exit 0; unit 165 pass/0 fail (dulu 163); Playwright dijalankan ulang 38 passed/4 skipped.
- Must fix #1 ponytail: penerbitan tagihan massal SPP & tahunan tidak lagi memakai satu `writeBatch` tak terchunk. Helper murni `buildBulkInvoiceWriteChunks` memotong per **tulisan** (invoice + alokasi + kredit; maks 449 + 1 audit), `commitBulkInvoiceChunks` menulis tiap potongan dengan entri audit sendiri dan meng-rollback hanya head potongan yang gagal. Guard baru `bulkInvoiceGuard.test` mengunci batas dan larangan batch telanjang di kedua fungsi. Lint exit 0; unit 163 pass/0 fail (dulu 161); build exit 0. Trade-off: potongan yang sudah commit tidak dibatalkan bila potongan berikutnya gagal.
- Kontrak keamanan diselaraskan ke rules yang memang berlaku (docs + test, tanpa perubahan perilaku): `security_spec.md` kini mencatat pengecualian T-2 (staf tunai), Model B (bendahara menaikkan `paidAmount` pada periode tertutup), dan jalur koreksi `lunas` bendahara pada periode terbuka; klaim lama "only bendahara" / "admin-only correction" dihapus. Komentar cabang di `firestore.rules` diperbaiki dan dua test emulator ditambahkan (bendahara boleh koreksi lunas di periode terbuka; bendahara ditolak menurunkan `paidAmount` di periode tertutup). Lint exit 0; emulator 125 pass/0 fail (123→125). `TECH-STACK.md` tidak lagi memakai anchor HEAD basi.
- Klaim App Check di `security_spec.md` diselaraskan: site key kini terisi (cek keberadaan di `.env.local` + `firebase-applet-config.json`) dan guard build menggagalkan build tanpa key; status **Enforce** di Firebase Console tetap `not checked` dari lokal — catatan proyek masih menyebut mode monitor sampai metrik bersih.
- `AGENTS.md` dilengkapi 3 bagian yang sebelumnya belum eksplisit (docs saja, tanpa perubahan kode): **Hard constraints** (larangan Cloud Functions/SQL/ORM/react-router/redux/zustand/vitest/jest/CDN, 8 dependency runtime, pure boundary `financeRules`+`cadetImport`+`cadetContacts` tanpa Firebase, navigasi di `App.tsx`, state di `src/context/`, parity rules, isolasi demo `localStorage`, Tailwind CSS-first + font self-hosted + bundle ≤1100 KiB, larangan melemahkan guard), **Mandatory verification before finishing** (lint+test wajib; build bila UI/assets/config; emulator bila rules/write-path; Playwright bila flow/navigasi/layout; laporkan cek yang tak bisa jalan), **Coding/bug-fix/code review discipline** (tight scope, tiap bug fix +1 test, checklist 6 poin review, larangan deploy otonom). Isi lama (refactoring protocol) tidak diubah.
- Audit TECH-STACK vs kode (2026-12-17): stack sesuai konteks (8 dependency runtime, tanpa router/state lib, Firestore+rules tanpa backend, Tailwind 4 CSS-first + font self-hosted, build 4 tahap, 161 unit/161 pass, 123 skenario emulator, Playwright 38+4, main chunk 1.077.278 B < 1.100 KiB). Drift dokumen diselaraskan: `TECH-STACK.md` (versi terpasang React 19.3.1/Vite 8.4.1/Tailwind 4.3.5, klaim "pure tanpa Firebase" untuk `cadetImport` diperjelas), `KONTEKS.md` (hal yang sama), `PRD.md` §8 (160→161 test, 29→38+4 Playwright), `README.md` (160→161 test). Tanpa perubahan kode.
- `TECH-STACK.md` dibuat: peta teknologi akurat per kode (React 19/TS strict/Vite 8, Tailwind 4 CSS-first + font self-hosted, 8 dependency runtime, Firebase Auth/Firestore/App Check, Hosting+pipeline build 4 tahap, pengujian node:test/fast-check/emulator/Playwright, daftar yang sengaja tidak dipakai). Ditautkan dari `KONTEKS.md`. Docs saja, tanpa perubahan kode.
- Ter-deploy stamp `6cff2e3-1797420861495` (hosting) — header bersih tanpa tulisan kecil aktif di produksi.
- Header bersih konsisten: tulisan kecil breadcrumb ("SMK Maritim Nusantara Kupang / …") di atas judul halaman dihapus dari semua bagian — header kini hanya judul seperti dashboard (satu header bersama di `App.tsx`; field `breadcrumb` + impor `SCHOOL_NAME` yang tak terpakai ikut dihapus). Dikunci test baru `dashboard.spec.ts` (header tanpa tulisan kecil di dashboard + 4 bagian).
- Ter-deploy stamp `7a86be6-1797419100766` (hosting) — tab utuh di tablet + label Masuk/Keluar aktif di produksi.
- Fix tab slider + label ringkasan: tab "Laporan Tahun Ajaran" terpotong di tengah kata pada tablet 768/1024px (label 4 tab ±691px vs konten nyata 670/654px) — slider kini hanya `<sm`, grid 2 kolom `sm–xl`, grid 4 `xl` (`CashflowToolbar`), dikunci test baru di `cashflow-tabs.spec.ts` (768+1024 utuh). Label kartu dipadatkan: "Total Pemasukan · Desember 2026"→"Masuk Desember 2026", "Total Pengeluaran"→"Keluar" (`CashflowRecapStrip`). DESAIN §5/§8 diperbarui.
- Ter-deploy stamp `f253191-1797418040677` (hosting) — fix layout anti-meluber + label kartu "Surplus / (Defisit)" aktif di produksi.
- Fix layout anti-meluber: akar masalah terbukti dari pengukuran — ambang tabel↔kartu lama (`sm`/`lg`) mengabaikan sidebar 240px + padding shell (±370px), sehingga di tablet 1024px konten nyata ±654px dan semua tabel lists (transaksi, buku bank, rekonsiliasi, laporan TA, tagihan, kelayakan, panjar, anggaran, tutup buku, histori) harus digeser dengan kolom nominal terpotong di tepi. Ambang tiap tabel dinaikkan ke titik konten pertama muat penuh (`xl` untuk arus kas/panjar/histori#1, `min-[1400px]` tagihan/anggaran/tutup-buku#2, `min-[1600px]` kelayakan 1212px); kartu + `TableScrollHint` diselaraskan seambang. Dua overflow body @320 diperbaiki di sumbernya (select rekening bank `min-w-0` di `CashflowView`, footer kartu panjar `flex-wrap`). Label kartu ringkasan "Surplus / (Defisit) · Saldo Total" → "Surplus / (Defisit)". Dikunci guard baru `e2e/layout-overflow.spec.ts` (semua bagian × 320–1600: tanpa overflow body; ≥1024 tanpa tabel-terseret). Aturan ambang dicatat di DESAIN.md §5.6/§8.
- `DESAIN.md` dibuat (docs): acuan layout proporsional project diadaptasi dari dokumen riset lampiran user — prinsip fluid/breakpoint-struktur, token nyata project (font self-hosted, primer `#0F3D73`, tabular global), shell aktual (Sidebar/header/main 1440), aturan lokal (slider tab di bawah `xl`, scroll hanya dalam container tabel), checklist QA dipetakan ke project Playwright yang ada (390/1024/1280), utang token dicatat jujur (§9). Ditautkan dari `KONTEKS.md`; hierarchy tetap kalah dari `AGENTS.md`.
- Guard build App Check (T-5): `scripts/check-appcheck-key.mjs` berjalan pertama di `npm run build` dan menggagalkan build bila `VITE_APPCHECK_SITE_KEY` kosong di semua sumber (env proses, file .env*, `firebase-applet-config.json`) — menutup kerapuhan build bersih tanpa `.env.local` yang diam-diam ter-deploy tanpa App Check. Dikunci `appCheckGuard.test` (urutan sebelum `vite build` + exit 1). Runtime tidak berubah; tidak perlu deploy khusus (deploy berikutnya otomatis terjaga).
- Domain site key App Check dilengkapi (konsol, 2026-12-16): `sikeu-maritim-kupang.firebaseapp.com` ditambahkan ke Domain list site key reCAPTCHA Enterprise (sebelumnya hanya `.web.app`) — akar penyebab *invalid requests* 10% pada metrik App Check. Kode aplikasi sudah benar (Enterprise + auto-refresh); perubahan domain berpropagasi ≤30 menit, tanpa deploy. Enforcement tetap monitor sampai metrik bersih (antrean #4).
- `PRD.md` dibuat (docs): Product Requirements Document keadaan saat ini — peran, modul per layar, model data, 9 invarian, NFR, metrik, risiko terbuka & roadmap; ditautkan dari `KONTEKS.md`.
- `001a442` fix(import) audit ponytail: chunk `importCadets` dihitung dari tulisan (maks 449; bug lama: 450 taruna ber-WA = ±900 tulisan > batas 500, impor gagal total) + guard AST; test emulator NISN ditolak rules; test BOM CSV Excel; guard total tulisan seed cloud ≤449 (kini 38); kunci demo v8→v9. Unit 160/160, emulator + Playwright hijau. Ter-deploy (hosting), stamp live `4f06122-1797396102262`.
- `d6f742c` feat(master-data): field `nis`→`nisn` 10 digit Dapodik di seluruh kode + rules `^[0-9]{10}$` + seed demo (`98…`) + label UI/PDF; `isValidNisn` di `addCadet`/`updateCadet` + cek duplikat NISN; label "Kelas (Master Data)"→"Kelas" dan keterangan peran dihapus dari label WhatsApp. Impor massal taruna CSV: `src/utils/cadetImport.ts` (parse koma/titik-koma, alias header, validasi per baris), mutasi `importCadets` (chunk per batch + audit per batch + `cadetContacts`; chunk kemudian dihitung dari tulisan di `001a442`), modal Impor Massal (template CSV + pratinjau error), guard `importCadets`. Ter-deploy, stamp live `2afee78-1797394431760`.
- `659e7ee` fix(master-data): tombol Ubah Nama selalu tampil untuk admin; bawaan `DEFAULT_CADET_MAJORS` hanya disertakan selama registry `majors` kosong (rename bawaan tidak menyisakan nama lama). Ter-deploy, stamp live `659e7ee-1797391765879`.
- Deploy live `4f3a86c-1797391231915` (hosting + rules) — fitur `majors` + fix audit aktif di produksi.
- `abedda7` fix(master-data): rename kompetensi memecah batch 450 (`chunkArray` + guard).
- `543bfdf` perf(bundle): seed demo lazy-load, keluar dari chunk utama.
- `1c0a258` fix(id): `makeDocId` memakai `crypto.randomUUID`.
- `164b8a6` fix(auth): `signOut` gagal kini `notifyError` + berhenti (tidak reload diam-diam).
- `0e0e84f` docs: `KONTEKS.md` + `PROGRES.md` + kewajiban anti-putaran di `AGENTS.md`.
- `c319b3e` fix(audit): 5 jalur cloud master-data kini batch beraudit; guard diperluas (temuan audit #1 & #2). RED→GREEN.
- `f58ec6c` feat(master-data): registry kompetensi `majors` — kompetensi terdaftar
  dulu baru kelas boleh dibuat; rules admin-only; seed menulis registry.
- `4095e0d` docs(handoff): status rilis & catatan registry dibereskan.
- `e92bbc6` fix(ui): slider tab arus kas di layar kecil + label "Laporan Tahun Ajaran" (ter-deploy).
- `1d8dadb` fix(mutasi): claim nomor di dalam `try` + replay sebelum freshness + `mutationFlowGuard` (ter-deploy).
- `d1d9b8b` fix(rules): counter hanya peran operasional (ter-deploy, efektif di produksi).

## Antrean berikutnya

1. Seed produksi via tombol "Muat Master Data Awal" — database produksi masih kosong kecuali `users`; seed kini juga menulis registry `majors`.
2. Audit ponytail #6: rules belum bisa menegakkan kompetensi-terdaftar di server (perlu ID `majors` berbasis nama) — tunda sampai dibutuhkan.
3. Sisa HANDOFF nice-to-have #9 (nomor referensi terbakar bila transaksi gagal setelah claim) — tradeoff terdokumentasi, tanpa perubahan perilaku.
4. Enforce App Check di Firebase Console — setelah metrik *invalid requests* bersih beberapa hari (mode monitor saja sampai saat itu).
5. Tabel yang belum terukur guard layout: titipan `CadetDuesView:948`, tabel#2 `AuditView:422`, tabel di dalam modal pembayaran — seed/state saat ini tidak merendernya berisi, jadi ambangnya belum terverifikasi; ukur saat data yang merendernya ada.

## Keputusan tercatat

- Tanpa `deleteMajor` (disengaja): rename menutup kebutuhan ganti nama; major tak terpakai tidak berbahaya.
- Guard diperluas, bukan diganti: assertion per-fungsi + pelarangan bentuk telanjang, mengikuti gaya `deleteAuditGuard` yang ada.
- `KONTEKS.md` + `PROGRES.md` dibuat 2026-12-16 atas permintaan user agar sesi tidak berputar; `AGENTS.md` ditambah kewajiban membaca/memperbaruinya.
- Enforcement rantai audit server-side tetap dilarang tanpa persetujuan eksplisit (lihat HANDOFF).
- Spec mengikuti rules untuk T-2, Model B, dan koreksi `lunas` bendahara: ketiganya perilaku disengaja dan dikunci test, bukan bug yang harus "diperbaiki" dengan mengikuti teks spec lama. Membatasi koreksi `lunas` bendahara lebih ketat adalah perubahan perilaku; butuh persetujuan eksplisit + test baru, bukan koreksi dokumen diam-diam.
