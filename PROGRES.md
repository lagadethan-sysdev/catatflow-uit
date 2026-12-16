# PROGRES — SiKeu Maritim (status hidup, anti putaran)

Dibaca di awal sesi (bersama `KONTEKS.md` + `AGENTS.md`), diperbarui di akhir
setiap slice sebelum laporan final. Isi wajib: snapshot git, yang sedang
berjalan, yang selesai, antrean, keputusan. Bila dokumen bertentangan dengan
kode/`git status`, percaya kode lalu perbaiki dokumen ini pada slice yang sama.

## Snapshot (2026-12-16, sesudah audit ponytail + deploy `4f06122` + update semua MD)

- HEAD ter-commit: `d6f742c`, `2afee78`, `fdf694d`, `08900d5`, `001a442`, `4f06122`, `f574f04` (docs deploy) + commit docs ini. Tidak pernah push.
- Live: stamp `4f06122-1797396102262` — deploy hosting fix audit ponytail terverifikasi (`/version.json` + HTTP 200). Sebelumnya `2afee78` (NISN/impor, hosting+rules).
- Working tree: bersih kecuali commit docs ini.
- Verifikasi sesi ini (dijalankan ulang untuk sinkronisasi MD): `npm run lint` bersih; `npm test` **160/160**; emulator rules **123/123**; `npm run build` sukses; Playwright **29 passed + 4 skipped**.

## Sedang berjalan

Tidak ada. Fix audit `001a442` ter-deploy. Berikutnya antrean #1 (seed produksi).

## Selesai (terbaru dulu)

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

## Keputusan tercatat

- Tanpa `deleteMajor` (disengaja): rename menutup kebutuhan ganti nama; major tak terpakai tidak berbahaya.
- Guard diperluas, bukan diganti: assertion per-fungsi + pelarangan bentuk telanjang, mengikuti gaya `deleteAuditGuard` yang ada.
- `KONTEKS.md` + `PROGRES.md` dibuat 2026-12-16 atas permintaan user agar sesi tidak berputar; `AGENTS.md` ditambah kewajiban membaca/memperbaruinya.
- Enforcement rantai audit server-side tetap dilarang tanpa persetujuan eksplisit (lihat HANDOFF).
