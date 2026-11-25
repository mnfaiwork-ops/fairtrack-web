# T09: Antislop UI CS baru

Status: selesai (25 Nov 2026): audit, nomor 1, 2, 3, 4, 5, 6, 7 selesai; 8-13 tidak dikerjakan (lihat audit). Desktop branch menunggu push/rilis oleh Fai.

## Tanya Fai di awal sesi

Aturan `~/.claude/CLAUDE.md`: tanyakan kapan antislop dipakai, selama kerja atau setelah selesai. Untuk kartu ini jawabannya hampir pasti "setelah", karena UI sudah dibangun di T01. Tetap tanyakan sekali, lalu catat jawabannya di Log.

## Cakupan

Halaman dan komponen yang dibuat atau diubah di WIP `4b3e705` dan T01/T04:

- `frontend/src/cs/pages/Dashboard.tsx` dan komponen kartunya (termasuk `CltvCard.tsx`).
- Achievement: komponen perayaan (`AchievementCelebration`), daftar achievement, `frontend/src/cs/lib/achievements.ts` (teks saja).
- Tampilan Tabel di `ScheduleListPage.tsx`.
- `frontend/src/cs/CsShell.tsx` (navigasi yang ditambah).

Cari daftar file pasti dengan `git diff --stat 78824e5 HEAD -- frontend/src/cs`.

## Langkah

1. Muat skill: `antislop` (inti), `antislop-ui`, `antislop-human` (kontras, keyboard, fokus), `antislop-layoutmobile`, `antislop-code` (komentar kode).
2. Jalankan server verify, buka tiap halaman di lebar desktop dan HP (375 px). Screenshot sebelum.
3. Perbaiki: warna dan jarak konsisten dengan halaman CS lama, kontras teks (pakai tool contrast checker), fokus keyboard, tabel tidak meluber di HP, state kosong dan loading.
4. Teks UI yang dibaca tim (judul kartu, pesan kosong, teks achievement) dirapikan dengan skill `humanizer`, bukan antislop. Istilah yang sudah dipakai desktop jangan diganti.
5. Komentar kode: bersihkan dengan `antislop-code`, jangan ubah logika.
6. `tsc`, build, screenshot sesudah.

## Batas

- Paritas dengan desktop tetap aturan utama. Kalau perbaikan membuat web beda dari desktop FT CS, catat di Temuan dan tanya Fai, jangan langsung ubah.
- Tidak menambah fitur.

## Selesai kalau

- Semua halaman di Cakupan lolos cek antislop-ui dan antislop-human, tidak ada scroll horizontal di 375 px.
- `tsc` bersih, build sukses, `php artisan test` hijau.
- Screenshot sebelum/sesudah disimpan di scratchpad dan path-nya ditulis di Log.

## Temuan

- Hampir semua file cakupan salinan FT CS 1.0.47 (6 file identik persis: `AchievementCelebration`, `TargetCard`, `TaskCardGrid`, `MoMChart`, `AchievementMedal`, `achievementMessages`). Merapikan di web saja membuat web beda dari desktop. Keputusan Fai 25 Nov: audit dulu, kode diubah setelah Fai memilih nomor.
- Desktop FT CS sudah 1.0.50; web 1.0.47. Dibuat kartu T13 (keputusan Fai).
- Halaman Pilih Workspace meluber di HP (di luar cakupan, nomor 2 di audit).

## Log

### 25 Nov 2026 (Claude): audit, belum ada perubahan kode

- Antislop dipakai "setelah" (jawaban Fai). Skill dimuat: antislop, antislop-ui, antislop-human, antislop-layoutmobile.
- Laporan: [T09-audit-001-2026-11-25.md](T09-audit-001-2026-11-25.md), 13 temuan (6 tinggi, 6 sedang, 1 rendah), tiap temuan diberi label [desktop] atau [web].
- Cara cek: verify port 8011, akun CS uji `t09cs` (O Tia, Amura; dibuat lalu dihapus), Playwright 1366 dan 375 px, terang dan gelap, uji Tab, kontras dengan `contrast-check.py`.
- Screenshot sebelum: `/tmp/claude-0/-home-crm-sinergi-ClaudeCode-FTWeb/4a5393d4-9d19-4c31-ab3f-4ea75d916b2a/scratchpad/t09/before/` (scratchpad sesi; skrip `shots.cjs`, `shots2.cjs` di folder induknya).
- Tidak ada file kode diubah, jadi `tsc`/build/test tidak dijalankan ulang.

Lanjut dari: Fai memilih nomor temuan di laporan audit. Usul: 1, 5, 2 dulu (khusus web), lalu putuskan 3, 4, 6, 7 dikerjakan di repo desktop atau di web.

### 25 Nov 2026 (Claude): nomor 1, 5, 2

- Fai setuju usul urutan. Dikerjakan hanya yang khusus web, file salinan desktop tidak disentuh.
- File: `frontend/src/cs/CsShell.tsx` (laci HP di bawah 768 px, `focus-scope`), `frontend/src/pages/SelectWorkspace.tsx` (kartu responsif).
- Uji klik Playwright di verify (`drawer.cjs`, akun `t09cs` dibuat lalu dihapus): Tab pertama ke Menu; Menu membuka laci dan fokus ke Dashboard; Escape menutup dan fokus kembali ke Menu; klik menu pindah halaman dan menutup laci; klik latar dan tombol X menutup; tombol header minimal 44 px; Pilih Workspace tanpa scroll samping di 320/375/768; Ganti lalu Amura kembali ke shell; 800 px sidebar biasa; cincin fokus di "Bulan Ini" dan kotak cari Follow Up; tanpa error halaman.
- 375 px: scrollWidth 375 di 6 halaman (sebelumnya 377-401). 1366 px tidak berubah.
- Satu bug ditemukan dan diperbaiki saat uji: fokus tidak pindah ke tautan pertama karena `visibility` masih dalam transisi; sekarang transisi visibility hanya saat menutup.
- `tsc` bersih, build lulus, `php artisan test` 221 lulus.
- Screenshot sesudah: `/tmp/claude-0/-home-crm-sinergi-ClaudeCode-FTWeb/4a5393d4-9d19-4c31-ab3f-4ea75d916b2a/scratchpad/t09/after/`.

Lanjut dari: Fai memutuskan 3, 4, 6, 7 (repo desktop `fairtrack-cs` lalu sinkron, atau di web).

### 25 Nov 2026 (Claude): nomor 3, 4, 6, 7 lewat repo desktop

- Fai memilih repo desktop dulu. `fairtrack-cs` branch `fix/kontras-emdash-sumbu-grafik`, commit `52386d7` (lokal, belum push, versi tetap 1.0.50). Detail di bagian "Tindak lanjut" audit.
- Web: diff desktop di-apply ke `frontend/src/cs/`; token CS lewat `.cs-shell` di `body` (Lead tidak berubah); teks Pilih Workspace tanpa em dash.
- Uji: desktop `npm run test:sql` 88 lulus + build; web `tsc`, build, `npx tsx --test src/cs/lib/momScale.test.mjs` 4 lulus, `php artisan test` 221 lulus, Playwright `tokens.cjs` dan `drawer.cjs` (20 cek) lulus. Akun `t09cs` dihapus.
- Temuan 8-13 (urutan Tab, pesan kosong, emoji, bobot kartu, label kapital, pola dashboard) tidak dikerjakan: semua di file desktop dan butuh keputusan desain. Tetap tercatat di audit.

Lanjut dari: Fai push branch desktop dan rilis 1.0.51 kalau setuju; T13 (sinkron 1.0.47 ke 1.0.50) atau T10.
