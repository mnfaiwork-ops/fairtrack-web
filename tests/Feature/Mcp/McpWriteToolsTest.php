<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Read\ListAccountsTool;
use App\Mcp\Tools\Write\CreateAccountsTool;
use App\Mcp\Tools\Write\ManageCsAliasTool;
use App\Mcp\Tools\Write\ManageCsPairsTool;
use App\Mcp\Tools\Write\ResetAccountPasswordsTool;
use App\Mcp\Tools\Write\SetSkuPricesTool;
use App\Mcp\Tools\Write\SetTargetsTool;
use App\Models\McpToken;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * Tool tulis MCP: hanya owner + mcp:write, pratinjau dulu, apply=true baru menulis.
 * Menghindari bulan 2026-11 dan SKU RG-PG-20 yang di-seed migrasi.
 */
class McpWriteToolsTest extends TestCase
{
    use RefreshDatabase;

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

    /** @return array<string, mixed> */
    private function callTool(User $user, string $tool, array $args): array
    {
        $response = FairTrackServer::actingAs($user)->tool($tool, $args);
        $response->assertOk()->assertHasNoErrors();
        $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();

        return json_decode($raw['result']['content'][0]['text'], true, 512, JSON_THROW_ON_ERROR);
    }

    private function toolNames(string $plain): array
    {
        return collect($this->withToken($plain)->postJson('/mcp', $this->rpc('tools/list'))->assertOk()->json('result.tools'))
            ->pluck('name')->all();
    }

    public function test_tool_tulis_hanya_tampil_untuk_owner_dengan_mcp_write(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $admin = $this->makeUser('lead1', 'admin');
        [, $ownerRead] = McpToken::issue($owner, 'baca');
        [, $ownerWrite] = McpToken::issue($owner, 'tulis', [McpToken::ABILITY_READ, McpToken::ABILITY_WRITE]);
        [, $adminWrite] = McpToken::issue($admin, 'tulis admin', [McpToken::ABILITY_READ, McpToken::ABILITY_WRITE]);

        $this->assertContains('list_accounts', $this->toolNames($ownerRead));
        $this->assertNotContains('set_sku_prices', $this->toolNames($ownerRead));
        $this->assertNotContains('set_sku_prices', $this->toolNames($adminWrite));
        $this->assertContains('set_sku_prices', $this->toolNames($ownerWrite));
        $this->assertContains('create_accounts', $this->toolNames($ownerWrite));
        $this->assertContains('reset_account_passwords', $this->toolNames($ownerWrite), 'semua tool muat di satu halaman tools/list');

        // Memanggil langsung tanpa izin tulis tetap ditolak dan tidak menulis.
        $this->withToken($ownerRead)->postJson('/mcp', $this->rpc('tools/call', [
            'name' => 'set_targets',
            'arguments' => ['items' => [['kind' => 'gmv', 'brand' => 'amura', 'month' => '2027-01', 'amount' => 5]], 'apply' => true],
        ]));
        $this->assertSame(0, DB::table('gmv_targets')->where('month', '2027-01')->count());

        $this->withToken($ownerWrite)->postJson('/mcp', $this->rpc('tools/call', [
            'name' => 'set_targets',
            'arguments' => ['items' => [['kind' => 'gmv', 'brand' => 'amura', 'month' => '2027-01', 'amount' => 5]], 'apply' => true],
        ]))->assertOk();
        $this->assertSame(1, DB::table('gmv_targets')->where('month', '2027-01')->count());
    }

    public function test_owner_token_page_menolak_izin_tulis_untuk_admin(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $admin = $this->makeUser('lead1', 'admin');

        $this->actingAs($owner)->postJson('/api/owner/tokens/mcp', [
            'user_id' => $admin->id, 'name' => 'x', 'abilities' => ['mcp:read', 'mcp:write'],
        ])->assertStatus(422);
        $this->actingAs($owner)->postJson('/api/owner/tokens/mcp', [
            'user_id' => $owner->id, 'name' => 'x', 'abilities' => ['mcp:write'],
        ])->assertCreated()->assertJsonPath('token.abilities', ['mcp:write', 'mcp:read']);
    }

    public function test_harga_sku_pratinjau_lalu_apply(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        DB::table('sku_prices')->insert(['brand' => 'amura', 'sku' => 'AM-TEST-1', 'end_user_price' => 100, 'is_gift' => false, 'valid_from' => '2000-01-01']);
        $items = [
            ['brand' => 'amura', 'sku' => 'AM-TEST-1', 'price' => 150],
            ['brand' => 'amura', 'sku' => 'AM-TEST-2', 'price' => 99, 'is_gift' => true],
        ];

        $preview = $this->callTool($owner, SetSkuPricesTool::class, ['items' => $items]);
        $this->assertFalse($preview['applied']);
        $this->assertSame(['ubah', 'baru'], array_column($preview['changes'], 'action'));
        $this->assertEquals(100, DB::table('sku_prices')->where('sku', 'AM-TEST-1')->value('end_user_price'));

        $done = $this->callTool($owner, SetSkuPricesTool::class, ['items' => $items, 'apply' => true]);
        $this->assertTrue($done['applied']);
        $this->assertEquals(150, DB::table('sku_prices')->where('sku', 'AM-TEST-1')->value('end_user_price'));
        $this->assertEquals(0, DB::table('sku_prices')->where('sku', 'AM-TEST-2')->value('end_user_price'));
    }

    public function test_target_cs_memperingatkan_nama_tidak_dikenal_dan_null_menghapus(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $this->makeUser('nurul', 'cs', ['display_name' => 'Nurul Khadijah', 'brand_scope' => 'amura']);
        DB::table('cs_targets')->insert(['brand' => 'amura', 'month' => '2027-01', 'cs_name' => 'Nurul Khadijah', 'amount' => 10]);

        $res = $this->callTool($owner, SetTargetsTool::class, ['apply' => true, 'items' => [
            ['kind' => 'cs', 'brand' => 'amura', 'month' => '2027-01', 'cs_name' => 'Nurul Khadijah', 'amount' => null],
            ['kind' => 'cs', 'brand' => 'amura', 'month' => '2027-01', 'cs_name' => 'Nurul Kadijah', 'amount' => 20],
        ]]);
        $this->assertSame(['hapus', 'baru'], array_column($res['changes'], 'action'));
        $this->assertCount(1, $res['warnings']);
        $this->assertStringContainsString('Nurul Kadijah', $res['warnings'][0]);
        $this->assertSame(['Nurul Kadijah'], DB::table('cs_targets')->where('month', '2027-01')->pluck('cs_name')->all());
    }

    public function test_pasangan_cs_mengganti_pasangan_aktif_lama(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $oldId = DB::table('cs_new_mappings')->insertGetId(['cs_new_name' => 'Ayu', 'cs_retention_name' => 'Lama', 'is_active' => true]);

        $preview = $this->callTool($owner, ManageCsPairsTool::class, ['add' => [['cs_new_name' => 'Ayu', 'cs_retention_name' => 'Baru', 'brand' => 'reglow']]]);
        $this->assertSame($oldId, $preview['changes'][0]['replaces'][0]['id']);
        $this->assertTrue((bool) DB::table('cs_new_mappings')->where('id', $oldId)->value('is_active'));

        $this->callTool($owner, ManageCsPairsTool::class, ['apply' => true, 'add' => [['cs_new_name' => 'Ayu', 'cs_retention_name' => 'Baru', 'brand' => 'reglow']]]);
        $this->assertFalse((bool) DB::table('cs_new_mappings')->where('id', $oldId)->value('is_active'));
        $this->assertSame(['Baru'], DB::table('cs_new_mappings')->where('cs_new_name', 'Ayu')->where('is_active', true)->pluck('cs_retention_name')->all());
    }

    public function test_alias_cs_tambah_dan_hapus(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $this->makeUser('putri', 'cs', ['display_name' => 'Putri Melisa', 'brand_scope' => 'reglow']);
        $oldId = DB::table('cs_alias')->insertGetId(['cs_name' => 'Putri Melisa', 'alias' => 'Putri Lama']);

        $this->callTool($owner, ManageCsAliasTool::class, ['apply' => true, 'remove_ids' => [$oldId],
            'add' => [['cs_name' => 'Putri Melisa', 'alias' => 'Cs Putri Melisa']]]);
        $this->assertFalse(DB::table('cs_alias')->where('id', $oldId)->exists());
        $this->assertTrue(DB::table('cs_alias')->where(['cs_name' => 'Putri Melisa', 'alias' => 'Cs Putri Melisa'])->exists());
    }

    public function test_buat_akun_password_sementara_wajib_diganti_dan_bisa_login(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        DB::table('orders')->insert(['order_id' => 'ORD-NURUL', 'brand' => 'amura', 'order_at' => now()->subDays(3), 'cs_retention_name' => 'Nurul Khadijah ']);
        $items = [
            ['username' => 'Nurul', 'display_name' => 'Nurul Khadijah', 'role' => 'cs', 'brand_scope' => 'amura'],
            ['username' => 'bima', 'display_name' => 'Bima Lead', 'role' => 'admin'],
            ['username' => 'tanpa', 'display_name' => 'Nama Asing', 'role' => 'cs', 'brand_scope' => 'reglow'],
        ];

        $preview = $this->callTool($owner, CreateAccountsTool::class, ['items' => $items]);
        $this->assertArrayNotHasKey('credentials', $preview);
        $this->assertSame(1, User::count());
        $this->assertCount(1, $preview['warnings'], 'hanya Nama Asing yang tidak cocok dengan order');

        $done = $this->callTool($owner, CreateAccountsTool::class, ['items' => $items, 'apply' => true]);
        $cred = collect($done['credentials'])->keyBy('username');
        $nurul = User::where('username', 'nurul')->first();
        $this->assertTrue($nurul->must_change_password);
        $this->assertSame('amura', $nurul->brand_scope);
        $this->assertNull(User::where('username', 'bima')->value('brand_scope'));

        $this->postJson('/api/auth/login', ['username' => 'nurul', 'password' => $cred['nurul']['temp_password']])
            ->assertOk()->assertJsonPath('user.must_change_password', true);

        // CS tanpa brand dan role owner ditolak, tidak ada yang dibuat.
        $bad = FairTrackServer::actingAs($owner)->tool(CreateAccountsTool::class, ['apply' => true, 'items' => [
            ['username' => 'x1', 'display_name' => 'X', 'role' => 'cs'],
            ['username' => 'x2', 'display_name' => 'Y', 'role' => 'owner'],
        ]]);
        $bad->assertHasErrors();
        $this->assertSame(4, User::count());
    }

    public function test_reset_password_memutus_sesi_dan_menolak_owner(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $cs = $this->makeUser('nurul', 'cs', ['display_name' => 'Nurul Khadijah', 'brand_scope' => 'amura', 'remember_token' => 'lama']);

        FairTrackServer::actingAs($owner)->tool(ResetAccountPasswordsTool::class, ['usernames' => ['fai'], 'apply' => true])->assertHasErrors();

        $done = $this->callTool($owner, ResetAccountPasswordsTool::class, ['usernames' => ['nurul'], 'apply' => true]);
        $cs->refresh();
        $this->assertTrue($cs->must_change_password);
        $this->assertNull($cs->remember_token);
        $this->assertTrue(Hash::check($done['credentials'][0]['temp_password'], $cs->password_hash));
    }

    public function test_list_accounts_menghitung_order_terhubung_tanpa_password(): void
    {
        $admin = $this->makeUser('lead1', 'admin');
        $this->makeUser('nurul', 'cs', ['display_name' => 'Nurul Khadijah', 'brand_scope' => 'amura']);
        DB::table('cs_alias')->insert(['cs_name' => 'Nurul Khadijah', 'alias' => 'Nurul K']);
        DB::table('orders')->insert([
            ['order_id' => 'O1', 'brand' => 'amura', 'order_at' => now()->subDays(2), 'cs_retention_name' => 'nurul khadijah'],
            ['order_id' => 'O2', 'brand' => 'amura', 'order_at' => now()->subDays(2), 'cs_retention_name' => 'Nurul K'],
            ['order_id' => 'O3', 'brand' => 'reglow', 'order_at' => now()->subDays(2), 'cs_retention_name' => 'Nurul Khadijah'],
        ]);

        $res = $this->callTool($admin, ListAccountsTool::class, []);
        $nurul = collect($res['accounts'])->firstWhere('username', 'nurul');
        $this->assertSame(2, $nurul['linked_orders_90d']);
        $this->assertArrayNotHasKey('password_hash', $nurul);
    }

    public function test_log_audit_gagal_ditulis_tidak_menggagalkan_tool(): void
    {
        $admin = $this->makeUser('lead1', 'admin');
        \Illuminate\Support\Facades\Log::shouldReceive('channel')->with('mcp')->andThrow(new \UnexpectedValueException('log tidak bisa dibuka'));

        $res = $this->callTool($admin, ListAccountsTool::class, []);
        $this->assertArrayHasKey('accounts', $res);
    }
}
