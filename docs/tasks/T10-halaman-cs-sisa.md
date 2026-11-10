# T10: Halaman CS yang belum ada di web

Status: tunggu T01 dan T04. Keputusan Fai 10 Nov: dikerjakan (tidak lagi tertahan). Kerjakan satu halaman per sesi, urut T10a sampai T10d. Tiap sub-kartu punya baris sendiri di Log dan PROGRESS.

## Tanya Fai di awal sesi pertama

1. Antislop selama kerja atau setelah selesai (aturan `~/.claude/CLAUDE.md`).
2. Urutan prioritas sub-kartu kalau berbeda dari di bawah.

## Kondisi sekarang

Halaman di desktop FT CS (`~/ClaudeCode/ProjectInternal/fairtrack-cs/src/pages/`) yang belum ada di `frontend/src/cs/pages/`:

| Sub | Halaman desktop | Baris | Catatan |
|---|---|---|---|
| T10a | Feed Follow Up EverPro (bagian dari `FollowUp.tsx` desktop) | | Belum masuk hitungan Achievement karena belum ada di web (ledger 5 Nov). Butuh data EverPro terbaru; pakai `everpro_blasts` yang ada, callback T07 menyusul |
| T10b | `Segmentasi.tsx` | 538 | Sisi CS, dibatasi barisnya sendiri |
| T10c | `AnalisaProduk.tsx` | 216 | |
| T10d | `Laporan.tsx` | 273 | Export di browser, batas 100 rb baris |

Sengaja tidak dibawa: `ImportData.tsx`, `Login.tsx`, `SetupWizard.tsx` (diganti login web dan import server).

## Langkah per halaman

1. Salin file halaman desktop (versi tag 1.0.47, sesudah T04) ke `frontend/src/cs/pages/`. Salin juga komponen dan lib yang dipakai dan belum ada di web.
2. Daftar semua query halaman itu (fungsi di `src/lib/*` desktop yang memanggil SQLite).
3. Akun CS tidak boleh memakai gateway SQL. Untuk tiap query, buat endpoint di `routes/api.php` grup `/cs/...` dengan controller yang memakai `app/Cs/CsScope.php`. Contoh pola: `CsDashboardController` dan test `WinbackCltvApiTest`.
4. Ganti lapisan data di halaman ke endpoint baru. UI tetap sama dengan desktop.
5. Tambah route di `CsShell.tsx` dan menu navigasi, posisi sama seperti desktop.
6. T10a saja: setelah halaman jalan, sambungkan ke `checkAchievements` (`frontend/src/cs/lib/achievements.ts:111`) seperti desktop.
7. Test PHP per endpoint: CS hanya melihat barisnya sendiri, CS lain 0 baris, owner melihat semua.
8. Paritas: bandingkan angka satu CS di web (verify) dan desktop (snapshot `~/.cache/fairtrack-web-etl/`).
9. `tsc`, build, `php artisan test`, uji browser di server verify dengan akun CS uji.

## Selesai kalau (per halaman)

- Halaman tampil di shell CS web, data hanya milik CS yang login.
- Test scope hijau, total test tidak turun.
- Angka sama dengan desktop untuk satu CS contoh, atau selisihnya dijelaskan di Log.

## Temuan

## Log
