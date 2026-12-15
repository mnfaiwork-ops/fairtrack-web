<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PDO;
use Tests\TestCase;

/** ETL Lead SQLite → Postgres (Task 0.3), fixture data dummy (keputusan #15). */
class ImportLeadCommandTest extends TestCase
{
    use RefreshDatabase;

    private string $path;

    protected function setUp(): void
    {
        parent::setUp();
        $base = tempnam(sys_get_temp_dir(), 'lead');
        unlink($base);
        $this->path = $base.'.db';
        $db = new PDO('sqlite:'.$this->path);
        $db->exec(<<<'SQL'
            CREATE TABLE customers (
                id INTEGER PRIMARY KEY AUTOINCREMENT, customer_name TEXT, customer_phone TEXT,
                brand TEXT, first_order_at TEXT, last_order_at TEXT,
                total_orders INTEGER DEFAULT 0, total_spend REAL DEFAULT 0, kolom_lama TEXT);
            INSERT INTO customers VALUES
                (5, 'Ani', '6281200000001', 'amura', '2026-10-01 09:15:00', '31/12/2025', 2, 150000, 'x'),
                (9, 'Budi', '6281200000002', 'reglow', 'kemarin', NULL, NULL, '', NULL);

            CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT, reference_no TEXT,
                brand TEXT, UNIQUE(order_id, reference_no));
            INSERT INTO orders VALUES (1, 'SC-1', 'REF-1', 'amura'), (2, 'SC-2', 'REF-2', 'reglow');

            CREATE TABLE return_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER,
                category TEXT, detected_at TEXT DEFAULT (datetime('now','localtime')), is_handled INTEGER DEFAULT 0);
            INSERT INTO return_alerts VALUES (1, 1, 'problem', '2026-10-05 08:00:00', 1), (2, 2, 'retur', NULL, NULL);

            CREATE TABLE everpro_broadcast_categories (broadcast_name TEXT PRIMARY KEY,
                category TEXT, updated_at TEXT);
            INSERT INTO everpro_broadcast_categories VALUES ('promo-okt', 'marketing', NULL), ('lama', NULL, NULL);

            CREATE TABLE everpro_blasts (id INTEGER PRIMARY KEY, import_batch_id INTEGER, broadcast_name TEXT,
                from_number TEXT, to_number TEXT, blast_status TEXT, reason TEXT, created_at_wib TEXT, customer_id INTEGER);
            INSERT INTO everpro_blasts VALUES
                (1, NULL, 'bc', '6285', '6281', 'success', NULL, '14-10-2026 15:12:06', NULL),
                (2, NULL, 'bc', '6285', '6281', 'failed', 'dropped by meta', '14-10-2026 15:12:06', NULL),
                (3, NULL, 'bc', '6285', '6282', 'read', NULL, '14-10-2026 15:12:07', NULL),
                (4, NULL, 'bc', '6285', '6282', 'read', NULL, '14-10-2026 15:12:07', NULL);

            CREATE TABLE lead_users (id INTEGER PRIMARY KEY, username TEXT, password_hash TEXT);
            INSERT INTO lead_users VALUES (1, 'lead', 'sha256-lama');
            CREATE TABLE tabel_aneh (id INTEGER PRIMARY KEY);

            CREATE TABLE stock_imports (id INTEGER PRIMARY KEY, brand TEXT, filename TEXT, snapshot_date TEXT);
            INSERT INTO stock_imports VALUES (1, 'amura', 'stok.xlsx', '2026-10-01');
            CREATE TABLE stock_snapshots (id INTEGER PRIMARY KEY, snapshot_id INTEGER, brand TEXT, sku TEXT,
                product_name TEXT, warehouse TEXT);
            INSERT INTO stock_snapshots VALUES (1, 1, 'amura', 'SKU-1', 'Serum', 'JKT'),
                (2, 77, 'amura', 'SKU-2', 'Toner', 'JKT');
            CREATE TABLE daily_tracker (id INTEGER PRIMARY KEY, track_date TEXT, customer_name TEXT,
                status TEXT, user_id INTEGER);
            INSERT INTO daily_tracker VALUES (1, '2026-10-01', 'Ani', 'chat', 42);
            SQL);
    }

    protected function tearDown(): void
    {
        @unlink($this->path);
        parent::tearDown();
    }

    public function test_impor_cast_tipe_dan_laporan(): void
    {
        $this->artisan('fairtrack:import-lead', ['path' => $this->path])
            ->expectsOutputToContain('Impor selesai.')
            ->expectsOutputToContain('TANPA padanan di FairTrack Web (tidak diimpor): tabel_aneh')
            ->expectsOutputToContain('Tanggal tak terbaca di customers.first_order_at: 1 nilai')
            ->expectsOutputToContain('Baris dilewati karena everpro_broadcast_categories.category kosong: 1')
            ->assertSuccessful();

        // id asli dipertahankan; tanggal lokal dibaca WIB (09:15 WIB = 02:15 UTC); DD/MM/YYYY → ISO.
        $ani = DB::selectOne("SELECT id, to_char(first_order_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS first_utc,
            to_char(last_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS last_wib, total_spend
            FROM customers WHERE customer_name = 'Ani'");
        $this->assertSame(5, $ani->id);
        $this->assertSame('2026-10-01 02:15', $ani->first_utc);
        $this->assertSame('2025-12-31', $ani->last_wib);

        // '' dan NULL di kolom NOT NULL ber-default → default; tanggal rusak → NULL.
        $budi = DB::table('customers')->find(9);
        $this->assertNull($budi->first_order_at);
        $this->assertSame(0, (int) $budi->total_orders);
        $this->assertSame(0.0, (float) $budi->total_spend);

        // Flag 0/1/NULL → boolean.
        $this->assertTrue((bool) DB::table('return_alerts')->find(1)->is_handled);
        $this->assertFalse((bool) DB::table('return_alerts')->find(2)->is_handled);
        $this->assertNotNull(DB::table('return_alerts')->find(2)->detected_at);

        // Akun lama tidak dibawa; kategori kosong dilewati.
        $this->assertSame(0, DB::table('users')->count());
        $this->assertSame(['promo-okt'], DB::table('everpro_broadcast_categories')->pluck('broadcast_name')->all());

        // Sequence lanjut dari id terbesar.
        $this->assertSame(10, DB::table('customers')->insertGetId(['customer_name' => 'Baru']));
    }

    public function test_everpro_blasts_dobel_memakai_unggahan_terbaru(): void
    {
        $this->artisan('fairtrack:import-lead', ['path' => $this->path])->assertSuccessful();

        $this->assertSame(2, DB::table('everpro_blasts')->count());
        $baru = DB::table('everpro_blasts')->where('to_number', '6281')->first();
        $this->assertSame(2, $baru->id);
        $this->assertSame('failed', $baru->blast_status);
        $this->assertSame(4, DB::table('everpro_blasts')->where('to_number', '6282')->value('id'));
    }

    public function test_jam_satu_digit_tetap_terbaca(): void
    {
        // Data asli Lead punya '2026-09-01 8:03:14' (customers.last_followup_at, 1.574 baris).
        (new PDO('sqlite:'.$this->path))->exec(
            "INSERT INTO customers (id, customer_name, first_order_at) VALUES (7, 'Citra', '2026-09-01 8:03:14')"
        );

        $this->artisan('fairtrack:import-lead', ['path' => $this->path])
            ->doesntExpectOutputToContain('Tanggal tak terbaca di customers.first_order_at: 2 nilai')
            ->assertSuccessful();

        $citra = DB::selectOne("SELECT to_char(first_order_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS wib
            FROM customers WHERE id = 7");
        $this->assertSame('2026-09-01 08:03:14', $citra->wib);
    }

    public function test_fk_yatim_tidak_membatalkan_impor(): void
    {
        $this->artisan('fairtrack:import-lead', ['path' => $this->path])
            ->expectsOutputToContain('FK yatim stock_snapshots.snapshot_id → stock_imports')
            ->expectsOutputToContain('FK yatim daily_tracker.user_id → users')
            ->assertSuccessful();

        // FK wajib yatim → baris dilewati; FK nullable yatim → NULL.
        $this->assertSame(['SKU-1'], DB::table('stock_snapshots')->pluck('sku')->all());
        $this->assertNull(DB::table('daily_tracker')->find(1)->user_id);
    }

    public function test_dry_run_tidak_menggeser_sequence(): void
    {
        // setval() tidak ikut rollback, jadi posisi sequence dibandingkan sebelum/sesudah.
        $seq = fn () => (array) DB::selectOne('SELECT last_value, is_called FROM customers_id_seq');
        $before = $seq();

        $this->artisan('fairtrack:import-lead', ['path' => $this->path, '--dry-run' => true])->assertSuccessful();

        $this->assertSame($before, $seq());
    }

    public function test_dijalankan_ulang_tidak_menggandakan_data(): void
    {
        $this->artisan('fairtrack:import-lead', ['path' => $this->path])->assertSuccessful();
        $this->artisan('fairtrack:import-lead', ['path' => $this->path])->assertSuccessful();

        $this->assertSame(2, DB::table('customers')->count());
        $this->assertSame(2, DB::table('orders')->count());
    }

    public function test_dry_run_tidak_menyimpan_apa_pun(): void
    {
        $this->artisan('fairtrack:import-lead', ['path' => $this->path, '--dry-run' => true])
            ->expectsOutputToContain('DRY RUN')
            ->assertSuccessful();

        $this->assertSame(0, DB::table('customers')->count());
        $this->assertSame(0, DB::table('orders')->count());
    }

    public function test_file_tidak_ada_gagal(): void
    {
        $this->artisan('fairtrack:import-lead', ['path' => '/tidak/ada.db'])
            ->expectsOutputToContain('File tidak ditemukan')
            ->assertFailed();
    }
}
