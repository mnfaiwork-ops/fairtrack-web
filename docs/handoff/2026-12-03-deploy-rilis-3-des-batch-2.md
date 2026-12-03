# FairTrack Web — Brief Deploy Rilis 3 Desember (Batch 2) untuk Agent Tim IT

**Untuk:** Agent Tim IT (`ft.sinergisuperapp.com`)
**Dari:** Fai
**Tanggal:** 3 Desember 2026
**Commit target:** `ee0608e` (dan commit dokumen brief ini) di `origin/master` (sebelumnya di server: `a3bcc05`)

> Semua catatan dari laporan deploy Batch 1 (pukul 10:02 WIB) sudah diterapkan:
> - Perintah reload PHP-FPM memakai deteksi otomatis dari config nginx (`php8.5-fpm`).
> - Perintah `mkdir`, `chown`, dan `chmod` folder upload memakai `sudo`.
> - `/public/images/pos/*/uploads/` dan `/public/images/avatars/` sudah masuk `.gitignore`.
> - Tidak ada perubahan config nginx (`access_log` tetap dibiarkan seperti sekarang).

---

## 1. Ringkasan Perubahan (2 Commit Fitur)

1. **`8a456a6`** — Forecast Hybrid Historis (pola 3 bulan + bobot hari kerja Senin–Sabtu, Minggu libur), tool MCP read-only baru `get_forecast`, **7 foto WebP baru Reglow** (`rg-pdrn-{cl,dc,es,nc,pd,sr}.webp`, `rg-tsun-30.webp`), dan `.gitignore` folder upload POS.
2. **`ee0608e`** —
   - Halaman **Dead Customer (Lead)** (`/dead-customer`, badge pending di sidebar, ubah status/catatan & cabut tanda, export CSV).
   - Tab **Peluang Repeat** di Analisis Produk (Lead).
   - **Pengaturan Profil (Foto Profil + Ubah Password)** untuk semua role (CS, Lead/Admin, Owner) + migrasi kolom `users.avatar_path`.
   - **Desain Approval Pengajuan & Notifikasi real-time** (CS mendapat notifikasi + alert banner saat pengajuan disetujui/ditolak; Lead mendapat notifikasi + alert banner saat ada pengajuan pending).
   - **Widget Omzet Harian (Live)** di Dashboard Lead (setelah Breakdown per CS, lengkap dengan tombol **Sync Soscom**) dan kartu **Omzet Kamu Hari Ini** di Dashboard CS.
   - Menu *Import Data* dihapus dari sidebar CS; nada fanfare panjang (~2,6 detik) ditambahkan saat CS mendapat Awards.

---

## 2. Langkah Deploy (Urut, Berhenti Jika Ada yang Gagal)

```bash
APP_DIR=/var/www/fairtrack-web   # sesuaikan dengan path aplikasi di server
cd "$APP_DIR"
```

### Step 1 — Tarik kode dari `origin/master`
```bash
git status --short
# Harus kosong (jika ada file di public/images/pos/*/uploads/, sudah otomatis terabaikan setelah pull).
git pull --ff-only origin master
git log -n 3 --oneline
ls public/images/pos/reglow/*.webp | wc -l
# Ekspektasi: 24 file WebP Reglow (sebelumnya 17 + 7 baru)
```

### Step 2 — Siapkan folder upload foto profil (`public/images/avatars`)
```bash
sudo mkdir -p "$APP_DIR/public/images/avatars"
sudo chown sinergi:www-data "$APP_DIR/public/images/avatars"
sudo chmod 775 "$APP_DIR/public/images/avatars"
# Uji tulis sebagai www-data
sudo -u www-data touch "$APP_DIR/public/images/avatars/.write-test" && sudo rm "$APP_DIR/public/images/avatars/.write-test"
```

### Step 3 — Typecheck & Build SPA Frontend
```bash
cd "$APP_DIR/frontend"
npx tsc --noEmit -p .
npm run build
cd "$APP_DIR"
# Pastikan tidak ada file milik root di public/app atau storage/logs
find "$APP_DIR/public/app" "$APP_DIR/storage/logs" -user root
```

### Step 4 — Migrasi Database (1 migrasi baru) & Grant Read-Only
Migrasi baru: `2026_12_03_000002_add_avatar_path_to_users` (menambah kolom nullable `avatar_path` di tabel `users`; aman, non-destructive).
```bash
php artisan migrate --force
php artisan migrate:status | tail -n 5
php artisan fairtrack:grant-lead-readonly
```

### Step 5 — Cache Laravel & Reload PHP-FPM (deteksi otomatis)
```bash
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache

FPM=$(grep -ohE 'php[0-9.]+-fpm' "$(grep -rls "root $APP_DIR/public" /etc/nginx/ | head -1)" | head -1)
echo "reload $FPM"; sudo systemctl reload "$FPM"
```

### Step 6 — Smoke Test
```bash
DOMAIN="https://ft.sinergisuperapp.com"
curl -s -o /dev/null -w "root: %{http_code}\n" "$DOMAIN/"
curl -s -o /dev/null -w "webp-pdrn: %{http_code} %{content_type}\n" "$DOMAIN/images/pos/reglow/rg-pdrn-cl.webp"
curl -s -o /dev/null -w "cs-daily-rev (401): %{http_code}\n" "$DOMAIN/api/cs/dashboard/daily-revenue"
curl -s -o /dev/null -w "auth-avatar (401): %{http_code}\n" -X POST "$DOMAIN/api/auth/avatar"
curl -s -o /dev/null -w "lead-dead (401): %{http_code}\n" -X PUT "$DOMAIN/api/lead/dead-customers/1/status"
```
Ekspektasi:
- `root`: `200`
- `webp-pdrn`: `200 image/webp`
- `cs-daily-rev`, `auth-avatar`, `lead-dead` tanpa login: `401`

---

## 3. Format Laporan Balik ke Fai

Mohon balas ringkas dengan:
1. Commit sebelum → sesudah `git pull`
2. Jumlah file WebP di `public/images/pos/reglow/` (ekspektasi: 24) & hasil uji tulis folder `public/images/avatars`
3. Nama bundle JS baru di `public/app/index.html`
4. Hasil `php artisan migrate --force` (`2026_12_03_000002_add_avatar_path_to_users ... DONE`)
5. Nama service PHP-FPM yang di-reload & hasil smoke test Step 6

*(Setelah deploy selesai, Fai akan mengaktifkan 7 path foto baru Reglow di katalog POS produksi lewat MCP `manage_pos_products`.)*
