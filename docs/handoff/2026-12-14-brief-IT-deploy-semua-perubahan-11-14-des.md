---
type: handoff
tags: [fairtrack-web, deploy, brief-it]
date: 2026-12-14
---

# FairTrack Web: brief deploy semua perubahan 11–14 Desember (sampai `0cc8028`)

**Kepada:** Tim IT (agent server produksi `ft.sinergisuperapp.com`)
**Dari:** Fai
**Tanggal:** 14 Desember 2026
**Repo:** `mnfaiwork-ops/fairtrack-web`, branch `master`
**Acuan:** `deploy/DEPLOY-AGENT.md`. Semua aturan di sana tetap berlaku.

Brief ini **menggantikan** brief pagi tadi (`2026-12-14-brief-IT-deploy-semua-perubahan-11-13-des.md`) dan mencakup brief 11 Desember. Cukup jalankan brief ini. Kalau brief pagi sudah sempat dijalankan (server di `a9f9b1a`), langkahnya sama dan yang naik hanya tool MCP `record_cs_work` plus merge commit-nya.

## A. Posisi server dan target

- Deploy terakhir yang dilaporkan: `6bcabf6` (11 Desember 15:25–15:32).
- Target: **HEAD `origin/master`**, yaitu merge commit PR `feat/mcp-record-cs-work` yang berisi `0cc8028` dan commit brief ini. Semua commit sudah ada di `origin/master`.

Commit yang masuk:

```
0cc8028 feat(mcp): record_cs_work untuk catat kerja CS di luar FT (CP dan To Do)
--- batas brief pagi 14 Desember (a9f9b1a) ---
a9f9b1a feat(lead): ROAS Blast gabungan Everpro + Kirimdev di Dashboard (Beta)
e1e6b80 feat(mcp): manage_broadcast_lists untuk upload dan edit list broadcast
91713ec feat(mcp): saran dan tandai Dead Customer massal dari 8+ broadcast tidak dibaca
81ad7f9 feat(follow-up): tab Jatuh Tempo Siklus, kolom Segmen dan CP Terakhir di Follow Up Bulanan CS dan Lead
--- batas brief 11 Desember (a0ae6e3) ---
a0ae6e3 docs(handoff): brief IT ditambah entri manual Daily Report terhubung ke CP
8af04b4 feat(cs): entri manual Daily Report otomatis jadi tanda CP jatuh tempo, plus MCP link_manual_tracker_entries untuk data lama
f1cadfa docs(handoff): brief IT deadline per CS, move_schedule_marks, dan tanggal Terkirim
4bf6cf1 feat(mcp): move_schedule_marks untuk pindah atau batalkan tanda CP yang salah tahap
2dcede1 feat(mcp): set_deadline per CS lewat todo_ids, CS melihat deadline To Do-nya
9ca6ed6 fix(cs): tombol Terkirim di HP tampilkan tanggal kalau bukan hari ini
```

## B. Isi perubahan

Dari brief 11 Desember (masuk kalau server masih di `6bcabf6`):

1. Tombol Terkirim di To Do CS (HP) menampilkan tanggal kalau tandanya bukan hari ini, misalnya "Terkirim 9 Des 15:50" (`9ca6ed6`).
2. MCP `manage_todo_program` action `set_deadline` menerima `todo_ids`, jadi deadline bisa diubah untuk satu atau beberapa CS saja. CS melihat deadline To Do-nya (`2dcede1`).
3. Tool MCP baru `move_schedule_marks` untuk memindahkan atau membatalkan tanda CP Onboarding/Follow Up yang salah tahap (`4bf6cf1`).
4. Entri manual Daily Report untuk customer yang punya CP jatuh tempo otomatis jadi tanda CP itu, plus tool MCP `link_manual_tracker_entries` untuk merapikan entri lama (`8af04b4`).

Baru, 11–13 Desember:

5. Follow Up Bulanan CS dan Lead punya tab kedua, **Jatuh Tempo Siklus**: customer yang jatuh tempo beli ulang di bulan terpilih. Siklus dihitung dari rata-rata jarak hari beli tiap customer, atau 30 hari kalau baru sekali beli. Kedua tab juga menampilkan segmen RFM dan jumlah hari sejak CP terakhir. Endpoint Lead baru: `GET /api/lead/follow-up-bulanan/jatuh-tempo` dan `POST /api/lead/follow-up-bulanan/extra` (`81ad7f9`).
6. Tool MCP baca `get_dead_customer_suggestions` dan tool tulis `flag_dead_customers`. Sarannya berisi customer dengan 8 atau lebih broadcast Everpro/template Kirimdev berturut-turut tidak dibaca, tanpa order atau balasan sejak itu, dan tanpa order sah 60 hari (`91713ec`).
7. Tool MCP `manage_broadcast_lists` untuk melihat, menyimpan, mengubah, dan menghapus list broadcast. Logika simpan list dipindah ke `app/Lead/BroadcastListStore.php` dan dipakai juga oleh halaman Cek Broadcast di web, jadi simpan list dari web ikut lewat kode baru ini (`e1e6b80`).
8. Dashboard Lead punya kartu **ROAS Blast gabungan Everpro + Kirimdev (Beta)**. Perhitungannya di frontend dari data yang sudah ada (`a9f9b1a`).

Baru, 14 Desember:

9. Tool MCP tulis `record_cs_work` (scope `mcp:todo`) untuk mencatat kerja CS yang dikerjakan di sheet manual saat FT down 12 Desember. Menandai CP Onboarding/Follow Up selesai atau skip, dan mencatat Pesan terkirim serta hasil To Do atas nama CS dengan jam aslinya. Hanya kode PHP baru dan pendaftaran tool; tidak ada perubahan tabel atau frontend (`0cc8028`).

Tidak ada migrasi baru, dan tidak ada perubahan `composer.json`, `composer.lock`, `package.json`, `package-lock.json`, atau `.env`. Frontend berubah (commit 11–13 Desember), jadi build ulang wajib. Jumlah tool MCP naik dari 26 ke **30** (29 setelah brief pagi, +1 `record_cs_work`).

## C. Aturan wajib

1. Jangan mencetak atau menyalin isi `.env`, password DB, token MCP, atau API key.
2. Jangan menjalankan `migrate:fresh`, `migrate:reset`, `migrate:rollback`, `db:wipe`, `DROP`, atau `TRUNCATE`.
3. Jangan commit atau push dari server.
4. Jalankan git, artisan, dan npm sebagai user aplikasi deploy sebelumnya (laporan 11 Desember: **`sinergi`**). FPM yang di-reload: **`php8.5-fpm`**.
5. Jangan memanggil tool MCP tulis (`record_cs_work`, `flag_dead_customers`, `manage_broadcast_lists`, `move_schedule_marks`, `link_manual_tracker_entries`, `manage_todo_program`) dengan `apply=true`. Perubahan data dijalankan Fai lewat MCP setelah pratinjau disetujui.

## D. Langkah deploy (urut)

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=sinergi
run() { sudo -u "$APP_USER" -H bash -lc "cd $APP_DIR && $*"; }
```

### 1. Catat posisi sekarang dan tarik kode

```bash
PREV=$(sudo -u "$APP_USER" git -C "$APP_DIR" rev-parse --short HEAD); echo "PREV=$PREV"
grep -c '\.ERROR' "$APP_DIR/storage/logs/laravel.log"      # catat untuk dibandingkan setelah deploy
run "git status --short"
run "git fetch origin && git log --oneline HEAD..origin/master"
```

Cek:
- `PREV` adalah `6bcabf6`, `a0ae6e3`, atau `a9f9b1a`. Kalau lain, berhenti dan laporkan output `git log -5 --oneline`.
- `git status --short` kosong.
- Commit yang akan masuk hanya commit di bagian A, commit brief ini, dan merge commit PR-nya. Kalau ada commit lain, berhenti dan laporkan.

```bash
run "git pull --ff-only origin master"
run "git log -5 --oneline"
```

Cek: pull tanpa konflik, HEAD sama dengan `git rev-parse --short origin/master`, dan `0cc8028` ada di `git log -5 --oneline`.

### 2. Migrasi (hanya cek)

```bash
run "php artisan migrate:status | grep -ci pending"    # harus 0
```

Kalau angkanya bukan 0, jangan migrasi. Berhenti dan laporkan nama migrasi yang pending.

### 3. Build frontend

```bash
run "cd frontend && npm ci"
run "cd frontend && npx tsc --noEmit -p ."     # harus tanpa error; kalau gagal, JANGAN build, laporkan
run "cd frontend && npm run build"
```

Cek: `tsc` dan build exit 0. `public/app/index.html` bertanggal hari ini. Peringatan chunk > 500 kB itu biasa, bukan error.

### 4. Segarkan cache dan reload

```bash
run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
sudo systemctl reload php8.5-fpm
```

## E. Smoke check (baca saja)

```bash
D=https://ft.sinergisuperapp.com
run "git rev-parse --short HEAD"
run "php artisan tinker --execute 'echo count((new ReflectionClass(App\\Mcp\\Servers\\FairTrackServer::class))->getDefaultProperties()[\"tools\"]);'"
run "php artisan route:list --path=api/lead/follow-up-bulanan | grep -cE 'jatuh-tempo|extra'"
curl -s -o /dev/null -w '%{http_code}\n' -H 'Accept: application/json' "$D/api/lead/follow-up-bulanan/jatuh-tempo"
curl -sL -o /dev/null -w '%{http_code}\n' "$D/"
grep -c '\.ERROR' "$APP_DIR/storage/logs/laravel.log"
```

| Cek | Target |
|---|---|
| HEAD | sama dengan `origin/master` (merge PR `feat/mcp-record-cs-work`) |
| Jumlah tool MCP | `30` |
| Route Follow Up Bulanan baru | `2` |
| `/api/lead/follow-up-bulanan/jatuh-tempo` tanpa login | `401` |
| Halaman utama | `200` |
| `.ERROR` di `laravel.log` | sama dengan angka di langkah 1, tidak bertambah |

Kalau `.ERROR` bertambah, tampilkan 5 baris error terakhir tanpa isi rahasia: `grep '\.ERROR' "$APP_DIR/storage/logs/laravel.log" | tail -5 | cut -c1-300`.

## F. Rollback (hanya kalau situs error karena kode)

Tidak ada migrasi, jadi rollback cukup kode dan build:

```bash
run "git checkout $PREV"
run "cd frontend && npm ci && npm run build"
run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
sudo systemctl reload php8.5-fpm
```

Setelah masalah beres: `run "git checkout master"`.

## G. Laporan ke Fai

1. `PREV` dan HEAD setelah deploy.
2. Daftar commit yang masuk (output langkah 1).
3. Hasil tiap langkah 1–4: berhasil, atau output error tanpa rahasia.
4. Tabel smoke check bagian E dengan kolom hasil.
5. Jumlah `.ERROR` sebelum dan sesudah deploy, plus error baru kalau ada.

Uji akhir dilakukan Fai, bukan IT: tab Jatuh Tempo Siklus di Follow Up Bulanan, kartu ROAS Blast gabungan di Dashboard, dan tool MCP baru (termasuk `record_cs_work`) lewat pratinjau.
