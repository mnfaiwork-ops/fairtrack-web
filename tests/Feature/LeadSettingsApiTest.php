<?php

namespace Tests\Feature;

use App\Console\Commands\DerivedRunRequested;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class LeadSettingsApiTest extends TestCase
{
    use RefreshDatabase;

    private function user(string $role = 'admin'): User
    {
        return User::create(['username' => $role.'1', 'role' => $role, 'password_hash' => Hash::make('rahasia123'), 'is_active' => true, 'must_change_password' => false]);
    }

    private function customer(?string $brand): int
    {
        return DB::table('customers')->insertGetId(['customer_phone' => uniqid('62'), 'customer_name' => 'A', 'brand' => $brand]);
    }

    private function order(int $customerId, ?string $brand): int
    {
        return DB::table('orders')->insertGetId([
            'customer_id' => $customerId, 'brand' => $brand, 'order_id' => uniqid(), 'reference_no' => uniqid(),
            'order_at' => now(), 'status_order' => 'paid', 'status_fulfillment' => 'complete',
        ]);
    }

    public function test_cs_tidak_boleh_menulis_pengaturan(): void
    {
        $this->actingAs($this->user('cs'));

        $this->putJson('/api/lead/sku-prices', [])->assertForbidden();
        $this->postJson('/api/lead/cs-new-mappings', [])->assertForbidden();
        $this->postJson('/api/lead/derived/run', ['parts' => ['rfm']])->assertForbidden();
        $this->deleteJson('/api/lead/unassigned')->assertForbidden();
    }

    public function test_harga_sku_upsert_gift_jadi_nol_dan_hapus(): void
    {
        $this->actingAs($this->user());
        $body = ['brand' => 'amura', 'sku' => ' AM-1 ', 'product_name' => 'Serum', 'price' => 100000, 'is_gift' => false];

        $this->putJson('/api/lead/sku-prices', $body)->assertOk();
        $this->putJson('/api/lead/sku-prices', [...$body, 'is_gift' => true])->assertOk();

        $row = DB::table('sku_prices')->where('sku', 'AM-1')->sole();
        $this->assertSame(0.0, (float) $row->end_user_price);
        $this->assertTrue((bool) $row->is_gift);

        $this->deleteJson("/api/lead/sku-prices/{$row->id}")->assertOk();
        $this->assertSame(0, DB::table('sku_prices')->count());
    }

    public function test_mapping_memindahkan_pasangan_aktif_kecuali_placeholder(): void
    {
        $this->actingAs($this->user());

        $this->postJson('/api/lead/cs-new-mappings', ['cs_new_name' => 'Rina', 'cs_retention_name' => 'Dilla', 'brand' => 'amura'])->assertCreated();
        $this->postJson('/api/lead/cs-new-mappings', ['cs_new_name' => 'Rina', 'cs_retention_name' => 'Gita', 'brand' => 'amura'])->assertCreated();
        foreach (['Indah', 'Putri'] as $retention) {
            $this->postJson('/api/lead/cs-new-mappings', ['cs_new_name' => '(belum ada CS New)', 'cs_retention_name' => $retention, 'brand' => 'amura'])->assertCreated();
        }

        $active = DB::table('cs_new_mappings')->where('is_active', true)->where('cs_new_name', 'Rina')->pluck('cs_retention_name')->all();
        $this->assertSame(['Gita'], $active);
        $this->assertSame(2, DB::table('cs_new_mappings')->where('is_active', true)->where('cs_new_name', '(belum ada CS New)')->count());
    }

    public function test_target_null_menghapus_dan_bulan_divalidasi(): void
    {
        $this->actingAs($this->user());
        $key = ['brand' => 'reglow', 'month' => '2026-11'];

        $this->putJson('/api/lead/gmv-targets', [...$key, 'amount' => 5000])->assertOk();
        $this->putJson('/api/lead/gmv-targets', [...$key, 'amount' => 7000])->assertOk();
        $this->assertSame(7000.0, (float) DB::table('gmv_targets')->where($key)->value('amount'));
        $this->putJson('/api/lead/gmv-targets', [...$key, 'amount' => null])->assertOk();
        $this->assertSame(0, DB::table('gmv_targets')->count());

        $this->putJson('/api/lead/cs-targets', [...$key, 'month' => 'Nov', 'cs_name' => 'Dilla', 'amount' => 1])->assertUnprocessable();
        $this->putJson('/api/lead/cs-targets', [...$key, 'cs_name' => 'Dilla', 'amount' => 900])->assertOk();
        $this->assertSame(900.0, (float) DB::table('cs_targets')->where('cs_name', 'Dilla')->value('amount'));
    }

    public function test_kategori_broadcast_dan_tutup_duplikasi(): void
    {
        $this->actingAs($this->user());

        $this->putJson('/api/lead/broadcast-categories', ['broadcast_name' => 'B1', 'category' => 'utility'])->assertOk();
        $this->putJson('/api/lead/broadcast-categories', ['broadcast_name' => 'B1', 'category' => 'otp'])->assertOk();
        $this->assertSame('otp', DB::table('everpro_broadcast_categories')->value('category'));
        $this->putJson('/api/lead/broadcast-categories', ['broadcast_name' => 'B1', 'category' => null])->assertOk();
        $this->assertSame(0, DB::table('everpro_broadcast_categories')->count());

        $id = DB::table('duplicate_detections')->insertGetId(['match_criteria' => 'phone', 'brand' => 'amura']);
        $this->putJson("/api/lead/duplicate-detections/{$id}/close", ['reason' => 'Bukan duplikat'])->assertOk();
        $row = DB::table('duplicate_detections')->where('id', $id)->first();
        $this->assertTrue((bool) $row->is_dismissed);
        $this->assertSame('Bukan duplikat', $row->dismiss_reason);
        $this->assertNotNull($row->dismissed_at);
        $this->putJson('/api/lead/duplicate-detections/999999/close', ['reason' => 'x'])->assertNotFound();
    }

    public function test_assign_dan_backfill_brand_meminta_hitung_ulang(): void
    {
        $this->actingAs($this->user());
        $manual = $this->customer(null);
        $order = $this->order($manual, null);
        $other = $this->customer('reglow');
        $otherOrder = $this->order($other, 'reglow');

        $this->postJson('/api/lead/unassigned/assign', ['customer_ids' => [$manual], 'brand' => 'amura'])->assertOk();
        $this->assertSame('amura', DB::table('customers')->where('id', $manual)->value('brand'));
        $this->assertSame('amura', DB::table('orders')->where('id', $order)->value('brand'));
        $this->assertSame(['cltv', 'btyd'], DerivedRunRequested::status()['pending']);

        $stale = $this->customer(null);
        $withBrand = $this->order($stale, 'reglow');
        $withoutBrand = $this->order($stale, null);
        $this->postJson('/api/lead/unassigned/backfill')->assertOk()->assertJson(['resolved' => 1]);
        $this->assertSame('reglow', DB::table('customers')->where('id', $stale)->value('brand'));
        $this->assertSame('reglow', DB::table('orders')->where('id', $withoutBrand)->value('brand'));
        $this->assertSame('reglow', DB::table('orders')->where('id', $otherOrder)->value('brand'));
        $this->assertNotNull($withBrand);
    }

    public function test_hapus_belum_ter_assign_tidak_menyentuh_yang_lain(): void
    {
        $orphan = $this->customer(null);
        $this->order($orphan, null);
        $kept = $this->customer('amura');
        $this->order($kept, 'amura');

        $this->actingAs($this->user('owner'));
        $this->deleteJson('/api/lead/unassigned')->assertOk()->assertJson(['deleted' => 1]);
        $this->assertSame([$kept], DB::table('customers')->pluck('id')->all());
        $this->assertSame(1, DB::table('orders')->count());
    }

    public function test_admin_tidak_boleh_hapus_belum_ter_assign(): void
    {
        $this->customer(null);
        $this->actingAs($this->user('admin'));

        $this->deleteJson('/api/lead/unassigned')->assertForbidden();
        $this->assertSame(1, DB::table('customers')->count());
    }

    public function test_admin_bisa_menangani_return_alert_siapa_pun(): void
    {
        $this->actingAs($this->user());
        $customer = $this->customer('amura');
        $order = $this->order($customer, 'amura');
        $id = DB::table('return_alerts')->insertGetId(['order_id' => $order, 'customer_id' => $customer, 'category' => 'problem']);

        $this->postJson("/api/return-alerts/{$id}/handle", ['note' => 'ok', 'resolution' => 'delivered'])->assertOk();

        $this->assertTrue((bool) DB::table('return_alerts')->where('id', $id)->value('is_handled'));
    }

    public function test_permintaan_hitung_ulang_digabung_dan_bagian_tidak_dikenal_ditolak(): void
    {
        $this->actingAs($this->user());

        $this->postJson('/api/lead/derived/run', ['parts' => ['hapus']])->assertUnprocessable();
        $this->postJson('/api/lead/derived/run', ['parts' => ['rfm']])->assertStatus(202);
        $this->postJson('/api/lead/derived/run', ['parts' => ['rfm', 'btyd']])->assertStatus(202)
            ->assertJson(['pending' => ['rfm', 'btyd']]);
    }

    public function test_tanpa_permintaan_perintah_tidak_menjalankan_apa_pun(): void
    {
        $this->assertSame(0, Artisan::call('fairtrack:derived-run-requested'));
        $this->assertSame([], DerivedRunRequested::status()['running']);
        $this->assertNull(DerivedRunRequested::status()['finished']);
    }
}
