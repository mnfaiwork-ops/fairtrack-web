---
type: handoff
tags: [fairtrack-web, deploy, todo-program, pwa, web-push, mobile]
date: 2026-12-11
---

# Brief deploy untuk IT: optimisasi To Do CS di HP, undo terkirim, peringatan Pesan 2, dan notifikasi PWA

- **Untuk:** IT, server produksi `ft.sinergisuperapp.com`
- **Dari:** Fai
- **Tanggal:** 11 Desember 2026
- **Repo:** `mnfaiwork-ops/fairtrack-web`, branch `master`
- **Acuan:** `deploy/DEPLOY-AGENT.md` (semua aturannya tetap berlaku)
- **Commit sebelum rilis ini:** `347fa4a` (brief IT edit customer To Do Program + perbaikan Kirim WA dan daftar HP)

## Isi rilis

Dua commit kode, ditambah satu commit brief ini:

| Commit | Isi |
|---|---|
| `bf5c597` | `feat(pwa)`: tampilkan lonceng `NotificationCenter` mode ringkas dan kartu izin Web Push (`PushPrompt`) di tampilan HP / PWA (Lead dan CS), diposisikan aman di atas bottom nav |
| `6511219` | `feat(todo)`: dialog peringatan saat CS klik Pesan 2 sebelum jatuh tempo / Pesan 1 belum terkirim / sudah dibalas; fitur **Batalkan (Undo)** tanda terkirim (`POST /api/todo-programs/{program}/customers/{todoCustomer}/undo-sent`); tab **To Do** pindah ke bottom nav HP CS (menggantikan Daily Tracker ke menu Lainnya); optimisasi tampilan HP (header ringkas, tombol Buka WA primer, bar konfirmasi aman saat balik dari WA, navigasi `‹ / ›` + auto-scroll, pencarian cepat `?q=`); penyesuaian label & status **Deadline Pesan 1** |

- **Tanpa migrasi.** Tidak ada tabel atau kolom baru.
- **Tanpa paket Composer atau npm baru.**
- **Frontend berubah, jadi build ulang wajib.**
- Endpoint baru (khusus akun CS yang memiliki To Do tersebut, grup `auth:sanctum`):
  - `POST /api/todo-programs/{program}/customers/{todoCustomer}/undo-sent`
- Endpoint lama yang diperluas (kompatibel penuh ke belakang):
  - `GET /api/todo-programs/{program}/queue` menerima parameter opsional `q` (cari nama customer, 4 digit akhir HP, atau `#urut`).

## Langkah deploy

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
   Working tree harus bersih. Commit teratas adalah commit brief ini, diikuti `6511219` dan `bf5c597`.

2. Pastikan tidak ada migrasi yang tertunda:
   ```bash
   run "php artisan migrate:status | grep -ci pending"    # harus 0
   ```
   Kalau hasilnya bukan `0`, berhenti dan laporkan ke Fai. Rilis ini tidak membawa migrasi.

3. Build frontend:
   ```bash
   run "cd frontend && npm ci"
   run "cd frontend && npx tsc --noEmit -p ."     # harus tanpa error; kalau gagal, JANGAN build, laporkan
   run "cd frontend && npm run build"
   ```

4. Segarkan cache Laravel dan reload PHP-FPM:
   ```bash
   run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
   sudo systemctl reload php8.5-fpm
   ```

5. Verifikasi kesiapan Web Push di server (hanya cek keberadaan kunci tanpa mencetak nilainya):
   ```bash
   run "grep -c '^WEBPUSH_PUBLIC_KEY=.' .env"      # harus 1 agar prompt izin notifikasi PWA aktif
   run "grep -c '^WEBPUSH_PRIVATE_KEY=.' .env"     # harus 1
   ```
   Jika masih `0`, jalankan sekali saja `run "php artisan fairtrack:webpush-keys"` lalu ulangi langkah 4. **Jangan** jalankan jika kedua kunci sudah terisi, karena akan membatalkan langganan notifikasi perangkat lama.

## Smoke check (hanya baca)

```bash
D=https://ft.sinergisuperapp.com
run "git rev-parse --short HEAD"
run "php artisan route:list --path=todo-programs | grep -c undo-sent"                                                  # 1
curl -s -o /dev/null -w 'halaman utama: %{http_code}\n' "$D/"                                                          # 200
curl -s -H 'Accept: application/json' -X POST -o /dev/null -w 'undo-sent tanpa login: %{http_code}\n' "$D/api/todo-programs/1/customers/1/undo-sent"  # 401
grep -c '\.ERROR' "$APP_DIR/storage/logs/laravel.log"
```

| Cek | Target |
|---|---|
| HEAD | commit brief ini (atau `6511219` ke atas) |
| Route `undo-sent` | `1` |
| Halaman utama | `200` |
| `undo-sent` tanpa login | `401` |
| Kunci `WEBPUSH_*` terisi | `1` & `1` |
| Error baru di `laravel.log` | tidak ada |

**IT tidak perlu menekan tombol Tandai terkirim atau Batalkan di akun produksi.** Uji fungsional di HP/PWA dilakukan oleh Fai & CS setelah deploy selesai (cek ikon lonceng & kartu ajakan notifikasi di PWA HP, tab To Do di bottom nav, dialog peringatan klik Pesan 2, dan tombol Batalkan terkirim).

## Rollback

Rilis ini tanpa migrasi, jadi rollback cukup mengembalikan kode:

```bash
run "git checkout $PREV"
run "cd frontend && npm ci && npm run build"
run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
sudo systemctl reload php8.5-fpm
```
