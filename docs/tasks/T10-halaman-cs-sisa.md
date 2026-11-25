# T10: Halaman CS yang belum ada di web

Status: selesai (25 Nov 2026): T10a ditutup tanpa kode (sudah diganti CP4/CP5), T10b, T10c, T10d selesai dalam satu sesi atas pilihan Fai. Audit antislop menyusul (mode "setelah").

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

- **T10a sudah usang.** Desktop mengganti feed Follow Up EverPro dengan CP4/CP5 dari broadcast CP3 sejak 2 Nov (`everproFollowUpQueries.ts` desktop tinggal aturan prefix nama). Di web CP4/CP5 (stage 35/39) sudah tampil di Follow Up dan sudah dihitung Achievement (`CsAchievementController::tuntasDone`). Tidak ada yang perlu dibawa.
- **Admin/owner tetap dibatasi namanya sendiri** di endpoint CS baru, sama seperti Dashboard CS (`test_admin_tidak_melihat_angka_cs_lain`). Langkah 7 kartu ("owner melihat semua") tidak dipakai: owner melihat data semua CS lewat halaman Lead.
- **Segmen tersimpan CS** punya tabel sendiri `cs_saved_segments` (per akun). `saved_segments` sudah dipakai Lead lewat gateway, jadi segmen CS tidak dicampur ke sana.
- **Beda yang disengaja di builder segmen** (`app/Cs/SegmentSql.php`): waktu dibandingkan dalam WIB (desktop UTC); `blasted_not_closing` dan `contacted_not_closing` membaca `created_at_wib` lewat `everpro_wib()` (desktop membandingkan teks `DD-MM-YYYY` dengan `YYYY-MM-DD`, hasilnya acak); LIKE jadi ILIKE (LIKE SQLite tidak peduli huruf besar); subquery order/onboarding/follow up tidak dibatasi ke CS (di desktop tabelnya memang hanya berisi data CS itu; pelanggannya sudah dibatasi `CsScope::customers`).
- **Laporan tanpa "Export .db ke Lead"**: data CS sudah di server yang sama dengan Lead (`leadTransfer` memang tidak dibawa).
- **Jadwal web per brand**: Laporan "Semua Brand" mengambil Amura dan Reglow lalu menggabungkannya.
- **Perubahan khusus web di file salinan desktop** (catat saat sinkron rilis berikutnya): `SegmentConditionRow.tsx` menambah `resetSegmentOptionCache()` (cache pilihan dibuang saat Keluar supaya tidak terbawa ke akun lain di tab yang sama); `Laporan.tsx` tanpa bagian export .db dan baris boleh turun di HP (`flexWrap`, isi `flex: 1 1 320px`).

## Log

### 25 Nov 2026 (Claude): T10a-T10d

- Jawaban Fai: antislop "setelah selesai"; urutan b, c, d sekaligus di sesi ini, commit per halaman. T10a ditutup tanpa kode (lihat Temuan).
- **T10b Segmentasi** (`0f902b4`): salin `Segmentasi.tsx`, `SegmentConditionRow.tsx`, `segmentEngine.ts`, `segmentTemplates.ts` dari FT CS 1.0.51; `exportDb.ts` web hanya berisi `slugify`. Endpoint `CsSegmentController` (`/api/cs/segments/{counts,customers,preview,options}`, `/api/cs/saved-segments`), mesin kondisi PHP `app/Cs/SegmentSql.php` (semua 24 field desktop), migrasi `2026_11_25_000002_create_cs_saved_segments`. 8 test (`CsSegmentApiTest`).
- **T10c Analisis Produk** dan **T10d Laporan** (`e662715`): `CsProductController` (`/api/cs/products/orders`), `ScheduleController::completion`, `TrackerController::index` menerima `date_from`/`date_to` (mode satu tanggal tetap), `TodoController` filter `deadline_from`/`deadline_to`. 4 test (`CsLaporanApiTest`).
- Waktu di verify (CS terbesar, H Euis Devina, 14.195 pelanggan): ringkasan segmen 0,16 dtk, drilldown 0,10, pilihan kondisi 0,17, preview tanpa kondisi 0,20, preview terberat (`closing_status`, `blasted_no_order_window`) 1,3 dtk; order Analisis Produk semua waktu 0,12 dtk (1,8 MB).
- Paritas: DB desktop CS Indah (`~/Downloads/Data-Code/fairtrack_cs_indah_20260727.db`) berisi 2.744 nomor pelanggan; web dengan `CsScope` untuk "CS Indah" sampai jam data yang sama memberi 2.744 nomor, irisan 2.744 (sama persis). Angka RFM tidak dibandingkan: DB desktop itu data Juli.
- Uji browser verify (akun `t10cs` dibuat lalu dihapus): Segmentasi (kartu, drilldown 50 baris, builder, simpan, load, export xlsx), Analisis Produk (4 tab), Laporan (6 jenis, export xlsx); 375 px tanpa scroll samping di ketiga halaman; tanpa error halaman. Skrip: scratchpad sesi `t10/seg.cjs`, `t10/lap.cjs`.
- `tsc` bersih, build lulus, `php artisan test` 234 lulus, unit test frontend lulus.

Lanjut dari: F3 (migrasi `cs_saved_segments` dan index T13 di DB utama, izin Fai); audit antislop T10 (mode "setelah") kalau Fai mau.
