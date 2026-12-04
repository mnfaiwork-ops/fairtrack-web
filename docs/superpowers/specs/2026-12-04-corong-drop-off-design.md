# Spec: Corong Drop-off (FairTrack Web)

- Tanggal: 4 Des 2026
- Status: menunggu review Fai
- Desain yang disetujui: kanvas https://claude.ai/artifact/4fuV3BL78K2h7F4cSgcSgf (versi `1796372505-af8a`), salinan di `docs/designs/corong-drop-off/canvas/`
- Asal: meeting Fai dengan Pak Rev, 2 Des 2026 (poin 2 dan 5). Handoff: `docs/handoff/2026-12-04-corong-drop-off.md`

## 1. Tujuan

Halaman analisa corong customer per tahap RFM. Lead bisa melihat:

1. Gerbang mana yang paling banyak membuat customer drop.
2. CS mana yang paling banyak kehilangan customer di gerbang itu.
3. SKU apa yang dibeli customer yang lanjut, dan SKU apa yang dibeli customer yang drop.
4. Langkah berikutnya: sentuhan CS, waktu beli ulang, tren per bulan, nilai omzet yang hilang, dan list blast customer drop.

Fitur dianggap selesai kalau:

- Angka Amura untuk cohort order pertama 1 Jun sampai 31 Agu 2026, dihitung per 4 Des 2026 di salinan data lokal, sama dengan angka acuan di bagian 11.
- Halaman tampil di 1280 px dan 390 px tanpa scroll samping, dengan state memuat, kosong, galat, dan belum dihitung.

## 2. Ruang lingkup

Termasuk:

- Tabel turunan `funnel_gate_rows`, diisi ulang tiap malam oleh `fairtrack:derived-refresh`.
- Endpoint baca `GET /api/lead/corong-dropoff`, khusus owner/admin.
- Halaman `/corong-drop-off` untuk layar lebar dan HP.
- Tombol "Buat list blast" yang mengekspor customer drop gerbang terpilih.

Tidak termasuk:

- Versi desktop Tauri. Fitur ini khusus web dan menjadi pengecualian aturan paritas.
- Akses untuk akun CS.
- Hitung ulang dari tombol di web. Hitungan hanya jalan di jadwal 02.00 atau lewat command manual.
- Nama produk per SKU. DB tidak menyimpannya, jadi UI menampilkan kode SKU.
- Impor histori order ke produksi. Itu keputusan dan tugas Fai (bagian 12).

## 3. Definisi

### 3.1 Order valid dan hari ini

- Order valid: `customer_id` terisi dan `coalesce(status_order, '')` bukan `cancelled`, `returned`, atau `request_return`.
- Tanggal order dibaca dalam WIB: `(order_at AT TIME ZONE 'Asia/Jakarta')::date`.
- Hari ini = tanggal WIB saat hitungan jalan. Order bertanggal setelah hari ini tidak dihitung (DB lokal punya order Amura sampai 17 Des 2026).
- Urutan order per customer: `row_number() OVER (PARTITION BY brand, customer_id ORDER BY order_at, id)`.

### 3.2 Lapisan dan gerbang

Lima lapisan corong: order ke-1, ke-2, ke-3, ke-4, ke-6. Tahapnya mengikuti `rfmSegment.ts`: New 1x, Developing 2-3x, Active 4-5x, Loyal 6x+.

| Gerbang | Masuk tahap | Target | Label |
|---|---|---|---|
| 1 | order ke-1 | order ke-2 | New → Developing |
| 2 | order ke-2 | order ke-3 | 2x → 3x |
| 3 | order ke-3 | order ke-4 | Developing → Active |
| 4 | order ke-4 | order ke-6 | Active → Loyal |

Customer masuk sebuah gerbang kalau punya order valid ke-(masuk). Order itu disebut *order masuk*. Order ke-(target) disebut *order target*.

### 3.3 Status customer di gerbang

- **Naik**: jumlah order valid customer ≥ target.
- **Drop**: belum naik, dan hari ini dikurangi tanggal order valid terakhir lebih dari batas At-Risk brand (Amura 90 hari, Reglow 120 hari, sama dengan `thresholdsFor` di `rfmSegment.ts`).
- **Berjalan**: belum naik, masih di dalam batas.

### 3.4 Persen naik

- `% naik = naik / (naik + drop)`. Customer berjalan tidak ikut.
- Angka dinilai kalau berjalan ≤ separuh dari masuk. Kalau berjalan lebih dari separuh, angka ditampilkan "–" dengan keterangan "belum bisa dinilai, [n] dari [m] customer masih berjalan". Aturan ini berlaku untuk gerbang, baris CS, dan baris SKU.

### 3.5 Cohort dan periode

- Cohort = customer dengan order valid ke-1 di rentang periode. Corong, tabel CS, SKU, sentuhan, jeda, dan nilai memakai cohort yang sama, lalu diikuti sampai hari ini.
- Pilihan periode: Historis (tanpa batas), Bulan ini, Bulan lalu, Custom (rentang tanggal order pertama). Default: Historis.
- Pengecualian: tren per bulan (bagian 3.9) selalu memakai semua bulan, dan bulan di dalam periode terpilih diberi warna.

### 3.6 Atribusi CS

CS dicatat saat customer masuk tahap.

- **Gerbang 1:** CS retensi dari `cs_new_list` yang cocok dengan `cs_new_name` order ke-1, dengan logika yang sama dengan `CsScope::csNewExists`:
  - `is_active`, nama `cs_new_name` sama tanpa beda huruf besar kecil dan spasi tepi;
  - `brand` kosong, `'both'`, atau sama dengan brand order;
  - hari bisnis order berada di antara `valid_from` dan `valid_until`.

  Hari bisnis = tanggal WIB dari `order_at + 10 jam` (hari bisnis berakhir 14.00 WIB). Kalau hasilnya hari Minggu, pindah ke Senin. Kalau ada lebih dari satu baris cocok, ambil `min(cs_retention_name)` (sama dengan `base3.sql`).

  Fallback: `cs_retention_name` order ke-1, lalu "(belum ter-assign)".
- **Gerbang 2 sampai 4:** `cs_retention_name` di order masuk, atau "(belum ter-assign)" kalau kosong.

### 3.7 SKU

- SKU diambil dari `product_summary` order masuk. Formatnya `"1 AM-TS-20,1 AM-NG-20"`; pemecahannya sama dengan `parseProductSummary`: pisah koma, buang angka jumlah di depan. Kode SKU di-uppercase dan di-trim, lalu satu customer dihitung sekali per SKU.
- Dibuang: SKU berawalan `FREE-`, dan SKU yang punya baris `sku_prices` dengan `is_gift = true` untuk brand itu (versi harga mana pun, cocok tanpa beda huruf besar kecil).
- Sebuah SKU ditampilkan kalau naik + drop ≥ 30 dan naik + drop ≥ separuh customer SKU itu. SKU lain dihitung sebagai "tersembunyi" dan jumlahnya ditampilkan.
- Selisih = % naik SKU dikurangi % naik gerbang, dalam poin persen.
  - "Bikin beli lagi": selisih > 0, urut selisih terbesar, maksimal 10.
  - "Sebelum drop": selisih < 0, urut selisih terkecil, maksimal 10.

### 3.8 Sentuhan CS

Tiap representasi menampilkan masuk, naik, drop, berjalan, dan % naik per kelompok.

**Onboarding (hanya gerbang 1).** Onboarding hanya dijadwalkan untuk order pertama, jadi gerbang 2 sampai 4 menampilkan keterangan itu dan tidak punya tabel onboarding.

Baris `onboarding` dibaca dengan `order_id` = order masuk. Urutan aturannya sama dengan angka desain (dicek ke DB lokal: 3.960 / 3.387 / 137, dengan 1.077 tidak dihitung):

| Kelompok | Syarat |
|---|---|
| Onboarding dijalankan | ada tahap `status = 'sudah'` |
| Tidak dihitung | selain itu, ada tahap `status = 'skip'`; hanya jumlahnya yang ditampilkan di catatan |
| Jadwal ada, belum dijalankan | selain itu, ada baris |
| Tanpa jadwal onboarding | tidak ada baris sama sekali |

Skip terbanyak beralasan "Customer sudah repeat order". Customer itu naik sebelum jadwal, jadi kalau dihitung sebagai "belum dijalankan", % naik kelompok itu naik dengan sendirinya. Skip alasan lain (mis. "Order dibatalkan/retur") juga keputusan CS, bukan onboarding yang terlewat.

**Follow-up (semua gerbang).** Ada follow-up kalau ada baris `daily_tracker` dengan `customer_id` yang sama dan `track_date` di rentang `[tanggal order masuk, min(tanggal order target, tanggal order masuk + 90 hari))`. Batas order target dipakai supaya follow-up sesudah customer naik tidak ikut dihitung.

Catatan `daily_tracker` baru ada sejak tanggal terkecil di tabel itu (24 Jul 2026 di DB lokal). Endpoint mengirim tanggal itu, dan UI menulis: "Catatan daily tracker baru ada sejak [tanggal]; customer yang masuk tahap sebelumnya bisa tercatat Tidak ada."

Angka sentuhan menunjukkan hubungan, bukan sebab. UI menulisnya di bawah tabel sentuhan.

### 3.9 Jeda, tren, dan nilai

- **Jeda beli lagi:** untuk customer naik, jumlah hari dari order masuk ke order target. Ada enam kelompok: 0-14, 15-30, 31-45, 46-60, 61-90, dan lebih dari 90 hari. Median ikut ditampilkan.
  - Gerbang 1 menandai H+0, H+15, dan H+30 sebagai jadwal onboarding.
  - Teks "lewat H+45" menghitung tiga kelompok terakhir.
- **Tren per bulan:** dikelompokkan per bulan tanggal order masuk (untuk gerbang 1 sama dengan bulan order pertama).
  - Yang dihitung hanya customer dengan order masuk + 90 hari ≤ hari ini.
  - % naik dalam 90 hari = customer yang order targetnya ≤ order masuk + 90 hari, dibagi customer yang dihitung.
  - Yang ditampilkan: 12 bulan terakhir yang punya customer. Bulan terakhir diberi tanda `*` karena baru sebagian customernya lewat 90 hari.
- **Nilai:**
  - Rata-rata nilai order target = rata-rata `coalesce(finance_value, total)` order target customer naik.
  - Omzet hilang = drop × rata-rata itu.
  - Simulasi +1, +3, +5, dan +10 poin: tambahan customer = `round(poin / 100 × (naik + drop))`, nilainya = tambahan × rata-rata.
  - Kartu nilai disembunyikan kalau % naik gerbang ditampilkan "–".

## 4. Arsitektur

```
orders, cs_new_list, onboarding, daily_tracker, sku_prices
        │  02.00: fairtrack:derived-refresh --only=...,funnel
        ▼
App\Lead\FunnelRefresh  (satu transaksi: DELETE + INSERT…SELECT per brand)
        ▼
funnel_gate_rows  (1 baris per brand × gerbang × customer)
        ▼
GET /api/lead/corong-dropoff  (App\Http\Controllers\CorongDropOffController, jumlahkan sesuai filter)
        ▼
frontend/src/pages/CorongDropOff.tsx  (+ lib/corongDropOff.ts)
```

Hitungan ditulis sebagai SQL Postgres di PHP, tidak lewat engine Node `scripts/derived/refresh.ts`. Alasannya: engine Node ada untuk menjalankan kode desktop apa adanya, sedangkan fitur ini tidak punya versi desktop.

## 5. Tabel `funnel_gate_rows`

Migrasi baru. Diuji di `fairtrack_web_verify`, tidak dijalankan di `fairtrack_web`.

| Kolom | Tipe | Isi |
|---|---|---|
| `brand` | text | `amura` / `reglow` |
| `gate` | smallint | 1-4 |
| `customer_id` | bigint | |
| `first_order_date` | date | tanggal WIB order valid ke-1 |
| `entry_order_id` | bigint | order masuk |
| `entry_date` | date | tanggal WIB order masuk |
| `cs` | text | hasil atribusi (3.6) |
| `status` | text | `naik` / `drop` / `jalan` |
| `target_date` | date null | tanggal order target, hanya kalau naik |
| `target_value` | double null | `coalesce(finance_value, total)` order target |
| `onboarding_state` | text null | `dijalankan` / `terjadwal` / `tanpa_jadwal` / `diabaikan`; null untuk gerbang 2-4 |
| `has_followup` | boolean | 3.8 |
| `entry_skus` | text[] | SKU order masuk tanpa hadiah, unik |
| `as_of` | date | tanggal "hari ini" yang dipakai hitungan (bisa dikunci untuk uji) |
| `computed_at` | timestamptz | waktu hitungan |

Primary key `(brand, gate, customer_id)`. Indeks `(brand, gate, first_order_date)` dan `(brand, gate, entry_date)`.

## 6. Hitungan: `App\Lead\FunnelRefresh`

- `DerivedRefresh`:
  - Default opsi berubah menjadi `--only=rfm,cltv,btyd,funnel`.
  - Bagian `funnel` dikerjakan di PHP. Bagian lain tetap diteruskan ke Node, dan Node tidak dipanggil kalau hanya `funnel` yang diminta.
  - Jadwal 02.00 di `routes/console.php` tidak berubah karena memakai default.
- Per brand, dalam satu transaksi: `DELETE FROM funnel_gate_rows WHERE brand = ?`, lalu satu `INSERT … SELECT`. Kalau gagal, isi lama tetap ada.
- SQL memakai CTE dan `row_number()`, tanpa subquery korelasi per customer (pelajaran dari eksplorasi: subquery korelasi timeout). Kerangkanya `docs/designs/corong-drop-off/sql/base3.sql` dan `base4.sql`, dengan perubahan:
  - batas drop per brand;
  - jeda dan nilai dihitung ke order target, bukan order berikutnya (beda hanya di gerbang 4);
  - kolom sentuhan dan SKU ditambahkan.
- Batas At-Risk ditulis di satu tempat di PHP (`FunnelRefresh::AT_RISK_DAYS = ['amura' => 90, 'reglow' => 120]`), dengan komentar yang merujuk ke `rfmSegment.ts`. Test memastikan nilainya sama dengan file TS itu.
- Log: jumlah baris per brand dan lama hitungan, lewat `$this->info` di command.
- `FunnelRefresh::run(?string $today = null)`: tanggal hari ini bisa dikunci untuk uji angka. Command menerimanya lewat opsi `--today=YYYY-MM-DD`; tanpa opsi itu dipakai tanggal WIB saat ini.

## 7. Endpoint

`GET /api/lead/corong-dropoff`. Route masuk grup yang sama dengan `/lead/query` (owner/admin). Akun CS mendapat 403.

Parameter:

| Nama | Wajib | Isi |
|---|---|---|
| `brand` | tidak | `amura` / `reglow`; kosong = semua brand (status tiap baris sudah memakai batas brand masing-masing) |
| `from`, `to` | tidak | `YYYY-MM-DD`, rentang tanggal order pertama; kosong = Historis |

Validasi: tanggal harus valid dan `from ≤ to`. Kalau salah, kembalikan 422.

Respons:

```json
{
  "computed_at": "2026-12-05T02:03:11+07:00",
  "today": "2026-12-05",
  "at_risk_days": {"amura": 90, "reglow": 120},
  "followup_since": "2026-07-24",
  "layers": [{"order": 1, "customers": 8561}, {"order": 2, "customers": 1871}, {"order": 3, "customers": 687}, {"order": 4, "customers": 276}, {"order": 6, "customers": 46}],
  "gates": [{
    "gate": 1, "entry": 1, "target": 2,
    "masuk": 8561, "naik": 1871, "drop": 6690, "jalan": 0, "pct": 21.9,
    "cs": [{"cs": "…", "masuk": 0, "naik": 0, "drop": 0, "jalan": 0, "pct": 0}],
    "sku": {"up": [{"sku": "AM-TS-20", "customers": 0, "naik": 0, "drop": 0, "jalan": 0, "pct": 0, "delta": 0}], "down": [], "hidden": 0},
    "touch": {
      "onboarding": {"rows": [{"key": "dijalankan", "masuk": 0, "naik": 0, "drop": 0, "jalan": 0, "pct": 0}], "ignored": 1077},
      "followup": {"rows": [{"key": "ada", "masuk": 0, "naik": 0, "drop": 0, "jalan": 0, "pct": 0}]}
    },
    "timing": {"bins": [290, 413, 394, 277, 309, 188], "median": 38},
    "trend": [{"month": "2025-12", "customers": 2860, "pct": 22.5}],
    "value": {"avg_target_value": 218002, "drop": 6690, "resolved": 8561}
  }]
}
```

- `pct` bernilai `null` kalau tidak bisa dinilai (3.4).
- `value` bernilai `null` kalau `pct` gerbangnya null.
- `touch.onboarding` hanya ada di gerbang 1.
- Kalau tabel kosong untuk brand itu, respons `{"computed_at": null}`, dan UI menampilkan state "belum dihitung".
- Angka contoh di atas hanya untuk menggambarkan bentuk respons.

Simulasi poin dihitung di browser dari `value`.

## 8. Halaman

File: `frontend/src/pages/CorongDropOff.tsx`, query dan tipe di `frontend/src/lib/corongDropOff.ts`. Route `/corong-drop-off`, judul "Corong Drop-off", menu grup "CS & Retensi" tepat di bawah "Konversi Repeat" di `AppShell.tsx`. Brand mengikuti `brandStore`.

Tata letak mengikuti kanvas `Main.dc.html` (lebar) dan `Mobile.dc.html` (HP, `useNarrow`):

1. Header:
   - judul dan filter periode (Historis, Bulan ini, Bulan lalu, Custom dengan `DatePicker`);
   - kalimat definisi: "Drop = tidak order lagi lebih dari [90/120] hari", sesuai brand aktif; kalau semua brand, keduanya ditulis;
   - waktu `computed_at`.
2. Corong lima lapisan, dengan kartu kebocoran tiap gerbang di samping lapisan. Di HP, kartu diselipkan di antara lapisan.
   - Klik kartu memilih gerbang. Kartu juga bisa dipilih dengan keyboard (button, Enter/Spasi).
   - Gerbang default: gerbang dengan drop terbanyak di antara gerbang yang bisa dinilai.
3. Detail kebocoran gerbang terpilih: sentuhan CS, jeda beli lagi, tren per bulan (di HP digeser ke samping di dalam kotaknya sendiri), dan nilai beserta simulasi.
4. Tabel CS gerbang terpilih. Di HP menjadi kartu lewat `CardTable`.
5. Dua daftar SKU dengan jumlah SKU tersembunyi.

State, mengikuti `States.dc.html`:

| State | Kapan | Isi |
|---|---|---|
| Memuat | saat fetch | kerangka sesuai desain |
| Galat | fetch gagal | pesan dan tombol "Coba lagi" |
| Belum dihitung | `computed_at` null | "Belum dihitung. Hitungan pertama malam ini pukul 02.00." |
| Kosong | cohort periode = 0 | "Tidak ada customer dengan order pertama di periode ini." dan tombol kembali ke Historis |
| Belum matang | gerbang `pct` null | angka "–" dan keterangan berjalan |

Gaya memakai token yang ada di `frontend/src/index.css` dan `lib/styles.ts`. Tidak ada warna atau komponen baru di luar kanvas.

## 9. List blast

Tombol "Buat list blast: [n] customer drop" ada di kartu nilai gerbang terpilih.

Blast List Builder tidak bisa menerima daftar dari halaman lain, dan filenya salinan desktop. Supaya file itu tidak diubah, tombol ini bekerja di halaman Corong sendiri:

1. Ambil id customer drop gerbang dan periode itu lewat `GET /api/lead/corong-dropoff/drop-customers?brand=&from=&to=&gate=` (owner/admin, maksimal 100 rb id, sesuai batas export). Detail customer dibaca dengan `getBlastListDetails` yang sudah ada, jadi isi file sama persis dengan export Blast List Builder.
   Tombol nonaktif kalau workspace "Semua brand", dengan keterangan "Pilih workspace Amura atau Reglow dulu", karena list broadcast dicatat per brand.
2. Buka `BlastExportDialog` yang sudah ada, dengan nama segmen default "Drop [label gerbang]".
3. Tulis file .xlsx dengan kolom yang sama dengan export Blast List Builder. Fungsi penulisnya dibuat di `lib/corongDropOff.ts`. `exportBlastList` di `BlastListBuilder.tsx` tidak dipindah karena file itu salinan desktop.
4. Kalau channel dipilih di dialog, simpan daftar lewat `saveBroadcastList` dengan `source: 'blast_builder'`. Dengan begitu Cek Broadcast bisa mengecualikan nomornya nanti.

Customer tanpa nomor HP valid (`isValidPhone`) tidak dimasukkan, dan jumlahnya ditampilkan di dialog.

## 10. Galat dan batas

- `FunnelRefresh` gagal: transaksi di-rollback, isi lama tetap tampil dengan `computed_at` lama, dan command keluar dengan FAILURE. Bagian RFM, CLTV, dan BTYD tetap jalan, karena `funnel` dikerjakan sesudahnya.
- Endpoint menjumlahkan dari `funnel_gate_rows` dengan indeks per brand dan gerbang, jadi tidak membaca `orders`. Target waktu respons < 1 detik untuk Historis di data lokal (±373 rb order).

## 11. Uji

Test PHP (`tests/Feature/CorongDropOffTest.php`, DB `fairtrack_web_test`):

- Status naik, drop, dan berjalan di batas tepat: Amura 90 vs 91 hari, Reglow 120 vs 121 hari.
- Order cancelled, returned, request_return, dan order setelah hari ini tidak dihitung.
- Atribusi gerbang 1:
  - order Sabtu pukul 15.00 masuk hari bisnis Senin;
  - `valid_from` dan `valid_until` di `cs_new_list` dihormati;
  - fallback ke `cs_retention_name`, lalu ke "(belum ter-assign)".
- SKU: `FREE-` dan `is_gift` dibuang; batas 30 customer jelas; syarat separuh matang (kasus mirip AM-TS-20).
- Aturan "–" saat berjalan lebih dari separuh.
- Onboarding skip "sudah repeat order" diabaikan dan masuk hitungan `ignored`.
- Follow-up setelah order target tidak dihitung.
- Endpoint: owner/admin 200, CS 403, tanggal salah 422, tabel kosong `computed_at: null`.
- `AT_RISK_DAYS` sama dengan angka di `rfmSegment.ts` (test membaca file TS).

Uji angka di verify (salinan data lokal), Amura, cohort 1 Jun sampai 31 Agu 2026, hari ini dikunci ke 4 Des 2026 lewat parameter tanggal di `FunnelRefresh`:

| Angka | Acuan |
|---|---|
| Lapisan 1 / 2 / 3 / 4 / 6 | 8.561 / 1.871 / 687 / 276 / 46 |
| % naik gerbang 1 / 2 / 3 | 21,9% / 53,6% / 75,2% |
| Drop gerbang 1 | 6.690 |
| Gerbang 4 | "–", 219 dari 276 berjalan |
| Median jeda gerbang 1 | 38 hari |
| Nilai gerbang 1 | 6.690 × Rp218.002 ≈ Rp1,46 M; +5 poin = 428 customer, ±Rp93,3 jt |

Angka sentuhan di handoff (onboarding 20,3% vs 6,1%, follow-up 26,9% vs 19,0%) dihitung tanpa batas order target pada follow-up. Angka baru boleh berbeda, dan selisihnya dicatat.

Uji browser (Playwright, server verify 8011):

- 1280 px dan 390 px tanpa scroll samping.
- Klik tiap gerbang, tiap periode, Custom, tombol simulasi, dan list blast (dialog terbuka, file terunduh, Escape menutup dialog).
- Navigasi keyboard di kartu gerbang dan dialog.
- Semua state di bagian 8 dicek.
- Tidak ada galat di console.

## 12. Di luar agent (Fai)

- Produksi hanya punya order sejak 30 Sep 2026. Corong butuh histori lengkap, jadi impor histori ke produksi perlu diputuskan dan dijalankan Fai sebelum halaman dipakai. Tanpa itu, hampir semua customer di produksi tercatat sebagai order pertama di Okt sampai Des 2026.
- Migrasi ke `fairtrack_web` dan deploy.

## 13. Keputusan agent yang perlu dikonfirmasi

Poin ini tidak ada di keputusan Fai dan diisi agent. Koreksi kalau salah.

1. Hitungan ditulis di PHP/SQL, bukan di engine Node (bagian 4).
2. Jeda dan nilai diukur ke order target. Di gerbang 4 itu order ke-6, bukan ke-5.
3. Follow-up hanya dari `daily_tracker`, sama dengan desain. Tabel `follow_ups` tidak dipakai. Follow-up sesudah order target tidak dihitung.
4. Onboarding dicocokkan lewat `order_id` order pertama.
5. Tren dikelompokkan per bulan order masuk, 12 bulan terakhir.
6. List blast dibuat di halaman Corong dengan dialog export yang sudah ada. Desain menulis "membuka Blast List Builder"; perubahan ini dipilih supaya file salinan desktop tidak diubah. Hasil akhirnya sama: file blast dan catatan broadcast.
7. Tidak ada tombol hitung ulang di web. Angka diperbarui tiap 02.00.
