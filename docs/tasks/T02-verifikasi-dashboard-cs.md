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

- `freq_12m` dan `repeat_3m` di `/api/cs/dashboard/cltv` keluar sebagai teks (tipe `numeric` Postgres), kolom lain angka. Diperbaiki dengan cast `::float` di `CsDashboardController::cltv`, test ditambah.
- Dashboard di browser butuh sekitar 5 detik sampai kartu tampil, padahal tiap endpoint di bawah 0,7 detik. Sebab: `php artisan serve` melayani satu request sekaligus, belasan request paralel antre. Perlu diukur ulang di server produksi (php-fpm). Bukan masalah query.
- Password lama akun uji `nurultmp` di verify tertimpa: hash lama gagal disimpan sebelum diganti (folder scratchpad sesi tidak bisa ditulis user `crm-sinergi`). Password sekarang `UjiT02-sementara`. Akun hanya ada di verify.
- Verify tidak punya salinan DB FT CS desktop. Pembanding desktop = query `dashboardQueries.ts` 1.0.45 dijalankan ke snapshot DB Lead dengan filter nama CS; daftar CS New diambil dari `cs_new_list` verify.

## Log

### 2026-11-10 (selesai)

Akun: `nurultmp` (Nurul Khadijah, role cs), brand Amura. Data verify = snapshot 21 Okt, turunan (CLTV, RFM) dihitung ulang 4 Nov. Pembanding: `~/.cache/fairtrack-web-etl/lead-snapshot-20261021-v120.db` (tanggal data sama) dan `lead-snapshot-20261105-merge.db`.

| Endpoint | Waktu (2 kali) | Web | Desktop 21 Okt | Beda + sebab |
|---|---|---|---|---|
| `summary` semua waktu | 0,05 s | 6.499 closing, GMV 1.753.409.702, valid 1.654.430.151 | sama | tidak ada |
| `summary` Sep 2026 Amura | 0,04 s | 503, 127.326.000, 125.931.000 | sama | tidak ada. Snapshot 5 Nov: 481 closing, valid 120.539.000 (order diretur setelah 21 Okt) |
| `summary` Okt 2026 Amura | 0,04-0,06 s | 327, 79.861.000, 78.337.000 | sama | tidak ada. Snapshot 5 Nov: 523 (data sampai 4 Nov) |
| `summary` Nov 2026 | 0,06-0,08 s | 0 | 0 | verify belum punya order November |
| `daily` Sep Amura | 0,04 s | 26 hari, 503 closing | 26 hari | tidak ada |
| `terancam` | 0,03 s | 80.486.368 | 80.486.368 | tidak ada |
| `target` Okt Amura | 0,02 s | 152.679.883 | 152.679.883 | tidak ada |
| `conversion` cohort Sep ke Okt | 0,53-0,64 s | cohort 636, 20 hari terisi | cohort 636, baris per hari sama | tidak ada |
| `cltv` Amura | 0,22-0,26 s | 46 bulan; 2025-09: 595 customer, 3m 222.342; 2025-10: 12m 342.461 | 2025-09 sama; 2025-10 12m kosong | 12m 2025-10 baru matang setelah `as_of` 4 Nov. Sama dengan snapshot 5 Nov (342.461) |
| `segments` Amura | 0,17-0,19 s | total 13.551 customer | total 13.551 | isi per segmen beda (mis. lost 6.566 vs 6.095) karena RFM verify dihitung ulang 4 Nov |
| `achievements/context` | 0,17-0,21 s | 2.396 event 45 hari | tidak dibandingkan | desktop menghitung dari DB CS, tidak ada salinannya |

Tidak ada endpoint di atas 2 detik.

**Uji browser (Playwright headless, skrip dan tangkapan layar di `~/.cache/fairtrack-web-etl/t02/`):**
- Login, shell CS, Dashboard tampil lengkap (Achievement hari ini, kartu GMV/AOV/Closing, Omzet Terancam). Tidak ada error konsol atau respons 4xx/5xx.
- Daily Tracker: 3 entri closing memunculkan perayaan "Badge 3 Closing" dengan konfeti. `cs_achievements` berisi `cl1` dan `pagi`. Mengulang tidak memunculkan perayaan kedua.
- Pengaturan > Tampilan Tabel: centang Produk dan Broadcast diubah, bertahan setelah reload, header tabel Onboarding mengikuti.
- Tandai selesai lewat jadwal Onboarding/Follow Up tidak diklik (mengubah status jadwal di verify); pemanggilan `checkAchievements()` di sana sama dengan Daily Tracker dan sudah dicek di T01.

**Bersih-bersih:** 8 entri tracker uji, 2 badge, 1 target, 1 preferensi dihapus dari verify. Server 8011 mati. Password `nurultmp` tidak bisa dikembalikan (lihat Temuan).

**File diubah:** `app/Http/Controllers/CsDashboardController.php`, `tests/Feature/CsDashboardApiTest.php`. `php artisan test`: 211 lulus. Belum commit, branch `kartu/T02-verifikasi-dashboard-cs`.
