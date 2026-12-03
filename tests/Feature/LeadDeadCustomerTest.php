<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class LeadDeadCustomerTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $username, string $role, ?string $brand = null): User
    {
        return User::create([
            'username' => $username,
            'display_name' => ucfirst($username),
            'role' => $role,
            'brand' => $brand,
            'password_hash' => Hash::make('Secret123!'),
            'is_active' => true,
        ]);
    }

    public function test_shell_counts_melaporkan_jumlah_dead_customer_belum_ditindak_per_brand(): void
    {
        $admin = $this->makeUser('lead_dc', 'admin');

        $c1 = DB::table('customers')->insertGetId([
            'customer_name' => 'Ani Amura',
            'customer_phone' => '628111000111',
            'brand' => 'amura',
        ]);
        $c2 = DB::table('customers')->insertGetId([
            'customer_name' => 'Budi Amura',
            'customer_phone' => '628111000222',
            'brand' => 'amura',
        ]);
        $c3 = DB::table('customers')->insertGetId([
            'customer_name' => 'Citra Reglow',
            'customer_phone' => '628111000333',
            'brand' => 'reglow',
        ]);

        DB::table('dead_customers')->insert([
            ['customer_id' => $c1, 'category' => 'pindah_brand', 'status' => 'belum_ditindak', 'flagged_by' => 'Nadia'],
            ['customer_id' => $c2, 'category' => 'produk_nggak_cocok', 'status' => 'terselamatkan', 'flagged_by' => 'Nadia'],
            ['customer_id' => $c3, 'category' => 'nggak_ada_respon', 'status' => 'belum_ditindak', 'flagged_by' => 'Rina'],
        ]);

        $this->actingAs($admin)
            ->getJson('/api/lead/shell-counts?brand=amura')
            ->assertOk()
            ->assertJsonPath('dead_customers', 1);

        $this->actingAs($admin)
            ->getJson('/api/lead/shell-counts?brand=reglow')
            ->assertOk()
            ->assertJsonPath('dead_customers', 1);
    }

    public function test_cs_ditolak_di_endpoint_lead_dead_customer(): void
    {
        $cs = $this->makeUser('cs_dc', 'cs', 'amura');
        $cid = DB::table('customers')->insertGetId([
            'customer_name' => 'Dewi',
            'customer_phone' => '6281222333444',
            'brand' => 'amura',
        ]);
        $deadId = DB::table('dead_customers')->insertGetId([
            'customer_id' => $cid,
            'category' => 'purging_parah',
            'status' => 'belum_ditindak',
            'flagged_by' => 'Nadia',
        ]);

        $this->actingAs($cs)
            ->putJson("/api/lead/dead-customers/{$deadId}/status", ['status' => 'terselamatkan'])
            ->assertForbidden();
        $this->actingAs($cs)
            ->deleteJson("/api/lead/dead-customers/{$deadId}")
            ->assertForbidden();
    }

    public function test_lead_bisa_ubah_status_catatan_dan_cabut_tanda_dead_customer(): void
    {
        $admin = $this->makeUser('lead_dc2', 'admin');

        $cid = DB::table('customers')->insertGetId([
            'customer_name' => 'Dewi',
            'customer_phone' => '6281222333444',
            'brand' => 'amura',
        ]);
        $deadId = DB::table('dead_customers')->insertGetId([
            'customer_id' => $cid,
            'category' => 'purging_parah',
            'status' => 'belum_ditindak',
            'flagged_by' => 'Nadia',
        ]);

        // Admin/Lead bisa update status + catatan
        $this->actingAs($admin)
            ->putJson("/api/lead/dead-customers/{$deadId}/status", [
                'status' => 'terselamatkan',
                'note' => 'Sudah konsultasi ulang, lanjut pakai gentle cleanser.',
            ])
            ->assertOk()
            ->assertJsonPath('status', 'terselamatkan');

        $row = DB::table('dead_customers')->where('id', $deadId)->first();
        $this->assertSame('terselamatkan', $row->status);
        $this->assertSame('Sudah konsultasi ulang, lanjut pakai gentle cleanser.', $row->note);
        $this->assertSame($admin->id, (int) $row->updated_by);
        $this->assertNotNull($row->resolved_at);

        // Admin/Lead bisa cabut tanda
        $this->actingAs($admin)
            ->deleteJson("/api/lead/dead-customers/{$deadId}")
            ->assertOk()
            ->assertJsonPath('deleted', $deadId);

        $this->assertDatabaseMissing('dead_customers', ['id' => $deadId]);
    }
}
