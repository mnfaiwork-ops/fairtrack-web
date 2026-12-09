# T15: To Do multi-program — ganti program + riwayat (CS & Lead)

- Status: `selesai`
- Branch: `master` (lanjutan dari T14 `3bb4cbe`)
- Handoff: `docs/handoff/2026-12-09-agy-todo-multi-program.md`
- Desain: `docs/designs/todo-multi-program.png` & `docs/designs/todo-multi-program.html`

## Ringkasan perubahan
1. **Backend & migrasi:**
   - Migrasi `database/migrations/2026_12_09_000005_add_closed_at_to_todo_programs.php`: kolom `closed_at` (`timestampTz` nullable) + indeks `(status, closed_at)` + backfill `closed_at = updated_at` untuk program berstatus `selesai`.
   - `app/TodoProgram/OrderAttribution.php`: helper read-only tunggal untuk atribusi omzet order lagi (GMV Finance), dipakai oleh `LeadTodoProgramController::syncOrderAttribution()` dan riwayat CS (`CsTodoProgramController::history` & `closedProgramQueue`).
   - `GET /api/todo-programs`: tambah `needs_today`, `not_started`, urutan prioritas (`not_started` di bawah → `needs_today` terbanyak → `deadline` terdekat → `id`), serta `history_total`.
   - `GET /api/todo-programs/history`: riwayat program selesai milik CS, paging maks 20, urutan `closed_at DESC NULLS LAST`, pencarian `q` (wildcard `%` dan `_` di-escape), statistik & `reorder_gmv` read-only.
   - `GET /api/todo-programs/{program}/queue` untuk program selesai: tab riwayat `semua`, `replied`, `belum`, `final:{status}`; menolak tab aktif (`hari`, `due`, `waiting`) dengan 422; mengembalikan `program_status`, `program`, `last_step_label`, `last_sent_at`, `reorder_gmv`.
   - `GET /api/lead/todo-programs`: filter `status=aktif|selesai|semua`, `brand`, `q`, paging maks 20, `counts`, `open_escalations`, `not_started`, `closed_at` dalam satu query agregat; `close()` mengisi `closed_at`.
   - `NotificationController`: menyertakan `?program={id}` pada link notifikasi To Do CS (`/todo?program=ID`) dan Lead (`/todo-control-room?program=ID`).

2. **Frontend CS (`ProgramTodo.tsx`, `programTodo.ts`):**
   - URL `/todo?program=ID`, tombol pemilih program selalu tampil, popover desktop (pencarian muncul saat total > 6, grup Aktif + Riwayat, navigasi keyboard ArrowUp/Down/Enter/Esc, klik luar menutup, "Tampilkan riwayat lebih lama"), lembar bawah HP (`<768 px`, tombol ≥ 44 px, baris ≥ 56 px).
   - Memori posisi per program di `sessionStorage` (`ftweb.todo.pos.{userId}.{programId}`) memulihkan tab & halaman saat kembali ke program sebelumnya (termasuk tombol Back browser).
   - Mode riwayat read-only: banner arsip, ringkasan angka & omzet, tab riwayat, panel detail menampilkan **Jejak kerja** dari `events`, semua tombol tulis disembunyikan.

3. **Frontend Lead (`TodoControlRoom.tsx`, `todoProgram.ts`):**
   - Pengganti chip datar: tab `Aktif` / `Selesai` / `Semua` dengan angka hitungan, dropdown Brand, pencarian nama program (debounce 300 ms), tabel berpaging 20 baris (kartu di HP `<768 px`).
   - Klik baris → `/todo-control-room?program=ID` dan tabel dilipat menjadi baris ringkas `"Program: [nama] · Ganti"`.
   - Pada program selesai, seluruh aksi tulis disembunyikan sementara **Export xlsx** tetap tersedia.

## Log
- **2026-12-09**: Selesai penuh Bagian A, B, C, D, E.
  - `npx tsc --noEmit -p .` & `npm run build`: lulus 0 error.
  - `php artisan test` (`fairtrack_web_test`): 365 passed, 1 skipped, 2254 assertions (termasuk 4 test baru di `tests/Feature/TodoProgramHistoryTest.php`).
  - Migrasi `2026_12_09_000005_add_closed_at_to_todo_programs` di `fairtrack_web_verify`: sukses (10,27 ms).
  - Playwright E2E di verify port 8011 (1280×900 & 390×844, 3 program aktif + 2 program selesai): seluruh cek lulus (ganti program via popover & URL, Back browser memulihkan tab Dibalas halaman 2 via `sessionStorage`, mode riwayat read-only & Jejak kerja, tombol HP ≥ 44 px, Control Room tab Selesai + cari + lipat ke Ganti + aksi tulis tersembunyi + Export tampil, 0 `pageerror`, 0 horizontal overflow). Data uji dibersihkan kembali.
