---
type: brief
tags: [fairtrack-web, migrasi-db, fairtrack-lead, it, transisi]
date: 2026-12-08
---

# FairTrack Web: brief IT transisi histori DB Lead ke produksi

- **Untuk:** agent IT yang bekerja di server produksi
- **Dari:** Fai (pemilik aplikasi)
- **Tanggal:** 8 Desember 2026
- **Server:** Sinergi-Perpack `202.74.74.95`, domain `https://ft.sinergisuperapp.com`, folder `/var/www/fairtrack-web`
- **Repo:** `mnfaiwork-ops/fairtrack-web`, branch `master`
- **Estimasi jendela pemeliharaan:** **20–30 menit** (berdasarkan gladi data penuh 908 MB: total eksekusi seluruh perintah A4 ± **7,7 menit**, ditambah waktu backup, verifikasi angka, dan buffer)

> **PENTING — Penggantian prosedur lama:** Bagian C brief 30 November (`2026-11-30 ... pindah data`) dan `deploy/DEPLOY-AGENT.md` bagian 9 (timpa DB produksi dengan dump PC kantor) **TIDAK BERLAKU LAGI** untuk transisi ini. Produksi tetap dipertahankan ("web menang"); command baru `fairtrack:merge-lead-history` hanya menambah data histori Lead (2022–Sep 2026) dengan ID baru dari sequence tanpa menimpa baris produksi yang sudah ada.

---

## 1. Aturan

1. Jangan mencetak, menyalin, atau mengirim isi `.env`, `APP_KEY`, password DB, atau API key.
2. Jalankan `php artisan` sebagai `$APP_USER` (`sinergi`), tidak sebagai `root`. (Perintah `pg_dump`, `psql`, `systemctl`, dan pengelolaan file di `/root/` memakai `sudo`/`root`).
3. Jangan commit, push, atau mengubah kode di server.
4. Jangan menjalankan `dropdb fairtrack_web`, `migrate:fresh`, `migrate:reset`, atau `migrate:rollback` (kecuali jalur rollback resmi di bagian 6).
5. Jangan pernah menjalankan `fairtrack:import-lead` ke produksi (command itu hanya untuk DB kosong).
6. Kalau hasil satu langkah tidak sesuai kriteria atau muncul `PERINGATAN` pada `orders >= 2026-10-01`, **berhenti** dan laporkan ke Fai sebelum lanjut.

---

## 2. Variabel sesi & prasyarat

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=sinergi
DB_NAME=fairtrack_web
DB_OWNER=fairtrack
TGL=$(date +%Y%m%d)
LEAD_DB=/srv/ftw-transisi/lead.db
REPORT_DIR=/srv/ftw-transisi/reports-$TGL
BACKUP_FILE=/root/backup-sebelum-transisi-$TGL.dump

cd "$APP_DIR"
run() { sudo -u "$APP_USER" -H "$@"; }
```

### Cek prasyarat (wajib semua lolos sebelum mulai)

```bash
# 1. Kode commit transisi sudah ter-deploy & migrasi terbaru sudah jalan
run git status --short                         # harus kosong
run php artisan list fairtrack | grep merge-lead-history  # harus muncul fairtrack:merge-lead-history
php -m | grep -i pdo_sqlite                    # harus muncul pdo_sqlite

# 2. File snapshot Lead sudah ada, izin 600, integritas ok
ls -lh "$LEAD_DB"                              # ~900+ MB
stat -c '%a' "$LEAD_DB"                        # harus 600 (dan bisa dibaca $APP_USER saat eksekusi, lihat langkah 4)
sqlite3 "file:$LEAD_DB?mode=ro" "pragma integrity_check"  # harus: ok

# 3. Sisa disk partisi PostgreSQL dan /root minimal 6 GB
df -h /var/lib/postgresql /root                # Avail >= 6G

mkdir -p "$REPORT_DIR" && chmod 700 "$REPORT_DIR"
```

*(Catatan izin file snapshot: karena `php artisan` berjalan sebagai `$APP_USER`, pastikan `$APP_USER` punya izin baca read-only ke `$LEAD_DB` selama proses, misalnya `chown "$APP_USER:$APP_USER" "$LEAD_DB" && chmod 600 "$LEAD_DB"`, dan `chown "$APP_USER:$APP_USER" "$REPORT_DIR"`.)*

---

## 3. Langkah eksekusi

### Step 1 — Backup penuh DB produksi sebelum transisi

```bash
sudo -u postgres pg_dump -Fc -d "$DB_NAME" | sudo sh -c "umask 077; cat > '$BACKUP_FILE'"
ls -lh "$BACKUP_FILE"                          # pastikan ukuran wajar (puluhan/ratusan MB, tidak 0 byte)
pg_restore --list "$BACKUP_FILE" >/dev/null && echo "OK: backup terbaca"
```

### Step 2 — Simpan angka acuan SEBELUM transisi (`before`)

Salin dan simpan output query berikut untuk dicocokkan di Step 5:

```bash
sudo -u postgres psql -d "$DB_NAME" -c "
SELECT to_char(order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') AS bulan,
       brand,
       count(*) AS order_sah,
       round(COALESCE(sum(COALESCE(finance_value, total - COALESCE(shipping_fee,0) - COALESCE(cod_fee,0))), 0)::numeric, 2) AS gmv,
       count(*) FILTER (WHERE cs_retention_name IS NOT NULL AND trim(cs_retention_name) <> '') AS order_repeat
FROM orders
WHERE order_at >= '2026-10-01 00:00:00+07'
  AND COALESCE(status_order, '') NOT IN ('cancelled', 'returned')
  AND COALESCE(status_fulfillment, '') NOT IN ('cancelled', 'request_cancel', 'request_return')
GROUP BY 1, 2
ORDER BY 1, 2;
" | tee "$REPORT_DIR/before-oct-dec.txt"
```

### Step 3 — Hentikan cron sementara & tunggu proses `artisan` selesai

Endpoint web (termasuk webhook callback Everpro) **tetap menyala** — callback yang masuk selama jendela ini otomatis tersimpan di tabel `everpro_callbacks` dan akan diproses di Step 6.

```bash
# Beri tanda # sementara pada baris schedule:run di crontab $APP_USER (atau /etc/cron.d/fairtrack)
sudo -u "$APP_USER" crontab -l                 # catat baris schedule:run, lalu komentari sementara dengan crontab -e

# Tunggu sampai tidak ada proses artisan (soscom-sync, kirimdev-sync, derived-refresh, queue:work) yang berjalan
pgrep -af 'php.*artisan' || echo "Tidak ada proses artisan aktif — siap lanjut."
```

### Step 4 — Jalankan urutan transisi (dry-run dulu, lalu sungguhan)

**4a. Dry-run `merge-lead-history` dulu (estimasi ±2,5 menit):**

```bash
cd "$APP_DIR"
time run php -d memory_limit=3G artisan fairtrack:merge-lead-history "$LEAD_DB" --dry-run --report="$REPORT_DIR/dry.json"
```

**Titik berhenti (cek sebelum lanjut ke 4b):**
- Pastikan exit code 0 dan cek `new_orders_by_month_brand` di `$REPORT_DIR/dry.json`. **Jika ada order baru mulai Oktober 2026 (`>= 2026-10`) atau muncul `PERINGATAN`, berhenti dan kirim angkanya ke Fai sebelum eksekusi sungguhan.**
- Bandingkan angka dry-run dengan acuan gladi (puncak RAM saat gladi: **233 MB**; angka wajar sedikit berbeda jika snapshot lebih baru):
  - `orders` baru ≈ 379 rb (hampir semuanya sebelum 30 Sep 2026)
  - `customers` baru ≈ 198 rb
  - `todos` baru ≈ 39, `todo_customers` baru ≈ 175 rb
  - `everpro_blasts` baru ≈ 180 rb (sisanya sudah ada/dobel)
  - `kirimdev_conversations` ≈ 20 rb, `kirimdev_messages` ≈ 174 rb
- Jika ada angka janggal atau `PERINGATAN`, **berhenti dan laporkan ke Fai**.

**4b. Eksekusi sungguhan urutan penuh A4 (estimasi total ±5,5 menit):**

```bash
cd "$APP_DIR"
time run php -d memory_limit=3G artisan fairtrack:merge-lead-history "$LEAD_DB" --report="$REPORT_DIR/run.json"
time run php -d memory_limit=3G artisan fairtrack:merge-desktop-status "$LEAD_DB" --dry-run
time run php -d memory_limit=3G artisan fairtrack:merge-desktop-status "$LEAD_DB"
time run php -d memory_limit=3G artisan fairtrack:merge-placeholder-orders --dry-run
time run php -d memory_limit=3G artisan fairtrack:merge-placeholder-orders
time run php -d memory_limit=3G artisan fairtrack:derived-refresh --only=rfm,cltv,btyd,funnel
```

*(Estimasi per perintah dari gladi: `merge-lead-history` ±144 dtk, `merge-desktop-status` ±11 dtk, `merge-placeholder-orders` ±0,3 dtk, `derived-refresh` ±160 dtk.)*

### Step 5 — Verifikasi angka SESUDAH transisi (wajib semua cocok)

```bash
# 1. Cek Okt-Des: HARUS IDENTIK 100% sampai rupiah terakhir dengan Step 2!
sudo -u postgres psql -d "$DB_NAME" -c "
SELECT to_char(order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') AS bulan,
       brand,
       count(*) AS order_sah,
       round(COALESCE(sum(COALESCE(finance_value, total - COALESCE(shipping_fee,0) - COALESCE(cod_fee,0))), 0)::numeric, 2) AS gmv,
       count(*) FILTER (WHERE cs_retention_name IS NOT NULL AND trim(cs_retention_name) <> '') AS order_repeat
FROM orders
WHERE order_at >= '2026-10-01 00:00:00+07'
  AND COALESCE(status_order, '') NOT IN ('cancelled', 'returned')
  AND COALESCE(status_fulfillment, '') NOT IN ('cancelled', 'request_cancel', 'request_return')
GROUP BY 1, 2
ORDER BY 1, 2;
" | tee "$REPORT_DIR/after-oct-dec.txt"

diff -u "$REPORT_DIR/before-oct-dec.txt" "$REPORT_DIR/after-oct-dec.txt" && echo "OK: Okt-Des IDENTIK"

# 2. Ringkasan jumlah baris, tahun order, repeat customer, dead_customers, todos, everpro
sudo -u postgres psql -d "$DB_NAME" -c "
SELECT 'orders' AS tbl, count(*) FROM orders
UNION ALL SELECT 'customers', count(*) FROM customers
UNION ALL SELECT 'onboarding', count(*) FROM onboarding
UNION ALL SELECT 'follow_ups', count(*) FROM follow_ups
UNION ALL SELECT 'everpro_blasts', count(*) FROM everpro_blasts
UNION ALL SELECT 'return_alerts', count(*) FROM return_alerts
UNION ALL SELECT 'return_handling_events', count(*) FROM return_handling_events
UNION ALL SELECT 'daily_tracker', count(*) FROM daily_tracker
UNION ALL SELECT 'cs_achievements', count(*) FROM cs_achievements
UNION ALL SELECT 'dead_customers', count(*) FROM dead_customers
UNION ALL SELECT 'todos', count(*) FROM todos
UNION ALL SELECT 'todo_customers', count(*) FROM todo_customers
UNION ALL SELECT 'broadcast_lists', count(*) FROM broadcast_lists
UNION ALL SELECT 'broadcast_list_members', count(*) FROM broadcast_list_members
UNION ALL SELECT 'kirimdev_conversations', count(*) FROM kirimdev_conversations
UNION ALL SELECT 'kirimdev_messages', count(*) FROM kirimdev_messages
UNION ALL SELECT 'sku_prices', count(*) FROM sku_prices
UNION ALL SELECT 'saved_segments', count(*) FROM saved_segments;
"

# 3. Cek min(first_order_at), repeat customers, distribusi RFM, dan everpro duplikat non-NULL
sudo -u postgres psql -d "$DB_NAME" -c "
SELECT min(first_order_at AT TIME ZONE 'Asia/Jakarta') AS min_first_order_at,
       count(*) FILTER (WHERE total_orders > 1) AS repeat_customers
FROM customers;

SELECT COALESCE(brand,'null') AS brand, COALESCE(rfm_segment,'null') AS seg, count(*)
FROM customers GROUP BY 1, 2 ORDER BY 1, 3 DESC;

SELECT count(*) AS everpro_dup_non_null FROM (
  SELECT to_number, broadcast_name, created_at_wib
  FROM everpro_blasts
  WHERE to_number IS NOT NULL AND broadcast_name IS NOT NULL AND created_at_wib IS NOT NULL
  GROUP BY 1, 2, 3 HAVING count(*) > 1
) x;
"

# 4. Pastikan hak baca fairtrack_lead_ro tetap utuh
run php artisan fairtrack:grant-lead-readonly
```

**Kriteria lulus wajib:**
1. `diff` Okt–Des kosong (**identik** sampai rupiah terakhir). Satu rupiah beda → **jangan langsung rollback**; kirim selisihnya ke Fai dulu dan tunggu keputusan dengan cron tetap mati. Rollback (bagian 4) dijalankan setelah disetujui Fai.
2. `orders` ≈ 400 rb+, `customers` ≈ 215 rb+, `min_first_order_at` = `2022-12-31`, `repeat_customers` ≈ 68 rb.
3. `dead_customers` ≈ 326, `todos` ≈ 39, `todo_customers` ≈ 175 rb.
4. `everpro_dup_non_null` = **0**.
5. RFM terdistribusi wajar (ada `lost`, `at_risk`, `new_customer`, `developing`, `loyal`, `active`).

### Step 6 — Nyalakan cron lagi & proses callback Everpro yang tertunda

```bash
# Hapus tanda # pada baris schedule:run di crontab $APP_USER
sudo -u "$APP_USER" crontab -e

# Proses seluruh callback Everpro yang masuk selama jendela transisi
cd "$APP_DIR"
run php artisan queue:work --stop-when-empty

# Smoke test cepat
curl -s -o /dev/null -w 'halaman utama: %{http_code}\n' https://ft.sinergisuperapp.com/
curl -s -o /dev/null -w 'health: %{http_code}\n' https://ft.sinergisuperapp.com/up
```

### Step 7 — Bersihkan snapshot (HANYA setelah Fai menyatakan selesai)

```bash
shred -u "$LEAD_DB"
```

---

## 4. Prosedur Rollback (jika kriteria Step 5 gagal)

```bash
# 1. Pastikan cron masih mati
# 2. Restore backup Step 1 ke DB baru
sudo -u postgres createdb -O "$DB_OWNER" "${DB_NAME}_rollback"
sudo -u postgres pg_restore --no-owner --role="$DB_OWNER" -d "${DB_NAME}_rollback" "$BACKUP_FILE"

# 3. Hentikan php8.5-fpm sementara (catatan: pd.amura.id & pd.reglow.id ikut mati sebentar), tukar nama DB, nyalakan lagi
sudo systemctl stop php8.5-fpm
sudo -u postgres psql -d postgres -c "
  SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();
  ALTER DATABASE \"${DB_NAME}\" RENAME TO \"${DB_NAME}_failed_${TGL}\";
  ALTER DATABASE \"${DB_NAME}_rollback\" RENAME TO \"${DB_NAME}\";
"
sudo systemctl start php8.5-fpm

# 4. Nyalakan cron lagi, proses queue tertunda, lalu laporkan ke Fai
sudo -u "$APP_USER" crontab -e
cd "$APP_DIR" && run php artisan queue:work --stop-when-empty
```

---

## 5. Format laporan ke Fai

```
Transisi histori Lead ke produksi (<tanggal jam WIB>): <BERHASIL / ROLLBACK>
- Backup sebelum transisi: <nama file & ukuran>
- Waktu eksekusi:
  - merge-lead-history (dry-run / real): <detik> / <detik>
  - merge-desktop-status (dry-run / real): <detik> / <detik>
  - merge-placeholder-orders: <detik>
  - derived-refresh: <detik>
- Cek Okt-Des identik: <YA / TIDAK>
- Jumlah akhir: orders <n>, customers <n>, dead_customers <n>, todos/todo_customers <n>/<n>, everpro_blasts <n> (dup non-null: <n>)
- Todo tanpa akun CS: <isi dari output merge-lead-history>
- Cron aktif kembali & queue:work selesai: <YA / TIDAK>
- Error di log: <ringkas atau "tidak ada">
```
