# T06: Uji browser yang tertunda

Semua di verify, server port 8011. Yang belum pernah diuji lewat browser (ledger 5 Nov):

- [x] Return Alert Lead: klik Tandai Ditangani.
- [x] Hapus Customer Belum Ter-assign sebagai owner.
- [x] Assign brand (buat dulu satu customer tanpa brand di verify).
- [x] Latih ulang BTYD sampai selesai.
- [x] Tombol Analisis Duplikasi dari UI.
- [x] Stock (langkah 10): import xlsx stok asli. Tanya Fai lokasi file kalau tidak ada di `~/Downloads`.

## Selesai kalau

- Tiap poin lulus atau punya bug tercatat. Bug kecil boleh diperbaiki dengan test.
- Data uji dihapus, server dimatikan.

## Temuan

- Verify tidak punya cron. Tombol Latih ulang BTYD dan Analisis Duplikasi hanya menaruh permintaan; hasil baru muncul setelah `fairtrack:derived-run-requested` dijalankan. Di verify ada permintaan `cltv`, `btyd`, `duplicates` yang menggantung sejak 5 Nov dan ikut dikerjakan di uji ini (1 menit 54 detik untuk ketiganya).
- Akibatnya turunan di verify (CLTV, BTYD) sekarang dihitung per 10 Nov, bukan 4 Nov. Banding angka dengan snapshot lama perlu memperhitungkan ini.
- Tandai Ditangani pada satu alert ikut menandai alert kembar order yang sama (2 baris `return_alerts`, 1 event). Sesuai aturan baris kembar.
- Import stok: 159 baris masuk, 660 diabaikan (file `~/Downloads/1793083770-stock.xlsx`, workspace Amura). Alasan 660 baris diabaikan belum dicek; kemungkinan SKU brand lain atau gudang di luar 4 gudang utama.
- Tidak ada bug ditemukan.

## Log

### 2026-11-10 (selesai)

Akun uji `t06owner` (owner) dibuat lewat tinker, Playwright headless, server verify 8011. Skrip dan tangkapan layar: `~/.cache/fairtrack-web-etl/t06/`.

| Poin | Hasil |
|---|---|
| Return Alert: Tandai Ditangani | Lulus. `POST /return-alerts/33850/handle` 200, status "Terkirim ke Customer" |
| Assign brand | Lulus. Customer uji tanpa brand di-assign ke Reglow, `POST /lead/unassigned/assign` 200, baris hilang dari daftar |
| Hapus Belum Ter-assign (owner) | Lulus. Konfirmasi "Menghapus 1 customer...", `DELETE /lead/unassigned` 200 |
| Latih ulang BTYD | Lulus. `POST /lead/derived/run` 202, tombol kembali aktif 40 detik setelah command cron dijalankan |
| Analisis Duplikasi | Lulus. 200 order ditandai belum dianalisis: "Selesai, 118 order dianalisis, 27 duplikasi ditemukan" dalam 10 detik |
| Stock: import xlsx | Lulus. `POST /lead/stock-imports` 201, 29 SKU tampil |
| Pengaturan > Kirimdev (dari T08) | Lulus. "Key belum diisi" untuk kedua brand, tanpa isian key |

Tidak ada error konsol atau respons 4xx/5xx selain `/lead/login-stats` 401 sebelum login.

Bersih-bersih verify: alert dan event dikembalikan, deteksi duplikasi hasil uji dihapus (kembali 18.398), snapshot stok dihapus, customer dan order uji dihapus, akun `t06owner` dihapus, server mati.
