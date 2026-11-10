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

- **Sebab:** satu file, `data-1789025902552.csv`, diimpor di desktop 21 Sep 2026 13:31 (batch 65). Header file itu bahasa Indonesia (`Pesan dikirim pada, Nomor pengirim, Nomor penerima, Status broadcast, Keterangan, Nama broadcast`). Parser desktop dan web hanya membaca header Inggris (`broadcast, from, to, status, reason, created_at_wib`), jadi 12.031 baris masuk dengan SEMUA kolom kosong, bukan hanya nama. Bukan salah ETL: snapshot Lead 21 Okt dan 5 Nov berisi 12.031 baris kosong yang sama.
- **Bukti:** verify `everpro_blasts`: 12.031 baris `broadcast_name IS NULL`, semuanya `import_batch_id = 65`, `to_number`, `from_number`, `blast_status`, `created_at_wib`, `customer_id` semuanya 0 terisi. File aslinya masih ada di `~/Downloads/data-1789025902552.csv` (12.031 baris data, 2 sampai 9 Sep 2026, 159 nama broadcast, status read 6.979 / delivered 3.589 / failed 1.063 / success 400).
- **Data yang hilang:** 3, 4, 5, 7, 8 Sep 2026 tidak ada sama sekali di `everpro_blasts` (1.929 + 1.356 + 1.306 + 1.595 + 2.849 = 9.035 baris). 2 Sep dan 9 Sep sudah masuk lewat batch lain (38 dan 104, jumlahnya sama dengan isi file).
- File 9 sampai 16 Sep (`data-1789625725299.csv`) punya header Indonesia yang sama; dulu diakali dengan mengganti header manual (batch 104, `data-1789625725299-fixed.csv`).
- **Efek:** baris kosong tidak punya customer atau nomor, jadi tidak ikut CP4/CP5, Blast List, atau ROAS per customer. Yang salah: total baris Everpro lebih 12.031, dan 9.035 blast 3 sampai 8 Sep tidak terhitung di riwayat blast customer, ROAS September, dan "sudah di-blast" Cek Broadcast. CP3 untuk periode itu sudah lewat, jadi jadwal tidak terpengaruh sekarang.
- 17 sampai 25 Sep 2026 juga tidak ada di `everpro_blasts`. Itu bukan karena batch 65; kemungkinan filenya belum pernah diimpor. Perlu dicek Fai.
- Parser desktop (repo `fairtrack-lead`, `src/lib/importEverpro.ts`) punya kelemahan yang sama dan tidak diubah di kartu ini.

**Usulan perbaikan data (menunggu Fai, tidak dikerjakan):**
1. Di web setelah cut-over, atau di desktop: hapus batch 65 lewat Import > Riwayat (menghapus 12.031 baris kosong).
2. Impor ulang `~/Downloads/data-1789025902552.csv`. Parser web sekarang membaca header Indonesia; baris 2 dan 9 Sep yang sudah ada dilewati oleh aturan dedup, 9.035 baris baru masuk.
3. Cari export Everpro 17 sampai 25 Sep dan impor.

## Log

### 2026-11-10 (selesai)

- Penyelidikan hanya baca di verify dan dua snapshot Lead. Data tidak diubah.
- Perbaikan parser web (`frontend/src/lib/importEverpro.ts`): header Indonesia dipetakan ke nama baku, BOM diabaikan, teks `NULL` dari export dibaca kosong, dan file tanpa kolom `to` atau `created_at_wib` ditolak dengan pesan error sebelum batch dibuat (tidak ada lagi batch berisi baris kosong).
- Test: `npx tsx --test src/lib/importEverproHeader.test.mjs` (4 lulus). `tsc` bersih, build lulus. Tidak ada perubahan PHP.
- T07: callback memakai `message_status_id` dan nama dari payload, tidak terpengaruh temuan ini. `broadcast_name` kosong dari callback tetap mungkin (docs Everpro), itu soal lain.
