# T02: Verifikasi Dashboard CS di verify + angka vs desktop

Butuh T01.

## Langkah

1. `env DB_DATABASE=fairtrack_web_verify php artisan migrate --force` (migrasi `2026_11_05_000001`).
2. Jalankan server verify port 8011 (lihat `CLAUDE.md`). Pakai akun CS yang sudah ada di verify (cek `users` role `cs`), set password sementara lewat tinker, kembalikan setelah selesai.
3. Ukur waktu tiap endpoint dengan curl: `/api/cs/dashboard/{summary,terancam,daily,target,conversion,cltv,segments}` dan `/api/cs/achievements/context`. Catat yang di atas 2 detik.
4. Bandingkan angka kartu Dashboard dengan desktop FT CS untuk CS dan tanggal yang sama. Sumber desktop: jalankan query di `~/ClaudeCode/ProjectInternal/fairtrack-cs/src/lib/dashboardQueries.ts` ke salinan DB CS/Lead di `~/.cache/fairtrack-web-etl/` dengan `sqlite3`. Selisih yang berasal dari beda tanggal data bukan bug, tulis saja.
5. Uji browser akun CS: Dashboard tampil, tandai selesai satu jadwal memunculkan perayaan achievement, Pengaturan > Tampilan Tabel menyimpan kolom dan bertahan setelah reload.
6. Bersihkan: matikan server, kembalikan password, hapus data uji.

## Selesai kalau

- Tabel hasil (endpoint, waktu, angka web, angka desktop, beda + sebab) ditulis di ledger.
- Endpoint lambat atau angka beda tanpa sebab dicatat sebagai temuan. Perbaiki kalau sebabnya jelas di satu query; selain itu tanya Fai.

## Temuan

## Log
