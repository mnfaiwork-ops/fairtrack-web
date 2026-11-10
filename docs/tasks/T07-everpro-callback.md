# T07: Penerima callback Everpro Chat

Status: siap (keputusan Fai 10 Nov). Dibangun dan dites sekarang dengan key dan payload palsu. Uji asli menunggu F7 dan F1 bagian B.

Rencana lengkap: vault `14 Sinergi/FairTrack Web/2026-11-06 FairTrack Web - Rencana Everpro Chat API lewat callback.md`, bagian "Rencana", "Pemetaan ke everpro_blasts", dan "Risiko". Docs API: https://developer.everpro.id/chat/ (spec "Everpro Chat Open API" 1.0.0).

Baca dulu hasil T05 (kenapa 12.031 baris tanpa `broadcast_name`) di kartu T05 kalau sudah selesai. Kalau T05 belum jalan, lanjut saja dan biarkan `broadcast_name` boleh kosong.

## Env (sudah ada di `.env.example`)

| Variabel | Dipakai di |
|---|---|
| `EVERPRO_CALLBACK_KEY_AMURA` / `_REGLOW` | Cek signature |
| `EVERPRO_ENCRYPTION_KEY_AMURA` / `_REGLOW` | Dekripsi `encrypted_data` |
| `EVERPRO_CLIENT_KEY_*`, `EVERPRO_CLIENT_SECRET_*`, `EVERPRO_API_URL` | Di luar kartu ini (job device/template) |

Baca lewat `config/services.php` (`services.everpro.{brand}.callback_key`, dst.), bukan `env()` langsung di kode.

## Langkah

1. Baca docs callback: format header `x-everpro-signature`, struktur body (`id`, `event`, `encrypted_data`), cara dekripsi (panjang IV/nonce, posisi auth tag, encoding base64/hex, bentuk key). Catat temuannya di bagian "Log" sebelum menulis kode. Kalau docs tidak jelas soal format enkripsi, buat implementasi yang mudah diganti (satu kelas `EverproCrypto`) dan tulis asumsinya di Log.
2. Migrasi (`database/migrations/2026_11_xx_...`):
   - Tabel `everpro_callbacks`: `id` bigserial, `callback_id` text unik, `brand` text, `event` text, `encrypted_payload` text (mentah, belum didekripsi), `received_at` timestamptz, `processed_at` timestamptz null, `error` text null (pesan singkat, tanpa isi payload).
   - Kolom `message_status_id` text null + index unik parsial `(brand, message_status_id) WHERE message_status_id IS NOT NULL` di `everpro_blasts`.
   - Jalankan hanya di verify: `env DB_DATABASE=fairtrack_web_verify php artisan migrate --force`.
3. Route publik `POST /api/everpro/callback/{brand}` (`amura`, `reglow`, selain itu 404). Tanpa sesi, tanpa auth, di luar CSRF. Throttle wajar (Everpro bisa sampai 1000/menit).
4. Controller:
   - Ambil raw body (`$request->getContent()`), hitung `hash_hmac('sha256', $raw, $callbackKey)`, bandingkan dengan `hash_equals`. Beda atau key kosong: 401.
   - Simpan baris `everpro_callbacks` dengan `insertOrIgnore` per `callback_id` (kiriman ganda tidak dobel).
   - Dispatch job, balas 200 secepatnya. Jangan dekripsi di request.
5. Job `ProcessEverproCallback`:
   - Dekripsi AES-256-GCM. Abaikan field `data` (deprecated).
   - `broadcast_delivery_status`: upsert ke `everpro_blasts` sesuai tabel pemetaan di catatan vault. Kunci `(brand, message_status_id)`. Nomor dinormalkan dengan helper yang sama dengan import CSV Everpro (cari helper normalisasi nomor yang sudah ada, jangan buat baru). `created_at_wib` format `DD-MM-YYYY HH:MM:SS` WIB.
   - Status tidak boleh turun. Urutan: `requesting` < `processing` < `success` < `delivered` < `read`. `failed` dan `canceled` hanya menimpa kalau status sekarang belum `delivered`/`read`. Kalau ragu, pakai tanggal event yang lebih baru.
   - Event lain: tandai `processed_at`, tidak diproses (di luar kartu).
   - Isi `processed_at`, atau `error` singkat kalau gagal.
6. Queue: cek `QUEUE_CONNECTION` di `.env`. Cron PC kantor hanya menjalankan `schedule:run`, tidak ada worker. Tambah di scheduler `queue:work --stop-when-empty --max-time=50` tiap menit dengan `withoutOverlapping()`, atau jalankan job sinkron. Tulis pilihannya di Log.
7. Log: isi chat, nomor, dan payload tidak boleh masuk log. Log hanya `callback_id`, `brand`, `event`, dan jenis error.
8. Test PHP (`tests/Feature/EverproCallbackTest.php`), dengan key palsu via `config()`:
   - Signature benar: 200, baris tersimpan.
   - Signature salah atau key kosong: 401, tidak tersimpan.
   - Brand tidak dikenal: 404.
   - `callback_id` sama dua kali: satu baris.
   - Dekripsi payload yang dienkripsi di test dengan key palsu.
   - `read` lalu `delivered`: tetap `read`.
   - Normalisasi nomor `+62`, `62`, `08`.
   - Log tidak memuat nomor customer (pakai `Log::spy()` atau cek file log).
9. `php artisan test` semua hijau.

## Selesai kalau

- Semua test di langkah 8 ada dan hijau, total test tidak turun.
- Migrasi jalan di verify, belum di DB utama (F3 menyusul).
- `curl` ke server verify dengan signature yang dibuat dari key palsu membalas 200; tanpa signature 401.
- Bagian "Log" berisi format enkripsi yang dipakai dan asumsinya.

## Uji asli (setelah F7 + F1 bagian B, sesi terpisah)

1. Fai isi callback URL di dashboard Everpro, key di `.env`.
2. Kirim satu broadcast kecil ke nomor internal (berbayar, minta izin Fai dulu).
3. Cek `everpro_callbacks` dan `everpro_blasts` terisi, status naik sampai `read`.
4. Cocokkan dengan export CSV Everpro hari itu.

## Di luar kartu

- Tabel pesan, balasan, assignment untuk tab Chat CS.
- Job harian device dan template (`EVERPRO_CLIENT_KEY_*`).
- Feed Follow Up EverPro (masuk T10).
- Menghapus import CSV Everpro (tetap ada sebagai cadangan).

## Temuan

- `everpro_blasts` tidak punya kolom `brand` (brand selama ini lewat customer). Index `(brand, message_status_id)` di kartu butuh kolom itu, jadi migrasi menambah `brand` (kosong untuk baris CSV) dan `message_status_at` (tanggal status terakhir, untuk aturan "event lebih baru menang").
- Docs tidak menulis daftar nilai `status` untuk broadcast (contohnya hanya `success`). Status di luar lima status berurutan diperlakukan seperti `failed`.
- Docs: "Response must be HTTP Status 200, otherwise Everpro retry". Jawaban Zaim 1 Okt: retry belum ada. Perlu ditanyakan ulang (F7).
- Docs tidak konsisten soal `data`: sebagian halaman menyebut `data` adalah hasil dekripsi `encrypted_data`. Kode hanya membaca `encrypted_data`.
- CSV yang diimpor SETELAH callback untuk pesan yang sama bisa jadi baris kembar kalau format nomornya beda (`08..` di CSV, `62..` dari callback). Arah sebaliknya sudah ditangani (baris CSV dipakai ulang). Perlu diputuskan saat uji asli: import CSV menormalkan nomor, atau CSV berhenti dipakai untuk periode yang sudah ada callback.
- Baris callback memakai `import_batch_id` kosong. Halaman Lead yang menghitung per batch import tidak akan menampilkannya; belum dicek halaman mana yang terpengaruh.
- `.env` server tidak disentuh. Key palsu hanya ada di test (`config()`) dan di environment proses server verify saat uji curl.

## Log

### 2026-11-10 (selesai dibangun, uji asli menunggu F7 + F1 bagian B)

**Format dari docs (developer.everpro.id/chat, dibaca 10 Nov):**
- Header `x-everpro-signature` = HMAC-SHA256 atas raw body dengan callback key, hex huruf kecil, tanpa awalan. Header `user-agent: everpro`.
- Body: `id`, `user_id`, `timestamp` (ISO 8601), `event`, `data` (deprecated), `encrypted_data`.
- `encrypted_data`: base64 standar dari `[nonce][ciphertext + tag]`, AES-256-GCM tanpa AAD. Kunci AES = SHA-256 dari teks encryption key (bukan hex/base64 decode).
- Isi `broadcast_delivery_status`: `message_status_id`, `broadcast_name`, `customer_phone_number`, `customer_bsuid`, `device_phone_number`, `customer_conversation_id`, `status`, `message_created_at`, `message_status_updated_at` (ISO, akhiran `Z`).
- Event lain: `first_inbound_message`, `first_reply_by_agent`, `conversation_closed`, `inbound_message`, `agent_replies`, `system_event`.

**Asumsi (docs diam):** nonce 12 byte dan tag 16 byte di ujung (bawaan Go `cipher.NewGCM` di contoh docs); hasil dekripsi berupa JSON; tanggal `Z` = UTC. Semua ada di satu kelas `app/Everpro/EverproCrypto.php`.

**File:**
- `database/migrations/2026_11_10_000001_everpro_callbacks.php`: tabel `everpro_callbacks`; `everpro_blasts` + `brand`, `message_status_id`, `message_status_at`, index unik parsial.
- `routes/everpro.php` + `bootstrap/app.php`: `POST /api/everpro/callback/{brand}` di luar grup `web` (tanpa sesi, tanpa CSRF), throttle `everpro-callback` 3000/menit per brand (`AppServiceProvider`).
- `app/Http/Controllers/EverproCallbackController.php`: cek signature (`hash_equals`), `insertOrIgnore` per `callback_id`, dispatch job, 200. Tanpa `id`/`event`: 422.
- `app/Jobs/ProcessEverproCallback.php`: dekripsi, petakan ke `everpro_blasts`, aturan status (`wins()`), nomor lewat `OrderMapper::normalizePhone` (helper yang sama dengan Soscom; `LeadWriteController::phoneKey` isinya identik tetapi private). Job hanya membawa `callback_id`. Error disimpan sebagai kode (`decrypt_failed`, `missing_field`, `no_encryption_key`, nama kelas exception).
- `config/services.php`: `services.everpro.{brand}.{client_key,client_secret,callback_key,encryption_key}` + `base_url`.
- `routes/console.php`: `queue:work --stop-when-empty --max-time=50` tiap menit, `withoutOverlapping(5)`.
- `tests/Feature/EverproCallbackTest.php`: 12 test.

**Queue:** `.env` memakai `QUEUE_CONNECTION=database`. Dipilih worker dari scheduler (bukan sinkron) supaya balasan 200 tidak menunggu dekripsi. Jeda proses paling lama sekitar 1 menit.

**Uji:**
- `php artisan test`: 211 lulus (901 assertion), naik dari 199.
- Migrasi di verify: `2026_11_05_000001` dan `2026_11_10_000001` DONE. DB utama belum (F3).
- Curl ke server verify (key palsu lewat environment proses): signature benar 200, kiriman ulang 200 tanpa baris baru, tanpa signature 401, signature salah 401, Reglow tanpa key 401, brand lain 404. Setelah `queue:work`: `read` lalu `delivered` tetap `read`, nomor `08..` jadi `62..`, `created_at_wib` `10-11-2026 10:00:00`. Baris uji sudah dihapus dari verify. Log hanya memuat brand dan alasan.

**Lanjut dari:** bagian "Uji asli". Sebelum itu F3 perlu menjalankan migrasi ini di DB utama, dan cron `schedule:run` harus hidup di server yang menerima callback.
