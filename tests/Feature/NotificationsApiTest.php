<?php

namespace Tests\Feature;

use App\Cs\ScheduleGenerator;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class NotificationsApiTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function makeUser(string $username, string $displayName, string $role, ?string $brand = null): User
    {
        return User::create([
            'username' => $username,
            'display_name' => $displayName,
            'role' => $role,
            'brand_scope' => $brand,
            'password_hash' => bcrypt('Secret123!'),
            'must_change_password' => false,
            'is_active' => true,
        ]);
    }

    public function test_cs_receives_return_alert_cp_reminder_after_14wib_excluding_cp3_and_reward(): void
    {
        // Kamis 2026-12-03 pukul 14:15 WIB (hari kerja >= 14.00)
        Carbon::setTestNow(Carbon::create(2026, 12, 3, 14, 15, 0, 'Asia/Jakarta'));

        $cs = $this->makeUser('rina', 'Rina', 'cs', 'amura');
        $custId = DB::table('customers')->insertGetId([
            'brand' => 'amura',
            'customer_name' => 'Siti Rahmawati',
            'customer_phone' => '6281200001111',
        ]);
        $orderId = DB::table('orders')->insertGetId([
            'brand' => 'amura',
            'customer_id' => $custId,
            'cs_retention_name' => 'Rina',
            'awb' => 'JP882192',
            'courier' => 'JNE',
            'customer_name' => 'Siti Rahmawati',
            'customer_phone' => '6281200001111',
            'order_at' => '2026-12-01 10:00:00+07',
            'total' => 200000,
        ]);

        // 1. Return alert belum ditangani
        DB::table('return_alerts')->insert([
            'order_id' => $orderId,
            'customer_id' => $custId,
            'category' => 'problem',
            'reason_return' => 'Alamat tidak ditemukan',
            'detected_at' => '2026-12-03 13:30:00+07',
            'is_handled' => false,
        ]);

        // 2. Jadwal CP: 1 CP1 (stage 0), 1 CP2 (stage 15), dan 1 CP3 (stage 30 -> HARUS dikecualikan!)
        DB::table('onboarding')->insert([
            ['order_id' => $orderId, 'customer_id' => $custId, 'stage' => 0, 'scheduled_date' => '2026-12-03', 'status' => 'belum'],
            ['order_id' => $orderId, 'customer_id' => $custId, 'stage' => 15, 'scheduled_date' => '2026-12-03', 'status' => 'belum'],
            ['order_id' => $orderId, 'customer_id' => $custId, 'stage' => ScheduleGenerator::CP3_STAGE, 'scheduled_date' => '2026-12-03', 'status' => 'belum'],
        ]);

        // 3. Achievement hari ini
        DB::table('cs_achievements')->insert([
            'cs_name' => 'Rina',
            'day' => '2026-12-03',
            'code' => 'closing_silver',
            'count' => 12,
            'reached_at' => '2026-12-03 12:45:00',
        ]);

        $res = $this->actingAs($cs)->getJson('/api/notifications')->assertOk();
        $items = collect($res->json('items'));

        $this->assertTrue($items->contains('kind', 'return_alert'));
        $this->assertTrue($items->contains('kind', 'reward'));

        $cp = $items->firstWhere('kind', 'cp_reminder');
        $this->assertNotNull($cp);
        // Harus 2 jadwal (CP1 + CP2), BUKAN 3 (CP3 dikecualikan)
        $this->assertStringContainsString('2 jadwal CP', $cp['title']);
        $this->assertStringNotContainsString('CP3', $cp['title']);

        // Sebelum pukul 14.00 WIB -> CP reminder tidak boleh muncul
        Carbon::setTestNow(Carbon::create(2026, 12, 3, 13, 30, 0, 'Asia/Jakarta'));
        $before14 = collect($this->actingAs($cs)->getJson('/api/notifications')->assertOk()->json('items'));
        $this->assertNull($before14->firstWhere('kind', 'cp_reminder'));

        // Hari Minggu pukul 15.00 WIB -> CP reminder tidak boleh muncul
        Carbon::setTestNow(Carbon::create(2026, 12, 6, 15, 0, 0, 'Asia/Jakarta'));
        $sunday = collect($this->actingAs($cs)->getJson('/api/notifications')->assertOk()->json('items'));
        $this->assertNull($sunday->firstWhere('kind', 'cp_reminder'));
    }

    public function test_lead_receives_kpi_drop_and_target_lag_alerts(): void
    {
        Carbon::setTestNow(Carbon::create(2026, 12, 15, 10, 0, 0, 'Asia/Jakarta'));
        $owner = $this->makeUser('owner_notif', 'Owner', 'owner');

        // Bulan lalu (Nov 1-15): CS Nabila punya 10 order
        for ($i = 1; $i <= 10; $i++) {
            DB::table('orders')->insert([
                'brand' => 'reglow',
                'cs_retention_name' => 'Nabila',
                'order_at' => sprintf('2026-11-%02d 10:00:00+07', $i),
                'status_order' => 'complete',
                'status_fulfillment' => 'completed',
                'total' => 200000,
                'finance_value' => 200000,
            ]);
        }
        // Bulan ini (Des 1-15): CS Nabila hanya 4 order (turun 60% vs bulan lalu!)
        for ($i = 1; $i <= 4; $i++) {
            DB::table('orders')->insert([
                'brand' => 'reglow',
                'cs_retention_name' => 'Nabila',
                'order_at' => sprintf('2026-12-%02d 10:00:00+07', $i),
                'status_order' => 'complete',
                'status_fulfillment' => 'completed',
                'total' => 200000,
                'finance_value' => 200000,
            ]);
        }
        // Target bulanan CS Nabila 20 juta (pro-rata hari ke-15 ~ 9,67 jt; aktual 800 rb < 70%)
        DB::table('cs_targets')->insert([
            'brand' => 'reglow',
            'month' => '2026-12',
            'cs_name' => 'Nabila',
            'amount' => 20000000,
        ]);

        $res = $this->actingAs($owner)->getJson('/api/notifications?scope=lead&brand=reglow')->assertOk();
        $items = collect($res->json('items'));

        $this->assertTrue($items->contains('kind', 'kpi_drop'));
        $this->assertTrue($items->contains('kind', 'target_lag'));
    }

    public function test_jadwal_histori_lama_tidak_membanjiri_cp_reminder(): void
    {
        Carbon::setTestNow(Carbon::create(2026, 12, 8, 14, 30, 0, 'Asia/Jakarta'));
        $cs = $this->makeUser('rina2', 'Rina2', 'cs', 'amura');
        $custId = DB::table('customers')->insertGetId(['brand' => 'amura', 'customer_name' => 'Lama', 'customer_phone' => '628199999999']);
        $orderId = DB::table('orders')->insertGetId([
            'brand' => 'amura', 'customer_id' => $custId, 'cs_retention_name' => 'Rina2',
            'order_at' => '2024-05-01 10:00:00+07', 'total' => 100000,
        ]);
        DB::table('onboarding')->insert([
            ['order_id' => $orderId, 'customer_id' => $custId, 'stage' => 0, 'scheduled_date' => '2024-05-02', 'status' => 'belum'],
            ['order_id' => $orderId, 'customer_id' => $custId, 'stage' => 15, 'scheduled_date' => '2024-05-16', 'status' => 'belum'],
        ]);

        $items = collect($this->actingAs($cs)->getJson('/api/notifications')->assertOk()->json('items'));
        $this->assertNull($items->firstWhere('kind', 'cp_reminder'));
    }
}
