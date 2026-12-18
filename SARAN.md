# SARAN — Dokumen hidup perbaikan berkelanjutan

Dokumen ini adalah daftar saran perbaikan konkret yang dirujuk agent pada
sesi berikutnya. Dibaca di awal sesi bersama `KONTEKS.md` dan `PROGRES.md`.
Bukan arsip: bila isinya bertentangan dengan kode/`git status`, percaya kode
lalu perbaiki dokumen ini pada slice yang sama.

## Aturan update (agar tidak basi dan tidak circular)

1. **Satu baris status per saran.** Kolom Status hanya boleh berisi:
   `BELUM`, `SEBAGIAN` (sebutkan yang sudah), `SELESAI` (sebutkan commit),
   atau `DIBUANG` (sebutkan alasannya menggantikan saran lama).
2. **Bukti selalu dari kode sesi ini**: file:line yang dibaca langsung,
   bukan ingatan sesi sebelumnya. Line number adalah snapshot pada commit
   yang tercatat di header — hitung ulang saat mengedit barisnya.
3. **Saran selesai dipindah, bukan dihapus diam-diam.** Saat commit fix
   mendarat, barisnya diubah ke `SELESAI` + hash commit pendek, dan angka
   di header diperbarui pada commit docs yang sama.
4. **Tidak ada klaim tanpa artefak** (output perintah pada sesi yang sama):
   jumlah test, stempel live, status indeks — selalu dari eksekusi, bukan
   dari catatan sesi lalu.
5. Root-cause diarahkan ke **guard kelasnya**, bukan instance-nya
   (lihat `KONTEKS.md` invarian 12). Saran yang hanya mengunci satu
   instance tanpa kelasnya tidak boleh berstatus `SELESAI`.

## Snapshot

- HEAD saat dokumen ini ditulis/diperbarui: adalah commit kode terakhir + commit docs ini (sengaja tanpa hash persis agar tidak basi oleh commit-nya sendiri).
- Live saat itu: adalah stempel `/version.json` produksi pada saat commit kode terakhir ter-deploy (baca langsung dari URL live, jangan percaya catatan ini).
- Working tree saat itu: bersih kecuali perubahan yang tercatat di barisnya masing-masing di bawah.
- Catatan biaya graphify: `graphify-out/cost.json` mencatat 0 token karena usage subagent ekstraksi semantik tidak pernah ditulis balik ke chunk JSON (placeholder 0). Angkanya tidak pernah terukur — jangan mengutipnya sebagai bukti biaya; perbaikannya adalah mencatat token dari hasil Agent tool pada run berikutnya, bukan mengisi angka karangan.

## Saran aktif

### #1 — CI harus hijau: sediakan site key App Check untuk runner

- **Status:** `SEBAGIAN` — jalur (b) sudah dikirim di commit `eedd6ab`:
  `recaptchaSiteKey` di `firebase-applet-config.json` (tracked) kini
  terisi dari `.env.local` yang sama (key publik, sudah tertanam di
  bundle live). Jalur secret GitHub menjadi tidak perlu.
  `node scripts/check-appcheck-key.mjs` exit 0 pada sesi ini, tetapi
  sumber yang terbaca adalah `.env.local` lokal — kecocokan jalur
  tracked di CI (tanpa `.env.local`) belum terbukti di sini. Sisa:
  satu run CI hijau penuh setelah commit ter-push — catat hash run-nya
  di sini saat itu terjadi.
- **Bukti:** `.github/workflows/ci.yml:47-48` menjalankan `npm run build`
  tanpa env apa pun; `scripts/check-appcheck-key.mjs:54-63` gagal exit 1
  bila key kosong di semua sumber; `firebase-applet-config.json:11`
  kini terisi (kondisi awal saat saran ditulis: `recaptchaSiteKey: ""`
  kosong di repo tracked); `.env.local` lokal ada
  tetapi gitignored (`.gitignore:11`, pola `.env*`) sehingga tidak ikut
  ke checkout CI.
- **Dampak konkret:** setiap push → job `verify` merah di langkah build →
  job `e2e` (`needs: verify`) tidak pernah jalan di CI. Satu-satunya
  sinyal e2e adalah run lokal.
- **Fix terkecil (pilih satu, config bukan kode):**
  (a) Tambah secret repo `VITE_APPCHECK_SITE_KEY` (Settings → Secrets →
  Actions) dan expose sebagai `env:` pada step build di `ci.yml` — key
  bersifat publik (sudah tertanam di bundle live), jadi secret hanya
  untuk memisahkan konfigurasi, bukan kerahasiaan.
  (b) Isi `recaptchaSiteKey` di `firebase-applet-config.json` tracked.
  Keduanya membuat guard tetap hijau tanpa melemahkannya.
- **Anti-regresi:** `appCheckGuard.test.ts` sudah mengunci urutan guard
  sebelum `vite build`; yang kurang adalah bukti bahwa CI benar-benar
  menjalankannya sampai hijau — verifikasi = satu run CI hijau penuh
  (verify + e2e) setelah fix, dicatat hash run-nya di sini.
- **Kalau dilewatkan:** CI merah permanen → semua orang mengabaikannya →
  kegagalan `verify` berikutnya (lint/test/emulator sungguhan) ikut
  tersembunyi di balik merah yang sama.

### #2 — Deploy berikutnya wajib urutan indeks → rules → hosting

- **Status:** `SELESAI` — checklist tiga perintah (indeks → rules →
  hosting) kini tertulis di `TECH-STACK.md` §Hosting & deploy pada
  slice docs yang sama; urutannya sendiri sudah dijalankan pada deploy
  `e59a4fc` (18 Des). Antrean `PROGRES.md` per-slice tetap praktik
  manual.
- **Bukti:** listener `paymentAllocations` memakai query komposit yang
  butuh indeks (`src/services/listenerWindow.ts:75-80` target koleksi;
  `firestore.indexes.json:51-58`); guard struktur indeks di
  `regressionClassGuard` hanya memverifikasi keberadaan entri di file,
  bukan urutan deploy-nya.
- **Fix terkecil:** checklist tiga perintah beserta kalimat kewajiban
  menempelkannya pada slice yang menyentuh `firestore.indexes.json`/
  `firestore.rules` kini ada di `TECH-STACK.md` §Hosting & deploy;
  antrean di `PROGRES.md` tetap praktik manual tiap slice.
- **Anti-regresi:** slice yang mengubah `firestore.indexes.json` tanpa
  baris checklist deploy pada PR/commit yang sama dianggap belum selesai
  (definisi selesai di `AGENTS.md`).
- **Kalau dilewatkan:** hosting-only deploy → listener gagal
  `FAILED_PRECONDITION` ("index is currently building" berhari-hari bila
  indeksnya belum dibuat sama sekali).

### #3 — Urutan jendela cadets: createdAt, bukan fullName

- **Status:** `SELESAI` di `eedd6ab` — kode
  (`src/services/listenerWindow.ts:59` `orderBy: 'createdAt'` pada
  jendela `cadets`) dan indeks (`firestore.indexes.json:27-34` indeks
  `schoolId+createdAt ASC`) ter-commit; indeks ter-deploy ke server dan
  terverifikasi live pada sesi sebelumnya (belum diverifikasi ulang di
  sesi ini).
- **Bukti:** query di `src/context/useFinanceData.ts:286-291` memakai
  `LISTENER_WINDOW.cadets.orderBy` dengan `limit(cadetWindow + 1)`; pada
  urutan alfabet lama, taruna aktif bernama akhir alfabet terpotong
  lebih dulu saat koleksi melewati 1.000 (alumni ikut terhitung).
- **Fix:** sudah diterapkan dan ter-deploy (lihat Status). Urutan
  `firestore:indexes` **sebelum** hosting dijalankan pada deploy sesi
  lalu; tertulisnya menjadi checklist di `TECH-STACK.md` (lihat #2).
- **Anti-regresi:** guard indeks kelas 5 di `regressionClassGuard`
  memaksa config ↔ indeks sinkron; bila seseorang mengembalikan
  `fullName` tanpa mengganti indeks, test merah sebelum deploy.
- **Kalau dilewatkan:** perubahan kode tanpa indeks barunya = listener
  cadets gagal total di produksi (kasus yang sama dengan #2).

### #4 — Ringkasan integritas AuditView: tampilkan penyebutnya

- **Status:** `SELESAI` di `eedd6ab` — `src/components/AuditView.tsx`
  menghitung `checkedAuditCount` dan menampilkan "sudah diperiksa X dari
  Y entri termuat" (ada di HEAD; spesifikasi e2e yang mengunjungi
  AuditView lulus 56 passed + 4 skipped pada sesi audit ini, tanpa
  assertion khusus atas teks header).
- **Bukti:** `summarizeVerdicts` hanya mengagregasi verdict yang ada di
  cache (`AuditView.tsx:214-222` versi sebelum perubahan ini), sementara
  verifikasi kini per halaman tampil (`:156-212`). Persentase "100%
  cocok" bisa berarti 25 dari 400 entri.
- **Fix:** sudah diterapkan dan ter-commit (penyebut eksplisit).
  Verifikasi: spesifikasi e2e yang mengunjungi AuditView lulus; assertion
  khusus atas teks header belum ada.
- **Anti-regresi:** bila kelak verifikasi halaman diganti mode lain,
  teks header wajib tetap menyebut cakupan pemeriksaannya — ubah teks
  dan perilaku dalam slice yang sama.
- **Kalau dilewatkan:** auditor menandatangani pemeriksaan parsial
  seolah menyeluruh.

### #5 — Kontak wali: fetch lazy per taruna, bukan seluruh roster saat login

- **Status:** `SELESAI` — kode sejak `eedd6ab`: `ensureGuardianPhone(cadetId)`
  di `FinanceContext` me-`get` sekali per id (cache ref yang sama) dan efek
  roster-login dihapus; pembuka modal WA di `useCadetDuesModals` memanggilnya
  sebelum membangun pesan. Admin tetap lewat listener `list` yang sudah ada
  (di `useFinanceData`), demo tetap dari state. Guard kelasnya ditegakkan
  pada commit yang sama dengan perbaikan ini (lihat Anti-regresi di bawah);
  simbol lama `contactCadetIdsKey` sudah tidak ada di `src`.
- **Bukti:** efek di `FinanceContext.tsx:430-460` berjalan saat
  `contactCadetIdsKey` berubah; untuk bendahara (non-admin, rules
  menolak `list` — `firestore.rules` match `cadetContacts` hanya
  mengizinkan `list` untuk admin) itu satu `getDoc` per taruna.
- **Fix terkecil:** fetch hanya id yang benar-benar ditampilkan
  permukaan WA/kontak (modal WhatsApp di `useCadetDuesModals.ts` dan
  sel nomor di `MasterDataView.tsx:533-535` / `CadetDuesView.tsx:1141-1142`
  sama-sama membaca `guardianPhonePlain` dari state). Titik sentuh
  minimum: fungsi `loadGuardianPhone(cadetId)` yang me-`get` sekali per
  id dan menulis ke state — panggil dari pembuka modal WA dan dari
  render sel nomor (lazy saat baris terlihat). Tanpa abstraksi baru:
  satu fungsi di context, cache ref yang ada dipakai ulang.
- **Anti-regresi:** assertion di `deleteAuditGuard.test.ts` ("kontak
  wali: FinanceContext hanya akses doc tunggal, tanpa fetch roster"):
  setiap akses `CADET_CONTACT_COLLECTION` di `FinanceContext` wajib lewat
  `doc(db, ...)` tunggal (tanpa `collection`/`getDocs` massal), dan badan
  `ensureGuardianPhone` wajib `getDoc(doc(db, CADET_CONTACT_COLLECTION,
  cadetId))` tanpa `getDocs`/`collection(db,`.
- **Kalau dilewatkan:** biaya baca login linear terhadap total taruna
  termasuk alumni yang tidak pernah dihubungi.

### #6 — Guard saldo awal dari server, bukan jendela listener

- **Status:** `SELESAI` di `9b15d9f` — helper bersama
  `findClosedPeriodTx(fundId)` dipakai kedua guard (ganti `kind` dan saldo
  awal): mode cloud me-query server per bulan tertutup dengan
  `getDocsFromServer` (fail-closed sebagai `'__error__'`), mode demo tetap
  dari state. Assertion `deleteAuditGuard` (ada di HEAD, terverifikasi
  sesi ini) melarang kedua fungsi membaca `cashflows.find` dari jendela
  dan mengunci `getDocsFromServer` di helper-nya.
- **Bukti:** jendela cashflows ter-clamp 9.999 (`listenerWindow.ts:92-93`);
  transaksi periode tertutup yang lebih tua dari jendela tidak terlihat
  state, sehingga guard lolos padahal seharusnya menolak — persis
  kelas blind-spot jendela yang sudah dicatat untuk contra (yang
  diperbaiki dengan query server `getDocsFromServer`).
- **Fix terkecil:** pada mode cloud, query terarah
  `where('schoolId','==',SCHOOL_ID) + where('fundSourceId','==',fundId)`
  + `limit(1)` per bulan tertutup yang relevan (atau satu query per
  fundSourceId lalu filter `isMonthClosed` atas hasilnya — jumlahnya
  kecil), fail-closed bila query gagal. Mode demo tetap dari state.
- **Anti-regresi:** assertion guard: blok guard saldo awal tidak boleh
  hanya membaca `cashflows.find` — pola yang sama seperti assertion
  `getDocsFromServer` di `deleteAuditGuard` untuk contra.
- **Kalau dilewatkan:** mengubah saldo awal setelah tutup buku lama
  tetap bisa lolos diam-diam pada dana yang transaksinya sudah
  keluar jendela; laporan berjalan menyimpang dari berita acara.

### #7 — `updateFundSourceDetails`: ganti `kind` sudah dijaga; perluasan ke field lain tidak perlu

- **Status:** `SELESAI` di `d817a81` — baris ini dipertahankan sebagai
  preseden: guard hanya pada perubahan yang menulis ulang histori
  (`kind`), bukan pada nama/keterangan. Jangan perluas tanpa kasus
  konkret baru (ponytail ultra: YAGNI).
- **Bukti:** blok guard di `useMasterDataMutations.ts` fungsi
  `updateFundSourceDetails` (cek `input.kind !== target.kind` +
  `isMonthClosed`).

### #8 — Serialkan pembentukan dan penulisan rantai audit lintas-tab

- **Status:** `SEBAGIAN` — langkah 1–3 selesai untuk satu runtime: kepala awal
  memakai `getDocsFromServer()` dan hash rusak ditolak; lock lokal kini tetap
  dipegang dari pembentukan entry sampai commit berhasil; kepala baru
  dikonfirmasi sesudah commit, sedangkan kegagalan me-reset kepala dan
  melepaskan lock. Semua jalur batch yang memakai builder mengonfirmasi
  setelah commit; tutup buku memakai lock yang sama sampai batch selesai.
  Commit lintas-tab/perangkat tetap belum diserialkan.
- **Bukti:** `src/context/auditChain.ts` memakai antrean in-memory;
  `src/context/auditLogWriter.ts` menahan lock hingga `confirmAuditLogEntry`
  atau `rollbackAuditChainHead`; `src/context/useClosingMutations.ts`
  mempertahankan lock hingga `batch.commit()`. `auditChain.test.ts` menguji
  lock kedua menunggu lock pertama, dan `t3AuditGuard.test.ts` mengunci
  urutan confirm/rollback tutup buku. Batas ini diselaraskan dengan
  `KONTEKS.md` invariant 13 dan `security_spec.md` invariant 4/10.
- **Dampak konkret:** dua tab dapat menautkan entri ke kepala lama yang
  sama; commit lambat dapat membuat cabang; kegagalan commit dapat
  meracuni entri berikutnya; cache/listener lama dapat dipakai sebagai
  pendahulu.
- **Fix tersisa:** serialisasi lintas-tab/perangkat memerlukan transaksi
  tepercaya yang menulis mutasi domain, audit, dan kepala bersama. Lock
  in-memory hanya melindungi penulis dalam runtime yang sama; pembacaan
  server dan reset tidak mencegah dua perangkat membaca kepala yang sama.
- **Anti-regresi:** guard kini mengunci bootstrap server, larangan memajukan
  kepala saat build, confirm/rollback, serta commit tutup buku setelah sukses;
  uji antrean membuktikan penulis kedua menunggu lock pertama. Belum ada uji
  integrasi dua klien bersamaan, respons commit hilang, offline atau
  permission-denied; cakupan tersebut tetap perlu saat dibangun solusi
  lintas-klien.
- **Kalau dilewatkan:** intervensi jaringan atau tab bersamaan dapat
  menghasilkan rantai bercabang dan jejak audit sulit ditautkan kembali.

## Cara memakai dokumen ini di sesi berikutnya

1. Baca file ini sebelum audit/review apa pun.
2. Untuk setiap saran yang disentuh pada sesi itu: ubah baris
   Status-nya dalam commit yang sama dengan fix-nya — bukan sesudahnya.
3. Bila menemukan bukti baru yang membantah satu baris, perbaiki baris
   itu (atau tandai `DIBUANG` dengan alasan) — jangan biarkan dokumen
   dan kode divergen lebih dari satu slice.
4. Angka pada header snapshot hanya boleh berubah bersamaan dengan
   commit yang mengubahnya (hindari circular: snapshot yang mengutip
   HEAD-nya sendiri selalu basi satu commit — tulis "HEAD adalah
   commit kode terakhir + commit docs ini" alih-alih hash persis
   bila itu menambahkannya).
