# PRD — SiKeu Maritim (Sistem Informasi Keuangan SMK Maritim Nusantara Kupang)

| | |
|---|---|
| Status | Dokumen keadaan saat ini (as-is), diselaraskan dengan kode per 2026-12-16 |
| Versi aplikasi acuan | Live stamp `6cff2e3-1867420861495` (diverifikasi 2026-12-17; https://sikeu-maritim-kupang.web.app) |
| Dokumen pendamping | `KONTEKS.md` (arsitektur & invarian), `HANDOFF.md` (arsip sesi), `PROGRES.md` (status hidup), `security_spec.md` (invarian keamanan), `README.md` (menjalankan) |

## 1. Ringkasan

SiKeu Maritim adalah aplikasi web pencatatan keuangan satu sekolah: master data
taruna/kelas/kompetensi, tagihan iuran (SPP dan iuran lain per kategori), cicilan
dan titipan, Buku Kas Umum (pengeluaran/pemasukan), panjar & LPJ (kalender),
anggaran, rekonsiliasi bank, tutup buku per periode, dan jejak audit yang tidak
bisa diubah. Data tersimpan di Google Firestore pada satu project
(`sikeu-maritim-kupang`), satu sekolah (`schoolId` tunggal), tanpa server
backend — seluruh logika ada di klien React/TypeScript dan ditegakkan oleh
Firestore Rules.

## 2. Masalah yang diselesaikan

- Pencatatan iuran ratusan taruna secara manual rawan salah hitung tarif per
  angkatan, salah catat pembayaran, dan nomor kuitansi dobel antar-staf.
- Kas sekolah membutuhkan bukti berurutan: setiap mutasi uang harus bisa
  ditelusur siapa, kapan, dan dari nilai berapa ke berapa.
- Data pribadi wali (nomor WhatsApp) tidak boleh bocor ke peran yang hanya
  membaca laporan.
- Pendataan awal taruna dalam jumlah besar (orde 300) harus bisa dilakukan
  sekali jalan (impor massal), bukan input satu per satu.

## 3. Tujuan & non-tujuan

**Tujuan**

1. Satu sumber kebenaran keuangan sekolah: tagihan, pembayaran, kas, anggaran,
   dan bukti selalu konsisten satu sama lain.
2. Setiap tulis cloud tercatat di rantai audit (hash chain) dalam batch yang sama.
3. Penegakan aturan bisnis di dua lapis: validasi aplikasi (UX + pesan jelas)
   dan Firestore Rules (kebenaran di server, menolak payload menyimpang).
4. Operasional oleh sedikit staf non-teknis (admin, bendahara) di
   peramban desktop/mobile, termasuk mode demo untuk pelatihan.

**Non-tujuan**

- Bukan sistem multi-sekolah/multi-tenant.
- Bukan sistem akuntansi double-entry penuh; ini pencatatan kas berbasis bukti.
- Tidak ada pembayaran online/gateway — pembayaran dicatat manual oleh bendahara.
- Tidak ada backend khusus (Cloud Functions) pada tahap ini; konsekuensinya
  tercatat di §10.

## 4. Pengguna & peran

| Peran | Hak utama |
|---|---|
| `admin` (Admin Sistem) | Semua hal bendahara + kelola master data (taruna, kelas, kompetensi, kategori, sumber dana), undang staf, seed awal, koreksi invoice lunas |
| `bendahara` | Mencatat pembayaran iuran/cicilan, kas masuk/keluar, panjar/LPJ, anggaran, tutup buku, rekonsiliasi bank; membaca kontak wali untuk pengingat WhatsApp |
| `auditor` | Baca laporan & audit; tidak bisa menulis; **tidak** bisa membaca `cadetContacts` (nomor WhatsApp wali) |

Ketentuan akses:

- Login Google saja tidak cukup: akun harus punya profil aktif di
  `/users/{uid}`, dibuat dari undangan `staffInvites` oleh admin, atau akun
  bootstrap admin. Pendaftaran mandiri ditolak (K-1).
- Mode demo (tanpa login cloud) tersedia untuk pelatihan; seed demo dibangun
  dari `buildInitialSeedData` dan perilakunya harus sama dengan cloud termasuk audit.

## 5. Ruang lingkup fungsional

### 5.1 Master Data (`MasterDataView`)

- **Kompetensi keahlian dulu, baru kelas.** Tab Kompetensi Keahlian mengelola
  registry `majors`; kelas hanya boleh dibuat/diedit dengan kompetensi yang
  sudah terdaftar (daftar sah = registry ∪ nama yang sudah terpakai; nama bawaan
  hanya berlaku selama registry kosong). Ganti nama kompetensi menyinkronkan
  registry + kelas + taruna. Tidak ada hapus kompetensi (disengaja).
- **Taruna**: NISN (tepat 10 digit angka Dapodik, unik antar-taruna), nama, kelas,
  kompetensi (turunan kelas), tahun masuk, nama wali, status
  (`aktif`, `pkl_kapal`, `pindah`, `lulus`). Nomor WhatsApp wali disimpan di
  koleksi terpisah `cadetContacts/{id}` — bukan di dokumen taruna.
- **Impor massal taruna (300 baris)**: dialog Impor Massal menerima file CSV
  (koma atau titik koma khas Excel Indonesia, unduh template disediakan) atau
  tempelan teks. Kolom wajib: NISN, Nama, Kelas (harus sudah ada di tab Kelas),
  Wali; opsional: Tahun Masuk, No WhatsApp Wali. Setiap baris divalidasi
  (format NISN, kelas ditemukan, duplikat di file/data, telepon valid) dan
  pratinjau error ditampilkan per baris sebelum eksekusi; hanya baris valid yang
  ditulis, per batch dengan audit log.
- **Kelas & kategori & sumber dana**: kelas (tingkat, kompetensi, wali kelas,
  aktif/nonaktif), kategori iuran dengan nominal bawaan + nominal khusus per
  tahun masuk, dan kantong kas (`fundSources`) tempat saldo dipelihara.

### 5.2 Iuran Taruna (`CadetDuesView`)

- Tagihan dibuat per taruna × kategori × periode dari tarif kategori (khusus
  angkatan bila ada, jika tidak nominal bawaan), termasuk pembuatan massal SPP
  bulanan/tahunan.
- Cicilan dengan kunci idempotensi: klik ganda/retry jaringan tidak menggandakan
  pembayaran; penolakan bila tagihan berubah sejak dialog dibuka atau sudah lunas.
- Pembayaran multi-taruna dalam satu alur dengan alokasi FIFO
  (tagihan terlama dilunasi lebih dulu).
- Diskon dapat diterapkan pada tagihan dengan jejak audit.
- **Titipan**: kelebihan bayar menjadi titipan per taruna yang bisa dipakai
  membayar tagihan berikutnya atau dikembalikan (refund tercatat).
- Pengingat WhatsApp ke wali dengan templat pesan baku (nama, NISN, kelas,
  sisa tunggakan) — nomor diambil dari `cadetContacts` sesuai hak peran.
- Status `pkl_kapal`/`pindah` tertahan bila taruna masih punya tunggakan
  (`evaluateCadetClearance`); pelunasan wajib lebih dulu.
- Kartu/laporan per taruna dapat dicetak (PDF).

### 5.3 Arus Kas / BKU (`CashflowView` + tab)

- Pencatatan pemasukan dan pengeluaran umum dengan bukti foto nota/kuitansi
  (`proofFiles`, data URL di Firestore — Cloud Storage diblokir kebijakan
  Workspace sekolah).
- Tab tahunan "Laporan Tahun Ajaran" (tahun ajaran Jul–Jun), tab bulanan/tahunan,
  dan tab **rekonsiliasi bank**: baris mutasi bank hanya boleh dicocokkan ke
  transaksi kas dengan arah dan nominal sama, tanggal dalam ±5 hari, dan belum
  tertaut ke baris lain.
- Transaksi uang tidak pernah dihapus; koreksi memakai jurnal pembalik
  (`createContraCashflow`) agar jejak tetap utuh.

### 5.4 Panjar, Kalender & LPJ (`AdvancesCalendarView`)

- Panjar (uang muka kegiatan) dan LPJ (pertanggungjawaban) sebagai transaksi
  khusus berkategori, dengan nomor referensi dari counter server.
- Tenggat/kalender kegiatan sekolah terhubung ke catatan periode.

### 5.5 Anggaran (`BudgetView`)

- Anggaran per kategori/periode dibandingkan realisasi kas; komponen laporan
  tahun ajaran memakai periode Jul–Jun.

### 5.6 Tutup Buku (`ClosingView`)

- Periode dapat ditutup (`/monthlyClosings/close-{period}`); transaksi pada
  periode tertutup ditolak aplikasi dan rules. Periode draft tetap dapat diubah
  admin untuk koreksi.

### 5.7 Dashboard, Histori & Audit (`DashboardView`, `AuditView`)

- Dashboard: ringkasan saldo per kantong, pemasukan/pengeluaran bulan berjalan,
  jumlah transaksi, dan taruna menunggak.
- Audit: daftar entri rantai audit dengan verifikasi hash; status tiap entri
  **Cocok / Tidak Cocok / Tanpa Hash**. Hash mengikat aktor, aksi, entitas,
  nominal, dan hash entri sebelumnya — pengeditan satu tautan merusak semua
  tautan sesudahnya (tamper-evident, bukan tanda tangan digital; lihat §10).

### 5.8 Pengaturan (`SettingsView`)

- Profil sekolah, tarif standar resmi (sekali terapkan, tercatat di audit),
  kelola staf/undangan, dan pemuat master data awal (seed cloud).

## 6. Model data (koleksi Firestore)

`users, staffInvites, classes, majors, categories, fundSources, cadets,
cadetContacts, invoices, cashflows, paymentAllocations, cadetCredits,
bankStatements, budgets, monthlyClosings, cashAdvances, calendarDeadlines,
auditLogs, clearances, counters, meta, proofFiles`

Inti relasi: `cadets.classId → classes` dan `cadets.major` adalah nama
kompetensi; `invoices` menempel ke taruna + kategori dan menyimpan snapshot
nama/NISN saat terbit; `paymentAllocations` adalah rincian alokasi satu
pembayaran ke banyak tagihan; `cadetCredits` adalah titipan per taruna;
`counters/ref-{prefix}-{yyyymm}` menyimpan `seq` nomor referensi;
`auditLogs` adalah rantai hash (`prevLogId`/`prevHash`/`integrityHash`).
Detail invarian per koleksi: `security_spec.md`.

## 7. Aturan bisnis & invarian utama

1. Setiap tulis cloud adalah satu batch berisi entri audit log; tidak ada
   `updateDoc`/`setDoc`/`deleteDoc` telanjang (dikunci test guard sumber).
2. Nomor referensi diambil dari counter server dalam transaksi kecil terpisah;
   nomor yang terbuang karena commit utama gagal **tidak** dipakai ulang.
3. Alur pembayaran memeriksa replay idempotensi **sebelum** kesegaran tagihan,
   agar retry pasca-commit-sukses mengembalikan kuitansi lama, bukan error.
4. Kompetensi harus terdaftar sebelum dipakai kelas baru (§5.1).
5. NISN tepat 10 digit dan unik; kontak wali hanya di `cadetContacts` dan tidak
   terbaca peran `auditor`.
6. Batch Firestore maks 500 tulisan: penulis massal memotong chunk berdasarkan
   **jumlah tulisan** (maks 449 + 1 entri audit), bukan jumlah dokumen. Transaksi
   tagihan massal lebih kecil lagi (terbatas 100 tulisan/chunk) karena ikut membaca
   dan rules mengevaluasi validator per dokumen.
7. Invoice lunas terkunci untuk non-admin; invoice dan kas tidak bisa dihapus —
   pembatalan/koreksi lewat status dan jurnal pembalik.
8. Periode tertutup menolak mutasi keuangan baru (aplikasi + rules).
9. Mode demo berperilaku sama dengan cloud, termasuk audit, agar tidak menipu.

## 8. Kebutuhan non-fungsional

- **Skala**: satu sekolah, staf sedikit, taruna orde ratusan. Listener memakai
  jendela (`LISTENER_WINDOW`, mis. taruna 1.000, kas/tagihan efektif 9.999 — batas keras server 10.000 termasuk sentinel +1) dengan indikator
  “terpotong” dan tombol memuat semua — total keuangan saat data terpotong
  harus dibaca sebagai parsial, bukan total pasti.
- **Performa**: bundle produksi per chunk ≤ 1.100 KiB (cek otomatis saat build);
  seed demo dimuat lazy di luar chunk utama.
- **Ketersediaan data**: cache persisten Firestore dibersihkan saat logout
  (mengurangi kebocoran antar-sesi di perangkat bersama).
- **Verifikasi rilis**: lint (tsc + ESLint), 187 test unit/guard, 125 skenario
  emulator rules, 56 passed + 4 skipped Playwright, build dengan stamp versi dari HEAD —
  semuanya wajib hijau sebelum klaim selesai; deploy hanya dengan izin eksplisit.
- **Bahasa antarmuka**: Bahasa Indonesia, sentence case.

## 9. Metrik keberhasilan

- Pendataan awal 300 taruna selesai lewat impor massal (bukan input manual),
  dengan laporan error per baris yang dapat diperbaiki di file sumber.
- Tidak ada nomor kuitansi dobel dan tidak ada pembayaran ganda dari
  klik-ganda/retry (idempotensi + counter server).
- Setiap mutasi uang di aplikasi memiliki entri audit yang terverifikasi rantai
  hash-nya; perubahan historis hanya lewat jurnal pembalik.
- Temuan audit keamanan (K-1..K-5, S1..S10, T-1..T-5) tertutup dan terkunci
  test emulator/guard; regresi tertangkap CI-lokal sebelum deploy.

## 10. Risiko & keterbatasan terbuka (jujur)

1. **Database produksi masih kosong kecuali `users`** — langkah operasional
   berikutnya adalah seed produksi via “Muat Master Data Awal” (termasuk
   registry kompetensi), lalu pendataan/impor taruna riil.
2. **Rantai audit bersifat tamper-evident, bukan tamper-proof**: penulis dengan
   token sah secara teori bisa memfabrikasi entri; penegakan server penuh butuh
   backend tepercaya (disadari, belum dibangun). Pemeriksaan rantai server-side
   lewat rules pernah dicoba dan ditinggalkan (tidak bekerja dalam batch atomik).
   Kepala rantai pada implementasi klien saat ini dijaga dalam antrean lokal:
   tidak boleh dimajukan sebelum commit sukses, kegagalan harus mereset dan
   memuat ulang kepala dari server, dan pencarian kepala awal tidak boleh
   bergantung pada cache/listener. Jaminan linear lintas-tab/perangkat belum
   tersedia; Firebase Rules sendiri tidak bisa serialkan commit lintas-klien.
   Selesainya jaminan ini mensyaratkan backend tepercaya yang menulis mutasi,
   audit, dan pembaruan kepala dalam satu transaksi. Sebelum backend tersebut
   ditambah, setiap implementasi audit baru wajib memiliki unit/guard serta
   emulator/E2E untuk dua commit bersamaan, commit sukses-respons hilang,
   retry, offline, dan snapshot lama.
3. **Penegakan “kompetensi terdaftar” baru di klien** — rules tidak bisa query
   nama koleksi; penegakan server menunggu ID `majors` berbasis nama.
4. **Enforce App Check masih manual** di Firebase Console setelah metrik
   Verified terlihat (T-5); tanpa itu Firestore menerima klien tak terverifikasi.
   Daftar domain site key sudah dilengkapi 2026-12-16 (`web.app` +
   `firebaseapp.com`) — domain yang hilang adalah penyebab *invalid requests*
   pada metrik App Check; propagasi perubahan domain ±30 menit. Sisa noise
   invalid sesekali (token basi di antara refresh) adalah perilaku normal
   reCAPTCHA web dan alasan enforce ditunda sampai metrik bersih beberapa hari.
5. **Belum ada pengaman “admin terakhir”** (T-4).
6. **Nomor referensi bisa terbakar** bila transaksi gagal setelah claim —
   tradeoff terdokumentasi (tidak dipakai ulang), bukan bug.
7. Jendela listener membatasi dokumen termuat (§8) — aman untuk skala sekolah
   saat ini, perlu dinilai ulang bila data tumbuh melewati jendela secara rutin.

## 11. Roadmap terdekat (antrean tercatat)

1. Seed produksi + pendataan riil (impor massal taruna).
2. Penegakan kompetensi-terdaftar di Firestore Rules (ID `majors` berbasis nama).
3. Aktivasi enforce App Check setelah metrik Verified bersih beberapa hari berturut-turut (domain site key sudah lengkap).
4. Pengaman admin-terakhir (T-4) bila dibutuhkan operasional.

## 12. Referensi

- `KONTEKS.md` — peta arsitektur, koleksi, invarian, perintah verifikasi.
- `security_spec.md` — invarian keamanan dan payload Dirty Dozen.
- `PROGRES.md` — snapshot status hidup dan antrean.
- `HANDOFF.md` — arsip keputusan dan pelajaran bug sesi-sesi sebelumnya.
- `property-based.md` — prompt & status property-based test (fast-check).
