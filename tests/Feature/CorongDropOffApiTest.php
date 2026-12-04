<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class CorongDropOffApiTest extends TestCase
{
    use RefreshDatabase;

    private int $nextCustomer = 1;

    private function user(string $role): User
    {
        return User::create([
            'username' => $role.'_corong', 'display_name' => ucfirst($role), 'role' => $role,
            'brand' => $role === 'cs' ? 'amura' : null, 'password_hash' => Hash::make('Secret123!'), 'is_active' => true,
        ]);
    }

    /** Satu baris funnel_gate_rows; $n baris kalau $n > 1. */
    private function row(int $gate, string $status, array $extra = [], int $n = 1): void
    {
        for ($i = 0; $i < $n; $i++) {
            $id = $this->nextCustomer++;
            DB::table('funnel_gate_rows')->insert(array_merge([
                'brand' => 'amura', 'gate' => $gate, 'customer_id' => $id, 'first_order_date' => '2026-06-10',
                'entry_order_id' => $id, 'entry_date' => '2026-06-10', 'cs' => 'Asiah', 'status' => $status,
                'target_date' => $status === 'naik' ? '2026-07-20' : null, 'target_value' => $status === 'naik' ? 200000 : null,
                'onboarding_state' => $gate === 1 ? 'dijalankan' : null, 'has_followup' => false,
                'as_of' => '2026-12-04', 'computed_at' => '2026-12-04 02:00:00+07',
            ], $extra));
        }
    }

    /** Ganti akun di tengah test: guard menyimpan user dari request sebelumnya. */
    private function as(User $user): static
    {
        $this->flushSession();
        Auth::forgetGuards();

        return $this->actingAs($user);
    }

    public function test_akses_hanya_owner_dan_admin(): void
    {
        $this->as($this->user('cs'))->getJson('/api/lead/corong-dropoff')->assertForbidden();
        $this->as($this->user('admin'))->getJson('/api/lead/corong-dropoff')->assertOk();
        $this->as($this->user('owner'))->getJson('/api/lead/corong-dropoff')->assertOk();
    }

    public function test_tabel_kosong_belum_dihitung(): void
    {
        $this->actingAs($this->user('admin'))->getJson('/api/lead/corong-dropoff?brand=amura')
            ->assertOk()->assertExactJson(['computed_at' => null]);
    }

    public function test_tanggal_salah_ditolak(): void
    {
        $admin = $this->user('admin');
        $this->actingAs($admin)->getJson('/api/lead/corong-dropoff?from=4-12-2026')->assertStatus(422);
        $this->actingAs($admin)->getJson('/api/lead/corong-dropoff?from=2026-12-04&to=2026-12-01')->assertStatus(422);
        $this->actingAs($admin)->getJson('/api/lead/corong-dropoff?brand=lain')->assertStatus(422);
    }

    public function test_lapisan_persen_dan_nilai(): void
    {
        $this->row(1, 'naik', [], 3);
        $this->row(1, 'drop', [], 7);
        $this->row(2, 'naik', [], 1);
        $this->row(2, 'jalan', [], 2);
        // Di luar periode: tidak ikut.
        $this->row(1, 'drop', ['first_order_date' => '2026-01-10']);

        $res = $this->actingAs($this->user('admin'))->getJson('/api/lead/corong-dropoff?brand=amura&from=2026-06-01&to=2026-06-30')->assertOk();

        $this->assertSame([10, 3, 1, 0, 0], array_column($res->json('layers'), 'customers'));
        $res->assertJsonPath('gates.0.pct', 30)
            ->assertJsonPath('gates.0.drop', 7)
            ->assertJsonPath('gates.0.value.avg_target_value', 200000)
            ->assertJsonPath('gates.0.value.resolved', 10)
            ->assertJsonPath('gates.0.timing.bins.2', 3)
            ->assertJsonPath('gates.0.timing.median', 40)
            ->assertJsonPath('gates.0.cs.0.cs', 'Asiah')
            ->assertJsonPath('at_risk_days', ['amura' => 90]);
        // Gerbang 2: 2 dari 3 masih berjalan, jadi belum bisa dinilai dan tanpa nilai.
        $res->assertJsonPath('gates.1.pct', null)->assertJsonPath('gates.1.value', null);
        $this->assertArrayNotHasKey('onboarding', $res->json('gates.1.touch'));
        $this->assertSame(10, $res->json('gates.0.touch.onboarding.rows.0.masuk'));
    }

    public function test_sku_minimal_30_customer_jelas_dan_separuh_matang(): void
    {
        $this->row(1, 'naik', ['entry_skus' => '{AM-A}'], 20);
        $this->row(1, 'drop', ['entry_skus' => '{AM-A}'], 15);
        $this->row(1, 'naik', ['entry_skus' => '{AM-B}'], 5);
        $this->row(1, 'drop', ['entry_skus' => '{AM-B}'], 30);
        // AM-C: 30 jelas tapi 40 masih berjalan (mirip AM-TS-20 yang baru dijual).
        $this->row(1, 'naik', ['entry_skus' => '{AM-C}'], 30);
        $this->row(1, 'jalan', ['entry_skus' => '{AM-C}'], 40);
        $this->row(1, 'drop', ['entry_skus' => '{AM-D}'], 10);

        $res = $this->actingAs($this->user('admin'))->getJson('/api/lead/corong-dropoff?brand=amura')->assertOk();

        $this->assertSame(['AM-A'], array_column($res->json('gates.0.sku.up'), 'sku'));
        $this->assertSame(['AM-B'], array_column($res->json('gates.0.sku.down'), 'sku'));
        // AM-C cukup besar tapi belum matang; AM-D terlalu kecil untuk disebut.
        $this->assertSame([['sku' => 'AM-C', 'customers' => 70, 'jalan' => 40]], $res->json('gates.0.sku.hidden'));
    }

    public function test_sku_per_cs_dibanding_rata_rata_gerbang(): void
    {
        $this->row(1, 'naik', ['entry_skus' => '{AM-A}', 'cs' => 'Putri'], 20);
        $this->row(1, 'drop', ['entry_skus' => '{AM-A}', 'cs' => 'Putri'], 10);
        $this->row(1, 'drop', ['entry_skus' => '{AM-A}', 'cs' => 'Asiah'], 70);

        $res = $this->actingAs($this->user('admin'))->getJson('/api/lead/corong-dropoff/sku?brand=amura&gate=1&cs=Putri')->assertOk();

        // Gerbang 20 dari 100 = 20%; AM-A milik Putri 20 dari 30.
        $res->assertJsonPath('up.0.sku', 'AM-A')->assertJsonPath('up.0.delta', 46.7)->assertJsonPath('up.0.customers', 30);
    }

    public function test_tanpa_brand_menjumlahkan_dua_brand(): void
    {
        $this->row(1, 'drop', [], 2);
        $this->row(1, 'naik', ['brand' => 'reglow'], 2);

        $res = $this->actingAs($this->user('admin'))->getJson('/api/lead/corong-dropoff')->assertOk();

        $res->assertJsonPath('gates.0.masuk', 4)->assertJsonPath('gates.0.pct', 50)
            ->assertJsonPath('at_risk_days', ['amura' => 90, 'reglow' => 120]);
    }

    public function test_tren_tanpa_filter_periode_dan_hanya_yang_lewat_90_hari(): void
    {
        $this->row(1, 'naik', ['first_order_date' => '2026-01-05', 'entry_date' => '2026-01-05', 'target_date' => '2026-02-01'], 1);
        $this->row(1, 'naik', ['first_order_date' => '2026-01-06', 'entry_date' => '2026-01-06', 'target_date' => '2026-06-01'], 1);
        $this->row(1, 'jalan', ['first_order_date' => '2026-11-01', 'entry_date' => '2026-11-01'], 1);

        $res = $this->actingAs($this->user('admin'))->getJson('/api/lead/corong-dropoff?brand=amura&from=2026-11-01')->assertOk();

        $res->assertJsonPath('gates.0.trend', [['month' => '2026-01', 'customers' => 2, 'pct' => 50]]);
    }

    public function test_drop_customers_hanya_id_drop_gerbang_itu(): void
    {
        $this->row(1, 'drop', [], 2);
        $this->row(1, 'naik', [], 1);
        $this->row(2, 'drop', [], 1);
        $admin = $this->user('admin');

        $this->actingAs($admin)->getJson('/api/lead/corong-dropoff/drop-customers?brand=amura&gate=1')
            ->assertOk()->assertExactJson(['ids' => [1, 2], 'total' => 2]);
        $this->actingAs($admin)->getJson('/api/lead/corong-dropoff/drop-customers?gate=9')->assertStatus(422);
        $this->as($this->user('cs'))->getJson('/api/lead/corong-dropoff/drop-customers?gate=1')->assertForbidden();
    }
}
