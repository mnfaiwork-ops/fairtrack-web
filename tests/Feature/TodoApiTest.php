<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class TodoApiTest extends TestCase
{
    use RefreshDatabase;

    private function cs(string $name = 'Nurul Khadijah'): User
    {
        return User::create([
            'username' => strtolower(strtok($name, ' ')), 'display_name' => $name, 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function customer(string $name = 'Ani', string $phone = '081234'): int
    {
        return DB::table('customers')->insertGetId([
            'customer_name' => $name, 'customer_phone' => $phone, 'brand' => 'amura', 'created_by' => User::orderBy('id')->value('id'),
        ]);
    }

    private function payload(array $customerIds): array
    {
        return [
            'title' => 'Blast', 'description' => null, 'deadline' => '2026-11-30', 'priority' => 'tinggi',
            'brand' => 'amura', 'source_segment' => null, 'customer_ids' => $customerIds,
        ];
    }

    public function test_buat_lalu_daftar_hanya_milik_sendiri(): void
    {
        $mine = $this->cs();
        $other = $this->cs('Agita');
        $c = $this->customer();

        $id = $this->actingAs($mine)->postJson('/api/todos', $this->payload([$c, $c]))->assertCreated()->json('id');
        $this->assertSame($mine->id, DB::table('todos')->find($id)->user_id);
        $this->assertSame('Nurul Khadijah', DB::table('todos')->find($id)->cs_name);
        $this->assertSame(1, DB::table('todo_customers')->where('todo_id', $id)->count());
        $this->assertSame(1, $this->getJson('/api/todos')->assertOk()->json('total'));
        $this->assertSame(1, $this->getJson('/api/todos')->json('rows.0.customer_count'));

        $this->flushSession();
        $this->actingAs($other);
        $this->assertSame(0, $this->getJson('/api/todos')->json('total'));
        $this->getJson("/api/todos/{$id}/customers")->assertNotFound();
        $this->putJson("/api/todos/{$id}/status", ['status' => 'selesai'])->assertNotFound();
    }

    public function test_kontak_mencatat_penulis_customer_dan_feed(): void
    {
        $cs = $this->cs();
        $c = $this->customer();
        $id = $this->actingAs($cs)->postJson('/api/todos', $this->payload([$c]))->json('id');
        $row = DB::table('todo_customers')->where('todo_id', $id)->value('id');

        $this->postJson("/api/todo-customers/{$row}/contact", ['channel' => 'everpro', 'status' => 'closing', 'note' => 'ok'])->assertOk();

        $this->assertSame($cs->id, DB::table('todo_customers')->find($row)->contacted_by);
        $this->assertNotNull(DB::table('customers')->find($c)->last_closing_at);
        $feed = $this->getJson('/api/tracker/entries?date='.now('Asia/Jakarta')->toDateString())->json('entries');
        $this->assertSame(['todo'], array_column($feed, 'source'));
    }

    public function test_riwayat_produk_unik_terbaru_dulu_tanpa_order_batal(): void
    {
        $cs = $this->cs();
        $c = $this->customer();
        DB::table('orders')->insert([
            ['order_id' => 'A', 'customer_id' => $c, 'cs_retention_name' => 'Nurul Khadijah', 'order_at' => '2026-10-01 10:00:00+07', 'product_summary' => '2 SKU-A, 1 SKU-B', 'status_order' => null],
            ['order_id' => 'B', 'customer_id' => $c, 'cs_retention_name' => 'Nurul Khadijah', 'order_at' => '2026-10-05 10:00:00+07', 'product_summary' => '1 SKU-A', 'status_order' => null],
            ['order_id' => 'C', 'customer_id' => $c, 'cs_retention_name' => 'Nurul Khadijah', 'order_at' => '2026-10-09 10:00:00+07', 'product_summary' => '1 SKU-C', 'status_order' => 'cancelled'],
        ]);
        $id = $this->actingAs($cs)->postJson('/api/todos', $this->payload([$c]))->json('id');

        $this->assertSame('SKU-A, SKU-B', $this->getJson("/api/todos/{$id}/customers")->assertOk()->json('rows.0.product_history'));
    }

    public function test_import_mencocokkan_hp_membuat_yang_baru_dan_menolak_file_ulang(): void
    {
        $existing = $this->customer('Ani', '081234');
        $file = [
            'export_id' => 'exp-1', 'title' => 'Dari Lead', 'description' => null, 'deadline' => '2026-11-30',
            'priority' => 'sedang', 'brand' => 'amura',
            'customers' => [
                ['customer_name' => 'Ani', 'customer_phone' => '+6281234'],
                ['customer_name' => 'Ani kembar', 'customer_phone' => '6281234'],
                ['customer_name' => 'Baru', 'customer_phone' => '08999'],
                ['customer_name' => 'Tanpa HP', 'customer_phone' => null],
            ],
        ];
        $this->actingAs($this->cs());

        $result = $this->postJson('/api/todos/import', $file)->assertCreated();

        $this->assertSame(2, $result->json('matchedCount'));
        $this->assertSame(2, DB::table('customers')->count());
        $this->assertSame(1, DB::table('todo_customers')->where('customer_id', $existing)->count());
        $this->postJson('/api/todos/import', $file)->assertUnprocessable()->assertJsonPath('message', 'File ini sudah pernah diimport');
    }
}
