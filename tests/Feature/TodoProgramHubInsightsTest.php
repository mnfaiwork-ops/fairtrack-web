<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class TodoProgramHubInsightsTest extends TestCase
{
    use RefreshDatabase;

    private function makeCs(string $username): User
    {
        return User::create([
            'username' => $username,
            'display_name' => ucfirst($username),
            'role' => 'cs',
            'brand_scope' => 'amura',
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => true,
        ]);
    }

    private function customer(string $phone): int
    {
        return DB::table('customers')->insertGetId([
            'customer_name' => 'C'.$phone, 'customer_phone' => $phone, 'brand' => 'amura',
        ]);
    }

    private function program(User $cs, string $status): int
    {
        $pid = DB::table('todo_programs')->insertGetId([
            'brand' => 'amura', 'name' => "Prog {$status} {$cs->id}", 'starts_on' => '2026-11-01',
            'status' => $status, 'attribution_days' => 14,
            'closed_at' => $status === 'selesai' ? '2026-11-30 10:00:00+07' : null,
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return DB::table('todos')->insertGetId([
            'program_id' => $pid, 'user_id' => $cs->id, 'title' => 'x', 'brand' => 'amura',
            'status' => $status, 'created_at' => now(),
        ]);
    }

    private function row(int $todoId, int $customerId, string $flow, ?string $sentAt, ?int $by = null): int
    {
        $tcId = DB::table('todo_customers')->insertGetId([
            'todo_id' => $todoId, 'customer_id' => $customerId, 'sort_order' => 1,
            'flow_status' => $flow, 'contacted_at' => $sentAt,
        ]);
        if ($sentAt) {
            DB::table('todo_customer_events')->insert([
                'todo_customer_id' => $tcId, 'step_no' => 1, 'kind' => 'sent', 'flow_status' => 'p1_sent',
                'channel' => 'whatsapp', 'created_by' => $by, 'created_at' => $sentAt,
            ]);
        }

        return $tcId;
    }

    private function order(string $id, int $customerId, string $at, int $value): void
    {
        DB::table('orders')->insert([
            'order_id' => $id, 'customer_id' => $customerId, 'brand' => 'amura', 'order_at' => $at,
            'status_order' => 'completed', 'status_fulfillment' => 'complete', 'finance_value' => $value,
        ]);
    }

    public function test_insights_chat_hari_ini_order_lagi_banding_periode_dan_patokan_balasan(): void
    {
        Carbon::setTestNow(Carbon::parse('2026-12-09 10:00:00', 'Asia/Jakarta'));
        try {
            $cs1 = $this->makeCs('asiah');
            $cs2 = $this->makeCs('dwi');
            [$c1, $c2, $c3, $c4, $c5] = array_map(fn ($i) => $this->customer("62813000{$i}"), [1, 2, 3, 4, 5]);

            // Program selesai: 2 dichat, 1 dibalas = 50%.
            $closed = $this->program($cs1, 'selesai');
            $this->row($closed, $c1, 'replied', '2026-10-20 09:00:00+07', $cs1->id);
            $this->row($closed, $c2, 'p1_sent', '2026-10-20 09:00:00+07', $cs1->id);

            // Program aktif: c3 dichat hari ini lalu order hari ini; c4 dichat 3 Nov.
            $active = $this->program($cs1, 'aktif');
            $this->row($active, $c3, 'p1_sent', '2026-12-09 08:00:00+07', $cs1->id);
            $this->row($active, $c4, 'p1_sent', '2026-11-03 09:00:00+07', $cs1->id);
            $this->row($active, $c5, 'belum', null);
            $this->order('O-CUR', $c3, '2026-12-09 09:30:00+07', 200000);
            $this->order('O-PREV', $c4, '2026-11-05 12:00:00+07', 100000);
            $this->order('O-PREVFULL', $c4, '2026-11-15 12:00:00+07', 50000);
            $this->order('O-LUAR', $c4, '2026-11-20 12:00:00+07', 999000); // lewat 14 hari atribusi

            // Data CS lain tidak boleh ikut.
            $other = $this->program($cs2, 'aktif');
            $this->row($other, $c5, 'p1_sent', '2026-12-09 08:30:00+07', $cs2->id);

            $res = $this->actingAs($cs1)->getJson('/api/todo-programs/insights')->assertOk();
            $res->assertJsonPath('chatted_today', 1);
            $res->assertJsonPath('reorder.current.from', '2026-12-01');
            $res->assertJsonPath('reorder.current.customers', 1);
            $res->assertJsonPath('reorder.current.gmv', 200000);
            $res->assertJsonPath('reorder.previous.to', '2026-11-09');
            $res->assertJsonPath('reorder.previous.customers', 1);
            $res->assertJsonPath('reorder.previous.gmv', 100000);
            $res->assertJsonPath('reorder.previous_full.to', '2026-11-30');
            $res->assertJsonPath('reorder.previous_full.gmv', 150000);
            $res->assertJsonPath('reply_benchmark.programs', 1);
            $res->assertJsonPath('reply_benchmark.avg_pct', 50);

            // Pecahan "perlu hari ini" per program di daftar program.
            $list = $this->getJson('/api/todo-programs')->assertOk();
            $p = $list->json('programs.0');
            $this->assertSame(1, $p['needs_unsent']);
            $this->assertSame(0, $p['needs_due']);
            $this->assertSame(0, $p['needs_replied']);
            $this->assertSame($p['needs_today'], $p['needs_unsent'] + $p['needs_due'] + $p['needs_replied']);

            $this->flushSession();
            $this->actingAs($cs2)->getJson('/api/todo-programs/insights')->assertOk()
                ->assertJsonPath('chatted_today', 1)
                ->assertJsonPath('reorder.current.customers', 0)
                ->assertJsonPath('reply_benchmark', null);
        } finally {
            Carbon::setTestNow();
        }
    }
}
