# Saran Dead Customer MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dua tool MCP: `get_dead_customer_suggestions` (baca) dan `flag_dead_customers` (tulis, pratinjau/apply) untuk menandai Dead Customer massal dengan aturan 8+ broadcast tidak dibaca.

**Architecture:** Satu kelas SQL bersama `App\DeadCustomer\UnreadStreak` membangun query per customer (rentetan tidak dibaca + alasan gugur). Tool baca menjalankannya lewat `ReadOnlyDb`, tool tulis menjalankannya ulang di koneksi default untuk cek ulang sebelum insert.

**Tech Stack:** Laravel 12, laravel/mcp, PostgreSQL, PHPUnit.

**Spec:** `docs/superpowers/specs/2026-12-12-saran-dead-customer-mcp-design.md`

## Global Constraints

- `min_unread` minimal 8, default 8. Nilai < 8 ditolak dengan error.
- Kategori `nggak_ada_respon`, status `belum_ditindak`, `flagged_by = 'MCP: <display_name>'`, note `Saran otomatis: N broadcast tidak dibaca sejak YYYY-MM-DD`.
- Tool tulis: `McpWrite::SCOPE_TODO`, default pratinjau, `customer_ids` maks 2000, admin dengan `brand_scope` hanya brand-nya.
- Everpro: `blast_status <> 'failed'`, cocok lewat `to_number = customers.customer_phone` dengan `brand IS NULL OR brand = customers.brand`; waktu `everpro_wib(created_at_wib)`. Kirimdev: `direction='outbound' AND template_name IS NOT NULL` lewat `customer_id`; waktu `created_at::timestamptz AT TIME ZONE 'Asia/Jakarta'`.
- Order sah: `ReadOnlyDb::validOrderSql()`.
- Urutan alasan gugur: `sudah_dead` > `order_sejak_rentetan` > `balas_sejak_rentetan` > `order_60_hari`.

## Review Focus

- Customer dengan broadcast `read` di tengah: hanya broadcast setelah read terakhir yang dihitung.
- Blast Everpro brand lain untuk nomor yang sama tidak dihitung ke customer brand ini.
- `created_at_wib` rusak (everpro_wib NULL) tidak ikut dihitung.
- Apply dua kali tidak menimpa baris dead yang sudah ada (status tetap).
- Admin `brand_scope=amura` mengirim ID reglow: ditolak `beda_brand`.

---

### Task 1: Kelas SQL bersama + tool baca

**Files:**
- Create: `app/DeadCustomer/UnreadStreak.php`
- Create: `app/Mcp/Tools/Read/GetDeadCustomerSuggestionsTool.php`
- Modify: `app/Mcp/Servers/FairTrackServer.php` (daftar tool + baris instruksi)
- Test: `tests/Feature/Mcp/DeadCustomerSuggestionsToolTest.php` (DatabaseTruncation, seperti `McpReadToolsTest`)

**Interfaces:**
- Produces: `UnreadStreak::MIN_UNREAD = 8`; `UnreadStreak::sql(string $brand, int $minUnread, ?array $customerIds = null): array{0: string, 1: array}` (brand `amura|reglow|all`); baris berisi `customer_id, customer_name, customer_phone, brand, rfm_segment, unread_run, run_start, run_end, last_order, cs_owner, gugur` (gugur null = kandidat). `UnreadStreak::note(int $run, string $runStart): string`.

- [ ] Test `test_rentetan_8_tidak_dibaca_jadi_kandidat_dan_pengecualian`: customer A 8 blast delivered → kandidat; B 3 read lalu 8 delivered → kandidat dengan unread_run 8; C 7 delivered → tidak muncul; D 8 + order sah setelah run_start → gugur `order_sejak_rentetan`; E 8 + inbound Kirimdev → `balas_sejak_rentetan`; F 8 + sudah dead → `sudah_dead`; G 8 blast brand reglow untuk customer amura → tidak muncul. Assert `summary.total_kandidat`, `summary.per_segmen`, `summary.gugur`.
- [ ] Test `test_min_unread_di_bawah_8_ditolak`.
- [ ] Implement, register, jalankan test sampai hijau.

### Task 2: Tool tulis `flag_dead_customers`

**Files:**
- Create: `app/Mcp/Tools/Write/FlagDeadCustomersTool.php`
- Modify: `app/Mcp/Servers/FairTrackServer.php`
- Test: `tests/Feature/Mcp/FlagDeadCustomersToolTest.php`

**Interfaces:**
- Consumes: `UnreadStreak::sql(...)` dengan `$customerIds`, dijalankan `DB::select`.
- Produces: respons `{apply, akan_ditandai|ditandai, ditolak: {alasan: {count, sample_customer_ids}}}`.

- [ ] Test pratinjau tidak menulis; apply menulis baris dengan kategori/status/flagged_by/note persis; apply kedua tidak mengubah baris; ID yang order setelah rentetan ditolak `order_sejak_rentetan`; ID tanpa rentetan ditolak `tidak_memenuhi`; admin `brand_scope` beda brand ditolak `beda_brand`; token tanpa izin tidak melihat tool.
- [ ] Implement, register, test hijau, seluruh `php artisan test` hijau.

### Task 3: Uji di verify + produksi baca + skill

- [ ] Migrasi verify (jika perlu), panggil kedua tool lewat MCP server lokal port 8011 dengan token owner verify; pratinjau lalu apply untuk beberapa ID, cek halaman Dead Customer Lead.
- [ ] Jalankan SQL `UnreadStreak` di produksi lewat `query_lead_readonly` (hanya baca) untuk angka kandidat per brand.
- [ ] Tambah langkah saran di skill `todo-cs` (repo `/home/mnfai/CCode/fairtrack-skills`).
