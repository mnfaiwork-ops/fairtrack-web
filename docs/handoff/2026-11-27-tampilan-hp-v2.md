# Handoff: tampilan HP v2 (FairTrack Web)

**Untuk:** agent berikutnya (Antigravity CLI)
**Dari:** sesi Claude Code 27 Nov 2026
**Branch:** `web-hp-v2` (sudah di-push ke `origin`, belum di-merge ke `master`)

Baca dulu `AGENTS.md` di root repo. Aturan di sana tetap berlaku: jangan menulis ke DB `fairtrack_web`, jangan mencetak nilai API key, commit berbahasa Indonesia, dan push hanya kalau Fai minta.

## 1. Tujuan

Tampilan HP (lebar di bawah 768 px) untuk halaman Lead dan CS dibuat ulang mengikuti dua kanvas desain Claude Design:

- Lead: https://claude.ai/artifact/1z7j1MS7Tm3cUvisRhJm3U (FTWeb Mobile v2 - Halaman Lead)
- CS: https://claude.ai/artifact/RrXmV2NPwR22SAaaarBkiz (FTWeb Mobile v2 - Dashboard CS)

Kedua kanvas bersifat privat milik Fai. Kalau agent tidak bisa membukanya, minta Fai mengirim screenshot halaman yang sedang dikerjakan.

Di layar lebar (768 px ke atas) tidak boleh ada yang berubah. Semua tata letak HP berada di cabang `narrow`.

## 2. Status

| Bagian | Status |
|---|---|
| Dashboard CS | selesai, sesuai kanvas (tugas hari ini paling atas) |
| Onboarding, Follow Up (Jadwal), CS | selesai, kartu per customer dengan WA/Skip/Selesai dan aksi massal |
| Dashboard, Pelanggan, Laporan, Detail customer (Lead) | selesai, sesuai pola v2 |
| Monitor CS, menu Lainnya (Lead) | sudah sesuai pola v2 sejak sebelumnya, tidak diubah |
| Semua tabel lain Lead dan CS | jadi kartu lewat `CardTable` (layout umum, belum persis kanvas) |
| Dialog, drawer, grid, baris tab, POS, menu Pengaturan | menyesuaikan lebar HP |
| Uji 390 px | 17 halaman CS dan 25 halaman Lead tanpa scroll samping; 1280 px tidak berubah |

## 3. Yang belum dikerjakan

Urutan yang disarankan:

1. **Merge `web-hp-v2` ke `master`.** Tunggu sesi `ftweb-ed` selesai dulu. Sesi itu sedang mengubah `frontend/src/components/LeadMobileNav.tsx` dan `frontend/src/index.css` di `master` (nav bar bawah CS, belum di-commit). Branch ini tidak menyentuh dua file itu, jadi merge seharusnya bersih. Setelah merge, jalankan `tsc` dan build, lalu uji lagi (bagian 6).
2. **Nav bar bawah CS** (Dashboard, Onboarding, Follow Up, Tracker, Lainnya, dengan badge). Ini dikerjakan oleh `ftweb-ed`. Cek apakah sudah masuk ke `master`.
3. **Daily Tracker CS**: form tambah aktivitas versi kanvas (status jadi chip, sumber/channel bersebelahan) dan tab Dead Customer. Saat ini masih form desktop yang reflow ditambah tabel `CardTable`.
4. **POS CS**: bar keranjang menempel di bawah yang bisa dibuka (kanvas "14. POS"). Saat ini katalog di atas, keranjang di bawahnya.
5. **Halaman dari menu Lainnya Lead** (KPI Watch, CLTV, Stock, Buying Pattern, Konversi Repeat, dan lainnya): layout khusus sesuai kanvas. Saat ini tabelnya sudah jadi kartu dan semuanya muat di HP.
6. **Mode gelap** untuk tampilan HP. Komponen memakai token `var(--color-*)`, tapi warna badge segmen di Pelanggan dan Detail customer masih hex tetap.
7. **Error di Laporan CS**: muncul pesan "Akun CS hanya untuk brand Amura" sebagai `pageerror` saat membuka `#/laporan` dengan akun CS Amura. Branch ini hanya membungkus tabel di halaman itu, jadi kemungkinan error sudah ada sebelumnya. Cek di `master`.

## 4. Aturan desktop dulu (wajib)

File di `frontend/src` (Lead) dan `frontend/src/cs` (CS) adalah salinan repo desktop. Keputusan Fai 25 Nov: perubahan UI pada file salinan dikerjakan di repo desktop dulu, lalu diff-nya dibawa ke web.

| Web | Repo desktop | Branch |
|---|---|---|
| `frontend/src/cs/...` | `~/ClaudeCode/ProjectInternal/fairtrack-cs/src/...` | `web-hp-v2` (remote `mnfaiwork`) |
| `frontend/src/...` | `~/ClaudeCode/ProjectInternal/fairtrack-lead/src/...` | `web-hp-v2` (remote `mnfaiwork`) |

Shell HP (`AppShell`, `LeadMobileNav`, `CsShell`, `index.css`) khusus web, jadi diubah langsung di web.

Cara membawa diff: `git diff <base> web-hp-v2 -- src` di repo desktop, ganti prefix path (`src/` menjadi `frontend/src/cs/` atau `frontend/src/`), lalu `git apply --reject`. Hunk yang ditolak biasanya karena baris import berbeda di web; perbaiki manual. Push dan rilis versi desktop tetap tugas Fai.

## 5. Pola kode

- `useNarrow()` di `frontend/src/lib/useNarrow.ts` dan `frontend/src/cs/lib/useNarrow.ts` bernilai `true` di bawah 768 px.
- Komponen dasar HP ada di `frontend/src/components/mobile/ui.tsx` dan `frontend/src/cs/components/mobile/ui.tsx` (isinya sama): `MPage`, `MTitle`, `MSection`, `MList`/`MRow`, `MSegmented`, `MChips`, `MStat`, `MGrid`, `MBar`, `MBadge`, `MEmpty`, `mCard`, `mBtn`, `mBtnPrimary`. Gaya inline dengan token CSS, sama seperti kode yang sudah ada.
- `CardTable` (`components/mobile/CardTable.tsx` + `mobile.css`): bungkus `<table>` dengan `<CardTable>`. Di layar sempit tiap baris jadi kartu, label sel diambil dari judul kolom, kolom pertama jadi judul kartu, checkbox di pojok, sel bertombol tanpa judul kolom jadi baris aksi. Tabel chart kecil (`RevenueTrendChart`, `CltvTrendChart`, `ChurnByPurchaseChart`) dan `CustomerDrawer` sengaja tidak dibungkus.
- Halaman dengan desain khusus: komponen HP terpisah, dipanggil dari halaman lewat `if (narrow) return <XMobile d={...} />`. Contoh: `cs/components/mobile/DashboardMobile.tsx`, `ScheduleCardsMobile.tsx`, `TaskListMobile.tsx`, `components/mobile/CustomerDetailMobile.tsx`.
- Target sentuh minimal 44 px. Grid tetap 3 sampai 5 kolom diganti `repeat(auto-fit, minmax(140px, 1fr))`. Lebar dialog `min(Npx, calc(100vw - 32px))`.

## 6. Cara menguji

1. Cek tipe dan build:
   ```bash
   cd frontend && npx tsc --noEmit -p . && npm run build
   ```
2. Jalankan server verify (DB `fairtrack_web_verify`, port 8011), sesuai `AGENTS.md`.
3. Buat akun uji di DB verify lewat tinker (`User::updateOrCreate`): satu `owner` (`brand_scope` null) dan satu `cs` (`brand_scope` `amura`, `display_name` nama CS yang punya data, misalnya "Putri Fauziah"). Hapus setelah selesai.
4. Jalankan skrip uji:
   ```bash
   PLAYWRIGHT_BROWSERS_PATH=/home/crm-sinergi/.cache/ms-playwright \
   HP_USER=<username> HP_PASS=<password> \
   node frontend/scripts/mobile/hp-check.mjs /tmp/hp-shots cs 390
   ```
   Ganti `cs` dengan `owner` untuk halaman Lead, dan `390` dengan `1280` untuk mengecek tampilan lebar. Skrip mencetak `docW` per halaman. Nilai yang benar sama dengan lebar viewport. Baris `LEBIH:` menunjukkan elemen yang keluar layar. Screenshot halaman penuh tersimpan di folder output.

## 7. Commit di branch ini

Web (`web-hp-v2`):
- `24bd825` tampilan HP v2 untuk halaman Lead dan CS (kit mobile, Dashboard CS, kartu jadwal, CardTable, penyesuaian lebar)
- `8f6e28e` Dashboard, Pelanggan, Laporan, dan Detail customer Lead
- commit berikutnya: handoff ini dan `frontend/scripts/mobile/hp-check.mjs`

Desktop:
- `fairtrack-cs` `web-hp-v2`: `b874446`, `d12a579`
- `fairtrack-lead` `web-hp-v2`: `ca6d94c`, `c615cc7`, `5d6f7b1`
