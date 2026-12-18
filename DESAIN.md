# DESAIN — SiKeu Maritim: Layout Proporsional & Konsisten di Semua Ukuran Layar

Acuan desain/layout project ini, diadaptasi dari dokumen riset
*“Layout Webapp Proporsional, Konsisten & Rapi”* ke konteks SiKeu Maritim
(React 19 + Vite + Tailwind CSS v4, satu sekolah, staf non-teknis).

Hierarki dokumen: bila dokumen ini bertentangan dengan `AGENTS.md`, `AGENTS.md`
menang. Fakta arsitektur ada di `KONTEKS.md`, kebutuhan produk di `PRD.md`,
invarian keamanan di `security_spec.md`.

Filosofi satu kalimat: **jangan mendesain per-ukuran layar; desain hubungan
proporsi antar elemen yang otomatis menyesuaikan** — dari HP 320 px sampai batas lebar konten 1440 px
(shell sudah ter-cap di angka itu), termasuk saat user me-resize browser manual
ke ukuran antara breakpoint. Resolusi di atas 1440 px tidak didesain khusus:
konten berhenti tumbuh di cap 1440 px dan sisa ruang menjadi whitespace.

Dokumen ini campuran dua hal, ditandai per bagian:

- **Standar** — aturan yang wajib diikuti kode baru.
- **Keadaan sekarang** — fakta kode saat ini, termasuk utang token yang dicatat
  jujur (§9), supaya tidak ada klaim “sudah fluid” yang tidak benar.

## 1. Prinsip inti (standar)

1. **Base 4pt** — spacing adalah kelipatan 4 px. Skala spacing Tailwind
   (`p-1`=4, `p-2`=8, `p-4`=16, `p-6`=24, …) sudah memenuhinya; nilai arbitrer
   di luar skala hanya untuk lebar struktur (mis. `max-w-[1440px]` pada shell).
2. **Unit relatif dulu** — `fr`, `%`, `minmax()`, `clamp()`, `rem`, `ch`.
   `px` hanya untuk border/garis 1 px dan batas struktur yang memang tetap.
3. **Breakpoint = perubahan struktur, bukan ukuran.** Transisi kolom→stack,
   sidebar→drawer, grid→slider memakai breakpoint Tailwind yang sudah dipakai
   project (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). Ukuran font/spacing
   bertahap memakai `clamp()` pada kode baru, bukan lompatan per-breakpoint.
4. **Tidak ada horizontal scroll pada body.** Scroll horizontal hanya boleh
   terjadi di dalam container tertentu (tabel, tab bar) — lihat §5.3.
5. **Konsisten lewat token yang sudah ada** (§2). Dilarang mengarang nilai
   visual baru diam-diam; nilai arbitrer baru yang berulang wajib diusulkan
   sebagai token `@theme` dulu (persetujuan user, pola yang sama dengan guard
   lain di `AGENTS.md`).
6. **Rentang uji**: 320–1440 px — lebar layar di atas 1440 px tidak diuji khusus karena konten ter-cap di 1440 px (§3); nilai antara breakpoint tetap wajib diuji (§8).

## 2. Token yang dipakai project (keadaan sekarang → standar)

Token didefinisikan di `src/index.css` (`@theme`, Tailwind v4). Ini satu-satunya
sumber token; jangan membagi definisi ke file lain.

| Token / nilai | Isi | Peran |
|---|---|---|
| `--font-sans`, `--font-display` | Plus Jakarta Sans (self-hosted, SIL OFL) | Seluruh teks UI dan judul; hierarki lewat **bobot**, bukan typeface kedua |
| `--font-mono` | IBM Plex Mono (self-hosted) | Hanya identifier yang dibaca digit demi digit (no. rekening, kode transaksi) |
| `body { font-variant-numeric: tabular-nums lining-nums }` | Berlaku global | Kolom nominal/tanggal/jumlah selalu rata tanpa menandai tiap sel |
| `.num-amount` | Sans tabular, letter-spacing −0.005em | Nominal uang |
| `.num-account` | Mono tabular, letter-spacing 0.08em, `zero` bergaris | Nomor rekening |
| Primer `#0F3D73` | Warna aksi utama (tombol, tab aktif, penekanan) | Dipakai langsung sebagai arbitrary value di banyak komponen — kandidat tokenisasi (§9) |
| Primer hover `#142F54` | Hover tombol primer | Sama seperti di atas |
| Netral slate | bg `#f8fafc`, teks `#0f172a`, border `slate-200` | Latar, teks, hairline border 1 px |
| Radius `rounded-lg` | ±8 px | Tombol, kartu, input, modal |
| Spacing | Skala Tailwind (kelipatan 4 px) | Semua padding/margin/gap |

Font sengaja di-host sendiri (bukan Google Fonts CDN) supaya app tetap utuh
saat jaringan sekolah bermasalah — jangan menambah font loading eksternal.

## 3. Kerangka halaman (keadaan sekarang → standar)

Struktur aplikasi (`src/App.tsx` + `src/components/Sidebar.tsx`) sudah menjadi
pola standar dan **dipertahankan**:

- **Sidebar** penuh di desktop; di bawah `lg` menjadi drawer yang dibuka dari
  tombol hamburger di header (target sentuh min 44×44 px sudah dipakai di header).
- **Header** sticky `h-16`, border bawah hairline, judul halaman + aksi konteks.
- **Main**: `max-w-[1440px] w-full mx-auto`, padding `px-4 sm:px-6 lg:px-8 py-6`.
  Lebar konten ter-capped dan terpusat — di monitor lebar sisa ruang menjadi
  whitespace, bukan elemen melar.
- Modal: overlay `fixed inset-0` + panel `rounded-xl`, lebar maks per jenis
  dialog (form `max-w-md`, impor `max-w-lg`); konten panjang boleh scroll di
  dalam panel (`max-h-[90vh] overflow-y-auto`), tidak pernah di body.

Perubahan struktur hanya di breakpoint Tailwind yang sudah ada. Warna/ukuran
tidak berubah karena breakpoint — ukuran bertahap memakai fluid value pada
kode baru (§1.3).

## 4. Keputusan layout per situasi

| Situasi | Teknik standar | Catatan project |
|---|---|---|
| Kerangka (sidebar/header/main) | Grid + `minmax(0, …)` | Sudah: §3. `minmax(0,…)` wajib agar teks panjang tidak memaksa kolom melar |
| Grid kartu statistik / daftar | `repeat(auto-fill/auto-fit, minmax(min(100%, Xrem), 1fr))` untuk **kode baru** | Jumlah kolom dihitung browser; tanpa media query per jumlah kolom |
| Toolbar & baris aksi | Flex wrap (`flex-wrap`, `gap`) | Tombol aksi utama tidak boleh terpotong; bungkus ke baris berikut di layar sempit |
| Tab bar dengan banyak tab | **Slider satu baris** `overflow-x-auto` hanya di `<sm`; **grid 2 kolom** di `sm–xl`; grid 4 kolom di `xl` | Pelajaran nyata `e92bbc6` (HP) + keluhan tablet 1024: label 4 tab (±691px) terpotong di konten ±654px bila tetap slider sampai `xl`. Grid 2 kolom menjaga label utuh di tablet; slider hanya untuk HP sempit. Terkunci `e2e/cashflow-tabs.spec.ts` |
| Tabel data | Container `overflow-x-auto` + `TableScrollHint` | Scroll hanya di dalam container tabel; tidak pernah di body (§5.3) |
| Teks panjang tak terstruktur | `min-w-0` pada anak flex/grid + `overflow-wrap` seperlunya | Bug klasik flex: item menolak mengecil → overflow |
| Media/bukti foto | `max-width: 100%; height: auto` | Bukti transaksi (`proofFiles`) tidak boleh melebarkan layout |

## 5. Aturan anti-rusak saat resize manual

Kondisi paling sering rusak adalah **ukuran antara breakpoint** (445 px,
612 px, 950 px), bukan breakpoint bulatnya.

1. Setiap track grid/flex yang memuat konten panjang memakai `minmax(min(100%, …), 1fr)` atau `min-w-0` — tidak ada lebar beku pada konten.
2. Grid kartu baru: `minmax(min(100%, 17rem), 1fr)` — di kontainer ≤17rem kartu = 100% kontainer tanpa overflow; di atasnya kartu tidak pernah lebih sempit dari 17rem.
3. Angka/nominal/ID di layar sempit: scroll hanya di container tabel/tab-nya; body tidak pernah scroll horizontal (§1.4).
4. Tidak ada `w-screen`/`100vw` pada konten (menyisakan ruang scrollbar). Pakai `w-full`.
5. Zoom browser 100%/150%/200% harus berperilaku sama dengan resize manual — layout tidak boleh overlap.
6. **Ambang tabel↔kartu dari lebar konten terukur, bukan breakpoint viewport mentah.** Sidebar (240px) + padding shell memakan ±370px dari viewport, jadi tabel yang tampil mulai `sm`/`lg` tetap meluber di tablet 1024px (konten nyata ±654px) dan kolom nominalnya terpotong. Ambang tampilkan-tabel per tampilan = titik lebar konten pertama kali muat penuh (arus kas `xl`/1280; tagihan, anggaran, tutup-buku#2 `min-[1400px]`; kelayakan taruna `min-[1600px]` karena konten minimumnya 1212px; BKU `min-[1400px]` karena tabelnya terukur 987px; tabel Pengaturan menyembunyikan kolom sekunder (email staf, saldo awal basis, jenis+siklus kategori) di bawah `min-[1400px]`). Pasangan kartu dan `TableScrollHint` wajib memakai ambang yang sama. Dikunci oleh `e2e/layout-overflow.spec.ts`: di lebar ≥1024 tidak ada tabel tampak yang perlu digeser, dan di semua lebar tidak ada overflow horizontal tingkat body.

## 6. Tipografi

- Satu keluarga (Plus Jakarta Sans) untuk teks dan judul; hierarki lewat bobot
  + ukuran. Heading memakai `text-wrap: balance` (sudah di base layer).
- Mono (IBM Plex Mono) **hanya** untuk identifier digit-demi-digit; nominal
  uang memakai sans tabular (`.num-amount`), bukan mono.
- Kode baru yang butuh skala heading bertahap memakai `clamp()` (min di 320 px,
  maks di ±1440 px); dua level judul tidak boleh bertukar urutan ukuran pada
  lebar mana pun.
- Paragraf baca panjang dibatasi ±70ch bila diperkenalkan pola teks panjang baru.

## 7. Aksesibilitas & sentuh (standar, sebagian sudah jalan)

- Target sentuh ≥44×44 px untuk kontrol utama di layar sentuh (sudah dipakai
  pada header; pertahankan untuk tombol ikon baru).
- Kontras teks slate di atas putih/latar slate-50 dipertahankan; warna primer
  `#0F3D73` di atas putih memenuhi syarat teks besar/penekanan — jangan memakai
  primer sebagai teks kecil satu-satunya tanpa bobot tegas.
- Hormati `prefers-reduced-motion` untuk animasi layout baru.
- Safe-area: halaman mobile memakai viewport normal; bila menambah elemen
  menempel bawah (bottom nav baru), wajib `env(safe-area-inset-bottom)` —
  saat ini app **tidak** punya bottom-nav, jadi aturan ini antisipatif.

## 8. Checklist QA (wajib sebelum klaim “responsif”)

Project memakai Playwright (`playwright.config.ts`): project
`mobile-390`, `desktop-1024`, `desktop-1280`. Untuk perubahan layout, buktikan
pada lebar-wajib berikut (screenshot/catat per lebar, jangan mengarang hasil):

320, 390, 600, 768, 1024, 1280, 1440 + nilai antara 445, 612, 950.
Di atas 1440 px konten ter-cap (shell) — tidak ada lebar uji di atas itu,
kecuali 1600 px khusus guard tabel Kelayakan Taruna (§5.6).

Periksa per lebar:

- [ ] Tidak ada horizontal scroll pada body (scroll hanya di container tabel/tab)
- [ ] Tidak ada teks/kartu terpotong atau bertabrakan, termasuk di nilai antara breakpoint
- [ ] Tab bar: slider satu baris hanya di `<sm`; mulai `sm` label utuh (grid 2 kolom, ≥`xl` 4 kolom) — tidak ada label terpotong di tengah kata pada lebar mana pun
- [ ] Tabel panjang: scrollable di dalam container-nya saja, ada `TableScrollHint` bila relevan
- [ ] Nominal tetap tabular rata; tidak ada kolom bergeser saat angka berubah
- [ ] Zoom 150%/200% tidak merusak layout
- [ ] Modal form di 320 px: label + field stack, panel tetap dalam viewport

Bukti regresi yang sudah ada: `e2e/cashflow-tabs.spec.ts` (slider tab),
`e2e/font.spec.ts` (font lokal + tabular), `e2e/layout-overflow.spec.ts`
(anti-meluber semua bagian × lebar 320–1600). Perubahan layout baru yang
struktural wajib menambah spek serupa bila risikonya nyata.

## 9. Utang token yang dicatat jujur (keadaan sekarang)

1. Warna primer `#0F3D73`/`#142F54` (dan padanan hover) tersebar sebagai
   arbitrary value Tailwind di banyak komponen, belum menjadi token `@theme`.
2. `max-w-[1440px]` pada shell dan beberapa lebar modal adalah nilai arbitrer
   struktur — diterima sebagai batas struktur, bukan pola untuk ditiru pada
   konten baru.
3. Skala font/spacing halaman existing memakai prefix responsif Tailwind
   (`sm:`/`lg:`), bukan `clamp()` — dibiarkan apa adanya; aturan fluid (§1.3)
   berlaku untuk kode baru, dan tokenisasi penuh adalah slice tersendiri bila
   diminta, bukan refactor diam-diam dalam tugas lain.

## 10. Guardrail untuk agent (ringkas, melengkapi `AGENTS.md`)

- Ikuti dokumen ini + `AGENTS.md`. Bila keduanya bertentangan, `AGENTS.md` menang.
- Jangan menambah token/nilai visual baru secara diam-diam; nilai berulang baru
  diusulkan sebagai token `@theme` dan diminta persetujuannya.
- Jangan mengubah layout di luar layar yang diminta tugas.
- Jangan mengklaim “responsif/selesai” tanpa menjalankan checklist §8 pada
  lebar yang relevan dan melaporkan hasilnya per lebar (angka/foto dari run
  sesi yang sama, bukan ingatan) — selaras evidence rules di `AGENTS.md`.
- Perubahan struktur responsif baru (breakpoint/pattern baru) wajib disertai
  test kecil (Playwright/guard) di slice yang sama.
