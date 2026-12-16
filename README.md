# SiKeu Maritim

Sistem Informasi Keuangan SMK Maritim Nusantara Kupang. Aplikasi React + TypeScript + Firebase/Firestore untuk Buku Kas Umum, iuran taruna, cicilan, anggaran, tutup buku, panjar/LPJ, rekonsiliasi bank, dan audit internal.

> Repo ini adalah salinan kerja hasil audit. ringkasan temuan dan status perbaikannya ada di `AUDIT-catatflow-uit.md` di folder induk.

Master data: kompetensi keahlian terdaftar dulu di tab Kompetensi Keahlian (koleksi `majors`) baru boleh dipakai kelas; taruna memakai NISN 10 digit Dapodik; ±ratusan taruna bisa diimpor massal dari CSV (tombol Impor Massal, template CSV dapat diunduh di dialognya).

## Prasyarat

- Node.js 18 atau lebih baru, dengan `npm`
- Java 21 bila ingin menjalankan emulator Firestore
- Akun Google dengan akses ke project Firebase `sikeu-maritim-kupang` (lihat `.firebaserc`)
- Firebase CLI bila ingin men-deploy aturan Firestore

## Menjalankan secara lokal

```bash
npm install
cp .env.example .env.local
```

Isi `.env.local`:

```env
VITE_APPCHECK_SITE_KEY="site_key_reCAPTCHA_v3_publik"
```

Lalu:

```bash
npm run dev
```

Aplikasi terbuka di `http://localhost:3000/`.

Gunakan `localhost`, bukan `127.0.0.1` atau alamat IP WiFi, karena domain yang didaftarkan di reCAPTCHA adalah `localhost`.

## Skrip yang tersedia

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Menjalankan Vite dev server di port 3000 |
| `npm run build` | Membuat bundle produksi di `dist/` |
| `npm run lint` | `tsc --noEmit` (strict) + ESLint untuk `src` dan `firestore.rules` |
| `npm test` | 160 test unit/guard dengan `node:test` + `tsx` |
| `npm run test:rules` | ESLint khusus `firestore.rules` |
| `npm run test:e2e` | Playwright (38 passed + 4 skipped bawaan) |
| `npm run test:rules:emulator` | 123 skenario Firestore Emulator (butuh Java 21) |

Catatan: `npm run lint` kini mencakup ESLint pada kode `src` (temuan lama M-1 sudah tertutup).

Dari 123 skenario emulator, 12 adalah payload “Dirty Dozen” persis dari `security_spec.md` §2 (`DD-01`…`DD-12`); sisanya menguji alur aplikasi. Semuanya lulus; ke-12 payload memang sudah ditolak oleh `firestore.rules`, jadi tidak perlu ada perubahan aturan.

## Onboarding staf — wajib dibaca

Sejak perbaikan K-1, **tidak ada pendaftaran mandiri**. Setiap akun Google yang login harus sudah memiliki profil aktif di `/users/{uid}`.

Admin Sistem harus membuat dokumen undangan terlebih dahulu:

```text
staffInvites/{inviteId}
inviteId = "inv_" + email yang disanitasi
```

Field penting: `email`, `displayName`, `role`, `active: true`, `claimed: false`, `claimedByUid: ""`, `schoolId: "SMK-MARITIM-KUPANG"`, `createdBy`, `createdAt`, `updatedAt`.

Peran yang dikenal: `admin`, `bendahara`, `staf`, `auditor`.

Tanpa undangan, pengguna melihat layar **“akun belum terdaftar”** meskipun login Google berhasil. Ini disengaja. `auditor` bersifat read-only dan **tidak** bisa membaca `cadetContacts`.

## Konfigurasi Firebase yang perlu dicek

1. **Authentication → Sign-in method:** Google aktif.
2. **Firestore Database:** aturan dari `firestore.rules` sudah di-deploy.
3. **App Check:** buat reCAPTCHA Enterprise (score-based) key di Google Cloud Console → Fraud Defense. reCAPTCHA Classic sudah tidak didukung. Buat **Web-type key**, daftarkan domain hosting (JANGAN tambahkan `localhost` ke key produksi — untuk development gunakan App Check debug provider atau key test terpisah).
   - Site key (publik) → `.env.local` sebagai `VITE_APPCHECK_SITE_KEY`.
   - Secret key → Firebase Console → Security → App Check → Apps.
   - Daftarkan domain hosting di **Domains** (untuk development, gunakan debug provider atau key test terpisah — jangan `localhost` di key produksi).
   - Setelah metrik **Security → App Check → APIs → Cloud Firestore** menunjukkan permintaan **Verified**, aktifkan **Enforce**. Efeknya bisa memakan waktu sampai ~15 menit.
4. **Status yang perlu diverifikasi:** kode ini tidak dapat mengetahui status Enforcement di Firebase Console. Jangan menganggap App Check aktif sebelum site key terpasang dan metrik Verified terlihat; aktifkan Enforce secara manual, karena tanpanya Firestore tetap menerima klien yang tidak terverifikasi.

## Bukti transaksi

Foto nota/kuitansi disimpan di koleksi Firestore `proofFiles/{txId}`, bukan di dokumen `cashflows` dan bukan di Cloud Storage. Alasannya: Cloud Storage diblokir kebijakan Google Workspace sekolah.

Dokumen bukti ditulis dalam `writeBatch` yang sama dengan transaksi related, sehingga tidak ada jendela waktu di mana transaksi menunjuk ke bukti yang gagal tersimpan. Batas ukuran data URL adalah 300.000 karakter.

## Integritas audit

`integrityHash` dihitung dengan SHA-256 kanonik dan diverifikasi ulang di tampilan audit. Statusnya: **Cocok**, **Tidak Cocok**, atau **Tanpa Hash**.

Ini adalah **checksum konsistensi**, bukan tanda tangan digital. Seseorang yang memiliki akses tulis Firestore juga bisa menghitung ulang hash setelah mengubah data. Jaminan keaslian memerlukan backend dengan secret dan rantai hash yang tidak berada di browser.

## Batasan yang masih terbuka

- Belum ada pengaman “admin terakhir” (T-4).
- Enforce App Check masih merupakan langkah manual di Firebase Console (T-5).
- Jendela listener membatasi jumlah dokumen yang dimuat; total keuangan bisa tidak lengkap saat data terpotong. Daftar taruna dan kontak wali juga menampilkan indikator jika melewati batas 1.000 dokumen.
- Penegakan App Check masih harus diaktifkan manual di Firebase Console setelah metrik Verified terlihat; status aktif harus dipastikan di proyek Firebase yang digunakan.

## Lisensi

MIT. Lihat berkas `LICENSE`.
