---
type: handoff
tags: [fairtrack-web, deploy, mcp, todo-program, onboarding, follow-up]
date: 2026-12-11
---

# Brief deploy untuk IT: deadline per CS, pindah tanda CP, entri manual Daily Report terhubung ke CP, dan tanggal Terkirim di HP

- **Untuk:** IT, server produksi `ft.sinergisuperapp.com`
- **Dari:** Fai
- **Tanggal:** 11 Desember 2026
- **Repo:** `mnfaiwork-ops/fairtrack-web`, branch `master`
- **Acuan:** `deploy/DEPLOY-AGENT.md` (semua aturannya tetap berlaku)
- **Commit sebelum rilis ini:** `6bcabf6` (deploy 11 Desember 15:25–15:32)

## Isi rilis

| Commit | Isi |
|---|---|
| `9ca6ed6` | `fix(cs)`: tombol Terkirim di To Do CS (HP) menampilkan tanggal kalau tandanya bukan hari ini, mis. "Terkirim 9 Des 15:50" |
| `2dcede1` | `feat(mcp)`: `manage_todo_program` action `set_deadline` menerima `todo_ids`, untuk mengubah deadline satu atau beberapa CS saja. Deadline program tetap. CS melihat deadline To Do-nya, dan `by_cs` di Control Room menampilkan `deadline` |
| `4bf6cf1` | `feat(mcp)`: tool baru `move_schedule_marks`, untuk memindahkan tanda selesai CP1/CP2/CP4/CP5 Onboarding/Follow Up yang salah tahap, atau membatalkannya (`action=reset`) |
| `8af04b4` | `feat(cs)`: entri manual Daily Report untuk customer yang punya CP jatuh tempo otomatis menjadi tanda CP itu (`app/Cs/ManualEntryLinker.php`, dipanggil dari `TrackerController::store`), plus tool MCP baru `link_manual_tracker_entries` untuk merapikan entri lama |

- **Tanpa migrasi.** Tidak ada tabel atau kolom baru.
- **Tanpa paket Composer atau npm baru.**
- **Frontend berubah (`9ca6ed6`), jadi build ulang wajib.**
- `POST /api/tracker/entries` sekarang membalas `{id, linked}`. `linked` berisi nama CP (mis. `Onboarding CP4`) kalau entri jadi tanda CP; saat itu `id` bernilai null dan tidak ada baris baru di `daily_tracker`.
- `move_schedule_marks` dan `link_manual_tracker_entries` ikut lingkup token `mcp:todo`, sama seperti tool To Do lain. Token yang sudah ada tidak perlu dibuat ulang.

## Langkah

Jalankan sebagai user aplikasi yang dipakai di deploy sebelumnya (laporan 11 Desember: `sinergi`).

```bash
APP_DIR=/var/www/fairtrack-web
APP_USER=sinergi
run() { sudo -u "$APP_USER" -H bash -lc "cd $APP_DIR && $*"; }
```

1. Catat commit sekarang untuk rollback, lalu tarik kode:
   ```bash
   PREV=$(sudo -u "$APP_USER" git -C "$APP_DIR" rev-parse --short HEAD); echo "$PREV"   # harus 6bcabf6
   run "git status --short"
   run "git fetch origin && git pull --ff-only origin master"
   run "git log -5 --oneline"
   ```
   Working tree harus bersih. Commit teratas adalah commit brief ini, lalu `8af04b4`, `4bf6cf1`, `2dcede1`, `9ca6ed6`.

2. Pastikan tidak ada migrasi yang tertunda:
   ```bash
   run "php artisan migrate:status | grep -ci pending"    # harus 0
   ```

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
run "php artisan tinker --execute 'echo count((new ReflectionClass(App\\Mcp\\Servers\\FairTrackServer::class))->getDefaultProperties()[\"tools\"]);'"   # 26
run "grep -c todo_ids app/Mcp/Tools/Write/ManageTodoProgramTool.php"   # 3 atau lebih
curl -s -o /dev/null -w '%{http_code}\n' "$D/"                         # 200
grep -c '\.ERROR' storage/logs/laravel.log                             # tidak bertambah dari sebelum deploy
```

## Yang tidak dilakukan IT

- Jangan memanggil `move_schedule_marks`, `link_manual_tracker_entries`, atau `manage_todo_program` dengan `apply=true`. Perubahan data dijalankan Fai lewat MCP setelah pratinjau disetujui.

## Rollback

Tanpa migrasi. Kembalikan kode ke `6bcabf6`, lalu jalankan `npm ci`, `npm run build`, refresh cache, dan reload php8.5-fpm.

## Laporan balik ke Fai

Commit sebelum dan sesudah, hasil tiap smoke check, dan jumlah `.ERROR` sebelum dan sesudah deploy.
