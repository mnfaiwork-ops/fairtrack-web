<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Read\GetTodoProgramsTool;
use App\Mcp\Tools\Write\LinkTodosToProgramTool;
use App\Mcp\Tools\Write\ManageTodoProgramTool;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * get_todo_programs (baca progres program) dan manage_todo_program (tutup, deadline, naskah, pindah customer).
 */
class TodoProgramMcpToolsTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;

    private User $asiah;

    private User $dwi;

    private int $programId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->owner = $this->makeUser('fai', 'owner');
        $this->asiah = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        $this->dwi = $this->makeUser('dwi', 'cs', ['display_name' => 'Dwi Lestari', 'brand_scope' => 'amura']);

        $todoId = DB::table('todos')->insertGetId([
            'title' => 'Batch Uji', 'brand' => 'amura', 'cs_name' => 'Siti Asiah', 'user_id' => $this->asiah->id,
            'status' => 'belum', 'priority' => 'tinggi', 'deadline' => '2026-12-20', 'created_at' => '2026-12-09 09:00:00+07',
        ]);
        foreach ([now()->subDay(), null, null, null] as $i => $at) {
            $custId = DB::table('customers')->insertGetId([
                'customer_phone' => '6281300000'.$i, 'customer_name' => "Cust {$i}", 'brand' => 'amura',
            ]);
            DB::table('todo_customers')->insert([
                'todo_id' => $todoId, 'customer_id' => $custId, 'cs_name' => 'Siti Asiah',
                'contacted_at' => $at, 'contacted_by' => $at ? $this->asiah->id : null,
            ]);
        }
        $this->mcp(LinkTodosToProgramTool::class, $this->owner, [
            'todo_ids' => [$todoId], 'apply' => true,
            'scripts' => [['code' => 'AM-N1', 'step_no' => 1, 'body' => 'Halo [nama]']],
            'customers' => [['customer_phone' => '62813000000', 'sort_order' => 1, 'script_code' => 'AM-N1']],
        ]);
        $this->programId = (int) DB::table('todo_programs')->value('id');
    }

    private function makeUser(string $username, string $role, array $extra = []): User
    {
        return User::create([
            'username' => $username, 'display_name' => $extra['display_name'] ?? ucfirst($username),
            'password_hash' => Hash::make('rahasia123'), 'role' => $role, 'is_active' => true,
            'must_change_password' => false, ...$extra,
        ]);
    }

    /** @return array<string, mixed>|string hasil JSON, atau teks galat */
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

    public function test_baca_daftar_detail_dan_customer_tanpa_menulis(): void
    {
        $list = $this->mcp(GetTodoProgramsTool::class, $this->owner, []);
        $this->assertSame(1, $list['total']);
        $this->assertSame(4, $list['programs'][0]['total_customers']);
        $this->assertSame(1, $list['programs'][0]['contacted']);

        $detail = $this->mcp(GetTodoProgramsTool::class, $this->owner, ['program_id' => $this->programId]);
        $this->assertSame('Siti Asiah', $detail['by_cs'][0]['cs_name']);
        $this->assertSame(3, collect($detail['positions'])->firstWhere('key', 'belum')['count']);
        $this->assertSame('Halo [nama]', $detail['scripts_text'][0]['body']);
        $this->assertArrayNotHasKey('customers', $detail);

        $cust = $this->mcp(GetTodoProgramsTool::class, $this->owner, ['program_id' => $this->programId, 'customer_filter' => 'belum']);
        $this->assertSame(3, $cust['customers']['total']);

        $this->assertStringContainsString('customer_filter harus', $this->mcp(GetTodoProgramsTool::class, $this->owner, ['program_id' => $this->programId, 'customer_filter' => 'x']));
        $this->assertStringContainsString('tidak ditemukan', $this->mcp(GetTodoProgramsTool::class, $this->owner, ['program_id' => 999]));

        $lead = $this->makeUser('lead', 'admin', ['brand_scope' => 'reglow']);
        $this->assertSame(0, $this->mcp(GetTodoProgramsTool::class, $lead, ['brand' => 'amura'])['total']);
        $this->assertStringContainsString('brand reglow', $this->mcp(GetTodoProgramsTool::class, $lead, ['program_id' => $this->programId]));
    }

    public function test_deadline_per_cs_tidak_mengubah_program(): void
    {
        $base = ['program_id' => $this->programId, 'action' => 'set_deadline'];
        $todoId = (int) DB::table('todos')->where('program_id', $this->programId)->value('id');
        $progDeadline = DB::table('todo_programs')->value('deadline');

        $preview = $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$base, 'deadline' => '2026-12-20', 'todo_ids' => [$todoId]]);
        $this->assertFalse($preview['applied']);
        $this->assertSame('Siti Asiah', $preview['changes'][0]['cs']);
        $this->assertSame('per_cs', $preview['scope']);

        $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$base, 'deadline' => '2026-12-20', 'todo_ids' => [$todoId], 'apply' => true]);
        $this->assertSame('2026-12-20', DB::table('todos')->where('id', $todoId)->value('deadline'));
        $this->assertSame($progDeadline, DB::table('todo_programs')->value('deadline'));

        $detail = $this->mcp(GetTodoProgramsTool::class, $this->owner, ['program_id' => $this->programId]);
        $this->assertSame('2026-12-20', $detail['by_cs'][0]['deadline']);

        $this->actingAs($this->asiah);
        $list = $this->getJson('/api/todo-programs')->assertOk()->json('programs');
        $this->assertSame('2026-12-20', $list[0]['deadline']);

        $this->assertStringContainsString('bukan milik program', $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$base, 'deadline' => '2026-12-20', 'todo_ids' => [999999]]));
    }

    public function test_deadline_naskah_dan_pindah_customer_pratinjau_lalu_apply(): void
    {
        $base = ['program_id' => $this->programId];

        $preview = $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$base, 'action' => 'set_deadline', 'deadline' => '2026-12-31']);
        $this->assertFalse($preview['applied']);
        $this->assertSame('2026-12-31', $preview['changes'][0]['deadline_baru']);
        $this->assertNotSame('2026-12-31', DB::table('todo_programs')->value('deadline'));
        $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$base, 'action' => 'set_deadline', 'deadline' => '2026-12-31', 'apply' => true]);
        $this->assertSame('2026-12-31', DB::table('todo_programs')->value('deadline'));
        $this->assertSame(['2026-12-31'], DB::table('todos')->where('program_id', $this->programId)->pluck('deadline')->all());
        $this->assertStringContainsString('sebelum tanggal mulai', $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$base, 'action' => 'set_deadline', 'deadline' => '2026-01-01']));

        $scripts = [
            ['code' => 'AM-N1', 'step_no' => 1, 'body' => 'Halo [nama], apa kabar'],
            ['code' => 'AM-N1', 'step_no' => 2, 'body' => 'Pesan kedua'],
        ];
        $preview = $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$base, 'action' => 'update_scripts', 'scripts' => $scripts]);
        $this->assertSame(['ubah', 'baru'], array_column($preview['changes'], 'aksi'));
        $this->assertSame('Halo [nama]', $preview['changes'][0]['body_lama']);
        $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$base, 'action' => 'update_scripts', 'scripts' => $scripts, 'apply' => true]);
        $this->assertSame('Halo [nama], apa kabar', DB::table('todo_program_scripts')->where('code', 'AM-N1')->where('step_no', 1)->value('body'));

        $args = [...$base, 'action' => 'reassign', 'source_cs' => 'siti asiah', 'target_cs' => 'Dwi Lestari', 'count' => 5];
        $preview = $this->mcp(ManageTodoProgramTool::class, $this->owner, $args);
        $this->assertSame(3, $preview['total_pindah']);
        $this->assertSame(['belum' => 3], $preview['changes'][0]['status']);
        $this->assertStringContainsString('kurang dari count 5', $preview['warnings'][0]);
        $this->assertSame(0, DB::table('todos')->where('user_id', $this->dwi->id)->count());

        $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$args, 'apply' => true]);
        $dwiTodo = DB::table('todos')->where('program_id', $this->programId)->where('user_id', $this->dwi->id)->value('id');
        $this->assertSame(3, DB::table('todo_customers')->where('todo_id', $dwiTodo)->count());
        $this->assertSame(3, DB::table('todo_customer_events')->where('kind', 'reassign')->count());

        $this->assertStringContainsString('tidak ditemukan', $this->mcp(ManageTodoProgramTool::class, $this->owner, [...$args, 'target_cs' => 'Tidak Ada']));
    }

    public function test_tutup_program_mengunci_aksi_lain_dan_brand_scope_admin(): void
    {
        $lead = $this->makeUser('lead', 'admin', ['brand_scope' => 'reglow']);
        $this->mcp(ManageTodoProgramTool::class, $lead, ['program_id' => $this->programId, 'action' => 'close', 'apply' => true]);
        $this->assertSame('aktif', DB::table('todo_programs')->value('status'));

        $preview = $this->mcp(ManageTodoProgramTool::class, $this->owner, ['program_id' => $this->programId, 'action' => 'close']);
        $this->assertSame(4, $preview['changes'][0]['belum_selesai']);
        $this->assertStringContainsString('hilang dari antrean CS', $preview['warnings'][0]);
        $this->assertSame('aktif', DB::table('todo_programs')->value('status'));

        $this->mcp(ManageTodoProgramTool::class, $this->owner, ['program_id' => $this->programId, 'action' => 'close', 'apply' => true]);
        $this->assertSame('selesai', DB::table('todo_programs')->value('status'));
        $this->assertSame(['selesai'], DB::table('todos')->where('program_id', $this->programId)->distinct()->pluck('status')->all());

        $this->assertStringContainsString('sudah selesai', $this->mcp(ManageTodoProgramTool::class, $this->owner, ['program_id' => $this->programId, 'action' => 'set_deadline', 'deadline' => '2026-12-31']));
        $this->mcp(ManageTodoProgramTool::class, $this->owner, ['program_id' => $this->programId, 'action' => 'set_attribution_days', 'attribution_days' => 30, 'apply' => true]);
        $this->assertSame(30, (int) DB::table('todo_programs')->value('attribution_days'));
    }
}
