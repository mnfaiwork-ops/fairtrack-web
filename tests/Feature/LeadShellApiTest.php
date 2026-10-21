<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Endpoint pendukung shell Lead di web (Task 2.0): workspace aktif per user + angka layar login. */
class LeadShellApiTest extends TestCase
{
    use RefreshDatabase;

    private function user(string $role = 'admin', string $username = 'lead'): User
    {
        return User::create([
            'username' => $username, 'role' => $role, 'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    public function test_preferensi_kosong_lalu_disimpan_per_user(): void
    {
        $a = $this->user('admin', 'lead');
        $b = $this->user('owner', 'fai');

        $this->actingAs($a)->getJson('/api/me/preferences/active_brand')->assertOk()->assertJsonPath('value', null);
        $this->actingAs($a)->putJson('/api/me/preferences/active_brand', ['value' => 'reglow'])->assertOk();
        $this->actingAs($a)->getJson('/api/me/preferences/active_brand')->assertJsonPath('value', 'reglow');
        $this->actingAs($a)->putJson('/api/me/preferences/active_brand', ['value' => 'amura'])->assertOk();

        $this->assertSame(1, DB::table('user_preferences')->where('user_id', $a->id)->count());
        $this->actingAs($b)->getJson('/api/me/preferences/active_brand')->assertJsonPath('value', null);
    }

    public function test_kunci_preferensi_dibatasi(): void
    {
        $this->actingAs($this->user())->putJson('/api/me/preferences/apa_saja', ['value' => 'x'])->assertNotFound();
    }

    public function test_nilai_workspace_divalidasi(): void
    {
        $this->actingAs($this->user())->putJson('/api/me/preferences/active_brand', ['value' => 'lain'])->assertUnprocessable();
    }

    public function test_preferensi_butuh_login(): void
    {
        $this->getJson('/api/me/preferences/active_brand')->assertUnauthorized();
    }

    public function test_angka_layar_login_hanya_setelah_login(): void
    {
        DB::table('customers')->insert([['customer_phone' => '1'], ['customer_phone' => '2']]);
        DB::table('orders')->insert([
            ['order_id' => 'A', 'cs_retention_name' => 'Nurul', 'order_at' => now()->subMonth()],
            ['order_id' => 'B', 'cs_retention_name' => 'Siti', 'order_at' => now()->subMonths(13)],
            ['order_id' => 'C', 'cs_retention_name' => ' ', 'order_at' => now()],
        ]);

        $this->getJson('/api/lead/login-stats')->assertUnauthorized();
        $this->actingAs($this->user())->getJson('/api/lead/login-stats')
            ->assertOk()
            ->assertJson(['orders' => 3, 'customers' => 2, 'cs_count' => 1]);
    }

    public function test_badge_sidebar_per_brand(): void
    {
        $amura = DB::table('orders')->insertGetId(['order_id' => 'A', 'brand' => 'amura']);
        $reglow = DB::table('orders')->insertGetId(['order_id' => 'R', 'brand' => 'reglow']);
        DB::table('return_alerts')->insert([
            ['order_id' => $amura, 'category' => 'problem', 'is_handled' => false],
            ['order_id' => $amura, 'category' => 'returned', 'is_handled' => true],
            ['order_id' => $reglow, 'category' => 'problem', 'is_handled' => false],
        ]);
        DB::table('duplicate_detections')->insert([
            ['brand' => 'amura', 'is_dismissed' => false, 'match_criteria' => 'phone'],
            ['brand' => 'amura', 'is_dismissed' => true, 'match_criteria' => 'phone'],
            ['brand' => 'amura', 'is_dismissed' => false, 'match_criteria' => 'different_cs_new'],
            ['brand' => 'reglow', 'is_dismissed' => false, 'match_criteria' => 'phone'],
        ]);
        DB::table('customers')->insert([['brand' => null], ['brand' => 'amura']]);

        $this->actingAs($this->user())->getJson('/api/lead/shell-counts?brand=amura')
            ->assertOk()
            ->assertJson(['duplicates' => 1, 'return_alerts' => 1, 'unassigned' => 1]);
    }

    public function test_config_baca_tulis_khusus_admin(): void
    {
        $admin = $this->user();
        $this->actingAs($admin)->getJson('/api/config/gmv_basis')->assertOk()->assertJsonPath('value', null);
        $this->actingAs($admin)->putJson('/api/config/gmv_basis', ['value' => 'finance'])->assertOk();
        $this->actingAs($admin)->getJson('/api/config/gmv_basis')->assertJsonPath('value', 'finance');
        $this->assertSame('finance', DB::table('app_config')->where('key', 'gmv_basis')->value('value'));
    }

    public function test_config_tidak_untuk_cs(): void
    {
        $this->actingAs($this->user('cs', 'nurul'))->getJson('/api/config/gmv_basis')->assertForbidden();
    }
}
