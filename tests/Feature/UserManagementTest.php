<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class UserManagementTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $username, string $role, array $attrs = []): User
    {
        return User::create(array_merge([
            'username' => $username,
            'role' => $role,
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => true,
        ], $attrs));
    }

    public function test_cs_tidak_boleh_akses_manajemen_akun(): void
    {
        $cs = $this->makeUser('siti', 'cs');

        $this->actingAs($cs)->getJson('/api/users')->assertStatus(403);
    }

    public function test_admin_membuat_akun_cs_dengan_password_sementara(): void
    {
        $admin = $this->makeUser('lead', 'admin');

        $this->actingAs($admin)->postJson('/api/users', [
            'username' => 'Rina2', 'display_name' => 'Rina', 'role' => 'cs', 'brand_scope' => 'reglow', 'password' => 'sementara1',
        ])->assertCreated()
            ->assertJsonPath('user.username', 'rina2')
            ->assertJsonPath('user.brand_scope', 'reglow')
            ->assertJsonPath('user.must_change_password', true);

        $this->getJson('/api/users')->assertOk()->assertJsonCount(2, 'users');
    }

    public function test_akun_cs_wajib_punya_brand_admin_tidak(): void
    {
        $owner = $this->makeUser('fai', 'owner');

        $this->actingAs($owner)->postJson('/api/users', [
            'username' => 'rina', 'display_name' => 'Rina', 'role' => 'cs', 'password' => 'sementara1',
        ])->assertStatus(422)->assertJsonValidationErrors('brand_scope');
        $this->postJson('/api/users', [
            'username' => 'lead2', 'role' => 'admin', 'brand_scope' => 'amura', 'password' => 'sementara1',
        ])->assertCreated()->assertJsonPath('user.brand_scope', null);
    }

    public function test_cs_terkunci_ke_brand_akunnya(): void
    {
        $cs = $this->makeUser('rina', 'cs', ['display_name' => 'Rina', 'brand_scope' => 'reglow']);

        $this->actingAs($cs)->getJson('/api/me/preferences/active_brand')->assertOk()->assertJsonPath('value', 'reglow');
        $this->putJson('/api/me/preferences/active_brand', ['value' => 'amura'])->assertStatus(422);
        $this->putJson('/api/me/preferences/active_brand', ['value' => 'reglow'])->assertOk();
        $this->getJson('/api/auth/me')->assertOk()->assertJsonPath('user.brand_scope', 'reglow');
    }

    public function test_admin_tidak_boleh_membuat_admin_atau_owner(): void
    {
        $admin = $this->makeUser('lead', 'admin');

        foreach (['admin', 'owner'] as $role) {
            $this->actingAs($admin)->postJson('/api/users', [
                'username' => "akun{$role}", 'role' => $role, 'password' => 'sementara1',
            ])->assertStatus(422)->assertJsonValidationErrors('role');
        }
    }

    public function test_owner_membuat_admin_tapi_tidak_owner(): void
    {
        $owner = $this->makeUser('fai', 'owner');

        $this->actingAs($owner)->postJson('/api/users', [
            'username' => 'lead2', 'role' => 'admin', 'password' => 'sementara1',
        ])->assertCreated();
        $this->postJson('/api/users', [
            'username' => 'owner2', 'role' => 'owner', 'password' => 'sementara1',
        ])->assertStatus(422)->assertJsonValidationErrors('role');
    }

    public function test_username_tidak_valid_atau_dobel_ditolak(): void
    {
        $admin = $this->makeUser('lead', 'admin');
        $this->makeUser('siti', 'cs');

        foreach (['si ti', 'ab', 'SITI'] as $username) {
            $this->actingAs($admin)->postJson('/api/users', [
                'username' => $username, 'role' => 'cs', 'password' => 'sementara1',
            ])->assertStatus(422)->assertJsonValidationErrors('username');
        }
    }

    public function test_admin_reset_password_cs_memutus_sesi_dan_wajib_ganti(): void
    {
        $admin = $this->makeUser('lead', 'admin');
        $cs = $this->makeUser('siti', 'cs', ['remember_token' => 'token-lama']);
        DB::table('sessions')->insert([
            'id' => 'sesi-siti', 'user_id' => $cs->id, 'payload' => '', 'last_activity' => time(),
        ]);

        $this->actingAs($admin)->postJson("/api/users/{$cs->id}/reset-password", ['password' => 'sementara2'])
            ->assertOk()
            ->assertJsonPath('user.must_change_password', true);

        $cs->refresh();
        $this->assertTrue(Hash::check('sementara2', $cs->password_hash));
        $this->assertNull($cs->remember_token);
        $this->assertSame(0, DB::table('sessions')->where('user_id', $cs->id)->count());
    }

    public function test_admin_tidak_boleh_kelola_admin_lain_atau_owner(): void
    {
        $admin = $this->makeUser('lead', 'admin');
        $admin2 = $this->makeUser('lead2', 'admin');
        $owner = $this->makeUser('fai', 'owner');

        foreach ([$admin2, $owner] as $target) {
            $this->actingAs($admin)->postJson("/api/users/{$target->id}/reset-password", ['password' => 'sementara2'])
                ->assertStatus(403);
            $this->postJson("/api/users/{$target->id}/deactivate")->assertStatus(403);
        }
    }

    public function test_tidak_boleh_menonaktifkan_diri_sendiri(): void
    {
        $owner = $this->makeUser('fai', 'owner');

        $this->actingAs($owner)->postJson("/api/users/{$owner->id}/deactivate")->assertStatus(403);
    }

    public function test_akun_dinonaktifkan_langsung_tidak_bisa_akses(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $admin = $this->makeUser('lead', 'admin');

        $this->actingAs($owner)->postJson("/api/users/{$admin->id}/deactivate")
            ->assertOk()
            ->assertJsonPath('user.is_active', false);

        $this->actingAs($admin->fresh())->getJson('/api/auth/me')->assertStatus(401);

        $this->actingAs($owner)->postJson("/api/users/{$admin->id}/activate")
            ->assertOk()
            ->assertJsonPath('user.is_active', true);
    }
}
