# Panduan Deploy FairTrack Web untuk Agent Tim IT (Rilis 2 Desember 2026)

Dokumen ini disusun untuk dijalankan oleh agent tim IT (Claude Code, Codex, Cursor, dll.) di server produksi **`ft.sinergisuperapp.com`**. Panduan ini menggabungkan seluruh pembaruan sejak rilis sebelumnya (27 Nov – 2 Des 2026), termasuk perbaikan bug dan fitur baru yang baru saja di-push ke `master`.

- **Repository**: `git@github.com:mnfaiwork-ops/fairtrack-web.git`
- **Branch**: `master`
- **Target commit terbaru**: `4257b74` (`feat(web): fitur Pengajuan diskon & gratis ongkir/produk untuk CS dan Lead/Admin`)
- **Referensi permanen di repo**: `deploy/DEPLOY-AGENT.md`

---

## 1. Ringkasan Perubahan yang Masuk pada Deploy Ini

| Commit | Tanggal | Ringkasan |
|---|---|---|
| `4257b74` | 2026-12-02 | **Fitur Pengajuan (CS ↔ Lead/Admin)**: form pengajuan diskon ongkir, diskon produk, gratis ongkir, gratis produk yang terlink otomatis ke customer & tanggal/order pembelian; dashboard CS & Lead/Admin; filter per tanggal / bulan ini / bulan lalu / custom; rekap nilai disetujui vs tidak disetujui per kategori; badge pending di sidebar Lead. **Ada migrasi tabel baru `pengajuans`**. Sudah lulus security audit (`CsScope` order & atomik delete). |
| `f0cd5fd` | 2026-12-02 | **Analisis Produk — Tab Repeat Health (khusus Lead/Admin)**: grafik & tabel kesehatan repeat purchase per SKU dengan ambang Healthy ≥ 25%, rasio beli SKU sama, rata-rata jeda repeat, dan produk pembelian selanjutnya terbanyak. |
| `6e15e6d` | 2026-12-02 | **Fix CLTV Pola Beli**: perbaikan error Postgres `GROUP BY median_gap_days` pada query Pola Beli CLTV. |
| `ca92823` | 2026-12-02 | **Dashboard Lead**: tambahan pilihan periode tanggal custom. |
| `7cb4ac6` | 2026-12-02 | **Halaman Login**: visual prisma 3D interaktif di panel kiri. |
| `94f754c` | 2026-11-30 | **Dashboard v2 & Shell Layar Lebar** untuk Lead. |
| `6559451` | 2026-11-30 | **Fix Forecast & Runrate**: perhitungan Forecast, Runrate, dan runrate MCP/API memakai hari kerja Senin–Sabtu. |
| `39ce672` – `24bd825` | 2026-11-27 | **Tampilan HP v2 (Lead & CS)**: shell mobile, nav bar bawah CS, Daily Tracker HP, bar keranjang POS, mode gelap segmen, dan perbaikan scope brand pada Laporan CS. |

> **Catatan konfigurasi**: Tidak ada perubahan variabel `.env` baru yang wajib ditambahkan pada rilis ini. Tidak ada paket sistem baru yang perlu di-install.

---

## 2. Aturan Wajib untuk Agent IT

1. **Jangan pernah mencetak, menyalin, atau mengirim isi `.env`**, password database, atau API key (Soscom, Kirimdev, Everpro).
2. **Jangan menjalankan** `migrate:fresh`, `migrate:reset`, `migrate:rollback`, `db:wipe`, `DROP`, atau `TRUNCATE` di database produksi.
3. **Jangan commit atau push** dari server produksi. Server hanya melakukan `git pull --ff-only`.
4. Jika ada langkah yang gagal dan penyebabnya tidak jelas, **berhenti segera** dan laporkan perintah terakhir, pesan error (tanpa rahasia), serta langkah terakhir yang berhasil.

---

## 3. Langkah Deploy (Jalankan Berurutan)

### Langkah 1 — Siapkan variabel & cek lingkungan

```bash
APP_DIR=/var/www/fairtrack-web      # sesuaikan jika folder repo berbeda
APP_USER=www-data                   # sesuaikan dengan user pemilik repo / php-fpm
cd "$APP_DIR"
run() { sudo -u "$APP_USER" -H "$@"; }

# Pastikan versi runtime sesuai syarat (PHP >= 8.2, Node >= 22, PostgreSQL >= 16)
php -v | head -1; node -v; npm -v; psql --version
```

### Langkah 2 — Tarik kode terbaru dari GitHub (`master`)

```bash
cd "$APP_DIR"
run git status --short              # HARUS kosong. Jika ada perubahan lokal, berhenti & laporkan.
run git fetch origin
run git log --oneline HEAD..origin/master
PREV=$(git rev-parse HEAD); echo "Commit sebelum deploy: $PREV"
run git pull --ff-only origin master
git log --oneline -3                # Pastikan HEAD minimal di 4257b74
```

*(Simpan nilai `PREV` untuk berjaga-jaga jika perlu rollback.)*

### Langkah 3 — Dependensi PHP & Build Frontend SPA

`public/app` tidak disimpan di git, sehingga frontend **wajib** di-build di server setiap kali deploy. Jangan hapus `frontend/node_modules` karena dipakai oleh `fairtrack:derived-refresh`.

```bash
cd "$APP_DIR"
run composer install --no-dev --optimize-autoloader --no-interaction

cd "$APP_DIR/frontend"
run npm ci
run npx tsc --noEmit -p .           # HARUS 0 error. Jika gagal, JANGAN build dan laporkan.
run npm run build

cd "$APP_DIR"
ls -la public/app/index.html public/app/sw.js public/app/manifest.webmanifest
```

### Langkah 4 — Migrasi Database & Grant Role Read-Only

Rilis ini menambah tabel baru **`pengajuans`** (`2026_12_02_000001_create_pengajuans_table`).

```bash
cd "$APP_DIR"
run php artisan migrate:status | tail -15
run php artisan migrate --force
run php artisan fairtrack:grant-lead-readonly
```

> **Cek**: `2026_12_02_000001_create_pengajuans_table` harus berstatus `Ran`, dan `fairtrack:grant-lead-readonly` harus selesai tanpa error.

### Langkah 5 — Refresh Cache Laravel & Reload PHP-FPM

```bash
cd "$APP_DIR"
run php artisan optimize:clear
run php artisan config:cache
run php artisan route:cache
run php artisan view:cache

# Reload php-fpm sesuai versi yang dipakai server block nginx FairTrack
FPM=$(grep -ohE 'php[0-9.]+-fpm' "$(grep -rls "root $APP_DIR/public" /etc/nginx/ | head -1)" | head -1)
echo "Reloading: $FPM"
sudo systemctl reload "$FPM"
```

### Langkah 6 — Cek Kesehatan Layanan & Izin Folder

```bash
# 1. Pastikan web & API merespons normal
curl -fsS -I https://ft.sinergisuperapp.com | head -5
curl -s -o /dev/null -w "GET /api/auth/me -> HTTP %{http_code} (harus 401)\n" https://ft.sinergisuperapp.com/api/auth/me
curl -s -o /dev/null -w "GET /api/cs/pengajuan -> HTTP %{http_code} (harus 401)\n" https://ft.sinergisuperapp.com/api/cs/pengajuan
curl -s -o /dev/null -w "GET /api/lead/pengajuan -> HTTP %{http_code} (harus 401)\n" https://ft.sinergisuperapp.com/api/lead/pengajuan

# 2. Pastikan cron scheduler masih aktif
sudo crontab -u "$APP_USER" -l | grep 'schedule:run' || echo "PERINGATAN: CRON BELUM ADA"

# 3. Pastikan izin storage & bootstrap/cache aman
WEB_USER=$(ps -eo user,cmd | awk '/[p]hp-fpm: pool/ {print $1; exit}')
WEB_GROUP=$(id -gn "$WEB_USER")
sudo find storage bootstrap/cache \( -not -group "$WEB_GROUP" -o -not -perm -g+w \) | head -5

# 4. Cek log Laravel terakhir (pastikan tidak ada error baru setelah reload)
tail -n 30 storage/logs/laravel.log 2>/dev/null || echo "Belum ada log error"
```

---

## 4. Checklist Verifikasi Fungsional Pasca-Deploy

Bisa dicek cepat lewat browser (hard refresh `Ctrl+Shift+R` agar service worker/SPA memuat bundle terbaru):

1. **Login**: Halaman login tampil normal (termasuk panel kiri baru) dan login berhasil.
2. **Dashboard Lead**: Dashboard v2 terbuka normal; filter periode **Custom** bisa dipilih dan memuat angka tanpa error.
3. **CLTV → Pola Beli**: Halaman terbuka dan tidak muncul error SQL `median_gap_days`.
4. **Forecast & MoM/Runrate**: Angka runrate & forecast memakai hari kerja Senin–Sabtu.
5. **Analisis Produk (Lead/Admin)**:
   - Buka tab **Repeat Health**.
   - Grafik horizontal bar dengan garis batas **Target Healthy (25%)** dan tabel detail tampil normal.
   - *(Konfirmasi: di akun CS, tab Repeat Health memang sengaja tidak ditampilkan.)*
6. **Pengajuan (CS & Lead/Admin)**:
   - Di akun **CS**: menu **Pengajuan** muncul di sidebar (`Follow Up & Retensi`), tombol **Buat Pengajuan** bisa mencari customer milik CS, menampilkan order terbaru customer, dan mengirim pengajuan.
   - Di akun **Lead/Admin**: menu **Pengajuan** muncul di sidebar (`CS & Retensi`) dengan badge jumlah pending; filter **Bulan Ini / Bulan Lalu / Per Tanggal / Custom** berfungsi; tabel **Rekap per Kategori** menampilkan nilai disetujui vs tidak disetujui; aksi **Setujui / Tolak** + catatan info tersimpan dan langsung terlihat di sisi CS.
   - *(Jika membuat data uji di produksi, batalkan/hapus data uji tersebut setelah selesai dicek.)*

---

## 5. Prosedur Rollback (Jika Terjadi Kendala Fatal)

Jika setelah deploy aplikasi tidak bisa berjalan dan perlu kembali ke commit sebelum deploy (`$PREV`):

```bash
cd "$APP_DIR"
run git checkout "$PREV"
run composer install --no-dev --optimize-autoloader --no-interaction
cd "$APP_DIR/frontend" && run npm ci && run npm run build
cd "$APP_DIR"
run php artisan optimize:clear
run php artisan config:cache
run php artisan route:cache
run php artisan view:cache
sudo systemctl reload "$FPM"
```

> **Penting**: **JANGAN** menjalankan `php artisan migrate:rollback` saat rollback. Tabel baru `pengajuans` tidak mengganggu kode versi sebelumnya dan aman dibiarkan tetap ada.

---

## 6. Format Laporan Penutup (Kirim ke Fai)

Setelah selesai, kirim laporan singkat berisi:
1. Commit sebelum deploy (`PREV`) dan commit sesudah deploy (`HEAD`).
2. Hasil `npx tsc --noEmit` dan `npm run build` (sukses / gagal).
3. Daftar migrasi yang baru dijalankan (`2026_12_02_000001_create_pengajuans_table`) + hasil `fairtrack:grant-lead-readonly`.
4. Versi `php-fpm` yang di-reload dan status cek HTTP endpoint (`/api/auth/me`, `/api/cs/pengajuan`, `/api/lead/pengajuan`).
5. Status cron `schedule:run` dan apakah ada error di `storage/logs/laravel.log`.
