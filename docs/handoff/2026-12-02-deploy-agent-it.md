---
type: brief
tags: [fairtrack-web, deploy, it, migrasi-data]
date: 2026-12-02
---

# FairTrack Web: brief deploy rilis 2 Des (HP v2, Revamp UI, Repeat Health, Pengajuan, Segmentasi, Fix CLTV), redirect `/app/`, dan pindah data PC kantor

Untuk: agent IT yang bekerja di server produksi
Dari: Fai (pemilik aplikasi)
Tanggal: 2 Desember 2026
Server: Sinergi-Perpack `202.74.74.95`, domain `https://ft.sinergisuperapp.com`, folder `/var/www/fairtrack-web`
Repo: `mnfaiwork-ops/fairtrack-web`, branch `master`, target commit terbaru di `origin/master` (minimal `c9d5c14`)

Brief ini menggantikan "2026-11-30 FairTrack Web - Brief deploy HP v2 dan pindah data untuk agent IT" dan "2026-11-27 FairTrack Web - Brief deploy tampilan HP v2 untuk agent IT", yang keduanya belum dijalankan. Per rilis sebelumnya, produksi masih di `872071d` (`index-BozQIdvg.js`).

## 0. Isi pekerjaan

| Bagian | Isi | Kapan |
|---|---|---|
| A | Deploy rilis 2 Des (`872071d` ke `origin/master`): frontend + backend PHP + 1 migrasi baru (`pengajuans`) + reload `php-fpm` | sekarang |
| B | `/app/` dijawab 403 oleh nginx, ubah jadi redirect ke `/` | sekarang, bersama A |
| C | Pindah DB dari PC kantor ke produksi tanpa membuang callback Everpro yang sudah masuk | hanya pada jam yang Fai tulis, setelah Fai mengirim file dump dan `APP_KEY` |
| D | Bersih-bersih (cadangan `.env`, cluster PG 14, DB lama) | belum sekarang, tunggu izin Fai |

Kerjakan A dan B, kirim laporan, lalu berhenti. C dimulai hanya setelah Fai menulis jamnya.

## 1. Aturan

1. Jangan mencetak, menyalin, atau mengirim isi `.env`, `APP_KEY`, password DB, API key, atau isi file dump. File dump berisi data customer.
2. Jalankan `git`, `npm`, dan `php artisan` sebagai `$APP_USER` (`sinergi`), tidak sebagai root.
3. Jangan commit, push, atau mengubah kode di server.
4. Jangan menghapus `frontend/node_modules` (dipakai cron `fairtrack:derived-refresh`).
5. Jangan menjalankan `dropdb`, `migrate:fresh`, `migrate:reset`, atau `migrate:rollback` pada DB apa pun. Bagian C memakai rename, DB lama disimpan.
6. Kalau hasil satu langkah tidak sesuai yang tertulis, berhenti dan laporkan ke Fai. Jangan mencari jalan lain sendiri.

## 2. Variabel sesi

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=sinergi
WEB_USER=www-data
cd "$APP_DIR"
run() { sudo -u "$APP_USER" -H "$@"; }
D=https://ft.sinergisuperapp.com
```

## A. Deploy rilis 2 Desember 2026

Perubahan dari `872071d` sampai `c9d5c14` mencakup:
- **Tampilan HP v2 (Lead & CS)**: layout mobile di bawah 768 px, nav bar bawah akun CS, Daily Tracker HP, bar keranjang POS, warna segmen mode gelap, dan perbaikan 403 di `#/laporan` akun CS (`24bd825` – `39ce672`).
- **Forecast & Runrate**: perhitungan Forecast, Runrate, dan runrate MCP/API memakai hari kerja Senin–Sabtu (`6559451`).
- **Login, Dashboard & Shell Clean Linear**: prisma 3D interaktif halaman login (`7cb4ac6`), revamp Top Bar & Workspace Switcher Clean Linear untuk Desktop & Mobile — menghapus garis hijau 3px & border kaku (`b227edc`), serta visual Dashboard v1 dengan filter periode persisten `Bulan Ini | Bulan Lalu | 30 Hari Terakhir | Custom` (`ca92823`, `d48afc3`).
- **Redesign Halaman Segmentasi**: 4 KPI ringkasan eksekutif, bar komposisi Pelanggan vs Omzet (Pareto), 7 chip nilai penuh (Rp) per segmen, master tabel RFM + LTV + sub-tab Distribusi Frekuensi (`1x–6x+`), dan panel drilldown kontekstual (`d48afc3`).
- **Fix PostgreSQL di CLTV & Kirimdev**: perbaikan `GROUP BY median_gap_days` pada CLTV Pola Beli (`6e15e6d`) serta perbaikan agregasi boolean `AVG(...)`/`SUM(...)` pada CLTV Kualitas Customer (seluruh tab) dan Kirimdev Blast (`c9d5c14`).
- **Analisis Produk — Repeat Health (Lead/Admin)**: tab & grafik kesehatan repeat purchase per produk dengan batas Healthy ≥ 25% (`f0cd5fd`).
- **Pengajuan (CS ↔ Lead/Admin)**: form & dashboard pengajuan diskon/gratis ongkir & produk terlink ke customer & tanggal/order pembelian, filter periode/tanggal, rekap nilai disetujui vs tidak disetujui per kategori, badge pending di sidebar Lead (`4257b74`).

Tidak ada perubahan `composer.json`, `package.json`, atau `.env`, sehingga tidak perlu `composer install` atau `npm ci`. Namun **ada perubahan kode PHP + 1 migrasi tabel baru (`2026_12_02_000001_create_pengajuans_table`)**, sehingga wajib menjalankan `migrate --force`, `fairtrack:grant-lead-readonly`, cache Laravel, dan reload `php-fpm`.

### A1. Tarik kode

```bash
run git status --short                         # harus kosong; kalau ada isi, berhenti dan laporkan
PREV=$(run git rev-parse --short HEAD); echo "sebelum: $PREV"   # diharapkan 872071d
run git fetch origin
run git log --oneline HEAD..origin/master      # catat daftar commit yang masuk
run git pull --ff-only origin master
run git log --oneline -3                       # pastikan sudah mencakup c9d5c14
```

### A2. Build frontend

`public/app` tidak dilacak git, jadi wajib di-build di server.

```bash
cd "$APP_DIR/frontend"
run npx tsc --noEmit -p .                      # harus tanpa error; kalau gagal, jangan build, laporkan
run npm run build
cd "$APP_DIR"
grep -o 'assets/index-[^"]*\.js' public/app/index.html   # harus BUKAN index-BozQIdvg.js
grep -l 'm-ws-chip--static' public/app/assets/*.css      # keluar 1 file (CSS HP akun CS)
grep -l 'm-cards' public/app/assets/*.css                # keluar 1 file (kartu tabel HP v2)
find "$APP_DIR/public/app" "$APP_DIR/storage/logs" -user root 2>/dev/null | head   # harus kosong
```

### A3. Migrasi database dan hak role baca-saja

```bash
cd "$APP_DIR"
run php artisan migrate:status | tail -10      # pastikan 2026_12_02_000001_create_pengajuans_table berstatus Pending
run php artisan migrate --force
run php artisan fairtrack:grant-lead-readonly
run php artisan migrate:status | grep -ci pending        # harus 0
```

### A4. Cache Laravel dan reload `php-fpm`

```bash
cd "$APP_DIR"
run php artisan optimize:clear
run php artisan config:cache
run php artisan route:cache
run php artisan view:cache
FPM=$(grep -ohE 'php[0-9.]+-fpm' "$(grep -rls "root $APP_DIR/public" /etc/nginx/ | head -1)" | head -1)
echo "reload $FPM"; sudo systemctl reload "$FPM"
```

### A5. Rollback A (hanya kalau situs rusak setelah deploy)

```bash
cd "$APP_DIR"
run git checkout "$PREV"
(cd frontend && run npm run build)
run php artisan optimize:clear && run php artisan config:cache && run php artisan route:cache && run php artisan view:cache
sudo systemctl reload "$FPM"
```

Jangan jalankan `migrate:rollback` — tabel baru `pengajuans` tidak mengganggu kode versi sebelumnya. Laporkan ke Fai. Setelah masalah selesai, kembali dengan `run git checkout master`.

## B. Redirect `/app/` ke `/`

Penyebab 403: blok `location /` memakai `try_files $uri $uri/ ...`. Folder `public/app/` ada tetapi tidak punya `index.php`, jadi nginx menolak. Aplikasi dibuka dari `/` (manifest PWA juga `start_url: /`), sehingga `/app/` cukup diarahkan ke `/`.

Tambahkan satu baris di server block FairTrack, di atas `location /`:

```nginx
location = /app/ { return 301 /; }
```

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -s -o /dev/null -w '/app/: %{http_code} -> %{redirect_url}\n' "$D/app/"   # 301 -> https://ft.sinergisuperapp.com/
```

Jangan ubah blok `location` lain.

## Cek setelah A dan B

```bash
curl -s -o /dev/null -w 'halaman utama: %{http_code}\n' "$D/"                                    # 200
curl -s -o /dev/null -w 'health: %{http_code}\n' "$D/up"                                         # 200
curl -s -o /dev/null -w 'manifest: %{http_code} %{content_type}\n' "$D/app/manifest.webmanifest" # 200 application/manifest+json
curl -sI "$D/sw.js" | grep -i -E '^(HTTP|service-worker-allowed)'                                # 200 dan Service-Worker-Allowed: /
curl -s -o /dev/null -w 'api auth tanpa login: %{http_code}\n' "$D/api/auth/me"                  # 401
curl -s -o /dev/null -w 'api cs pengajuan: %{http_code}\n' "$D/api/cs/pengajuan"                 # 401
curl -s -o /dev/null -w 'api lead pengajuan: %{http_code}\n' "$D/api/lead/pengajuan"             # 401
curl -s "$D/" | grep -o 'assets/index-[^"]*\.js'                                                 # sama dengan hasil A2
tail -n 50 storage/logs/laravel-$(date +%F).log 2>/dev/null | grep -i -E 'error|exception' | tail -5
```

Laporan A dan B:

```
Deploy FairTrack Web rilis 2 Des <tanggal jam WIB>
- Commit: <PREV> -> <HEAD baru>
- git status sebelum pull: bersih / <daftar>
- tsc dan npm run build: OK / gagal (<error>)
- Bundle JS baru: <nama file>, CSS m-ws-chip--static dan m-cards: ada / tidak
- Migrasi pengajuans dan grant-lead-readonly: OK (pending 0) / gagal (<error>)
- Cache Laravel dan reload php-fpm (<versi>): OK / gagal (<error>)
- /app/: 301 ke / ya / tidak
- Cek URL (/, /up, manifest, sw.js, /api/auth/me, /api/cs/pengajuan, /api/lead/pengajuan): OK / <kendala>
- File milik root di public/app dan storage/logs: kosong / <daftar>
- Error baru di log: tidak ada / <ringkas>
```

## C. Pindah data dari PC kantor (tunggu jam dari Fai)

Sejak 27 Nov 14:24, callback Everpro masuk ke DB produksi dan tidak ada di PC kantor. Everpro tidak mengirim ulang callback yang hilang. Cara di `deploy/DEPLOY-AGENT.md` bagian 9 (`dropdb` lalu restore) akan membuang semua callback itu, jadi brief ini memakai cara lain:

1. Dump PC kantor di-restore ke DB baru `fairtrack_web_new` selagi produksi tetap jalan.
2. Nama DB ditukar dalam beberapa detik.
3. Callback dari DB lama disalin ke DB baru, lalu diproses ulang.

Callback yang datang selama beberapa detik penukaran bisa gagal. Selain itu tidak ada callback yang hilang.

### C0. Syarat sebelum mulai

- Fai sudah menulis jam mulai. Tim tidak input apa pun di PC kantor sejak dump dibuat.
- Dua file dari Fai sudah ada di server, izin 600, milik root:
  - `/tmp/fairtrack_web-pindah.dump` (dump `pg_dump -Fc` dari PC kantor, PostgreSQL 18.6, sekitar 1,2 GB sebelum kompresi)
  - `/tmp/fairtrack-appkey.env` (satu baris `APP_KEY=...` dari `.env` PC kantor)
- Data acuan PC kantor: ~372 rb+ order, ~14 akun, 0 baris `everpro_callbacks`. Angka di dump bisa sedikit lebih besar.

```bash
ls -l /tmp/fairtrack_web-pindah.dump /tmp/fairtrack-appkey.env    # keduanya -rw------- root
test "$(grep -c '^APP_KEY=base64:' /tmp/fairtrack-appkey.env)" = 1 && echo 'file APP_KEY OK'
sudo -u postgres pg_restore --version                                  # 18.x
sudo -u postgres pg_restore -l /tmp/fairtrack_web-pindah.dump >/dev/null && echo 'dump terbaca'
df -h /var/lib/postgresql /root /tmp                                   # sisa minimal 6 GB di partisi data PostgreSQL
```

### C1. Cadangkan DB produksi

```bash
sudo -u postgres pg_dump -Fc -d fairtrack_web | sudo tee /root/backup-sebelum-pindah-$(date +%F-%H%M).dump >/dev/null
sudo ls -lh /root/backup-sebelum-pindah-*.dump | tail -1
sudo -u postgres psql -d fairtrack_web -Atc "select count(*) from everpro_callbacks"   # catat angkanya untuk laporan
```

### C2. Restore ke DB baru (produksi tetap jalan)

```bash
sudo -u postgres createdb -O fairtrack fairtrack_web_new
sudo -u postgres pg_restore --no-owner --role=fairtrack -d fairtrack_web_new /tmp/fairtrack_web-pindah.dump
sudo -u postgres psql -d fairtrack_web_new -Atc "select (select count(*) from orders) as orders, (select count(*) from users) as akun, (select count(*) from everpro_callbacks) as callback"
```

Hasil yang benar: order sekitar 372 rb+, akun sekitar 14, callback 0. Peringatan `pg_restore` soal komentar extension boleh diabaikan. Error lain: berhenti dan laporkan.

### C3. Siapkan `APP_KEY` di `.env` (belum aktif)

`APP_KEY` produksi harus sama dengan PC kantor supaya data terenkripsi di dump tetap terbaca. Perubahan ini belum berlaku sampai `config:cache` di C5.

```bash
cd "$APP_DIR"
sudo cp -p .env .env.bak-pindah-$(date +%F-%H%M)
NEW=$(grep '^APP_KEY=' /tmp/fairtrack-appkey.env)
sudo awk -v line="$NEW" '/^APP_KEY=/{if(!d){print line; d=1}; next} {print} END{if(!d) print line}' .env | sudo tee .env.tmp >/dev/null
sudo chown --reference=.env .env.tmp && sudo chmod --reference=.env .env.tmp && sudo mv .env.tmp .env
unset NEW
test "$(grep -c '^APP_KEY=' .env)" = 1 && echo 'satu baris APP_KEY'
[ "$(grep '^APP_KEY=' .env | sha256sum)" = "$(grep '^APP_KEY=' /tmp/fairtrack-appkey.env | sha256sum)" ] && echo 'APP_KEY sama dengan PC kantor'
ls -l .env                                     # 640 sinergi:www-data
```

### C4. Hentikan cron sementara

Beri tanda `#` di depan baris `schedule:run` (`sudo crontab -u sinergi -e` atau crontab yang dipakai saat pasang). Lalu tunggu proses yang sedang jalan selesai:

```bash
pgrep -af 'artisan (queue:work|schedule:run|fairtrack:)' || echo 'tidak ada proses artisan'
```

Ulangi sampai keluar `tidak ada proses artisan`.

### C5. Tukar DB (beberapa detik)

Jalankan blok ini sekaligus, tanpa jeda di antaranya:

```bash
sudo -u postgres psql -v ON_ERROR_STOP=1 \
  -c "alter database fairtrack_web allow_connections false" \
  -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('fairtrack_web','fairtrack_web_new') and pid <> pg_backend_pid()" \
  -c "alter database fairtrack_web rename to fairtrack_web_old" \
  -c "alter database fairtrack_web_new rename to fairtrack_web" \
  -c "alter database fairtrack_web_old allow_connections true"
cd "$APP_DIR" && run php artisan config:cache && run php artisan route:cache
FPM=$(grep -ohE 'php[0-9.]+-fpm' "$(grep -rls "root $APP_DIR/public" /etc/nginx/ | head -1)" | head -1)
echo "reload $FPM"; sudo systemctl reload "$FPM"
sudo -u postgres psql -Atc "select datname from pg_database where datname like 'fairtrack_web%' order by 1"   # fairtrack_web, fairtrack_web_old
```

Kalau salah satu perintah gagal (biasanya karena masih ada koneksi), jangan langsung mengulang. Jalankan perintah terakhir untuk melihat nama DB sekarang, lalu laporkan ke Fai.

### C6. Migrasi dan hak role baca-saja

```bash
run php artisan migrate --force
run php artisan fairtrack:grant-lead-readonly
run php artisan migrate:status | grep -ci pending     # 0 (termasuk pengajuans)
```

### C7. Salin callback dari DB lama

```bash
sudo -u postgres psql -v ON_ERROR_STOP=1 -d fairtrack_web_old \
  -c "\copy (select callback_id, brand, event, encrypted_payload, received_at from everpro_callbacks order by id) to '/tmp/ftw-callbacks.csv' with csv"
sudo chmod 600 /tmp/ftw-callbacks.csv
sudo -u postgres psql -v ON_ERROR_STOP=1 -d fairtrack_web <<'SQL'
create temp table cb (callback_id text, brand text, event text, encrypted_payload text, received_at timestamptz);
\copy cb from '/tmp/ftw-callbacks.csv' with csv
insert into everpro_callbacks (callback_id, brand, event, encrypted_payload, received_at)
select callback_id, brand, event, encrypted_payload, received_at from cb
on conflict (callback_id) do nothing;
select (select count(*) from cb) as dari_db_lama, (select count(*) from everpro_callbacks) as total_sekarang;
SQL
sudo shred -u /tmp/ftw-callbacks.csv
```

`dari_db_lama` harus sama dengan angka di DB lama. `total_sekarang` boleh lebih besar karena callback baru masuk setelah C5.

### C8. Proses ulang callback

Job ini menulis status broadcast ke `everpro_blasts` dan menandai callback selesai. Aman diulang: callback yang sudah diproses dilewati.

```bash
run php artisan tinker --execute='$ids = DB::table("everpro_callbacks")->whereNull("processed_at")->orderBy("id")->pluck("callback_id"); foreach ($ids as $id) App\Jobs\ProcessEverproCallback::dispatchSync($id); echo count($ids), " callback diproses", PHP_EOL;'
run php artisan tinker --execute='print_r(DB::table("everpro_callbacks")->selectRaw("brand, event, count(*) n, count(processed_at) selesai, count(error) gagal, max(received_at) terakhir")->groupBy("brand","event")->get()->toArray());'
```

Kolom `gagal` diharapkan 0. Kalau ada, laporkan jenis error-nya (kolom `error` hanya berisi kode pendek, tanpa isi pesan).

### C9. Nyalakan cron dan cek

Hapus tanda `#` di baris `schedule:run`. Lalu:

```bash
run php artisan fairtrack:soscom-sync hourly
run php artisan fairtrack:kirimdev-sync --since="$(date -d '-3 days' +%F)"
run php artisan tinker --execute='foreach (DB::table("sync_runs")->orderByDesc("id")->limit(4)->get(["brand","layer","status","rows_upserted","error","finished_at"]) as $r) echo json_encode($r), PHP_EOL;'
run php artisan tinker --execute='echo DB::table("orders")->count(), " order, ", DB::table("users")->count(), " akun", PHP_EOL;'
curl -s -o /dev/null -w 'halaman utama: %{http_code}\n' "$D/"                  # 200
curl -s -o /dev/null -w 'api tanpa login: %{http_code}\n' "$D/api/auth/me"     # 401
tail -n 50 storage/logs/laravel-$(date +%F).log 2>/dev/null | grep -i -E 'error|exception' | tail -5
```

Setelah 5 menit, cek callback baru tetap masuk ke DB baru:

```bash
run php artisan tinker --execute='echo DB::table("everpro_callbacks")->max("received_at"), PHP_EOL;'   # beberapa menit terakhir
```

Semua akun login ulang karena `APP_KEY` dan DB berganti. Password akun mengikuti PC kantor. Kalau password admin sempat diganti di produksi, perubahan itu tidak terbawa.

### C10. Hapus file sementara

```bash
sudo shred -u /tmp/fairtrack_web-pindah.dump /tmp/fairtrack-appkey.env
```

Simpan `fairtrack_web_old`, `/root/backup-sebelum-pindah-*.dump`, dan `.env.bak-pindah-*` sampai Fai mengizinkan hapus (bagian D).

### Rollback C

Kalau aplikasi rusak setelah C5 dan sebabnya tidak jelas, kembalikan ke DB dan `APP_KEY` lama, lalu laporkan:

```bash
# Di bawah, <cadangan> = nama file .env.bak-pindah-* dari C3
sudo -u postgres psql -v ON_ERROR_STOP=1 \
  -c "alter database fairtrack_web allow_connections false" \
  -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('fairtrack_web','fairtrack_web_old') and pid <> pg_backend_pid()" \
  -c "alter database fairtrack_web rename to fairtrack_web_gagal" \
  -c "alter database fairtrack_web_old rename to fairtrack_web" \
  -c "alter database fairtrack_web_gagal allow_connections true"
cd "$APP_DIR" && sudo cp -p <cadangan> .env && run php artisan config:cache && sudo systemctl reload "$FPM"
```

Callback yang masuk ke DB baru selama gangguan ada di `fairtrack_web_gagal`. Jangan dihapus.

### Laporan C

```
Pindah data FairTrack Web <tanggal jam WIB>
- Dump dan APP_KEY diterima: ya, pg_restore 18.x
- Backup produksi sebelum pindah: <nama file, ukuran>
- Restore ke fairtrack_web_new: OK / error (<ringkas>); order <n>, akun <n>
- APP_KEY sama dengan PC kantor: ya / tidak
- Tukar DB: jam <hh:mm:ss>, berhasil percobaan ke-<n>
- Migrasi baru: <daftar atau "tidak ada">, pending 0
- Callback dari DB lama: <n> disalin, total sekarang <n>
- Proses ulang: <n> diproses, gagal <n> (<kode error>)
- Callback baru setelah pindah: terakhir <jam>
- Sinkron Soscom: amura <status/baris>, reglow <status/baris>; Kirimdev: OK / error
- Cek URL: / 200, /api/auth/me 401
- File sementara di-shred: ya
- Disimpan: fairtrack_web_old, backup dump, .env.bak-pindah-*
```

## D. Bersih-bersih (belum sekarang)

Kerjakan hanya setelah Fai menulis izin, paling cepat 3 hari setelah C berjalan normal:

- hapus `.env.bak-2026-11-27-1423` dan `.env.bak-pindah-*`
- hapus DB `fairtrack_web_old` dan `/root/backup-sebelum-pindah-*.dump`
- hapus cluster PostgreSQL 14

## Bagian Fai sebelum C (bukan untuk agent IT)

1. Tentukan jam pindah. Sejak dump dibuat, tim tidak input di PC kantor.
2. Buat dump di PC kantor:
   `mkdir -p ~/backup-ftweb && sudo -u postgres pg_dump -Fc fairtrack_web > ~/backup-ftweb/fairtrack_web-pindah.dump && ls -lh ~/backup-ftweb/fairtrack_web-pindah.dump`
3. Buat file APP_KEY:
   `grep '^APP_KEY=' ~/ClaudeCode/FTWeb/.env > ~/Downloads/fairtrack-appkey.env && chmod 600 ~/Downloads/fairtrack-appkey.env`
4. Kirim kedua file ke IT lewat jalur privat. IT menaruhnya di `/tmp` server dengan nama di C0.
5. Setelah IT lapor C selesai, hapus file di PC (`shred -u ~/Downloads/fairtrack-appkey.env`) dan matikan cron `schedule:run` di PC kantor, supaya PC tidak lagi menarik Soscom dan Kirimdev ke DB yang sudah tidak dipakai.
