<?php

namespace Tests\Feature;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\AssignCsTodosTool;
use App\Mcp\Tools\Write\ManageCsTodoCustomersTool;
use App\Models\McpToken;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * Edit customer To Do Program yang sudah tayang: tambah, keluarkan, pindah (web Control Room dan MCP).
 */
class TodoCustomerEditTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;

    private User $lead;

    private User $asiah;

    private User $dwi;

    protected function setUp(): void
    {
        parent::setUp();
        $this->owner = $this->makeUser('fai', 'owner');
        $this->lead = $this->makeUser('lead1', 'admin');
        $this->asiah = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        $this->dwi = $this->makeUser('dwi', 'cs', ['display_name' => 'Dwi Lestari', 'brand_scope' => 'amura']);
    }

    private function makeUser(string $username, string $role, array $extra = []): User
    {
        return User::create([
            'username' => $username, 'display_name' => $extra['display_name'] ?? ucfirst($username),
            'password_hash' => Hash::make('rahasia123'), 'role' => $role, 'is_active' => true,
            'must_change_password' => false, ...$extra,
        ]);
    }

    private function makeProgram(string $name, string $brand = 'amura'): int
    {
        $id = DB::table('todo_programs')->insertGetId([
            'brand' => $brand, 'name' => $name, 'starts_on' => '2026-12-10', 'status' => 'aktif',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('todo_program_steps')->insert([
            ['program_id' => $id, 'step_no' => 1, 'label' => 'Pesan 1', 'offset_days' => 0],
            ['program_id' => $id, 'step_no' => 2, 'label' => 'Pesan 2', 'offset_days' => 3],
        ]);

        return $id;
    }

    private function makeTodo(int $programId, User $cs, string $brand = 'amura'): int
    {
        return DB::table('todos')->insertGetId([
            'program_id' => $programId, 'title' => 'T', 'brand' => $brand, 'user_id' => $cs->id,
            'cs_name' => $cs->display_name, 'status' => 'belum', 'priority' => 'tinggi', 'created_at' => now(),
        ]);
    }

    private function makeCustomer(string $name, string $phone, string $brand = 'amura'): int
    {
        return DB::table('customers')->insertGetId(['customer_name' => $name, 'customer_phone' => $phone, 'brand' => $brand]);
    }

    private function addRow(int $todoId, int $customerId, array $extra = []): int
    {
        return DB::table('todo_customers')->insertGetId([
            'todo_id' => $todoId, 'customer_id' => $customerId, 'flow_status' => 'belum', 'next_step_no' => 1, ...$extra,
        ]);
    }

    /** @return array<string, mixed>|string */
    private function mcp(string $tool, User $user, array $args): array|string
    {
        $response = FairTrackServer::actingAs($user)->tool($tool, $args);
        $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();
        if (isset($raw['error'])) {
            return (string) $raw['error']['message'];
        }
        $text = $raw['result']['content'][0]['text'];

        return ($raw['result']['isError'] ?? false) ? $text : json_decode($text, true, 512, JSON_THROW_ON_ERROR);
    }

    public function test_add_ke_cs_lama_dan_baru_lewati_dobel_dan_dead_note_terisi(): void
    {
        $prog = $this->makeProgram('G1 Follow Up');
        $todoAsiah = $this->makeTodo($prog, $this->asiah);
        $cOld = $this->makeCustomer('Lama', '628111000001');
        $this->addRow($todoAsiah, $cOld, ['sort_order' => 4]);
        $cNew1 = $this->makeCustomer('Baru Satu', '628111000002');
        $cNew2 = $this->makeCustomer('Baru Dua', '628111000003');
        $cDead = $this->makeCustomer('Mati', '628111000004');
        DB::table('dead_customers')->insert(['customer_id' => $cDead, 'category' => 'dead', 'status' => 'belum_ditindak']);

        $args = [
            'action' => 'add_customers', 'program_id' => $prog,
            'items' => [
                ['customer_id' => $cOld, 'cs_name' => 'Siti Asiah', 'note' => 'x'],
                ['customer_id' => $cNew1, 'cs_name' => 'Siti Asiah', 'note' => 'Pesan satu A', 'script_code' => 'AM-N1'],
                ['customer_phone' => '0811-1000-003', 'user_id' => $this->dwi->id, 'note' => 'Pesan satu B'],
                ['customer_id' => $cDead, 'cs_name' => 'dwi'],
            ],
        ];

        // Pratinjau tidak menulis.
        $preview = $this->mcp(ManageCsTodoCustomersTool::class, $this->owner, $args);
        $this->assertFalse($preview['applied']);
        $this->assertSame(2, $preview['totals']['ditambah']);
        $this->assertSame(1, DB::table('todo_customers')->count());
        $statuses = collect($preview['warnings'])->pluck('status')->sort()->values()->all();
        $this->assertSame(['already_in_program', 'dead'], $statuses);

        $res = $this->mcp(ManageCsTodoCustomersTool::class, $this->owner, [...$args, 'apply' => true]);
        $this->assertTrue($res['applied']);
        $this->assertSame(1, $res['totals']['todos_baru']);

        $r1 = DB::table('todo_customers')->where('customer_id', $cNew1)->first();
        $this->assertSame($todoAsiah, (int) $r1->todo_id);
        $this->assertSame('Pesan satu A', $r1->note);
        $this->assertSame('AM-N1', $r1->script_code);
        $this->assertSame(5, (int) $r1->sort_order);
        $this->assertSame('belum', $r1->flow_status);
        $this->assertSame(1, (int) $r1->next_step_no);

        $r2 = DB::table('todo_customers')->where('customer_id', $cNew2)->first();
        $todoDwi = DB::table('todos')->where('id', $r2->todo_id)->first();
        $this->assertSame($prog, (int) $todoDwi->program_id);
        $this->assertSame($this->dwi->id, (int) $todoDwi->user_id);
        $this->assertSame('Pesan satu B', $r2->note);
        $this->assertFalse(DB::table('todo_customers')->where('customer_id', $cDead)->exists());
        $this->assertSame(1, DB::table('todo_programs')->count());
    }

    public function test_overlap_cp_dilewati_dengan_sumber_kecuali_include(): void
    {
        $prog = $this->makeProgram('P');
        $c = $this->makeCustomer('Cp', '628111000010');
        $fu = DB::table('follow_ups')->insertGetId([
            'customer_id' => $c, 'stage' => 2, 'status' => 'skip', 'scheduled_date' => '2025-01-05',
        ]);
        $args = ['action' => 'add_customers', 'program_id' => $prog, 'items' => [['customer_id' => $c, 'user_id' => $this->asiah->id]]];

        $preview = $this->mcp(ManageCsTodoCustomersTool::class, $this->owner, $args);
        $this->assertSame(0, $preview['totals']['ditambah']);
        $w = $preview['warnings'][0];
        $this->assertSame('overlap_cp', $w['status']);
        $this->assertStringContainsString("follow_ups #{$fu}", $w['keterangan']);
        $this->assertStringContainsString('status skip', $w['keterangan']);

        $inc = $this->mcp(ManageCsTodoCustomersTool::class, $this->owner, [...$args, 'include_overlap_cp' => true]);
        $this->assertSame(1, $inc['totals']['ditambah']);
    }

    public function test_remove_tolak_baris_dihubungi_tanpa_force_dan_mark_dead_web(): void
    {
        $prog = $this->makeProgram('P');
        $todo = $this->makeTodo($prog, $this->asiah);
        $a = $this->addRow($todo, $this->makeCustomer('A', '628111000020'));
        $b = $this->addRow($todo, $this->makeCustomer('B', '628111000021'), ['flow_status' => 'p1_sent', 'contacted_at' => now()]);

        $res = $this->actingAs($this->lead)->postJson("/api/lead/todo-programs/{$prog}/customers/remove", [
            'mode' => 'remove', 'todo_customer_ids' => [$a, $b],
        ])->assertOk();
        $this->assertCount(1, $res->json('removed'));
        $this->assertSame('sudah_dihubungi', $res->json('skipped.0.status'));
        $this->assertFalse(DB::table('todo_customers')->where('id', $a)->exists());
        $this->assertTrue(DB::table('todo_customers')->where('id', $b)->exists());

        $this->actingAs($this->lead)->postJson("/api/lead/todo-programs/{$prog}/customers/remove", [
            'mode' => 'mark_dead', 'todo_customer_ids' => [$b], 'note' => 'Salah sasaran',
        ])->assertOk()->assertJsonPath('marked_dead', 1);
        $row = DB::table('todo_customers')->find($b);
        $this->assertSame('dead', $row->flow_status);
        $this->assertSame('Salah sasaran', $row->cs_note);

        $this->actingAs($this->lead)->postJson("/api/lead/todo-programs/{$prog}/customers/remove", [
            'mode' => 'remove', 'todo_customer_ids' => [$b], 'force_contacted' => true,
        ])->assertOk();
        $this->assertFalse(DB::table('todo_customers')->where('id', $b)->exists());

        // Akun CS tidak boleh memakai endpoint Lead.
        $status = $this->actingAs($this->asiah)->postJson("/api/lead/todo-programs/{$prog}/customers/remove", [
            'mode' => 'remove', 'todo_customer_ids' => [$a],
        ])->status();
        $this->assertContains($status, [401, 403]);
    }

    public function test_move_baris_utuh_lewati_duplikat_dan_rapikan_sumber(): void
    {
        $target = $this->makeProgram('G1 asli');
        $source = $this->makeProgram('G1 salah');
        $tTarget = $this->makeTodo($target, $this->asiah);
        $tSourceA = $this->makeTodo($source, $this->asiah);
        $tSourceD = $this->makeTodo($source, $this->dwi);

        $dup = $this->makeCustomer('Dup', '628111000030');
        $this->addRow($tTarget, $dup, ['sort_order' => 1]);
        $r1 = $this->addRow($tSourceA, $this->makeCustomer('M1', '628111000031'), [
            'note' => 'Pesan 1 asli', 'cs_note' => 'catatan', 'script_code' => 'AM-N1',
            'flow_status' => 'p1_sent', 'contacted_at' => now(), 'next_step_no' => 2, 'sort_order' => 9,
        ]);
        DB::table('todo_customer_events')->insert(['todo_customer_id' => $r1, 'kind' => 'sent', 'step_no' => 1, 'created_at' => now()]);
        $r2 = $this->addRow($tSourceA, $dup);
        $r3 = $this->addRow($tSourceD, $this->makeCustomer('M3', '628111000033'), ['note' => 'P1 dwi']);

        $args = [
            'action' => 'move_customers', 'todo_customer_ids' => [$r1, $r2, $r3],
            'target_program_id' => $target, 'close_empty_source' => true,
        ];
        $preview = $this->mcp(ManageCsTodoCustomersTool::class, $this->owner, $args);
        $this->assertFalse($preview['applied']);
        $this->assertSame(2, $preview['totals']['dipindah']);
        $this->assertSame($tSourceA, (int) DB::table('todo_customers')->find($r1)->todo_id);

        $this->mcp(ManageCsTodoCustomersTool::class, $this->owner, [...$args, 'apply' => true]);

        $m1 = DB::table('todo_customers')->find($r1);
        $this->assertSame($tTarget, (int) $m1->todo_id);
        $this->assertSame('Pesan 1 asli', $m1->note);
        $this->assertSame('catatan', $m1->cs_note);
        $this->assertSame('AM-N1', $m1->script_code);
        $this->assertSame('p1_sent', $m1->flow_status);
        $this->assertNotNull($m1->contacted_at);
        $this->assertSame(2, (int) $m1->next_step_no);
        $this->assertSame(2, (int) $m1->sort_order);
        $this->assertSame(1, DB::table('todo_customer_events')->where('todo_customer_id', $r1)->where('kind', 'sent')->count());
        $this->assertSame(1, DB::table('todo_customer_events')->where('todo_customer_id', $r1)->where('kind', 'reassign')->count());

        // Duplikat tetap di sumber, jadi To Do sumber Asiah tidak kosong dan program sumber tidak ditutup.
        $this->assertSame($tSourceA, (int) DB::table('todo_customers')->find($r2)->todo_id);
        $this->assertTrue(DB::table('todos')->where('id', $tSourceA)->exists());
        $this->assertFalse(DB::table('todos')->where('id', $tSourceD)->exists());
        $this->assertSame('aktif', DB::table('todo_programs')->find($source)->status);

        $m3 = DB::table('todo_customers')->find($r3);
        $newTodo = DB::table('todos')->find($m3->todo_id);
        $this->assertSame($target, (int) $newTodo->program_id);
        $this->assertSame($this->dwi->id, (int) $newTodo->user_id);
        $this->assertSame('P1 dwi', $m3->note);

        // Keluarkan duplikat lalu rapikan lewat web: program sumber kosong ditutup.
        DB::table('todo_customers')->where('id', $r2)->delete();
        $r4 = $this->addRow($tSourceA, $this->makeCustomer('M4', '628111000034'));
        $this->actingAs($this->lead)->postJson("/api/lead/todo-programs/{$source}/customers/move", [
            'todo_customer_ids' => [$r4], 'target_program_id' => $target, 'close_empty_source' => true,
        ])->assertOk()->assertJsonPath('program_sumber_kosong', [$source]);
        $this->assertFalse(DB::table('todos')->where('id', $tSourceA)->exists());
        $this->assertSame('selesai', DB::table('todo_programs')->find($source)->status);
    }

    public function test_mcp_brand_scope_ditolak_lintas_brand(): void
    {
        $prog = $this->makeProgram('Amura P');
        $c = $this->makeCustomer('A', '628111000040');
        $admin = $this->makeUser('lead_reglow', 'admin', ['brand_scope' => 'reglow']);
        [, $plain] = McpToken::issue($admin, 'todo', [McpToken::ABILITY_READ, McpToken::ABILITY_TODO]);

        $res = $this->withToken($plain)->postJson('/mcp', ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/call', 'params' => [
            'name' => 'manage_cs_todo_customers',
            'arguments' => ['action' => 'add_customers', 'program_id' => $prog, 'items' => [['customer_id' => $c, 'user_id' => $this->asiah->id]], 'apply' => true],
        ]])->assertOk()->json('result');
        $this->assertTrue($res['isError'] ?? false);
        $this->assertStringContainsString('hanya boleh menulis di brand reglow', $res['content'][0]['text']);
        $this->assertSame(0, DB::table('todo_customers')->count());
    }

    public function test_assign_cs_todos_dengan_program_id_tidak_membuat_program_baru(): void
    {
        $prog = $this->makeProgram('G1 Follow Up Luar CP3');
        $todo = $this->makeTodo($prog, $this->asiah);
        $c1 = $this->makeCustomer('X', '628111000050');
        $c2 = $this->makeCustomer('Y', '628111000051');

        $res = $this->mcp(AssignCsTodosTool::class, $this->owner, [
            'brand' => 'amura', 'program_id' => $prog, 'assign_mode' => 'explicit', 'apply' => true,
            'customers' => [
                ['customer_id' => $c1, 'cs_name' => 'Siti Asiah', 'note' => 'Halo X'],
                ['customer_id' => $c2, 'cs_name' => 'Dwi Lestari', 'note' => 'Halo Y'],
            ],
        ]);
        $this->assertTrue($res['applied']);
        $this->assertSame(2, $res['totals']['customers_baru']);
        $this->assertSame(1, DB::table('todo_programs')->count());
        $this->assertSame($todo, (int) DB::table('todo_customers')->where('customer_id', $c1)->value('todo_id'));
        $this->assertSame('Halo Y', DB::table('todo_customers')->where('customer_id', $c2)->value('note'));
        $this->assertSame(2, DB::table('todos')->where('program_id', $prog)->count());

        $wrong = $this->mcp(AssignCsTodosTool::class, $this->owner, [
            'brand' => 'reglow', 'program_id' => $prog, 'customers' => [['customer_id' => $c1, 'cs_name' => 'Siti Asiah']],
        ]);
        $this->assertIsString($wrong);
        $this->assertStringContainsString('bukan reglow', $wrong);
    }

    public function test_web_add_pratinjau_lalu_simpan_dan_cari_customer(): void
    {
        $prog = $this->makeProgram('P');
        $c = $this->makeCustomer('Rina Web', '628111000060');

        $this->actingAs($this->lead)->getJson("/api/lead/todo-programs/{$prog}/customer-search?q=rina")
            ->assertOk()->assertJsonPath('customers.0.id', $c)->assertJsonPath('customers.0.in_program', false);
        $this->actingAs($this->lead)->getJson("/api/lead/todo-programs/{$prog}/customer-search?q=0811-1000-060")
            ->assertOk()->assertJsonPath('customers.0.id', $c);

        $payload = ['items' => [['customer_id' => $c, 'user_id' => $this->asiah->id]]];
        $this->actingAs($this->lead)->postJson("/api/lead/todo-programs/{$prog}/customers/add", $payload)
            ->assertOk()->assertJsonPath('applied', false)->assertJsonPath('added', 1);
        $this->assertSame(0, DB::table('todo_customers')->count());

        $this->actingAs($this->lead)->postJson("/api/lead/todo-programs/{$prog}/customers/add", [...$payload, 'apply' => true])
            ->assertCreated()->assertJsonPath('added', 1);
        $this->assertSame(1, DB::table('todo_customers')->count());
    }

    /** Kasus nyata handoff E (program #5 ke #3, 40 baris, 7 CS), dibangun ulang karena verify tidak punya datanya. */
    public function test_kasus_nyata_40_baris_tujuh_cs_pindah_dan_program_sumber_ditutup(): void
    {
        $target = $this->makeProgram('G1 Follow Up Luar CP3');
        $source = $this->makeProgram('G1 duplikat');
        $plan = [
            'Dwi Lestari' => 16, 'Melisa' => 12, 'Fetiya Rahmawati' => 4, 'Nurul Khadijah' => 1,
            'Putri Fauziah' => 4, 'Siti Asiah' => 2, 'Maudy Fitri Fazriani' => 1,
        ];
        $rowIds = [];
        $targetTodos = [];
        $sourceTodos = [];
        $n = 0;
        foreach ($plan as $name => $count) {
            $cs = $name === 'Siti Asiah' ? $this->asiah : ($name === 'Dwi Lestari' ? $this->dwi
                : $this->makeUser(strtolower(strtok($name, ' ')), 'cs', ['display_name' => $name, 'brand_scope' => 'amura']));
            $targetTodos[$name] = $this->makeTodo($target, $cs);
            $sourceTodos[$name] = $this->makeTodo($source, $cs);
            $this->addRow($targetTodos[$name], $this->makeCustomer("Lama {$name}", '62820000'.sprintf('%04d', ++$n)), ['sort_order' => 1]);
            for ($i = 0; $i < $count; $i++) {
                $rowIds[] = $this->addRow($sourceTodos[$name], $this->makeCustomer("Pindah {$n}", '62821000'.sprintf('%04d', ++$n)), [
                    'note' => "Pesan 1 untuk {$n}", 'sort_order' => $i + 1,
                ]);
            }
        }
        $this->assertCount(40, $rowIds);

        $res = $this->mcp(ManageCsTodoCustomersTool::class, $this->owner, [
            'action' => 'move_customers', 'todo_customer_ids' => $rowIds, 'target_program_id' => $target,
            'close_empty_source' => true, 'apply' => true,
        ]);
        $this->assertTrue($res['applied']);
        $this->assertSame(40, $res['totals']['dipindah']);

        foreach ($plan as $name => $count) {
            $this->assertSame($count + 1, DB::table('todo_customers')->where('todo_id', $targetTodos[$name])->count(), $name);
            $this->assertFalse(DB::table('todos')->where('id', $sourceTodos[$name])->exists(), $name);
        }
        $this->assertSame(47, DB::table('todo_customers as tc')->join('todos as t', 't.id', '=', 'tc.todo_id')->where('t.program_id', $target)->count());
        $this->assertSame(0, DB::table('todo_customers')->whereIn('id', $rowIds)->whereNull('note')->count());
        $this->assertSame('selesai', DB::table('todo_programs')->find($source)->status);
        // Tiap CS tinggal satu kartu To Do aktif.
        $this->assertSame(7, DB::table('todos')->where('status', '<>', 'selesai')->count());
    }
}
