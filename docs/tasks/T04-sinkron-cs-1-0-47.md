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

- `closeReopenedCp5Sql` (CP5 yang dibuka lagi oleh perbaikan 1.0.45) tidak punya padanan di web. Baris seperti itu hanya bisa masuk lewat gabung status desktop (F4). CS desktop 1.0.47 menutupnya sendiri saat dibuka, jadi F4 sebaiknya memakai file DB dari CS yang sudah di 1.0.47.
- Verify: 0 baris CP4 menunggu dengan CP5 selesai, jadi migrasi tidak mengubah apa pun di sana.
- Mulai 1.0.47 GMV Dashboard CS tidak lagi memasukkan order batal. Angka T02 (GMV Sep 127.326.000 dst.) memakai aturan lama; angka baru lebih kecil sebesar nilai order batal.

## Log

### 2026-11-10 (selesai)

| Commit desktop | Status | Di web |
|---|---|---|
| `6b7976b` tanggal lokal | sudah ada, tidak diubah | Klien memakai `todayStr()` WIB (`cs/lib/trackerQueries.ts`), dipakai `scheduleQueries.ts`, `achievements.ts`, `CsShell.tsx`. Server: `ScheduleController` dan `ScheduleGenerator` memakai `now('Asia/Jakarta')`, timezone app `Asia/Jakarta`. |
| `6b7976b` CP4/CP5 satu kontak | dibawa | `ScheduleGenerator::closeCp4WhenCp5Done` (padanan `closeCp4WhenCp5DoneSql`), dipanggil migrasi `2026_11_10_000003` dan tiap `syncBroadcastCheckpoints`. `closeReopenedCp5Sql` tidak dibawa (lihat Temuan). |
| `6b7976b` CP4 mengikuti broadcast CP3 terbaru | sudah ada | `moveToBroadcast` memakai `max(b.at)`. |
| `6b7976b` backup membawa WAL (`walCheckpoint.ts`, `db.ts`, `exportReport.ts`, `Pengaturan.tsx`) | tidak dibawa | Khusus file SQLite desktop. |
| `38f7391` GMV Finance tanpa order batal | dibawa | `CsDashboardController::GMV` (order batal = 0, retur tetap). `gmvValue.ts` klien sudah ikut dari T03. |
| `38f7391` harga RG-PG-20 | sudah dari T03 | Migrasi `2026_11_10_000002`, tidak dibuat dobel. |
| `c3309fd` + `ebdf8e2` target CS November + buffer 2 jt | sudah dari T03 | Nilai seed CS sama dengan Lead (Amura 714 jt, Reglow 427 jt), migrasi yang sama. |
| `dashboardQueries.ts`, `AppShell.tsx`, `achievements.ts` | tidak perlu | Perubahannya komentar dan `localToday`; web sudah WIB. |

- Test: `CsDashboardApiTest` (order batal dan `request_cancel` bernilai 0, retur tetap GMV), `ScheduleApiTest::test_cp4_menunggu_ditutup_tanpa_kontak_kalau_cp5_sudah_ditandai`. Test desktop `localDate` dan `walCheckpoint` tidak di-port (logika tidak ada di server).
- Uji: `tsc` bersih, build lulus, `php artisan test` 212 lulus. Migrasi `2026_11_10_000003` jalan di verify.
- `CLAUDE.md`: CS sinkron sampai 1.0.47.
