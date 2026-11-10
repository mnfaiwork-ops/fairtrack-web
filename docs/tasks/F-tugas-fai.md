# Tugas Fai F2 sampai F7

F1 (API key) punya panduan sendiri: [F1-isi-key.md](F1-isi-key.md). Semua perintah di bawah dijalankan Fai sendiri di PC kantor. Agent tidak menjalankan perintah apa pun ke DB utama `fairtrack_web`.

Setelah satu tugas selesai, ubah statusnya di tabel README atau bilang ke agent "F3 selesai" supaya agent yang mengubah.

<a id="f2"></a>
## F2: Tanggal uji paralel

Yang diputuskan: satu minggu tim CS dan Lead memakai web, desktop tetap jalan sebagai cadangan. Usulan Senin 16 sampai Sabtu 21 Nov 2026.

Syarat sebelum hari pertama: T01-T04 selesai, F1 bagian A, F3, F4, F5.

Kalau T01-T04 belum selesai sampai Jumat 13 Nov, geser satu minggu (23-28 Nov). Tulis tanggal final di README bagian Cut-over langkah 14.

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

Sekali per brand, lewat browser:

1. Login web sebagai owner atau admin, pilih brand Amura.
2. Buka halaman POS, unduh template katalog, isi produk, unggah lagi.
3. Ulangi untuk Reglow.
4. Cek: login sebagai satu akun CS, buka POS, produk tampil.

Katalog dipakai bersama per brand. Template pesan dan preset tetap milik masing-masing CS.

<a id="f6"></a>
## F6: Analisis Duplikasi pertama di DB utama

Lewat browser, kapan saja di luar jam sibuk:

1. Login sebagai owner, buka halaman Deteksi Duplikasi.
2. Jalankan analisis untuk tiap brand. Sekitar 16 rb baris baru, bisa makan beberapa menit.
3. Tinjau hasil sebelum menggabungkan apa pun.

<a id="f7"></a>
## F7: Everpro Chat API

Penting: Everpro tidak menyediakan backfill. Data callback hanya ada sejak callback URL aktif, jadi makin cepat makin sedikit data yang hilang.

### F7a. Email ke Zaim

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
