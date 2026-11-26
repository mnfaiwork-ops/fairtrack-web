# FTWeb: log progres per sesi

Satu baris per sesi, terbaru di bawah. Agent menambah baris ini di akhir setiap sesi, berhasil atau berhenti di tengah. Detail panjang masuk ledger vault, bukan di sini.

Format: `| tanggal | kartu | status | ringkasan 1 kalimat | commit/branch | lanjut dari mana |`

Status: `selesai`, `sebagian`, `berhenti: tanya Fai`, `gagal`.

| Tanggal | Kartu | Status | Ringkasan | Commit / branch | Lanjut dari |
|---|---|---|---|---|---|
| 2026-11-10 | (setup) | selesai | Antrian kartu T01-T12, F1-F7, CLAUDE.md repo, panduan key F1 dibuat | belum commit | Mulai T01 |
| 2026-11-10 | T01 | selesai | `tsc` bersih, Achievement terpasang di 4 halaman, 16 test API baru, 199 test hijau, build lulus | belum commit, `kartu/T01-wip-dashboard-cs` | T02 (migrasi verify + uji browser) |
| 2026-11-10 | T07 | sebagian | Penerima callback Everpro dibangun dan diuji dengan key palsu (12 test, 211 total, curl verify 200/401/404); uji asli menunggu F7 + F1 B | belum commit, `kartu/T07-everpro-callback` (memuat juga perubahan T01) | Bagian "Uji asli" kartu T07 |
| 2026-11-10 | (commit) | selesai | T01, T07, dan docs kartu di-commit ke master lokal, tidak di-push | `7dfece7`, `ff8d800`, `c912c11` | T02 |
| 2026-11-10 | T02 | selesai | Semua endpoint Dashboard CS di bawah 0,7 s, angka sama dengan desktop pada tanggal data yang sama, uji browser lulus; `freq_12m`/`repeat_3m` di-cast ke angka | belum commit, `kartu/T02-verifikasi-dashboard-cs` | T03 atau T08; F3 sudah bisa dijalankan Fai |
| 2026-11-10 | T03 | selesai | Lead 1.22.0 masuk (Report Weekly, GMV Finance tanpa order batal, harga RG-PG-20 + target Nov lewat migrasi); replay tanpa selisih baru | commit di master lokal | T04 |
| 2026-11-10 | T04 | selesai | CS 1.0.47: order batal bernilai 0 di Dashboard CS, CP4 ditutup kalau CP5 sudah ditandai; tanggal WIB dan target/harga sudah ada | commit di master lokal | T05 |
| 2026-11-10 | T05 | selesai | 12.031 baris kosong = satu CSV berheader Indonesia (batch 65, 21 Sep) yang tidak dibaca parser; 9.035 blast 3-8 Sep hilang; parser web diperbaiki, data menunggu Fai | commit di master lokal | T06 |
| 2026-11-10 | T08 | sebagian | Sinkron Kirimdev (nomor, broadcast, penerima) di server tiap 15 menit, status di Pengaturan, key keluar dari frontend; 8 test, 220 total; pesan chat belum dipindah | commit di master lokal | Bagian "Uji asli" kartu T08 setelah F1 A |
| 2026-11-10 | T12 | sebagian | Draft `PRODUCT.md` dan `AGENTS.md` ditulis; `CLAUDE.md` merujuk ke `AGENTS.md` | commit di master lokal | Fai membaca draft; final setelah cut-over |
| 2026-11-10 | T06 | selesai | 6 uji browser tertunda + halaman Kirimdev lulus di verify, tanpa bug; data uji dibersihkan | commit di master lokal | T11, lalu T09 dan T10 (keduanya perlu tanya Fai soal antislop di awal) |
| 2026-11-25 | T11 | selesai | Drilldown segmen terbesar 5,2 ke 2,4 dtk, builder 134 rb baris 8,3 ke 4,0 dtk lewat HTTP; kolom CS jadi satu agregat per pelanggan + jalur cepat timestamp WIB di gateway; 15 kasus hasil identik | `kartu/T11-drilldown-segmen` | T09 lalu T10 (tanya Fai soal antislop di awal) |

| 2026-11-25 | T09 | berhenti: tanya Fai | Audit antislop UI CS: 13 temuan (shell CS tanpa tampilan HP, kontras token teks redup, select tanpa tanda fokus, em dash, sumbu grafik berulang); kode belum diubah karena sebagian besar file salinan desktop; kartu T13 (sinkron CS 1.0.50) dibuat | `kartu/T09-antislop-ui-cs` | Fai memilih nomor di `T09-audit-001-2026-11-25.md` |
| 2026-11-25 | T09 | sebagian | Temuan 1, 5, 2: sidebar CS jadi laci di HP, cincin fokus di semua halaman CS, Pilih Workspace responsif; 375 px tanpa scroll samping, 20 cek klik lulus | `kartu/T09-antislop-ui-cs` | Fai memutuskan 3, 4, 6, 7 (repo desktop atau web) |
| 2026-11-25 | T09 | selesai | Temuan 3, 4, 6, 7 diperbaiki di desktop (`fairtrack-cs` `52386d7`, belum push) lalu dibawa ke web: token warna CS lolos AA lewat `.cs-shell`, em dash di layar hilang, sumbu grafik tanpa label kembar | `kartu/T09-antislop-ui-cs` | Fai push/rilis desktop 1.0.51; lalu T13 atau T10 |
| 2026-11-25 | T13 | selesai | CS 1.0.48-1.0.50 dipetakan: hanya nama CS retensi tanpa peduli huruf/spasi yang dibawa (`CsScope::retentionPredicate` + index fungsional); sisanya sudah ada di web atau khusus desktop | `kartu/T13-sinkron-cs-1-0-50` | F3: migrasi index di DB utama; lalu T10 |
| 2026-11-25 | T10 | selesai | Segmentasi, Analisis Produk, Laporan masuk shell CS web dengan endpoint ber-scope (builder segmen di-port ke PHP, segmen tersimpan per akun); scope CS Indah sama persis dengan DB desktop; 12 test baru, 234 total | `0f902b4`, `e662715` | F3: migrasi `cs_saved_segments` + index T13 di DB utama |
| 2026-11-26 | (percepat dashboard) | selesai | Cache gateway Lead 5 menit + BUSINESS_DAY native + prefilter cohort CS/jadwal; diukur di verify (Playwright, 8 worker): Dashboard 18,6 ke 9,6 dtk (cache kosong) / 0,6 dtk (cache terisi), 10 user bersamaan 64-109 dtk (5 query timeout) ke 14,5 dtk / 2,6 dtk; 236 test hijau | commit di master lokal | Sisa query Dashboard 2-4 dtk (`valid_orders_raw`, everpro_blasts); setelan server produksi (php-fpm, opcache, gzip) |
| 2026-11-26 | (UI CS + Import) | selesai | Sidebar CS dikelompokkan seperti desktop (Import Data nonaktif), tab Warehouse dan Import .db nonaktif di web (Everpro tetap), akun CS terkunci ke satu brand lewat `users.brand_scope` (migrasi isi dari order, wajib saat buat akun CS, server tolak ganti brand); 238 test hijau, uji browser lulus | commit di master lokal | F3: migrasi `2026_11_26_000001_fill_cs_brand_scope` di DB utama |
| 2026-11-26 | (login + Lead 1.23.0) | selesai | Halaman masuk baru (art Prisma data, desktop + HP) `d1237a2`; Kirimdev Template Manager Lead 1.23.0 dibawa ke web: UI apa adanya, refresh dan pengajuan template lewat server (key di .env), sinkron 15 menit ikut menarik template; 244 test hijau, 29 unit test form lulus, uji browser tanpa submit asli | commit di master lokal | F3: migrasi `2026_11_26_000002` di DB utama; 1 submit uji template ke 1 CS (izin Fai) |
