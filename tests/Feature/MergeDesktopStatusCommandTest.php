<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class MergeDesktopStatusCommandTest extends TestCase
{
    use RefreshDatabase;

    private string $file;

    protected function setUp(): void
    {
        parent::setUp();
        $this->file = tempnam(sys_get_temp_dir(), 'lead').'.db';
        $pdo = new \PDO('sqlite:'.$this->file);
        $pdo->exec(<<<'SQL'
            CREATE TABLE orders (id INTEGER PRIMARY KEY, order_id TEXT, reference_no TEXT);
            CREATE TABLE customers (id INTEGER PRIMARY KEY, customer_phone TEXT);
            CREATE TABLE onboarding (id INTEGER PRIMARY KEY, order_id INTEGER, customer_id INTEGER, stage INTEGER, scheduled_date TEXT, status TEXT,
                channel TEXT, everpro_info TEXT, note TEXT, skip_reason TEXT, completed_at TEXT, updated_at TEXT, contact_status TEXT);
            CREATE TABLE follow_ups AS SELECT * FROM onboarding WHERE 0;
            CREATE TABLE return_alerts (id INTEGER PRIMARY KEY, order_id INTEGER, customer_id INTEGER, category TEXT, is_handled INTEGER, handling_note TEXT, handled_at TEXT, resolution TEXT);
            CREATE TABLE return_handling_events (id INTEGER PRIMARY KEY, alert_id INTEGER, order_id INTEGER, customer_id INTEGER, resolution TEXT, note TEXT, handled_at TEXT);
            CREATE TABLE daily_tracker (id INTEGER PRIMARY KEY, track_date TEXT, customer_id INTEGER, customer_name TEXT, customer_phone TEXT, channel TEXT, status TEXT, note TEXT, cs_name TEXT, created_at TEXT);
            CREATE TABLE dead_customers (id INTEGER PRIMARY KEY, customer_id INTEGER, category TEXT, custom_reason TEXT, note TEXT, status TEXT, flagged_by TEXT, flagged_at TEXT, updated_at TEXT, resolved_at TEXT);
            CREATE TABLE todos (id INTEGER PRIMARY KEY, title TEXT, description TEXT, source_segment TEXT, deadline TEXT, priority TEXT, status TEXT, brand TEXT, created_at TEXT, updated_at TEXT, cs_name TEXT, source_key TEXT);
            CREATE TABLE todo_customers (id INTEGER PRIMARY KEY, todo_id INTEGER, customer_id INTEGER, note TEXT, contacted_at TEXT, status TEXT, channel TEXT, cs_name TEXT, source_key TEXT);
            INSERT INTO orders VALUES (100, 'A1', 'R1'), (101, 'A2', 'R2'), (102, 'A3', 'R3'), (103, 'ZZ', 'TIDAK-ADA');
            INSERT INTO customers VALUES (500, '6281');
            INSERT INTO onboarding (order_id, customer_id, stage, scheduled_date, status, channel, note, completed_at, contact_status, skip_reason) VALUES
                (100, 500, 0, '2026-10-20', 'sudah', 'organic_wa', 'dari desktop', '2026-10-20 10:00:00', 'closing', NULL),
                (101, 500, 15, '2026-10-20', 'skip', NULL, NULL, NULL, NULL, 'alasan desktop'),
                (102, 500, 0, '2026-10-20', 'sudah', 'organic_wa', 'jangan timpa', '2026-10-20 11:00:00', NULL, NULL),
                (100, 500, 30, '2026-11-20', 'sudah', 'organic_wa', 'tahap baru', '2026-11-01 11:00:00', NULL, NULL),
                (103, 500, 0, '2026-10-20', 'sudah', NULL, NULL, NULL, NULL, NULL),
                (101, 500, 0, '2026-10-20', 'belum', NULL, NULL, NULL, NULL, NULL);
            INSERT INTO return_alerts VALUES (1, 100, 500, 'problem', 1, 'catatan', '2026-10-21 09:00:00', 'delivered');
            INSERT INTO return_handling_events VALUES (1, 1, 100, 500, 'delivered', 'catatan', '2026-10-21 09:00:00');
            INSERT INTO daily_tracker VALUES (1, '2026-10-22', 500, 'Ani', '6281', 'wa', 'closing', NULL, 'Dilla', '2026-10-22 08:00:00');
            INSERT INTO dead_customers VALUES (1, 500, 'nomor_salah', NULL, NULL, 'open', 'Dilla', '2026-10-23 08:00:00', '2026-10-23 08:00:00', NULL);
            INSERT INTO todos VALUES (1, 'To do', NULL, NULL, NULL, 'sedang', 'belum', 'amura', '2026-10-23 08:00:00', '2026-10-23 08:00:00', 'Dilla', 'K1');
            INSERT INTO todo_customers VALUES (1, 1, 500, 'dikontak', '2026-10-24 08:00:00', 'closing', 'wa', 'Dilla', 'TC1');
            SQL);
    }

    protected function tearDown(): void
    {
        @unlink($this->file);
        parent::tearDown();
    }

    /** @return array{0:int,1:int,2:int,3:int} */
    private function seedServer(): array
    {
        $customer = DB::table('customers')->insertGetId(['customer_phone' => '6281', 'customer_name' => 'Ani', 'brand' => 'amura']);
        $order = fn (string $id, string $ref) => DB::table('orders')->insertGetId([
            'customer_id' => $customer, 'brand' => 'amura', 'order_id' => $id, 'reference_no' => $ref,
            'order_at' => '2026-10-01 10:00:00', 'status_order' => 'paid', 'status_fulfillment' => 'complete',
        ]);
        $o1 = $order('A1', 'R1');
        $o2 = $order('A2', 'R2');
        $o3 = $order('A3', 'R3');
        DB::table('return_alerts')->insert(['order_id' => $o1, 'customer_id' => $customer, 'category' => 'problem', 'is_handled' => false]);
        DB::table('dead_customers')->delete();

        return [$customer, $o1, $o2, $o3];
    }

    private function schedule(int $order, int $customer, int $stage, string $status, ?int $updatedBy = null): int
    {
        return DB::table('onboarding')->insertGetId([
            'order_id' => $order, 'customer_id' => $customer, 'stage' => $stage, 'scheduled_date' => '2026-10-20', 'status' => $status, 'updated_by' => $updatedBy,
        ]);
    }

    public function test_gabung_status_tidak_menimpa_kerja_web_dan_aman_diulang(): void
    {
        [$customer, $o1, $o2, $o3] = $this->seedServer();
        $webUser = User::create(['username' => 'dilla', 'display_name' => 'Dilla', 'role' => 'cs', 'password_hash' => Hash::make('rahasia123'), 'is_active' => true, 'must_change_password' => false]);
        $done = $this->schedule($o1, $customer, 0, 'belum');
        $skipped = $this->schedule($o2, $customer, 15, 'belum');
        $untouched = $this->schedule($o2, $customer, 0, 'belum');
        $web = $this->schedule($o3, $customer, 0, 'skip', $webUser->id);

        $this->assertSame(0, Artisan::call('fairtrack:merge-desktop-status', ['path' => $this->file]));

        $row = DB::table('onboarding')->where('id', $done)->first();
        $this->assertSame('sudah', $row->status);
        $this->assertSame('dari desktop', $row->note);
        $this->assertSame('closing', $row->contact_status);
        $this->assertSame('skip', DB::table('onboarding')->where('id', $skipped)->value('status'));
        $this->assertSame('alasan desktop', DB::table('onboarding')->where('id', $skipped)->value('skip_reason'));
        $this->assertSame('belum', DB::table('onboarding')->where('id', $untouched)->value('status'));
        $this->assertSame('skip', DB::table('onboarding')->where('id', $web)->value('status'), 'kerja web tidak ditimpa');
        $this->assertSame('tahap baru', DB::table('onboarding')->where('order_id', $o1)->where('stage', 30)->value('note'));

        $this->assertTrue((bool) DB::table('return_alerts')->where('order_id', $o1)->value('is_handled'));
        $this->assertSame(1, DB::table('return_handling_events')->count());
        $tracker = DB::table('daily_tracker')->sole();
        $this->assertSame($webUser->id, $tracker->user_id);
        $this->assertSame(1, DB::table('dead_customers')->count());
        $this->assertSame(1, DB::table('todos')->count());
        $this->assertSame('dikontak', DB::table('todo_customers')->value('note'));

        $snapshot = fn () => [
            DB::table('onboarding')->orderBy('id')->get(['id', 'status', 'note'])->toJson(),
            DB::table('return_handling_events')->count(), DB::table('daily_tracker')->count(),
            DB::table('dead_customers')->count(), DB::table('todos')->count(), DB::table('todo_customers')->count(),
        ];
        $before = $snapshot();
        $this->assertSame(0, Artisan::call('fairtrack:merge-desktop-status', ['path' => $this->file]));
        $this->assertSame($before, $snapshot());
    }

    public function test_dry_run_tidak_menyimpan(): void
    {
        [$customer, $o1] = $this->seedServer();
        $id = $this->schedule($o1, $customer, 0, 'belum');

        $this->assertSame(0, Artisan::call('fairtrack:merge-desktop-status', ['path' => $this->file, '--dry-run' => true]));

        $this->assertSame('belum', DB::table('onboarding')->where('id', $id)->value('status'));
        $this->assertSame(0, DB::table('daily_tracker')->count());
    }

    public function test_nomor_hp_beda_format_tetap_terpetakan(): void
    {
        // Customer di server berformat 628..., di file SQLite berformat 08...
        $customer = DB::table('customers')->insertGetId(['customer_phone' => '628123456789', 'customer_name' => 'Siti', 'brand' => 'amura']);
        $pdo = new \PDO('sqlite:'.$this->file);
        $pdo->exec("INSERT INTO customers VALUES (501, '08123456789');");
        $pdo->exec("INSERT INTO dead_customers VALUES (2, 501, 'nomor_salah', NULL, 'beda format', 'open', 'Dilla', '2026-10-23 08:00:00', '2026-10-23 08:00:00', NULL);");

        $this->assertSame(0, Artisan::call('fairtrack:merge-desktop-status', ['path' => $this->file]));
        $this->assertSame(1, DB::table('dead_customers')->where('customer_id', $customer)->count());
    }
}
