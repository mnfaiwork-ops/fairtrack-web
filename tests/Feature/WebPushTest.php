<?php

namespace Tests\Feature;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\LinkTodosToProgramTool;
use App\Models\User;
use App\Push\PushSender;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Minishlink\WebPush\VAPID;
use Tests\TestCase;

/**
 * Notifikasi browser: langganan, kirim sekali per kejadian, ringkasan saat banyak,
 * dan item To Do baru di lonceng (pesan lanjutan jatuh tempo, order lagi, eskalasi).
 */
class WebPushTest extends TestCase
{
    use RefreshDatabase;

    /** @var list<array{user: int, message: array<string, mixed>}> */
    private array $sent = [];

    protected function setUp(): void
    {
        parent::setUp();
        $keys = VAPID::createVapidKeys();
        config(['services.webpush.public_key' => $keys['publicKey'], 'services.webpush.private_key' => $keys['privateKey']]);

        $sent = &$this->sent;
        $this->app->instance(PushSender::class, new class($sent) extends PushSender
        {
            public function __construct(private array &$log) {}

            public function toUser(int $userId, array $message): int
            {
                $this->log[] = ['user' => $userId, 'message' => $message];

                return 1;
            }
        });
    }

    private function makeUser(string $username, string $role, array $extra = []): User
    {
        return User::create([
            'username' => $username, 'display_name' => $extra['display_name'] ?? ucfirst($username),
            'password_hash' => Hash::make('rahasia123'), 'role' => $role, 'is_active' => true,
            'must_change_password' => false, ...$extra,
        ]);
    }

    private function todo(User $cs, string $title, array $contactedAt): int
    {
        $todoId = DB::table('todos')->insertGetId([
            'title' => $title, 'brand' => 'amura', 'cs_name' => $cs->display_name, 'user_id' => $cs->id,
            'status' => 'belum', 'priority' => 'tinggi', 'created_at' => now()->subDays(5),
        ]);
        foreach ($contactedAt as $i => $at) {
            $custId = DB::table('customers')->insertGetId([
                'customer_phone' => '62812'.random_int(10000000, 99999999), 'customer_name' => "Cust {$i}", 'brand' => 'amura',
            ]);
            DB::table('todo_customers')->insertGetId([
                'todo_id' => $todoId, 'customer_id' => $custId, 'cs_name' => $cs->display_name,
                'contacted_at' => $at, 'contacted_by' => $at ? $cs->id : null,
            ]);
        }

        return $todoId;
    }

    private function subscription(): array
    {
        return ['endpoint' => 'https://push.example.test/sub/'.uniqid(), 'keys' => ['p256dh' => 'BPkey', 'auth' => 'authkey']];
    }

    public function test_item_to_do_baru_di_lonceng_cs_dan_lead(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $cs = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        $todoId = $this->todo($cs, 'Batch Uji', [now()->subDays(4), null]);
        FairTrackServer::actingAs($owner)->tool(LinkTodosToProgramTool::class, ['todo_ids' => [$todoId], 'apply' => true])->assertOk();
        $programId = (int) DB::table('todos')->where('id', $todoId)->value('program_id');

        $csItems = collect($this->actingAs($cs)->getJson('/api/notifications')->assertOk()->json('items'));
        $due = $csItems->firstWhere('kind', 'todo_due');
        $this->assertNotNull($due);
        $this->assertStringStartsWith('1 customer siap dichat lagi', $due['title']);
        $this->assertSame("/todo?program={$programId}", $due['action_path']);

        $rowId = DB::table('todo_customers')->where('todo_id', $todoId)->whereNotNull('contacted_at')->value('id');
        DB::table('todo_customer_events')->insert([
            ['todo_customer_id' => $rowId, 'kind' => 'outcome', 'flow_status' => 'reordered', 'created_by' => $cs->id, 'created_at' => now()],
            ['todo_customer_id' => $rowId, 'kind' => 'escalate', 'flow_status' => null, 'created_by' => $cs->id, 'created_at' => now()],
        ]);
        $this->flushSession();
        $leadItems = collect($this->actingAs($owner)->getJson('/api/notifications?scope=lead')->assertOk()->json('items'));
        $this->assertSame('Cust 0 order lagi (Siti Asiah)', $leadItems->firstWhere('kind', 'todo_reordered')['title']);
        $this->assertSame('Siti Asiah minta bantuan: Cust 0', $leadItems->firstWhere('kind', 'todo_escalate')['title']);
    }

    public function test_langganan_tidak_mengirim_ulang_yang_lama_dan_kejadian_baru_sekali_saja(): void
    {
        $cs = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        $this->todo($cs, 'To Do Lama', [null]);

        $this->actingAs($cs)->getJson('/api/push/config')->assertOk()->assertJsonPath('enabled', true)->assertJsonPath('devices', 0);
        $sub = $this->subscription();
        $this->actingAs($cs)->postJson('/api/push/subscribe', $sub)->assertOk();
        $this->actingAs($cs)->postJson('/api/push/subscribe', $sub)->assertOk();
        $this->assertSame(1, DB::table('push_subscriptions')->count());

        $this->artisan('fairtrack:push-notify')->assertSuccessful();
        $this->assertSame([], $this->sent, 'notifikasi yang sudah ada saat berlangganan tidak dikirim');

        $this->todo($cs, 'To Do Baru', [null]);
        $this->artisan('fairtrack:push-notify')->assertSuccessful();
        $this->artisan('fairtrack:push-notify')->assertSuccessful();
        $this->assertCount(1, $this->sent);
        $this->assertSame('To Do baru: To Do Baru', $this->sent[0]['message']['title']);
        $this->assertSame('/todo', $this->sent[0]['message']['url']);

        $this->actingAs($cs)->postJson('/api/push/unsubscribe', ['endpoint' => $sub['endpoint']])->assertOk();
        $this->assertSame(0, DB::table('push_subscriptions')->count());
    }

    public function test_lebih_dari_tiga_kejadian_dikirim_sebagai_satu_ringkasan(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $cs = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        $todoId = $this->todo($cs, 'Batch Uji', [now()->subDay(), now()->subDay(), now()->subDay(), now()->subDay()]);
        FairTrackServer::actingAs($owner)->tool(LinkTodosToProgramTool::class, ['todo_ids' => [$todoId], 'apply' => true])->assertOk();
        DB::table('push_subscriptions')->insert([
            'user_id' => $owner->id, 'endpoint' => 'https://push.example.test/x', 'endpoint_hash' => hash('sha256', 'x'),
            'p256dh' => 'k', 'auth' => 'a', 'created_at' => now(), 'updated_at' => now(),
        ]);
        foreach (DB::table('todo_customers')->where('todo_id', $todoId)->pluck('id') as $rowId) {
            DB::table('todo_customer_events')->insert([
                'todo_customer_id' => $rowId, 'kind' => 'escalate', 'created_by' => $cs->id, 'created_at' => now(),
            ]);
        }

        $this->artisan('fairtrack:push-notify')->assertSuccessful();
        $this->assertCount(1, $this->sent);
        $this->assertStringEndsWith('notifikasi baru di FairTrack', $this->sent[0]['message']['title']);
        $this->assertSame('/?notif=1', $this->sent[0]['message']['url']);
        $this->assertTrue($this->sent[0]['message']['urgent']);
    }

    public function test_tanpa_kunci_vapid_langganan_ditolak_dan_command_diam(): void
    {
        config(['services.webpush.public_key' => null, 'services.webpush.private_key' => null]);
        $cs = $this->makeUser('asiah', 'cs');

        $this->actingAs($cs)->getJson('/api/push/config')->assertOk()->assertJsonPath('enabled', false)->assertJsonPath('public_key', null);
        $this->actingAs($cs)->postJson('/api/push/subscribe', $this->subscription())->assertStatus(503);
        $this->artisan('fairtrack:push-notify')->assertSuccessful();
        $this->assertSame([], $this->sent);
    }
}
