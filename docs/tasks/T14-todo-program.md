# T14: To Do Program (CS) dan To Do Control Room (Lead)

Status: selesai (9 Des 2026). Dibuat 9 Des 2026. Fitur khusus web (tidak ada di repo desktop).

Desain acuan: `/home/crm-sinergi/Documents/Working Document/12 December/1209 FairTrack Control Room/desain-todo/` (`Main.dc.html`, `MobileCS.dc.html`, `ControlRoom.dc.html`, `BuatProgram.dc.html`).
Data uji nyata: `/home/crm-sinergi/Documents/Working Document/12 December/1209 FairTrack Control Room/2026-12-09 First Customer (New) Amura - To Do CS.xlsx`.

## Fase

1. **Fase 1 (target sebelum uji paralel 12 Des):** Data model (`todo_programs`, `todo_program_steps`, `todo_program_scripts`, `todo_program_statuses`, kolom baru `todos` dan `todo_customers`, `todo_customer_events`, index antrian), endpoint CS berpaging maks 50 (`GET /api/todo-programs`, queue, detail, sent, outcome, escalate), endpoint import Lead (`POST /api/lead/todo-programs/import/preview`, `POST /api/lead/todo-programs`), layar Buat Program (import xlsx di browser), dan layar To Do Program CS (desktop + HP `<768 px`).
2. **Fase 2:** To Do Control Room Lead (ringkasan agregat, progres per CS, posisi per status, perlu perhatian hari ini, efektivitas naskah, daftar customer berpaging 50).
3. **Fase 3:** Aksi Lead (pindah customer, tambah batch, ubah naskah, tutup program, export xlsx) dan atribusi order otomatis.

## Selesai kalau (Fase 1)

- Migrasi jalan bersih di `fairtrack_web_test` dan `fairtrack_web_verify`.
- Semua test lama (`TodoApiTest`, `AssignCsTodosToolTest`, dll.) tetap hijau + test baru untuk migrasi, scope CS, paging maks 50, definisi tab, H+3, status terminal, import preview tanpa tulis, dan `dead` masuk `dead_customers`.
- `npx tsc --noEmit -p .` dan `npm run build` lulus tanpa error.
- Uji browser di verify port 8011: import xlsx nyata (700 baris / 7 CS), login CS uji, kerjakan 3 customer sampai Pesan 2, cek paging di 1280 px dan 390 px tanpa scroll samping, hapus akun uji setelah selesai.
- File salinan desktop (`ToDo.tsx`, `todosQueries.ts`) tidak diubah.

## Temuan

- DB `fairtrack_web_verify` tidak memiliki 700 No WA baru dari xlsx 9 Des 2026 (data snapshot verify lebih lama), sehingga pratinjau file asli melaporkan `not_found: 700` sesuai aturan tidak membuat customer diam-diam. Uji E2E 100 customer per CS di verify dilakukan dengan salinan xlsx berisi 100 No WA nyata `amura` dari `fairtrack_web_verify`.

## Log

### 9 Des 2026 — Fase 1 selesai (`kartu/T14-todo-program`, belum commit)

- **Migrasi baru (3 file):**
  - `2026_12_09_000001_create_todo_programs_tables.php` (`todo_programs`, `todo_program_steps`, `todo_program_scripts`, `todo_program_statuses`)
  - `2026_12_09_000002_extend_todos_and_todo_customers_for_programs.php` (`todos.program_id`, kolom alur program & `updated_by`/`updated_at` di `todo_customers`, index antrian)
  - `2026_12_09_000003_create_todo_customer_events_table.php` (`todo_customer_events`)
- **Backend & MCP:**
  - `app/TodoProgram/TodoProgramSupport.php` & `app/TodoProgram/CustomerGreetingFormatter.php` (sanitasi `[nama]` hapus gelar/usaha, fallback natural tanpa spasi ganda + flag `Cek panggilan`).
  - `app/Http/Controllers/CsTodoProgramController.php` (`GET /api/todo-programs`, `queue` berpaging maks 50 + 1 query agregat counts, detail customer, `sent` H+3 WIB, `outcome` terminal & `dead` -> `dead_customers`, `escalate`).
  - `app/Http/Controllers/LeadTodoProgramController.php` (`import/preview` read-only dengan guardrail order `problem`/`cancelled`/`request_return`, `shipping`, sudah repeat, overlap `follow_ups` CP, duplikat WA dalam file, dan `store`).
  - `app/Http/Controllers/NotificationController.php` (notifikasi To Do / Program To Do baru di sisi CS dan Lead).
  - `app/Mcp/Tools/Write/ManageCsTodoCustomersTool.php` (tool MCP baru untuk edit/hapus baris `todo_customers` dan hapus `todos` yang sudah tayang, dengan proteksi `force_contacted`) + peringatan informatif non-breaking di `AssignCsTodosTool.php`.
- **Frontend (khusus web, tanpa mengubah `ToDo.tsx` / `todosQueries.ts`):**
  - `frontend/src/lib/todoProgram.ts`, `frontend/src/pages/BuatProgram.tsx` (wizard 5 langkah import xlsx di browser + guardrail preview & toggle).
  - `frontend/src/cs/lib/programTodo.ts`, `frontend/src/cs/pages/ProgramTodo.tsx` (desktop + HP `< 768 px`, paging maks 50, SOP, naskah read-only, tombol 44 px di HP).
  - Tambah menu & route bertanda `// khusus web` di `AppShell.tsx` dan `CsShell.tsx`.
- **Hasil uji:**
  - `npx tsc --noEmit -p .` + `npm run build`: lulus (0 error).
  - `php artisan test` (`fairtrack_web_test`): **359 passed (2103 assertions)**, termasuk `TodoApiTest`, `AssignCsTodosToolTest`, `ManageCsTodoCustomersToolTest`, `TodoProgramApiTest`, `CustomerGreetingFormatterTest`, `FairtrackSchemaTest`.
  - Migrasi `fairtrack_web_verify`: 3 migrasi lulus (< 170 ms).
  - Playwright di verify port 8011: pratinjau file asli 700 baris / 7 tab CS lulus; 100 customer verify terbuka dalam 961 ms (< 1 dtk), paging 1-50 & 51-100 lulus, 3 customer dikerjakan sampai Pesan 2, desktop 1280 px & HP 390 px tanpa scroll samping (tombol 44 px).
- **Lanjut dari:** Tunggu arahan Fai sebelum masuk Fase 2 (To Do Control Room Lead).

### 9 Des 2026 — Fase 2 selesai (`kartu/T14-todo-program`, belum commit)

- **Backend Control Room (query agregat + paging maks 50):**
  - `app/Http/Controllers/LeadTodoProgramController.php`: `controlRoom()` (`GET /api/lead/todo-programs/{program}/control-room`) menghitung ringkasan program, progres per CS (bar, dibalas %, jatuh tempo/terlambat, order lagi, nilai order awal, terakhir aktif), posisi 8 status alur, perhatian hari ini (eskalasi aktif, CS overdue, CS belum aktif hari ini, CS tertinggal jauh), dan efektivitas naskah dalam query agregat SQL; `programCustomers()` (`GET /api/lead/todo-programs/{program}/customers`) berpaging maks 50 dengan filter CS/status/due/overdue/escalated/script/search.
  - `app/Http/Controllers/NotificationController.php`: notifikasi `todo_program_new` sisi Lead diarahkan ke `/todo-control-room`.
- **Frontend khusus web:**
  - `frontend/src/pages/TodoControlRoom.tsx` + `frontend/src/lib/todoProgram.ts`, menu & route `/todo-control-room` bertanda `// khusus web` di `AppShell.tsx`.
- **Hasil uji:**
  - `npx tsc --noEmit -p .` + `npm run build`: lulus (0 error).
  - `php artisan test` (`fairtrack_web_test`): **360 passed (2134 assertions)**, termasuk `test_control_room_agregat_per_cs_perhatian_naskah_dan_paging_50` (akses CS ditolak 403, `per_page=500` dipotong 50).
  - Playwright di verify port 8011: Control Room + klik CS (55 baris -> paging `1-50` & `51-55`) + desktop 1280 px & HP 390 px 0 scroll samping, 0 page error; akun & program uji dibersihkan.
- **Lanjut dari:** Tunggu konfirmasi Fai untuk masuk Fase 3 (aksi Lead & atribusi omzet order lagi).

### 9 Des 2026 — Fase 3 + Security Audit fixes selesai (`kartu/T14-todo-program`)

- **Migrasi baru:** `2026_12_09_000004_add_attribution_days_to_todo_programs.php` (`attribution_days`, default 14).
- **Aksi Lead & Atribusi (`LeadTodoProgramController.php`, `TodoControlRoom.tsx`, `BuatProgram.tsx`):**
  - Pindahkan customer antar CS (`POST /reassign`, mode `selected` atau `bottom_uncontacted`, dicatat di `todo_customer_events` dengan `kind = 'reassign'`).
  - Tambah batch (`POST /batch` untuk program yang sama, atau buat program baru Batch 2 dari `BuatProgram.tsx`).
  - Ubah naskah (`GET/PUT /scripts`, berlaku dinamis untuk langkah yang belum terkirim).
  - Tutup program (`POST /close`, status `selesai`, hilang dari antrian CS, tetap tampil di Control Room).
  - Export `.xlsx` di browser (`GET /export` maks 100 rb baris, sanitasi formula injection `safeCell`).
  - Atribusi order (`syncOrderAttribution()` + `PUT /attribution`): query langsung ke `orders` sah dalam `attribution_days` setelah event `sent` pertama, omzet GMV Finance masuk ke program & CS, otomatis ubah `flow_status` ke `reordered`.
- **Perbaikan hasil Security Audit:**
  - Tolak 422 pada `sent`/`outcome`/`escalate` di `CsTodoProgramController` dan `reassign` di `LeadTodoProgramController` jika program sudah `selesai`.
  - Kunci query notifikasi `todo_new` di `NotificationController` ke `brand_scope` CS.
  - Tolak `cs_user_id` eksplisit yang tidak valid/beda brand (422) tanpa diam-diam fallback ke `tab_name`.
  - Proteksi Excel formula injection (`safeCell`) pada export `.xlsx`.
- **Brief IT:** `docs/handoff/2026-12-09-brief-IT-todo-program-dan-control-room.md`.
- **Hasil uji akhir:** `npx tsc --noEmit -p .` + `npm run build` lulus; `php artisan test` **362 passed (2168 assertions)**; migrasi `fairtrack_web_verify` 4/4 lulus.
