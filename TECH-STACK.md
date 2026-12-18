# TECH STACK — SiKeu Maritim

Peta teknologi proyek per 2026-12-17; sumber versi dibaca langsung dari berkas konfigurasi yang disebut di bawah (tanpa anchor commit).
Sumber kebenaran versi: `package.json`, `firebase.json`, `vite.config.ts`,
`tsconfig.json`; angka “terpasang x.y.z” dibaca dari `node_modules` (bisa
beda dari rentang `^` di `package.json`). Dokumen ini hanya peta teknologi — konteks stabil ada di
`KONTEKS.md`, kebutuhan produk di `PRD.md`, keamanan di `security_spec.md`,
layout di `DESAIN.md`.

## Ringkasnya

SPA React + TypeScript yang di-build Vite, data di Firestore lewat Firebase
JS SDK, auth Google + App Check, disajikan statis dari Firebase Hosting.
Tidak ada server backend khusus: semua logika tulis berjalan di klien,
dijaga `firestore.rules` dan guard test.

## Frontend

| Lapisan | Pilihan | Keterangan |
|---|---|---|
| Bahasa | TypeScript 6 (`^6.0.3`) | `strict: true`, target ES2022, `jsx: react-jsx` (`tsconfig.json`) |
| UI | React 19.3 (`^19.0.1`, terpasang 19.3.1) + React DOM 19.3 | Tanpa router library — navigasi antar-bagian adalah state di `src/App.tsx` |
| State | React Context bawaan (`src/context/`) | Fasad `FinanceContext.tsx`; mutasi per domain `use*Mutations.ts`; listener Firestore `useFinanceData.ts` |
| Build tool | Vite 8.4 (`^8.3.0`, terpasang 8.4.1) + `@vitejs/plugin-react` 6.1.1 | Alias `@/*` ke root repo; chunk warning limit 1100 KiB |
| Utilitas murni | `src/utils/financeRules.ts`, `src/utils/cadetImport.ts` | Logika murni tanpa impor Firebase — dipisah agar bisa diuji unit/property tanpa emulator. `cadetImport.ts` mengimpor helper `cadetContacts.ts` (modul tanpa Firebase) |

## Antarmuka

| Lapisan | Pilihan | Keterangan |
|---|---|---|
| CSS | Tailwind CSS 4.3 (`^4.3.3`, terpasang 4.3.5) + `@tailwindcss/vite` | CSS-first: `@import "tailwindcss"` + token `@theme` di `src/index.css`; tanpa `tailwind.config.js`, tanpa CDN |
| Font | Plus Jakarta Sans (200–800) + IBM Plex Mono, **self-hosted** | File `.woff2` di `public/fonts/` (lisensi SIL OFL 1.1), `font-display: swap`; tidak memanggil Google Fonts. Angka tabular global |
| Ikon | lucide-react 0.546 (`^0.546.0`) | SVG inline, tanpa paket ikon lain |
| Grafik | recharts 3.11 (`^3.11.3`, peer `react-is` 19.3) | Dashboard & laporan |
| PDF | jsPDF 4.2 (`^4.2.1`) + jspdf-autotable 5.0 (`^5.0.9`) | Berjalan penuh di browser; tidak ada layanan PDF server |

Dependency runtime hanya 8 paket: `firebase`, `jspdf`, `jspdf-autotable`,
`lucide-react`, `react`, `react-dom`, `react-is`, `recharts`. Tanpa library lain.

## Backend — Firebase (BaaS)

JS SDK modular `firebase` `^13.4.0` (`src/services/firebase.ts`):

| Layanan | Pemakaian |
|---|---|
| Cloud Firestore | Satu-satunya database. Koleksi: `users`, `staffInvites`, `majors`, `classes`, `cadets`, `cadetContacts`, transaksi/iuran/panjar/anggaran/audit. Aturan di `firestore.rules`, indeks di `firestore.indexes.json` |
| Authentication | Login Google. Tidak ada pendaftaran mandiri — akun wajib punya dokumen `users/{uid}` aktif (RBAC: `admin`, `bendahara`, `auditor`); pembuatan akun lewat undangan `staffInvites` |
| App Check | reCAPTCHA Enterprise (score-based), site key publik dari env `VITE_APPCHECK_SITE_KEY`. Enforcement server masih mode monitor sampai metrik bersih |

Mode **pratinjau/demo** berjalan lokal (`localStorage`, seed dari
`src/data/seedData.ts`) — tanpa jaringan dan tanpa menyentuh Firestore.

## Hosting & deploy

- **Firebase Hosting**, project `sikeu-maritim-kupang` (`.firebaserc`),
  URL live https://sikeu-maritim-kupang.web.app.
- `firebase.json`: `dist/` sebagai root publik, rewrite SPA `** → /index.html`,
  header keamanan ketat (CSP `default-src 'self'`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy`, dll), `/version.json` `no-store`.
- Build (`npm run build`) empat tahap berurutan:
  1. `scripts/check-appcheck-key.mjs` — build **gagal** bila site key App Check kosong (guard T-5).
  2. `vite build`.
  3. `scripts/check-bundle-size.mjs` — gagal bila ada chunk JS > 1100 KiB.
  4. `scripts/stamp-version.mjs` — menulis `dist/version.json` berisi `<sha-git>-<epoch-ms>`.
- Deploy: `npx --yes firebase-tools@15.37.0 deploy --only hosting,firestore:rules`
  — firebase-tools **tidak** jadi dependency proyek, diambil `npx` saat deploy; butuh izin eksplisit user.
- **Checklist urutan deploy bila menyentuh indeks/rules** — jalankan
  berurutan, jangan digabung (urutan = `SARAN.md` #2; indeks sebelum
  hosting agar listener baru tidak gagal `FAILED_PRECONDITION`):
  1. `npx --yes firebase-tools@15.37.0 deploy --only firestore:indexes`
  2. `npx --yes firebase-tools@15.37.0 deploy --only firestore:rules`
  3. `npx --yes firebase-tools@15.37.0 deploy --only hosting`
  Slice yang mengubah `firestore.indexes.json`/`firestore.rules` wajib
  menempel checklist ini pada commit/PR-nya (definisi selesai `AGENTS.md`).

## Pengujian & kualitas

| Alat | Cakupan |
|---|---|
| `node:test` via `tsx`, dijalankan `npm test` | 187 unit + guard. Termasuk property-based dengan **fast-check** 4.11 di `financeRules.property.test.ts`. Guard test membaca sumber (AST/teks) mengunci pola aliran mutasi, counter, audit, App Check, penolakan contra beralokasi/refund/panjar, format id closing, kunci idempotensi per sesi dialog, serta pemindai kelas bug seluruh `src/` (`regressionClassGuard`: chunk batch, persist demo, kode setelah handler `never`, dan cek `isMonthClosed` di hook payment/invoice/proof-bank) |
| `@firebase/rules-unit-testing` 6.0 + Firestore Emulator | 125 skenario rules (`src/firestore/rulesEmulator.test.ts`), termasuk 12 payload “Dirty Dozen” `security_spec.md` §2. Jalan lewat `emulators:exec` (butuh Java 21) |
| Playwright 1.65 (Chromium) | 56 passed + 4 skipped. Tiga proyek viewport: desktop-1280, desktop-1024, mobile-390 (Pixel 5). `webServer` Playwright menjalankan build penuh + `vite preview` — yang diuji bundel produksi |
| ESLint 10 + `typescript-eslint` 8.74 + `@firebase/eslint-plugin-security-rules` | `npm run lint` = `tsc --noEmit` (strict) + ESLint untuk `src` **dan** `firestore.rules` |

Batas operasi per transaksi/batch (berlaku untuk semua penulis massal): tulis dihitung per tulisan (bukan dokumen) dengan maks 449 + 1 audit; transaksi tagihan massal terpisah dibatasi 100 tulisan/chunk karena transaksi ikut membaca dan rules mengevaluasi validator per dokumen (batas resmi: 10 MiB/request, 270 dtk/transaksi, 1.000 ekspresi rules/request, 20 panggilan dokumen per operasi atomik). Detail dan alasan anti-regresi: `KONTEKS.md` invarian 9/11/12.

## Lingkungan pengembangan

- Node.js ≥ 18 + npm (per README); Java 21 hanya untuk Firestore Emulator.
- Akun Google dengan akses project Firebase `sikeu-maritim-kupang` untuk deploy.
- `.env.local` memuat `VITE_APPCHECK_SITE_KEY` (site key publik, bukan rahasia).

## Yang sengaja tidak dipakai

- Server backend khusus / Cloud Functions — tidak ada; `firebase.json` hanya
  memuat `firestore` + `hosting` (+ emulator).
- Database SQL / ORM — tidak ada.
- Router & state-management library (react-router, redux, zustand, dst) — tidak ada.
- Tailwind CDN / Google Fonts CDN — tidak ada (CSS build-time, font self-hosted).
- Test runner Vitest/Jest — tidak ada; test unit memakai `node:test` + `tsx` bawaan Node.

Bila baris “tidak dipakai” berubah, perbarui dokumen ini pada slice yang sama.
