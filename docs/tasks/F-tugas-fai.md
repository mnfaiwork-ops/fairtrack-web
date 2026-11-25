# Tugas Fai F2 sampai F7

F1 (API key) punya panduan sendiri: [F1-isi-key.md](F1-isi-key.md). Semua perintah di bawah dijalankan Fai sendiri di PC kantor. Agent tidak menjalankan perintah apa pun ke DB utama `fairtrack_web`.

Setelah satu tugas selesai, ubah statusnya di tabel README atau bilang ke agent "F3 selesai" supaya agent yang mengubah.

<a id="f2"></a>
## F2: Tanggal uji paralel

Tim CS dan Lead memakai web, desktop tetap jalan sebagai cadangan. **Tanggal final (Fai 25 Nov): Sabtu 12 sampai Selasa 22 Des 2026.**

Syarat sebelum hari pertama: T01-T04 selesai, F1 bagian A, F3, F4, F5.

F4 dijalankan pagi 12 Des sebelum CS mulai. Katalog F5 disusun untuk bundle Desember yang jalan di periode ini.

<a id="f3"></a>
## F3: Migrasi + build di DB utama

Kapan: setelah T01 dan T02 selesai. Ulangi setiap kali kartu baru menambah migrasi (T07 menambah `everpro_callbacks` dan kolom `message_status_id`).

### F3.1 Backup DB utama dulu

```bash
mkdir -p /home/crm-sinergi/backup-ftweb && sudo -u postgres pg_dump -Fc fairtrack_web > /home/crm-sinergi/backup-ftweb/fairtrack_web-$(date +%F-%H%M).dump && ls -lh /home/crm-sinergi/backup-ftweb | tail -2
```

### F3.2 Lihat migrasi yang belum jalan

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && sudo -u crm-sinergi php artisan migrate:status | grep -i pending
```

Per 10 Nov yang belum jalan di mana pun: `2026_11_05_000001_cs_achievements_message_idx`.

### F3.3 Migrasi

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && sudo -u crm-sinergi php artisan migrate --force
```

### F3.4 Build SPA

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb/frontend && sudo -u crm-sinergi npx tsc --noEmit -p . && sudo -u crm-sinergi npm run build
```

Kalau `tsc` gagal, jangan build. Kirim pesan error ke agent.

### F3.5 Cek

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && sudo -u crm-sinergi php artisan migrate:status | grep -ci pending; ls -l public/app/index.html
```

Hasil benar: angka `0`, dan tanggal `index.html` hari ini. Buka web, login, cek Dashboard CS tampil.

### F3.6 Uji lewat jaringan kantor (sebelum ada URL publik)

Laptop/HP tim yang tersambung ke WiFi kantor yang sama bisa membuka web dari PC ini. Matikan mode debug dulu supaya pesan error tidak menampilkan isi kode:

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && sed -i 's/^APP_DEBUG=true/APP_DEBUG=false/' .env && sudo -u crm-sinergi php artisan config:clear
```

Jalankan server (biarkan terminal terbuka, `Ctrl+C` untuk berhenti):

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && sudo -u crm-sinergi php artisan serve --host=0.0.0.0 --port=8000
```

Tim membuka `http://<IP PC ini>:8000/app/`. Cek IP dengan `hostname -I` (25 Nov: `192.168.100.12`, bisa berubah kalau router memberi IP baru). Ini memakai DB utama, jadi semua yang diklik tim tercatat sungguhan. `artisan serve` hanya melayani satu permintaan sekaligus: cukup untuk uji beberapa orang, bukan untuk seluruh tim saat uji paralel.

<a id="f4"></a>
## F4: Gabung status CS dari DB Lead desktop

Kapan: sekali, tepat sebelum CS mulai kerja di web (pagi hari pertama uji paralel). Pakai `fairtrack-lead.db` desktop yang sudah memuat laporan CS terbaru. Status di server terakhir digabung 14 Okt; tanpa F4, pekerjaan CS sejak 14 Okt muncul lagi sebagai belum.

### F4.1 Salin DB desktop ke PC kantor

Salin `fairtrack-lead.db` dari PC desktop Lead ke, misalnya, `/home/crm-sinergi/fairtrack-lead-cutover.db`. Tutup app desktop dulu supaya file tidak sedang ditulis.

### F4.2 Backup DB utama (sama seperti F3.1)

### F4.3 Uji kering (tidak mengubah data, hanya laporan)

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && sudo -u crm-sinergi php artisan fairtrack:merge-desktop-status /home/crm-sinergi/fairtrack-lead-cutover.db --dry-run
```

Cek angka di laporan masuk akal (jumlah status yang digabung, dilewati, konflik). Kirim hasilnya ke agent kalau ragu.

### F4.4 Jalankan sungguhan

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && sudo -u crm-sinergi php artisan fairtrack:merge-desktop-status /home/crm-sinergi/fairtrack-lead-cutover.db
```

Setelah ini CS tidak boleh mengubah status di desktop lagi.

<a id="f5"></a>
## F5: Katalog POS per brand

File siap (25 Nov): `~/Documents/Claude Code/FTWeb Katalog POS/Katalog POS FairTrack - Desember 2026.xlsx`, dibuat dari `build_katalog.py` di folder yang sama. Isi: 23 produk Amura (Price Leveling MASTER rev 3), 25 produk Reglow (CSV Agustus + Essence Pad), bundle Gebyar Des B1-B5, Mega Sale Gold Serum GS1-GS5, Lanjutkan Langkahmu Des B1-B5. Satu file memuat dua brand, sudah lolos parser web. Kalau isi bundle berubah, ubah script lalu jalankan `python3 build_katalog.py`.

1. Login web sebagai owner atau admin.
2. Buka POS > Upload Katalog (.xlsx), pilih file di atas.
3. Cek: login sebagai satu akun CS, buka POS, produk dan bundle tampil.

Katalog dipakai bersama per brand. Template pesan dan preset tetap milik masing-masing CS.

<a id="f6"></a>
## F6: Analisis Duplikasi pertama di DB utama

Lewat browser, kapan saja di luar jam sibuk:

1. Login sebagai owner, buka halaman Deteksi Duplikasi.
2. Jalankan analisis untuk tiap brand. Antrean per 25 Nov: sekitar 80 rb order (Amura 64,6 rb, Reglow 15,3 rb), bisa makan beberapa menit sampai puluhan menit. Tombol di web hanya menaruh permintaan; cron `fairtrack:derived-run-requested` yang mengerjakannya tiap menit.
   Lewat terminal (sama hasilnya): `cd /home/crm-sinergi/ClaudeCode/FTWeb && sudo -u crm-sinergi php artisan fairtrack:derived-refresh --only=duplicates`. Diuji di DB verify 25 Nov: jalan normal.
3. Tinjau hasil sebelum menggabungkan apa pun. Analisis hanya menulis kandidat ke `duplicate_detections` dan menandai order `dup_checked`; penggabungan tetap lewat klik di halaman itu.

<a id="f7"></a>
## F7: Everpro Chat API

Penting: Everpro tidak menyediakan backfill. Data callback hanya ada sejak callback URL aktif, jadi makin cepat makin sedikit data yang hilang.

### F7a. Email ke Zaim

Selesai 25 Nov: Zaim sudah punya email akun Everpro Chat Amura dan Reglow, dan Fai sudah bisa membuka menu API di kedua akun. Pertanyaan 1-5 di pesan WA vault `[[2026-11-25 Zaim (Everpro) - Buka API Everpro Chat Amura dan Reglow]]` masih bisa dikirim terpisah.


Kirim email akun Everpro Chat Amura dan Reglow ke Zaim untuk dibukakan fitur API. Draft siap di vault: `[[2026-09-29 Everpro - Pesan Request Data (Siap Copy)]]`. Vault belum mencatat email ini terkirim. Tanyakan sekalian:

1. URL production Chat API (docs hanya mencantumkan sandbox).
2. IP pengirim callback tetap atau tidak (untuk allowlist).
3. Kapan `broadcast_name` kosong di callback, dan apakah ada field alasan gagal (`reason`).
4. Status fitur retry callback.

### F7b. URL HTTPS publik

FTWeb perlu alamat HTTPS yang selalu hidup supaya Everpro bisa mengirim callback. Spec desain merencanakan VPS + Caddy. Pilihan lain yang lebih cepat: tunnel (misalnya Cloudflare Tunnel) dari PC kantor, tapi callback hilang setiap PC mati, karena Everpro belum punya retry.

Yang perlu diputuskan Fai: VPS atau tunnel, dan nama domain. Agent bisa menulis panduan pasang Caddy atau tunnel setelah pilihan ada.

### F7c. Isi callback URL dan key

Lanjut ke [F1-isi-key.md](F1-isi-key.md) bagian B.
