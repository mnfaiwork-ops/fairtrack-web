# T11: Percepat drilldown dan preview segmen besar

Status: siap. Prioritas rendah, kerjakan setelah kartu inti.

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

## Log
