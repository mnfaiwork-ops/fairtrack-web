<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ReturnAlertApiTest extends TestCase
{
    use RefreshDatabase;

    private function cs(): User
    {
        return User::create([
            'username' => 'nurul', 'display_name' => 'Nurul Khadijah', 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function alert(array $order = [], array $alert = []): array
    {
        static $n = 0;
        $n++;
        $customer = DB::table('customers')->insertGetId(['customer_name' => "C{$n}", 'customer_phone' => "08{$n}", 'brand' => 'amura']);
        $orderId = DB::table('orders')->insertGetId([
            'order_id' => "O{$n}", 'reference_no' => "R{$n}", 'customer_id' => $customer, 'customer_name' => "C{$n}", 'brand' => 'amura',
            'order_at' => now('Asia/Jakarta')->subDays(5)->toDateTimeString().'+07', 'total' => 100000, 'cs_retention_name' => 'Nurul Khadijah', ...$order,
        ]);

        return [$orderId, DB::table('return_alerts')->insertGetId([
            'order_id' => $orderId, 'customer_id' => $customer, 'category' => 'problem', ...$alert,
        ])];
    }

    public function test_hanya_alert_order_milik_cs(): void
    {
        [, $mine] = $this->alert();
        $this->alert(['cs_retention_name' => 'Agita']);
        $this->actingAs($this->cs());

        $this->assertSame([$mine], array_column($this->getJson('/api/return-alerts?is_handled=0')->assertOk()->json('rows'), 'id'));
        $this->assertSame(1, $this->getJson('/api/return-alerts/count?is_handled=0')->json('count'));
    }

    public function test_tangani_berlaku_per_order_dan_masuk_feed(): void
    {
        [$order, $first] = $this->alert();
        $second = DB::table('return_alerts')->insertGetId(['order_id' => $order, 'customer_id' => DB::table('orders')->where('id', $order)->value('customer_id'), 'category' => 'return_process']);
        $cs = $this->cs();
        $this->actingAs($cs);

        $this->postJson("/api/return-alerts/{$first}/handle", ['note' => 'ok', 'resolution' => 'delivered'])->assertOk();

        foreach ([$first, $second] as $id) {
            $row = DB::table('return_alerts')->find($id);
            $this->assertTrue((bool) $row->is_handled);
            $this->assertSame($cs->id, $row->handled_by);
        }
        $this->assertSame(1, DB::table('return_handling_events')->count());
        $feed = $this->getJson('/api/tracker/entries?date='.now('Asia/Jakarta')->toDateString())->assertOk()->json('entries');
        $this->assertSame(['return_alert'], array_column($feed, 'source'));
    }

    public function test_percobaan_kirim_alert_tetap_terbuka_dan_terhitung(): void
    {
        [, $id] = $this->alert();
        $this->actingAs($this->cs());

        $this->postJson("/api/return-alerts/{$id}/handle", ['note' => null, 'resolution' => 'delivery_attempt'])->assertOk();

        $this->assertFalse((bool) DB::table('return_alerts')->find($id)->is_handled);
        $rows = $this->getJson('/api/return-alerts?is_handled=0')->json('rows');
        $this->assertSame(1, $rows[0]['attempts']);
    }

    public function test_alert_cs_lain_tidak_bisa_ditangani(): void
    {
        [, $id] = $this->alert(['cs_retention_name' => 'Agita']);
        $this->actingAs($this->cs());

        $this->postJson("/api/return-alerts/{$id}/handle", ['note' => null, 'resolution' => 'delivered'])->assertNotFound();
    }

    public function test_eskalasi_memisahkan_jendela_dan_backlog(): void
    {
        $this->alert(['order_at' => now('Asia/Jakarta')->subDays(5)->toDateTimeString().'+07']);
        $this->alert(['order_at' => now('Asia/Jakarta')->subDays(9)->toDateTimeString().'+07']);
        $this->alert(['order_at' => '2026-08-01 10:00:00+07', 'total' => 50000]);
        $this->actingAs($this->cs());

        $this->getJson('/api/return-alerts/escalation')->assertOk()->assertJson([
            'warn' => 2, 'overdue' => 1, 'backlog' => 1, 'backlogValue' => 50000,
        ]);
    }
}
