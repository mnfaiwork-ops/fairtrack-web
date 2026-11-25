# T13: Sinkron FT CS 1.0.47 ke 1.0.50

Status: selesai (25 Nov 2026). Dibuat 25 Nov 2026 (keputusan Fai saat T09). Repo `~/ClaudeCode/ProjectInternal/fairtrack-cs`, diff `v1.0.47..v1.0.50` -- `src`: 25 file.

Commit desktop yang perlu diputuskan satu per satu (dibawa / tidak dibawa + alasan):
- `1119f3c` (1.0.48): jam EverPro satu digit saat normalisasi `created_at_wib`. Cek padanan di web (fungsi `everpro_wib`, import Everpro di server). Selisih lama "jam satu digit di desktop" di AGENTS.md mungkin hilang.
- `38e8055` (1.0.48): restore aman lewat file sementara. Kemungkinan tidak dibawa (khusus SQLite desktop).
- `eea06e0` (1.0.49): tarik broadcast Kirimdev dari API untuk CP3 (`kirimdevApi.ts`, `kirimdevSync.ts`, `kirimdevRecipients.ts`, `kirimdevKeys.ts`). Web sudah punya sinkron di server (T08); bandingkan logika penerima dan CP3, jangan bawa key ke frontend.
- `9ca840f` (1.0.50): warning "order belum masuk" tidak palsu untuk brand jarang order (`importGap.ts`). Web tidak import file warehouse; cek apakah warning itu ada padanannya.
- `89f8e57`: SKU Amura tanpa tanda hubung terbaca, nama CS Repeat cocok tanpa peduli huruf (`parser.ts`, `scheduleQueries.ts`, `returnAlertQueries.ts`, `winbackSql.ts`). Cek padanan di server (sync Soscom, `CsScope`, query jadwal).

## Langkah

1. `git diff v1.0.47 v1.0.50 -- src/` per file, terapkan ke `frontend/src/cs/` atau endpoint server. `App.tsx` tetap versi web.
2. Port test desktop yang relevan (`kirimdevRecipients.test.mjs`) kalau logikanya di web.
3. `tsc`, build, `php artisan test`.
4. Update `AGENTS.md`: CS sinkron sampai 1.0.50.

## Selesai kalau

- Tiap commit di atas punya status dibawa/tidak dibawa di Log dan ledger.
- `tsc`, build, test PHP lulus.

## Temuan

- DB utama punya nama CS retensi yang beda hanya karena huruf/spasi: "c Tiara Santi" dan "C Tiara Santi" (1.827 order), "cs putri melisa" dalam 3 bentuk (25), "vibri"/"VIBRI" (8). Sebelum kartu ini, akun CS web hanya melihat bentuk yang sama persis dengan nama akunnya.
- 2.733 baris `everpro_blasts` (DB utama dan verify) masih menyimpan jam satu digit. `everpro_wib` membacanya dengan benar (0 baris gagal), jadi CP3 tidak terdampak; datanya tidak diubah.
- Sinkron Kirimdev server (T08) masih menyegarkan broadcast `cancelled`; desktop 1.0.49 melewatinya. Hanya beda jumlah panggilan API, tidak dibawa.

## Log

### 25 Nov 2026 (Claude)

| Commit desktop | Status | Di web |
|---|---|---|
| `1119f3c` jam EverPro satu digit | sudah ada | `everpro_wib()` (migrasi `2026_11_04_000002`) menerima jam `\d{1,2}`; `cp3_broadcast` memakainya. Data tidak dinormalisasi (lihat Temuan). |
| `38e8055` restore aman | tidak dibawa | Khusus file SQLite desktop; web tidak punya restore. |
| `eea06e0` Kirimdev API untuk CP3 | sudah ada (T08) | Server menarik broadcast + penerima tiap 15 menit (`app/Kirimdev/KirimdevSync.php`), CP3 membaca view `sqlite_compat.kirimdev_blasts` dengan status sent/delivered/read. Key tetap di server. |
| `9ca840f` warning gap import | tidak dibawa | Web tidak mengimpor file warehouse; order masuk lewat sinkron Soscom. |
| `89f8e57` SKU Amura tanpa tanda hubung | tidak perlu | Brand order di web dari sinkron Soscom/Lead; DB utama 0 order tanpa brand. |
| `89f8e57` nama CS Repeat tanpa peduli huruf | dibawa | `CsScope::retentionPredicate()` (`lower(trim(...))`), dipakai `CsScope::orders()` dan `CsDashboardController::mine()`. Migrasi `2026_11_25_000001_orders_cs_retention_name_norm_index` (index fungsional; EXPLAIN di verify memakai index). Test `test_nama_cs_retensi_cocok_tanpa_peduli_huruf_dan_spasi` gagal tanpa perbaikan, lulus dengannya. |
| `cba071c`, `26c42e7`, `b641699` naik versi | tidak dibawa | Versi desktop. |

1.0.51 (kontras, em dash, sumbu grafik) sudah dibawa di T09, jadi `AGENTS.md` sekarang menulis CS sinkron sampai 1.0.51.

Uji: `php artisan test` 222 lulus, migrasi verify jalan. Tidak ada perubahan frontend di kartu ini.

Lanjut dari: migrasi index baru perlu dijalankan di DB utama (F3). Kartu berikutnya T10.
