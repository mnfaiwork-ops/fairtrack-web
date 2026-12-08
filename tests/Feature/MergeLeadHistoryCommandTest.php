<?php

namespace Tests\Feature;

use App\Models\User;
use App\Soscom\OrderSync;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class MergeLeadHistoryCommandTest extends TestCase
{
    use RefreshDatabase;

    private string $file;

    protected function setUp(): void
    {
        parent::setUp();
        $this->file = tempnam(sys_get_temp_dir(), 'lead_hist_').'.db';
        $this->buildLeadSqlite($this->file);
    }

    protected function tearDown(): void
    {
        @unlink($this->file);
        parent::tearDown();
    }

    private function buildLeadSqlite(string $path): void
    {
        $pdo = new \PDO('sqlite:'.$path);
        $pdo->setAttribute(\PDO::ATTR_ERRMODE, \PDO::ERRMODE_EXCEPTION);
        $pdo->exec(<<<'SQL'
            CREATE TABLE import_batches (
                id INTEGER PRIMARY KEY, import_type TEXT, filename TEXT, imported_at TEXT,
                total_rows INTEGER, success_rows INTEGER, skipped_rows INTEGER, error_rows INTEGER,
                status TEXT, brand TEXT
            );
            CREATE TABLE customers (
                id INTEGER PRIMARY KEY, customer_name TEXT, customer_phone TEXT,
                customer_address TEXT, customer_district TEXT, brand TEXT,
                first_order_at TEXT, last_order_at TEXT, total_orders INTEGER, total_spend REAL,
                rfm_segment TEXT
            );
            CREATE TABLE orders (
                id INTEGER PRIMARY KEY, order_id TEXT, reference_no TEXT, order_at TEXT,
                customer_id INTEGER, customer_name TEXT, customer_phone TEXT,
                product_summary TEXT, qty INTEGER, total REAL,
                status_order TEXT, status_fulfillment TEXT, brand TEXT,
                cs_retention_name TEXT, import_batch_id INTEGER
            );
            CREATE TABLE onboarding (
                id INTEGER PRIMARY KEY, order_id INTEGER, customer_id INTEGER, stage INTEGER,
                scheduled_date TEXT, status TEXT, channel TEXT, note TEXT, completed_at TEXT
            );
            CREATE TABLE follow_ups (
                id INTEGER PRIMARY KEY, order_id INTEGER, customer_id INTEGER, stage INTEGER,
                scheduled_date TEXT, status TEXT, channel TEXT, note TEXT, completed_at TEXT
            );
            CREATE TABLE return_alerts (
                id INTEGER PRIMARY KEY, order_id INTEGER, customer_id INTEGER, category TEXT,
                is_handled INTEGER, handling_note TEXT, handled_at TEXT, resolution TEXT, detected_at TEXT
            );
            CREATE TABLE return_handling_events (
                id INTEGER PRIMARY KEY, alert_id INTEGER, order_id INTEGER, customer_id INTEGER,
                resolution TEXT, note TEXT, handled_at TEXT
            );
            CREATE TABLE everpro_blasts (
                id INTEGER PRIMARY KEY, import_batch_id INTEGER, broadcast_name TEXT, from_number TEXT,
                to_number TEXT, blast_status TEXT, reason TEXT, created_at_wib TEXT,
                customer_id INTEGER, brand TEXT
            );
            CREATE TABLE todos (
                id INTEGER PRIMARY KEY, title TEXT, description TEXT, source_segment TEXT,
                deadline TEXT, priority TEXT, status TEXT, brand TEXT,
                created_at TEXT, updated_at TEXT, cs_name TEXT, source_key TEXT
            );
            CREATE TABLE todo_customers (
                id INTEGER PRIMARY KEY, todo_id INTEGER, customer_id INTEGER, note TEXT,
                contacted_at TEXT, status TEXT, channel TEXT, cs_name TEXT, source_key TEXT
            );
            CREATE TABLE broadcast_lists (
                id INTEGER PRIMARY KEY, brand TEXT, name TEXT, cs_name TEXT,
                broadcast_date TEXT, channel TEXT, source TEXT, filename TEXT,
                phone_count INTEGER, created_at TEXT
            );
            CREATE TABLE broadcast_list_members (
                list_id INTEGER, phone TEXT, name TEXT, PRIMARY KEY (list_id, phone)
            );
            CREATE TABLE kirimdev_conversations (
                id TEXT PRIMARY KEY, phone_number_id TEXT, brand TEXT, contact_id TEXT,
                contact_phone TEXT, contact_name TEXT, customer_id INTEGER, status TEXT
            );
            CREATE TABLE kirimdev_messages (
                id TEXT PRIMARY KEY, phone_number_id TEXT, brand TEXT, conversation_id TEXT,
                direction TEXT, type TEXT, content TEXT, status TEXT, created_at TEXT,
                to_number TEXT, customer_id INTEGER, template_checked INTEGER
            );
            CREATE TABLE sku_prices (
                id INTEGER PRIMARY KEY, brand TEXT, sku TEXT, product_name TEXT,
                end_user_price REAL, is_gift INTEGER, valid_from TEXT, updated_at TEXT
            );
            CREATE TABLE saved_segments (
                id INTEGER PRIMARY KEY, name TEXT, description TEXT, conditions_json TEXT,
                brand TEXT, created_at TEXT, updated_at TEXT
            );

            INSERT INTO import_batches VALUES (10, 'warehouse', 'hist2023.xlsx', '2023-05-01 10:00:00', 10, 10, 0, 0, 'done', 'amura');

            -- Customer 1: nomor 08... cocok dengan customer web 628111111111
            -- Customer 2 & 3: dua baris Lead dengan nomor sama (+628222222222 & 082222222222) -> harus jadi 1 customer web
            -- Customer 4: tanpa nomor HP
            INSERT INTO customers VALUES
                (1, 'Ani Lama', '08111111111', 'Jl Lama', 'Kec A', 'amura', '2023-05-01 09:00:00', '2026-10-05 10:00:00', 2, 300000, 'Champions'),
                (2, 'Budi A', '+628222222222', 'Jl B', 'Kec B', 'amura', '2023-06-01 09:00:00', '2023-06-01 09:00:00', 1, 150000, 'Lost'),
                (3, 'Budi Duplikat', '08222222222', 'Jl B2', 'Kec B', 'amura', '2023-06-01 09:00:00', '2023-06-01 09:00:00', 1, 150000, 'Lost'),
                (4, 'Tanpa HP', '', 'Jl C', 'Kec C', 'amura', '2023-07-01 09:00:00', '2023-07-01 09:00:00', 1, 100000, 'Lost');

            -- Order id 1 di Lead (2023) BENTROK PK dengan order id 1 di web (Okt 2026)
            -- Order id 2 di Lead sama dengan order web lewat order_id|reference_no
            -- Order id 3 di Lead sama dengan order web lewat cadangan reference_no saja
            -- Order id 4 di Lead (2023) milik customer 2 (Budi)
            INSERT INTO orders VALUES
                (1, 'OLD-2023-1', 'REF-OLD-1', '2023-05-01 09:00:00', 1, 'Ani Lama', '628111111111', '1 AM-SERUM', 1, 100000, 'complete', 'complete', 'amura', 'Dilla', 10),
                (2, 'WEB-OCT-1', 'REF-WEB-1', '2026-10-05 10:00:00', 1, 'Ani Versi Lead', '628111111111', '1 AM-SERUM', 1, 111111, 'pending', 'pending', 'amura', 'Dilla', 10),
                (3, 'LEAD-ALT-ID', 'REF-WEB-2', '2026-10-06 10:00:00', 1, 'Ani Versi Lead 2', '628111111111', '1 AM-SERUM', 1, 222222, 'pending', 'pending', 'amura', 'Dilla', 10),
                (4, 'OLD-2023-2', 'REF-OLD-2', '2023-06-01 09:00:00', 2, 'Budi A', '628222222222', '1 AM-CREAM', 1, 150000, 'complete', 'complete', 'amura', 'Dilla', 10);

            -- Anak untuk order 1 (histori baru) -> harus masuk; anak untuk order 2 (sudah ada di web) -> tidak ditambah
            INSERT INTO onboarding VALUES
                (1, 1, 1, 0, '2023-05-02', 'sudah', 'wa', 'ok', '2023-05-02 10:00:00'),
                (2, 2, 1, 0, '2026-10-06', 'sudah', 'wa', 'jangan masuk', '2026-10-06 10:00:00');
            INSERT INTO follow_ups VALUES
                (1, 1, 1, 15, '2023-05-16', 'sudah', 'wa', 'fu ok', '2023-05-16 10:00:00'),
                (2, 2, 1, 15, '2026-10-20', 'belum', NULL, NULL, NULL);
            INSERT INTO return_alerts VALUES
                (50, 4, 2, 'problem', 1, 'selesai', '2023-06-03 10:00:00', 'delivered', '2023-06-02 08:00:00'),
                (51, 2, 1, 'problem', 0, NULL, NULL, NULL, '2026-10-07 08:00:00');
            INSERT INTO return_handling_events VALUES
                (70, 50, 4, 2, 'delivered', 'beres', '2023-06-03 10:00:00'),
                (71, 51, 2, 1, 'returned', 'skip ini', '2026-10-08 10:00:00');

            -- Everpro: baris 1 sama waktu dengan web (01-09-2026 8:00:10 vs 01-09-2026 08:00:10), baris 2 baru, baris 3 tanggal rusak
            INSERT INTO everpro_blasts VALUES
                (1, 10, 'Promo Sep', '628000', '08111111111', 'delivered', NULL, '01-09-2026 8:00:10', 1, 'amura'),
                (2, 10, 'Promo Ags', '628000', '628222222222', 'read', NULL, '2026-08-15 9:05:00', 2, 'amura'),
                (3, 10, 'Promo Rusak', '628000', '628222222222', 'sent', NULL, 'tanggal-ngawur', 2, 'amura');

            -- Todo tanpa source_key dengan 3 todo_customers tanpa source_key, cs_name memakai alias 'Dilla Lama'
            INSERT INTO todos VALUES
                (9, 'Todo Histori', 'desc', 'seg', '2025-01-10', 'sedang', 'selesai', 'amura', '2025-01-01 09:00:00', '2025-01-05 09:00:00', 'Dilla Lama', NULL);
            INSERT INTO todo_customers VALUES
                (1, 9, 1, 'n1', '2025-01-02 10:00:00', 'closing', 'wa', 'Dilla Lama', NULL),
                (2, 9, 2, 'n2', NULL, NULL, NULL, 'Dilla Lama', NULL),
                (3, 9, 4, 'n3', NULL, NULL, NULL, 'Dilla Lama', NULL);

            -- Broadcast lists: 1 sudah ada di web, 1 baru
            INSERT INTO broadcast_lists VALUES
                (1, 'amura', 'List Lama', 'Dilla', '2026-10-01', 'everpro', 'csv', 'lama.csv', 1, '2026-10-01 08:00:00'),
                (2, 'amura', 'List Baru', 'Dilla', '2025-08-01', 'everpro', 'csv', 'baru.csv', 2, '2025-08-01 08:00:00');
            INSERT INTO broadcast_list_members VALUES
                (1, '628999999999', 'Jangan Masuk'),
                (2, '628111111111', 'Ani'),
                (2, '628222222222', 'Budi');

            -- Kirimdev chat (natural text PK)
            INSERT INTO kirimdev_conversations VALUES ('cnv_001', 'pn_1', 'amura', 'ct_1', '628111111111', 'Ani', 1, 'open');
            INSERT INTO kirimdev_messages VALUES ('msg_001', 'pn_1', 'amura', 'cnv_001', 'outbound', 'text', 'Halo', 'delivered', '2026-08-01 10:00:00', '628111111111', 1, 0);

            -- SKU prices: 1 sudah ada di web (jangan timpa!), 1 baru
            INSERT INTO sku_prices VALUES
                (1, 'amura', 'AM-SERUM', 'Versi Lead', 99999, 0, '2026-01-01', '2026-01-01 00:00:00'),
                (2, 'amura', 'AM-CREAM', 'Cream Baru', 150000, 0, '2026-01-01', '2026-01-01 00:00:00');

            INSERT INTO saved_segments VALUES
                (1, 'Segmen Histori', 'desc', '{"rules":[]}', 'amura', '2025-05-01 10:00:00', NULL);
        SQL);
    }

    private function seedWeb(): array
    {
        $dilla = User::create([
            'username' => 'dilla',
            'display_name' => 'Dilla',
            'password_hash' => Hash::make('rahasia123'),
            'role' => 'cs',
            'brand_scope' => 'amura',
            'is_active' => true,
            'must_change_password' => false,
        ]);
        DB::table('cs_alias')->insert(['cs_name' => 'Dilla', 'alias' => 'Dilla Lama']);

        $custWebId = DB::table('customers')->insertGetId([
            'id' => 1,
            'customer_name' => 'Ani Web',
            'customer_phone' => '628111111111',
            'brand' => 'amura',
            'first_order_at' => '2026-10-05 10:00:00+07',
            'last_order_at' => '2026-10-06 10:00:00+07',
            'total_orders' => 2,
            'total_spend' => 400000,
        ]);
        DB::statement("SELECT setval(pg_get_serial_sequence('customers','id'), (SELECT MAX(id) FROM customers))");

        DB::table('orders')->insert([
            [
                'id' => 1, 'order_id' => 'WEB-OCT-1', 'reference_no' => 'REF-WEB-1',
                'order_at' => '2026-10-05 10:00:00+07', 'customer_id' => $custWebId,
                'customer_name' => 'Ani Web', 'customer_phone' => '628111111111',
                'total' => 200000, 'status_order' => 'paid', 'status_fulfillment' => 'complete', 'brand' => 'amura',
            ],
            [
                'id' => 2, 'order_id' => 'WEB-OCT-2', 'reference_no' => 'REF-WEB-2',
                'order_at' => '2026-10-06 10:00:00+07', 'customer_id' => $custWebId,
                'customer_name' => 'Ani Web', 'customer_phone' => '628111111111',
                'total' => 200000, 'status_order' => 'paid', 'status_fulfillment' => 'complete', 'brand' => 'amura',
            ],
        ]);
        DB::statement("SELECT setval(pg_get_serial_sequence('orders','id'), (SELECT MAX(id) FROM orders))");

        DB::table('everpro_blasts')->insert([
            'broadcast_name' => 'Promo Sep', 'from_number' => '628000', 'to_number' => '628111111111',
            'blast_status' => 'read', 'created_at_wib' => '01-09-2026 08:00:10', 'customer_id' => $custWebId, 'brand' => 'amura',
        ]);

        $listId = DB::table('broadcast_lists')->insertGetId([
            'brand' => 'amura', 'name' => 'List Lama', 'broadcast_date' => '2026-10-01', 'phone_count' => 1,
        ]);
        DB::table('broadcast_list_members')->insert(['list_id' => $listId, 'phone' => '628111111111', 'name' => 'Ani Web']);

        DB::table('sku_prices')->insert([
            'brand' => 'amura', 'sku' => 'AM-SERUM', 'product_name' => 'Versi Web',
            'end_user_price' => 250000, 'is_gift' => false, 'valid_from' => '2026-01-01',
        ]);

        return [$dilla, $custWebId, $listId];
    }

    public function test_dry_run_tidak_mengubah_database(): void
    {
        $this->seedWeb();
        $beforeOrders = DB::table('orders')->count();
        $beforeCustomers = DB::table('customers')->count();
        $beforeTodos = DB::table('todos')->count();
        $beforeEverpro = DB::table('everpro_blasts')->count();

        $code = Artisan::call('fairtrack:merge-lead-history', ['path' => $this->file, '--dry-run' => true]);
        $this->assertSame(0, $code);

        $this->assertSame($beforeOrders, DB::table('orders')->count());
        $this->assertSame($beforeCustomers, DB::table('customers')->count());
        $this->assertSame($beforeTodos, DB::table('todos')->count());
        $this->assertSame($beforeEverpro, DB::table('everpro_blasts')->count());
    }

    public function test_merge_lengkap_bentrok_id_dedupe_idempoten_dan_sequence(): void
    {
        [$dilla, $custWebId, $existingListId] = $this->seedWeb();
        $reportPath = tempnam(sys_get_temp_dir(), 'merge_rep_').'.json';

        try {
            $code = Artisan::call('fairtrack:merge-lead-history', [
                'path' => $this->file,
                '--report' => $reportPath,
            ]);
            $this->assertSame(0, $code, Artisan::output());

            // C.1 & C.2: order web id=1 & id=2 utuh tak tersentuh; 2 order 2023 masuk dengan id baru (> 2)
            $this->assertSame(4, DB::table('orders')->count());
            $webOrder1 = DB::table('orders')->where('id', 1)->first();
            $this->assertSame('WEB-OCT-1', $webOrder1->order_id);
            $this->assertSame('Ani Web', $webOrder1->customer_name);
            $this->assertSame(200000.0, (float) $webOrder1->total);

            $oldOrder1 = DB::table('orders')->where('order_id', 'OLD-2023-1')->first();
            $this->assertNotNull($oldOrder1);
            $this->assertGreaterThan(2, $oldOrder1->id);
            $this->assertSame($custWebId, $oldOrder1->customer_id);

            // C.3: customer 08... cocok ke web, 2 customer Lead nomor sama jadi 1, 1 tanpa HP masuk -> total 3
            $this->assertSame(3, DB::table('customers')->count());
            $budi = DB::table('customers')->where('customer_phone', '628222222222')->first();
            $this->assertNotNull($budi);

            // C.4: tabel anak hanya untuk order histori baru (tidak untuk order web id=1)
            $this->assertSame(1, DB::table('onboarding')->count());
            $this->assertSame($oldOrder1->id, DB::table('onboarding')->value('order_id'));
            $this->assertSame(1, DB::table('follow_ups')->count());
            $this->assertSame($oldOrder1->id, DB::table('follow_ups')->value('order_id'));
            $this->assertSame(1, DB::table('return_alerts')->count());
            $this->assertSame(1, DB::table('return_handling_events')->count());
            $this->assertSame(DB::table('return_alerts')->value('id'), DB::table('return_handling_events')->value('alert_id'));

            // C.5: everpro 01-09-2026 8:00:10 dianggap sama dengan 01-09-2026 08:00:10; tanggal rusak dilewati; 1 baru masuk
            $this->assertSame(2, DB::table('everpro_blasts')->count());
            $this->assertSame('15-08-2026 09:05:00', DB::table('everpro_blasts')->where('broadcast_name', 'Promo Ags')->value('created_at_wib'));

            // C.6: todo tanpa source_key + 3 todo_customers tanpa source_key masuk, user_id dari alias
            $this->assertSame(1, DB::table('todos')->count());
            $this->assertSame($dilla->id, DB::table('todos')->value('user_id'));
            $this->assertSame(3, DB::table('todo_customers')->count());

            // C.7: broadcast_lists lama tidak diubah, list baru + 2 member masuk
            $this->assertSame(2, DB::table('broadcast_lists')->count());
            $this->assertSame(1, DB::table('broadcast_list_members')->where('list_id', $existingListId)->count());
            $newListId = DB::table('broadcast_lists')->where('name', 'List Baru')->value('id');
            $this->assertSame(2, DB::table('broadcast_list_members')->where('list_id', $newListId)->count());

            // Kirimdev chat masuk dengan PK alami
            $this->assertSame(1, DB::table('kirimdev_conversations')->where('id', 'cnv_001')->count());
            $this->assertSame(1, DB::table('kirimdev_messages')->where('id', 'msg_001')->count());

            // C.8: sku_prices web tidak ditimpa, harga baru ditambah
            $this->assertSame(250000.0, (float) DB::table('sku_prices')->where('sku', 'AM-SERUM')->value('end_user_price'));
            $this->assertSame(150000.0, (float) DB::table('sku_prices')->where('sku', 'AM-CREAM')->value('end_user_price'));
            $this->assertSame(1, DB::table('saved_segments')->where('name', 'Segmen Histori')->count());

            // C.12: CustomerStats memperbarui first_order_at dan total_orders customer web lama
            $aniAfter = DB::table('customers')->where('id', $custWebId)->first();
            $this->assertSame(3, (int) $aniAfter->total_orders);
            $this->assertStringStartsWith('2023-05-01', (string) $aniAfter->first_order_at);

            // C.10: dijalankan dua kali -> 0 baris baru di semua tabel
            $countsBeforeSecond = [
                'customers' => DB::table('customers')->count(),
                'orders' => DB::table('orders')->count(),
                'onboarding' => DB::table('onboarding')->count(),
                'follow_ups' => DB::table('follow_ups')->count(),
                'return_alerts' => DB::table('return_alerts')->count(),
                'return_handling_events' => DB::table('return_handling_events')->count(),
                'everpro_blasts' => DB::table('everpro_blasts')->count(),
                'todos' => DB::table('todos')->count(),
                'todo_customers' => DB::table('todo_customers')->count(),
                'broadcast_lists' => DB::table('broadcast_lists')->count(),
                'broadcast_list_members' => DB::table('broadcast_list_members')->count(),
                'kirimdev_conversations' => DB::table('kirimdev_conversations')->count(),
                'kirimdev_messages' => DB::table('kirimdev_messages')->count(),
                'sku_prices' => DB::table('sku_prices')->count(),
                'saved_segments' => DB::table('saved_segments')->count(),
            ];
            $code2 = Artisan::call('fairtrack:merge-lead-history', ['path' => $this->file]);
            $this->assertSame(0, $code2);
            foreach ($countsBeforeSecond as $tbl => $cnt) {
                $this->assertSame($cnt, DB::table($tbl)->count(), "Run kedua tidak boleh menambah baris di {$tbl}");
            }

            // C.11: insert order baru lewat OrderSync berhasil (sequence tidak bentrok PK)
            $sync = app(OrderSync::class);
            $sync->sync('amura', [[
                'order_id' => 'NEW-SYNC-1',
                'reference_no' => 'REF-NEW-1',
                'order_at' => '2026-12-08 10:00:00',
                'customer_name' => 'Pelanggan Baru',
                'customer_phone' => '085555555555',
                'total' => 175000,
                'status_order' => 'paid',
                'status_fulfillment' => 'complete',
            ]]);
            $this->assertSame(5, DB::table('orders')->count());

            // Cek JSON report tersimpan dan tidak memuat nomor HP
            $this->assertFileExists($reportPath);
            $repText = (string) file_get_contents($reportPath);
            $this->assertStringNotContainsString('8111111111', $repText);
        } finally {
            @unlink($reportPath);
        }
    }

    public function test_error_di_tengah_rollback_semua_perubahan(): void
    {
        $this->seedWeb();

        // Rusak tabel everpro_blasts di SQLite (ganti jadi view error) supaya gagal di tengah transaksi
        $broken = tempnam(sys_get_temp_dir(), 'lead_err_').'.db';
        copy($this->file, $broken);
        $pdo = new \PDO('sqlite:'.$broken);
        $pdo->exec('DROP TABLE everpro_blasts; CREATE TABLE everpro_blasts (id INTEGER PRIMARY KEY, to_number TEXT, broadcast_name TEXT, created_at_wib TEXT, customer_id INTEGER, import_batch_id INTEGER, completed_at TEXT);');
        // Paksa gagal lewat constraint Postgres: sisipkan kolom brand/sku NULL ke sku_prices (NOT NULL di Postgres)
        $pdo->exec("DELETE FROM sku_prices; INSERT INTO sku_prices VALUES (1, NULL, NULL, 'Broken', 100, 0, '2026-01-01', '2026-01-01 00:00:00');");

        try {
            $beforeOrders = DB::table('orders')->count();
            $beforeCustomers = DB::table('customers')->count();

            $code = Artisan::call('fairtrack:merge-lead-history', ['path' => $broken]);
            $this->assertSame(1, $code);

            // C.13: rollback penuh -> orders & customers kembali seperti semula
            $this->assertSame($beforeOrders, DB::table('orders')->count());
            $this->assertSame($beforeCustomers, DB::table('customers')->count());
        } finally {
            @unlink($broken);
        }
    }
}
