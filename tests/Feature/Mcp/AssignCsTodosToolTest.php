<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\AssignCsTodosTool;
use App\Models\McpToken;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Tests\TestCase;

class AssignCsTodosToolTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $username, string $role, array $extra = []): User
    {
        return User::create([
            'username' => $username,
            'display_name' => $extra['display_name'] ?? ucfirst($username),
            'password_hash' => Hash::make('rahasia123'),
            'role' => $role,
            'is_active' => true,
            'must_change_password' => false,
            ...$extra,
        ]);
    }

    private function rpc(string $method, array $params = []): array
    {
        return ['jsonrpc' => '2.0', 'id' => 1, 'method' => $method, 'params' => $params];
    }

    /** @return array<string, mixed> */
    private function callTool(User $user, array $args): array
    {
        $response = FairTrackServer::actingAs($user)->tool(AssignCsTodosTool::class, $args);
        $response->assertOk()->assertHasNoErrors();
        $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();

        return json_decode($raw['result']['content'][0]['text'], true, 512, JSON_THROW_ON_ERROR);
    }

    private function toolNames(string $plain): array
    {
        return collect($this->withToken($plain)->postJson('/mcp', $this->rpc('tools/list'))->assertOk()->json('result.tools'))
            ->pluck('name')->all();
    }

    public function test_izin_token_dan_non_owner_ditolak(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $admin = $this->makeUser('lead1', 'admin');
        $cs = $this->makeUser('dilla', 'cs', ['display_name' => 'Dilla', 'brand_scope' => 'amura']);
        $custId = DB::table('customers')->insertGetId(['customer_phone' => '6281110001', 'customer_name' => 'Ani', 'brand' => 'amura']);

        [, $ownerRead] = McpToken::issue($owner, 'baca');
        [, $ownerWrite] = McpToken::issue($owner, 'tulis', [McpToken::ABILITY_READ, McpToken::ABILITY_WRITE]);
        [, $adminWrite] = McpToken::issue($admin, 'admin tulis', [McpToken::ABILITY_READ, McpToken::ABILITY_WRITE]);

        // B4.1: tanpa mcp:write tidak tampil di tools/list & panggilan ditolak
        $this->assertNotContains('assign_cs_todos', $this->toolNames($ownerRead));
        $this->assertContains('assign_cs_todos', $this->toolNames($ownerWrite));

        // B4.2: non-owner dengan mcp:write ditolak
        $this->assertNotContains('assign_cs_todos', $this->toolNames($adminWrite));

        $args = [
            'brand' => 'amura',
            'title' => 'Follow Up Promo',
            'customers' => [['customer_id' => $custId, 'cs_name' => 'Dilla']],
            'apply' => true,
        ];
        $this->withToken($ownerRead)->postJson('/mcp', $this->rpc('tools/call', ['name' => 'assign_cs_todos', 'arguments' => $args]));
        $this->withToken($adminWrite)->postJson('/mcp', $this->rpc('tools/call', ['name' => 'assign_cs_todos', 'arguments' => $args]));
        $this->assertSame(0, DB::table('todos')->count());
        $this->assertSame(0, DB::table('todo_customers')->count());
    }

    public function test_pratinjau_explicit_dan_muncul_di_todo_controller_cs(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $dilla = $this->makeUser('dilla', 'cs', ['display_name' => 'Dilla', 'brand_scope' => 'amura']);
        $tiara = $this->makeUser('tiara', 'cs', ['display_name' => 'Tiara', 'brand_scope' => 'amura']);
        $c1 = DB::table('customers')->insertGetId(['customer_phone' => '62812000001', 'customer_name' => 'Budi', 'brand' => 'amura']);
        $c2 = DB::table('customers')->insertGetId(['customer_phone' => '62812000002', 'customer_name' => 'Siti', 'brand' => 'amura']);
        $c3 = DB::table('customers')->insertGetId(['customer_phone' => '62812000003', 'customer_name' => 'Rina', 'brand' => 'amura']);

        $payload = [
            'brand' => 'amura',
            'title' => 'Bounce 10 Des',
            'description' => 'Hubungi WA dulu',
            'deadline' => '2026-12-15',
            'priority' => 'tinggi',
            'source_segment' => 'Bounce 0-30 hari',
            'assign_mode' => 'explicit',
            'customers' => [
                ['customer_id' => $c1, 'cs_name' => 'Dilla', 'note' => 'Order 2x'],
                ['customer_phone' => '0812000002', 'cs_name' => 'Dilla'],
                ['customer_phone' => '+62812000003', 'cs_name' => 'Tiara'],
            ],
        ];

        // B4.3: pratinjau tidak mengubah DB
        $preview = $this->callTool($owner, $payload);
        $this->assertFalse($preview['applied']);
        $this->assertSame(2, $preview['totals']['todos_baru']);
        $this->assertSame(3, $preview['totals']['customers_baru']);
        $this->assertSame(0, DB::table('todos')->count());
        $this->assertSame(0, DB::table('todo_customers')->count());

        // B4.4: apply=true membuat 2 todo (satu per CS) & 3 todo_customers
        $applied = $this->callTool($owner, [...$payload, 'apply' => true]);
        $this->assertTrue($applied['applied']);
        $this->assertSame(2, DB::table('todos')->count());
        $this->assertSame(3, DB::table('todo_customers')->count());

        $dillaTodo = DB::table('todos')->where('user_id', $dilla->id)->first();
        $tiaraTodo = DB::table('todos')->where('user_id', $tiara->id)->first();
        $this->assertNotNull($dillaTodo);
        $this->assertNotNull($tiaraTodo);
        $this->assertSame('Dilla', $dillaTodo->cs_name);
        $this->assertSame('tinggi', $dillaTodo->priority);
        $this->assertNull($dillaTodo->updated_by);

        // B4.5: TodoController::index menampilkan milik CS sendiri, bukan milik CS lain
        $resDilla = $this->actingAs($dilla)->getJson('/api/todos')->assertOk()->json('rows');
        $this->assertCount(1, $resDilla);
        $this->assertSame($dillaTodo->id, $resDilla[0]['id']);
        $this->assertSame(2, (int) $resDilla[0]['customer_count']);

        // Juga langsung tampil di halaman To Do baru (ProgramTodo / /api/todo-programs) beserta note di Langkah 1
        $progDilla = $this->getJson('/api/todo-programs')->assertOk()->json('programs');
        $this->assertCount(1, $progDilla);
        $progId = $progDilla[0]['id'];
        $queueDilla = $this->getJson("/api/todo-programs/{$progId}/queue?tab=belum")->assertOk();
        $this->assertSame(2, $queueDilla->json('total'));
        $firstTcId = $queueDilla->json('rows.0.id');
        $detailDilla = $this->getJson("/api/todo-programs/{$progId}/customers/{$firstTcId}")->assertOk();
        $this->assertSame('Order 2x', $detailDilla->json('steps.0.body'));

        $this->flushSession();
        $resTiara = $this->actingAs($tiara)->getJson('/api/todos')->assertOk()->json('rows');
        $this->assertCount(1, $resTiara);
        $this->assertSame($tiaraTodo->id, $resTiara[0]['id']);
        $this->assertSame(1, (int) $resTiara[0]['customer_count']);

        // B4.11: dipanggil dua kali di hari yang sama -> idempoten (tidak ada todo / customer dobel)
        $second = $this->callTool($owner, [...$payload, 'apply' => true]);
        $this->assertSame(0, $second['totals']['todos_baru']);
        $this->assertSame(2, $second['totals']['todos_sudah_ada']);
        $this->assertSame(0, $second['totals']['customers_baru']);
        $this->assertSame(3, $second['totals']['customers_sudah_ada']);
        $this->assertSame(2, DB::table('todos')->count());
        $this->assertSame(3, DB::table('todo_customers')->count());

        // B4.12: setiap panggilan tercatat di McpAudit (channel 'mcp')
        $auditLogger = \Mockery::mock();
        $auditLogger->shouldReceive('info')->once()->with('mcp-tool', \Mockery::on(
            fn (array $ctx) => ($ctx['tool'] ?? null) === 'assign_cs_todos' && ($ctx['error'] ?? null) === null
        ));
        Log::shouldReceive('channel')->with('mcp')->andReturn($auditLogger);
        $this->callTool($owner, $payload);
    }

    public function test_last_cs_alias_dead_brand_scope_dan_format_hp(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $dilla = $this->makeUser('dilla', 'cs', ['display_name' => 'Dilla', 'brand_scope' => 'amura']);
        $nabila = $this->makeUser('nabila', 'cs', ['display_name' => 'Nabila', 'brand_scope' => 'reglow']);
        DB::table('cs_alias')->insert(['cs_name' => 'Dilla', 'alias' => 'Dilla Lama']);

        $cValid = DB::table('customers')->insertGetId(['customer_phone' => '62813000011', 'customer_name' => 'Valid', 'brand' => 'amura']);
        $cDead = DB::table('customers')->insertGetId(['customer_phone' => '62813000022', 'customer_name' => 'Dead', 'brand' => 'amura']);
        $cOtherBrand = DB::table('customers')->insertGetId(['customer_phone' => '62813000033', 'customer_name' => 'OtherBrand', 'brand' => 'amura']);

        // B4.6 & B4.7: order sah terakhir memakai alias 'Dilla Lama'; order lebih baru status cancelled harus diabaikan!
        DB::table('orders')->insert([
            [
                'order_id' => 'O1', 'reference_no' => 'R1', 'customer_id' => $cValid, 'brand' => 'amura',
                'order_at' => '2026-11-01 10:00:00+07', 'status_order' => 'paid', 'status_fulfillment' => 'complete',
                'cs_retention_name' => 'Dilla Lama',
            ],
            [
                'order_id' => 'O2', 'reference_no' => 'R2', 'customer_id' => $cValid, 'brand' => 'amura',
                'order_at' => '2026-12-01 10:00:00+07', 'status_order' => 'cancelled', 'status_fulfillment' => 'cancelled',
                'cs_retention_name' => 'Nabila',
            ],
            [
                'order_id' => 'O3', 'reference_no' => 'R3', 'customer_id' => $cDead, 'brand' => 'amura',
                'order_at' => '2026-11-05 10:00:00+07', 'status_order' => 'paid', 'status_fulfillment' => 'complete',
                'cs_retention_name' => 'Dilla',
            ],
            [
                'order_id' => 'O4', 'reference_no' => 'R4', 'customer_id' => $cOtherBrand, 'brand' => 'amura',
                'order_at' => '2026-11-06 10:00:00+07', 'status_order' => 'paid', 'status_fulfillment' => 'complete',
                'cs_retention_name' => 'Nabila', // brand_scope = reglow -> harus ditolak untuk brand amura
            ],
        ]);
        DB::table('dead_customers')->insert([
            'customer_id' => $cDead, 'category' => 'nomor_salah', 'status' => 'open',
            'flagged_by' => 'Dilla', 'flagged_at' => now(), 'updated_at' => now(),
        ]);

        // B4.8, B4.9, B4.10: skip_dead=true, nomor 08/62/+62, dobel, dan beda brand_scope
        $res = $this->callTool($owner, [
            'brand' => 'amura',
            'title' => 'Winback Last CS',
            'assign_mode' => 'last_cs',
            'skip_dead' => true,
            'customers' => [
                ['customer_phone' => '0813000011'],     // cValid (08...)
                ['customer_phone' => '+62813000011'],   // dobel cValid (+62...)
                ['customer_phone' => '62813000022'],    // cDead -> dilewati
                ['customer_phone' => '62813000033'],    // Nabila (reglow) -> beda_brand
                ['customer_phone' => '62899999999'],    // tidak ketemu
            ],
            'apply' => true,
        ]);

        $this->assertSame(1, $res['totals']['todos_baru']);
        $this->assertSame(1, $res['totals']['customers_baru']);
        $this->assertSame($dilla->id, $res['changes'][0]['user_id']);

        $byReason = collect($res['warnings'])->keyBy('alasan');
        $this->assertSame(1, $byReason['dobel']['jumlah']);
        $this->assertSame(1, $byReason['dead']['jumlah']);
        $this->assertSame(1, $byReason['beda_brand']['jumlah']);
        $this->assertSame(1, $byReason['tidak_ketemu']['jumlah']);
        // Pastikan tidak ada nomor HP yang bocor di respons JSON
        $this->assertStringNotContainsString('813000011', json_encode($res));
        $this->assertStringNotContainsString('899999999', json_encode($res));

        // B4.8: skip_dead=false -> customer dead ikut masuk ke todo yang sama
        $res2 = $this->callTool($owner, [
            'brand' => 'amura',
            'title' => 'Winback Last CS',
            'assign_mode' => 'last_cs',
            'skip_dead' => false,
            'customers' => [
                ['customer_phone' => '62813000022'],
            ],
            'apply' => true,
        ]);
        $this->assertSame(0, $res2['totals']['todos_baru']);
        $this->assertSame(1, $res2['totals']['todos_sudah_ada']);
        $this->assertSame(1, $res2['totals']['customers_baru']);
        $this->assertSame(2, DB::table('todo_customers')->count());
    }
}
