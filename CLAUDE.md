# FairTrack Web (FTWeb)

Gabungan FairTrack Lead + FairTrack CS (desktop Tauri) jadi satu web app. Laravel 12 + PostgreSQL di root, SPA React 19 + Vite di `frontend/`, hasil build di `public/app`. Remote: `mnfaiwork-ops/fairtrack-web`, branch `master`.

Daftar kerja: `docs/tasks/README.md` (aturan sesi + cara memanggil). Log per sesi: `docs/tasks/PROGRESS.md`. Kerjakan satu kartu per sesi. Baca kartunya dulu, lalu hanya file yang disebut kartu. Di akhir sesi isi PROGRESS, bagian Log kartu, dan status di README.

## Perintah

| Tujuan | Perintah |
|---|---|
| Cek tipe frontend | `cd frontend && npx tsc --noEmit -p .` |
| Build SPA ke `public/app` | `cd frontend && npm run build` (jalankan `tsc` dulu, jangan build kalau gagal) |
| Test PHP | `php artisan test` (183+ test, semua harus hijau) |
| Migrasi DB verify | `env DB_DATABASE=fairtrack_web_verify php artisan migrate --force` |
| Server verify | `sudo -u crm-sinergi env DB_DATABASE=fairtrack_web_verify php artisan serve --host=127.0.0.1 --port=8011` |
| Matikan server verify | `pkill -f '[a]rtisan serve --host=127.0.0.1 --port=8011'` |

Cron: `* * * * * php artisan schedule:run` di PC kantor (sync Soscom 30 menit, `fairtrack:derived-refresh` 02:00, `fairtrack:derived-run-requested` tiap menit).

## Aturan DB

- `fairtrack_web` = DB utama, dipakai tim. Jangan migrasi, tulis, atau jalankan command yang mengubah data di sini. Itu tugas Fai.
- `fairtrack_web_verify` = DB uji. Semua uji, migrasi baru, dan uji browser di sini.
- Akun uji di verify: buat lewat tinker (`User::updateOrCreate`), hapus setelah selesai. Cookie dari curl ditulis dengan awalan `#HttpOnly_`, buang awalan itu sebelum dipakai.
- API key (Kirimdev, Everpro, Soscom) hanya di `.env` server, dibaca lewat `config/services.php`. Jangan pakai awalan `VITE_` untuk key: ikut masuk bundle publik. Agent tidak mencetak atau menyalin nilai key. Daftar key: `docs/tasks/F1-isi-key.md`.
- Snapshot desktop untuk paritas: `~/.cache/fairtrack-web-etl/` (`lead-snapshot-*.db`).

## Arsitektur yang mengikat

- Halaman Lead (owner/admin): query BACA memakai SQL Lead apa adanya lewat `POST /api/lead/query` (role Postgres `fairtrack_lead_ro`, read-only). Dialek SQLite diterjemahkan di gateway + schema `sqlite_compat`. Query TULIS jadi endpoint Laravel.
- Akun CS tidak boleh memakai gateway SQL. CS memakai endpoint khusus, dibatasi `app/Cs/CsScope.php` ke barisnya sendiri.
- UI dan fitur = desktop apa adanya. Kode `frontend/src` (Lead) dan `frontend/src/cs` (CS) disalin dari repo desktop, hanya lapisan data yang diganti.
- Konkurensi: last-write-wins, `updated_by` per baris.
- Export dibuat di browser, batas 100 rb baris.

## Repo desktop (sumber paritas)

- Lead: `~/ClaudeCode/ProjectInternal/fairtrack-lead` (tag `vX.Y.Z`). Web sudah sinkron sampai 1.22.0.
- CS: `~/ClaudeCode/ProjectInternal/fairtrack-cs` (tag `v1.0.N`). Web sudah sinkron sampai 1.0.45.
- Keputusan Fai 3 Nov: kejar paritas tiap rilis desktop. Cara: `git diff vLAMA vBARU -- src/` lalu `git apply --3way` ke `frontend/` (Lead) atau `frontend/src/cs/` (CS). `App.tsx` tetap versi web.
- Bagian desktop yang tidak dibawa: import file warehouse, `importCsDb`, `dbMerge`, `leadTransfer`, backup WAL, reset brand / reset semua.

## Paritas Lead

Rekam query halaman desktop dengan `frontend/scripts/parity/capture.mjs`, replay ke server verify, bandingkan. Beda urutan nilai kembar dicek dengan `scripts/parity/multiset.ts`. Selisih lama yang sudah diterima: `cs_db_imports`, Everpro dobel, jam satu digit di desktop (`8:05:27` vs `08:05:27`). NULL di ORDER BY beda antara SQLite dan Postgres, perbaiki per query.

## Commit

Bahasa Indonesia, format `feat(cs): ...` / `fix(lead): ...`. Commit hanya kalau diminta. Jangan push tanpa diminta.

## Catatan kerja

Ledger panjang ada di vault (`14 Sinergi/FairTrack Web/2026-10-21 FairTrack Web - Ledger eksekusi Fase 1.md`). Jangan dibaca utuh. Cari bagian bertanggal yang disebut kartu. Setelah kartu selesai, tambah satu bagian pendek di ledger dan centang kartunya di `docs/tasks/README.md`.
