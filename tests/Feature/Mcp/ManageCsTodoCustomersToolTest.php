<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\ManageCsTodoCustomersTool;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ManageCsTodoCustomersToolTest extends TestCase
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
        $response = FairTrackServer::actingAs($user)->tool(ManageCsTodoCustomersTool::class, $args);
        $response->assertOk()->assertHasNoErrors();
        $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();

        return json_decode($raw['result']['content'][0]['text'], true, 512, JSON_THROW_ON_ERROR);
    }

    public function test_ubah_dan_hapus_baris_todo_customer_dengan_pratinjau_dan_proteksi_contacted(): void
    {
        $owner = $this->makeUser('fai', 'owner');
        $cs = $this->makeUser('asiah', 'cs', ['display_name' => 'Siti Asiah', 'brand_scope' => 'amura']);
        $c1 = DB::table('customers')->insertGetId(['customer_phone' => '62812000101', 'customer_name' => 'Ani', 'brand' => 'amura']);
        $c2 = DB::table('customers')->insertGetId(['customer_phone' => '62812000102', 'customer_name' => 'Budi', 'brand' => 'amura']);

        $todoId = DB::table('todos')->insertGetId([
            'title' => 'Batch 1', 'brand' => 'amura', 'user_id' => $cs->id, 'cs_name' => 'Siti Asiah', 'created_at' => now(),
        ]);
        $tc1 = DB::table('todo_customers')->insertGetId([
            'todo_id' => $todoId, 'customer_id' => $c1, 'note' => 'lama', 'sort_order' => 1,
        ]);
        $tc2 = DB::table('todo_customers')->insertGetId([
            'todo_id' => $todoId, 'customer_id' => $c2, 'note' => 'sudah', 'contacted_at' => now(),
        ]);

        // 1. Pratinjau update tidak mengubah DB
        $preview = $this->callTool($owner, [
            'action' => 'update_customers',
            'items' => [['todo_customer_id' => $tc1, 'note' => 'baru', 'sort_order' => 5]],
        ]);
        $this->assertFalse($preview['applied']);
        $this->assertSame('lama', DB::table('todo_customers')->find($tc1)->note);

        // 2. Apply update mengubah DB
        $applied = $this->callTool($owner, [
            'action' => 'update_customers',
            'items' => [['todo_id' => $todoId, 'customer_id' => $c1, 'note' => 'baru', 'sort_order' => 5]],
            'apply' => true,
        ]);
        $this->assertTrue($applied['applied']);
        $this->assertSame('baru', DB::table('todo_customers')->find($tc1)->note);
        $this->assertSame(5, (int) DB::table('todo_customers')->find($tc1)->sort_order);

        // 3. Delete baris yang belum dihubungi berhasil, yang sudah dihubungi dilewati kecuali force_contacted=true
        $del = $this->callTool($owner, [
            'action' => 'delete_customers',
            'items' => [['todo_customer_id' => $tc1], ['todo_customer_id' => $tc2]],
            'apply' => true,
        ]);
        $this->assertSame(1, $del['totals']['dihapus']);
        $this->assertSame(1, $del['totals']['peringatan']);
        $this->assertNull(DB::table('todo_customers')->find($tc1));
        $this->assertNotNull(DB::table('todo_customers')->find($tc2));

        // 4. Delete todo dengan force_contacted=true menghapus todo dan sisa barisnya
        $delTodo = $this->callTool($owner, [
            'action' => 'delete_todo',
            'todo_id' => $todoId,
            'force_contacted' => true,
            'apply' => true,
        ]);
        $this->assertSame(1, $delTodo['totals']['todos_dihapus']);
        $this->assertSame(1, $delTodo['totals']['customers_dihapus']);
        $this->assertNull(DB::table('todos')->find($todoId));
        $this->assertSame(0, DB::table('todo_customers')->where('todo_id', $todoId)->count());
    }
}
