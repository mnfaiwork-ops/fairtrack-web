# T04: Sinkron FT CS 1.0.45 ke 1.0.47

Butuh T01 (file `src/cs/` yang sama). Repo `~/ClaudeCode/ProjectInternal/fairtrack-cs`, diff `v1.0.45..v1.0.47`: 24 file.

Yang dibawa:
- `6b7976b`: tanggal "hari ini" pakai tanggal lokal WIB, bukan UTC (`localDate.ts`, `schedule.ts`, `scheduleQueries.ts`). Cek juga sisi server: query jadwal di Laravel harus memakai tanggal WIB.
- `6b7976b`: CP4/CP5 dianggap selesai setelah satu kontak (`checkpoints`). Cek padanannya di `app/` (ScheduleGenerator / endpoint jadwal).
- `38f7391`: GMV Finance tanpa order batal, harga RG-PG-20 90 rb (sama dengan T03, jangan dobel migrasi).
- `c3309fd` + `ebdf8e2`: target CS November basis Finance + buffer 2 jt (Amura 714 jt, Reglow 427 jt per CS). Di web target ada di tabel server: buat migrasi yang mengisi target November dari seed desktop.
- `dashboardQueries.ts`, `exportReport.ts`, `Pengaturan.tsx`, `cltvEngine.ts`, `cltvSql.ts`: terapkan ke padanan di `frontend/src/cs/`.

Yang tidak dibawa: `walCheckpoint.ts` dan backup WAL di `db.ts` (khusus SQLite desktop).

## Langkah

1. Diff per file, terapkan manual ke `frontend/src/cs/` dan endpoint server terkait. Banyak file CS di web sudah tidak sama dengan desktop karena lapisan data diganti, jadi `git apply` kemungkinan gagal.
2. Port test desktop yang relevan (`localDate.test.mjs`, `gmvValue.test.mjs`, `checkpoints.test.mjs`) jadi test PHP kalau logikanya di server.
3. `tsc`, build, `php artisan test`.
4. Update `CLAUDE.md`: CS sinkron sampai 1.0.47.

## Selesai kalau

- Tiap commit desktop di atas punya status: dibawa (file apa) atau tidak dibawa (alasan). Tulis di ledger.
- `tsc`, build, test PHP lulus.

## Temuan

## Log
