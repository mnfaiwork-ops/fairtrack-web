# FairTrack Web REST API v1 (`/api/v1`)

REST API eksternal baca-saja (*read-only*) untuk integrasi n8n, Google Sheets / Apps Script, Looker / BI, maupun layanan internal Sinergi lainnya.

Spesifikasi OpenAPI 3.1 mesin-terbaca tersedia di [`docs/openapi-v1.yaml`](openapi-v1.yaml).

---

## 1. Keamanan & Arsitektur

- **Stateless Bearer Token (`fta_...`)**: Terpisah dari sesi cookie web dan token MCP (`ftm_...`). Plaintext token ber-entropi 192-bit hanya ditampilkan sekali saat dibuat; database hanya menyimpan hash **SHA-256** di tabel `api_tokens` (yang masuk daftar `DENIED_TABLES` role `fairtrack_lead_ro`).
- **Role & Lifecycle Terikat User**: Token hanya dapat diterbitkan untuk akun `owner` atau `admin` aktif yang sudah mengganti password sementara (`must_change_password = false`). Jika akun dinonaktifkan, di-reset password, atau ganti password, seluruh `api_tokens` milik akun tersebut **otomatis dicabut**.
- **Read-Only Database Isolation**: Seluruh query `/api/v1/*` dieksekusi lewat koneksi PostgreSQL `pgsql_lead_ro` (`fairtrack_lead_ro`) di dalam transaksi `SET TRANSACTION READ ONLY` dengan `statement_timeout = '20s'`.
- **Granular Scopes, Brand Lock & IP Allowlist**:
  - Scope: `api:read` (semua endpoint baca), atau spesifik: `kpi:read`, `cs:read`, `orders:read`, `customers:read`, `stock:read`, `sync:read`.
  - Brand lock (`--brand=amura` atau `--brand=reglow`): mengunci token ke satu brand saja (permintaan ke brand lain ditolak HTTP `403`, dan `brand=all` otomatis dipersempit ke brand token).
  - Rate limit dapat diatur per token (`--rate=120` req/menit) ditambah proteksi brute-force per IP.
  - Opsional `--ip=` untuk membatasi IP pemanggil (mis. IP server n8n).
- **Nomor HP Utuh**: Kolom `customer_phone` dikembalikan utuh tanpa masking untuk kebutuhan operasional/automasi CRM.
- **Audit Log**: Semua panggilan tercatat di `storage/logs/ext-api-YYYY-MM-DD.log` (retensi 30 hari).

---

## 2. Pengelolaan Token (Artisan CLI)

> **Penting**: Di server produksi, jalankan sebagai user `crm-sinergi` setelah migrasi `php artisan migrate --force`.

### Buat Token Baru
```bash
# Token akses penuh read-only kedua brand (default 90 hari, 120 req/menit)
php artisan fairtrack:api-token-create fai "n8n Production"

# Token khusus brand Reglow, hanya boleh baca KPI & Orders, dibatasi ke IP server tertentu
php artisan fairtrack:api-token-create fai "Dashboard Reglow" \
  --brand=reglow \
  --scope=kpi:read \
  --scope=orders:read \
  --rate=60 \
  --days=180 \
  --ip=203.0.113.10
```

### Lihat Daftar Token
```bash
php artisan fairtrack:api-token-list
php artisan fairtrack:api-token-list --all
```

### Cabut (Revoke) Token
```bash
php artisan fairtrack:api-token-revoke 1
```

---

## 3. Cara Memanggil Endpoint

Kirim header `Authorization: Bearer fta_...` ke `<BASE_URL>/api/v1/...`:

```bash
curl -sS -H "Authorization: Bearer fta_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
  "https://<domain-ftweb>/api/v1/kpi/dashboard?brand=all&from=2026-11-01&to=2026-11-26"
```

Di **n8n**:
1. Buat Credential bertipe **Header Auth**:
   - Name: `Authorization`
   - Value: `Bearer fta_...`
2. Gunakan node **HTTP Request** (`GET`) ke URL endpoint di bawah.

---

## 4. Daftar Endpoint (`/api/v1`)

| Method & Path | Scope | Parameter Query | Deskripsi |
|---|---|---|---|
| `GET /api/v1/me` | *(token valid apa pun)* | — | Metadata token aktif, scopes, brand_scope, rate limit, dan waktu server WIB. |
| `GET /api/v1/kpi/dashboard` | `kpi:read` / `api:read` | `brand` (`amura\|reglow\|all`), `from` (`YYYY-MM-DD`), `to` (`YYYY-MM-DD`) | GMV Finance, GMV valid, total/valid/batal/retur order, target GMV, & % capaian (hari bisnis cut-off 14:00 WIB). |
| `GET /api/v1/kpi/mom-runrate` | `kpi:read` / `api:read` | `brand` (`amura\|reglow`, wajib jika token multi-brand), `months` (`1..12`, default `3`) | Tren bulanan GMV Finance, pertumbuhan MoM %, dan proyeksi runrate bulan berjalan. |
| `GET /api/v1/cs/monitor` | `cs:read` / `api:read` | `brand` (`amura\|reglow`), `month` (`YYYY-MM`), `cs_name` | Performa per CS retention: closing sah, GMV Finance, target CS, % capaian, & open return alerts. |
| `GET /api/v1/rfm-cltv/summary` | `customers:read` / `api:read` | `brand` (`amura\|reglow`) | Distribusi segmen RFM (`customers`) dan status CLTV (`customer_cltv`). |
| `GET /api/v1/orders` | `orders:read` / `api:read` | `brand`, `from`, `to`, `status` (`all\|valid\|cancelled\|returned`), `cs_name`, `customer_phone`, `q`, `limit` (`1..500`, default `100`), `offset` | Daftar order ber-pagination lengkap dengan `business_day`, `gmv_finance`, dan `customer_phone` utuh. |
| `GET /api/v1/orders/unassigned` | `orders:read` / `api:read` | `brand`, `from`, `to`, `limit` (`1..500`), `offset` | Daftar order yang belum memiliki `cs_retention_name`. |
| `GET /api/v1/customers` | `customers:read` / `api:read` | `brand`, `rfm_segment`, `customer_phone`, `q`, `limit` (`1..500`, default `100`), `offset` | Daftar pelanggan ber-pagination lengkap dengan skor RFM, total spend, dan `customer_phone` utuh. |
| `GET /api/v1/return-alerts` | `orders:read` / `api:read` | `brand`, `status` (`unhandled\|handled\|all`, default `unhandled`), `limit` (`1..500`), `offset` | Daftar & total nilai berisiko Return Alert beserta status penanganannya. |
| `GET /api/v1/stock/snapshot` | `stock:read` / `api:read` | `brand` (`amura\|reglow`), `sku`, `warehouse`, `low_stock_max` | Snapshot stok terbaru per SKU & gudang (maks 500 baris). |
| `GET /api/v1/sync-broadcast/status` | `sync:read` / `api:read` | `brand` (`amura\|reglow\|all`) | 10 riwayat sinkronisasi Soscom terbaru, 10 broadcast Kirimdev terbaru, & ringkasan status Everpro. |

---

## 5. Pola Pagination (`orders`, `customers`, `return-alerts`, `orders/unassigned`)

Semua endpoint daftar mengembalikan metadata seragam:
```json
{
  "brand": "reglow",
  "total": 1240,
  "limit": 100,
  "offset": 0,
  "returned_rows": 100,
  "has_more": true,
  "next_offset": 100,
  "rows": [ ... ]
}
```
Selama `has_more === true`, panggil halaman berikutnya dengan `offset=<next_offset>`.

## 6. Kode Status HTTP
- `200 OK` — Permintaan berhasil.
- `401 Unauthorized` — Header `Authorization: Bearer fta_...` kosong, salah, sudah dicabut, atau kedaluwarsa.
- `403 Forbidden` — Scope token tidak mencukupi, `brand` di luar `brand_scope` token, IP tidak ada di `allowed_ips`, atau akun pemilik nonaktif / masih memakai password sementara.
- `422 Unprocessable Entity` — Parameter query tidak valid (mis. format tanggal bukan `YYYY-MM-DD`).
- `429 Too Many Requests` — Melewati batas `rate_limit` token per menit atau proteksi percobaan token gagal per IP.
