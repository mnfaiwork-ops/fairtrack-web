<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\LinkTodosToProgramTool;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class LinkTodosToProgramToolTest extends TestCase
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

    /** @return array<string, mixed> */
    private function callTool(User $user, array $args): array
    {
        $response = FairTrackServer::actingAs($user)->tool(LinkTodosToProgramTool::class, $args);
        $response->assertOk();
        $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();

        return json_decode($raw['result']['content'][0]['text'], true, 512, JSON_THROW_ON_ERROR);
    }

    /** @return array{0: int, 1: array<int, int>} [todo_id, todo_customer_ids] */
    private function legacyTodo(User $cs, string $title, array $rows): array
    {
        $todoId = DB::table('todos')->insertGetId([
            'title' => $title, 'brand' => 'amura', 'cs_name' => $cs->display_name, 'user_id' => $cs->id,
            'status' => 'belum', 'priority' => 'tinggi', 'deadline' => '2026-12-10',
            'created_at' => '2026-12-09 09:00:00+07',
        ]);
        $ids = [];
        foreach ($rows as $i => $r) {
            $custId = DB::table('customers')->insertGetId([
                'customer_phone' => $r['phone'], 'customer_name' => 'Cust '.$i, 'brand' => 'amura',
            ]);
            $ids[] = DB::table('todo_customers')->insertGetId([
                'todo_id' => $todoId, 'customer_id' => $custId, 'note' => 'Halo Bunda',
                'cs_name' => $cs->display_name, 'status' => $r['status'] ?? null,
                'contacted_at' => $r['contacted_at'] ?? null,
                'contacted_by' => isset($r['contacted_at']) ? $cs->id : null,
            ]);
        }

        return [$todoId, $ids];
    }

    public function test_pratinjau_tidak_menulis_lalu_apply_menautkan_dan_memetakan_progres(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $asiah = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        $dwi = $this->makeUser('dwi', 'cs', ['display_name' => 'Dwi Lestari', 'brand_scope' => 'amura']);
        $title = 'Follow Up First Customer (New) - Batch 1 (9 Des)';

        [$t1, $rows1] = $this->legacyTodo($asiah, $title, [
            ['phone' => '6281200000001'],
            ['phone' => '6281200000002', 'contacted_at' => '2026-12-09 10:00:00+07'],
            ['phone' => '6281200000003', 'contacted_at' => '2026-12-09 11:00:00+07', 'status' => 'konsultasi'],
            ['phone' => '6281200000004', 'contacted_at' => '2026-12-09 12:00:00+07', 'status' => 'closing'],
        ]);
        [$t2, $rows2] = $this->legacyTodo($dwi, $title, [
            ['phone' => '6281200000005', 'contacted_at' => '2026-12-10 09:00:00+07', 'status' => 'tidak_respon'],
            ['phone' => '6281200000006'],
        ]);

        $args = [
            'todo_ids' => [$t1, $t2],
            'scripts' => [
                ['code' => 'AM-N1', 'step_no' => 1, 'body' => 'Halo Bunda [nama], aku [nama CS]'],
                ['code' => 'AM-N1', 'step_no' => 2, 'body' => 'Bunda [nama], tips kecil'],
            ],
            'customers' => [
                ['customer_phone' => '081200000001', 'sort_order' => 2, 'script_code' => 'AM-N1'],
                ['customer_phone' => '6281200000002', 'sort_order' => 1, 'script_code' => 'AM-N2'],
                ['customer_phone' => '6289999999999', 'sort_order' => 9],
            ],
        ];

        $preview = $this->callTool($owner, $args);
        $this->assertFalse($preview['applied']);
        $this->assertSame('buat_baru', $preview['program']['aksi']);
        $this->assertSame($title, $preview['program']['name']);
        $this->assertSame('2026-12-09', $preview['program']['starts_on']);
        $this->assertSame(1, $preview['totals']['customers_map_tidak_cocok']);
        $this->assertSame(['belum' => 1, 'p1_sent' => 1, 'replied' => 1, 'reordered' => 1], $preview['changes'][0]['status_alur']);
        $this->assertSame(0, DB::table('todo_programs')->count());
        $this->assertSame(2, DB::table('todos')->whereNull('program_id')->count());

        $result = $this->callTool($owner, [...$args, 'apply' => true]);
        $this->assertTrue($result['applied']);
        $program = DB::table('todo_programs')->first();
        $this->assertSame('amura', $program->brand);
        $this->assertSame('aktif', $program->status);
        $this->assertSame(2, DB::table('todo_program_steps')->where('program_id', $program->id)->count());
        $this->assertSame(7, DB::table('todo_program_statuses')->where('program_id', $program->id)->count());
        $this->assertSame(2, DB::table('todo_program_scripts')->where('program_id', $program->id)->count());
        $this->assertSame(2, DB::table('todos')->where('program_id', $program->id)->count());

        $tc = DB::table('todo_customers')->get()->keyBy('id');
        $this->assertSame(2, (int) $tc[$rows1[0]]->sort_order);
        $this->assertSame('AM-N1', $tc[$rows1[0]]->script_code);
        $this->assertSame('belum', $tc[$rows1[0]]->flow_status);
        $this->assertSame(1, (int) $tc[$rows1[0]]->next_step_no);

        $this->assertSame(1, (int) $tc[$rows1[1]]->sort_order);
        $this->assertSame('p1_sent', $tc[$rows1[1]]->flow_status);
        $this->assertSame(2, (int) $tc[$rows1[1]]->next_step_no);
        $this->assertSame('2026-12-12', substr((string) $tc[$rows1[1]]->next_due_on, 0, 10));

        $this->assertSame('replied', $tc[$rows1[2]]->flow_status);
        $this->assertSame('reordered', $tc[$rows1[3]]->flow_status);
        $this->assertSame('no_response', $tc[$rows2[0]]->flow_status);
        $this->assertSame(2, (int) $tc[$rows2[1]]->sort_order);

        // Event sent untuk 4 baris yang sudah dichat, tidak dobel saat diulang
        $this->assertSame(4, DB::table('todo_customer_events')->where('kind', 'sent')->count());

        $again = $this->callTool($owner, [...$args, 'program_id' => $program->id, 'apply' => true]);
        $this->assertTrue($again['applied']);
        $this->assertSame(1, DB::table('todo_programs')->count());
        $this->assertSame(4, DB::table('todo_customer_events')->count());
        $this->assertSame('p1_sent', DB::table('todo_customers')->where('id', $rows1[1])->value('flow_status'));

        // Tampil di daftar program CS
        $list = $this->actingAs($asiah)->getJson('/api/todo-programs')->assertOk()->json();
        $this->assertStringContainsString($title, json_encode($list));
    }

    public function test_tolak_brand_campur_dan_todo_di_program_lain(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $cs = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        [$t1] = $this->legacyTodo($cs, 'A', [['phone' => '6281200000011']]);
        $t2 = DB::table('todos')->insertGetId(['title' => 'A', 'brand' => 'reglow', 'cs_name' => 'X', 'status' => 'belum']);

        $res = FairTrackServer::actingAs($owner)->tool(LinkTodosToProgramTool::class, ['todo_ids' => [$t1, $t2], 'apply' => true]);
        $res->assertHasErrors();
        $this->assertSame(0, DB::table('todo_programs')->count());

        $pid = DB::table('todo_programs')->insertGetId(['brand' => 'amura', 'name' => 'Lain', 'starts_on' => '2026-12-01', 'status' => 'aktif']);
        DB::table('todos')->where('id', $t1)->update(['program_id' => $pid]);
        $res = FairTrackServer::actingAs($owner)->tool(LinkTodosToProgramTool::class, ['todo_ids' => [$t1], 'apply' => true]);
        $res->assertHasErrors();
    }

    public function test_non_owner_ditolak(): void
    {
        $admin = $this->makeUser('lead1', 'admin');
        $cs = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        [$t1] = $this->legacyTodo($cs, 'A', [['phone' => '6281200000021']]);

        FairTrackServer::actingAs($admin)->tool(LinkTodosToProgramTool::class, ['todo_ids' => [$t1], 'apply' => true]);
        $this->assertSame(0, DB::table('todo_programs')->count());
        $this->assertNull(DB::table('todos')->where('id', $t1)->value('program_id'));
    }
}
