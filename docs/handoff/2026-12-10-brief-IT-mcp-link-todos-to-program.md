---
type: handoff
tags: [fairtrack-web, deploy, mcp, todo-program]
date: 2026-12-10
---

# Brief deploy untuk IT: tool MCP `link_todos_to_program`

- **Untuk:** IT, server produksi `ft.sinergisuperapp.com`
- **Dari:** Fai
- **Tanggal:** 10 Desember 2026
- **Repo:** `mnfaiwork-ops/fairtrack-web`, branch `master`
- **Acuan:** `deploy/DEPLOY-AGENT.md` (semua aturannya tetap berlaku)

## Kenapa ada rilis ini

To Do yang dibuat lewat MCP tanggal 9 Desember (Amura `#118–124`, Reglow `#125–130`, total 1.300 customer) masuk sebelum fitur To Do Program ter-deploy. Karena itu kolom `program_id`-nya kosong dan To Do itu tidak tampil di halaman To Do CS yang baru.

Rilis ini menambah satu tool MCP: `link_todos_to_program`. Tool ini menautkan To Do lama ke sebuah program. Datanya nanti Fai yang memindahkan sendiri lewat MCP, dengan pratinjau dulu lalu apply. **IT tidak perlu mengubah data apa pun.**

## Isi rilis

- File baru `app/Mcp/Tools/Write/LinkTodosToProgramTool.php`, lalu didaftarkan di `app/Mcp/Servers/FairTrackServer.php`. Tool ini hanya muncul untuk owner yang memakai token `mcp:write`.
- Test baru `tests/Feature/Mcp/LinkTodosToProgramToolTest.php`.
- **Tanpa migrasi, tanpa perubahan frontend, tanpa paket Composer atau npm baru, tanpa perubahan `.env`.**

## Langkah

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=www-data
run() { sudo -u "$APP_USER" -H bash -lc "cd $APP_DIR && $*"; }
```

1. Tarik kode:
   ```bash
   run "git status --short"
   run "git fetch origin && git pull --ff-only origin master"
   run "git log -3 --oneline"
   ```
   Cek: working tree bersih dan commit teratas adalah `feat(mcp): tool link_todos_to_program ...`. Pastikan juga tidak ada perubahan `composer.*`, `package*.json` atau migrasi baru: `run "git diff --stat 5766eb7 HEAD"` hanya berisi 3 file di atas, ditambah dokumen di `docs/`.

2. Segarkan cache dan reload:
   ```bash
   run "php artisan optimize:clear && php artisan config:cache && php artisan route:cache"
   sudo systemctl reload php8.5-fpm
   ```

Backup DB tidak wajib karena tidak ada migrasi. Kalau prosedur IT selalu backup, silakan.

## Smoke check (hanya baca)

```bash
run "git rev-parse --short HEAD"
run "php artisan migrate:status | grep -ci pending"      # harus 0
run "php artisan tinker --execute='\$t=(new ReflectionProperty(App\Mcp\Servers\FairTrackServer::class,\"tools\"))->getDefaultValue(); echo count(\$t), \" \", in_array(App\Mcp\Tools\Write\LinkTodosToProgramTool::class,\$t)?\"ada\":\"tidak\";'"
curl -sS -o /dev/null -w '%{http_code}\n' https://ft.sinergisuperapp.com/
grep -c '\.ERROR' "$APP_DIR/storage/logs/laravel.log"
```

| Cek | Target |
|---|---|
| HEAD | hash commit rilis ini |
| Migrasi pending | `0` |
| Jumlah tool MCP | `22 ada` |
| Halaman utama | `200` |
| Error baru di `laravel.log` | tidak ada |

## Rollback

Cukup `git checkout 5766eb7`, lalu ulangi langkah 2. Rilis ini tidak mengubah DB.

## Laporan ke Fai

Kirim hash commit aktif dan hasil tabel smoke check. Setelah itu Fai menjalankan pemindahan data lewat MCP. Kalau Fai minta, IT bisa membantu cek hasilnya dengan query baca saja:

```sql
SELECT p.id, p.brand, p.name, count(DISTINCT t.id) AS todos, count(tc.id) AS customers
FROM todo_programs p JOIN todos t ON t.program_id = p.id JOIN todo_customers tc ON tc.todo_id = t.id
GROUP BY p.id ORDER BY p.id;
```

Hasil yang diharapkan: 2 program, yaitu Amura dengan 7 To Do / 700 customer dan Reglow dengan 6 To Do / 600 customer.
