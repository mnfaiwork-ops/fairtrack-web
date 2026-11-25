# T13: Sinkron FT CS 1.0.47 ke 1.0.50

Status: siap. Dibuat 25 Nov 2026 (keputusan Fai saat T09). Repo `~/ClaudeCode/ProjectInternal/fairtrack-cs`, diff `v1.0.47..v1.0.50` -- `src`: 25 file.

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

## Log
