<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Read\GetCsMonitorTool;
use App\Mcp\Tools\Read\GetDashboardKpiTool;
use App\Mcp\Tools\Read\GetMomRunrateTool;
use App\Mcp\Tools\Read\GetReturnAlertsTool;
use App\Mcp\Tools\Read\GetRfmCltvSummaryTool;
use App\Mcp\Tools\Read\GetStockSnapshotTool;
use App\Mcp\Tools\Read\GetSyncAndBroadcastStatusTool;
use App\Mcp\Tools\Read\GetUnassignedOrdersTool;
use App\Mcp\Tools\Read\QueryLeadReadonlyTool;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Uji seluruh tool MCP Fase 1 (Read-Only).
 * Memakai DatabaseTruncation karena tool membaca lewat koneksi pgsql_lead_ro terpisah.
 * Menghindari bulan 2026-11 dan SKU RG-PG-20 yang sudah di-seed migrasi.
 */
class McpReadToolsTest extends TestCase
{
    use DatabaseTruncation;

    protected function tearDown(): void
    {
        $this->truncateDatabaseTables();
        parent::tearDown();
    }

    /** @return array<string, mixed> */
    private function decodeToolJson(string $toolClass, array $arguments = []): array
    {
        $response = FairTrackServer::tool($toolClass, $arguments);
        $response->assertOk();

        $prop = new \ReflectionProperty($response, 'response');
        $raw = $prop->getValue($response)->toArray();
        $text = $raw['result']['content'][0]['text'] ?? '';

        return json_decode($text, true, 512, JSON_THROW_ON_ERROR);
    }

    public function test_get_dashboard_kpi_menghitung_gmv_finance_dan_hari_bisnis(): void
    {
        DB::table('gmv_targets')->insert([
            'brand' => 'amura',
            'month' => '2026-08',
            'amount' => 1000000,
        ]);

        // 2026-08-10 10:00 WIB -> hari bisnis 2026-08-10 (valid, finance 300k)
        // 2026-08-10 15:00 WIB -> lewat 14.00 WIB -> hari bisnis 2026-08-11 (retur, finance 200k tetap dihitung)
        // 2026-08-10 11:00 WIB -> batal (GMV Finance = 0)
        DB::table('orders')->insert([
            [
                'order_id' => 'ORD-VALID',
                'brand' => 'amura',
                'order_at' => '2026-08-10 10:00:00',
                'status_order' => 'completed',
                'status_fulfillment' => 'delivered',
                'finance_value' => 300000,
                'total' => 320000,
                'cs_retention_name' => 'CS Rani',
            ],
            [
                'order_id' => 'ORD-RETUR',
                'brand' => 'amura',
                'order_at' => '2026-08-10 15:00:00',
                'status_order' => 'returned',
                'status_fulfillment' => 'delivered',
                'finance_value' => 200000,
                'total' => 210000,
                'cs_retention_name' => 'CS Rani',
            ],
            [
                'order_id' => 'ORD-BATAL',
                'brand' => 'amura',
                'order_at' => '2026-08-10 11:00:00',
                'status_order' => 'cancelled',
                'status_fulfillment' => 'cancelled',
                'finance_value' => 400000,
                'total' => 400000,
                'cs_retention_name' => 'CS Rani',
            ],
        ]);

        // Rentang hanya 2026-08-10: ORD-RETUR tidak ikut karena sudah masuk hari bisnis 2026-08-11.
        $day10 = $this->decodeToolJson(GetDashboardKpiTool::class, [
            'brand' => 'amura',
            'from' => '2026-08-10',
            'to' => '2026-08-10',
        ]);
        $this->assertSame(2, $day10['totals']['total_orders']);
        $this->assertSame(1, $day10['totals']['valid_orders']);
        $this->assertSame(1, $day10['totals']['cancelled_orders']);
        $this->assertEquals(300000.0, $day10['totals']['gmv_finance']);

        // Rentang 2026-08-10..2026-08-11: ORD-RETUR ikut ke gmv_finance (500k), tapi gmv_valid tetap 300k.
        $twoDays = $this->decodeToolJson(GetDashboardKpiTool::class, [
            'brand' => 'amura',
            'from' => '2026-08-10',
            'to' => '2026-08-11',
        ]);
        $this->assertSame(3, $twoDays['totals']['total_orders']);
        $this->assertSame(1, $twoDays['totals']['valid_orders']);
        $this->assertSame(1, $twoDays['totals']['returned_orders']);
        $this->assertEquals(500000.0, $twoDays['totals']['gmv_finance']);
        $this->assertEquals(300000.0, $twoDays['totals']['gmv_valid']);
        $this->assertEquals(50.0, $twoDays['totals']['achievement_pct']);
    }

    public function test_get_cs_monitor_dan_return_alerts_serta_unassigned_tanpa_masking_hp(): void
    {
        $orderId1 = DB::table('orders')->insertGetId([
            'order_id' => 'ORD-CS-1',
            'brand' => 'reglow',
            'order_at' => '2026-08-12 09:00:00',
            'status_order' => 'completed',
            'status_fulfillment' => 'delivered',
            'finance_value' => 250000,
            'total' => 265000,
            'cs_retention_name' => 'CS Nanda',
            'customer_name' => 'Siti Aminah',
            'customer_phone' => '081234567890',
        ]);

        DB::table('orders')->insert([
            'order_id' => 'ORD-UNASSIGNED-1',
            'brand' => 'reglow',
            'order_at' => '2026-08-12 10:00:00',
            'status_order' => 'completed',
            'status_fulfillment' => 'delivered',
            'finance_value' => 150000,
            'total' => 160000,
            'cs_retention_name' => null,
            'customer_name' => 'Budi Santoso',
            'customer_phone' => '089876543210',
        ]);

        DB::table('cs_targets')->insert([
            'brand' => 'reglow',
            'month' => '2026-08',
            'cs_name' => 'CS Nanda',
            'amount' => 500000,
        ]);

        DB::table('return_alerts')->insert([
            'order_id' => $orderId1,
            'category' => 'undel',
            'reason_return' => 'Alamat tidak lengkap',
            'is_handled' => false,
            'detected_at' => '2026-08-13 08:00:00',
        ]);

        $csData = $this->decodeToolJson(GetCsMonitorTool::class, [
            'brand' => 'reglow',
            'month' => '2026-08',
        ]);
        $this->assertSame(1, $csData['cs_count']);
        $this->assertSame('CS Nanda', $csData['rows'][0]['cs_name']);
        $this->assertEquals(50.0, $csData['rows'][0]['achievement_pct']);
        $this->assertSame(1, $csData['rows'][0]['open_return_alerts']);

        // Nomor HP wajib utuh tanpa masking.
        $alerts = $this->decodeToolJson(GetReturnAlertsTool::class, [
            'brand' => 'reglow',
            'status' => 'unhandled',
        ]);
        $this->assertSame(1, $alerts['total_alerts']);
        $this->assertSame('081234567890', $alerts['rows'][0]['customer_phone']);

        $unassigned = $this->decodeToolJson(GetUnassignedOrdersTool::class, [
            'brand' => 'reglow',
        ]);
        $this->assertSame(1, $unassigned['total_unassigned']);
        $this->assertSame('089876543210', $unassigned['rows'][0]['customer_phone']);
    }

    public function test_rfm_cltv_stock_mom_dan_sync_tools(): void
    {
        $custId = DB::table('customers')->insertGetId([
            'customer_name' => 'Dewi',
            'customer_phone' => '081111222233',
            'brand' => 'amura',
            'total_orders' => 4,
            'total_spend' => 900000,
            'rfm_segment' => 'Champions',
        ]);

        DB::table('customer_cltv')->insert([
            'customer_id' => $custId,
            'brand' => 'amura',
            'cltv_12m' => 1200000,
            'cltv_to_date' => 900000,
            'aov' => 225000,
            'status' => 'Active',
            'as_of' => '2026-08-15',
        ]);

        $rfmCltv = $this->decodeToolJson(GetRfmCltvSummaryTool::class, ['brand' => 'amura']);
        $this->assertSame('Champions', $rfmCltv['rfm_segments'][0]['segment']);
        $this->assertSame('Active', $rfmCltv['cltv_statuses'][0]['status']);

        $snapId = DB::table('stock_imports')->insertGetId([
            'brand' => 'amura',
            'filename' => 'stok-test.xlsx',
            'snapshot_date' => '2026-08-15',
            'imported_at' => '2026-08-15 09:00:00',
        ]);
        DB::table('stock_snapshots')->insert([
            'snapshot_id' => $snapId,
            'brand' => 'amura',
            'sku' => 'AM-TEST-01',
            'product_name' => 'Amura Serum Test',
            'warehouse' => 'Gudang Pusat',
            'available' => 12,
            'on_order' => 0,
            'reserved' => 2,
            'total' => 14,
        ]);

        $stock = $this->decodeToolJson(GetStockSnapshotTool::class, [
            'brand' => 'amura',
            'low_stock_max' => 20,
        ]);
        $this->assertSame('AM-TEST-01', $stock['rows'][0]['sku']);
        $this->assertSame(12, $stock['rows'][0]['available']);

        DB::table('sync_runs')->insert([
            'brand' => 'amura',
            'layer' => 'recent',
            'start_date' => '2026-08-14',
            'end_date' => '2026-08-15',
            'status' => 'ok',
            'rows_fetched' => 10,
            'rows_upserted' => 10,
            'started_at' => '2026-08-15 09:00:00',
            'finished_at' => '2026-08-15 09:00:05',
        ]);

        $sync = $this->decodeToolJson(GetSyncAndBroadcastStatusTool::class, ['brand' => 'amura']);
        $this->assertSame('ok', $sync['recent_sync_runs'][0]['status']);

        $mom = $this->decodeToolJson(GetMomRunrateTool::class, ['brand' => 'amura', 'months' => 3]);
        $this->assertSame('amura', $mom['brand']);
        $this->assertIsArray($mom['series']);
    }

    public function test_query_lead_readonly_pagination_dan_keamanan(): void
    {
        DB::table('orders')->insert([
            ['order_id' => 'Q1', 'brand' => 'amura', 'customer_phone' => '081000000001'],
            ['order_id' => 'Q2', 'brand' => 'amura', 'customer_phone' => '081000000002'],
            ['order_id' => 'Q3', 'brand' => 'amura', 'customer_phone' => '081000000003'],
        ]);

        $page1 = $this->decodeToolJson(QueryLeadReadonlyTool::class, [
            'sql' => 'SELECT order_id, customer_phone FROM orders WHERE brand = ? ORDER BY order_id',
            'params' => ['amura'],
            'limit' => 2,
            'offset' => 0,
        ]);
        $this->assertSame(2, $page1['row_count']);
        $this->assertTrue($page1['truncated']);
        $this->assertSame(2, $page1['next_offset']);
        $this->assertSame('081000000001', $page1['rows'][0]['customer_phone']);

        // Query tulis wajib ditolak.
        FairTrackServer::tool(QueryLeadReadonlyTool::class, [
            'sql' => "DELETE FROM orders WHERE order_id = 'Q1'",
        ])->assertHasErrors();

        // Role fairtrack_lead_ro wajib ditolak membaca tabel sensitif users dan mcp_tokens.
        FairTrackServer::tool(QueryLeadReadonlyTool::class, [
            'sql' => 'SELECT * FROM mcp_tokens',
        ])->assertHasErrors();

        FairTrackServer::tool(QueryLeadReadonlyTool::class, [
            'sql' => 'SELECT * FROM users',
        ])->assertHasErrors();

        // Subquery breakout dengan kurung tak seimbang wajib ditolak.
        FairTrackServer::tool(QueryLeadReadonlyTool::class, [
            'sql' => 'SELECT order_id FROM orders) AS _x WHERE ? > 0 AND ? >= 0 --',
            'limit' => 1,
        ])->assertHasErrors();

        // Komentar '--' di akhir query tidak boleh mematikan LIMIT ? OFFSET ?.
        $commented = $this->decodeToolJson(QueryLeadReadonlyTool::class, [
            'sql' => 'SELECT order_id FROM orders ORDER BY order_id -- komentar akhir',
            'limit' => 1,
            'offset' => 0,
        ]);
        $this->assertSame(1, $commented['row_count']);
        $this->assertTrue($commented['truncated']);
    }
}
