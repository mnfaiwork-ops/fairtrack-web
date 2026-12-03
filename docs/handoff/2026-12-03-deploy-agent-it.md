---
type: brief
tags: [fairtrack-web, deploy, it, pos, notifikasi, everpro-csv, soscom-realtime]
date: 2026-12-03
---

# FairTrack Web: brief deploy rilis 3 Des (POS WebP + Bundle 7 Tier + MCP + Auto COD, Revamp Segmentasi, Peluang Repeat SKU, Notifikasi Real-Time, Soscom 5 Menit & Export CSV Everpro)

Untuk: agent IT yang bekerja di server produksi
Dari: Fai (pemilik aplikasi)
Tanggal: 3 Desember 2026
Server: Sinergi-Perpack `202.74.74.95`, domain `https://ft.sinergisuperapp.com`, folder `/var/www/fairtrack-web`
Repo: `mnfaiwork-ops/fairtrack-web`, branch `master`

## 0. Ringkasan perubahan rilis 3 Desember 2026

Rilis ini membawa pembaruan besar pada sisi CS, Lead, MCP Owner, dan sinkronisasi:

1. **POS & Katalog CS (Adopsi AmuraPOS + ReglowPOS ke Design System FTWeb)**:
   - 38 foto produk SKU Amura & Reglow dikonversi ke **WebP transparan (RGBA)** 400×400 (~12 KB/file) di `public/images/pos/{amura,reglow}/` (termasuk Amura Ginseng PDRN & Double Action Body Serum).
   - Skema `products` & `bundles` diperluas (`sku`, `category`, `image_path`, `updated_at`, `updated_by`) + **7 tingkat harga lengkap di Bundle** (`display_price`, `end_user_price`, `level_1`–`level_5`). Migrasi otomatis memetakan foto WebP, SKU, dan kategori ke produk eksisting.
   - Kartu bundle otomatis merangkai kolase foto SKU penyusun, dukungan edit manual & upload foto WebP (`POST /api/pos/upload-image` memakai PHP GD), **Auto COD Fee 3,33% gross-up** (`floor(base × 0,0333 / 0,9667)`), serta cache katalog (`Cache::remember` + client stale-while-revalidate) agar muat instan.
   - **MCP Owner Write Tools baru**: `manage_pos_products` dan `manage_pos_bundles` (pola `preview → apply=true`, partial update, audit log).
   - **Hanya di sisi CS** (tidak tampil di navigasi Lead).
2. **Revamp Box Segmentasi (CS)**: mengganti 7 kartu `border-left` warna-warni menjadi *Unified Minimalist Strip* dengan *stacked proportion bar* & hairline divider.
3. **Analisis Produk (CS) — Tab #1 `Peluang Repeat`**: tab pertama/default baru menampilkan persentase kemungkinan pelanggan beli lagi per SKU, rata-rata jarak repeat, dan SKU lanjutan.
4. **Sistem Notifikasi Real-Time & Audio Alert (CS + Lead)**:
   - Endpoint `GET /api/notifications` + komponen topbar kanan (`🔔 Notifikasi` di CS, `🔔 Alert` di Lead) + *Floating Live Toast* + 3 profil nada Web Audio API.
   - **CS**: alert paket bermasalah di jalan (`return_alerts`), reminder CP1/CP2/CP4/CP5 (**kecuali CP3**) tiap Senin–Sabtu pukul ≥ 14.00 WIB, dan notifikasi reward/achievement harian.
   - **Lead**: alert CS yang order MTD-nya turun ≥ 15% vs bulan lalu dan CS yang tertinggal < 70% dari runrate target bulanan.
5. **Near Real-Time Soscom Sync (5 Menit)**: lapis `fairtrack:soscom-sync realtime` (14 hari terakhir) dijadwalkan otomatis tiap **5 menit pada jam kerja 07:00–21:00 WIB** di `routes/console.php`.
6. **Export CSV Everpro + External Read API v1**:
   - Tombol **`Export CSV`** (dengan filter `Dari tanggal` s/d `Sampai tanggal`) di halaman *Everpro Blast* (`GET /api/lead/everpro/export-csv`) yang menghasilkan `.csv` persis format asli Everpro (`"broadcast","from","to","status","reason","msg","created_at_wib"`).
   - Endpoint API v1 baru `GET /api/v1/everpro/blasts` (scope `sync:read`, dukung `format=json` dan `format=csv`) untuk ditarik oleh FT Lead Offline.
7. **Security Audit Fixes**:
   - Penutupan *cross-brand access* pada `PosController::catalog()` dan `PosController::import()` (akun CS terkunci ke `brand_scope`-nya).
   - Batas dimensi pixel (`maks 25 MP`) sebelum decode GD pada `PosController::uploadImage()` (cegah OOM decompression bomb) + header `X-Content-Type-Options: nosniff` pada export CSV.

Tidak ada perubahan `composer.json`, `package.json`, atau `.env`, sehingga tidak perlu `composer install` atau `npm ci`. **Ada 1 migrasi baru** (`2026_12_03_000001_extend_pos_catalog_and_bundle_pricing`), aset gambar baru di `public/images/pos/`, perubahan PHP, dan perubahan frontend SPA.

## 1. Aturan

1. Jangan mencetak, menyalin, atau mengirim isi `.env`, `APP_KEY`, password DB, atau API key.
2. Jalankan `git`, `npm`, dan `php artisan` sebagai `$APP_USER` (`sinergi`), tidak sebagai root.
3. Jangan commit, push, atau mengubah kode di server.
4. Jangan menghapus `frontend/node_modules`.
5. Jangan menjalankan `dropdb`, `migrate:fresh`, `migrate:reset`, atau `migrate:rollback`.
6. Kalau hasil satu langkah tidak sesuai yang tertulis, berhenti dan laporkan ke Fai.

## 2. Variabel sesi

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=sinergi
WEB_USER=www-data
cd "$APP_DIR"
run() { sudo -u "$APP_USER" -H "$@"; }
D=https://ft.sinergisuperapp.com
```

## 3. Langkah Deploy

### Step 1 — Tarik kode dari `origin/master`

```bash
run git status --short                         # harus kosong; kalau ada isi, berhenti dan laporkan
PREV=$(run git rev-parse --short HEAD); echo "sebelum: $PREV"
run git fetch origin
run git log --oneline HEAD..origin/master      # catat commit yang masuk
run git pull --ff-only origin master
run git log --oneline -4
ls -1 public/images/pos/amura/*.webp | wc -l   # diharapkan 21
ls -1 public/images/pos/reglow/*.webp | wc -l  # diharapkan 17
```

### Step 2 — Cek PHP GD WebP & izin folder upload foto POS

Endpoint `POST /api/pos/upload-image` memakai PHP GD (`imagewebp`) dan menulis ke `public/images/pos/{amura,reglow}/uploads/`.

```bash
php -r "echo 'GD: '.(extension_loaded('gd') ? 'OK' : 'MISSING').', WEBP: '.(function_exists('imagewebp') ? 'OK' : 'MISSING').PHP_EOL;"
mkdir -p "$APP_DIR/public/images/pos/amura/uploads" "$APP_DIR/public/images/pos/reglow/uploads"
chown -R "$APP_USER:$WEB_USER" "$APP_DIR/public/images/pos/amura/uploads" "$APP_DIR/public/images/pos/reglow/uploads"
chmod -R 775 "$APP_DIR/public/images/pos/amura/uploads" "$APP_DIR/public/images/pos/reglow/uploads"
```

*(Jika `GD` atau `WEBP` bernilai `MISSING`, laporkan ke Fai — fitur upload gambar baru butuh paket `php8.x-gd`.)*

### Step 3 — Build frontend SPA ke `public/app`

```bash
cd "$APP_DIR/frontend"
run npx tsc --noEmit -p .                      # harus 0 error; kalau gagal, berhenti dan laporkan
run npm run build
cd "$APP_DIR"
grep -o 'assets/index-[^"]*\.js' public/app/index.html
find "$APP_DIR/public/app" "$APP_DIR/storage/logs" -user root 2>/dev/null | head   # harus kosong
```

### Step 4 — Migrasi database & hak baca role `fairtrack_lead_ro`

```bash
cd "$APP_DIR"
run php artisan migrate --force                # menjalankan 2026_12_03_000001_extend_pos_catalog_and_bundle_pricing
run php artisan fairtrack:grant-lead-readonly
```

### Step 5 — Segarkan cache Laravel & reload PHP-FPM

```bash
cd "$APP_DIR"
run php artisan optimize:clear
run php artisan config:cache
run php artisan route:cache
run php artisan view:cache
systemctl reload php8.3-fpm 2>/dev/null || systemctl reload php8.2-fpm 2>/dev/null || systemctl reload php8.4-fpm
```

### Step 6 — Verifikasi scheduler & smoke test produksi

```bash
cd "$APP_DIR"
run php artisan schedule:list | grep -E 'soscom-sync|kirimdev-sync|derived'
# Pastikan baris `fairtrack:soscom-sync realtime` tampil dengan jadwal */5 * * * * (07:00-21:00 Asia/Jakarta)

curl -fsSI "$D/" | head -n 3                                          # HTTP 200
curl -fsSI "$D/images/pos/amura/am-ngs-20.webp" | head -n 3           # HTTP 200 (WebP transparan)
curl -s -o /dev/null -w "notifications_noauth=%{http_code}\n" "$D/api/notifications"          # harus 401
curl -s -o /dev/null -w "everpro_csv_noauth=%{http_code}\n" "$D/api/lead/everpro/export-csv?brand=amura" # harus 401
curl -s -o /dev/null -w "v1_everpro_noauth=%{http_code}\n" "$D/api/v1/everpro/blasts?brand=amura"        # harus 401
```

## 4. Format laporan ke Fai

Setelah Step 1–6 selesai, kirim laporan singkat berisi:
1. Commit sebelum & sesudah `git pull`.
2. Status `GD` & `WEBP`.
3. Nama file bundle baru dari `public/app/index.html`.
4. Output `php artisan migrate --force` dan `schedule:list` (`soscom-sync realtime`).
5. Hasil seluruh smoke test `curl` di Step 6.
