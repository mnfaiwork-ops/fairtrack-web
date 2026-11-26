<?php

namespace Tests\Feature\Api;

use App\Models\ApiToken;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Regresi audit keamanan run-2 (9930f12): brand lock API v1, riwayat SKU To Do, IP asli di belakang proxy. */
class SecurityAuditRun2Test extends TestCase
{
    use DatabaseTruncation;

    protected function tearDown(): void
    {
        $this->truncateDatabaseTables();
        parent::tearDown();
    }

    private function user(string $username, string $role, ?string $display = null): User
    {
        return User::create([
            'username' => $username, 'display_name' => $display ?? ucfirst($username), 'role' => $role,
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    public function test_token_brand_reglow_tidak_bisa_membaca_amura_lewat_body_json(): void
    {
        $admin = $this->user('adminx', 'admin');
        [, $plain] = ApiToken::issue($admin, 'Reglow only', [ApiToken::SCOPE_ALL_READ], 'reglow');

        // Brand di body JSON pada GET: dulu lolos karena middleware hanya membaca query string.
        $this->withToken($plain)->json('GET', '/api/v1/orders', ['brand' => 'amura'])->assertStatus(403);
        $this->withToken($plain)->json('GET', '/api/v1/customers', ['brand' => 'amura'])->assertStatus(403);
        $this->withToken($plain)->json('GET', '/api/v1/kpi/mom-runrate', ['brand' => 'amura'])->assertStatus(403);
        $this->withToken($plain)->json('GET', '/api/v1/stock/snapshot', ['brand' => 'amura'])->assertStatus(403);

        // Brand sendiri dan tanpa brand tetap boleh.
        $this->withToken($plain)->json('GET', '/api/v1/orders', ['brand' => 'reglow'])->assertOk();
        $this->withToken($plain)->getJson('/api/v1/orders')->assertOk()->assertJsonPath('brand', 'reglow');
    }

    public function test_riwayat_sku_todo_hanya_dari_order_milik_cs_sendiri(): void
    {
        $nurul = $this->user('nurul', 'cs', 'Nurul Khadijah');
        $this->user('agita', 'cs', 'Agita');
        $c = DB::table('customers')->insertGetId(['customer_name' => 'Ani', 'customer_phone' => '081234', 'brand' => 'amura', 'created_by' => $nurul->id]);
        DB::table('orders')->insert([
            ['order_id' => 'N1', 'customer_id' => $c, 'brand' => 'amura', 'order_at' => '2026-10-01 10:00:00+07', 'product_summary' => '1 SKU-MILIK-NURUL', 'cs_retention_name' => 'Nurul Khadijah'],
            ['order_id' => 'G1', 'customer_id' => $c, 'brand' => 'amura', 'order_at' => '2026-10-02 10:00:00+07', 'product_summary' => '1 SKU-MILIK-AGITA', 'cs_retention_name' => 'Agita'],
        ]);

        $id = $this->actingAs($nurul)->postJson('/api/todos', [
            'title' => 'Blast', 'description' => null, 'deadline' => '2026-11-30', 'priority' => 'tinggi',
            'brand' => 'amura', 'source_segment' => null, 'customer_ids' => [$c],
        ])->assertCreated()->json('id');

        $this->assertSame('SKU-MILIK-NURUL', $this->getJson("/api/todos/{$id}/customers")->assertOk()->json('rows.0.product_history'));
    }

    public function test_ip_asli_dibaca_dari_proxy_lokal_dan_header_palsu_dari_luar_diabaikan(): void
    {
        $admin = $this->user('adminy', 'admin');
        [, $plain] = ApiToken::issue($admin, 'Allowlist', [ApiToken::SCOPE_ALL_READ], null, 60, null, ['203.0.113.9']);

        // Lewat Caddy/tunnel di server yang sama: IP asli diambil dari X-Forwarded-For.
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1', 'HTTP_X_FORWARDED_FOR' => '203.0.113.9'])
            ->withToken($plain)->getJson('/api/v1/me')->assertOk();

        // Klien langsung dari luar memalsukan header: tetap memakai IP koneksinya.
        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.7', 'HTTP_X_FORWARDED_FOR' => '203.0.113.9'])
            ->withToken($plain)->getJson('/api/v1/me')->assertStatus(403);
    }
}
