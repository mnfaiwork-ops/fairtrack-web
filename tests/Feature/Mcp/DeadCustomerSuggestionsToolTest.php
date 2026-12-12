<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Read\GetDeadCustomerSuggestionsTool;
use App\Mcp\Tools\Write\FlagDeadCustomersTool;
use App\Models\McpToken;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * Saran Dead Customer (8+ broadcast tidak dibaca) dan penandaan massal lewat MCP.
 * DatabaseTruncation karena tool baca memakai koneksi pgsql_lead_ro terpisah.
 */
class DeadCustomerSuggestionsToolTest extends TestCase
{
    use DatabaseTruncation;

    protected function tearDown(): void
    {
        $this->truncateDatabaseTables();
        parent::tearDown();
    }

    private int $phoneSeq = 0;

    private function user(string $username, string $role, array $extra = []): User
    {
        return User::create([
            'username' => $username, 'display_name' => $extra['display_name'] ?? ucfirst($username),
            'password_hash' => Hash::make('rahasia123'), 'role' => $role, 'is_active' => true,
            'must_change_password' => false, ...$extra,
        ]);
    }

    private function customer(string $name, string $brand = 'amura', string $segment = 'lost'): array
    {
        $phone = '6281300'.str_pad((string) ++$this->phoneSeq, 5, '0', STR_PAD_LEFT);
        $id = DB::table('customers')->insertGetId([
            'customer_name' => $name, 'customer_phone' => $phone, 'brand' => $brand, 'rfm_segment' => $segment,
        ]);

        return [$id, $phone];
    }

    /** Blast Everpro N hari lalu (satu per hari, mulai $fromDaysAgo mundur ke depan). */
    private function blasts(string $phone, int $count, int $fromDaysAgo, string $status = 'delivered', ?string $brand = null): void
    {
        for ($i = 0; $i < $count; $i++) {
            DB::table('everpro_blasts')->insert([
                'to_number' => $phone, 'blast_status' => $status, 'brand' => $brand,
                'broadcast_name' => "BC {$status} {$fromDaysAgo}-{$i}",
                'created_at_wib' => now('Asia/Jakarta')->subDays($fromDaysAgo - $i)->format('d-m-Y H:i:s'),
            ]);
        }
    }

    private function order(int $customerId, int $daysAgo, string $status = 'completed'): void
    {
        DB::table('orders')->insert([
            'customer_id' => $customerId, 'order_at' => now()->subDays($daysAgo), 'status_order' => $status,
            'status_fulfillment' => 'delivered', 'cs_retention_name' => 'Dilla',
        ]);
    }

    /** @return array<string, mixed> */
    private function decode($response): array
    {
        $response->assertOk();
        $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();

        return json_decode($raw['result']['content'][0]['text'], true, 512, JSON_THROW_ON_ERROR);
    }

    /** @return array<string, int> nama => customer_id */
    private function seedFixtures(): array
    {
        [$a, $pa] = $this->customer('Ani', 'amura', 'lost');
        $this->blasts($pa, 8, 100);
        $this->order($a, 150);

        [$b, $pb] = $this->customer('Budi', 'amura', 'at_risk');
        $this->blasts($pb, 3, 120, 'read');
        $this->blasts($pb, 8, 100);

        [$c, $pc] = $this->customer('Cici');
        $this->blasts($pc, 7, 100);

        [$d, $pd] = $this->customer('Dodi');
        $this->blasts($pd, 8, 100);
        $this->order($d, 95);

        [$e, $pe] = $this->customer('Euis');
        $this->blasts($pe, 8, 100);
        DB::table('kirimdev_messages')->insert([
            'id' => 'msg-e', 'direction' => 'inbound', 'customer_id' => $e,
            'created_at' => now('UTC')->subDays(96)->toIso8601ZuluString(),
        ]);

        [$f, $pf] = $this->customer('Fani');
        $this->blasts($pf, 8, 100);
        DB::table('dead_customers')->insert(['customer_id' => $f, 'category' => 'lainnya', 'status' => 'sedang_diselamatkan', 'note' => 'lama']);

        [$g, $pg] = $this->customer('Gita');
        $this->blasts($pg, 8, 100, 'delivered', 'reglow');

        [$h, $ph] = $this->customer('Hana');
        $this->blasts($ph, 8, 40);
        $this->order($h, 50);

        [$r, $pr] = $this->customer('Rani', 'reglow', 'at_risk');
        $this->blasts($pr, 9, 100);

        // Tanggal rusak tidak dihitung: Ina hanya punya 7 tanggal valid.
        [$i, $pi] = $this->customer('Ina');
        $this->blasts($pi, 7, 100);
        DB::table('everpro_blasts')->insert(['to_number' => $pi, 'blast_status' => 'delivered', 'broadcast_name' => 'rusak', 'created_at_wib' => 'bukan tanggal']);

        return compact('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'r', 'i');
    }

    public function test_saran_menghitung_rentetan_dan_pengecualian(): void
    {
        $ids = $this->seedFixtures();

        $out = $this->decode(FairTrackServer::tool(GetDeadCustomerSuggestionsTool::class, ['brand' => 'amura']));

        $this->assertSame(2, $out['summary']['total_kandidat']);
        $this->assertSame(['lost' => 1, 'at_risk' => 1], $out['summary']['per_segmen']);
        $this->assertSame(['sudah_dead' => 1, 'order_sejak_rentetan' => 1, 'balas_sejak_rentetan' => 1, 'order_60_hari' => 1], $out['summary']['gugur']);
        $byId = collect($out['candidates'])->keyBy('customer_id');
        $this->assertEqualsCanonicalizing([$ids['a'], $ids['b']], $byId->keys()->all());
        $this->assertSame(8, $byId[$ids['b']]['unread_run']);
        $this->assertSame('Dilla', $byId[$ids['a']]['cs_owner']);

        $all = $this->decode(FairTrackServer::tool(GetDeadCustomerSuggestionsTool::class, []));
        $this->assertSame(3, $all['summary']['total_kandidat']);
        $this->assertSame($ids['r'], $all['candidates'][0]['customer_id']);
    }

    public function test_min_unread_di_bawah_8_ditolak(): void
    {
        FairTrackServer::tool(GetDeadCustomerSuggestionsTool::class, ['min_unread' => 6])
            ->assertHasErrors(['min_unread minimal 8.']);
    }

    public function test_flag_pratinjau_lalu_apply_dan_tidak_menimpa(): void
    {
        $ids = $this->seedFixtures();
        $owner = $this->user('fai', 'owner', ['display_name' => 'Fai']);
        $args = ['customer_ids' => [$ids['a'], $ids['b'], $ids['c'], $ids['d'], $ids['f']]];

        $preview = $this->decode(FairTrackServer::actingAs($owner)->tool(FlagDeadCustomersTool::class, $args));
        $this->assertSame(2, $preview['akan_ditandai']);
        $this->assertSame(1, $preview['ditolak']['tidak_memenuhi']['count']);
        $this->assertSame([$ids['d']], $preview['ditolak']['order_sejak_rentetan']['sample_customer_ids']);
        $this->assertSame(1, $preview['ditolak']['sudah_dead']['count']);
        $this->assertSame(1, DB::table('dead_customers')->count());

        $applied = $this->decode(FairTrackServer::actingAs($owner)->tool(FlagDeadCustomersTool::class, [...$args, 'apply' => true]));
        $this->assertSame(2, $applied['ditandai']);
        $row = DB::table('dead_customers')->where('customer_id', $ids['a'])->first();
        $this->assertSame('nggak_ada_respon', $row->category);
        $this->assertSame('belum_ditindak', $row->status);
        $this->assertSame('MCP: Fai', $row->flagged_by);
        $this->assertSame('Saran otomatis: 8 broadcast tidak dibaca sejak '.now('Asia/Jakarta')->subDays(100)->format('Y-m-d'), $row->note);
        $this->assertSame($owner->id, (int) $row->updated_by);

        $again = $this->decode(FairTrackServer::actingAs($owner)->tool(FlagDeadCustomersTool::class, [...$args, 'apply' => true]));
        $this->assertSame(0, $again['ditandai']);
        $this->assertSame(3, $again['ditolak']['sudah_dead']['count']);
        $this->assertSame('sedang_diselamatkan', DB::table('dead_customers')->where('customer_id', $ids['f'])->value('status'));
    }

    public function test_izin_admin_brand_scope_dan_token_baca(): void
    {
        $ids = $this->seedFixtures();
        $admin = $this->user('lead_amura', 'admin', ['brand_scope' => 'amura']);
        [, $read] = McpToken::issue($admin, 'baca');
        [, $todo] = McpToken::issue($admin, 'todo', [McpToken::ABILITY_READ, McpToken::ABILITY_TODO]);
        $rpc = fn (string $method, array $params = []) => ['jsonrpc' => '2.0', 'id' => 1, 'method' => $method, 'params' => $params];

        $names = fn (string $t) => collect($this->withToken($t)->postJson('/mcp', $rpc('tools/list'))->json('result.tools'))->pluck('name')->all();
        $this->assertNotContains('flag_dead_customers', $names($read));
        $this->assertContains('get_dead_customer_suggestions', $names($read));
        $this->assertContains('flag_dead_customers', $names($todo));

        $res = $this->withToken($todo)->postJson('/mcp', $rpc('tools/call', [
            'name' => 'flag_dead_customers', 'arguments' => ['customer_ids' => [$ids['a'], $ids['r']], 'apply' => true],
        ]))->assertOk()->json('result');
        $out = json_decode($res['content'][0]['text'], true);
        $this->assertSame(1, $out['ditandai']);
        $this->assertSame([$ids['r']], $out['ditolak']['beda_brand']['sample_customer_ids']);
        $this->assertSame('MCP: Lead_amura', DB::table('dead_customers')->where('customer_id', $ids['a'])->value('flagged_by'));
        $this->assertNull(DB::table('dead_customers')->where('customer_id', $ids['r'])->first());
    }
}
