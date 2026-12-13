# Upload/edit list broadcast lewat MCP + ROAS gabungan di Dashboard

Tanggal: 13 Des 2026. Status: menunggu persetujuan Fai.

## Kenapa

1. List broadcast yang dipakai untuk blast sekarang hanya bisa diupload dari halaman Cek Broadcast. Fai ingin bisa upload lewat MCP, baik dari token owner maupun admin. Kadang ada nomor yang ternyata gagal terkirim (misalnya saldo Everpro/Kirimdev kurang). Nomor itu harus bisa dikeluarkan dari list tanpa menghapus dan mengupload ulang seluruh list.
2. ROAS di Dashboard sekarang hanya menghitung biaya Everpro. Fai ingin biaya gabungan Everpro + Kirimdev dengan atribusi 14 hari, ditampilkan per brand (Amura dan Reglow tidak dijumlah).

## Tujuan

- Tool MCP `manage_broadcast_lists`: simpan list baru, lihat, ubah info list, tambah nomor, keluarkan nomor, dan hapus list.
- Dashboard: ROAS Blast dan Biaya Blast memakai biaya template Everpro + Kirimdev, dengan atribusi 14 hari lintas channel, per brand, dan label "Beta".

## Bukan tujuan

- Biaya service per bubble. Kirimdev: CS membalas dari HP, jadi biayanya nol. Everpro: tetap bayar per bubble, tapi API dan callback Everpro tidak menyediakan biaya atau laporan bubble. Keputusan Fai 13 Des: ROAS tampil tanpa biaya bubble, dengan tanda tracker Beta. Biaya bubble Everpro dibahas terpisah nanti.
- Mengubah halaman Kirimdev Blast (kartu ROAS Kirimdev tetap seperti sekarang).
- Mengubah UI Cek Broadcast. Edit list hanya lewat MCP di tahap ini.

## Anti-tujuan

- Satu order dihitung dua kali karena ada blast Everpro dan Kirimdev di 14 hari yang sama.
- Angka Amura dan Reglow dijumlah jadi satu ROAS.
- Admin dengan brand_scope bisa mengubah list brand lain.

## Pendekatan

**Biaya bubble Everpro** (sudah diputuskan):
- A. Laporan bubble harian diupload. Ditolak untuk sekarang karena butuh input rutin.
- B. Tagihan bulanan dibagi per hari. Ditolak karena tidak akurat (prepaid, periode pendek).
- C. Hitung dari callback pesan agen. Belum terbukti event-nya masuk, dan tidak ada backfill.
- **Dipilih:** tanpa biaya bubble, dengan label Beta (keputusan Fai).

**Atribusi lintas channel:**
- Per channel lalu dijumlah: sederhana, tapi order bisa terhitung dua kali. Ditolak.
- **Dipilih:** satu order masuk satu kali, ke blast terakhir dari channel mana pun yang mendarat ≤14 hari sebelum order dan ada di dalam periode. Revenue dihitung sekali per order. Pembagian per channel hanya untuk keterangan.

**Edit list broadcast:**
- Upload ulang seluruh list dengan kunci yang sama (sudah bisa lewat `broadcastSave`): berat untuk satu-dua nomor.
- **Dipilih:** aksi `remove_phones` dan `add_phones` yang hanya menyentuh nomor yang disebut.

## Desain

### 1. Tool MCP `manage_broadcast_lists`

- Turunan `WriteTool`. `writeScope()` = `McpWrite::SCOPE_TODO`, jadi bisa dipakai owner (`mcp:write` atau `mcp:todo`) dan admin dengan `mcp:todo`. Admin dengan brand_scope hanya bisa membaca dan mengubah list di brand-nya.
- Semua aksi yang mengubah data memakai pratinjau dulu, lalu `apply=true`, dan diaudit lewat `McpAudit`.
- Tabel yang dipakai sama dengan Cek Broadcast (`broadcast_lists`, `broadcast_list_members`), jadi hasilnya langsung tampil di Cek Broadcast dan filter segmen.

Aksi:

| Aksi | Input | Yang terjadi |
|---|---|---|
| `list` | brand?, date_from?, date_to?, name? | Daftar list: id, brand, nama, CS, tanggal, channel, jumlah nomor. Tanpa pratinjau. |
| `save` | brand, name, cs_name, date, channel (`everpro`/`kirimdev`/`lainnya`), filename?, members [{phone, name?}] | List baru. Kalau kunci (brand, name, date) sudah ada, pratinjau menyebut list itu akan diganti. Isi list lama diganti, sama seperti perilaku `broadcastSave`. `source` = `mcp`. |
| `update` | list_id, name?, cs_name?, date?, channel? | Ubah info list. Ditolak kalau kunci barunya bentrok dengan list lain. |
| `remove_phones` | list_id, phones[] | Keluarkan hanya nomor itu. Pratinjau: jumlah nomor yang ditemukan dan tidak ditemukan, serta sisa nomor. |
| `add_phones` | list_id, members [{phone, name?}] | Tambah nomor. Nomor yang sudah ada di list dilewati. |
| `delete` | list_id | Hapus seluruh list. |

- Nomor dinormalkan dengan aturan yang sama seperti Cek Broadcast (`normalizePhone` di `frontend/src/lib/parser.ts`). Tool memakai padanan PHP-nya. Kalau belum ada padanan, buat satu dan tes keduanya dengan contoh yang sama.
- Pratinjau `save`/`add_phones` menampilkan jumlah nomor valid, duplikat dalam input, nomor tidak valid (dibuang), dan berapa yang cocok dengan customer di brand itu.
- `phone_count` diperbarui setiap kali isi list berubah.
- Batas 100.000 nomor per list, sama dengan endpoint web.
- Logika simpan dipindah dari `LeadWriteController::broadcastSave` ke satu kelas layanan yang dipakai endpoint web dan tool MCP. Perilaku endpoint web tidak berubah.
- Daftarkan tool di `FairTrackServer` dan teks instruksi server.

### 2. ROAS gabungan di Dashboard

- Logika baru di `frontend/src/lib/roasCombined.ts`: `computeCombinedRoas({from, to, windowDays: 14, brand})`.
  - Biaya Everpro: sama dengan `computeRoas` sekarang (pesan template billable × tarif kategori dari `app_config`).
  - Biaya Kirimdev: sama dengan `computeKirimdevRoas` (template, status terkirim atau lebih baik, kategori dari `kirimdev_templates`). Biaya service bubble Kirimdev tidak ada, karena view `kirimdev_blasts` hanya memuat pesan template.
  - Revenue: order `status_fulfillment='complete'` di periode itu yang punya blast (Everpro atau Kirimdev) ≤14 hari sebelumnya di dalam periode. Tiap order dihitung sekali.
  - Hasil: `{cost, costEverpro, costKirimdev, revenue, roas, attributedOrderCount, uncategorizedEverpro, uncategorizedKirimdev}`.
- Tampilan:
  - Mode brand (Amura atau Reglow): satu angka ROAS Blast dan Biaya Blast untuk brand itu. Keterangan di bawahnya: "Everpro Rp x · Kirimdev Rp y".
  - Mode semua brand: dua baris, Amura dan Reglow, masing-masing dengan ROAS dan biayanya. Tidak ada total gabungan.
  - Label "Beta" di samping judul ROAS Blast. Keterangan: "Tracker Beta: biaya service per bubble Everpro belum termasuk. Order dihitung jika terjadi ≤14 hari setelah blast."
  - `Net (GMV − Retur − Biaya Blast)` memakai biaya gabungan. Di mode semua brand, net memakai jumlah biaya kedua brand, karena GMV di kartu itu juga gabungan.
- Peringatan:
  - Data Everpro tidak lengkap (sudah ada).
  - "Survey…" Everpro belum ditag (sudah ada).
  - Baru: template Kirimdev tanpa kategori, sehingga biayanya belum termasuk.
  - Baru: data Kirimdev berakhir sebelum akhir periode (`getKirimdevDataRange`).
- `Dashboard.tsx` adalah file paritas desktop. Perubahannya dibuat sekecil mungkin dan ditandai `// khusus web`. Catat di AGENTS.md bagian "Fitur khusus web".
- `computeRoas` dan `computeKirimdevRoas` tidak diubah, karena halaman lain masih memakainya.

## Batasan

- Query baca lewat gateway `POST /api/lead/query` (dialek SQLite, `sqlite_compat`). Tool MCP menulis lewat Laravel.
- Migrasi dan tes hanya di `fairtrack_web_verify` / `fairtrack_web_test`. DB utama tidak disentuh.
- Kolom `source` berupa teks bebas tanpa constraint, jadi nilai `mcp` tidak butuh migrasi. Fitur ini tidak butuh migrasi sama sekali.

## Diputuskan agent (boleh dikoreksi Fai)

- `source='mcp'` untuk list dari tool, supaya asalnya terlihat.
- Edit hanya lewat MCP. Tombol edit di Cek Broadcast bisa menyusul.
- Mode semua brand menampilkan dua baris, bukan pemilih brand.
- Order yang punya blast dari kedua channel tidak dibagi ke channel. Pembagian per channel hanya ditampilkan untuk biaya.

## Diserahkan ke pembuat

- Bentuk SQL atribusi (UNION dua sumber blast lalu cari blast terakhir per order, atau dua EXISTS).
- Gaya label Beta, mengikuti komponen badge yang sudah ada.
- Tes: tes PHP untuk tiap aksi tool (termasuk scope admin brand lain ditolak), dan tes unit `roasCombined` untuk kasus order dengan blast di kedua channel (dihitung sekali).
