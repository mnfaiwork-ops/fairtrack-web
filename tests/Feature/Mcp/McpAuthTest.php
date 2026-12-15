<?php

namespace Tests\Feature\Mcp;

use App\Models\McpToken;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class McpAuthTest extends TestCase
{
    use DatabaseTruncation;

    protected function tearDown(): void
    {
        $this->truncateDatabaseTables();
        parent::tearDown();
    }

    private function makeUser(string $username, string $role = 'admin', bool $active = true): User
    {
        return User::create([
            'username' => $username,
            'password_hash' => Hash::make('rahasia123'),
            'display_name' => ucfirst($username),
            'role' => $role,
            'is_active' => $active,
            'must_change_password' => false,
        ]);
    }

    private function mcpPayload(string $method, array $params = [], int $id = 1): array
    {
        return [
            'jsonrpc' => '2.0',
            'id' => $id,
            'method' => $method,
            'params' => $params,
        ];
    }

    public function test_tanpa_token_atau_token_salah_ditolak_401(): void
    {
        $this->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(401);

        $this->withToken('ftm_salah_sekali')
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(401);
    }

    public function test_token_dicabut_dan_kedaluwarsa_ditolak_401(): void
    {
        $admin = $this->makeUser('lead_auth', 'admin');

        [$revoked, $revokedPlain] = McpToken::issue($admin, 'Laptop Lama');
        $revoked->revoke();

        $this->withToken($revokedPlain)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(401);

        [, $expiredPlain] = McpToken::issue($admin, 'Laptop Expired', [McpToken::ABILITY_READ], now()->subMinute());

        $this->withToken($expiredPlain)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(401);
    }

    public function test_akun_cs_dan_akun_nonaktif_ditolak_403(): void
    {
        $cs = $this->makeUser('cs_biasa', 'cs');
        [, $csPlain] = McpToken::issue($cs, 'Token CS');

        $this->withToken($csPlain)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(403);

        $inactive = $this->makeUser('admin_nonaktif', 'admin', false);
        [, $inactivePlain] = McpToken::issue($inactive, 'Token Nonaktif');

        $this->withToken($inactivePlain)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(403);

        $admin = $this->makeUser('admin_no_read', 'admin');
        [, $writeOnlyPlain] = McpToken::issue($admin, 'Write Only', [McpToken::ABILITY_WRITE]);

        $this->withToken($writeOnlyPlain)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(403);
    }

    public function test_owner_dan_admin_aktif_bisa_initialize_dan_list_tools(): void
    {
        $owner = $this->makeUser('fai_owner', 'owner');
        [$token, $plain] = McpToken::issue($owner, 'Antigravity CLI');

        $response = $this->withToken($plain)
            ->withHeaders(['Accept' => 'application/json, text/event-stream'])
            ->postJson('/mcp', $this->mcpPayload('tools/list'));

        $response->assertOk();
        $tools = $response->json('result.tools');
        $this->assertIsArray($tools);
        $names = array_column($tools, 'name');

        foreach ([
            'get_dashboard_kpi',
            'get_cs_monitor',
            'get_rfm_cltv_summary',
            'get_return_alerts',
            'get_unassigned_orders',
            'get_stock_snapshot',
            'get_mom_runrate',
            'get_forecast',
            'get_sync_and_broadcast_status',
            'query_lead_readonly',
        ] as $expected) {
            $this->assertContains($expected, $names);
        }

        $this->assertNotNull($token->fresh()->last_used_at);
    }

    public function test_command_artisan_kelola_token_mcp(): void
    {
        $this->makeUser('cs_ditolak', 'cs');
        $this->makeUser('lead_ok', 'admin');

        $this->artisan('fairtrack:mcp-token-create', [
            'username' => 'cs_ditolak',
            'name' => 'Tidak Boleh',
        ])->assertFailed();

        $this->artisan('fairtrack:mcp-token-create', [
            'username' => 'lead_ok',
            'name' => 'OpenCode Laptop',
            '--days' => 30,
        ])->assertSuccessful();

        $token = McpToken::firstOrFail();
        $this->assertSame('OpenCode Laptop', $token->name);
        $this->assertSame([McpToken::ABILITY_READ], $token->abilities);

        $this->artisan('fairtrack:mcp-token-list')->assertSuccessful();
        $this->artisan('fairtrack:mcp-token-revoke', ['id' => $token->id])->assertSuccessful();

        $this->assertTrue($token->fresh()->isRevoked());
    }

    public function test_must_change_password_ditolak_di_mcp_dan_cli(): void
    {
        $admin = $this->makeUser('admin_temp_pw', 'admin');
        $admin->forceFill(['must_change_password' => true])->save();

        $this->artisan('fairtrack:mcp-token-create', [
            'username' => 'admin_temp_pw',
            'name' => 'Blocked CLI',
        ])->assertFailed();

        [, $plain] = McpToken::issue($admin, 'Pre-existing Token');
        $this->withToken($plain)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(403)
            ->assertJsonPath('code', 'must_change_password');
    }

    public function test_end_sessions_mencabut_token_mcp_saat_reset_ganti_password_atau_nonaktif(): void
    {
        $owner = $this->makeUser('owner_mgr', 'owner');
        $admin = $this->makeUser('admin_target', 'admin');

        [$t1, $plain1] = McpToken::issue($admin, 'Token Sebelum Reset');
        $this->actingAs($owner)
            ->postJson("/api/users/{$admin->id}/reset-password", ['password' => 'sementara123'])
            ->assertOk();

        $this->assertTrue($t1->fresh()->isRevoked());
        $this->withToken($plain1)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(401);

        // Setelah ganti password sendiri, token lama juga ikut dicabut.
        $this->flushSession();
        $admin->forceFill(['must_change_password' => false, 'password_hash' => Hash::make('lama12345')])->save();
        [$t2, $plain2] = McpToken::issue($admin, 'Token Sebelum Ganti PW');
        $this->actingAs($admin->fresh())
            ->postJson('/api/auth/password', [
                'current_password' => 'lama12345',
                'password' => 'baru12345',
                'password_confirmation' => 'baru12345',
            ])->assertOk();

        $this->assertTrue($t2->fresh()->isRevoked());
        $this->withToken($plain2)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(401);

        // Nonaktifkan lalu aktifkan kembali tidak menghidupkan token lama.
        $this->flushSession();
        [$t3, $plain3] = McpToken::issue($admin, 'Token Sebelum Deactivate');
        $this->actingAs($owner->fresh())->postJson("/api/users/{$admin->id}/deactivate")->assertOk();
        $this->actingAs($owner->fresh())->postJson("/api/users/{$admin->id}/activate")->assertOk();

        $this->assertTrue($t3->fresh()->isRevoked());
        $this->withToken($plain3)
            ->postJson('/mcp', $this->mcpPayload('tools/list'))
            ->assertStatus(401);
    }

    public function test_request_mcp_tanpa_token_dibatasi_rate_limit_sebelum_auth(): void
    {
        for ($i = 0; $i < 60; $i++) {
            $this->postJson('/mcp', $this->mcpPayload('tools/list'))->assertStatus(401);
        }

        $this->postJson('/mcp', $this->mcpPayload('tools/list'))->assertStatus(429);
    }
}
