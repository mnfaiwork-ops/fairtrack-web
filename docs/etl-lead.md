# Impor data FairTrack Lead → FairTrack Web (Task 0.3)

Data asli dijalankan di PC kantor / server, **bukan** di laptop pribadi (keputusan #15, NDA).

## Prasyarat

- PHP 8.2 dengan driver SQLite: `sudo apt install php8.2-sqlite3` (cek: `php -m | grep pdo_sqlite`).
- Database Postgres FairTrack Web sudah di-`migrate`.
- **Tutup app FairTrack Lead dulu**, lalu salin file DB-nya supaya yang dibaca snapshot diam:

```bash
cp ~/.config/com.sinergigroup.fairtrack-lead/fairtrack-lead.db /tmp/lead-snapshot.db
```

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
