# Panduan deploy FairTrack Web untuk agent IT

Dokumen ini dibaca dan dijalankan oleh agent (Claude Code, Codex, Cursor, dll.) di server produksi `ft.sinergisuperapp.com`. Ikuti urutannya. Setiap langkah punya perintah cek; lanjut hanya kalau hasil cek sesuai.

Repo: `https://github.com/mnfaiwork-ops/fairtrack-web`, branch `master`.

## 0. Aturan untuk agent

1. Jangan mencetak, menyalin, atau mengirim isi `.env`, password DB, atau key API (Soscom, Kirimdev, Everpro). Untuk cek apakah key terisi, pakai perintah di langkah 6 yang hanya menampilkan `terisi` / `kosong`.
2. Jangan menjalankan `migrate:fresh`, `migrate:reset`, `migrate:rollback`, `db:wipe`, `DROP`, `TRUNCATE`, atau restore database tanpa izin tertulis dari Fai (pemilik aplikasi). Bagian 9 (pindah data) hanya dijalankan kalau Fai memintanya.
3. Jangan commit atau push apa pun ke repo dari server. Server hanya `git pull`.
4. Kalau satu langkah gagal dan perbaikannya tidak jelas, berhenti dan laporkan perintah, output error (tanpa rahasia), dan langkah terakhir yang berhasil.
5. Aturan "jangan migrasi `fairtrack_web`" di `AGENTS.md` berlaku untuk PC kantor developer, bukan untuk server ini. Di server produksi, migrasi dijalankan sesuai langkah 4.
6. Tutup pekerjaan dengan laporan sesuai bagian 8.

## 1. Kenali server dulu

Isi variabel ini sesuai server sebelum menjalankan langkah lain. Cari dengan perintah di bawahnya.

```bash
APP_DIR=/var/www/fairtrack-web      # folder repo (berisi artisan)
APP_USER=www-data                   # user yang menjalankan php-fpm
```

```bash
# Folder aplikasi dan pemiliknya
ls -la "$APP_DIR/artisan" && stat -c '%U:%G' "$APP_DIR"
# User php-fpm
ps -eo user,cmd | grep -E '[p]hp-fpm: pool' | head -3
# Versi yang dibutuhkan: PHP >= 8.2 (dipakai 8.4/8.5), Node 22, PostgreSQL 16+
php -v | head -1; node -v; npm -v; psql --version; composer --version
# Ekstensi PHP wajib
php -m | grep -E -i '^(pdo_pgsql|pgsql|mbstring|xml|curl|bcmath|intl|zip|openssl|tokenizer|ctype|fileinfo)$'
```

Hasil yang diharapkan: semua ekstensi di atas muncul, Node versi 22.x. Kalau `pdo_pgsql` atau Node 22 tidak ada, pasang dulu sebelum lanjut.

Semua perintah `php artisan`, `composer`, `npm`, dan `git` di bawah dijalankan sebagai `$APP_USER` dari `$APP_DIR`:

```bash
cd "$APP_DIR"
run() { sudo -u "$APP_USER" -H "$@"; }
```

## 2. Ambil kode terbaru

```bash
cd "$APP_DIR"
run git status --short          # harus kosong; kalau ada perubahan lokal, berhenti dan laporkan
run git fetch origin
run git log --oneline HEAD..origin/master   # daftar commit yang akan masuk, catat untuk laporan
PREV=$(git rev-parse HEAD); echo "commit sebelum deploy: $PREV"
run git pull --ff-only origin master
```

Simpan nilai `PREV` untuk rollback (bagian 7).

## 3. Dependensi dan build frontend

`public/app` (hasil build SPA) tidak ada di git, jadi frontend selalu di-build di server. `frontend/node_modules` juga dipakai command `fairtrack:derived-refresh` (menjalankan `node --import tsx`), jadi jangan dihapus setelah build.

```bash
run composer install --no-dev --optimize-autoloader --no-interaction
cd frontend
run npm ci
run npx tsc --noEmit -p .        # harus tanpa error; kalau gagal, JANGAN build, laporkan
run npm run build
cd ..
ls public/app/index.html public/app/sw.js public/app/manifest.webmanifest public/app/pwa/icon-192.png
```

## 4. Migrasi database

```bash
run php artisan migrate:status | tail -15      # catat migrasi berstatus Pending
run php artisan migrate --force
run php artisan fairtrack:grant-lead-readonly  # beri role read-only hak SELECT ke tabel baru
```

`migrate --force` hanya menjalankan migrasi yang belum pernah jalan. Kalau error, berhenti di sini dan laporkan; jangan mencoba rollback sendiri.

## 5. Cache Laravel dan restart

```bash
run php artisan optimize:clear
run php artisan config:cache
run php artisan route:cache
run php artisan view:cache
# Muat ulang php-fpm supaya opcache memakai kode baru (sesuaikan versi service)
sudo systemctl reload "$(systemctl list-units --type=service --no-legend | awk '/php.*fpm/ {print $1; exit}')"
```

Setiap kali `.env` diubah, ulangi `php artisan config:cache`. Tanpa itu, nilai baru tidak terbaca.

## 6. Cek konfigurasi server

### 6a. Key di `.env` (tanpa menampilkan nilainya)

```bash
for k in APP_KEY APP_URL DB_PASSWORD LEAD_RO_DB_PASSWORD SESSION_SECURE_COOKIE \
  SOSCOM_API_URL SOSCOM_KEY_AMURA SOSCOM_KEY_REGLOW KIRIMDEV_API_URL KIRIMDEV_KEY_AMURA KIRIMDEV_KEY_REGLOW \
  EVERPRO_API_URL EVERPRO_CLIENT_KEY_AMURA EVERPRO_CLIENT_SECRET_AMURA EVERPRO_CALLBACK_KEY_AMURA EVERPRO_ENCRYPTION_KEY_AMURA \
  EVERPRO_CLIENT_KEY_REGLOW EVERPRO_CLIENT_SECRET_REGLOW EVERPRO_CALLBACK_KEY_REGLOW EVERPRO_ENCRYPTION_KEY_REGLOW; do
  v=$(grep -E "^$k=" .env | head -1 | cut -d= -f2-); [ -n "$v" ] && echo "$k: terisi" || echo "$k: KOSONG"; done
grep -E '^(APP_ENV|APP_DEBUG|APP_URL|SESSION_SECURE_COOKIE|TRUSTED_PROXIES)=' .env
stat -c '%a %U' .env      # harus 640 dan milik $APP_USER (atau root:$APP_USER)
```

Yang harus benar: `APP_ENV=production`, `APP_DEBUG=false`, `APP_URL=https://ft.sinergisuperapp.com`, `SESSION_SECURE_COOKIE=true`. Contoh lengkap ada di `deploy/env.production.example`.

Key yang `KOSONG` dilaporkan ke Fai. Agent tidak mengarang atau mencari nilai key sendiri. Fai yang menyerahkan nilainya ke IT; setelah diisi jalankan lagi `php artisan config:cache`.

`TRUSTED_PROXIES`: kalau nginx di server ini langsung menerima request dari internet, nilai `127.0.0.1,::1` sudah benar. Kalau di depan nginx ada proxy/load balancer lain (atau nanti Cloudflare), isi dengan IP proxy itu. Kalau salah, semua pengguna terlihat dari satu IP dan pembatas percobaan login mengunci semua orang.

### 6b. Cron scheduler

Satu baris cron menjalankan semua job (sinkron Soscom 30 menit, Kirimdev 15 menit, queue, hitung ulang malam):

```bash
sudo crontab -u "$APP_USER" -l | grep 'schedule:run' || echo "CRON BELUM ADA"
```

Kalau belum ada, tambahkan baris ini lewat `sudo crontab -u "$APP_USER" -e`:

```
* * * * * cd /var/www/fairtrack-web && php artisan schedule:run >> /dev/null 2>&1
```

Tidak perlu supervisor untuk queue: scheduler menjalankan `queue:work --stop-when-empty` tiap menit.

### 6c. nginx

Root harus folder `public`, semua path yang bukan file diteruskan ke Laravel. Bagian penting:

```nginx
root /var/www/fairtrack-web/public;
index index.php;
client_max_body_size 50m;

location / {
    try_files $uri $uri/ /index.php?$query_string;
}
location ~ \.php$ {
    include snippets/fastcgi-php.conf;
    fastcgi_pass unix:/run/php/php8.4-fpm.sock;   # sesuaikan versi
}
location /app/assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
}
location = /app/index.html { add_header Cache-Control "no-cache"; }
location = /app/manifest.webmanifest { default_type application/manifest+json; }
```

`/sw.js` (service worker PWA) sengaja tidak ada sebagai file di `public/`; Laravel yang menyajikannya lewat `try_files` di atas. Jangan tambahkan aturan nginx yang memblokir `/sw.js`, `/mcp`, `/api/v1`, atau `/api/everpro/callback/`.

Setelah mengubah nginx: `sudo nginx -t && sudo systemctl reload nginx`.

### 6d. Izin folder

```bash
sudo chown -R "$APP_USER":"$APP_USER" storage bootstrap/cache
sudo find storage bootstrap/cache -type d -exec chmod 775 {} \;
# Tidak boleh ada file milik root di storage (hasil harus kosong)
sudo find storage bootstrap/cache -not -user "$APP_USER" | head
```

Jangan menjalankan `php artisan` sebagai root, termasuk di cron. Artisan yang jalan sebagai root membuat file log harian (`storage/logs/laravel-*.log`, `storage/logs/mcp-*.log`) milik root, lalu web dan MCP gagal menulis log. Gejalanya: semua tool MCP menjawab "An internal server error occurred." sementara `tools/list` tetap jalan. Perbaikannya perintah `chown` di atas, lalu pastikan cron `schedule:run` terpasang di crontab `$APP_USER`, bukan di crontab root.

## 7. Rollback

Kalau setelah deploy situs error dan penyebabnya kode (bukan `.env`):

```bash
cd "$APP_DIR"
run git checkout "$PREV"        # nilai dari langkah 2
run composer install --no-dev --optimize-autoloader --no-interaction
(cd frontend && run npm ci && run npm run build)
run php artisan optimize:clear && run php artisan config:cache && run php artisan route:cache
```

Migrasi yang sudah jalan tidak di-rollback oleh agent. Laporkan ke Fai; migrasi FairTrack menambah tabel/kolom sehingga kode lama biasanya tetap jalan. Setelah masalah selesai, kembali ke branch: `run git checkout master`.

## 8. Verifikasi setelah deploy (wajib dilaporkan)

Jalankan semua, laporkan hasil tiap baris.

```bash
D=https://ft.sinergisuperapp.com
curl -s -o /dev/null -w 'halaman utama: %{http_code}\n' "$D/"                                  # 200
curl -s -o /dev/null -w 'health: %{http_code}\n' "$D/up"                                       # 200
curl -s -o /dev/null -w 'manifest: %{http_code} %{content_type}\n' "$D/app/manifest.webmanifest" # 200 application/manifest+json
curl -sI "$D/sw.js" | grep -i -E '^(HTTP|service-worker-allowed)'                               # 200 dan Service-Worker-Allowed: /
curl -s -o /dev/null -w 'api tanpa login: %{http_code}\n' "$D/api/auth/me"                     # 401
curl -s -o /dev/null -w 'mcp tanpa token: %{http_code}\n' -X POST "$D/mcp"                     # 401
curl -s -o /dev/null -w 'api v1 tanpa token: %{http_code}\n' "$D/api/v1/orders"                # 401
curl -sI "$D/" | grep -i -E 'strict-transport|set-cookie' | sed 's/=[^;]*;/=…;/'               # cookie harus ada "secure"
```

Cek sinkron (butuh key terisi; tunggu sampai lewat menit ke-0 atau ke-30):

```bash
run php artisan fairtrack:soscom-sync hourly
run php artisan tinker --execute='foreach (DB::table("sync_runs")->orderByDesc("id")->limit(4)->get(["brand","layer","status","rows_upserted","error","finished_at"]) as $r) echo json_encode($r), PHP_EOL;'
run php artisan fairtrack:kirimdev-sync --since="$(date -d '-3 days' +%F)"
run php artisan schedule:list | head -12
tail -n 50 storage/logs/laravel-$(date +%F).log 2>/dev/null | grep -i -E 'error|exception' | tail -5
```

Yang diharapkan:
- `sync_runs` terbaru `status` = `success` untuk `amura` dan `reglow`. Kalau `failed` dengan error `... belum diisi di .env`, key Soscom belum diisi (lihat 6a). Kalau error 401/403, key salah. Kalau timeout, server mungkin tidak bisa menjangkau `wms-api.sinergisuperapp.com` (cek firewall keluar).
- `kirimdev-sync` selesai tanpa error. Brand tanpa `KIRIMDEV_KEY_*` dilewati, itu wajar sampai key diisi.

Format laporan ke Fai:

```
Deploy FairTrack Web <tanggal jam WIB>
- Commit: <PREV> -> <HEAD baru> (<jumlah> commit)
- Migrasi baru: <daftar atau "tidak ada">
- Build frontend: OK / gagal (<error>)
- Cek URL: halaman 200, up 200, manifest 200, sw.js 200, api 401, mcp 401, v1 401, cookie secure ya/tidak
- Key: <daftar yang KOSONG, tanpa nilai>
- Cron schedule:run: ada / baru ditambah
- Sinkron Soscom: amura <status/rows>, reglow <status/rows>
- Sinkron Kirimdev: OK / dilewati / error
- Error di log: <ringkas atau "tidak ada">
```

## 9. Pindah data dari PC kantor (hanya atas perintah Fai)

Data produksi awal ada di PC kantor (DB `fairtrack_web`). Langkah ini menimpa isi DB produksi, jadi hanya dijalankan setelah Fai menulis izin dan menentukan jamnya. Selama proses, PC kantor tidak boleh dipakai input oleh tim.

1. Di PC kantor (dijalankan Fai atau atas arahannya): `pg_dump -Fc -d fairtrack_web -f fairtrack_web-$(date +%F).dump`, lalu kirim file ke server lewat `scp`.
2. Di server, cadangkan DB produksi yang sekarang dulu: `pg_dump -Fc -d fairtrack_web -f /root/backup-sebelum-pindah-$(date +%F-%H%M).dump`.
3. Hentikan cron sementara (beri tanda `#` di baris `schedule:run`), lalu `run php artisan down`.
4. Restore ke DB kosong: `dropdb fairtrack_web && createdb -O fairtrack fairtrack_web && pg_restore --no-owner --role=fairtrack -d fairtrack_web <file.dump>` (sebagai user postgres). Agent menampilkan perintah ini ke Fai dan menunggu konfirmasi sebelum menjalankan `dropdb`.
5. `run php artisan migrate --force`, lalu `run php artisan fairtrack:grant-lead-readonly`.
6. `APP_KEY` di `.env` produksi harus sama dengan `APP_KEY` PC kantor supaya data terenkripsi dan sesi tetap terbaca. Nilainya diserahkan Fai, bukan dicari agent.
7. `run php artisan config:cache`, `run php artisan up`, aktifkan lagi cron, lalu jalankan semua cek di bagian 8. Tambahkan ke laporan jumlah baris: `run php artisan tinker --execute='echo DB::table("orders")->count(), " order, ", DB::table("users")->count(), " akun", PHP_EOL;'`.

## 10. Setelah deploy: yang dikerjakan Fai, bukan agent

- Isi key yang kosong (langkah 6a) lewat IT.
- Daftarkan callback Everpro `https://ft.sinergisuperapp.com/api/everpro/callback/amura` dan `.../reglow` di dashboard Everpro.
- Buat token MCP baru di Pengaturan > Token API & MCP.
