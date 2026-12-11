---
type: handoff
tags: [fairtrack-web, deploy, mcp, todo-program]
date: 2026-12-11
---

# Brief deploy untuk IT: ubah customer To Do Program (tambah, keluarkan, pindah)

- **Untuk:** IT, server produksi `ft.sinergisuperapp.com`
- **Dari:** Fai
- **Tanggal:** 11 Desember 2026
- **Repo:** `mnfaiwork-ops/fairtrack-web`, branch `master`
- **Acuan:** `deploy/DEPLOY-AGENT.md` (semua aturannya tetap berlaku)
- **Commit sebelum rilis ini:** `1e2dce4` (panduan deploy Web Push dan tool MCP To Do Program)

## Isi rilis

Empat commit kode, ditambah satu commit brief ini:

| Commit | Isi |
|---|---|
| `5196783` | `feat(todo)`: service `app/TodoProgram/TodoCustomerEditor.php` dan empat endpoint Lead baru |
| `35aeb7b` | `feat(mcp)`: `manage_cs_todo_customers` dapat `action=add_customers` dan `action=move_customers`; `assign_cs_todos` dapat `program_id` |
| `2cb96a7` | `feat(todo)`: tombol Tambah customer, Keluarkan, dan Pindah ke program lain di To Do Control Room |
| `fdd3658` | `test(todo)`: test kasus pindah 40 baris |

- Dua perbaikan ikut rilis ini: `36f7a80` (pesan Kirim WA tanpa label `PESAN 1:` dan data order) dan `c9d07c4` (daftar To Do CS di HP tidak lagi terpotong 10 baris).
- **Tanpa migrasi.** Tidak ada tabel atau kolom baru.
- **Tanpa paket Composer atau npm baru.**
- **Frontend berubah, jadi build ulang wajib.**
- Endpoint baru, semuanya untuk owner/admin saja (grup `role:admin`):
  - `GET /api/lead/todo-programs/{id}/customer-search`
  - `POST /api/lead/todo-programs/{id}/customers/add`
  - `POST /api/lead/todo-programs/{id}/customers/remove`
  - `POST /api/lead/todo-programs/{id}/customers/move`
- Impor batch lama (`/api/lead/todo-programs/{id}/batch`) sekarang lewat service yang sama. Hasilnya tidak berubah.

## Langkah

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=www-data
run() { sudo -u "$APP_USER" -H bash -lc "cd $APP_DIR && $*"; }
```

1. Catat commit sekarang untuk rollback, lalu tarik kode:
   ```bash
   PREV=$(sudo -u "$APP_USER" git -C "$APP_DIR" rev-parse --short HEAD); echo "$PREV"
   run "git status --short"
   run "git fetch origin && git pull --ff-only origin master"
   run "git log -5 --oneline"
   ```
   Working tree harus bersih. Commit teratas adalah commit brief ini, lalu `c9d07c4`, `36f7a80`, `e61553e`, dan empat commit di tabel atas.

2. Pastikan tidak ada migrasi yang tertunda:
   ```bash
   run "php artisan migrate:status | grep -ci pending"    # harus 0
   ```
   Kalau hasilnya bukan `0`, berhenti dan laporkan ke Fai. Rilis ini tidak membawa migrasi.

3. Build frontend:
   ```bash
   run "cd frontend && npm ci"
   run "cd frontend && npx tsc --noEmit -p ."     # harus tanpa error; kalau gagal, JANGAN build, laporkan
   run "cd frontend && npm run build"
   ```

4. Segarkan cache dan reload:
   ```bash
   run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
   sudo systemctl reload php8.5-fpm
   ```

## Smoke check (hanya baca)

```bash
D=https://ft.sinergisuperapp.com
run "git rev-parse --short HEAD"
run "php artisan route:list --path=todo-programs | grep -cE 'customers/(add|remove|move)'"  # 3
run "php artisan route:list --path=todo-programs | grep -c customer-search"            # 1
curl -s -o /dev/null -w 'halaman utama: %{http_code}\n' "$D/"                          # 200
curl -s -H 'Accept: application/json' -o /dev/null -w 'customer-search tanpa login: %{http_code}\n' "$D/api/lead/todo-programs/1/customer-search?q=ab"  # 401
grep -c '\.ERROR' "$APP_DIR/storage/logs/laravel.log"
```

| Cek | Target |
|---|---|
| HEAD | `c9d07c4` (`fix(cs): daftar Berikutnya di HP ...`) atau lebih baru |
| Route `customers/add`, `remove`, `move` | `3` |
| Route `customer-search` | `1` |
| Halaman utama | `200` |
| `customer-search` tanpa login | `401` |
| Error baru di `laravel.log` | tidak ada |

**IT tidak menekan tombol Tambah, Keluarkan, atau Pindah di produksi.** Ketiganya mengubah data To Do CS. Uji akhir dilakukan Fai: buka To Do Control Room, pilih program, tekan **Tambah customer**, cari satu customer, lalu tekan **Cek dulu** saja. Pratinjau harus muncul tanpa menyimpan apa pun.

## Rollback

Rilis ini tanpa migrasi, jadi rollback cukup mengembalikan kode:

```bash
run "git checkout $PREV"
run "cd frontend && npm ci && npm run build"
run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
sudo systemctl reload php8.5-fpm
```

## Catatan untuk Fai (bukan langkah IT)

- **Kasus program #5 ke #3 belum dijalankan.** DB verify tidak punya program #5 dan To Do 131-146, jadi kasusnya dibangun ulang di test (`test_kasus_nyata_40_baris_tujuh_cs_pindah_dan_program_sumber_ditutup`): 40 baris dari 7 CS pindah, `note` utuh, To Do sumber terhapus, program sumber ditutup, dan tiap CS tinggal satu kartu. Setelah deploy, jalankan di produksi lewat MCP: `manage_cs_todo_customers` dengan `action=move_customers`, `target_program_id=3`, `close_empty_source=true`, dan `todo_customer_ids` berisi 40 baris program #5. Panggil tanpa `apply` dulu dan cocokkan pratinjaunya dengan tabel handoff.
- **Peringatan `overlap_cp` yang tidak jelas sumbernya.** Pratinjau sekarang menyebut sumbernya: `follow_ups #id`, status, CP ke berapa, dan tanggal. Dugaan sementara: query menghitung baris `follow_ups` yang `completed_at`-nya kosong walau statusnya sudah dilewati (skip), jadi CP lama ikut terbaca bentrok. Logikanya belum diubah. Cek dulu beberapa contoh di pratinjau sebelum memutuskan.
- **DB verify punya 725 baris `todo_customers` yatim** (To Do-nya sudah tidak ada). Ini sudah ada sebelum sesi ini. Kolom `todo_customers.todo_id` di verify tidak punya cascade, jadi menghapus program atau To Do langsung lewat SQL meninggalkan baris yatim. Service baru hanya menghapus To Do yang sudah kosong, jadi tidak menambah baris yatim.
