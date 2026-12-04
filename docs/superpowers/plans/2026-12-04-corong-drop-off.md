# Corong Drop-off Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Halaman `/corong-drop-off` (owner/admin) yang menampilkan corong 5 lapisan, kebocoran per gerbang, CS, SKU, sentuhan, jeda, tren, nilai, dan export list blast customer drop.

**Architecture:** `App\Lead\FunnelRefresh` mengisi tabel `funnel_gate_rows` (1 baris per brand × gerbang × customer) tiap malam lewat bagian `funnel` di `fairtrack:derived-refresh`. `CorongDropOffController` menjumlahkan tabel itu sesuai brand dan periode. Halaman React membaca endpoint itu dan memakai ulang `BlastExportDialog` + `getBlastListDetails` untuk list blast.

**Tech Stack:** Laravel 12, PostgreSQL, PHPUnit, React 19 + Vite, TypeScript, Playwright (uji browser).

**Spec:** `docs/superpowers/specs/2026-12-04-corong-drop-off-design.md`

## Status (4 Des 2026, berhenti atas permintaan Fai)

- Task 1-3 selesai dan di-commit: tabel + hitungan, endpoint (termasuk `/sku` per CS dan `total` di `/drop-customers`), halaman.
- Uji: test PHP corong 18 lulus (`FunnelRefreshTest`, `CorongDropOffApiTest`), seluruh suite lulus setelah folder `public/images/avatars` dikembalikan ke milik `crm-sinergi`; test unit frontend 3 lulus; `tsc` dan build bersih.
- Angka acuan di DB lokal `fairtrack_web` (SELECT read-only) cocok persis: 8.561 / 1.871 / 687 / 276 / 46, 21,9% / 53,6% / 75,2%, median 38, Rp218.002, onboarding 3.960 / 3.387 / 137 + 1.077 tidak dihitung. Data `fairtrack_web_verify` berbeda dari DB lokal, jadi angkanya lain.
- Uji browser 1280 dan 390 px: semua kontrol jalan (gerbang, keyboard, periode, Custom, CS, poin, dialog blast + Escape + unduh), state galat/belum dihitung/memuat tampil, tanpa scroll samping.
- Sisa: Task 4 (AGENTS.md), cek tampilan tema gelap, dan review Fai. Belum dicek ulang di browser: pesan batas 100 rb di list blast (kode sudah, build sudah).

## Global Constraints

- Order valid: `customer_id` terisi, `coalesce(status_order,'')` bukan `cancelled`/`returned`/`request_return`, tanggal WIB ≤ `as_of`.
- Batas drop: Amura 90 hari, Reglow 120 hari (`thresholdsFor` di `frontend/src/lib/rfmSegment.ts`).
- `% naik = naik / (naik + drop)`; `null` kalau `jalan * 2 > masuk`.
- SKU tampil kalau `naik + drop >= 30` dan `(naik + drop) * 2 >= customers`.
- Tidak ada migrasi atau tulis ke `fairtrack_web`. Uji di `fairtrack_web_verify` dan `fairtrack_web_test`.
- Teks UI bahasa Indonesia, tanpa em dash. Token warna dari `frontend/src/index.css` / `lib/styles.ts`.
- File baru milik `crm-sinergi`, 664. Git dijalankan sebagai `crm-sinergi`.
- Commit bahasa Indonesia (`feat(lead): ...`), push hanya kalau Fai minta.

## Review Focus

1. Workspace "Semua brand" (brand null): endpoint menjumlahkan dua brand, tombol blast nonaktif. Test endpoint tanpa `brand` di Task 2.
2. Periode Custom dengan `from > to` atau tanggal rusak: 422, UI menampilkan galat. Test di Task 2.
3. Customer dengan order bertanggal masa depan (> `as_of`): order itu tidak dihitung. Test di Task 1.
4. `product_summary` null atau berisi spasi ganda / huruf kecil: SKU tetap terbaca uppercase, tanpa string kosong. Test di Task 1.
5. Tabel belum pernah diisi untuk brand: `computed_at: null`, halaman menampilkan "Belum dihitung". Test di Task 2.

---

### Task 1: Tabel `funnel_gate_rows` dan `FunnelRefresh`

**Files:**
- Create: `database/migrations/2026_12_04_000001_create_funnel_gate_rows_table.php`
- Create: `app/Lead/FunnelRefresh.php`
- Modify: `app/Console/Commands/DerivedRefresh.php` (opsi `--only` default + `--today`, bagian `funnel` di PHP)
- Test: `tests/Feature/FunnelRefreshTest.php`

**Interfaces:**
- Produces: `FunnelRefresh::AT_RISK_DAYS` (`['amura' => 90, 'reglow' => 120]`), `FunnelRefresh::run(?string $today = null): array<string,int>` (jumlah baris per brand), tabel `funnel_gate_rows` (kolom sesuai spec bagian 5, plus `as_of`).

- [ ] **Step 1: Test gagal** untuk kasus berikut, masing-masing satu method:
  - naik/drop/jalan Amura 90 vs 91 hari dan Reglow 120 vs 121 hari;
  - order cancelled, returned, request_return, dan order > `as_of` dibuang;
  - atribusi gerbang 1: order Sabtu 15.00 WIB menjadi hari bisnis Senin, sehingga cocok dengan baris `cs_new_list` yang `valid_from`-nya Senin;
  - fallback `cs_retention_name`, lalu `(belum ter-assign)`;
  - SKU: `FREE-` dan `is_gift` dibuang, `"1 am-ts-20, 2  AM-NG-20"` → `{AM-NG-20, AM-TS-20}`, null → `{}`;
  - onboarding: skip "Customer sudah repeat order" diabaikan; status dijalankan/terjadwal/tanpa_jadwal/diabaikan;
  - follow-up: `daily_tracker` sesudah order target tidak dihitung;
  - `AT_RISK_DAYS` sama dengan angka di `rfmSegment.ts` (regex atas isi file).
- [ ] **Step 2:** Jalankan `PW=$(grep '^DB_PASSWORD=' .env | cut -d= -f2-); env DB_DATABASE=fairtrack_web_test DB_PASSWORD="$PW" php artisan test --filter=FunnelRefreshTest`. Harus FAIL (kelas belum ada).
- [ ] **Step 3:** Migrasi dan `FunnelRefresh`. Inti SQL, satu INSERT per brand di dalam transaksi setelah `DELETE ... WHERE brand = ?`:

```sql
WITH v AS (
  SELECT o.id, o.customer_id, (o.order_at AT TIME ZONE 'Asia/Jakarta')::date AS d,
         coalesce(o.finance_value, o.total) AS val,
         nullif(trim(o.cs_retention_name), '') AS csr, nullif(trim(o.cs_new_name), '') AS csn,
         o.product_summary AS ps, o.order_at,
         row_number() OVER (PARTITION BY o.customer_id ORDER BY o.order_at, o.id) AS n
    FROM orders o
   WHERE o.brand = :brand AND o.customer_id IS NOT NULL
     AND coalesce(o.status_order, '') NOT IN ('cancelled', 'returned', 'request_return')
     AND (o.order_at AT TIME ZONE 'Asia/Jakarta')::date <= :as_of
), c AS (SELECT customer_id, max(n) AS mx, max(d) AS last_d FROM v GROUP BY customer_id),
f AS (SELECT customer_id, d AS d1 FROM v WHERE n = 1),
g(gate, entry, need) AS (VALUES (1,1,2), (2,2,3), (3,3,4), (4,4,6)),
e AS (
  SELECT g.gate, g.need, v.*,
         to_char(((v.order_at AT TIME ZONE 'Asia/Jakarta') + interval '10 hours')::date
           + CASE WHEN extract(dow FROM ((v.order_at AT TIME ZONE 'Asia/Jakarta') + interval '10 hours')::date) = 0 THEN 1 ELSE 0 END,
           'YYYY-MM-DD') AS bday
    FROM g JOIN v ON v.n = g.entry
), cs1 AS (
  SELECT e.customer_id, min(nullif(trim(l.cs_retention_name), '')) AS cs
    FROM e JOIN cs_new_list l
      ON l.is_active AND lower(trim(l.cs_new_name)) = lower(e.csn)
     AND (l.brand IS NULL OR l.brand = 'both' OR l.brand = :brand)
     AND (l.valid_from IS NULL OR e.bday >= l.valid_from)
     AND (l.valid_until IS NULL OR e.bday <= l.valid_until)
   WHERE e.gate = 1
   GROUP BY e.customer_id
), gifts AS (SELECT DISTINCT upper(trim(sku)) AS sku FROM sku_prices WHERE brand = :brand AND is_gift),
sk AS (
  SELECT e.gate, e.customer_id, array_agg(DISTINCT s.sku ORDER BY s.sku) AS skus
    FROM e CROSS JOIN LATERAL (
      SELECT upper(trim(regexp_replace(trim(x), '^[0-9]+\s+', ''))) AS sku
        FROM unnest(string_to_array(coalesce(e.ps, ''), ',')) AS x) s
   WHERE s.sku <> '' AND s.sku NOT LIKE 'FREE-%' AND s.sku NOT IN (SELECT sku FROM gifts)
   GROUP BY e.gate, e.customer_id
), ob AS (
  SELECT order_id,
         count(*) FILTER (WHERE NOT rep) AS kept,
         count(*) FILTER (WHERE NOT rep AND status = 'sudah') AS done
    FROM (SELECT order_id, status,
                 (status = 'skip' AND coalesce(skip_reason, '') ILIKE '%sudah repeat order%') AS rep
            FROM onboarding WHERE order_id IN (SELECT id FROM e WHERE gate = 1)) x
   GROUP BY order_id
), base AS (
  SELECT e.gate, e.customer_id, f.d1, e.id AS entry_id, e.d AS entry_date, t.d AS target_date, t.val AS target_value,
         CASE WHEN e.gate = 1 THEN coalesce(cs1.cs, e.csr, '(belum ter-assign)') ELSE coalesce(e.csr, '(belum ter-assign)') END AS cs,
         CASE WHEN c.mx >= e.need THEN 'naik' WHEN :as_of - c.last_d > :at_risk THEN 'drop' ELSE 'jalan' END AS status,
         CASE WHEN e.gate <> 1 THEN NULL WHEN ob.order_id IS NULL THEN 'tanpa_jadwal' WHEN ob.kept = 0 THEN 'diabaikan'
              WHEN ob.done > 0 THEN 'dijalankan' ELSE 'terjadwal' END AS onboarding_state,
         coalesce(sk.skus, '{}') AS skus
    FROM e JOIN c ON c.customer_id = e.customer_id JOIN f ON f.customer_id = e.customer_id
    LEFT JOIN v t ON t.customer_id = e.customer_id AND t.n = e.need
    LEFT JOIN cs1 ON e.gate = 1 AND cs1.customer_id = e.customer_id
    LEFT JOIN ob ON e.gate = 1 AND ob.order_id = e.id
    LEFT JOIN sk ON sk.gate = e.gate AND sk.customer_id = e.customer_id
), fu AS (
  SELECT DISTINCT b.gate, b.customer_id
    FROM base b JOIN daily_tracker dt ON dt.customer_id = b.customer_id
     AND dt.track_date ~ '^\d{4}-\d{2}-\d{2}$'
     AND dt.track_date::date >= b.entry_date
     AND dt.track_date::date < least(coalesce(b.target_date, b.entry_date + 90), b.entry_date + 90)
)
INSERT ... SELECT b.*, (fu.customer_id IS NOT NULL), :as_of, now() FROM base b LEFT JOIN fu USING (gate, customer_id)
```

  Di `DerivedRefresh`: signature `{--only=rfm,cltv,btyd,funnel} {--today=}`. Bagian selain `funnel` diteruskan ke Node, dan Node dilewati kalau tidak ada. `funnel` jalan sesudahnya lewat `FunnelRefresh::run($today)`, dengan log baris per brand.
- [ ] **Step 4:** Jalankan test Task 1. Harus PASS.
- [ ] **Step 5:** Migrasi verify (`env DB_DATABASE=fairtrack_web_verify php artisan migrate --force`), lalu `env DB_DATABASE=fairtrack_web_verify php artisan fairtrack:derived-refresh --only=funnel --today=2026-12-04`. Cocokkan angka acuan spec bagian 11 dengan SELECT ke `funnel_gate_rows` (cohort Amura 1 Jun sampai 31 Agu 2026).
- [ ] **Step 6:** Commit `feat(lead): tabel funnel_gate_rows dan hitungan corong drop-off`.

### Task 2: Endpoint `CorongDropOffController`

**Files:**
- Create: `app/Http/Controllers/CorongDropOffController.php`
- Modify: `routes/api.php` (grup `role:admin` yang memuat `/lead/query`)
- Test: `tests/Feature/CorongDropOffApiTest.php`

**Interfaces:**
- Consumes: `funnel_gate_rows`, `FunnelRefresh::AT_RISK_DAYS`.
- Produces: `GET /api/lead/corong-dropoff?brand=&from=&to=` (bentuk respons spec bagian 7) dan `GET /api/lead/corong-dropoff/drop-customers?brand=&from=&to=&gate=` → `{ "ids": number[] }`.

- [ ] **Step 1: Test gagal:**
  - owner 200, admin 200, CS 403;
  - tanggal salah 422; `from > to` 422;
  - tabel kosong → `computed_at` null;
  - lapisan = [g1.masuk, g1.naik, g2.naik, g3.naik, g4.naik];
  - `pct` null saat jalan lebih dari separuh;
  - SKU di bawah 30 masuk `hidden`;
  - tanpa `brand` menjumlahkan dua brand;
  - `drop-customers` hanya mengembalikan id berstatus drop di gerbang itu.
- [ ] **Step 2:** Jalankan dan pastikan FAIL.
- [ ] **Step 3:** Implementasi. Filter dasar: `brand = ?` (opsional) dan `first_order_date BETWEEN ? AND ?` (opsional). Kueri:
  - per gerbang `GROUP BY gate`;
  - CS `GROUP BY gate, cs`;
  - SKU `CROSS JOIN unnest(entry_skus)`;
  - sentuhan `GROUP BY gate, onboarding_state` dan `GROUP BY gate, has_followup`;
  - jeda: `width_bucket` manual per kelompok, median `percentile_disc(0.5)`;
  - tren tanpa filter periode, `entry_date + 90 <= as_of`, 12 bulan terakhir;
  - nilai `avg(target_value)` baris naik.

  Fungsi `pct()` di PHP dipakai bersama untuk gerbang, CS, SKU, dan sentuhan.
- [ ] **Step 4:** Jalankan dan pastikan PASS. Jalankan juga seluruh `php artisan test`.
- [ ] **Step 5:** Commit `feat(lead): endpoint corong drop-off`.

### Task 3: Halaman `CorongDropOff`

**Files:**
- Create: `frontend/src/lib/corongDropOff.ts` (tipe respons, `fetchCorong`, `fetchDropCustomerIds`, `periodRange`, `simulate`, `exportCorongBlast`)
- Create: `frontend/src/pages/CorongDropOff.tsx`
- Modify: `frontend/src/components/AppShell.tsx` (judul route, menu di bawah Konversi Repeat, `<Route>`)
- Test: `frontend/src/lib/corongDropOff.test.mjs` (`periodRange`, `simulate`)

**Interfaces:**
- Consumes: endpoint Task 2, `getBlastListDetails`, `BlastExportDialog`, `saveBroadcastList`, `logBlastListExport`, `useNarrow`, `CardTable`, `DatePicker`, `brandStore`.
- Produces: komponen default `CorongDropOff`.

- [ ] **Step 1:** Test unit gagal:
  - `periodRange('bulan_ini', '2026-12-04')` → `{from:'2026-12-01', to:'2026-12-04'}`;
  - `periodRange('bulan_lalu', '2026-12-04')` → `{from:'2026-11-01', to:'2026-11-30'}`;
  - `historis` → `{}`;
  - `simulate({avg_target_value:218002, drop:6690, resolved:8561}, 5)` → `{customers:428, value:93304856}`.
- [ ] **Step 2:** `cd frontend && npx tsx --test src/lib/corongDropOff.test.mjs` harus FAIL.
- [ ] **Step 3:** Implementasi lib dan halaman. Tata letak mengikuti `docs/designs/corong-drop-off/canvas/Main.dc.html` dan `Mobile.dc.html`, dengan state dari `States.dc.html`.
- [ ] **Step 4:** Test unit PASS. Lalu `npx tsc --noEmit -p .` dan `npm run build`, kemudian `chown -R crm-sinergi:crm-sinergi public/app`.
- [ ] **Step 5:** Uji browser di verify:
  - lebar 1280 dan 390 px tanpa scroll samping;
  - klik tiap gerbang dan periode, Custom, simulasi;
  - dialog blast: buka, Escape menutup, Simpan mengunduh file;
  - state belum dihitung, kosong, dan galat;
  - console bersih.
- [ ] **Step 6:** Commit `feat(lead): halaman Corong Drop-off`.

### Task 4: Catatan

- [x] `AGENTS.md`: tambah `funnel` di bagian Cron (`fairtrack:derived-refresh` 02:00 kini termasuk corong) dan catatan bahwa Corong Drop-off khusus web.
- [ ] Vault Obsidian: progres, angka uji, temuan.
- [ ] Commit `docs: catat corong drop-off`.
