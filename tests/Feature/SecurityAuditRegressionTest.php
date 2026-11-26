<?php

namespace Tests\Feature;

use App\Everpro\EverproCrypto;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class SecurityAuditRegressionTest extends TestCase
{
    use RefreshDatabase;

    private function makeCs(string $username, string $displayName, ?string $brandScope = 'amura'): User
    {
        return User::create([
            'username' => $username,
            'display_name' => $displayName,
            'role' => 'cs',
            'brand_scope' => $brandScope,
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => true,
            'must_change_password' => false,
        ]);
    }

    private function makeAdmin(string $username = 'lead_sec'): User
    {
        return User::create([
            'username' => $username,
            'display_name' => 'Lead Sec',
            'role' => 'admin',
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => true,
            'must_change_password' => false,
        ]);
    }

    public function test_todo_import_menolak_pengambilalihan_pelanggan_cs_atau_brand_lain(): void
    {
        $csAmura = $this->makeCs('cs_amura', 'CS Amura', 'amura');
        $csReglow = $this->makeCs('cs_reglow', 'CS Reglow', 'reglow');
        $csAmura2 = $this->makeCs('cs_amura2', 'CS Amura Dua', 'amura');

        $victimCrossBrand = DB::table('customers')->insertGetId([
            'customer_name' => 'Korban Reglow',
            'customer_phone' => '081299990001',
            'brand' => 'reglow',
            'created_by' => $csReglow->id,
        ]);
        $victimOtherCsSameBrand = DB::table('customers')->insertGetId([
            'customer_name' => 'Korban CS Lain',
            'customer_phone' => '081299990002',
            'brand' => 'amura',
        ]);
        DB::table('orders')->insert([
            'order_id' => 'ORD-VIC-2',
            'reference_no' => 'REF-VIC-2',
            'customer_id' => $victimOtherCsSameBrand,
            'brand' => 'amura',
            'order_at' => '2026-08-10 10:00:00+07',
            'cs_retention_name' => 'CS Amura Dua',
        ]);

        $this->actingAs($csAmura);

        $this->postJson('/api/todos/import', [
            'export_id' => 'exp-hijack-1',
            'title' => 'Coba Hijack Reglow',
            'description' => null,
            'deadline' => '2026-08-30',
            'priority' => 'tinggi',
            'brand' => 'amura',
            'customers' => [['customer_name' => 'X', 'customer_phone' => '+6281299990001']],
        ])->assertStatus(422);

        $this->postJson('/api/todos/import', [
            'export_id' => 'exp-hijack-2',
            'title' => 'Coba Hijack CS Lain',
            'description' => null,
            'deadline' => '2026-08-30',
            'priority' => 'tinggi',
            'brand' => 'amura',
            'customers' => [['customer_name' => 'Y', 'customer_phone' => '081299990002']],
        ])->assertStatus(422);

        // Pastikan CS penyerang tetap tidak punya akses ke kedua korban.
        $this->getJson("/api/customers/{$victimCrossBrand}")->assertNotFound();
        $this->getJson("/api/customers/{$victimOtherCsSameBrand}")->assertNotFound();
        $this->assertNotNull($csAmura2->id);
    }

    public function test_brand_scope_dan_pos_lintas_brand_ditolak_403(): void
    {
        $csAmura = $this->makeCs('cs_pos_amura', 'CS Pos Amura', 'amura');
        $reglowProduct = DB::table('products')->insertGetId([
            'brand' => 'reglow',
            'name' => 'Reglow Night Cream',
            'end_user_price' => 120000,
            'is_active' => true,
        ]);
        $reglowBundle = DB::table('bundles')->insertGetId([
            'brand' => 'reglow',
            'name' => 'Reglow Paket',
            'total_price' => 200000,
            'is_active' => true,
        ]);
        DB::table('customer_cltv')->insert([
            'customer_id' => 9991,
            'brand' => 'reglow',
            'as_of' => '2026-08-20 23:59:59',
            'first_order_at' => '2026-07-01 10:00:00+07',
            'last_order_at' => '2026-08-01 10:00:00+07',
            'status' => 'aktif',
            'purchase_count' => 2,
            'cltv_to_date' => 300000,
            'first_order_value' => 150000,
            'days_since_last' => 19,
        ]);

        $this->actingAs($csAmura);

        $this->getJson('/api/cltv-lists/count?brand=reglow')->assertStatus(403);
        $this->postJson('/api/customers', [
            'customer_name' => 'Salah Brand',
            'customer_phone' => '081377770001',
            'brand' => 'reglow',
        ])->assertStatus(403);

        $this->getJson('/api/pos/catalog?brand=reglow')->assertStatus(403);
        $this->postJson('/api/pos/products', ['brand' => 'reglow', 'name' => 'Suntik'])->assertStatus(403);
        $this->postJson('/api/pos/catalog/import', [
            'products' => [['brand' => 'reglow', 'rows' => [['name' => 'Suntik', 'display_price' => 10]]]],
            'bundles' => [],
        ])->assertStatus(403);
        $this->deleteJson("/api/pos/products/{$reglowProduct}")->assertStatus(403);
        $this->deleteJson("/api/pos/bundles/{$reglowBundle}")->assertStatus(403);

        $this->assertTrue((bool) DB::table('products')->find($reglowProduct)->is_active);
        $this->assertTrue((bool) DB::table('bundles')->find($reglowBundle)->is_active);
    }

    public function test_by_phone_detail_customer_dan_winback_terisolasi_antar_cs(): void
    {
        $cs1 = $this->makeCs('cs_satu', 'CS Satu', 'amura');
        $cs2 = $this->makeCs('cs_dua', 'CS Dua', 'amura');

        $onlyCs2 = DB::table('customers')->insertGetId([
            'customer_name' => 'Rahasia CS Dua',
            'customer_phone' => '081388880002',
            'brand' => 'amura',
            'created_by' => $cs2->id,
        ]);

        $shared = DB::table('customers')->insertGetId([
            'customer_name' => 'Pelanggan Bersama',
            'customer_phone' => '081388880003',
            'brand' => 'amura',
        ]);
        $orderCs1 = DB::table('orders')->insertGetId([
            'order_id' => 'SH-1',
            'reference_no' => 'SH-1',
            'customer_id' => $shared,
            'brand' => 'amura',
            'total' => 100000,
            'order_at' => now('Asia/Jakarta')->subDays(20)->toDateTimeString().'+07',
            'cs_retention_name' => 'CS Satu',
        ]);
        $orderCs2Old = DB::table('orders')->insertGetId([
            'order_id' => 'SH-2',
            'reference_no' => 'SH-2',
            'customer_id' => $shared,
            'brand' => 'amura',
            'total' => 250000,
            'order_at' => now('Asia/Jakarta')->subDays(120)->toDateTimeString().'+07',
            'cs_retention_name' => 'CS Dua',
        ]);
        DB::table('daily_tracker')->insert([
            'user_id' => $cs2->id,
            'cs_name' => 'CS Dua',
            'track_date' => '2026-08-15',
            'customer_id' => $shared,
            'customer_name' => 'Pelanggan Bersama',
            'channel' => 'organic_wa',
            'status' => 'konsultasi',
            'note' => 'CATATAN_PRIVAT_CS_DUA',
            'created_at' => '2026-08-15 11:00:00+07',
        ]);

        $this->actingAs($cs1);

        // by-phone tidak membocorkan pelanggan milik CS lain.
        $this->getJson('/api/customers/by-phone?phone=081388880002')
            ->assertOk()
            ->assertJsonPath('customer', null);

        // show hanya menampilkan order dan tracker milik CS Satu sendiri.
        $detail = $this->getJson("/api/customers/{$shared}")->assertOk();
        $this->assertSame(['SH-1'], array_column($detail->json('orders'), 'order_id'));
        $this->assertStringNotContainsString('CATATAN_PRIVAT_CS_DUA', json_encode($detail->json('contactHistory')));

        // winback menolak last_order_id milik CS Dua meskipun customer_id dibagi bersama.
        $this->postJson('/api/winback/skip', [
            'keys' => [['customer_id' => $shared, 'last_order_id' => $orderCs2Old]],
            'reason' => 'coba timpa milik CS2',
        ])->assertNotFound();

        $this->postJson('/api/winback/done', [
            'keys' => [['customer_id' => $shared, 'last_order_id' => $orderCs1]],
            'channel' => 'organic_wa',
            'status' => 'konsultasi',
            'note' => 'milik sendiri ok',
        ])->assertOk();

        $this->assertNotNull($onlyCs2);
    }

    public function test_sync_status_menyembunyikan_raw_error_untuk_cs_tapi_tampil_untuk_admin(): void
    {
        DB::table('sync_runs')->insert([
            'brand' => 'amura',
            'layer' => 'hourly',
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-02',
            'status' => 'failed',
            'rows_fetched' => 0,
            'rows_upserted' => 0,
            'error' => 'SQLSTATE[23505]: Unique violation DETAIL: Key (customer_phone)=(081299998888)',
            'started_at' => '2026-08-02 09:00:00',
            'finished_at' => '2026-08-02 09:00:02',
        ]);

        $cs = $this->makeCs('cs_sync', 'CS Sync', 'amura');
        $admin = $this->makeAdmin('admin_sync');

        $csRes = $this->actingAs($cs)->getJson('/api/sync/status')->assertOk();
        $this->assertSame('Sinkronisasi gagal', $csRes->json('runs.0.error'));
        $this->assertStringNotContainsString('081299998888', $csRes->getContent());

        $this->flushSession();
        $adminRes = $this->actingAs($admin)->getJson('/api/sync/status')->assertOk();
        $this->assertStringContainsString('SQLSTATE', $adminRes->json('runs.0.error'));
    }

    public function test_config_menolak_kunci_sistem_dan_dashboard_cltv_tahan_nilai_rusak(): void
    {
        $admin = $this->makeAdmin('admin_cfg');
        $cs = $this->makeCs('cs_cltv', 'CS Cltv', 'amura');

        $this->actingAs($admin);
        $this->putJson('/api/config/cltv_as_of', ['value' => 'bukan-tanggal'])->assertStatus(422);
        $this->putJson('/api/config/kirimdev_sync_last:amura', ['value' => '{}'])->assertStatus(422);
        $this->putJson('/api/config/report_weekly_target:amura:finance:2026-08', [
            'value' => '{"omzet":700000000,"aov":250000}',
        ])->assertOk();

        // Walau baris rusak sudah telanjur ada di DB, endpoint CS tidak boleh 500.
        DB::table('app_config')->upsert([['key' => 'cltv_as_of', 'value' => 'rusak-parah']], ['key'], ['value']);

        $this->flushSession();
        $this->actingAs($cs)
            ->getJson('/api/cs/dashboard/cltv?brand=amura')
            ->assertOk()
            ->assertJsonPath('quality.as_of', null);
    }

    public function test_everpro_rate_limit_per_ip_tidak_memblokir_ip_server_everpro(): void
    {
        config([
            'services.everpro.amura.callback_key' => 'kunci-everpro-uji',
            'services.everpro.amura.encryption_key' => 'enkripsi-everpro-uji',
        ]);

        // Penyerang dari IP 203.0.113.99 mengirim 61 signature palsu -> kena 429 di percobaan ke-61.
        for ($i = 0; $i < 60; $i++) {
            $this->call('POST', '/api/everpro/callback/amura', [], [], [], [
                'REMOTE_ADDR' => '203.0.113.99',
                'HTTP_X_EVERPRO_SIGNATURE' => 'salah',
            ], '{"id":"x"}')->assertStatus(401);
        }
        $this->call('POST', '/api/everpro/callback/amura', [], [], [], [
            'REMOTE_ADDR' => '203.0.113.99',
            'HTTP_X_EVERPRO_SIGNATURE' => 'salah',
        ], '{"id":"x"}')->assertStatus(429);

        // Server sah Everpro dari IP berbeda tetap diterima 200 OK.
        $validBody = json_encode(['id' => 'cb-sah-1', 'event' => 'inbound_message']);
        $sig = EverproCrypto::sign($validBody, 'kunci-everpro-uji');
        $this->call('POST', '/api/everpro/callback/amura', [], [], [], [
            'REMOTE_ADDR' => '198.51.100.10',
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_EVERPRO_SIGNATURE' => $sig,
        ], $validBody)->assertOk();
    }

    public function test_lead_query_menolak_penyelundupan_titik_koma_lewat_dollar_quote(): void
    {
        $admin = $this->makeAdmin('admin_sql');

        $this->actingAs($admin)
            ->postJson('/api/lead/query', [
                'sql' => "SELECT \$\$'\$\$; COMMIT; SET statement_timeout = 0; SELECT \$\$'\$\$",
                'params' => [],
            ])->assertStatus(422);
    }
}
