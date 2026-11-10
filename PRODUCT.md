# FairTrack Web

Draft 10 November 2026. Versi final ditulis setelah cut-over (langkah 14 sampai 17 di `docs/tasks/README.md`).

## Apa ini

FairTrack Web menggabungkan dua aplikasi desktop tim CRM Sinergi, FairTrack Lead dan FairTrack CS, menjadi satu web app dengan satu database di server. Brand yang dilayani: Amura dan Reglow.

Tiga masalah yang diselesaikan:

1. Lead dan CS dulu bertukar data dengan mengirim file database. Cara itu membuat data dua sisi berbeda, dan tiap kiriman bisa menimpa kerja sisi lain.
2. Order masuk lewat export xlsx Soscom yang diimpor tangan, jadi Dashboard dan Monitor CS selalu tertinggal.
3. Akun CS dipakai bersama, sehingga catatan "siapa menghubungi siapa" tidak bisa dipercaya.

Yang tidak dikerjakan: mode offline di web, multi-organisasi, aplikasi HP, dan perubahan logika bisnis. RFM, CLTV, BTYD, segmentasi, dan blast list dipindah apa adanya dari desktop.

## Pengguna dan role

| Role | Halaman | Siapa |
|---|---|---|
| `owner` | Semua, termasuk hapus data Belum Ter-assign | Pemilik bisnis |
| `admin` | Halaman FairTrack Lead dan manajemen akun | CRM Manager, CRM Lead |
| `cs` | Halaman FairTrack CS | CS retention per brand |

Role bertingkat: owner di atas admin, admin di atas cs. Semua akun bisa masuk kedua brand. Setelah login, pengguna memilih workspace Amura atau Reglow, dan pilihan itu tersimpan per akun di server.

## Halaman

Halaman Lead (owner dan admin): Dashboard, KPI Watch, Import Data, Pelanggan, Geo Location, Deteksi Duplikasi, Belum Ter-assign, Monitor CS, Follow Up Bulanan, Return Alert, Buying Pattern, Konversi Repeat, CLTV, Blast List Builder, Cek Broadcast, Everpro Blast, Kirimdev Blast, Segmentasi, Analisis Produk, Analisis Kombinasi, Laporan, MoM & Runrate (termasuk Report Weekly), Forecast, Stock, Pengaturan.

Halaman CS: Dashboard (dengan Achievement harian), Onboarding, Follow Up, Daily Tracker, Follow Up Bulanan, Return Alert, To Do, CLTV, Data Pelanggan, POS, Gabung Pesan, Gabung Gambar, Pengaturan (Tampilan Tabel).

Belum ada di web per 10 November 2026:

- Halaman CS: feed Follow Up EverPro, Segmentasi, Analisis Produk, Laporan (kartu T10).
- Tab Chat CS dari data Kirimdev dan Everpro.
- Sinkron pesan chat Kirimdev. Server baru menarik nomor, broadcast, dan penerimanya.

Sengaja tidak dibawa dari desktop: import file warehouse, import DB CS, transfer DB antar-Lead, backup dan restore lewat UI, reset brand, reset semua data, updater.

## Sumber data

| Sumber | Cara masuk | Isi |
|---|---|---|
| Soscom Open API | Tarik otomatis: tiap 30 menit (hari ini sampai 3 hari ke belakang), harian 31 hari, mingguan hari ke-32 sampai 62 | Order dan status gudang, satu key per brand |
| Everpro | Import CSV di halaman Import (header Inggris atau Indonesia). Callback Chat API sudah dibangun, menunggu key dari Everpro | Blast WhatsApp dan status kirimnya |
| Kirimdev | Tarik dari API tiap 15 menit, key per brand di server | Nomor WhatsApp, broadcast, penerima |
| Stok | Import xlsx di halaman Stock | Snapshot stok per gudang |
| Desktop lama | Gabung status CS sekali jalan sebelum cut-over | Status jadwal, tracker, return alert yang dikerjakan di desktop |

Everpro tidak punya backfill. Blast yang terjadi sebelum callback aktif hanya bisa masuk lewat CSV.

## Aturan bisnis yang mengikat

- **Milik siapa sebuah order.** Order milik CS yang tercatat sebagai CS retensinya, atau yang CS New-nya ada di daftar CS itu pada hari bisnis order tersebut. Akun CS hanya melihat dan mengubah baris miliknya. Batas ini ada di `app/Cs/CsScope.php`.
- **Hari bisnis.** Berakhir pukul 14.00 WIB. Order setelah jam itu masuk hari berikutnya, dan Minggu pindah ke Senin.
- **Order sah.** Bukan batal dan bukan retur. Closing dihitung dari order sah saja.
- **GMV Finance.** Harga End User per SKU; kalau SKU belum punya harga, total dikurangi ongkir dan biaya COD. Retur tetap dihitung. Order batal bernilai 0 sejak 9 November 2026.
- **Target.** Target per CS per bulan memakai basis Finance. November 2026: Amura 714 juta, Reglow 427 juta.
- **Jadwal kontak.** CP1 saat barang dikirim (tanggal AWB), CP2 15 hari dan CP3 30 hari setelah pesanan selesai. CP3 dikerjakan lewat broadcast Everpro atau Kirimdev. CP4 jatuh lima hari dan CP5 sembilan hari setelah broadcast CP3. Customer baru masuk Onboarding, customer repeat masuk Follow Up. Satu kontak menutup CP4 dan CP5 sekaligus kalau salah satunya sudah ditandai, dan customer yang closing di CP4 tidak perlu CP5.
- **Achievement.** Badge harian CS dihitung dari customer unik yang ditandai selesai. "Tidak respon" tidak dihitung. Satu badge satu kali per hari per CS.
- **Tanggal.** Semua "hari ini" memakai WIB.

## Keputusan Fai yang masih berlaku

- UI dan fitur sama dengan desktop. Yang diganti hanya lapisan data.
- Halaman Lead membaca lewat gateway SQL read-only. Akun CS tidak boleh memakai gateway itu.
- Selama desktop masih dirilis, web mengejar tiap rilisnya (3 November 2026). Web sekarang setara Lead 1.22.0 dan CS 1.0.47.
- Kalau dua orang mengubah baris yang sama, yang terakhir menyimpan yang berlaku. Tiap baris mencatat siapa pengubahnya.
- Export dibuat di browser, paling banyak 100 ribu baris.
- Key API (Soscom, Kirimdev, Everpro) hanya di `.env` server.
- `fairtrack_web` adalah database tim. Agent hanya bekerja di `fairtrack_web_verify`.

## Menuju cut-over

1. Uji paralel satu minggu: tim memakai web, desktop jadi cadangan.
2. Aturan transisi dicabut: desktop tidak lagi mengimpor file warehouse.
3. Desktop berhenti mendapat fitur dan menjadi aplikasi cadangan offline.
4. Updater desktop dipensiunkan, repo Tauri diarsipkan.

Rencana operasional setelah itu: server di VPS dengan HTTPS, backup `pg_dump` harian. Callback Everpro baru bisa menyala setelah FTWeb punya URL HTTPS publik.
