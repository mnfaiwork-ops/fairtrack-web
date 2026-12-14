<?php

namespace Tests\Feature\Mcp;

use App\Models\McpToken;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * Izin mcp:todo: Lead (admin) boleh memakai tool To Do saja, dibatasi brand_scope-nya.
 */
class McpTodoScopeTest extends TestCase
{
    use RefreshDatabase;

    private const TODO_TOOLS = ['assign_cs_todos', 'manage_cs_todo_customers', 'link_todos_to_program', 'manage_todo_program', 'move_schedule_marks', 'record_cs_work', 'link_manual_tracker_entries', 'flag_dead_customers', 'manage_broadcast_lists'];

    private function makeUser(string $username, string $role, array $extra = []): User
    {
        return User::create([
            'username' => $username, 'display_name' => $extra['display_name'] ?? ucfirst($username),
            'password_hash' => Hash::make('rahasia123'), 'role' => $role, 'is_active' => true,
            'must_change_password' => false, ...$extra,
        ]);
    }

    private function rpc(string $method, array $params = []): array
    {
        return ['jsonrpc' => '2.0', 'id' => 1, 'method' => $method, 'params' => $params];
    }

    private function toolNames(string $plain): array
    {
        return collect($this->withToken($plain)->postJson('/mcp', $this->rpc('tools/list'))->assertOk()->json('result.tools'))
            ->pluck('name')->all();
    }

    private function assign(string $plain, string $brand): array
    {
        $res = $this->withToken($plain)->postJson('/mcp', $this->rpc('tools/call', [
            'name' => 'assign_cs_todos',
            'arguments' => [
                'brand' => $brand, 'title' => 'Uji Lead', 'assign_mode' => 'explicit',
                'customers' => [['customer_id' => 1, 'cs_name' => 'Sari']], 'apply' => true,
            ],
        ]))->assertOk();

        return $res->json('result');
    }

    public function test_admin_dengan_mcp_todo_hanya_melihat_tool_to_do(): void
    {
        $admin = $this->makeUser('lead1', 'admin');
        [, $read] = McpToken::issue($admin, 'baca');
        [, $todo] = McpToken::issue($admin, 'todo', [McpToken::ABILITY_READ, McpToken::ABILITY_TODO]);

        $readTools = $this->toolNames($read);
        foreach (self::TODO_TOOLS as $t) {
            $this->assertNotContains($t, $readTools);
        }

        $todoTools = $this->toolNames($todo);
        foreach (self::TODO_TOOLS as $t) {
            $this->assertContains($t, $todoTools);
        }
        $this->assertNotContains('set_sku_prices', $todoTools);
        $this->assertNotContains('create_accounts', $todoTools);
        $this->assertContains('list_accounts', $todoTools);

        // Tool tulis lain tetap ditolak walau dipanggil langsung.
        $this->withToken($todo)->postJson('/mcp', $this->rpc('tools/call', [
            'name' => 'set_targets',
            'arguments' => ['items' => [['kind' => 'gmv', 'brand' => 'amura', 'month' => '2027-01', 'amount' => 5]], 'apply' => true],
        ]));
        $this->assertSame(0, DB::table('gmv_targets')->where('month', '2027-01')->count());
    }

    public function test_admin_brand_scope_tidak_bisa_menulis_brand_lain(): void
    {
        $admin = $this->makeUser('lead_amura', 'admin', ['brand_scope' => 'amura']);
        [, $todo] = McpToken::issue($admin, 'todo', [McpToken::ABILITY_READ, McpToken::ABILITY_TODO]);

        $result = $this->assign($todo, 'reglow');
        $this->assertTrue($result['isError'] ?? false);
        $this->assertStringContainsString('hanya boleh menulis di brand amura', $result['content'][0]['text']);
        $this->assertSame(0, DB::table('todos')->count());
    }

    public function test_halaman_token_memberi_mcp_todo_ke_admin_tapi_tidak_mcp_write(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $admin = $this->makeUser('lead1', 'admin');

        $this->actingAs($owner)->postJson('/api/owner/tokens/mcp', [
            'user_id' => $admin->id, 'name' => 'lead todo', 'abilities' => ['mcp:todo'],
        ])->assertCreated()->assertJsonPath('token.abilities', ['mcp:todo', 'mcp:read']);

        $this->actingAs($owner)->postJson('/api/owner/tokens/mcp', [
            'user_id' => $admin->id, 'name' => 'x', 'abilities' => ['mcp:read', 'mcp:write'],
        ])->assertStatus(422);
    }
}
