# Impor data FairTrack Lead → FairTrack Web (Task 0.3)

> **Penting — DB yang sudah berisi data (produksi):** `fairtrack:import-lead` di bawah ini **hanya** untuk database kosong (karena mempertahankan `id` asli SQLite dan memakai `insertOrIgnore`). Untuk menggabungkan histori FairTrack Lead ke server FairTrack Web yang sudah berisi data produksi (dengan aturan "web menang" dan ID baru dari sequence), gunakan `php artisan fairtrack:merge-lead-history <snapshot.db>` sesuai brief `docs/handoff/2026-12-08-brief-IT-transisi-histori-lead.md`.

Data asli dijalankan di PC kantor / server, **bukan** di laptop pribadi (keputusan #15, NDA).

## Prasyarat

- PHP 8.2 dengan driver SQLite: `sudo apt install php8.2-sqlite3` (cek: `php -m | grep pdo_sqlite`).
- Database Postgres FairTrack Web sudah di-`migrate`.
- Ambil snapshot diam dengan backup API SQLite. App FairTrack Lead **tidak perlu ditutup**:
  backup ini ikut membawa isi WAL yang sudah di-commit, beda dengan `cp` yang bisa menyalin
  file setengah tertulis. Di PC kantor `/tmp` itu tmpfs (RAM), jadi simpan snapshot di disk:

```bash
mkdir -p ~/.cache/fairtrack-web-etl && chmod 700 ~/.cache/fairtrack-web-etl
sqlite3 "file:$HOME/.config/com.sinergigroup.fairtrack-lead/fairtrack-lead.db?mode=ro" \
  ".backup '$HOME/.cache/fairtrack-web-etl/lead-snapshot.db'"
sqlite3 ~/.cache/fairtrack-web-etl/lead-snapshot.db "pragma integrity_check"   # harus: ok
```

Contoh perintah di bawah memakai `/tmp/lead-snapshot.db`; ganti dengan path snapshot di atas.

## Jalankan

1. Uji dulu tanpa menyimpan apa pun:

```bash
php artisan fairtrack:import-lead /tmp/lead-snapshot.db --dry-run
```

2. Kalau laporan masuk akal, jalankan sungguhan:

```bash
php artisan fairtrack:import-lead /tmp/lead-snapshot.db
```

Semua dalam satu transaksi: kalau ada error, tidak ada yang tersimpan. Aman diulang: id asli
dipertahankan dan baris yang sudah ada dilewati, jadi menjalankan ulang dengan snapshot yang
lebih baru hanya menambah baris baru.

3. Gabungkan resi kembar warisan Lead (baris placeholder `order_id = 0` + baris asli untuk resi
   yang sama; 13 resi pada data 21 Okt 2026). Jadwal yang sudah dikerjakan CS dipindah ke order
   asli, sisanya yang dobel dihapus:

```bash
php artisan fairtrack:merge-placeholder-orders --dry-run
php artisan fairtrack:merge-placeholder-orders
```

4. Buat akun CS dari `cs_name` historis (password sementara tampil sekali, simpan aman):

```bash
php artisan fairtrack:map-cs-accounts --dry-run
php artisan fairtrack:map-cs-accounts
```

## Membaca laporan

| Kolom | Arti |
|---|---|
| Baris sumber | jumlah baris di SQLite |
| Masuk | baris yang benar-benar tersimpan |
| Sudah ada/dobel | dilewati karena id/unique key sudah ada (normal saat diulang) |
| Dilewati (wajib kosong/FK yatim) | kolom wajib di Postgres kosong di sumber (mis. kategori broadcast NULL), atau FK wajib menunjuk induk yang tidak ada |
| Kolom sumber tidak dibawa | kolom SQLite yang tidak ada di skema web — **cek kalau tidak kosong** |

Peringatan "Tanggal tak terbaca" berarti nilai tanggal bukan ISO atau DD/MM/YYYY; nilainya jadi
NULL (atau default kolom).

Peringatan "FK yatim" berarti baris menunjuk induk yang tidak ada (SQLite tidak menegakkan FK).
Kolom FK yang boleh kosong diisi NULL; kolom FK wajib → barisnya dilewati.

Tabel yang sengaja tidak dibawa: `lead_users`, `cs_users`, `accounts` (akun dibuat ulang lewat
manajemen akun), `cs_db_imports`, `lead_db_imports` (mati karena merge), `customer_btyd_next`
(staging BTYD).

## Verifikasi setelah impor

- Bandingkan jumlah baris per tabel di laporan dengan sumber (Masuk + dilewati = Baris sumber).
- Spot-check beberapa customer & order di app desktop vs Postgres (nama, tanggal, total).
- Mapping `cs_name` → akun dilakukan terpisah setelahnya (PRD pertanyaan terbuka #2).

Uji di laptop (data dummy dari skema 10 Okt): 27 tabel cocok tanpa kolom hilang; 200 ribu
order (154 MB) terimpor ±17 detik.
