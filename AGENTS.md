# FairTrack Web (FTWeb): panduan untuk agent

Gabungan FairTrack Lead + FairTrack CS (desktop Tauri) jadi satu web app. Laravel 12 + PostgreSQL di root, SPA React 19 + Vite di `frontend/`, hasil build di `public/app`. Remote: `mnfaiwork-ops/fairtrack-web`, branch `master`.

Apa produknya dan aturan bisnisnya: `PRODUCT.md`. Daftar kerja: `docs/tasks/README.md` (aturan sesi dan cara memanggil). Log per sesi: `docs/tasks/PROGRESS.md`.

File ini berlaku untuk semua agent (Claude Code, Codex, Cursor). `CLAUDE.md` hanya merujuk ke sini dan menambah hal khusus Claude.

## Perintah

| Tujuan | Perintah |
|---|---|
| Cek tipe frontend | `cd frontend && npx tsc --noEmit -p .` |
| Build SPA ke `public/app` | `cd frontend && npm run build` (jalankan `tsc` dulu, jangan build kalau gagal) |
| Test PHP | `php artisan test` (183+ test, semua harus hijau) |
| Migrasi DB verify | `env DB_DATABASE=fairtrack_web_verify php artisan migrate --force` |
| Server verify | `sudo -u crm-sinergi env DB_DATABASE=fairtrack_web_verify php artisan serve --host=127.0.0.1 --port=8011` |
| Matikan server verify | `pkill -f '[a]rtisan serve --host=127.0.0.1 --port=8011'` |

Cron: `* * * * * php artisan schedule:run` di PC kantor (sync Soscom 30 menit, `fairtrack:derived-refresh` 02:00, `fairtrack:derived-run-requested` tiap menit, `fairtrack:push-notify` tiap menit).

`fairtrack:derived-refresh` menghitung `rfm,cltv,btyd,funnel`. Bagian `funnel` mengisi tabel `funnel_gate_rows` untuk halaman Corong Drop-off. Hitung sendiri di verify: `php artisan fairtrack:derived-refresh --only=funnel` (opsional `--today=YYYY-MM-DD` untuk mengunci tanggal).

## Akses VPS produksi

Alamat SSH disimpan di `~/.config/ftweb/vps.env` (izin 600, di luar repo; template `deploy/vps.env.example`). Login memakai SSH key, tanpa password di file. Pasang sekali dengan `deploy/vps-setup.sh <ip> <path-key> [user] [port]`, lalu pakai `deploy/vps.sh cek|ssh|run '<cmd>'`. Agent tidak mencetak isi file itu. Di server, ikuti `deploy/DEPLOY-AGENT.md`.

## Aturan DB

Agent yang men-deploy di server produksi (`ft.sinergisuperapp.com`): ikuti `deploy/DEPLOY-AGENT.md`. Aturan di bawah berlaku untuk PC kantor developer.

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

- Lead: `~/ClaudeCode/ProjectInternal/fairtrack-lead` (tag `vX.Y.Z`). Web sudah sinkron sampai 1.23.0.
- CS: `~/ClaudeCode/ProjectInternal/fairtrack-cs` (tag `v1.0.N`). Web sudah sinkron sampai 1.0.52.
- Keputusan Fai 3 Nov: kejar paritas tiap rilis desktop. Cara: `git diff vLAMA vBARU -- src/` lalu `git apply --3way` ke `frontend/` (Lead) atau `frontend/src/cs/` (CS). `App.tsx` tetap versi web.
- Tata letak layar sempit halaman Lead (Dashboard, Monitor CS, Pelanggan, Laporan, CustomerDrawer, `lib/useNarrow.ts`) sudah di master desktop (merge `web-hp-layout`, 27 Nov, setelah tag v1.24.0). Saat sinkron rilis desktop berikutnya, pastikan perubahan itu tidak hilang.
- Bagian desktop yang tidak dibawa: import file warehouse, `importCsDb`, `dbMerge`, `leadTransfer`, backup WAL, reset brand / reset semua.
- Fitur khusus web (tidak ada di desktop, jangan tertimpa saat sinkron):
  - Corong Drop-off (`/corong-drop-off`, spec `docs/superpowers/specs/2026-12-04-corong-drop-off-design.md`).
  - Retur Harian per CS di tab Analitik Return Alert: `components/ReturnDailyPerCs.tsx`, `lib/returnDailyPerCs.ts`, endpoint `/api/lead/return-daily-per-cs` (`app/Lead/ReturnDailyPerCs.php`). Di `pages/ReturnAlert.tsx` ada satu import dan satu baris `<ReturnDailyPerCs …/>` bertanda "khusus web": pasang lagi kalau sinkron desktop menimpanya. Spec `docs/superpowers/specs/2026-12-05-retur-harian-per-cs-design.md`.
  - Notifikasi browser (Web Push): `components/PushPermission.tsx`, `lib/webPush.ts`, handler `push` dan `notificationclick` di `frontend/public/sw.js`, endpoint `/api/push/...`, isi lonceng di `app/Support/NotificationFeed.php`. Di `components/NotificationCenter.tsx` ada import dan dua komponen bertanda `// khusus web`.
  - To Do Program (CS) dan To Do Control Room (Lead) (kartu `docs/tasks/T14-todo-program.md`, `docs/tasks/T15-todo-multi-program.md`): `cs/pages/ProgramTodo.tsx`, `cs/pages/ProgramTodoHub.tsx` (hub daftar program saat URL tanpa `?program=`), `cs/lib/programTodo.ts`, `pages/TodoControlRoom.tsx`, `pages/BuatProgram.tsx`, `lib/todoProgram.ts`, endpoint `/api/todo-programs/...` (termasuk `/api/todo-programs/history` dan `/api/todo-programs/insights`) dan `/api/lead/todo-programs/...`. Di `cs/CsShell.tsx` dan `components/AppShell.tsx` ada menu dan route bertanda `// khusus web`.
  - Follow Up Bulanan: tab Jatuh Tempo Siklus, kolom Segmen, dan kolom CP Terakhir, di CS dan Lead. File: `lib/followUpBulananExtra.tsx` dan `app/FollowUp/FollowUpBulananExtra.php`. Endpoint: mode `jatuh_tempo` di `/api/cs/follow-up-bulanan`, `GET /api/lead/follow-up-bulanan/jatuh-tempo`, dan `POST /api/lead/follow-up-bulanan/extra` (`LeadFollowUpBulananController`). Siklus customer = rata-rata jarak hari beli, default 30 hari untuk yang baru 1x beli. `pages/FollowUpBulanan.tsx` dan `cs/pages/FollowUpBulanan.tsx` mengimpor `followUpBulananExtra` (baris bertanda `// khusus web`). Kalau sinkron desktop menimpa kedua halaman itu, pasang lagi tab, kolom, dan export tambahannya.
  - ROAS Blast gabungan Everpro + Kirimdev (label Beta) di Dashboard Lead: `lib/roasCombined.ts`, `lib/roasCombinedMath.ts` (+ test). Order complete dihitung ke blast terakhir dari kedua channel dalam 14 hari, satu kali per order; biaya per brand, Amura dan Reglow tidak dijumlah. Di `pages/Dashboard.tsx` baris impor, state `roas`, panggilan hitung, Biaya Blast, ROAS, peringatan Kirimdev, dan `StatLine` (prop `badge`) bertanda `// khusus web`; `roasEngine.ts` dan `kirimdevQueries.ts` hanya diberi `export` tambahan. Kalau sinkron desktop menimpa Dashboard, pasang lagi. Spec `docs/superpowers/specs/2026-12-13-broadcast-list-mcp-dan-roas-gabungan-design.md`.
  - Naskah CP1/CP2 Onboarding dan Follow Up (kartu `docs/tasks/T16-naskah-cp.md`): tabel `cp_scripts` dan kolom `script_code` di `onboarding` dan `follow_ups` (migrasi `2026_12_14_000001`), `app/Cs/CpScripts.php`, `LeadCpScriptController`, tool MCP `manage_cp_scripts`, endpoint `GET /api/schedules/{table}/scripts`, `GET|PUT /api/lead/cp-scripts`, `GET /api/lead/cp-scripts/effectiveness`, dan field `script_codes` di `POST /api/schedules/{table}/done`. Frontend: `cs/lib/cpScripts.ts`, `cs/components/CpScriptPanel.tsx`, `pages/NaskahCp.tsx`. Di `cs/pages/ScheduleListPage.tsx`, `cs/components/OnboardingTable.tsx`, `cs/components/mobile/ScheduleCardsMobile.tsx`, `cs/components/MarkDoneDialog.tsx`, `cs/lib/scheduleQueries.ts`, `components/AppShell.tsx`, dan `index.css` ada bagian bertanda `khusus web (T16)`. Kalau sinkron desktop menimpa file itu, pasang lagi.

## Paritas Lead

Rekam query halaman desktop dengan `frontend/scripts/parity/capture.mjs`, replay ke server verify, bandingkan. Beda urutan nilai kembar dicek dengan `scripts/parity/multiset.ts`. Selisih lama yang sudah diterima: `cs_db_imports`, Everpro dobel, jam satu digit di desktop (`8:05:27` vs `08:05:27`). NULL di ORDER BY beda antara SQLite dan Postgres, perbaiki per query.

## Commit

Bahasa Indonesia, format `feat(cs): ...` / `fix(lead): ...`. Commit hanya kalau diminta. Jangan push tanpa diminta.

## Test

- `phpunit.xml` memuat password DB contoh, jadi `php artisan test` polos gagal konek. Jalankan dengan password dari `.env` lewat environment (nilainya tidak tercetak):
  `PW=$(grep '^DB_PASSWORD=' .env | cut -d= -f2-); env DB_DATABASE=fairtrack_web_test DB_PASSWORD="$PW" php artisan test`
- Test PHP memakai DB `fairtrack_web_test` (`RefreshDatabase`). Migrasi berisi seed (target November 2026, harga RG-PG-20), jadi test jangan memakai bulan atau SKU itu sebagai data kosong.
- Unit test frontend (`frontend/src/**/*.test.mjs`): `cd frontend && npx tsx --test <file>`. Node sistem tidak punya dukungan TypeScript bawaan, jadi perintah `node --experimental-strip-types` di kepala file tidak jalan.
- Uji browser: Playwright dari cache npx (`~/.npm/_npx/*/node_modules/playwright`), server verify port 8011.

## Proses latar

- Queue `database`. Worker dijalankan scheduler tiap menit (`queue:work --stop-when-empty --max-time=50`). Dipakai callback Everpro dan tombol sinkron Kirimdev.
- `fairtrack:push-notify` tiap menit: kirim notifikasi browser (Web Push) untuk item lonceng yang baru, satu kali per kejadian (`push_deliveries`). Diam kalau `WEBPUSH_PUBLIC_KEY`/`WEBPUSH_PRIVATE_KEY` kosong. Buat kunci sekali per server: `php artisan fairtrack:webpush-keys` (menulis ke `.env`, kunci privat tidak dicetak). Jangan ganti kunci kalau sudah ada pelanggan: semua langganan lama jadi tidak berlaku.
- `fairtrack:kirimdev-sync` tiap 15 menit. Brand tanpa `KIRIMDEV_KEY_*` dilewati.
- Hitung ulang yang diminta dari web (RFM, CLTV, BTYD, duplikasi) masuk cache dan dikerjakan `fairtrack:derived-run-requested` tiap menit. Di verify tidak ada cron: jalankan command itu sendiri setelah menekan tombolnya.

## File milik siapa

Sesi agent sering jalan sebagai root. File baru dan isi `.git` harus tetap milik `crm-sinergi` (jalankan git sebagai user itu, atau `chown` setelahnya).
