# PROGRES — SiKeu Maritim (status hidup, anti putaran)

Dibaca di awal sesi (bersama `KONTEKS.md` + `AGENTS.md`), diperbarui di akhir
setiap slice sebelum laporan final. Isi wajib: snapshot git, yang sedang
berjalan, yang selesai, antrean, keputusan. Bila dokumen bertentangan dengan
kode/`git status`, percaya kode lalu perbaiki dokumen ini pada slice yang sama.

## Snapshot (2026-12-16, sesi fix audit cloud)

- HEAD ter-commit: `4095e0d` (docs handoff) di atas `f58ec6c` (feat majors). Ahead `origin/main`: 74. Tidak pernah push.
- Live: stamp `e92bbc6-1797328188072` — fitur `majors` + fix audit di bawah **belum deploy**.
- Working tree: 3 file berubah, belum commit — lihat "Sedang berjalan".
- Verifikasi sesi ini (setelah edit terakhir): `npm run lint` bersih; `npm test` **145/145**; `npm run build` sukses (stamp `4095e0d-1797390472439`); guard `deleteAuditGuard` 12/12. Emulator rules 122/122 dan Playwright 29 passed + 4 skipped dijalankan pada sesi fitur `majors` (tree kode identik untuk rules/UI; slice ini hanya menyentuh jalur tulis client).

## Sedang berjalan

**Slice: fix audit cloud + perluas guard (temuan audit ponytail #1 & #2).**
Latar: review menemukan 5 mutasi cloud menulis tanpa audit log (demo-nya
beraudit) dan lolos karena guard semula hanya mengunci jalur hapus.

- Kode selesai: `toggleCategoryActive`, `toggleFundSourceActive`, `updateClass`,
  `toggleClassActive` kini lewat `commitCloudAudit`; `updateStaffInvite` kini
  batch + `stageAuditLog`. Import `updateDoc` yang tak terpakai dibersihkan.
- Guard selesai: 4 test baru di `deleteAuditGuard.test.ts` — larangan
  `updateDoc`/`setDoc` telanjang di semua sumber mutasi, batch beraudit untuk
  4 jalur ubah master-data, audit `updateStaffInvite`, dan gate `isKnownMajor`
  di `addClass`/`updateClass`. RED terbukti dulu (gagal di kode lama), lalu GREEN.
- Belum: commit (menunggu izin eksplisit user) dan deploy bersama fitur `majors`.

## Selesai (terbaru dulu)

- `f58ec6c` feat(master-data): registry kompetensi `majors` — kompetensi terdaftar
  dulu baru kelas boleh dibuat; rules admin-only; seed menulis registry.
- `4095e0d` docs(handoff): status rilis & catatan registry dibereskan.
- `e92bbc6` fix(ui): slider tab arus kas di layar kecil + label "Laporan Tahun Ajaran" (ter-deploy).
- `1d8dadb` fix(mutasi): claim nomor di dalam `try` + replay sebelum freshness + `mutationFlowGuard` (ter-deploy).
- `d1d9b8b` fix(rules): counter hanya peran operasional (ter-deploy, efektif di produksi).

## Antrean berikutnya

1. Commit slice audit-cloud di atas bila user mengizinkan, lalu **deploy hosting+rules**
   (fitur `majors` + rules-nya + fix audit aktif bersamaan). Verifikasi stamp live berubah.
2. Audit ponytail #3: seed demo di chunk utama — lazy-load `seedData` via dynamic import.
3. Audit ponytail #4 / HANDOFF #8: `signOut` gagal wajib `notifyError`, bukan hanya `console.error`.
4. Audit ponytail #5: `renameMajor` satu batch — pecah ±400 bila satu jurusan > ±498 dokumen.
5. Audit ponytail #6: rules belum bisa menegakkan kompetensi-terdaftar di server (perlu ID `majors` berbasis nama) — tunda sampai dibutuhkan.
6. Audit ponytail #7 / HANDOFF #7: `makeDocId` pakai `crypto.randomUUID`.
7. Seed produksi via tombol "Muat Master Data Awal" — database produksi masih kosong kecuali `users`.

## Keputusan tercatat

- Tanpa `deleteMajor` (disengaja): rename menutup kebutuhan ganti nama; major tak terpakai tidak berbahaya.
- Guard diperluas, bukan diganti: assertion per-fungsi + pelarangan bentuk telanjang, mengikuti gaya `deleteAuditGuard` yang ada.
- `KONTEKS.md` + `PROGRES.md` dibuat 2026-12-16 atas permintaan user agar sesi tidak berputar; `AGENTS.md` ditambah kewajiban membaca/memperbaruinya.
- Enforcement rantai audit server-side tetap dilarang tanpa persetujuan eksplisit (lihat HANDOFF).
