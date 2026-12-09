---
type: handoff
tags: [fairtrack-web, deploy, todo-program, control-room, mcp]
date: 2026-12-09
---

# Brief Deploy untuk Agent IT: Rilis To Do Program (CS), To Do Control Room (Lead), & MCP `manage_cs_todo_customers` (T14)

- **Untuk:** Agent IT di server produksi `ft.sinergisuperapp.com`
- **Dari:** Fai (pemilik aplikasi)
- **Tanggal:** 9 Desember 2026
- **Repo:** `git@github.com:mnfaiwork-ops/fairtrack-web.git`, branch `master`
- **Acuan utama:** `deploy/DEPLOY-AGENT.md` (semua aturan di sana berlaku penuh)

---

## 0. Ringkasan perubahan yang di-deploy

Rilis ini adalah fitur khusus web (tidak mengubah file salinan desktop `ToDo.tsx` / `todosQueries.ts` dan tidak membutuhkan dependency Composer/npm baru):

1. **4 migrasi baru (hanya menambah tabel & kolom nullable, tanpa mengubah/menghapus data lama):**
   - `2026_12_09_000001_create_todo_programs_tables` (`todo_programs`, `todo_program_steps`, `todo_program_scripts`, `todo_program_statuses`)
   - `2026_12_09_000002_extend_todos_and_todo_customers_for_programs` (kolom nullable + index antrian di `todos` dan `todo_customers`)
   - `2026_12_09_000003_create_todo_customer_events_table` (`todo_customer_events`)
   - `2026_12_09_000004_add_attribution_days_to_todo_programs` (`todo_programs.attribution_days`, default `14`)
2. **Backend API baru:**
   - Sisi CS (`/api/todo-programs/...`, role `cs`, scoped ke CS sendiri + `brand_scope`, paging maks 50).
   - Sisi Lead (`/api/lead/todo-programs/...`, role `admin`): pratinjau & import `.xlsx` dengan guardrail kualitas data (order `problem`/`cancelled`/`request_return`, `shipping`, sudah repeat, overlap CP `follow_ups`, duplikat file), Control Room agregat, daftar customer berpaging maks 50, pindah customer antar CS, tambah batch, ubah naskah, tutup program, export xlsx, dan atribusi omzet order otomatis dari tabel `orders`.
   - Sanitasi panggilan `[nama]` otomatis (`CustomerGreetingFormatter`) + notifikasi To Do baru di sisi CS dan Lead.
3. **MCP Server:**
   - Tool tulis baru `manage_cs_todo_customers` (edit/hapus baris `todo_customers` & hapus `todos` yang sudah tayang; hanya `owner` + token `mcp:write`, pratinjau dulu, proteksi baris yang sudah dihubungi CS).
   - Peringatan informatif non-breaking pada `assign_cs_todos` saat pratinjau.
4. **Frontend SPA (`public/app`):**
   - Menu CS baru: **Program To Do** (`/program-todo`, desktop + HP `< 768 px`).
   - Menu Lead baru: **To Do Control Room** (`/todo-control-room`) & **Buat Program To Do** (`/buat-program`).

---

## 1. Aturan keamanan wajib sebelum jalan

1. **Jangan** mencetak atau menyalin isi `.env`, password DB, token MCP, atau API key.
2. **Jangan** menjalankan `migrate:fresh`, `migrate:reset`, `migrate:rollback`, `DROP`, atau `TRUNCATE`.
3. Backup DB produksi **wajib** dilakukan sebelum `php artisan migrate --force`.
4. Jalankan perintah git/artisan/npm sebagai user aplikasi (`www-data`, sesuai `deploy/DEPLOY-AGENT.md`).

---

## 2. Langkah deploy (urut)

Gunakan helper `run` dari `deploy/DEPLOY-AGENT.md` (`APP_DIR=/var/www/fairtrack-web`, `APP_USER=www-data`):

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=www-data
run() { sudo -u "$APP_USER" -H bash -lc "cd $APP_DIR && $*"; }
```

### Langkah 1: Backup DB produksi

```bash
sudo mkdir -p /var/backups/fairtrack-web
sudo -u postgres pg_dump -Fc fairtrack_web > "/var/backups/fairtrack-web/fairtrack_web-$(date +%F-%H%M)-pre-t14.dump"
ls -lh /var/backups/fairtrack-web | tail -2
```

*Cek:* ukuran file dump > 0 dan wajar dibanding dump sebelumnya.

### Langkah 2: Tarik kode terbaru dari `origin/master`

```bash
run "git status --short"
run "git fetch origin && git pull --ff-only origin master"
run "git log -3 --oneline"
```

*Cek:* tidak ada file lokal yang konflik; commit terbaru memuat T14 To Do Program & Control Room.

### Langkah 3: Cek & jalankan 4 migrasi baru

```bash
run "php artisan migrate:status | grep -i pending"
run "php artisan migrate --force"
run "php artisan migrate:status | grep -ci pending"
```

*Cek:* output terakhir harus `0` (seluruh 4 migrasi `2026_12_09_000001..000004` berstatus `Ran`).

### Langkah 4: Build SPA & segarkan cache Laravel

*(Tidak ada paket Composer atau npm baru; cukup build SPA dan segarkan cache config/route.)*

```bash
run "cd frontend && npx tsc --noEmit -p . && npm run build"
run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
```

*Cek:* `tsc` dan `vite build` exit 0, `ls -lh public/app/index.html` bertanggal hari ini.

### Langkah 5: Reload PHP-FPM / restart queue worker (jika aktif)

```bash
sudo systemctl reload php8.4-fpm 2>/dev/null || sudo systemctl reload php8.3-fpm 2>/dev/null || sudo systemctl reload php8.2-fpm
run "php artisan queue:restart"
```

---

## 3. Verifikasi pasca-deploy (read-only)

```bash
# 1. Cek halaman utama SPA merespons 200
curl -sS -o /dev/null -w '%{http_code}\n' https://ft.sinergisuperapp.com/app/

# 2. Cek route baru terdaftar
run "php artisan route:list --path=api/todo-programs --compact"
run "php artisan route:list --path=api/lead/todo-programs --compact"

# 3. Cek log tidak ada error 500 baru
tail -n 30 "$APP_DIR/storage/logs/laravel.log"
```

*Cek:* HTTP `200`, seluruh route `/api/todo-programs` (6 route) dan `/api/lead/todo-programs` (11 route) terdaftar, tidak ada error baru di `laravel.log`.

---

## 4. Laporan ke Fai

Setelah selesai, laporkan ke Fai:
1. Hash commit aktif di server (`git rev-parse --short HEAD`).
2. Nama file & ukuran backup `.dump` sebelum migrasi.
3. Hasil `migrate:status` (0 pending) dan status build SPA.
4. Hasil smoke check HTTP 200 & daftar route.
