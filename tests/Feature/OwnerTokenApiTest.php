<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\McpToken;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class OwnerTokenApiTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $username, string $role, bool $active = true, bool $mustChange = false): User
    {
        return User::create([
            'username' => $username,
            'display_name' => ucfirst($username),
            'role' => $role,
            'brand_scope' => $role === 'cs' ? 'amura' : null,
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => $active,
            'must_change_password' => $mustChange,
        ]);
    }

    public function test_hanya_owner_yang_boleh_mengakses_manajemen_token(): void
    {
        $cs = $this->makeUser('cs_tok', 'cs');
        $admin = $this->makeUser('admin_tok', 'admin');

        $this->getJson('/api/owner/tokens')->assertUnauthorized();
        $this->actingAs($cs)->getJson('/api/owner/tokens')->assertForbidden();
        $this->flushSession();
        $this->actingAs($admin)->getJson('/api/owner/tokens')->assertForbidden();
        $this->actingAs($admin)->postJson('/api/owner/tokens/api', [
            'user_id' => $admin->id,
            'name' => 'Coba Admin',
        ])->assertForbidden();
        $this->actingAs($admin)->postJson('/api/owner/tokens/mcp', [
            'user_id' => $admin->id,
            'name' => 'Coba Admin MCP',
        ])->assertForbidden();
    }

    public function test_owner_bisa_buat_lihat_dan_cabut_token_api_dan_mcp(): void
    {
        $owner = $this->makeUser('owner_tok', 'owner');
        $admin = $this->makeUser('admin_ok', 'admin');
        $cs = $this->makeUser('cs_tolak', 'cs');
        $tempAdmin = $this->makeUser('admin_temp', 'admin', true, true);

        $this->actingAs($owner);

        // Tidak boleh membuat token untuk CS atau akun dengan password sementara.
        $this->postJson('/api/owner/tokens/api', ['user_id' => $cs->id, 'name' => 'CS'])->assertStatus(422);
        $this->postJson('/api/owner/tokens/mcp', ['user_id' => $tempAdmin->id, 'name' => 'Temp'])->assertStatus(422);

        // Buat token REST API untuk admin_ok.
        $apiRes = $this->postJson('/api/owner/tokens/api', [
            'user_id' => $admin->id,
            'name' => 'n8n Reglow',
            'scopes' => ['kpi:read', 'orders:read'],
            'brand_scope' => 'reglow',
            'rate_limit' => 60,
            'days' => 30,
            'allowed_ips' => ['198.51.100.10'],
        ])->assertCreated();
        $this->assertStringContainsString('no-store', (string) $apiRes->headers->get('Cache-Control'));

        $apiPlain = $apiRes->json('plain_token');
        $apiId = $apiRes->json('token.id');
        $this->assertStringStartsWith(ApiToken::PREFIX, $apiPlain);

        // Buat token MCP untuk owner.
        $mcpRes = $this->postJson('/api/owner/tokens/mcp', [
            'user_id' => $owner->id,
            'name' => 'Claude Code',
            'days' => 90,
        ])->assertCreated();
        $this->assertStringContainsString('no-store', (string) $mcpRes->headers->get('Cache-Control'));

        $mcpPlain = $mcpRes->json('plain_token');
        $mcpId = $mcpRes->json('token.id');
        $this->assertStringStartsWith(McpToken::PREFIX, $mcpPlain);

        // Daftar tidak pernah mengembalikan token_hash atau plain_token.
        $list = $this->getJson('/api/owner/tokens')->assertOk();
        $list->assertJsonCount(1, 'api_tokens')
            ->assertJsonCount(1, 'mcp_tokens')
            ->assertJsonPath('api_tokens.0.status', 'active')
            ->assertJsonPath('mcp_tokens.0.status', 'active');
        $this->assertStringNotContainsString($apiPlain, $list->getContent());
        $this->assertStringNotContainsString($mcpPlain, $list->getContent());
        $this->assertStringNotContainsString('token_hash', $list->getContent());

        // Cabut kedua token.
        $this->postJson("/api/owner/tokens/api/{$apiId}/revoke")
            ->assertOk()
            ->assertJsonPath('token.status', 'revoked');
        $this->postJson("/api/owner/tokens/mcp/{$mcpId}/revoke")
            ->assertOk()
            ->assertJsonPath('token.status', 'revoked');
    }
}
