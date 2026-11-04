<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class LeadWriteApiTest extends TestCase
{
    use RefreshDatabase;

    private function user(string $role = 'admin'): User
    {
        return User::create(['username' => $role.'1', 'role' => $role, 'password_hash' => Hash::make('rahasia123'), 'is_active' => true]);
    }

    public function test_cs_tidak_boleh_menulis_data_lead(): void
    {
        $this->actingAs($this->user('cs'));

        $this->postJson('/api/lead/everpro/batches', ['filename' => 'a.csv'])->assertForbidden();
        $this->postJson('/api/lead/stock-imports', [])->assertForbidden();
        $this->deleteJson('/api/lead/broadcast-lists/1')->assertForbidden();
    }

    public function test_import_everpro_mencocokkan_hp_dan_baris_kembar_diabaikan(): void
    {
        $customer = DB::table('customers')->insertGetId(['customer_name' => 'Ani', 'customer_phone' => '081234']);
        $this->actingAs($this->user());
        $batch = $this->postJson('/api/lead/everpro/batches', ['filename' => 'a.csv'])->assertCreated()->json('id');
        $rows = [
            ['broadcast' => 'B', 'from' => '1', 'to' => '6281234', 'status' => 'read', 'reason' => null, 'created_at_wib' => '2026-11-01 08:00:00'],
            ['broadcast' => 'B', 'from' => '1', 'to' => '6289999', 'status' => 'failed', 'reason' => 'x', 'created_at_wib' => '2026-11-01 08:00:00'],
        ];

        $this->postJson("/api/lead/everpro/batches/{$batch}/rows", ['rows' => $rows])->assertOk()->assertJson(['matched' => 1, 'unmatched' => 1]);
        $this->postJson("/api/lead/everpro/batches/{$batch}/rows", ['rows' => $rows])->assertOk();
        $this->postJson("/api/lead/everpro/batches/{$batch}/finish", ['total' => 2])->assertOk();

        $this->assertSame(2, DB::table('everpro_blasts')->count());
        $this->assertSame($customer, DB::table('everpro_blasts')->where('to_number', '6281234')->value('customer_id'));
        $this->assertSame('success', DB::table('import_batches')->find($batch)->status);

        $this->deleteJson("/api/lead/everpro/batches/{$batch}")->assertNoContent();
        $this->assertSame(0, DB::table('everpro_blasts')->count());
    }

    public function test_simpan_ulang_daftar_broadcast_mengganti_anggota(): void
    {
        $this->actingAs($this->user());
        $body = ['brand' => 'amura', 'name' => 'L', 'cs_name' => 'Tia', 'date' => '2026-11-01', 'channel' => 'everpro', 'source' => 'file', 'filename' => 'l.csv'];

        $first = $this->postJson('/api/lead/broadcast-lists', [...$body, 'members' => [['phone' => '1', 'name' => 'A'], ['phone' => '2', 'name' => 'B']]])->assertOk();
        $second = $this->postJson('/api/lead/broadcast-lists', [...$body, 'members' => [['phone' => '3', 'name' => 'C']]])->assertOk();

        $this->assertFalse($first->json('replaced'));
        $this->assertTrue($second->json('replaced'));
        $this->assertSame(['3'], DB::table('broadcast_list_members')->where('list_id', $first->json('id'))->pluck('phone')->all());
        $this->assertSame(1, DB::table('broadcast_lists')->value('phone_count'));
    }

    public function test_snapshot_stok_tersimpan_dan_terhapus_bersama(): void
    {
        $this->actingAs($this->user());
        $id = $this->postJson('/api/lead/stock-imports', [
            'brand' => 'amura', 'filename' => 's.xlsx', 'snapshot_date' => '2026-11-04', 'ignored_count' => 1,
            'rows' => [['sku' => 'AM-1', 'productName' => 'P', 'variationLabel' => null, 'variationValue' => null, 'warehouse' => 'W', 'available' => 5, 'onOrder' => 1, 'reserved' => 0, 'total' => 6]],
        ])->assertCreated()->json('id');

        $this->assertSame(1, DB::table('stock_imports')->find($id)->sku_count);
        $this->assertSame(5, DB::table('stock_snapshots')->where('snapshot_id', $id)->value('available'));

        $this->deleteJson("/api/lead/stock-imports/{$id}")->assertNoContent();
        $this->assertSame(0, DB::table('stock_snapshots')->count());
    }

    public function test_segmen_dan_riwayat_export(): void
    {
        $this->actingAs($this->user());

        $id = $this->postJson('/api/lead/segments', ['name' => 'S', 'description' => null, 'conditions_json' => '[]', 'brand' => 'amura'])->assertCreated()->json('id');
        $this->postJson("/api/lead/segments/{$id}/touch")->assertOk();
        $this->postJson('/api/lead/blast-exports', ['filename' => 'a.csv', 'segment_name' => 'S', 'brand' => 'amura', 'customer_count' => 3])->assertNoContent();
        $this->assertSame(1, DB::table('blast_list_exports')->count());
        $this->deleteJson("/api/lead/segments/{$id}")->assertNoContent();
        $this->assertSame(0, DB::table('saved_segments')->count());
    }
}
