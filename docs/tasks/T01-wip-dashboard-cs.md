# T01: Selesaikan WIP Dashboard CS, Achievement CS, Tampilan Tabel

Commit WIP `4b3e705`. Keputusan Fai 5 Nov: ketiga fitur masuk sebelum uji paralel. UI disalin dari FT CS 1.0.45 (`~/ClaudeCode/ProjectInternal/fairtrack-cs/src`), hanya data lewat endpoint `/api/cs/dashboard/*` dan `/api/cs/achievements*`.

## Langkah

1. Perbaiki `tsc` (`cd frontend && npx tsc --noEmit -p .`). Error per 10 Nov:
   - `src/cs/CsShell.tsx`: import `BarChart2` dan `Settings` dari `lucide-react`; pasang `<AchievementCelebration />` di shell.
   - `src/cs/components/CltvCard.tsx`: ganti `getCohortTrend` + `getDataQuality` dengan satu panggilan `getCltvCard(brand)` (`src/cs/lib/dashboardQueries.ts:253`, balikan `{ trend, quality }`). Buang state `version` dan `running` (hitung ulang CLTV jalan di server).
   - Ulangi `tsc` sampai bersih. Error baru di file lain kemungkinan muncul.
2. Panggil `checkAchievements()` (`src/cs/lib/achievements.ts:111`) setelah tandai selesai berhasil, sama seperti desktop, di:
   - `src/cs/pages/ScheduleListPage.tsx`
   - `src/cs/pages/DailyTracker.tsx`
   - `src/cs/components/WinbackTab.tsx`
   - `src/cs/pages/Cltv.tsx`
   Cek posisi panggilan di file desktop yang sama dengan `grep -rn checkAchievements` di repo CS.
3. Test API baru `tests/Feature/CsDashboardApiTest.php` dan `tests/Feature/CsAchievementApiTest.php`. Contoh pola: `tests/Feature/WinbackCltvApiTest.php`. Minimal: role cs dapat 200 dan hanya data miliknya; admin ditolak atau sesuai route; simpan achievement tidak dobel (indeks dari migrasi `2026_11_05_000001`).
4. `php artisan test` hijau.
5. `cd frontend && npm run build` lulus.

## Selesai kalau

- `tsc` bersih, build lulus, semua test PHP hijau.
- Belum ada migrasi di DB utama, belum ada push.

## Di luar kartu

- Uji browser dan bandingkan angka: T02.
- Antislop: T09.
- Follow Up EverPro di hitungan Achievement: T10.

## Temuan

- Teks kosong kartu CLTV dan halaman CLTV masih berbunyi "Import file warehouse dulu" (salinan desktop). Di web tidak ada import file warehouse. Kandidat T09.
- `phpunit.xml` berisi password DB contoh (`ganti-ini`), jadi `php artisan test` polos gagal konek. Test dijalankan dengan password dari `.env` lewat environment (perintah di Log). Perlu dicatat di `CLAUDE.md` atau dibuat `.env.testing`.
- `running` dan `version` di `src/cs/pages/Cltv.tsx` masih konstanta mati (`false`, `0`). Tidak mengganggu, bisa dibuang saat T09.
- `frontend/package.json` sempat milik root, sudah dikembalikan ke `crm-sinergi`.

## Log

### 2026-11-10 (selesai)

- `tsc` bersih: `CsShell.tsx` (import `BarChart2`, `Settings`, pasang `<AchievementCelebration />` di antara `</aside>` dan `<main>` seperti desktop), `CltvCard.tsx` (satu panggilan `getCltvCard(brand)`, state `running`/`version` dibuang).
- `checkAchievements()` dipanggil di posisi yang sama dengan FT CS 1.0.45: `ScheduleListPage.tsx` (setelah `load()`), `DailyTracker.tsx` (`handleAdd`), `WinbackTab.tsx`, `Cltv.tsx` (setelah tandai selesai).
- Test baru: `tests/Feature/CsDashboardApiTest.php` (10 test), `tests/Feature/CsAchievementApiTest.php` (6 test). Admin lolos `role:cs` tetapi angkanya dibatasi ke namanya sendiri; badge tidak dobel karena primary key `(cs_name, day, code)`.
- Uji: `tsc` bersih, `npm run build` lulus, `php artisan test` 199 lulus (832 assertion), naik dari 183.
- Perintah test (password tidak tercetak):
  `PW=$(grep '^DB_PASSWORD=' .env | cut -d= -f2-); sudo -u crm-sinergi env DB_DATABASE=fairtrack_web_test DB_PASSWORD="$PW" php artisan test`
- Belum: migrasi `2026_11_05_000001` di verify dan uji browser (T02). Belum commit, belum push. Branch `kartu/T01-wip-dashboard-cs`.
