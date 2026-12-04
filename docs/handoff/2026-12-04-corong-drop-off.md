# Handoff: Corong Drop-off (FairTrack Web)

**Untuk:** agent berikutnya
**Dari:** sesi Claude Code 4 Des 2026
**Branch:** belum ada. Belum ada kode yang ditulis, belum ada commit.

Baca dulu `AGENTS.md` di root repo. Aturan di sana tetap berlaku:
- Jangan migrasi atau menulis ke DB `fairtrack_web`. Semua uji dilakukan di `fairtrack_web_verify`.
- Jangan mencetak nilai API key.
- Commit dalam bahasa Indonesia, hanya kalau Fai minta. Push juga hanya kalau Fai minta.
- File baru milik `crm-sinergi` dengan izin 664.
- Progres dicatat di vault Obsidian (skill `obsidian-progress`).
- Kerja UI memakai antislop. Fai sudah memilih **selama kerja** (`antislop`, `antislop-ui`, `antislop-layoutmobile`).

## 1. Tujuan

Ini tindak lanjut meeting Fai dengan Pak Rev tanggal 2 Des 2026 (vault: `20 Meeting/2026-12-02 Meeting - Evaluasi LTV, Funnel & Strategi Amura vs Reglow.md`, poin 2 dan 5).

Fitur yang diminta adalah halaman analisa corong customer per segmen. Halaman ini menjawab:
- Di gerbang mana customer paling banyak drop, misalnya New → Developing.
- Bagaimana sebaran drop per CS.
- SKU apa yang membuat customer beli lagi, dan SKU apa yang dibeli sebelum customer drop.
- Apa yang bisa dilakukan berikutnya, misalnya mengubah campaign, menambah sentuhan onboarding, atau membuat list blast.

## 2. Status

| Tahap | Status |
|---|---|
| Brainstorm dan keputusan Fai | selesai (lihat bagian 3) |
| Desain Claude Design (layar lebar interaktif, HP 390, state) | selesai, **menunggu review Fai** |
| Empat representasi tambahan (disentuh CS, waktu beli lagi, tren cohort, nilai omzet) | sudah masuk desain, sudah dilaporkan ke Fai |
| Spec `docs/superpowers/specs/` | belum |
| Rencana implementasi (skill `writing-plans`) | belum |
| Kode | belum |

Alurnya mengikuti jalur *architectural* di skill `brainstorming`:
1. Fai menyetujui desain.
2. Agent menulis spec, lalu Fai mereview spec.
3. Agent menulis rencana dengan `writing-plans`, lalu Fai memilih cara eksekusinya.
4. Implementasi dimulai.

**Jangan melompati satu pun gerbang persetujuan ini.**

Langkah pertama untuk agent: tanya Fai apakah desain sudah disetujui atau masih ada revisi. Kalau sudah disetujui, tulis spec.

## 3. Keputusan Fai (mengikat)

- **Tahap dihitung dari jumlah order valid**, mengikuti segmen RFM di `frontend/src/lib/rfmSegment.ts`: New 1x, Developing 2-3x, Active 4-5x, Loyal 6x+.
  - Order valid berarti `status_order` bukan `cancelled`, `returned`, atau `request_return`.
- **Corong punya lima lapisan:** order ke-1, ke-2, ke-3, ke-4, dan ke-6. Di antara lapisan ada empat gerbang:
  - 1→2: New → Developing
  - 2→3: 2x → 3x
  - 3→4: Developing → Active
  - 4→6: Active → Loyal
- **Status tiap customer di sebuah gerbang:**
  - Naik: sudah mencapai order target.
  - Drop: belum naik dan diam lebih lama dari batas At-Risk brand, yaitu Amura 90 hari dan Reglow 120 hari (`thresholdsFor`).
  - Berjalan: belum naik, tapi masih di dalam batas.
- **% naik = naik / (naik + drop).** Customer yang berjalan tidak ikut dihitung.
  - Kalau lebih dari separuh customer di sebuah gerbang, CS, atau SKU masih berjalan, angkanya ditampilkan "–" dengan keterangan belum bisa dinilai.
- **Cohort dihitung dari tanggal ORDER PERTAMA**, lalu diikuti sampai hari ini. Corong, tabel CS, dan daftar SKU memakai cohort yang sama.
- **Pilihan periode:** Historis, Bulan ini, Bulan lalu, Custom (rentang tanggal order pertama).
- **Atribusi CS:** CS dihitung saat customer masuk tahap.
  - Gerbang 1 memakai pasangan CS New → CS retensi di `cs_new_list` pada hari bisnis order ke-1. Logikanya sama dengan `CsScope::csNewExists` dan KPI Konversi Repeat: hari bisnis berakhir 14.00 WIB, dan order hari Minggu pindah ke Senin.
  - Fallback gerbang 1: `cs_retention_name`, lalu "(belum ter-assign)".
  - Gerbang lain memakai `cs_retention_name` di order masuk tahap.
- **SKU:** diambil dari order masuk tahap, lalu dibandingkan dengan rata-rata gerbangnya. Ada dua daftar: "bikin beli lagi" dan "sebelum drop".
  - SKU berawalan `FREE-` dan SKU dengan `sku_prices.is_gift` tidak dihitung.
  - SKU baru ditampilkan kalau punya minimal 30 customer yang hasilnya sudah jelas (naik + drop), dan minimal separuh customer SKU itu sudah jelas.
  - Tidak ada nama produk per SKU di DB, jadi UI menampilkan kode SKU.
- **Tampilan:** corong bertingkat. Kartu kebocoran tiap gerbang ada di samping lapisan, dan di HP diselipkan di antara lapisan. Gambar contoh dari Fai hanya inspirasi.
- **Lokasi:** halaman sendiri, **bukan di Dashboard**.
  - Route `/corong-drop-off`, menu grup "CS & Retensi" tepat di bawah "Konversi Repeat" (`frontend/src/components/AppShell.tsx`).
  - Akses owner/admin.
- **Hitungan:** tabel turunan dihitung ulang tiap malam lewat `fairtrack:derived-refresh` pukul 02.00 (`app/Console/Commands/DerivedRefresh.php`, opsi `--only`). Endpoint hanya menjumlahkan sesuai filter.
- **Khusus FT Web,** untuk layar lebar dan HP. Fitur ini tidak dibuat di desktop dan menjadi pengecualian dari aturan paritas.
- **Empat representasi per gerbang terpilih:**
  1. Sempat disentuh CS atau tidak: onboarding dan follow-up.
  2. Kapan customer yang lanjut beli lagi: histogram jeda, dengan penanda onboarding H+0/15/30.
  3. Tren per bulan order pertama: % naik dalam 90 hari, hanya untuk cohort yang sudah lewat 90 hari.
  4. Berapa nilainya: order hilang × rata-rata nilai order berikutnya, simulasi +1/+3/+5/+10 poin, dan tombol "Buat list blast" yang membuka Blast List Builder berisi customer drop.

## 4. Desain

- Kanvas Claude Design (privat milik Fai): https://claude.ai/artifact/4fuV3BL78K2h7F4cSgcSgf, versi `1796372505-af8a`.
- Salinan sumbernya ada di repo: `docs/designs/corong-drop-off/canvas/`.

| File | Isi |
|---|---|
| `Main.dc.html` | Layar lebar 1440, interaktif. Header dan filter periode; corong 5 lapisan (clip-path trapesium); kartu kebocoran sejajar lapisan; "Detail kebocoran" (4 representasi); tabel CS; dua daftar SKU. State: `{ gate, period, cs, step, blast }`. Data contoh di objek `G` (per gerbang: masuk/naik/drop/jalan/pct, cs[], sku[], hidden[]) dan `X` (ob, touch, bins, med, trend, avg, drop). |
| `Mobile.dc.html` | HP 390, statis, gerbang 1 terpilih. Kartu kebocoran diselipkan di antara lapisan, tren di-scroll ke samping. |
| `States.dc.html` | Memuat, kosong, galat, cohort belum matang. |
| `canvas.json` | Posisi artboard dan sticky note definisi. |

Token warna mengikuti `frontend/src/index.css`: primary `#4F46E5`, warna `seg-*`, font Inter.

Yang perlu diketahui tentang desain ini:
- Desain belum pernah dirender di browser. Logikanya baru dicek lewat smoke-run node.
- Angka per CS dan periode selain Custom masih contoh.

## 5. Data dan temuan (untuk spec dan uji angka)

SQL eksplorasi ada di `docs/designs/corong-drop-off/sql/`:
- `base3.sql`: cohort order pertama dengan atribusi CS lewat `cs_new_list`.
- `base4.sql`: jeda, nilai, dan tren.
- `funnel.sql` dan `q1.sql`: definisi gerbang lama. Angka historis di vault dihitung dengan definisi itu; jangan dipakai sebagai acuan.

Pakai CTE, bukan temp table, karena role `fairtrack_lead_ro` read-only. Subquery korelasi per customer akan timeout; pakai join window (`row_number()` per customer).

Sumber data sentuhan:
- Tabel `onboarding`: stage 0/15/30, status sudah/belum/skip.
  - Onboarding berstatus `skip` dengan alasan "Customer sudah repeat order" **tidak dihitung**. Kalau ikut dihitung, % naik kelompok itu naik dengan sendirinya.
- Follow-up dibaca dari catatan di `daily_tracker` dalam 90 hari. Tabel `follow_ups` juga ada; cek mana yang dipakai FT CS.

Angka acuan untuk Amura, cohort order pertama 1 Jun–31 Agu 2026, cutoff 4 Des 2026, dari DB lokal (SELECT saja):
- Corong (8.561 customer):
  - Order ke-2: 1.871 (21,9%)
  - Order ke-3: 687 (8,0%)
  - Order ke-4: 276 (3,2%)
  - Order ke-6: 46 (0,5%)
- Gerbang:
  - New→Developing: 21,9%, 6.690 drop
  - 2x→3x: 53,6%
  - Developing→Active: 75,2%
  - Active→Loyal: belum dinilai, 219 dari 276 customer masih berjalan
- Onboarding dijalankan: 20,3% naik. Jadwal ada tapi tidak dijalankan: 6,1% (3.387 customer).
- Follow-up: 26,9% naik, tanpa follow-up 19,0%. Ini hubungan, belum tentu sebab.
- Jeda order 1→2: median 38 hari. 41% repeat terjadi setelah H+45, padahal onboarding berhenti di H+30.
- Tren naik dalam 90 hari: Des–Feb 22,5–24,3%, Mar–Agu 18,9–20,4%.
- Nilai: 6.690 × Rp218.002 = Rp1,46 M. Simulasi +5 poin = 428 customer, Rp93,3 jt.

Jebakan data:
- AM-TS-20 sempat tampak 100% naik. SKU ini baru dijual sejak 9 Sep, sehingga yang belum naik semuanya masih berjalan. Inilah alasan aturan minimum memakai customer yang sudah jelas ditambah syarat separuh matang.
- Kolom `cs_retention_name` di order ke-1 tahun 2026 hampir kosong (Amura 1,6%). Karena itu gerbang 1 wajib memakai `cs_new_list`.
- Ada order Amura bertanggal sampai 17 Des 2026 di DB lokal. Hitungan harus dipotong di hari ini.
- Rata-rata nilai order memakai `coalesce(finance_value, total)`.

## 6. Usulan implementasi (bahan spec, belum disetujui)

1. **Migrasi:** tabel turunan per customer per gerbang, misalnya `funnel_gate_rows`, dengan kolom:
   - brand, gate, customer_id, first_order_date, entry_order_id, entry_date
   - cs (hasil atribusi), status (naik/drop/jalan), next_order_date, next_value
   - onboarding_state, has_followup, entry_skus (array, tanpa hadiah)
   - computed_at

   Uji migrasi di `fairtrack_web_verify`.
2. **Hitungan:** tambah bagian `funnel` ke `fairtrack:derived-refresh`, sehingga perintahnya menjadi `--only=rfm,cltv,btyd,funnel`. Isi tabel dengan satu INSERT…SELECT di dalam transaksi.
3. **Endpoint Laravel read-only** (owner/admin), misalnya `GET /api/lead/funnel-dropoff?brand=&period=&from=&to=&gate=`. Endpoint ini mengembalikan:
   - lapisan corong dan gerbang
   - CS per gerbang
   - SKU per gerbang
   - touch, bins, tren, dan nilai
   - waktu `computed_at`
4. **Frontend:** halaman `frontend/src/pages/CorongDropOff.tsx` (ikuti pola halaman Lead lain).
   - Pakai `useNarrow` untuk HP.
   - Tambahkan route dan menu di `AppShell.tsx`.
   - Siapkan state memuat, kosong, galat, dan "belum dihitung, hitungan pertama malam ini 02.00".
5. **Tombol "Buat list blast":** tautan ke Blast List Builder yang sudah ada, membawa daftar customer drop di gerbang dan periode itu. Cek dulu cara builder menerima filter.
6. **Uji:**
   - Test PHP untuk hitungan gerbang (naik/drop/jalan, batas Reglow 120, ambang separuh matang, minimum 30, pengecualian SKU hadiah) dan untuk akses endpoint.
   - Hasil test harus cocok dengan angka acuan di bagian 5 kalau dijalankan di salinan data.
   - Uji browser di 1280 dan 390 px, tanpa scroll samping.

## 7. Yang perlu Fai (jangan dikerjakan agent)

- ❗ **Produksi hanya punya order sejak 30 Sep 2026** (yang terbaca lewat MCP FairTrack), sedangkan DB lokal punya histori sejak Des 2022. Fitur ini butuh histori lengkap di produksi, jadi impor data histori harus diputuskan dan dijalankan Fai sebelum fitur dipakai.
- Review desain, spec, dan rencana.
- Migrasi ke DB utama dan deploy.

## 8. Catatan vault

- Detail: `~/Documents/Obsidian/claude-second-brain/14 Sinergi/FairTrack Web/2026-12-04 FairTrack Web - Corong Drop-off (brainstorm dan desain).md`
- Daily: `01 Daily/12 December/2026-12-04.md`

## 9. Prompt untuk memanggil agent

```
Lanjutkan fitur Corong Drop-off di FTWeb. Baca CLAUDE.md, lalu docs/handoff/2026-12-04-corong-drop-off.md. Tanya Fai dulu apakah desain sudah disetujui; kalau sudah, tulis spec di docs/superpowers/specs/ sesuai skill brainstorming, minta Fai review, baru lanjut writing-plans. Antislop dipakai selama kerja.
```
