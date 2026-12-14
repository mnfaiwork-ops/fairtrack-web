# T16: Naskah WA CP1 dan CP2 di Onboarding dan Follow Up

- Status: `selesai`, menunggu deploy
- Branch: `feat/naskah-cp`
- Desain: V3 (tata letak lama + filter + panel naskah tetap, CP3 baca saja). Catatan desain ada di vault Obsidian Fai.
- Brief IT: `docs/handoff/2026-12-14-brief-IT-deploy-naskah-cp.md`

## Yang dibuat

1. Backend
   - Migrasi `2026_12_14_000001_create_cp_scripts_table.php`: tabel `cp_scripts` (brand, jalur `onboarding`/`follow_ups`, stage 0/15, code, angle, body, active, sort, updated_by) dan kolom `script_code` di `onboarding` dan `follow_ups`. Migrasi mengisi 9 naskah contoh Amura dan Reglow.
   - `app/Cs/CpScripts.php`: daftar naskah, simpan (naskah tidak pernah dihapus, hanya dinonaktifkan), cek penanda, rumus efektivitas, dan peta nama produk untuk `[produk]`.
   - CS: `GET /api/schedules/{table}/scripts?brand=` mengirim `cs_name`, naskah aktif, dan `products` (SKU ke nama produk dari `sku_prices`; gift bernilai kosong). `POST /api/schedules/{table}/done` menerima `script_codes` per id jadwal dan hanya menyimpannya untuk CP1 dan CP2.
   - Lead: `GET|PUT /api/lead/cp-scripts` dan `GET /api/lead/cp-scripts/effectiveness`. Penanda selain `[nama] [produk] [resi] [cs]` ditolak 422.
   - Tool MCP `manage_cp_scripts`.

2. CS (desktop dan HP)
   - Tab CP1 dan CP2: klik baris (atau Enter) membuka naskah di panel kanan. Di HP ada tombol "Buka naskah CPx" di kartu yang membuka lembar bawah.
   - Panel mengisi `[nama]`, `[produk]`, `[resi]`, `[cs]`. Data yang belum ada tetap tampil sebagai penanda dan diberi peringatan. `[produk]` memakai nama produk di Pengaturan > Harga SKU; kalau ada SKU yang belum punya nama, CS diminta menulis sendiri supaya kode SKU tidak terkirim ke customer.
   - Tandai selesai menyimpan kode naskah yang terakhir disalin. Status bawaan: CP1 `follow_up_resi`, CP2 `konsultasi`.

3. Lead: halaman Naskah CP (`/naskah-cp`, grup CS & Retensi)
   - Pilih jalur dan CP, ubah sudut pesan, isi, dan status aktif, tambah naskah baru (maks 20), simpan.
   - Tabel efektivitas: dipakai, dibalas, closing, repeat 14 hari, per kode naskah, sejak naskah jalur itu dibuat.

## Asumsi yang perlu dikonfirmasi Fai

"Dibalas" dihitung dari hasil kontak `closing`, `konsultasi`, `janji_transfer`, `komplain_retur` (`CpScripts::REPLIED_STATUSES`). `follow_up_resi`, `tidak_respon`, dan `lain_lain` tidak dihitung.

## Log

- 2026-12-14
  - `npx tsc --noEmit -p .` dan `npm run build`: 0 error.
  - `php artisan test` (`fairtrack_web_test`): 436 passed, termasuk 6 test di `tests/Feature/CpScriptApiTest.php`.
  - Migrasi di `fairtrack_web_verify`: sukses.
  - Playwright di verify port 8011, akun uji dibuat lewat tinker lalu dihapus:
    - Desktop 1280 px: klik baris CP2 membuka panel, ganti ke CP2-B, salin, Tandai selesai menyimpan `script_code = CP2-B` dan `contact_status = konsultasi`. Enter pada baris memilih baris. 0 scroll samping.
    - HP 390 px: tombol "Buka naskah CP2" 44 px, lembar bawah tanpa tombol di bawah 44 px, 0 scroll samping.
    - Lead 1280 dan 390 px: tabel efektivitas menampilkan CP2-B dipakai 1, dibalas 1. Penanda `[harga]` memunculkan peringatan dan tombol simpan mati. Simpan lalu kembalikan sudut pesan CP1 berhasil.
    - Baris jadwal uji dikembalikan ke `belum`.
