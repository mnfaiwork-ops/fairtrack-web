<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\RecordCsWorkTool;
use App\Models\User;
use App\TodoProgram\TodoProgramSupport;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * record_cs_work: kerja CS dari sheet manual dicatat atas nama CS-nya dengan jam aslinya.
 */
class RecordCsWorkToolTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;

    private User $indah;

    protected function setUp(): void
    {
        parent::setUp();
        $this->owner = $this->makeUser('fai', 'owner');
        $this->indah = $this->makeUser('indah', 'cs', ['display_name' => 'Indah', 'brand_scope' => 'reglow']);
    }

    private function makeUser(string $username, string $role, array $extra = []): User
    {
        return User::create([
            'username' => $username, 'display_name' => $extra['display_name'] ?? ucfirst($username),
            'password_hash' => Hash::make('rahasia123'), 'role' => $role, 'is_active' => true,
            'must_change_password' => false, ...$extra,
        ]);
    }

    /** @return array<string, mixed>|string */
    private function mcp(array $args): array|string
    {
        $response = FairTrackServer::actingAs($this->owner)->tool(RecordCsWorkTool::class, $args);
        $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();
        if (isset($raw['error'])) {
            return (string) $raw['error']['message'];
        }
        $text = $raw['result']['content'][0]['text'];

        return ($raw['result']['isError'] ?? false) ? $text : json_decode($text, true, 512, JSON_THROW_ON_ERROR);
    }

    private function customer(string $phone): int
    {
        return DB::table('customers')->insertGetId(['customer_phone' => $phone, 'customer_name' => "C{$phone}", 'brand' => 'reglow']);
    }

    /** Order dengan CP4 + CP5 di onboarding. */
    private function order(int $custId, array $cp4 = ['status' => 'belum'], array $cp5 = ['status' => 'belum']): int
    {
        $orderId = DB::table('orders')->insertGetId(['customer_id' => $custId, 'brand' => 'reglow', 'order_at' => '2026-10-20 10:00:00+07', 'cs_retention_name' => 'Indah']);
        foreach ([35 => $cp4, 39 => $cp5] as $stage => $fields) {
            DB::table('onboarding')->insert(['order_id' => $orderId, 'customer_id' => $custId, 'stage' => $stage, 'scheduled_date' => '2026-12-12', ...$fields]);
        }

        return $orderId;
    }

    /** Program Reglow aktif dengan langkah dan status bawaan; satu To Do milik Indah. @return array{0:int,1:int} */
    private function program(): array
    {
        $programId = DB::table('todo_programs')->insertGetId(['brand' => 'reglow', 'name' => 'FU First', 'starts_on' => '2026-12-10', 'status' => 'aktif', 'created_at' => now(), 'updated_at' => now()]);
        foreach (TodoProgramSupport::DEFAULT_STEPS as $s) {
            DB::table('todo_program_steps')->insert([...$s, 'program_id' => $programId, 'created_at' => now(), 'updated_at' => now()]);
        }
        foreach (TodoProgramSupport::DEFAULT_STATUSES as $s) {
            DB::table('todo_program_statuses')->insert([...$s, 'program_id' => $programId]);
        }
        $todoId = DB::table('todos')->insertGetId(['title' => 'FU First - Indah', 'brand' => 'reglow', 'status' => 'belum', 'program_id' => $programId, 'user_id' => $this->indah->id]);

        return [$programId, $todoId];
    }

    public function test_cp_pratinjau_lalu_apply_atas_nama_cs_dan_jam_asli(): void
    {
        $custA = $this->customer('6281200000001');
        $a = $this->order($custA);
        $b = $this->order($this->customer('6281200000002'), ['status' => 'belum'], ['status' => 'sudah', 'completed_at' => '2026-12-14 08:52:00+07', 'completed_by' => $this->indah->id]);
        $args = ['brand' => 'reglow', 'cp' => [
            ['key' => "onboarding:{$a}:39", 'cs' => 'CS Indah', 'done_at' => '2026-12-12 15:00', 'contact_status' => 'follow_up_promo'],
            ['key' => "onboarding:{$b}:39", 'cs' => 'CS Indah', 'done_at' => '2026-12-12'],
            ['key' => "onboarding:{$a}:30", 'cs' => 'CS Indah', 'done_at' => '2026-12-12'],
        ]];

        $preview = $this->mcp($args);
        $this->assertFalse($preview['applied']);
        $this->assertSame([1, 2], [$preview['cp_ditulis'], $preview['cp_dilewati']]);
        $this->assertSame('belum', DB::table('onboarding')->where('order_id', $a)->where('stage', 39)->value('status'));

        $this->mcp([...$args, 'apply' => true]);
        $cp5 = DB::table('onboarding')->where('order_id', $a)->where('stage', 39)->first();
        $this->assertSame(['sudah', 'follow_up_promo', 'organic_wa', $this->indah->id], [$cp5->status, $cp5->contact_status, $cp5->channel, (int) $cp5->completed_by]);
        $this->assertSame('2026-12-12 15:00', DB::selectOne("SELECT to_char(completed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS t FROM onboarding WHERE order_id = ? AND stage = 39", [$a])->t);
        // CP4 ikut ditutup aturan "sudah dihubungi saat CP5", sama dengan tombol di web.
        $this->assertSame('Sudah dihubungi saat CP5', DB::table('onboarding')->where('order_id', $a)->where('stage', 35)->value('skip_reason'));
        $this->assertNotNull(DB::table('customers')->where('id', $custA)->value('last_followup_at'));

        $again = $this->mcp([...$args, 'apply' => true]);
        $this->assertSame(0, $again['cp_ditulis']);
    }

    public function test_todo_terkirim_jadwal_pesan_2_dari_jam_kirim_lalu_dibalas_dan_dead(): void
    {
        [, $todoId] = $this->program();
        $custA = $this->customer('6281300000001');
        $custB = $this->customer('6281300000002');
        $tcA = DB::table('todo_customers')->insertGetId(['todo_id' => $todoId, 'customer_id' => $custA, 'flow_status' => 'belum', 'next_step_no' => 1]);
        $tcB = DB::table('todo_customers')->insertGetId(['todo_id' => $todoId, 'customer_id' => $custB, 'flow_status' => 'belum', 'next_step_no' => 1]);

        $args = ['brand' => 'reglow', 'todo' => [
            ['id' => $tcA, 'sent_steps' => [1], 'sent_at' => '2026-12-13'],
            ['id' => $tcB, 'sent_steps' => [1], 'sent_at' => '2026-12-12 10:00', 'flow_status' => 'dead', 'cs_note' => 'Nomor tidak aktif', 'dead_category' => 'lainnya'],
        ]];
        $preview = $this->mcp($args);
        $this->assertSame(2, $preview['todo_ditulis']);
        $this->assertSame(0, DB::table('todo_customer_events')->count());

        $this->mcp([...$args, 'apply' => true]);
        $a = DB::table('todo_customers')->find($tcA);
        $this->assertSame(['p1_sent', 2, '2026-12-16', $this->indah->id], [$a->flow_status, (int) $a->next_step_no, substr((string) $a->next_due_on, 0, 10), (int) $a->contacted_by]);
        $this->assertSame(1, DB::table('todo_customer_events')->where('todo_customer_id', $tcA)->where('kind', 'sent')->where('step_no', 1)->count());
        $b = DB::table('todo_customers')->find($tcB);
        $this->assertSame(['dead', null, 'Nomor tidak aktif'], [$b->flow_status, $b->next_due_on, $b->cs_note]);
        $this->assertSame('lainnya', DB::table('dead_customers')->where('customer_id', $custB)->value('category'));

        // Balasan masuk belakangan: Pesan 1 tidak dicatat dua kali, status jadi replied, Pesan 2 tidak jatuh tempo.
        $this->mcp(['brand' => 'reglow', 'apply' => true, 'todo' => [
            ['id' => $tcA, 'sent_steps' => [1], 'sent_at' => '2026-12-13', 'flow_status' => 'replied', 'customer_reply' => 'Mau tanya harga'],
        ]]);
        $a = DB::table('todo_customers')->find($tcA);
        $this->assertSame(['replied', null, 'Mau tanya harga'], [$a->flow_status, $a->next_due_on, $a->customer_reply]);
        $this->assertSame(1, DB::table('todo_customer_events')->where('todo_customer_id', $tcA)->where('kind', 'sent')->count());
    }

    public function test_validasi(): void
    {
        $this->assertStringContainsString('Isi cp', $this->mcp(['brand' => 'reglow']));
        $res = $this->mcp(['brand' => 'reglow', 'cp' => [['key' => 'onboarding:1:39', 'cs' => 'Siapa', 'done_at' => '2026-12-12']]]);
        $this->assertStringContainsString('tidak ditemukan', implode(' ', $res['warnings']));
    }
}
