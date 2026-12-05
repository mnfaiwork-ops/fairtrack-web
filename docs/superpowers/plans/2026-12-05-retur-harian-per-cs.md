# Retur Harian per CS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tambah tabel "Retur harian per CS" (Total / Sendiri / Dari CS New + tanda Naik + daftar order saat angka diklik) di tab Analitik Return Alert Lead.

**Architecture:** Logika atribusi dan hitungan ada di `App\Lead\ReturnDailyPerCs` (PHP, Postgres). Kelas ini dipakai dua endpoint owner/admin di `ReturnDailyPerCsController`. Frontend khusus web (lib + komponen) dipasang ke `pages/ReturnAlert.tsx` dengan satu baris.

**Tech Stack:** Laravel 12, PostgreSQL, React 19 + TypeScript.

**Spec:** `docs/superpowers/specs/2026-12-05-retur-harian-per-cs-design.md`

## Global Constraints

- Hari retur = `min(return_alerts.detected_at)` per order, tanggal kalender WIB. Satu order dihitung sekali.
- `status_order = 'cancelled'` tidak dihitung. Order harus `o.brand = brand` yang dipilih.
- Dari CS New: `cs_new_list` aktif, `lower(trim(cs_new_name))` cocok, brand NULL/'both'/sama, `valid_from`/`valid_until` dibandingkan dengan `CsScope::businessDaySql('o')`. Sendiri: retensi cocok dengan nama CS + `cs_alias` (lower/trim), dan bukan Dari CS New milik CS itu. Total = Sendiri + Dari CS New.
- CS aktif: `users.role = 'cs'`, `is_active`, `brand_scope` NULL atau sama dengan brand. Nama = `display_name ?: username`.
- Baseline = jumlah retur 30 hari sebelum D (D tidak ikut) ÷ 30. Naik = `count >= 3 && count >= 2 * baseline`.
- Rasio 30 hari (Total saja): order bertanggal WIB D-44 sampai D-14, retur = ada alert apa pun.
- Tanggal bawaan = kemarin (WIB). Tanggal di masa depan ditolak (422).
- Hanya owner/admin. CS dapat 403. Uji hanya di `fairtrack_web_test` / `fairtrack_web_verify`.

## Review Focus

- CS dengan beberapa alias dan nama retensi berbeda huruf besar/spasi: semua masuk Sendiri.
- Order CS New yang kolom retensinya juga diisi nama CS itu: hanya masuk Dari CS New, tidak dobel di Total.
- Order sebelum rotasi pasangan (`valid_until` lewat): masuk ke pasangan lama, bukan pasangan baru.
- Order dengan alert `problem` lalu `returned` di hari berbeda: dihitung sekali, di hari alert pertama.
- Daftar order yang muncul saat diklik harus sama jumlahnya dengan angka di tabel.

---

### Task 1: Backend (kelas, endpoint, test)

**Files:**
- Create: `app/Lead/ReturnDailyPerCs.php`
- Create: `app/Http/Controllers/ReturnDailyPerCsController.php`
- Modify: `routes/api.php`: dua route di grup `role:admin`, dekat `/lead/corong-dropoff`.
- Test: `tests/Feature/ReturnDailyPerCsApiTest.php`

**Interfaces:**
- `ReturnDailyPerCs::summary(string $brand, string $date): array` mengembalikan `['date' => D, 'baseline_days' => 30, 'rows' => list<{cs, total, own, csNew: {count:int, baseline:float, rising:bool}, ratio30: {orders:int, returns:int, pct:?float}}>]`. Urutan: punya `rising` dulu, lalu total.count turun, lalu nama.
- `ReturnDailyPerCs::orders(string $brand, string $date, string $cs, string $part): array` dengan `$part` salah satu dari `total|own|csnew`. Mengembalikan `['orders' => list<{order_id, customer_name, cs_new_name, cs_retention_name, courier, total, order_date, first_alert_at, categories, reason, part}>, 'top_reasons' => list<{label, count}>, 'top_couriers' => list<{label, count}>]` (maks 3 per daftar).
- `GET /api/lead/return-daily-per-cs?brand=&date=` dan `GET /api/lead/return-daily-per-cs/orders?brand=&date=&cs=&part=`. `brand` wajib (`amura|reglow`).

Langkah:
- [ ] Tulis test (gagal dulu). Nama CS dan CS New fiktif ("CS Uji X", "New Uji Y"), supaya tidak bentrok dengan seed `cs_new_list`:
  - `test_akses_hanya_owner_dan_admin` (cs 403, admin 200).
  - `test_validasi_brand_dan_tanggal` (brand salah, format salah, dan tanggal besok: 422).
  - `test_partisi_sendiri_csnew_total` (order retensi X: own; order cs_new pasangan X dengan retensi X: hanya csnew; total = 2).
  - `test_alias_dan_huruf_besar` (retensi " cs uji x " dan alias: own).
  - `test_pasangan_bertanggal` (`valid_until` sebelum hari bisnis order: tidak masuk csnew X).
  - `test_alert_pertama_dihitung_sekali` (problem hari D-1, returned hari D: tidak muncul di D, masuk baseline).
  - `test_cancelled_dan_brand_lain_diabaikan`.
  - `test_tanda_naik` (baseline 0, count 3: rising; count 2: tidak; baseline 2 = 60 retur/30 hari, count 3: tidak).
  - `test_cs_tidak_aktif_dan_brand_lock` (CS nonaktif tidak muncul; CS `brand_scope=reglow` tidak muncul di amura).
  - `test_daftar_order_cocok_dengan_angka` (jumlah order dari endpoint `/orders` sama dengan count di tabel untuk tiap part; top_reasons terisi).
  - `test_rasio_30_hari` (order D-20 retur + D-20 tidak retur: pct 50; order D-5 tidak ikut).
- [ ] Jalankan dan pastikan gagal: `PW=$(grep '^DB_PASSWORD=' .env | cut -d= -f2-); env DB_DATABASE=fairtrack_web_test DB_PASSWORD="$PW" php artisan test --filter=ReturnDailyPerCs`
- [ ] Implementasi. CTE nama CS dibuat dari PHP sebagai `VALUES (cs, norm)`. Atribusi ditulis sekali (`attributionSql(baseCte)`), lalu dipakai untuk retur 31 hari, rasio, dan daftar order.
- [ ] Jalankan test sampai hijau, lalu jalankan semua test (tidak boleh ada test baru yang gagal; 2 gagal PHP 8.2 di `CsDashboardApiTest` sudah diketahui).

### Task 2: Frontend

**Files:**
- Create: `frontend/src/lib/returnDailyPerCs.ts` (tipe + `getReturnDailyPerCs(brand, date)`, `getReturnDailyOrders(brand, date, cs, part)`, `yesterdayWib(): string`)
- Create: `frontend/src/components/ReturnDailyPerCs.tsx` (`export default function ReturnDailyPerCs({ brand }: { brand: 'amura'|'reglow' })`)
- Modify: `frontend/src/pages/ReturnAlert.tsx`: render `<ReturnDailyPerCs brand={activeBrand} />` di atas panel analitik.

Isi komponen:
- Judul "Retur harian per CS" dan label hari (kemarin/hari ini (belum penuh)/tanggal).
- Tombol ◀ ▶ dan input tanggal (maks hari ini).
- Kolom tabel: CS | Total | Sendiri | Dari CS New | Rasio 30 hari. Tiap angka bisa diklik, dengan teks kecil "biasa X/hari" dan tanda "▲ Naik" bila `rising`.
- Klik angka membuka panel detail di bawah tabel: judul (CS · bagian · tanggal), 3 alasan dan 3 kurir teratas, tabel order, dan tombol tutup.
- `useNarrow()`: tiap CS jadi kartu.
- Hanya variabel CSS tema (`var(--color-…)`) dan `cardStyle`.
- [ ] `cd frontend && npx tsc --noEmit -p .` bersih, lalu `npm run build`.

### Task 3: Dokumentasi dan uji di localhost

- [ ] AGENTS.md "Fitur khusus web": tambah Retur Harian per CS (file lib/komponen, endpoint, satu baris di `pages/ReturnAlert.tsx`, spec).
- [ ] Data contoh di verify: isi `cs_alias`/`cs_new_list`/`return_alerts` fiktif untuk CS Uji (akun CS uji aktif) dengan `detected_at` 30 hari terakhir.
- [ ] Uji Playwright di 8011: desktop 1280 dan HP 390, mode terang dan gelap, klik angka membuka detail, tanpa scroll samping, tanpa error console.
- [ ] Commit tidak dilakukan sampai Fai meminta.
