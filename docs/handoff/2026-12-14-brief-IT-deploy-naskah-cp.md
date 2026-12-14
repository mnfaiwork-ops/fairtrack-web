---
type: handoff
tags: [fairtrack-web, deploy, brief-it]
date: 2026-12-14
---

# FairTrack Web: brief deploy naskah CP1 dan CP2 (T16)

Kepada: Tim IT (agent server produksi `ft.sinergisuperapp.com`)
Dari: Fai
Tanggal: 14 Desember 2026
Repo: `mnfaiwork-ops/fairtrack-web`, branch `master`
Acuan: `deploy/DEPLOY-AGENT.md`. Semua aturan di sana tetap berlaku.

Jalankan brief ini setelah brief `2026-12-14-brief-IT-deploy-semua-perubahan-11-14-des.md` selesai. Bedanya dengan brief itu: deploy ini membawa **satu migrasi baru**.

## A. Posisi server dan target

- Posisi yang diharapkan sebelum deploy: `da1af15` (merge PR #1 `feat/mcp-record-cs-work`, hasil brief 11 sampai 14 Desember).
- Target: HEAD `origin/master` setelah PR `feat/naskah-cp` di-merge Fai.

Commit yang masuk:

```
83ea37b feat(cs): naskah WA CP1 dan CP2 di Onboarding dan Follow Up (T16)
```

ditambah commit brief ini dan merge commit PR-nya.

## B. Isi perubahan

1. CS di halaman Onboarding dan Follow Up, tab CP1 (Day 0) dan CP2 (Day 15): klik baris membuka panel naskah WA di kanan. Di HP, kartu punya tombol "Buka naskah CPx" yang membuka lembar bawah. Penanda `[nama]`, `[produk]`, `[resi]`, `[cs]` terisi dari data order. Tandai selesai menyimpan kode naskah yang terakhir disalin ke kolom `script_code`.
2. Lead: halaman baru Naskah CP (`/#/naskah-cp`) untuk mengubah naskah dan melihat efektivitas tiap naskah.
3. Endpoint baru: `GET /api/schedules/{table}/scripts`, `GET` dan `PUT /api/lead/cp-scripts`, `GET /api/lead/cp-scripts/effectiveness`. `POST /api/schedules/{table}/done` menerima field opsional `script_codes`; klien lama yang tidak mengirimnya tetap jalan.
4. Tool MCP tulis `manage_cp_scripts` (izin `mcp:todo`). Jumlah tool MCP naik dari 30 ke **31**.

Migrasi baru `2026_12_14_000001_create_cp_scripts_table`:
- membuat tabel `cp_scripts` dan mengisi 9 naskah contoh (`insertOrIgnore`, aman kalau terjalan ulang);
- menambah kolom `script_code varchar(20) NULL` di `onboarding` dan `follow_ups`. Kolom nullable tanpa default, jadi tidak menulis ulang baris yang ada.

Tidak ada perubahan `composer.json`, `composer.lock`, `package.json`, `package-lock.json`, atau `.env`. Frontend berubah, jadi build ulang wajib.

## C. Aturan wajib

1. Jangan mencetak atau menyalin isi `.env`, password DB, token MCP, atau API key.
2. Jangan menjalankan `migrate:fresh`, `migrate:reset`, `migrate:rollback`, `db:wipe`, `DROP`, atau `TRUNCATE`. Satu-satunya perintah migrasi yang boleh adalah `php artisan migrate --force` di langkah 2.
3. Jangan commit atau push dari server.
4. Jalankan git, artisan, dan npm sebagai user aplikasi **`sinergi`**. FPM yang di-reload: **`php8.5-fpm`**.
5. Jangan memanggil `manage_cp_scripts` atau tool MCP tulis lain dengan `apply=true`.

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
- `PREV` adalah `da1af15`. Kalau masih di `6bcabf6`, `a0ae6e3`, atau `a9f9b1a`, jalankan dulu brief 11 sampai 14 Desember, lalu kembali ke sini. Kalau lain lagi, berhenti dan laporkan `git log -5 --oneline`.
- `git status --short` kosong.
- Commit yang masuk hanya `83ea37b`, commit brief ini, dan merge commit PR `feat/naskah-cp`. Kalau ada commit lain, berhenti dan laporkan.

```bash
run "git pull --ff-only origin master"
run "git log -5 --oneline"
```

Cek: pull tanpa konflik dan `83ea37b` ada di output.

### 2. Migrasi

```bash
run "php artisan migrate:status | grep -i pending"
```

Cek: hanya satu baris pending, `2026_12_14_000001_create_cp_scripts_table`. Kalau ada migrasi pending lain, jangan migrasi; berhenti dan laporkan.

```bash
run "php artisan migrate --force"
run "php artisan migrate:status | grep -ci pending"    # harus 0
```

### 3. Build frontend

```bash
run "cd frontend && npm ci"
run "cd frontend && npx tsc --noEmit -p ."     # harus tanpa error; kalau gagal, JANGAN build, laporkan
run "cd frontend && npm run build"
```

Cek: `tsc` dan build exit 0, `public/app/index.html` bertanggal hari ini. Peringatan chunk > 500 kB itu biasa.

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
run "php artisan tinker --execute 'echo DB::table(\"cp_scripts\")->count();'"
run "php artisan route:list --path=api/lead/cp-scripts | grep -c cp-scripts"
curl -s -o /dev/null -w '%{http_code}\n' -H 'Accept: application/json' "$D/api/lead/cp-scripts"
curl -sL -o /dev/null -w '%{http_code}\n' "$D/"
grep -c '\.ERROR' "$APP_DIR/storage/logs/laravel.log"
```

| Cek | Target |
|---|---|
| HEAD | sama dengan `origin/master` (merge PR `feat/naskah-cp`) |
| Jumlah tool MCP | `31` |
| Baris `cp_scripts` | `9` |
| Route `api/lead/cp-scripts` | `3` |
| `/api/lead/cp-scripts` tanpa login | `401` |
| Halaman utama | `200` |
| `.ERROR` di `laravel.log` | sama dengan angka di langkah 1 |

Kalau `.ERROR` bertambah, tampilkan 5 baris error terakhir tanpa isi rahasia: `grep '\.ERROR' "$APP_DIR/storage/logs/laravel.log" | tail -5 | cut -c1-300`.

## F. Rollback (hanya kalau situs error karena kode)

Kembalikan kode dan build saja. Tabel `cp_scripts` dan kolom `script_code` biarkan di tempatnya: kode lama tidak membacanya, dan rollback migrasi butuh izin tertulis Fai.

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
3. Output `migrate --force` dan hasil langkah 3 dan 4: berhasil, atau output error tanpa rahasia.
4. Tabel smoke check bagian E dengan kolom hasil.
5. Jumlah `.ERROR` sebelum dan sesudah deploy, plus error baru kalau ada.

Uji akhir dilakukan Fai: panel naskah di tab CP1 dan CP2 (desktop dan HP), halaman Naskah CP, dan `manage_cp_scripts` lewat pratinjau.
