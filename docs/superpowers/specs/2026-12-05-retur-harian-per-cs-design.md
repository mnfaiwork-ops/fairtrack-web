# Retur Harian per CS: desain

Tanggal: 5 Des 2026. Status: menunggu persetujuan Fai.

## Maksud

Fai mereview retur **setiap hari**. Untuk tiap CS aktif, Fai ingin melihat berapa retur yang masuk, dipisah tiga:

1. **Total**: order miliknya ditambah order dari CS New pasangannya.
2. **Order sendiri**.
3. **Dari CS New pasangannya**.

Kalau angka seorang CS naik dibanding biasanya, Fai langsung membuka order-ordernya untuk mencari penyebabnya.

## Tujuan

- Satu tabel di halaman Return Alert (Lead) untuk semua CS aktif. Tiap CS punya tiga angka untuk hari yang dipilih.
- Tiap angka dibandingkan dengan rata-rata harian CS itu sendiri. Angka yang jauh di atas rata-rata diberi tanda **Naik**.
- Klik angka untuk melihat daftar order yang retur, beserta ringkasan alasan dan kurirnya. Dari situ penyebab bisa dicari.

## Bukan tujuan

- Notifikasi atau push saat ada lonjakan.
- Tampilan di aplikasi CS.
- Mengubah analitik Return Alert yang sudah ada (tabel per CS 30/90/180 hari dan matriks kurir).
- Klik-untuk-insight di Corong Drop-off. Itu proyek terpisah.

## Anti-tujuan

- Tanda **Naik** muncul terus karena angka kecil, misalnya dari 0 ke 1. Kalau begitu Fai berhenti percaya pada tandanya.
- Angka yang tidak bisa dicocokkan dengan daftar order di bawahnya.

## Pendekatan

**Hari dihitung dari mana?** (dipilih Fai, 5 Des)

- **A. Tanggal retur tercatat masuk (dipilih).** Bereaksi di hari yang sama. Risikonya: sync yang telat bisa membuat retur menumpuk di satu hari.
- **B. Tanggal order.** Lebih adil sebagai rasio, tetapi angkanya baru lengkap sekitar 2 minggu kemudian. Terlalu lambat untuk review harian. Cara B tetap dipakai sebagai angka pembanding kecil.

**Data diambil dari mana?** (keputusan saya)

- **Endpoint Laravel baru (dipilih).** Daftar CS aktif ada di tabel `users`, dan tabel itu sengaja ditolak untuk role gateway `fairtrack_lead_ro`. Aturan pasangan CS New yang bertanggal sudah ada di `app/Cs/CsScope.php`, jadi bisa dipakai ulang.
- Gateway SQL Lead: tidak bisa membaca `users`. Aturan hari bisnis juga harus ditulis ulang di SQL dialek SQLite.

## Definisi

**CS aktif**
- `users` dengan `role = 'cs'` dan `is_active`.
- CS yang dikunci ke satu brand (`brandLock`) hanya muncul di brand itu.
- Semua CS aktif tampil, termasuk yang angkanya 0, supaya daftarnya lengkap.

**Order dihitung retur**
- Order punya minimal satu baris di `return_alerts`, kategori apa pun.
- Satu order bisa punya beberapa alert (`problem`, `return_process`, `returned`). Order tetap dihitung **sekali**, pada tanggal **alert pertamanya**: `MIN(detected_at)`, tanggal kalender WIB.
- Order `cancelled` tidak dihitung, sama seperti analitik yang ada.

**Pemilik order untuk CS X.** Ketiga angka saling lepas, jadi Total = Sendiri + Dari CS New.
- **Dari CS New**: `cs_new_name` order ada di daftar X (`cs_new_list`) pada hari bisnis order. Aturannya sama dengan `CsScope::csNewExists`: aktif, brand cocok, `valid_from`/`valid_until`, hari bisnis berakhir 14.00 WIB, Minggu pindah ke Senin.
- **Sendiri**: `cs_retention_name` cocok dengan nama X (nama akun + `cs_alias`, tanpa peduli huruf besar dan spasi), **dan** order itu tidak masuk "Dari CS New" milik X.
- Order dari CS New pasangan X yang kolom retensinya diisi nama CS lain: masuk "Dari CS New" milik X, dan juga "Sendiri" milik CS lain itu. Kasus ini jarang. Ini keputusan saya, ikut aturan "order milik CS" di PRODUCT.md.

**Hari yang direview**
- Bawaan: **kemarin**, hari penuh WIB.
- Bisa diganti ke hari ini (belum penuh, diberi label) atau tanggal lain lewat pemilih tanggal.

**Pembanding dan tanda Naik**
- Baseline: rata-rata retur per hari selama 30 hari sebelum hari yang direview (hari itu tidak ikut). Dihitung per CS, per kolom.
- Tanda **Naik** muncul kalau angka hari itu ≥ 3 **dan** ≥ 2× baseline. Batas ini keputusan saya, untuk mencegah tanda dari angka kecil. Batasnya ditulis sebagai konstanta supaya mudah diubah.
- Di samping tiap angka tampil baseline-nya, misalnya "biasanya 1,2/hari".

**Nilai retur** (tambahan Fai, 5 Des)
- Tiap sel juga menampilkan nilai pesanan yang retur di hari itu: jumlah `orders.total`, sama dengan "Omzet terancam" di analitik lama.
- Judul tabel menampilkan jumlah retur dan nilainya untuk hari itu. Panel detail menampilkan total nilai order di sel itu.
- Tanda Naik tetap dihitung dari jumlah retur, bukan dari nilai.

**Rasio retur (pembanding kecil, cara B)**
- Per CS, untuk kolom Total saja.
- Rumus: order retur ÷ order, untuk order bertanggal 14–44 hari sebelum hari yang direview.
- Jendela ini dipilih supaya paketnya sudah selesai dikirim (angka sudah matang). Penjelasannya ditaruh di tooltip.

## Tampilan

Ditaruh paling atas di tab **Analitik** Return Alert, di atas panel yang sudah ada.

```
Retur harian per CS · Kemarin, Jum 4 Des   [◀ tanggal ▶]
CS            Total          Sendiri        Dari CS New    Rasio 30h
Nabila        7  ▲Naik       2              5  ▲Naik       6,1%
              biasa 2,1      biasa 1,0      biasa 1,1
Euis          1              1              0              4,3%
...
```

- Diurutkan: yang ditandai Naik dulu, lalu Total terbesar.
- Klik angka mana pun untuk membuka panel detail dengan:
  - daftar order (ID order, pelanggan, CS New, CS retensi, kurir, alasan retur, kategori alert, total, tanggal order);
  - di atas daftar: 3 alasan dan 3 kurir teratas.
- Layar sempit: tiap CS jadi satu kartu dengan tiga angka berdampingan.
- Mode gelap: memakai variabel warna yang sudah ada, tanpa warna tetap.

## Data

**`GET /api/lead/return-daily-per-cs?brand=amura&date=YYYY-MM-DD`**
- Hanya untuk owner/admin. Akun CS ditolak (403).
- Mengembalikan:
  - `date`;
  - `rows[]` berisi `cs`, `total`/`own`/`csNew` (masing-masing `{count, baseline, rising}`), dan `ratio30`.

**`GET /api/lead/return-daily-per-cs/orders?brand=&date=&cs=&part=total|own|csnew`**
- Daftar order untuk panel detail, plus ringkasan alasan dan kurir.
- Logika pemilik order ditulis sekali di PHP dan dipakai kedua endpoint, supaya angka dan daftarnya selalu cocok.

## Batasan

- **Fitur khusus web.** Komponen frontend ditaruh di file sendiri: `frontend/src/components/ReturnDailyPerCs.tsx` + `frontend/src/lib/returnDailyPerCs.ts`. Di `pages/ReturnAlert.tsx` hanya ditambah satu baris. Catat di AGENTS.md (bagian "Fitur khusus web"), termasuk satu baris di ReturnAlert.tsx itu, supaya tidak hilang saat sinkron desktop.
- **`detected_at` lama** berisi waktu import gudang, bukan waktu retur (backlog Agustus; lihat `returnReasonQueries.ts`). Alert dari sync Soscom (tiap 30 menit) sudah mendekati waktu sebenarnya. Kalau baseline 30 hari menyentuh hari import besar, angkanya bisa melenceng. Tidak dikoreksi; cukup diketahui.
- **Performa.** Query dibatasi pada alert 31 hari terakhir (`detected_at`) dan order 44 hari terakhir. Tambah indeks `return_alerts(detected_at)` kalau perlu.
- Uji hanya di `fairtrack_web_verify` dan `fairtrack_web_test`.

## Uji

Test PHP:
- Partisi Sendiri / Dari CS New / Total.
- Pasangan bertanggal: order sebelum rotasi masuk ke pasangan lama.
- Batas 14.00 dan hari Minggu.
- Beberapa alert per order dihitung sekali, di tanggal alert pertama.
- `cancelled` tidak dihitung.
- Tanda Naik di batasnya.
- CS ditolak (403).
- Brand lock.
- Daftar order sama jumlahnya dengan angka di tabel.

Uji browser (data contoh) di desktop dan HP, mode terang dan gelap.

## Diserahkan ke pembangun

- Bentuk pasti panel detail (drawer atau panel di bawah tabel).
- Teks tooltip.
- Perlu tidaknya indeks `detected_at`. Putuskan dari EXPLAIN di verify.
