# F1: Isi API key di `.env` server (dikerjakan Fai)

Agent tidak boleh membaca, mencetak, atau menyalin isi key. Agent hanya boleh mengecek apakah variabelnya terisi dan formatnya benar (perintah cek di bawah tidak menampilkan nilai key).

## Berapa key yang dibutuhkan

Totalnya **10 nilai**, bukan 4. Kirimdev cukup 1 key per brand. Everpro Chat butuh 4 nilai per brand karena fungsinya berbeda.

| Variabel | Provider | Brand | Dipakai untuk | Dari mana | Bisa diisi sekarang? |
|---|---|---|---|---|---|
| `KIRIMDEV_KEY_AMURA` | Kirimdev | Amura | Tarik broadcast + penerima (T08) | Dashboard Kirimdev Amura, menu API key. Format `kdv_live_` + 24 karakter. Key yang sama dengan yang dipakai FT Lead desktop | Ya |
| `KIRIMDEV_KEY_REGLOW` | Kirimdev | Reglow | sama | Dashboard Kirimdev Reglow | Ya |
| `EVERPRO_CLIENT_KEY_AMURA` | Everpro Chat | Amura | Minta token API (`POST /auth/v2/token`), untuk tarik device dan template | Everpro Chat Amura, `ALAT > API / App Integration` | Setelah F7 (Zaim membuka fitur API) |
| `EVERPRO_CLIENT_SECRET_AMURA` | Everpro Chat | Amura | Pasangan client key | sama | Setelah F7 |
| `EVERPRO_CALLBACK_KEY_AMURA` | Everpro Chat | Amura | Cek tanda tangan `x-everpro-signature` tiap callback (T07) | sama, muncul setelah callback URL diisi | Setelah F7 + URL publik |
| `EVERPRO_ENCRYPTION_KEY_AMURA` | Everpro Chat | Amura | Buka `encrypted_data` di callback (T07) | sama | Setelah F7 + URL publik |
| `EVERPRO_CLIENT_KEY_REGLOW` | Everpro Chat | Reglow | sama seperti Amura | Everpro Chat Reglow | Setelah F7 |
| `EVERPRO_CLIENT_SECRET_REGLOW` | Everpro Chat | Reglow | | | Setelah F7 |
| `EVERPRO_CALLBACK_KEY_REGLOW` | Everpro Chat | Reglow | | | Setelah F7 + URL publik |
| `EVERPRO_ENCRYPTION_KEY_REGLOW` | Everpro Chat | Reglow | | | Setelah F7 + URL publik |

Ditambah satu nilai bukan rahasia: `EVERPRO_API_URL` (sudah ada default sandbox `https://client-api-sandbox.everpro.id` di `.env.example`; ganti ke URL production kalau Everpro sudah memberikannya).

Kenapa tidak bisa semua sekarang: menu API Everpro baru terbuka setelah email ke Zaim (F7), dan callback key + encryption key baru keluar setelah callback URL diisi. Callback URL harus HTTPS publik yang selalu hidup. Kode T07 tetap bisa dibangun dan dites dengan key palsu, jadi tidak menunggu.

## Bagian A: Kirimdev (bisa sekarang)

### A1. Buka `.env` server

```bash
sudo -u crm-sinergi nano /home/crm-sinergi/ClaudeCode/FTWeb/.env
```

### A2. Tambahkan dua baris ini di paling bawah, ganti isinya dengan key asli

```
KIRIMDEV_KEY_AMURA=kdv_live_xxxxxxxxxxxxxxxxxxxxxxxx
KIRIMDEV_KEY_REGLOW=kdv_live_xxxxxxxxxxxxxxxxxxxxxxxx
```

Tanpa tanda kutip, tanpa spasi. Simpan: `Ctrl+O`, `Enter`, `Ctrl+X`.

### A3. Kunci izin file dan muat ulang config

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && chmod 600 .env && sudo -u crm-sinergi php artisan config:clear
```

### A4. Cek format (tidak menampilkan key)

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && for b in AMURA REGLOW; do grep -Eq "^KIRIMDEV_KEY_${b}=kdv_live_[A-Za-z0-9_-]{24}$" .env && echo "$b format OK" || echo "$b SALAH/kosong"; done
```

Hasil yang benar: `AMURA format OK` dan `REGLOW format OK`.

### A5. Cek key diterima Kirimdev (tidak menampilkan key)

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && for b in AMURA REGLOW; do k=$(grep "^KIRIMDEV_KEY_${b}=" .env | cut -d= -f2-); printf "%s HTTP " "$b"; curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $k" https://api.kirimdev.com/v1/me; done
```

Hasil yang benar: `AMURA HTTP 200` dan `REGLOW HTTP 200`. `401` artinya key salah atau sudah dicabut.

Setelah ini kirim ke agent: "F1 Kirimdev selesai". T08 boleh mulai uji asli.

## Bagian B: Everpro (setelah F7)

Urutan:

1. F7a: kirim email akun Everpro Chat Amura dan Reglow ke Zaim (draft ada di vault `[[2026-09-29 Everpro - Pesan Request Data (Siap Copy)]]`).
2. F7b: siapkan URL HTTPS publik untuk FTWeb (VPS + Caddy, sesuai spec desain). Callback URL per brand nantinya:
   - `https://<domain-ftweb>/api/everpro/callback/amura`
   - `https://<domain-ftweb>/api/everpro/callback/reglow`
3. Setelah menu `ALAT > API / App Integration` terbuka di tiap akun: salin `client_key` dan `client_secret`, isi callback URL di atas, lalu salin callback key dan encryption key.
4. Buka `.env` (perintah A1), tambahkan 8 baris:

```
EVERPRO_API_URL=https://client-api-sandbox.everpro.id
EVERPRO_CLIENT_KEY_AMURA=
EVERPRO_CLIENT_SECRET_AMURA=
EVERPRO_CALLBACK_KEY_AMURA=
EVERPRO_ENCRYPTION_KEY_AMURA=
EVERPRO_CLIENT_KEY_REGLOW=
EVERPRO_CLIENT_SECRET_REGLOW=
EVERPRO_CALLBACK_KEY_REGLOW=
EVERPRO_ENCRYPTION_KEY_REGLOW=
```

5. Jalankan A3 lagi.
6. Cek semua terisi (tidak menampilkan nilai):

```bash
cd /home/crm-sinergi/ClaudeCode/FTWeb && for v in CLIENT_KEY CLIENT_SECRET CALLBACK_KEY ENCRYPTION_KEY; do for b in AMURA REGLOW; do grep -Eq "^EVERPRO_${v}_${b}=.+" .env && echo "EVERPRO_${v}_${b} terisi" || echo "EVERPRO_${v}_${b} KOSONG"; done; done
```

7. Kirim ke agent: "F1 Everpro selesai". Agent lanjut uji asli T07 (langkah "Uji asli" di kartu T07).

## Aturan keamanan

- Key hanya di `.env` server. Tidak masuk repo, chat, ledger, vault, atau log.
- Jangan pakai awalan `VITE_` untuk key di web. Semua variabel `VITE_` ikut masuk file JS publik di `public/app`.
- Kalau key pernah tertempel di chat atau commit, cabut dan buat key baru di dashboard provider.
