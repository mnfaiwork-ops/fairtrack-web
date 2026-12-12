# Saran Dead Customer lewat MCP (aturan ketat)

Tanggal: 12 Des 2026. Status: menunggu ACC Fai.

## Maksud

Lead dan admin perlu cara menandai banyak customer sekaligus sebagai Dead Customer. Saat ini hanya CS yang bisa menandai, satu per satu. Fai ingin daftar ini muncul sebagai **saran** setiap kali MCP FairTrack dipakai untuk menyusun broadcast harian (skill broadcast, juga `todo-cs`). Agent menunjukkan saran itu, Fai memutuskan, lalu agent menandai semuanya sekaligus.

## Data (produksi lewat MCP, 12 Des)

- Status read Everpro lengkap: 209 rb blast yang tidak gagal, dari Agustus. Kirimdev hampir tidak punya broadcast template. Kirimdev dipakai sebagai tanda customer masih aktif (balasan masuk).
- Status read tidak selalu akurat. Dari 741 nomor dengan 8+ broadcast tidak dibaca, 28% tetap order setelahnya. Pengecualian di bawah wajib.

## Aturan saran (opsi A, dipilih Fai)

Customer masuk saran kalau semua ini terpenuhi:

1. Minimal **8 broadcast berturut-turut tidak dibaca**, dihitung mundur dari broadcast terakhir. Sumber: Everpro (`blast_status <> 'failed'`, dicocokkan lewat nomor HP) dan template Kirimdev outbound. Broadcast yang `read` memutus rentetan.
2. Tidak ada order sah (bukan batal/retur) sejak broadcast pertama rentetan itu.
3. Tidak ada pesan masuk Kirimdev sejak broadcast pertama rentetan itu.
4. Tidak ada order sah dalam 60 hari terakhir.
5. Belum tercatat di `dead_customers`.

Hasil produksi hari ini: 529 customer (At-Risk 373, Lost 150).

## Pendekatan

- **A. Dua tool MCP + panduan skill (dipilih).** Satu tool baca untuk saran, satu tool tulis untuk menandai. Skill broadcast memanggil tool baca dan menawarkan hasilnya. Logika tinggal di satu tempat dan bisa dites.
- B. SQL disalin ke tiap skill lewat `query_lead_readonly`, ditambah satu tool tulis. Lebih cepat dibuat, tapi aturannya tersebar dan bisa berbeda antar-skill.
- C. Tombol bulk di halaman Dead Customer Lead. Ditunda. Fai minta lewat MCP dulu.

## Desain

### Tool baca `get_dead_customer_suggestions`

- Parameter: `brand` (`amura`/`reglow`/`all`), `min_unread` (default 8, minimal 8), `limit` (default 500, maks 2000).
- Hasil: ringkasan (jumlah per segmen, jumlah yang gugur per alasan) dan daftar: `customer_id`, nama, HP, brand, segmen RFM, `unread_run`, tanggal broadcast pertama dan terakhir rentetan, tanggal order terakhir, CS owner.
- Read-only, lewat `ReadOnlyDb`, tercatat di audit MCP.

### Tool tulis `flag_dead_customers`

- Turunan `WriteTool`, cakupan `McpWrite::SCOPE_TODO` (owner dan admin).
- Parameter: `customer_ids` (maks 2000), `apply` (default pratinjau).
- Tool menghitung ulang aturan di atas untuk setiap ID. ID yang tidak lagi memenuhi aturan ditolak dan dilaporkan, tidak ditandai.
- Isi baris: `category = nggak_ada_respon`, `status = belum_ditindak`, `flagged_by = 'MCP: <nama akun>'`, `note = 'Saran otomatis: N broadcast tidak dibaca sejak <tgl>'`.
- Pratinjau: jumlah yang akan ditandai, yang ditolak beserta alasannya. Apply: insert dalam satu transaksi, lewati yang sudah ada.
- Kalau salah tandai, Lead mencabutnya lewat tombol hapus yang sudah ada di halaman Dead Customer.

### Dampak setelah ditandai

Pengecualian dead yang sudah ada langsung berlaku. `todo-cs` dan `assign_cs_todos` (`skip_dead`) melewati customer ini. Customer juga muncul di halaman Dead Customer Lead dengan status "belum ditindak".

### Panduan skill

Di `todo-cs` (dan skill broadcast harian saat dibuat) ditambah satu langkah: panggil `get_dead_customer_suggestions` untuk brand itu, tampilkan jumlah per segmen dan 5 contoh, tanya Fai. Hanya kalau Fai setuju, jalankan `flag_dead_customers` pratinjau lalu `apply=true`.

## Bukan tujuan

- Tidak ada tombol di UI web.
- Tidak menandai tanpa persetujuan Fai.
- Ambang di bawah 8 tidak diizinkan.

## Diserahkan ke builder

- Letak SQL bersama (kelas di `app/DeadCustomer/`), dipakai kedua tool.
- Test PHP untuk aturan rentetan, setiap pengecualian, pratinjau dan apply, dan izin admin/CS.
