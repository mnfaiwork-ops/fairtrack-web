# List broadcast lewat MCP + ROAS gabungan Dashboard — Rencana kerja

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tool MCP `manage_broadcast_lists` (simpan, lihat, ubah, tambah/keluarkan nomor, hapus) untuk owner dan admin, plus ROAS Blast di Dashboard yang memakai biaya template Everpro + Kirimdev dengan atribusi 14 hari lintas channel, per brand, berlabel Beta.

**Architecture:** Logika tulis list dipindah ke satu kelas layanan PHP (`App\Lead\BroadcastListStore`) yang dipakai endpoint web lama dan tool MCP baru. ROAS gabungan adalah modul frontend baru (`frontend/src/lib/roasCombined.ts`) yang membaca lewat gateway SQL seperti `roasEngine.ts`. `Dashboard.tsx` hanya diganti sumber angkanya, dengan baris bertanda `// khusus web`.

**Tech Stack:** Laravel 12 + laravel/mcp, PostgreSQL (gateway dialek SQLite → `sqlite_compat`), React 19 + TypeScript.

**Spec:** `docs/superpowers/specs/2026-12-13-broadcast-list-mcp-dan-roas-gabungan-design.md`

## Global Constraints

- DB `fairtrack_web` tidak boleh ditulis atau dimigrasi. Uji di `fairtrack_web_test` (PHP) dan `fairtrack_web_verify` (browser). Fitur ini tidak butuh migrasi.
- Test PHP: `PW=$(grep '^DB_PASSWORD=' .env | cut -d= -f2-); env DB_DATABASE=fairtrack_web_test DB_PASSWORD="$PW" php artisan test`.
- Frontend: `cd frontend && npx tsc --noEmit -p .` harus lulus sebelum `npm run build`. Unit test: `cd frontend && npx tsx --test <file>`.
- Tool tulis: pratinjau default, `apply=true` untuk simpan. `writeScope()` = `McpWrite::SCOPE_TODO`. Admin dengan brand_scope hanya di brand-nya (`McpWrite::brandDenied`).
- Normalisasi nomor: `App\Soscom\OrderMapper::normalizePhone` (sama persis dengan `normalizePhone` di `frontend/src/lib/parser.ts`). Jangan buat helper baru.
- Batas 100.000 nomor per list.
- Atribusi: order `status_fulfillment='complete'`, blast terakhir (Everpro atau Kirimdev) sebelum order, ≤14 hari sebelum order, dan berada di [from, to]. Satu order dihitung sekali.
- Biaya Kirimdev hanya pesan template (`kirimdev_blasts`). Tidak ada biaya service bubble.
- Label: "Beta". Teks keterangan: "Tracker Beta: biaya service per bubble Everpro belum termasuk. Order dihitung jika terjadi ≤14 hari setelah blast."
- Commit hanya kalau Fai minta. Format pesan Bahasa Indonesia `feat(lead): ...` / `feat(mcp): ...`. File dan `.git` tetap milik user pemilik repo (`stat -c %U .`), jalankan git sebagai user itu atau `chown` setelahnya.

## Review Focus

1. Nomor dikirim dalam format campuran (`0812…`, `+62 812-…`, `812…`) ke `remove_phones`: harus cocok dengan nomor tersimpan `62812…`. Test di Task 2.
2. `remove_phones` mengeluarkan semua nomor sehingga list kosong: list tetap ada dengan `phone_count=0`, tidak terhapus. Test di Task 2.
3. Admin Reglow memakai `list_id` milik list Amura untuk `update`/`remove_phones`/`delete`: ditolak, dan tidak ada perubahan. Test di Task 2.
4. `update` mengganti tanggal/nama sehingga bentrok dengan list lain berkunci sama: ditolak dengan pesan jelas, bukan error unik Postgres. Test di Task 2.
5. Customer kena blast Everpro dan Kirimdev di 14 hari yang sama: revenue order masuk sekali. Test di Task 3 (logika gabung) dan cek SQL di Task 4.

---

### Task 1: Kelas layanan `BroadcastListStore` + endpoint web memakainya

**Files:**
- Create: `app/Lead/BroadcastListStore.php`
- Modify: `app/Http/Controllers/LeadWriteController.php` (`broadcastSave` ±baris 90-125, `broadcastDelete`)
- Test: `tests/Feature/LeadWriteApiTest.php` (test broadcast yang sudah ada harus tetap hijau), `tests/Unit/BroadcastListStoreTest.php` (pakai `RefreshDatabase`; boleh di `tests/Feature` kalau pola repo begitu)

**Interfaces:**
- Produces:
  - `BroadcastListStore::normalizeMembers(array $members): array{members: list<array{phone:string,name:?string}>, invalid: int, duplicates: int}` — normalkan lewat `OrderMapper::normalizePhone`; nomor tidak valid = hasil normal kosong atau panjang < 10 digit; duplikat (setelah normal) dibuang, nama pertama dipakai.
  - `BroadcastListStore::save(array $data): array{id:int, replaced:bool}` — `$data` berkunci `brand, name, cs_name?, date, channel?, source?, filename?, members`. Perilaku sama dengan `broadcastSave` sekarang (upsert per brand+name+broadcast_date, isi lama diganti, `insertOrIgnore` per chunk).
  - `BroadcastListStore::find(int $id): ?object`
  - `BroadcastListStore::findByKey(string $brand, string $name, string $date): ?object`
  - `BroadcastListStore::updateInfo(int $id, array $fields): void` — kolom yang boleh: `name, cs_name, broadcast_date, channel`.
  - `BroadcastListStore::addMembers(int $id, array $members): int` — jumlah nomor yang benar-benar baru.
  - `BroadcastListStore::removePhones(int $id, array $phones): int` — jumlah baris terhapus. `$phones` sudah normal.
  - `BroadcastListStore::delete(int $id): void`
  - Tiap metode yang mengubah anggota memanggil hitung ulang `phone_count = COUNT(*)` dari `broadcast_list_members`, dalam transaksi yang sama.

- [ ] **Step 1: Tulis test gagal** `BroadcastListStoreTest`:
  - `test_normalize_members_membuang_duplikat_dan_nomor_tidak_valid`: input `[['phone'=>'0812-3456-7890','name'=>'A'], ['phone'=>'+62 812 3456 7890','name'=>'B'], ['phone'=>'abc']]` → `members` satu baris `['phone'=>'6281234567890','name'=>'A']`, `duplicates`=1, `invalid`=1.
  - `test_add_members_melewati_nomor_yang_sudah_ada_dan_update_phone_count`: list berisi 2 nomor, tambah 3 (1 sudah ada) → return 2, `phone_count`=4.
  - `test_remove_phones_hanya_nomor_disebut`: list 3 nomor, hapus 1 → return 1, `phone_count`=2, dua nomor lain masih ada.
  - `test_remove_semua_nomor_list_tetap_ada`: hapus semua → list masih ada, `phone_count`=0.
- [ ] **Step 2: Jalankan**, harapan FAIL (kelas belum ada): `… php artisan test --filter=BroadcastListStoreTest`
- [ ] **Step 3: Implementasi** `BroadcastListStore`, lalu ganti isi `broadcastSave` dan `broadcastDelete` di controller menjadi panggilan ke `save()`/`delete()`. Validasi request di controller tetap seperti sekarang. Endpoint web **tidak** memanggil `normalizeMembers` (frontend sudah menormalkan; perilaku tidak berubah).
- [ ] **Step 4: Jalankan** `--filter=BroadcastListStoreTest` dan `--filter=LeadWriteApiTest`, harapan PASS.
- [ ] **Step 5: Commit** (hanya kalau Fai minta): `refactor(lead): logika simpan list broadcast dipindah ke BroadcastListStore`

### Task 2: Tool MCP `manage_broadcast_lists`

**Files:**
- Create: `app/Mcp/Tools/Write/ManageBroadcastListsTool.php`
- Modify: `app/Mcp/Servers/FairTrackServer.php` (daftar tool ±baris 109, teks instruksi ±baris 41: tambahkan `manage_broadcast_lists` ke kalimat tool owner/admin `mcp:todo` dan ke daftar tool tulis)
- Modify: `tests/Feature/Mcp/McpTodoScopeTest.php` (tambah `'manage_broadcast_lists'` ke `TODO_TOOLS`)
- Test: `tests/Feature/Mcp/ManageBroadcastListsToolTest.php`

**Interfaces:**
- Consumes: semua metode `BroadcastListStore` dari Task 1.
- Produces: tool MCP bernama `manage_broadcast_lists`, argumen:
  - `action`: `list|save|update|add_phones|remove_phones|delete` (wajib)
  - `list`: `brand?`, `date_from?`, `date_to?`, `name?` (cari mengandung, tanpa beda huruf), maks 200 baris, urut `broadcast_date DESC, id DESC`. Keluaran per baris: `id, brand, name, cs_name, broadcast_date, channel, source, phone_count`. Admin brand_scope otomatis disaring ke brand-nya.
  - `save`: `brand` (`amura|reglow`), `name`, `cs_name?`, `date` (Y-m-d), `channel` (`everpro|kirimdev|lainnya`), `filename?`, `members` [{`phone`, `name?`}] maks 100.000. Disimpan dengan `source='mcp'`.
  - `update`: `list_id`, `name?`, `cs_name?`, `date?`, `channel?` (minimal satu).
  - `add_phones`: `list_id`, `members` [{`phone`, `name?`}].
  - `remove_phones`: `list_id`, `phones` [string] maks 100.000.
  - `delete`: `list_id`.
  - `apply`: boolean.
- Keluaran lewat `McpWrite::result($apply, $changes, $warnings, $extra)`.

- [ ] **Step 1: Tulis test gagal** (pola request mengikuti `McpTodoScopeTest`: `McpToken::issue`, `postJson('/mcp', rpc('tools/call', …))`):
  - `test_save_pratinjau_tidak_menyimpan_dan_menampilkan_ringkasan`: tanpa apply → tabel kosong; hasil memuat jumlah valid, `duplicates`, `invalid`, jumlah yang cocok customer brand itu (`customers.customer_phone` setelah normal), dan `replaced=false`.
  - `test_save_apply_menyimpan_dengan_source_mcp`: `apply=true` → satu baris `broadcast_lists` dengan `source='mcp'`, `phone_count` = jumlah nomor valid unik.
  - `test_save_kunci_sama_pratinjau_menyebut_akan_mengganti`: list (brand,name,date) sudah ada → pratinjau `replaced=true` dan menyebut `phone_count` lama.
  - `test_remove_phones_format_campuran_cocok`: tersimpan `6281234567890`; kirim `['0812-3456-7890', '0899']` → pratinjau found=1, not_found=1, sisa nomor benar; apply → 1 terhapus.
  - `test_remove_phones_semua_list_tetap_ada`.
  - `test_add_phones_melewati_yang_sudah_ada`.
  - `test_update_bentrok_kunci_ditolak`: dua list A dan B tanggal beda, ubah tanggal A = tanggal B dengan nama sama → `isError`, tidak ada perubahan.
  - `test_admin_brand_lain_ditolak`: admin `brand_scope='reglow'` + `mcp:todo`; `save` brand amura, dan `remove_phones`/`update`/`delete` pada list Amura → error berisi pesan `brandDenied`, data tidak berubah; `list` hanya mengembalikan list Reglow.
  - `test_owner_mcp_write_bisa_memakai_tool`.
  - `test_list_id_tidak_ada_error`.
- [ ] **Step 2: Jalankan** `--filter=ManageBroadcastListsToolTest`, harapan FAIL.
- [ ] **Step 3: Implementasi** tool, turunan `WriteTool` (lihat `ManageCsAliasTool` untuk pola). Untuk aksi berbasis `list_id`, ambil list dulu lalu cek `McpWrite::brandDenied($list->brand)`. `remove_phones` menormalkan tiap nomor dengan `OrderMapper::normalizePhone` sebelum mencocokkan. Pratinjau `remove_phones` mengembalikan `found`, `not_found` (maks 50 contoh nomor), `remaining`. `update` mengecek `findByKey` untuk kunci baru dan menolak kalau milik list lain. Deskripsi tool menyebut: list sama dengan halaman Cek Broadcast, pakai `remove_phones` untuk nomor gagal kirim, pratinjau dulu.
- [ ] **Step 4: Jalankan** `--filter=ManageBroadcastListsToolTest` dan `--filter=McpTodoScopeTest`, lalu seluruh suite. Harapan semua PASS.
- [ ] **Step 5: Commit** (kalau diminta): `feat(mcp): tool manage_broadcast_lists untuk simpan dan edit list broadcast`

### Task 3: Modul `roasCombined.ts`

**Files:**
- Create: `frontend/src/lib/roasCombined.ts`
- Create: `frontend/src/lib/roasCombinedMath.ts` (fungsi murni, bisa dites tanpa DB)
- Test: `frontend/src/lib/roasCombinedMath.test.mjs`

**Interfaces:**
- Consumes: `getBlastRates`, `EFFECTIVE_CATEGORY`, `BlastRates`, `BlastCategory` dari `roasEngine.ts`; `getKirimdevDataRange` dari `kirimdevQueries.ts`. Ekspor `CATEGORY_FROM_META`, `WIB`, `IS_BLAST`, `DELIVERED_OR_BETTER` dari `kirimdevQueries.ts` kalau perlu (cukup tambah `export`, jangan ubah isinya).
- Produces:
  ```ts
  export interface CombinedRoas {
    brand: 'amura' | 'reglow'
    cost: number; costEverpro: number; costKirimdev: number
    revenue: number; roas: number | null; attributedOrderCount: number
    uncategorizedEverpro: number; uncategorizedKirimdev: number
    kirimdevMaxDate: string | null
  }
  export function computeCombinedRoas(p: { from: string, to: string, windowDays: number, brand: 'amura' | 'reglow' }): Promise<CombinedRoas>
  // roasCombinedMath.ts
  export function sumCost(rows: { category: BlastCategory | null, cnt: number }[], rates: BlastRates): { cost: number, billed: number, uncategorized: number }
  export function pickLatestBlast(everproAt: string | null, kirimdevAt: string | null): string | null
  export function isAttributed(lastBlastAt: string | null, orderAt: string, from: string, to: string, windowDays: number): boolean
  ```

- [ ] **Step 1: Tulis test gagal** `roasCombinedMath.test.mjs`:
  - `sumCost` dengan rates `{marketing:650, utility:350, otp:438}` dan rows `[{category:'marketing',cnt:10},{category:'utility',cnt:2},{category:null,cnt:5}]` → `{cost:7200, billed:12, uncategorized:5}`.
  - `pickLatestBlast('2026-12-01 10:00:00', '2026-12-03 09:00:00')` → kirimdev; `(null, x)` → x; `(null, null)` → null.
  - `isAttributed('2026-12-01 10:00:00', '2026-12-15 09:00:00', '2026-12-01', '2026-12-31', 14)` → true; order 2026-12-16 10:00 → false (lewat 14 hari); blast 2026-11-30 → false (di luar periode); blast null → false.
  - Kasus dua channel: Everpro 2026-12-02, Kirimdev 2026-12-05, order 2026-12-10 → satu blast terakhir (Kirimdev), order dihitung sekali.
- [ ] **Step 2: Jalankan** `cd frontend && npx tsx --test src/lib/roasCombinedMath.test.mjs`, harapan FAIL.
- [ ] **Step 3: Implementasi** `roasCombinedMath.ts`, lalu `computeCombinedRoas`:
  - Biaya Everpro: query yang sama dengan `computeRoas` (brand lewat `JOIN customers c … c.brand=$3`), dihitung dengan `sumCost`.
  - Biaya Kirimdev: query yang sama dengan `computeKirimdevRoas`, kategori dipetakan lewat `CATEGORY_FROM_META`, lalu `sumCost`.
  - Revenue: satu query. Untuk tiap order `complete` brand itu, dua subquery skalar `ev_last` (MAX waktu WIB blast Everpro billable ke customer itu ≤ `order_at`) dan `kd_last` (MAX waktu WIB blast Kirimdev brand itu, `IS_BLAST`, `DELIVERED_OR_BETTER`, ≤ `order_at`). Pilih yang lebih besar dengan `CASE` (jangan pakai `MAX(a,b)`/`GREATEST`, karena perilaku NULL beda antara SQLite dan Postgres). Saring di query luar: `last_at >= date(order_at, '-' || $3 || ' days') AND last_at >= $1 AND last_at < date($2, '+1 day')`. Logikanya harus sama dengan `isAttributed`.
  - Pastikan format waktu Everpro (`everproWibSql`) dan Kirimdev (`datetime(created_at,'+7 hours')`) sama-sama `YYYY-MM-DD HH:MM:SS`, supaya bisa dibandingkan sebagai teks. Kalau beda, samakan di SQL.
  - `roas = cost > 0 ? revenue / cost : null`. `kirimdevMaxDate` dari `getKirimdevDataRange(brand).maxDate`.
- [ ] **Step 4: Jalankan** test lagi dan `npx tsc --noEmit -p .`, harapan PASS.
- [ ] **Step 5: Commit** (kalau diminta): `feat(lead): hitung ROAS gabungan Everpro + Kirimdev atribusi 14 hari`

### Task 4: Dashboard memakai ROAS gabungan

**Files:**
- Modify: `frontend/src/pages/Dashboard.tsx` (import ±baris 6, state ±205, pemanggilan ±321, `blastCost` ±425, blok tampilan ±595-630)
- Modify: `AGENTS.md` (bagian "Fitur khusus web": satu butir ROAS gabungan, menyebut `lib/roasCombined.ts`, `lib/roasCombinedMath.ts`, dan baris `// khusus web` di `Dashboard.tsx`)

**Interfaces:**
- Consumes: `computeCombinedRoas`, `CombinedRoas` dari Task 3.

- [ ] **Step 1: Ganti sumber angka.** State `roas` menjadi `CombinedRoas[]`. Mode brand: `[await computeCombinedRoas({…, brand})]`. Mode semua brand (`brand` null): dua panggilan paralel untuk `amura` dan `reglow`. `computeRoas` tidak lagi dipanggil di Dashboard; `getEverproDataRange(brand)` tetap. Tiap baris yang diubah/ditambah diberi `// khusus web`.
- [ ] **Step 2: Tampilan.**
  - Biaya Blast: jumlah `cost` semua baris; hint menambah "Everpro Rp x · Kirimdev Rp y" (mode brand). `net` memakai jumlah itu.
  - ROAS Blast: mode brand = satu StatLine. Mode semua brand = dua StatLine berlabel "ROAS Blast Amura" dan "ROAS Blast Reglow", tanpa total.
  - Label "Beta" di samping label ROAS (pakai badge/gaya yang sudah ada di file atau `components/`; cari dulu sebelum membuat gaya baru). Hint = teks keterangan Beta dari Global Constraints.
  - Peringatan: yang lama tetap (data Everpro, "Survey…" pakai jumlah `uncategorizedEverpro`). Baru: `uncategorizedKirimdev > 0` → "{n} pesan template Kirimdev belum punya kategori — biayanya belum termasuk."; `kirimdevMaxDate` ada dan `< revenuePeriod.to` → "Data Kirimdev {brand} cuma sampai {tanggal} — Biaya Blast & ROAS kemungkinan tidak lengkap." Gaya sama dengan peringatan yang ada.
- [ ] **Step 3: Cek tipe dan build:** `cd frontend && npx tsc --noEmit -p . && npm run build`, harapan tanpa error.
- [ ] **Step 4: Cek SQL atribusi di verify.** Jalankan server verify, login akun uji (buat lewat tinker, hapus setelahnya). Buka Dashboard mode Amura, Reglow, dan semua brand. Pastikan:
  - Tidak ada error di console. Angka tampil dengan label Beta.
  - Lewat `POST /api/lead/query`, hitung jumlah order teratribusi dengan query gabungan, lalu bandingkan dengan jumlah order unik yang teratribusi Everpro saja ∪ Kirimdev saja. Gabungan tidak boleh lebih besar dari jumlah keduanya, dan tidak ada `order_id` ganda.
- [ ] **Step 5: Tes PHP penuh dan cek ulang:** suite PHP hijau, `npx tsx --test src/lib/roasCombinedMath.test.mjs` hijau.
- [ ] **Step 6: Dokumentasi + commit** (kalau diminta): butir AGENTS.md, entri `docs/tasks/PROGRESS.md`, lalu `feat(lead): Dashboard ROAS Blast gabungan Everpro + Kirimdev per brand (Beta)`. Pastikan pemilik file sesuai (`chown -R "$(stat -c %U .)" frontend/src app docs tests AGENTS.md public/app`).
