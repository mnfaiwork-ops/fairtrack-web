# T08: Sinkron Kirimdev lewat API di server

Status: siap. Kode dan test dibangun sekarang dengan `Http::fake`. Uji asli setelah F1 bagian A (Fai isi `KIRIMDEV_KEY_AMURA`, `KIRIMDEV_KEY_REGLOW`).

Data Kirimdev di server berhenti 20-21 Okt. CP3-CP5 dan halaman Blast bergantung pada data broadcast ini.

## Sumber yang ditiru (repo desktop Lead)

- `~/ClaudeCode/ProjectInternal/fairtrack-lead/src/lib/kirimdevApi.ts` (148 baris): base `https://api.kirimdev.com/v1`, header `Authorization: Bearer <key>`, paginasi `limit=100` + `cursor`, berhenti kalau `has_more` false. Kena rate limit: tunggu sesuai header `x-ratelimit-reset`.
  - `GET /broadcasts`: semua broadcast organisasi, terbaru dulu.
  - `GET /broadcasts/{id}/recipients`: penerima per broadcast.
  - `GET /me`: cek key.
- `~/ClaudeCode/ProjectInternal/fairtrack-lead/src/lib/kirimdevSync.ts`: logika sync (berhenti di broadcast yang sudah lengkap, kolom yang ditulis), interval `AUTO_SYNC_MS = 15 menit`.
- Format key: `kdv_live_` + 24 karakter (`kirimdevKeys.ts`).

## Aturan key

- Key dibaca di server dari `config('services.kirimdev.amura')` dan `...reglow` (tambahkan di `config/services.php`, isi dari `KIRIMDEV_KEY_*`).
- **Jangan** pakai `VITE_KIRIMDEV_KEY_*` di web. Variabel `VITE_` ikut masuk bundle publik. `frontend/src/lib/kirimdevKeys.ts` dan `frontend/src/components/KirimdevSettings.tsx` masih versi desktop (Tauri). Pastikan web tidak memanggil sync dari browser; kalau ada, ganti dengan status sync dari server (endpoint baca), atau sembunyikan. Catat di Log.

## Langkah

1. Baca `kirimdevSync.ts` desktop dan migrasi tabel `kirimdev_broadcasts` + `kirimdev_broadcast_recipients` di `database/migrations` untuk tahu kolom dan kunci.
2. Service `app/Kirimdev/KirimdevClient.php` (Http client, paginasi, retry rate limit) dan `KirimdevSync.php` (upsert per id).
3. Command `fairtrack:kirimdev-sync {--brand=} {--since=}`. Brand tanpa key: dilewati dengan pesan, tidak gagal.
4. Jadwalkan di scheduler tiap 15 menit, `withoutOverlapping()`, `onOneServer()` tidak perlu.
5. Catat waktu sync terakhir per brand (tabel setting yang sudah ada, atau cache) supaya halaman Kirimdev bisa menampilkan "terakhir sinkron".
6. Test `tests/Feature/KirimdevSyncTest.php` dengan `Http::fake`: dua halaman cursor, upsert tidak dobel saat dijalankan dua kali, brand tanpa key dilewati, 429 lalu sukses, key tidak muncul di log atau output.
7. `php artisan test` hijau.
8. Pertanyaan untuk Fai (tulis di Log, jangan berhenti): file Kirimdev per brand untuk FT CS (Lead `5c9e1d0`) masih perlu setelah CS pindah ke web? Asumsi kerja: tidak perlu, karena CS membaca DB server.

## Selesai kalau

- Command dan jadwal ada, semua test hijau.
- Tidak ada key Kirimdev di `frontend/` hasil build (`grep -r kdv_live public/app` kosong).

## Uji asli (setelah F1 bagian A)

1. Di verify: `env DB_DATABASE=fairtrack_web_verify php artisan fairtrack:kirimdev-sync --since=2026-10-20`.
2. Bandingkan jumlah broadcast dan penerima per brand dengan dashboard Kirimdev.
3. Buka halaman Kirimdev dan Cek Broadcast di server verify, data setelah 21 Okt tampil.
4. Laporkan angka di Log. Jalankan di DB utama adalah tugas Fai (scheduler otomatis setelah F3).

## Temuan

- Yang dipindah ke server: nomor (`kirimdev_accounts`), broadcast, dan penerima broadcast. **Belum dipindah:** pesan chat, percakapan, template, dan penandaan blast dari isi pesan (`syncMessages`, `syncConversations`, `syncTemplates`, `matchTemplates` di `kirimdevSync.ts` desktop). Akibatnya baris `kirimdev_blasts` bersumber `template` (431 baris di verify, terakhir 20 Okt) tidak bertambah. Butuh kartu sendiri kalau blast lewat chat masih dipakai.
- Di verify `kirimdev_broadcasts` dan `kirimdev_broadcast_recipients` masih kosong (tabel baru sejak Lead 1.20.0). Sinkron pertama akan menarik semua broadcast organisasi; pakai `--since` kalau mau dibatasi.
- Tabel di Pengaturan > Kirimdev masih menampilkan kolom Pesan, Percakapan, dan Terakhir sinkron dari `kirimdev_sync_state` lama (data desktop sampai 21 Okt). Sudah diberi keterangan di halaman.
- Pencocokan customer: desktop memuat semua customer ke memori dan brand diabaikan. Server mencari per halaman penerima dan mendahulukan customer brand yang sama.
- `frontend/src/lib/kirimdevApi.ts` tidak lagi dipakai di web (tidak masuk bundle). Dibiarkan supaya diff paritas desktop tetap bisa diterapkan.
- Halaman Pengaturan > Kirimdev versi web belum dibuka di browser; masuk daftar uji T06.
- **Pertanyaan untuk Fai:** file Kirimdev per brand untuk FT CS (Lead `5c9e1d0`) masih perlu setelah CS pindah ke web? Asumsi kerja: tidak, karena CS membaca DB server.

## Log

### 2026-11-10 (kode selesai, uji asli menunggu F1 bagian A)

- `config/services.php`: `services.kirimdev.{base_url,amura,reglow}` dari `KIRIMDEV_API_URL`, `KIRIMDEV_KEY_AMURA`, `KIRIMDEV_KEY_REGLOW`.
- `app/Kirimdev/KirimdevClient.php`: Bearer key, paginasi `limit=100` + `cursor`, 429 ditunggu sesuai `x-ratelimit-reset` (maksimal 3 kali), error memakai pesan dari API.
- `app/Kirimdev/KirimdevSync.php`: upsert per id, aturan `recipientsStale` sama dengan desktop (penerima ditarik ulang selama 7 hari, atau kalau `updated_at` berubah, atau status running/scheduled), `--since` berhenti di halaman yang seluruhnya lebih tua. Hasil terakhir per brand di `app_config` kunci `kirimdev_sync_last:{brand}`.
- `php artisan fairtrack:kirimdev-sync {--brand=} {--since=}`. Brand tanpa key dilewati dengan pesan. Dijadwalkan tiap 15 menit, `withoutOverlapping(60)`.
- `GET /api/lead/kirimdev/status` dan `POST /api/lead/kirimdev/sync` (admin ke atas). Tombol "Sinkron sekarang" memasukkan job `RunKirimdevSync` ke queue (worker dari scheduler, T07).
- Frontend: `kirimdevSync.ts` versi web hanya membaca status dan meminta sinkron; `kirimdevKeys.ts` dikosongkan; `KirimdevSettings.tsx` menampilkan "Key terisi / belum diisi" per brand, tanpa isian key; `VITE_KIRIMDEV_KEY_*` dihapus dari `vite-env.d.ts`. Teks halaman lewat `humanizer`.
- Test `tests/Feature/KirimdevSyncTest.php` (8): dua halaman cursor, jalan dua kali tidak dobel, `--since`, brand tanpa key, 429 lalu sukses, key tidak muncul di output/log/DB, status hanya admin dan tanpa key.
- Uji: `php artisan test` 220 lulus, `tsc` bersih, build lulus, `grep -rl kdv_live public/app` kosong. Di verify command berjalan dan melewati kedua brand (key belum diisi).

**Lanjut dari:** bagian "Uji asli" setelah Fai mengisi key (F1 bagian A).
