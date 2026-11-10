# T05: Selidiki 12.031 baris `everpro_blasts` tanpa `broadcast_name`

Hanya baca. Ada di DB utama dan verify. Efek yang sudah diketahui: tab Biaya Blast crash (sudah dilewati di query), pengelompokan broadcast dan kategori salah.

## Langkah

1. Di verify: hitung baris `broadcast_name IS NULL OR = ''` per `import_batch`/sumber, per bulan `created_at_wib`, per `from_number`.
2. Bandingkan dengan DB Lead desktop (`~/.cache/fairtrack-web-etl/lead-snapshot-*.db`): apakah baris yang sama juga kosong di desktop? Kalau tidak, sebabnya ETL atau import web.
3. Cek parser import Everpro web (cari `everpro` di `frontend/src/lib` dan `app/`): kolom header CSV apa yang dibaca untuk nama. Cocokkan dengan contoh CSV Everpro kalau ada di `~/Downloads`.
4. Cek apakah CP4/CP5, Blast List, ROAS ikut terpengaruh.

## Selesai kalau

- Sebab ditemukan (ETL, parser, atau memang kosong dari Everpro) dengan bukti query.
- Usulan perbaikan ditulis di ledger. Jangan ubah data. Perbaikan kode boleh kalau sebabnya parser web dan perbaikannya kecil; data lama tetap tanya Fai.

## Temuan

## Log
