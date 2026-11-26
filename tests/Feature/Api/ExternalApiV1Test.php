<?php

namespace Tests\Feature\Api;

use App\Models\ApiToken;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ExternalApiV1Test extends TestCase
{
    use DatabaseTruncation;

    protected function tearDown(): void
    {
        $this->truncateDatabaseTables();
        parent::tearDown();
    }

    private function makeUser(string $username, string $role = 'admin', bool $active = true, bool $mustChange = false): User
    {
        return User::create([
            'username' => $username,
            'display_name' => ucfirst($username),
            'role' => $role,
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => $active,
            'must_change_password' => $mustChange,
        ]);
    }

    public function test_autentikasi_scope_ip_brand_lock_dan_pencabutan_otomatis(): void
    {
        $owner = $this->makeUser('owner_api', 'owner');
        $admin = $this->makeUser('admin_api', 'admin');
        $cs = $this->makeUser('cs_api', 'cs');

        // Tanpa token / token salah -> 401 tanpa Set-Cookie sesi
        $this->get('/api/v1/me')
            ->assertStatus(401)
            ->assertHeaderMissing('Set-Cookie');
        $this->withToken('fta_tidak_valid')->get('/api/v1/me')->assertStatus(401);

        // Role CS ditolak 403
        [, $csPlain] = ApiToken::issue($cs, 'CS Token');
        $this->withToken($csPlain)->get('/api/v1/me')->assertStatus(403);

        // must_change_password=true ditolak 403
        $tempAdmin = $this->makeUser('temp_admin', 'admin', true, true);
        [, $tempPlain] = ApiToken::issue($tempAdmin, 'Temp PW Token');
        $this->withToken($tempPlain)->get('/api/v1/me')
            ->assertStatus(403)
            ->assertJsonPath('code', 'must_change_password');

        // Scope terbatas + Brand lock (reglow) + IP allowlist
        [, $scopedPlain] = ApiToken::issue(
            $admin,
            'n8n Reglow Orders',
            [ApiToken::SCOPE_ORDERS_READ],
            'reglow',
            60,
            now()->addDays(7),
            ['198.51.100.25'],
        );

        // IP luar allowlist -> 403
        $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.10'])
            ->withToken($scopedPlain)
            ->get('/api/v1/me')
            ->assertStatus(403);

        // IP diizinkan: /me berhasil, /kpi/dashboard ditolak karena tidak punya kpi:read
        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.25'])
            ->withToken($scopedPlain)
            ->get('/api/v1/me')
            ->assertOk()
            ->assertJsonPath('token.brand_scope', 'reglow')
            ->assertHeaderMissing('Set-Cookie');

        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.25'])
            ->withToken($scopedPlain)
            ->get('/api/v1/kpi/dashboard')
            ->assertStatus(403);

        // Brand lain (amura) ditolak 403
        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.25'])
            ->withToken($scopedPlain)
            ->get('/api/v1/orders?brand=amura')
            ->assertStatus(403);

        // Reset password mencabut api_tokens otomatis
        $this->actingAs($owner)
            ->postJson("/api/users/{$admin->id}/reset-password", ['password' => 'resetbaru123'])
            ->assertOk();

        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.25'])
            ->withToken($scopedPlain)
            ->get('/api/v1/me')
            ->assertStatus(401);
    }

    public function test_seluruh_endpoint_v1_mengembalikan_data_akurat_dan_nomor_hp_utuh(): void
    {
        $owner = $this->makeUser('fai_ext', 'owner');
        [, $plain] = ApiToken::issue($owner, 'Full Read Token', [ApiToken::SCOPE_ALL_READ]);

        $custAmura = DB::table('customers')->insertGetId([
            'brand' => 'amura',
            'customer_name' => 'Siti Aminah',
            'customer_phone' => '081234567890',
            'customer_district' => 'Bandung',
            'total_orders' => 2,
            'total_spend' => 350000,
            'rfm_segment' => 'Loyal',
        ]);
        $custReglow = DB::table('customers')->insertGetId([
            'brand' => 'reglow',
            'customer_name' => 'Budi Santoso',
            'customer_phone' => '081398765432',
            'customer_district' => 'Jakarta',
            'total_orders' => 1,
            'total_spend' => 150000,
            'rfm_segment' => 'New',
        ]);

        $ordAmura = DB::table('orders')->insertGetId([
            'order_id' => 'EXT-AM-1',
            'reference_no' => 'REF-AM-1',
            'brand' => 'amura',
            'order_at' => '2026-08-15 10:00:00+07',
            'cs_retention_name' => 'Nurul Khadijah',
            'customer_id' => $custAmura,
            'customer_name' => 'Siti Aminah',
            'customer_phone' => '081234567890',
            'product_summary' => '2 AM-SERUM',
            'qty' => 2,
            'total' => 220000,
            'shipping_fee' => 20000,
            'cod_fee' => 0,
            'finance_value' => 200000,
            'status_order' => 'completed',
            'status_fulfillment' => 'complete',
        ]);
        DB::table('orders')->insert([
            'order_id' => 'EXT-RG-UNASSIGNED',
            'reference_no' => 'REF-RG-1',
            'brand' => 'reglow',
            'order_at' => '2026-08-16 11:00:00+07',
            'cs_retention_name' => null,
            'customer_id' => $custReglow,
            'customer_name' => 'Budi Santoso',
            'customer_phone' => '081398765432',
            'total' => 150000,
            'finance_value' => 150000,
        ]);
        DB::table('return_alerts')->insert([
            'order_id' => $ordAmura,
            'customer_id' => $custAmura,
            'category' => 'kurir_gagal',
            'reason_return' => 'Alamat kurang jelas',
            'is_handled' => false,
            'detected_at' => '2026-08-17 09:00:00+07',
        ]);
        $impId = DB::table('stock_imports')->insertGetId([
            'brand' => 'amura',
            'filename' => 'stok-amura.xlsx',
            'snapshot_date' => '2026-08-17',
        ]);
        DB::table('stock_snapshots')->insert([
            'snapshot_id' => $impId,
            'brand' => 'amura',
            'sku' => 'AM-SERUM-20',
            'product_name' => 'Amura Serum',
            'warehouse' => 'Gudang Pusat',
            'available' => 45,
            'on_order' => 5,
            'reserved' => 2,
            'total' => 52,
        ]);

        // 1. KPI Dashboard
        $kpi = $this->withToken($plain)
            ->get('/api/v1/kpi/dashboard?brand=amura&from=2026-08-01&to=2026-08-31')
            ->assertOk()
            ->json();
        $this->assertSame(200000, (int) $kpi['totals']['gmv_finance']);
        $this->assertSame(1, $kpi['totals']['valid_orders']);

        // 2. MoM Runrate
        $this->withToken($plain)
            ->get('/api/v1/kpi/mom-runrate?brand=amura&months=3')
            ->assertOk()
            ->assertJsonPath('brand', 'amura');

        // 3. CS Monitor
        $csMon = $this->withToken($plain)
            ->get('/api/v1/cs/monitor?brand=amura&month=2026-08')
            ->assertOk()
            ->json();
        $this->assertSame('Nurul Khadijah', $csMon['rows'][0]['cs_name']);
        $this->assertSame(1, $csMon['rows'][0]['open_return_alerts']);

        // 4. RFM & CLTV Summary
        $this->withToken($plain)
            ->get('/api/v1/rfm-cltv/summary?brand=amura')
            ->assertOk()
            ->assertJsonPath('rfm_segments.0.segment', 'Loyal');

        // 5. Orders list + unmasked phone + pagination
        $orders = $this->withToken($plain)
            ->get('/api/v1/orders?brand=all&limit=1&offset=0')
            ->assertOk()
            ->json();
        $this->assertSame(2, $orders['total']);
        $this->assertTrue($orders['has_more']);
        $this->assertSame(1, $orders['next_offset']);
        $this->assertSame('081398765432', $orders['rows'][0]['customer_phone']);

        // 6. Unassigned orders
        $unassigned = $this->withToken($plain)
            ->get('/api/v1/orders/unassigned?brand=reglow')
            ->assertOk()
            ->json();
        $this->assertSame(1, $unassigned['total_unassigned']);
        $this->assertSame('081398765432', $unassigned['rows'][0]['customer_phone']);

        // 7. Customers list + unmasked phone
        $customers = $this->withToken($plain)
            ->get('/api/v1/customers?brand=amura')
            ->assertOk()
            ->json();
        $this->assertSame('081234567890', $customers['rows'][0]['customer_phone']);

        // 8. Return alerts + unmasked phone
        $alerts = $this->withToken($plain)
            ->get('/api/v1/return-alerts?brand=amura&status=unhandled')
            ->assertOk()
            ->json();
        $this->assertSame(1, $alerts['total_alerts']);
        $this->assertSame('081234567890', $alerts['rows'][0]['customer_phone']);

        // 9. Stock snapshot
        $stock = $this->withToken($plain)
            ->get('/api/v1/stock/snapshot?brand=amura&sku=AM-SERUM')
            ->assertOk()
            ->json();
        $this->assertSame(1, $stock['row_count']);
        $this->assertSame(45, $stock['rows'][0]['available']);

        // 10. Sync & broadcast status
        $this->withToken($plain)
            ->get('/api/v1/sync-broadcast/status?brand=all')
            ->assertOk();
    }

    public function test_artisan_cli_kelola_api_token_dan_tabel_api_tokens_ditolak_lead_ro(): void
    {
        $this->makeUser('cs_tolak', 'cs');
        $this->makeUser('admin_cli', 'admin');

        $this->artisan('fairtrack:api-token-create', [
            'username' => 'cs_tolak',
            'name' => 'Harus Gagal',
        ])->assertFailed();

        $this->artisan('fairtrack:api-token-create', [
            'username' => 'admin_cli',
            'name' => 'n8n Amura',
            '--brand' => 'amura',
            '--scope' => ['kpi:read', 'orders:read'],
            '--rate' => 90,
            '--days' => 30,
        ])->assertSuccessful();

        $token = ApiToken::firstOrFail();
        $this->assertSame('amura', $token->brand_scope);
        $this->assertSame(['kpi:read', 'orders:read'], $token->scopes);
        $this->assertSame(90, $token->rate_limit);

        $this->artisan('fairtrack:api-token-list')->assertSuccessful();
        $this->artisan('fairtrack:api-token-revoke', ['id' => (string) $token->id])->assertSuccessful();
        $this->assertTrue($token->fresh()->isRevoked());

        // Pastikan role fairtrack_lead_ro TIDAK BISA membaca tabel api_tokens!
        $this->expectException(\PDOException::class);
        DB::connection('pgsql_lead_ro')->select('SELECT * FROM api_tokens');
    }
}
