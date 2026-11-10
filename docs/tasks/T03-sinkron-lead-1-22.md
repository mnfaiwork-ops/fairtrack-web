# T03: Sinkron FT Lead 1.20.0 ke 1.22.0

Repo desktop `~/ClaudeCode/ProjectInternal/fairtrack-lead`. Diff `v1.20.0..v1.22.0`: 29 file, +1.691/-84.

Isi rilis:
- 1.21.0 `ef1021a`: tab Report Weekly di MoM Runrate (`ReportWeeklyTab.tsx`, `WeekRangePicker.tsx`, `PillToggle.tsx`, `lib/reportWeekly*.ts`), export A1 Retention, salin ke spreadsheet.
- 1.22.0 `d5eabca`: GMV Finance tanpa order batal (`gmvValue.ts`, `gmvTargets.ts`, `targetCompare.ts`, `csComparisonQueries.ts`, `laporanQueries.ts`, `cltvEngine.ts`, `cltvSql.ts`), harga RG-PG-20 90 rb (`skuPriceSeed.ts`).

## Langkah

1. `cd ~/ClaudeCode/ProjectInternal/fairtrack-lead && git diff v1.20.0 v1.22.0 -- src/ > <scratchpad>/lead-1-22.patch`
2. Dari root FTWeb: `git apply --3way --directory=frontend <patch>` (path `src/...` di patch jadi `frontend/src/...`). Konflik `App.tsx`: tetap versi web.
3. Seed harga: `skuPriceSeed.ts` di desktop jalan di startup. Di web harga SKU ada di tabel server; buat migrasi yang menambah/ubah harga RG-PG-20 jadi 90.000, sama dengan isi seed.
4. `cltvSql.ts` / `cltvEngine.ts` juga dipakai job server `scripts/derived/refresh.ts`. Pastikan job memakai versi baru.
5. Query baru Report Weekly (`reportWeeklyQueries.ts`) lewat gateway: jalankan di verify, perbaiki dialek di gateway/`sqlite_compat` kalau gagal.
6. Paritas: tambah skenario MoM Runrate tab Report Weekly + Laporan + Monitor CS di `scripts/parity/capture.mjs`, rekam dari snapshot yang diberi seed yang sama, replay ke verify. Selisih lama yang diterima ada di `CLAUDE.md`.
7. `tsc`, build, `php artisan test`.
8. Update `CLAUDE.md`: Lead sinkron sampai 1.22.0.

## Selesai kalau

- Replay tanpa selisih baru di luar daftar selisih lama.
- `tsc`, build, test PHP lulus.

## Di luar kartu

- Salin ke spreadsheet memakai clipboard browser; kalau desktop memakai API Tauri, ganti dengan `navigator.clipboard` dan catat.

## Temuan

## Log
