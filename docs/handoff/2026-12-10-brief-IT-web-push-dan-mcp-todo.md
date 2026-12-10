---
type: handoff
tags: [fairtrack-web, deploy, mcp, web-push, notifikasi]
date: 2026-12-10
---

# Brief deploy untuk IT: notifikasi browser (Web Push) dan izin MCP `mcp:todo`

- **Untuk:** IT, server produksi `ft.sinergisuperapp.com`
- **Dari:** Fai
- **Tanggal:** 10 Desember 2026
- **Repo:** `mnfaiwork-ops/fairtrack-web`, branch `master`
- **Acuan:** `deploy/DEPLOY-AGENT.md` (semua aturannya tetap berlaku)
- **Versi untuk agent IT:** `docs/handoff/2026-12-10-agent-IT-deploy-web-push-dan-mcp-todo-program.md`
- **Commit sebelum rilis ini:** `238b430` (tool `link_todos_to_program`)

## Isi rilis

1. **Izin token MCP `mcp:todo`** (commit `f8c5616`). Lead (admin) bisa membuat token MCP yang boleh memakai tiga tool To Do: `assign_cs_todos`, `manage_cs_todo_customers`, `link_todos_to_program`. Tool tulis lain tetap khusus owner dengan `mcp:write`. Pilihannya ada di halaman Token sebagai checkbox "Izin tulis To Do". Tanpa migrasi.
2. **Notifikasi browser (Web Push).** Isi lonceng notifikasi muncul sebagai notifikasi di HP atau komputer, walau tab FairTrack tertutup. Saat login, pengguna melihat kartu kecil untuk mengizinkan notifikasi. Isinya:
   - Paket Composer baru `minishlink/web-push` ^11.
   - Migrasi baru `2026_12_10_000001_create_push_subscriptions` yang membuat tabel `push_subscriptions` dan `push_deliveries`. Migrasi ini hanya menambah tabel, tidak mengubah tabel lama.
   - Endpoint baru `/api/push/config`, `/api/push/subscribe`, `/api/push/unsubscribe`, `/api/push/test`.
   - Command `fairtrack:push-notify`, dijalankan scheduler tiap menit. Cron `schedule:run` yang sudah ada cukup, tidak perlu cron baru.
   - Command `fairtrack:webpush-keys` untuk membuat kunci VAPID sekali saja.
   - Perubahan frontend dan service worker (`/sw.js`), jadi perlu build ulang.
3. **Dua tool MCP To Do Program.** `get_todo_programs` (baca daftar program, progres per CS, naskah, daftar customer) dan `manage_todo_program` (tutup program, ubah deadline, ubah naskah, pindah customer antar CS, jendela atribusi). Tool tulisnya ikut izin `mcp:todo`. Tanpa migrasi.

## Langkah

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=www-data
run() { sudo -u "$APP_USER" -H bash -lc "cd $APP_DIR && $*"; }
```

1. Catat commit sekarang untuk rollback, lalu tarik kode:
   ```bash
   PREV=$(sudo -u "$APP_USER" git -C "$APP_DIR" rev-parse --short HEAD); echo "$PREV"
   run "git status --short"
   run "git fetch origin && git pull --ff-only origin master"
   run "git log -4 --oneline"
   ```
   Working tree harus bersih. Tiga commit teratas: `feat(mcp): tool get_todo_programs ...`, `feat(notif): ...`, dan `feat(mcp): izin mcp:todo ...`.

2. Backup DB, karena ada migrasi:
   ```bash
   sudo -u postgres pg_dump -Fc -d fairtrack_web -f /root/backup-sebelum-webpush-$(date +%F-%H%M).dump
   ```

3. Pasang dependensi dan jalankan migrasi:
   ```bash
   php -m | grep -i -E '^(curl|mbstring|openssl)$'    # harus muncul ketiganya
   run "composer install --no-dev --optimize-autoloader --no-interaction"
   run "php artisan migrate --force"
   ```
   Migrasi yang jalan hanya `2026_12_10_000001_create_push_subscriptions`. Kalau ada migrasi lain yang ikut, berhenti dan laporkan ke Fai.

4. Buat kunci Web Push (sekali saja per server):
   ```bash
   run "php artisan fairtrack:webpush-keys"
   ```
   Command ini menulis `WEBPUSH_PUBLIC_KEY` dan `WEBPUSH_PRIVATE_KEY` ke `.env` tanpa mencetak kunci privat. **Jangan salin, cetak, atau kirim isi kunci itu ke siapa pun.**
   - Kalau muncul `.env tidak ditemukan atau tidak bisa ditulis.`, berarti `.env` bukan milik `www-data`. Jangan jalankan artisan sebagai root. Beri izin tulis ke `www-data` untuk `.env`, atau laporkan ke Fai.
   - Kalau muncul `Kunci Web Push sudah ada di .env`, biarkan. **Jangan pakai `--force`**: kunci baru membuat semua langganan notifikasi yang sudah ada tidak berlaku, dan semua pengguna harus menyalakan ulang.
   - Opsional: `WEBPUSH_SUBJECT` di `.env` default-nya `https://ft.sinergisuperapp.com`. Tidak perlu diisi.

5. Build frontend:
   ```bash
   run "cd frontend && npm ci"
   run "cd frontend && npx tsc --noEmit -p ."     # harus tanpa error; kalau gagal, JANGAN build, laporkan
   run "cd frontend && npm run build"
   ```

6. Segarkan cache dan reload:
   ```bash
   run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
   sudo systemctl reload php8.5-fpm
   ```

## Smoke check (hanya baca)

```bash
D=https://ft.sinergisuperapp.com
run "git rev-parse --short HEAD"
run "php artisan migrate:status | grep -ci pending"                                   # 0
run "php artisan tinker --execute='echo config(\"services.webpush.public_key\") ? \"kunci ada\" : \"kunci kosong\";'"
curl -s -o /dev/null -w 'halaman utama: %{http_code}\n' "$D/"                          # 200
curl -sI "$D/sw.js" | grep -i -E '^(HTTP|service-worker-allowed)'                       # 200 dan Service-Worker-Allowed: /
curl -s "$D/sw.js" | grep -c notificationclick                                          # 1
curl -s -H 'Accept: application/json' -o /dev/null -w 'push config tanpa login: %{http_code}\n' "$D/api/push/config"  # 401
run "php artisan fairtrack:push-notify"                                                 # selesai tanpa error
run "php artisan schedule:list | grep push-notify"                                      # tiap menit
grep -c '\.ERROR' "$APP_DIR/storage/logs/laravel.log"
```

| Cek | Target |
|---|---|
| HEAD | hash commit `feat(mcp): tool get_todo_programs ...` |
| Migrasi pending | `0` |
| Kunci Web Push | `kunci ada` |
| Halaman utama | `200` |
| `/sw.js` | `200`, `Service-Worker-Allowed: /`, `notificationclick` = `1` |
| `/api/push/config` tanpa login | `401` |
| `fairtrack:push-notify` | selesai tanpa error |
| `schedule:list` | `fairtrack:push-notify` tiap menit |
| Error baru di `laravel.log` | tidak ada |

Uji akhir oleh Fai, bukan IT. Login di Chrome, tekan **Nyalakan** di kartu notifikasi, buka lonceng, lalu tekan **Kirim tes**. Notifikasi harus muncul dalam beberapa detik.

## Rollback

Kalau situs error setelah deploy dan penyebabnya kode:

```bash
run "git checkout $PREV"
run "composer install --no-dev --optimize-autoloader --no-interaction"
run "cd frontend && npm ci && npm run build"
run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
sudo systemctl reload php8.5-fpm
```

Jangan rollback migrasi. Dua tabel baru tidak dipakai kode lama, jadi aman dibiarkan. Kunci di `.env` juga dibiarkan. Setelah masalah selesai: `run "git checkout master"`.

## Laporan ke Fai

Kirim hash commit aktif dan hasil tabel smoke check. Jangan sertakan isi `.env` atau kunci apa pun.
