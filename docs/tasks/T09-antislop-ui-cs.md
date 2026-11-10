# T09: Antislop UI CS baru

Status: tunggu T01 dan T04 (UI harus final dulu, supaya tidak dirapikan dua kali).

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

## Log
