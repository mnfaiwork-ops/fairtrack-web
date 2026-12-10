---
type: handoff
tags: [fairtrack-web, deploy, agent, web-push, mcp]
date: 2026-12-10
---

# Tugas agent IT: deploy Web Push dan tool MCP To Do Program

Dokumen ini dibaca dan dijalankan oleh agent (Claude Code, Codex, Cursor) di server produksi `ft.sinergisuperapp.com`. Jalankan langkahnya berurutan. Lanjut ke langkah berikut hanya kalau hasil cek sesuai target. Kalau tidak sesuai, berhenti dan laporkan.

Baca dulu `deploy/DEPLOY-AGENT.md` bagian 0 (aturan agent). Semua aturan di sana berlaku. Yang paling penting:

- Jangan cetak, salin, atau kirim isi `.env`, password DB, key API, atau kunci Web Push.
- Jangan jalankan `migrate:fresh`, `migrate:reset`, `migrate:rollback`, `db:wipe`, `DROP`, `TRUNCATE`, atau restore DB.
- Jangan commit atau push dari server.
- Jangan pakai `fairtrack:webpush-keys --force`.

Penjelasan untuk manusia ada di `docs/handoff/2026-12-10-brief-IT-web-push-dan-mcp-todo.md`.

## Yang masuk

| Commit | Isi | Migrasi | Build |
|---|---|---|---|
| `238b430` | Tool MCP `link_todos_to_program` (mungkin sudah ter-deploy) | tidak | tidak |
| `f8c5616` | Izin token MCP `mcp:todo` untuk Lead | tidak | ya (halaman Token) |
| `6da8d22` | Notifikasi browser (Web Push), paket Composer `minishlink/web-push` | `2026_12_10_000001_create_push_subscriptions` | ya (service worker) |
| `2143e8a` | Tool MCP `get_todo_programs` dan `manage_todo_program` | tidak | ya (teks halaman Token) |
| `docs(deploy): panduan agent IT ...` | Dokumen ini | tidak | tidak |

Satu-satunya migrasi baru menambah dua tabel (`push_subscriptions`, `push_deliveries`). Tabel lama tidak diubah.

## 0. Variabel

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=www-data
cd "$APP_DIR"
run() { sudo -u "$APP_USER" -H "$@"; }
```

Cek: `ls "$APP_DIR/artisan"` ada. Kalau folder atau user berbeda di server ini, sesuaikan dengan `deploy/DEPLOY-AGENT.md` bagian 1.

## 1. Catat posisi sekarang dan tarik kode

```bash
run git status --short                       # target: kosong
PREV=$(git rev-parse --short HEAD); echo "PREV=$PREV"
run git fetch origin
run git log --oneline HEAD..origin/master    # catat untuk laporan
```

Target `PREV`: `5766eb7` atau `238b430`. Kalau lain, berhenti dan laporkan isi `git log --oneline -5`.

Target daftar commit masuk: hanya commit di tabel atas (lima commit kalau `PREV=5766eb7`, empat kalau `PREV=238b430`). Kalau ada commit lain, berhenti dan laporkan.

```bash
run git pull --ff-only origin master
run git log --oneline -2                     # target: docs(deploy): panduan agent IT ..., lalu 2143e8a
```

## 2. Backup DB

```bash
sudo -u postgres pg_dump -Fc -d fairtrack_web -f /root/backup-sebelum-webpush-$(date +%F-%H%M).dump
ls -lh /root/backup-sebelum-webpush-*.dump | tail -1     # target: ukuran > 0
```

Kalau nama DB di `.env` server bukan `fairtrack_web`, pakai nama itu. Cek nama tanpa mencetak isi lain: `grep '^DB_DATABASE=' .env`.

## 3. Dependensi PHP dan migrasi

```bash
php -m | grep -i -E '^(curl|mbstring|openssl)$'          # target: tiga baris
run composer install --no-dev --optimize-autoloader --no-interaction
run php artisan migrate:status | grep -i pending          # target: hanya 2026_12_10_000001_create_push_subscriptions
```

Kalau ada migrasi pending selain itu, berhenti dan laporkan. Kalau target terpenuhi:

```bash
run php artisan migrate --force
run php artisan migrate:status | grep -ci pending          # target: 0
```

## 4. Kunci Web Push (sekali per server)

```bash
run php artisan fairtrack:webpush-keys
```

| Output | Tindakan |
|---|---|
| Kunci dibuat dan ditulis ke `.env` | lanjut |
| `Kunci Web Push sudah ada di .env` | biarkan, lanjut. Jangan pakai `--force`: kunci baru membatalkan semua langganan notifikasi yang ada. |
| `.env tidak ditemukan atau tidak bisa ditulis.` | jangan jalankan sebagai root. Cek `stat -c '%U:%G %a' .env`. Beri `www-data` izin tulis ke `.env` (mis. `chown www-data .env` dengan mode 640), lalu ulangi. Kalau ragu, berhenti dan laporkan. |

Jangan cetak nilai `WEBPUSH_PRIVATE_KEY`. Cek hanya dengan langkah 7.

## 5. Build frontend

```bash
cd frontend
run npm ci
run npx tsc --noEmit -p .        # target: tanpa error. Kalau gagal, JANGAN build, laporkan.
run npm run build
cd ..
grep -c notificationclick public/app/sw.js                # target: 1
```

## 6. Cache dan reload

```bash
run php artisan optimize:clear
run php artisan config:cache
run php artisan route:cache
sudo systemctl reload php8.5-fpm      # sesuaikan versi kalau php-fpm di server berbeda
```

## 7. Smoke check (hanya baca)

```bash
D=https://ft.sinergisuperapp.com
git rev-parse --short HEAD
run php artisan migrate:status | grep -ci pending
run php artisan tinker --execute='echo config("services.webpush.public_key") ? "kunci ada" : "kunci kosong";'
curl -s -o /dev/null -w '%{http_code}\n' "$D/"
curl -sI "$D/sw.js" | grep -i -E '^(HTTP|service-worker-allowed)'
curl -s "$D/sw.js" | grep -c notificationclick
curl -s -H 'Accept: application/json' -o /dev/null -w '%{http_code}\n' "$D/api/push/config"
run php artisan fairtrack:push-notify
run php artisan schedule:list | grep push-notify
grep -c -E 'GetTodoProgramsTool|ManageTodoProgramTool' app/Mcp/Servers/FairTrackServer.php
grep -c '\.ERROR' storage/logs/laravel.log
```

| Cek | Target |
|---|---|
| HEAD | commit `docs(deploy): panduan agent IT ...`, induknya `2143e8a` |
| Migrasi pending | `0` |
| Kunci Web Push | `kunci ada` |
| Halaman utama | `200` |
| `/sw.js` | `200`, header `Service-Worker-Allowed: /`, `notificationclick` = `1` |
| `/api/push/config` tanpa login | `401` |
| `fairtrack:push-notify` | selesai tanpa error |
| `schedule:list` | `fairtrack:push-notify` tiap menit |
| Tool MCP baru terdaftar | `4` (2 import + 2 baris daftar tool) |
| `.ERROR` di `laravel.log` | sama dengan sebelum deploy, tidak bertambah |

Untuk baris `.ERROR`, kalau angkanya bertambah, tampilkan 5 baris error terakhir tanpa isi rahasia: `grep '\.ERROR' storage/logs/laravel.log | tail -5 | cut -c1-300`.

## 8. Rollback (hanya kalau situs error karena kode)

```bash
run git checkout "$PREV"
run composer install --no-dev --optimize-autoloader --no-interaction
cd frontend && run npm ci && run npm run build && cd ..
run php artisan optimize:clear
run php artisan config:cache
run php artisan route:cache
sudo systemctl reload php8.5-fpm
```

Jangan rollback migrasi. Dua tabel baru tidak dipakai kode lama. Kunci Web Push di `.env` dibiarkan. Setelah masalah beres: `run git checkout master`.

## 9. Laporan ke Fai

Tulis laporan dalam satu file Markdown dengan isi:

1. `PREV` dan HEAD setelah deploy.
2. Daftar commit yang masuk (output langkah 1).
3. Hasil tiap langkah 1–6: berhasil, atau output error tanpa rahasia.
4. Output `fairtrack:webpush-keys` (baris pesannya saja, tanpa kunci).
5. Tabel smoke check langkah 7 dengan kolom hasil.
6. Nama file backup langkah 2.

Jangan sertakan isi `.env`, password, key API, atau kunci Web Push.

Uji akhir dilakukan Fai, bukan agent: login di Chrome, tekan **Nyalakan** di kartu notifikasi, buka lonceng, tekan **Kirim tes**.
