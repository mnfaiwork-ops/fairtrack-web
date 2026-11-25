# T11: Percepat drilldown dan preview segmen besar

Status: selesai (25 Nov 2026).

## Masalah

Ledger bagian replay paritas (sekitar baris 252): drilldown/preview segmen besar 2-14 detik di `artisan serve`, batas 20 detik. Contoh: segmen 6.882 baris 2,7 detik, sekitar 0,3 ms per baris karena 4 subquery per pelanggan. Query asalnya SQL Lead desktop yang lewat gateway `POST /api/lead/query`.

## Langkah

1. Cari query drilldown/preview segmen di `frontend/src/lib/` (cari `segmentEngine` dan pemanggil gateway di halaman Segmentasi Lead).
2. Rekam waktu sekarang di verify untuk 3 ukuran segmen (kecil, sekitar 7 rb, terbesar). Pakai `EXPLAIN (ANALYZE, BUFFERS)` lewat `psql` ke `fairtrack_web_verify`.
3. Pilih perbaikan dengan urutan ini, berhenti di yang pertama cukup:
   - Index yang hilang (migrasi baru, hanya index).
   - Ubah subquery berkorelasi jadi `LEFT JOIN LATERAL` atau CTE agregat sekali jalan, di query frontend. Hasil harus identik.
   - Pindah query ke endpoint Laravel khusus (terakhir, karena keluar dari pola gateway).
4. Bukti hasil sama: jalankan query lama dan baru di verify, bandingkan dengan `scripts/parity/multiset.ts` atau `EXCEPT` dua arah.
5. Test, `tsc`, build.

## Selesai kalau

- Segmen terbesar di bawah 3 detik di verify, atau alasan tertulis di Log kalau tidak tercapai.
- Hasil query identik dengan versi lama.
- Tidak mengubah tampilan.

## Temuan

- `segmentEngineBlast.test.mjs` test "everpro_last_status reads only the most recent blast" gagal di master juga: `no such function: everpro_wib`. Test memakai SQLite, fungsi itu hanya ada di Postgres web. Belum diperbaiki (di luar kartu).
- Preview Segment Builder yang sangat besar (134-173 rb baris, misalnya semua Amura) masih 4 detik lewat HTTP. Lantainya: kolom CLTV (`julianday` per baris) sekitar 1 detik dan JSON 24 kolom. Kalau perlu lebih cepat, langkah berikutnya endpoint Laravel khusus atau paging.
- Builder dengan kondisi OR `min_orders` + `cs_retention_name` (35 rb baris) tetap sekitar 3,7 detik, sama dengan versi lama; biaya ada di WHERE dan estimasi planner, bukan di kolom CS.

## Log

### 25 Nov 2026 (Claude)

Penyebab: empat subquery berkorelasi per pelanggan untuk kolom CS (`cs_retention_name`, `cs_retention_all`, `cs_new_name`, `last_order_team`), ditambah `Carbon::parse` per timestamp di `LeadRowShape` (2,6 detik per 400 rb nilai).

Perubahan:
- `frontend/src/lib/segmentasiQueries.ts`: helper `segmentWithCsSql()` dipakai `getCustomersBySegment` dan `executeSegmentBuilder`. Order milik segmen dibaca sekali (`ROW_NUMBER` untuk order terakhir, `string_agg(DISTINCT ... COLLATE BINARY)` untuk semua CS), diringkas per pelanggan, lalu digabung ke customers lewat id. Teks SELECT dan urutan kolom sama.
- Percobaan CTE terpisah yang saling di-join (v5/v6) ditolak: estimasi baris segmen meleset (72 vs 5.363) dan planner memilih nested loop atas CTE scan, Berpotensi `kandidat_order_2` jadi 0,26 ke 4,9 detik.
- `group_concat` sqlite_compat (fungsi SQL) diganti `string_agg` bawaan di query ini, hasil sama, sekitar 1 detik lebih cepat di segmen terbesar.
- `app/Lead/LeadRowShape.php`: timestamp yang sudah WIB (`...+07`, atau tanpa zona) cukup dipotong 19 karakter; Carbon hanya untuk bentuk lain. Test baru `test_timestamp_selalu_wib_tanpa_pecahan_detik` lulus di versi lama dan baru.
- Tidak ada migrasi, tidak ada index baru (index `orders(customer_id, order_at)` sudah ada).

Bukti hasil sama: 15 kasus (7 drilldown termasuk filter CS dan dead-exclude per kategori, 8 builder termasuk OR, CS New, kondisi dead, 4 daftar Berpotensi). SQL lama dan baru ditangkap dari modulnya sendiri (stub `fetch`), dijalankan di verify lewat translator gateway, md5 baris JSON identik semua; diulang lewat HTTP `artisan serve` port 8011, JSON identik.

Waktu lewat HTTP (median 3 kali, verify; "sebelum" = kode master):

| Kasus | Baris | Sebelum | Sesudah |
|---|---|---|---|
| Drilldown Amura lost (terbesar) | 133.774 | 5,2 dtk | 2,4 dtk |
| Drilldown Amura at_risk | 10.760 | 1,6 dtk | 0,3 dtk |
| Drilldown Reglow loyal | 309 | 0,14 dtk | 0,07 dtk |
| Builder rfm lost Amura | 133.774 | 8,3 dtk | 4,0 dtk |
| Builder kondisi dead (semua Amura) | 173.354 | 11,1 dtk | 4,2 dtk |

Uji: `tsc` bersih, `php artisan test` 221 lulus, unit test segmen 51 lulus + 1 gagal lama (lihat Temuan), `npm run build` sukses. Tidak ada perubahan tampilan; uji klik browser tidak dijalankan (SQL yang dikirim halaman sama dengan yang diuji lewat gateway). Akun uji `t11bench` dibuat dan dihapus di verify. Skrip uji di scratchpad sesi (`t11/compare.php`, `t11/gwbench.py`, `t11/t11capture.ts`).

Lanjut dari: kartu selesai. Builder di atas 3 detik untuk 134 rb+ baris, alasan di Temuan.
