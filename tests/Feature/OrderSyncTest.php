<?php

namespace Tests\Feature;

use App\Soscom\OrderSync;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Upsert hasil /orders/export ke orders + customers + return_alerts (logika importWarehouse.ts). */
class OrderSyncTest extends TestCase
{
    use RefreshDatabase;

    /** @return list<array<string, mixed>> */
    private function rows(): array
    {
        return json_decode(file_get_contents(base_path('tests/fixtures/soscom-orders-export.json')), true)['data'];
    }

    public function test_order_baru_masuk_dengan_customer_dan_alert_retur(): void
    {
        $result = app(OrderSync::class)->sync('amura', $this->rows());

        $this->assertSame(['fetched' => 3, 'inserted' => 3, 'updated' => 0, 'unchanged' => 0, 'new_return_alerts' => 1], $result);
        $this->assertSame(3, DB::table('orders')->count());
        $this->assertSame(3, DB::table('customers')->count());

        $budi = DB::table('customers')->where('customer_phone', '6281200000002')->first();
        $this->assertSame(1, (int) $budi->total_orders);
        $this->assertSame(205000.0, (float) $budi->total_spend);
        $this->assertSame('amura', $budi->brand);
        $this->assertSame($budi->id, DB::table('orders')->where('reference_no', 'SC-TEST-0002')->value('customer_id'));

        $alert = DB::table('return_alerts')->first();
        $this->assertSame('return_process', $alert->category);
        $this->assertSame('Alamat tidak ditemukan', $alert->reason_return);
        $this->assertSame(DB::table('orders')->where('reference_no', 'SC-TEST-0003')->value('id'), $alert->order_id);
    }

    public function test_order_lama_dicocokkan_lewat_reference_no_dan_placeholder_order_id_diganti(): void
    {
        $customerId = DB::table('customers')->insertGetId([
            'customer_name' => 'Ani Lama', 'customer_phone' => '6281200000001', 'brand' => 'amura',
            'total_orders' => 1, 'total_spend' => 50000,
        ]);
        DB::table('orders')->insert([
            ['order_id' => '0', 'reference_no' => 'SC-TEST-0001', 'order_at' => '2026-10-20 05:31:08',
                'customer_id' => $customerId, 'customer_name' => 'Ani Dummy', 'customer_phone' => '6281200000001',
                'status_order' => 'process', 'status_fulfillment' => 'packing', 'total' => 155000, 'brand' => 'amura'],
            ['order_id' => 'W-AM-LAMA', 'reference_no' => null, 'order_at' => '2025-01-01 10:00:00',
                'customer_id' => $customerId, 'customer_name' => 'Ani Lama', 'customer_phone' => '6281200000001',
                'status_order' => 'completed', 'status_fulfillment' => 'complete', 'total' => 50000, 'brand' => 'amura'],
        ]);

        $result = app(OrderSync::class)->sync('amura', [$this->rows()[0]]);

        $this->assertSame(['fetched' => 1, 'inserted' => 0, 'updated' => 1, 'unchanged' => 0, 'new_return_alerts' => 0], $result);
        $order = DB::table('orders')->where('reference_no', 'SC-TEST-0001')->first();
        $this->assertSame('3831296', $order->order_id);
        $this->assertSame('shipping', $order->status_fulfillment);
        $this->assertSame(2, DB::table('orders')->count());

        // Statistik customer dihitung ulang dari orders.
        $ani = DB::table('customers')->find($customerId);
        $this->assertSame(2, (int) $ani->total_orders);
        $this->assertSame(205000.0, (float) $ani->total_spend);
    }

    public function test_reference_no_kembar_memperbarui_baris_asli_bukan_placeholder(): void
    {
        // Data Lead: baris placeholder dari batch awal + baris asli untuk resi yang sama.
        DB::table('orders')->insert([
            ['order_id' => '0', 'reference_no' => 'SC-TEST-0001', 'status_order' => 'pending', 'status_fulfillment' => null, 'brand' => 'amura'],
            ['order_id' => '3831296', 'reference_no' => 'SC-TEST-0001', 'status_order' => 'process', 'status_fulfillment' => 'packing', 'brand' => 'amura'],
        ]);

        app(OrderSync::class)->sync('amura', [$this->rows()[0]]);

        $rows = DB::table('orders')->orderBy('id')->get(['order_id', 'status_fulfillment']);
        $this->assertSame(['0', '3831296'], $rows->pluck('order_id')->all());
        $this->assertSame([null, 'shipping'], $rows->pluck('status_fulfillment')->all());
    }

    public function test_string_kosong_dari_xlsx_sama_dengan_null(): void
    {
        $row = $this->rows()[0];
        $row['awb'] = '';
        DB::table('orders')->insert([
            'order_id' => '3831296', 'reference_no' => 'SC-TEST-0001', 'order_at' => '2026-10-20 05:31:08',
            'status_order' => 'sent', 'status_fulfillment' => 'shipping', 'awb' => '', 'note' => '', 'reason_return' => ' ',
            'brand' => 'amura',
        ]);

        $result = app(OrderSync::class)->sync('amura', [$row]);

        $this->assertSame(1, $result['unchanged']);
        $this->assertSame(' ', DB::table('orders')->value('reason_return'));
    }

    public function test_alasan_retur_menyusul_mengisi_alert_problem_yang_kosong(): void
    {
        $row = $this->rows()[0];
        $row['status_fulfillment'] = 'problem';
        app(OrderSync::class)->sync('amura', [$row]);
        $this->assertNull(DB::table('return_alerts')->value('reason_return'));

        $row['reason_return'] = 'Penerima menolak';
        $result = app(OrderSync::class)->sync('amura', [$row]);

        $this->assertSame(0, $result['new_return_alerts']);
        $this->assertSame(1, DB::table('return_alerts')->count());
        $this->assertSame('Penerima menolak', DB::table('return_alerts')->value('reason_return'));
    }

    public function test_diulang_tidak_menggandakan(): void
    {
        app(OrderSync::class)->sync('amura', $this->rows());
        $result = app(OrderSync::class)->sync('amura', $this->rows());

        $this->assertSame(['fetched' => 3, 'inserted' => 0, 'updated' => 0, 'unchanged' => 3, 'new_return_alerts' => 0], $result);
        $this->assertSame(3, DB::table('orders')->count());
        $this->assertSame(1, DB::table('return_alerts')->count());
    }

    public function test_roster_dari_cs_new_mappings_dan_riwayat_orders(): void
    {
        DB::table('cs_new_mappings')->insert([
            'cs_new_name' => 'CS New Lain', 'cs_retention_name' => 'Herni Dwi Yanti', 'brand' => 'amura', 'is_active' => true,
        ]);
        DB::table('orders')->insert([
            'order_id' => 'X1', 'reference_no' => 'SC-LAMA', 'brand' => 'amura', 'cs_retention_name' => 'Siti Ulfa Fatimah',
        ]);

        app(OrderSync::class)->sync('amura', $this->rows());

        $this->assertSame('Herni Dwi Yanti', DB::table('orders')->where('reference_no', 'SC-TEST-0002')->value('cs_retention_name'));
        $this->assertSame('Siti Ulfa Fatimah', DB::table('orders')->where('reference_no', 'SC-TEST-0003')->value('cs_retention_name'));
    }

    public function test_nama_cs_new_tidak_masuk_roster_walau_pernah_tercatat_retention(): void
    {
        DB::table('cs_new_mappings')->insert(['cs_new_name' => 'CS Euis', 'cs_retention_name' => 'Dwi Lestari', 'brand' => 'amura', 'is_active' => true]);
        DB::table('orders')->insert(['order_id' => 'LAMA', 'brand' => 'amura', 'cs_retention_name' => 'CS EUIS', 'order_at' => '2023-03-28 10:00:00+07']);
        $row = $this->rows()[0];
        $row['customer_service'] = 'CS Euis';
        $row['leads'] = 'Meta KCT';

        app(OrderSync::class)->sync('amura', [$row]);

        $order = DB::table('orders')->where('cs_raw', 'CS Euis')->first();
        $this->assertSame('CS Euis', $order->cs_new_name);
        $this->assertNull($order->cs_retention_name);
    }
}
