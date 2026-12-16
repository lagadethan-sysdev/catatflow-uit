# PROGRES — SiKeu Maritim (status hidup, anti putaran)

Dibaca di awal sesi (bersama `KONTEKS.md` + `AGENTS.md`), diperbarui di akhir
setiap slice sebelum laporan final. Isi wajib: snapshot git, yang sedang
berjalan, yang selesai, antrean, keputusan. Bila dokumen bertentangan dengan
kode/`git status`, percaya kode lalu perbaiki dokumen ini pada slice yang sama.

## Snapshot (2026-12-16, sesudah fix audit + antrean audit ponytail)

- HEAD ter-commit: `abedda7` (rename batch) + commit docs ini. Ahead `origin/main`: 80 + commit docs ini. Tidak pernah push.
- Live: stamp `e92bbc6-1797328188072` — semua commit sesudahnya (`majors`, fix audit, dll.) **belum deploy**.
- Working tree: bersih kecuali commit docs PROGRES ini.
- Verifikasi sesi ini (setelah edit terakhir): `npm run lint` bersih; `npm test` **147/147**; `npm run build` sukses (bundle check lolos); Playwright **29 passed + 4 skipped** (termasuk jalur seed lazy). Emulator rules 122/122 dari sesi fitur `majors` — rules tidak berubah sejak itu.

## Sedang berjalan

Tidak ada. Slice terakhir (`abedda7` rename batch + commit docs ini) selesai
terverifikasi; berikutnya menunggu izin deploy (lihat Antrean #1).

## Selesai (terbaru dulu)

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

1. **Deploy hosting+rules** bila user mengizinkan: fitur `majors` + rules-nya,
   fix audit/guard sesi ini, dan fix kecil ikut aktif bersamaan. Verifikasi stamp live berubah ke HEAD terbaru.
2. Audit ponytail #6: rules belum bisa menegakkan kompetensi-terdaftar di server (perlu ID `majors` berbasis nama) — tunda sampai dibutuhkan.
3. Seed produksi via tombol "Muat Master Data Awal" — database produksi masih kosong kecuali `users`.
4. Sisa HANDOFF nice-to-have #9 (nomor referensi terbakar bila transaksi gagal setelah claim) — tradeoff terdokumentasi, tanpa perubahan perilaku.

## Keputusan tercatat

- Tanpa `deleteMajor` (disengaja): rename menutup kebutuhan ganti nama; major tak terpakai tidak berbahaya.
- Guard diperluas, bukan diganti: assertion per-fungsi + pelarangan bentuk telanjang, mengikuti gaya `deleteAuditGuard` yang ada.
- `KONTEKS.md` + `PROGRES.md` dibuat 2026-12-16 atas permintaan user agar sesi tidak berputar; `AGENTS.md` ditambah kewajiban membaca/memperbaruinya.
- Enforcement rantai audit server-side tetap dilarang tanpa persetujuan eksplisit (lihat HANDOFF).
