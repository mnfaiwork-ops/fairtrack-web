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

- Node sistem (22.22.1) tidak punya dukungan TypeScript bawaan, jadi perintah di kepala file `*.test.mjs` (`node --experimental-strip-types`) gagal. Pakai `npx tsx --test <file>`.
- Salin ke spreadsheet sudah memakai `navigator.clipboard` di desktop, tidak perlu diganti. Clipboard browser butuh HTTPS atau localhost.
- Halaman Lead web mengirim SQL berisi `everpro_wib(...)` (fungsi Postgres). Query itu tidak bisa di-replay ke SQLite: 16 GAGAL di replay, semuanya jenis ini, sudah ada sebelum kartu ini.
- `fairtrack:derived-refresh` belum dijalankan di verify setelah harga RG-PG-20 masuk, supaya verify tetap sebanding dengan snapshot. `finance_value` order RG-PG-20 baru berubah setelah refresh berikutnya (di DB utama: otomatis 02:00 setelah F3).
- Migrasi seed menimpa target per CS November 2026 (13 baris, total 1.141.000.000). Kalau Fai sudah mengubah target November di DB utama sebelum F3, perubahan itu tertimpa.

## Log

### 2026-11-10 (selesai)

- Patch `v1.20.0..v1.22.0` (21 file di `src/`) masuk lewat `git apply --3way --directory=frontend`. Konflik hanya `App.tsx`, dipertahankan versi web.
- `npm i fflate@^0.8.2` (dipakai `reportWeeklyXlsx.ts`).
- `reportWeeklyQueries.ts`: dua penulisan `app_config` diganti `setConfig()` (PUT `/api/config/{key}`); baca tetap lewat gateway.
- Yang di desktop jalan saat startup dipindah ke migrasi `2026_11_10_000002_lead_1_22_0_seed.php`: harga RG-PG-20 Rp 90.000 (hanya kalau belum ada) dan target per CS November 2026 basis Finance. Penanda `app_config` sama dengan desktop (`sku_prices_added_2026_11_09`, `cs_targets_finance_2026_11`).
- Job server `scripts/derived/refresh.ts` mengimpor `src/lib` langsung, jadi otomatis memakai `cltvSql`/`cltvEngine` baru.
- `capture.mjs`: tombol "Salin" ikut dilewati (menulis config).
- Uji: `tsc` bersih, build lulus, `php artisan test` 211 lulus, 33 unit test desktop lulus (`npx tsx --test src/lib/{gmvValue,reportWeekly,financeTargets,skuPriceAdditions}.test.mjs`). Migrasi jalan di verify.
- Paritas: rekam `mom-runrate,monitor-cs,laporan` (258 query, 134 unik, tanpa error halaman) ke `~/.cache/fairtrack-web-etl/capture-lead-1-22.jsonl`, replay ke `lead-snapshot-20261021-v122.db` (salinan snapshot + seed yang sama). Hasil `replay-lead-1-22-20261110.txt`: 63 SAMA, 7 SAMA*, 48 BEDA, 16 GAGAL.
  - Report Weekly: 12 query SAMA, 1 BEDA (kunci `report_weekly_weeks` yang tertulis saat rekam).
  - 9 query GMV Finance baru (dengan `CANCELLED`): 8 SAMA, 1 beda urutan nilai kembar (multiset SAMA).
  - BEDA lain: tabel yang diubah gabung status 5 Nov dan hitung ulang 4 Nov (`onboarding`, `follow_ups`, `daily_tracker`, `return_alerts`, `todo*`, `dead_customers`, `cs_db_imports`, `customer_cltv`), plus 3 beda urutan nilai kembar. Tidak ada selisih baru dari 1.22.0.
- Bersih-bersih: password dan workspace `paritytmp` dikembalikan, kunci `report_weekly_*` dihapus dari verify, server mati.
- `CLAUDE.md`: Lead sinkron sampai 1.22.0.
