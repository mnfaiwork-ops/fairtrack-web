<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class TodoProgramHistoryTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $role, string $username, string $displayName, ?string $brandScope = 'amura'): User
    {
        return User::create([
            'username' => $username,
            'display_name' => $displayName,
            'role' => $role,
            'brand_scope' => $role === 'cs' ? $brandScope : null,
            'password_hash' => Hash::make('rahasia123'),
            'is_active' => true,
        ]);
    }

    private function makeCustomer(string $name, string $phone, string $brand = 'amura'): int
    {
        return DB::table('customers')->insertGetId([
            'customer_name' => $name,
            'customer_phone' => $phone,
            'brand' => $brand,
        ]);
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     */
    private function createProgram(User $lead, User $cs, string $name, string $brand, array $rows, array $extra = []): int
    {
        $payload = array_merge([
            'brand' => $brand,
            'name' => $name,
            'starts_on' => '2026-12-09',
            'scripts' => [
                ['code' => 'AM-N1', 'angle' => 'Umum', 'step_no' => 1, 'body' => 'Halo Bunda [nama], aku [nama CS].'],
                ['code' => 'AM-N1', 'angle' => 'Umum', 'step_no' => 2, 'body' => 'Halo lagi Bunda [nama].'],
            ],
            'sheets' => [[
                'tab_name' => 'CS '.$cs->display_name,
                'cs_user_id' => $cs->id,
                'rows' => $rows,
            ]],
        ], $extra);

        $res = $this->actingAs($lead)->postJson('/api/lead/todo-programs', $payload)->assertCreated();

        return (int) $res->json('id');
    }

    public function test_cs_program_index_urutan_needs_today_not_started_dan_isolasi_scope(): void
    {
        Carbon::setTestNow(Carbon::parse('2026-12-09 10:00:00', 'Asia/Jakarta'));
        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
            $cs1 = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
            $cs2 = $this->makeUser('cs', 'dwi', 'Dwi Lestari', 'amura');
            $csReglow = $this->makeUser('cs', 'agita', 'Agita', 'reglow');

            $c1 = $this->makeCustomer('Wiwik', '6281100001', 'amura');
            $c2 = $this->makeCustomer('Aimas', '6281100002', 'amura');
            $c3 = $this->makeCustomer('Tri', '6281100003', 'amura');
            $c4 = $this->makeCustomer('Lusiana', '6281100004', 'amura');
            $c5 = $this->makeCustomer('Susi', '6281100005', 'amura');
            $cReg = $this->makeCustomer('Rina', '6281100006', 'reglow');

            // P1: aktif, belum mulai (starts_on besok)
            $pFuture = $this->createProgram($lead, $cs1, 'Program Belum Mulai', 'amura', [
                ['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '6281100001', 'kode_naskah' => 'AM-N1'],
            ], ['starts_on' => '2026-12-10', 'deadline' => '2026-12-12']);

            // P2: aktif, needs_today = 1, deadline lebih jauh
            $pOne = $this->createProgram($lead, $cs1, 'Program Satu Hari Ini', 'amura', [
                ['no' => 1, 'nama' => 'Aimas', 'no_wa' => '6281100002', 'kode_naskah' => 'AM-N1'],
            ], ['starts_on' => '2026-12-09', 'deadline' => '2026-12-20']);

            // P3: aktif, needs_today = 2
            $pTwo = $this->createProgram($lead, $cs1, 'Program Dua Hari Ini', 'amura', [
                ['no' => 1, 'nama' => 'Tri', 'no_wa' => '6281100003', 'kode_naskah' => 'AM-N1'],
                ['no' => 2, 'nama' => 'Lusiana', 'no_wa' => '6281100004', 'kode_naskah' => 'AM-N1'],
            ], ['starts_on' => '2026-12-09', 'deadline' => '2026-12-25']);

            // P4: selesai (masuk history_total, tidak masuk list aktif)
            $pClosed = $this->createProgram($lead, $cs1, 'Program Selesai', 'amura', [
                ['no' => 1, 'nama' => 'Susi', 'no_wa' => '6281100005', 'kode_naskah' => 'AM-N1'],
            ], ['include_duplicates' => true]);
            $this->actingAs($lead)->postJson("/api/lead/todo-programs/{$pClosed}/close")->assertOk();

            // P5: milik CS2 dan brand lain (tidak boleh terlihat CS1)
            $this->createProgram($lead, $cs2, 'Program CS2', 'amura', [
                ['no' => 1, 'nama' => 'Susi', 'no_wa' => '6281100005', 'kode_naskah' => 'AM-N1'],
            ], ['include_duplicates' => true]);
            $this->createProgram($lead, $csReglow, 'Program Reglow', 'reglow', [
                ['no' => 1, 'nama' => 'Rina', 'no_wa' => '6281100006', 'kode_naskah' => 'AM-N1'],
            ]);

            $this->flushSession();
            $res = $this->actingAs($cs1)->getJson('/api/todo-programs')->assertOk();
            $res->assertJsonPath('history_total', 1);
            $programs = $res->json('programs');
            $this->assertCount(3, $programs);

            // Urutan: needs_today terbanyak (P3=2), lalu P2=1, lalu belum mulai (P1) paling bawah
            $this->assertSame([$pTwo, $pOne, $pFuture], array_column($programs, 'id'));
            $this->assertSame(2, $programs[0]['needs_today']);
            $this->assertFalse($programs[0]['not_started']);
            $this->assertTrue($programs[2]['not_started']);

            // Pastikan needs_today cocok dengan counts.hari di endpoint queue
            $qTwo = $this->getJson("/api/todo-programs/{$pTwo}/queue?tab=hari")->assertOk();
            $this->assertSame($programs[0]['needs_today'], $qTwo->json('counts.hari'));

            // CS2 tidak boleh lihat riwayat CS1
            $this->flushSession();
            $cs2Hist = $this->actingAs($cs2)->getJson('/api/todo-programs/history')->assertOk();
            $this->assertSame(0, $cs2Hist->json('total'));
            $this->getJson("/api/todo-programs/{$pClosed}/queue?tab=semua")->assertNotFound();
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_cs_history_paging_escape_ilike_dan_readonly_gmv(): void
    {
        Carbon::setTestNow(Carbon::parse('2026-12-09 10:00:00', 'Asia/Jakarta'));
        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
            $cs1 = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
            $c1 = $this->makeCustomer('Wiwik', '6281200001', 'amura');

            // Buat 22 program selesai untuk uji paging maks 20
            $closedIds = [];
            for ($i = 1; $i <= 22; $i++) {
                $label = $i === 22 ? 'Promo 50% Akhir Tahun' : "Program Arsip #{$i}";
                $pid = DB::table('todo_programs')->insertGetId([
                    'brand' => 'amura',
                    'name' => $label,
                    'starts_on' => '2026-11-01',
                    'status' => 'selesai',
                    'closed_at' => Carbon::parse('2026-11-01 10:00:00', 'Asia/Jakarta')->addDays($i),
                    'attribution_days' => 14,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                $todoId = DB::table('todos')->insertGetId([
                    'program_id' => $pid,
                    'user_id' => $cs1->id,
                    'title' => $label,
                    'brand' => 'amura',
                    'status' => 'selesai',
                    'created_at' => now(),
                ]);
                $tcId = DB::table('todo_customers')->insertGetId([
                    'todo_id' => $todoId,
                    'customer_id' => $c1,
                    'sort_order' => 1,
                    'flow_status' => 'p1_sent',
                    'contacted_at' => '2026-11-02 09:00:00+07',
                ]);
                if ($i === 22) {
                    DB::table('todo_customer_events')->insert([
                        'todo_customer_id' => $tcId,
                        'step_no' => 1,
                        'kind' => 'sent',
                        'flow_status' => 'p1_sent',
                        'channel' => 'whatsapp',
                        'created_by' => $cs1->id,
                        'created_at' => '2026-11-02 09:00:00+07',
                    ]);
                    DB::table('orders')->insert([
                        'order_id' => 'ORD-HIST-1',
                        'customer_id' => $c1,
                        'brand' => 'amura',
                        'order_at' => '2026-11-04 12:00:00+07',
                        'status_order' => 'completed',
                        'status_fulfillment' => 'complete',
                        'finance_value' => 185000,
                    ]);
                }
                $closedIds[] = $pid;
            }

            $this->flushSession();
            $this->actingAs($cs1);

            // per_page=500 harus dipotong jadi 20, urutan closed_at DESC (terbaru = #22)
            $page1 = $this->getJson('/api/todo-programs/history?per_page=500')->assertOk();
            $page1->assertJsonPath('per_page', 20);
            $page1->assertJsonPath('total', 22);
            $page1->assertJsonPath('last_page', 2);
            $this->assertCount(20, $page1->json('programs'));
            $this->assertSame($closedIds[21], $page1->json('programs.0.id'));
            $this->assertSame(185000, (int) $page1->json('programs.0.reorder_gmv'));
            $this->assertSame(1, $page1->json('programs.0.reorder_customers'));
            $this->assertSame(0, $page1->json('programs.1.reorder_customers'));

            // Pastikan flow_status TIDAK diubah (read-only)
            $tc22 = DB::table('todo_customers')
                ->join('todos', 'todos.id', '=', 'todo_customers.todo_id')
                ->where('todos.program_id', $closedIds[21])
                ->value('todo_customers.flow_status');
            $this->assertSame('p1_sent', $tc22);

            // Pencarian literal '%' harus di-escape (hanya cocok 'Promo 50% Akhir Tahun', bukan semua 22 baris)
            $searchPct = $this->getJson('/api/todo-programs/history?q='.urlencode('50%'))->assertOk();
            $searchPct->assertJsonPath('total', 1);
            $this->assertSame('Promo 50% Akhir Tahun', $searchPct->json('programs.0.name'));
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_queue_program_selesai_tab_riwayat_tolak_tab_aktif_dan_tolak_write(): void
    {
        Carbon::setTestNow(Carbon::parse('2026-12-09 10:00:00', 'Asia/Jakarta'));
        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
            $cs1 = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');

            $c1 = $this->makeCustomer('Wiwik', '6281300001', 'amura');
            $c2 = $this->makeCustomer('Aimas', '6281300002', 'amura');
            $c3 = $this->makeCustomer('Tri', '6281300003', 'amura');

            $pid = $this->createProgram($lead, $cs1, 'Batch Arsip', 'amura', [
                ['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '6281300001', 'kode_naskah' => 'AM-N1'],
                ['no' => 2, 'nama' => 'Aimas', 'no_wa' => '6281300002', 'kode_naskah' => 'AM-N1'],
                ['no' => 3, 'nama' => 'Tri', 'no_wa' => '6281300003', 'kode_naskah' => 'AM-N1'],
            ]);

            $todoId = DB::table('todos')->where('program_id', $pid)->value('id');
            $tc1 = DB::table('todo_customers')->where('todo_id', $todoId)->where('customer_id', $c1)->value('id');
            $tc2 = DB::table('todo_customers')->where('todo_id', $todoId)->where('customer_id', $c2)->value('id');

            // CS mengerjakan c1 (sent + reordered) dan c2 (sent + replied); c3 tetap belum
            $this->flushSession();
            $this->actingAs($cs1);
            $this->postJson("/api/todo-programs/{$pid}/customers/{$tc1}/sent", ['step_no' => 1])->assertOk();
            $this->postJson("/api/todo-programs/{$pid}/customers/{$tc1}/outcome", ['flow_status' => 'reordered', 'cs_note' => 'Repeat 2 botol'])->assertOk();
            $this->postJson("/api/todo-programs/{$pid}/customers/{$tc2}/sent", ['step_no' => 1])->assertOk();
            $this->postJson("/api/todo-programs/{$pid}/customers/{$tc2}/outcome", ['flow_status' => 'replied', 'customer_reply' => 'Tanya harga'])->assertOk();

            // Lead tutup program -> closed_at terisi
            $this->flushSession();
            $this->actingAs($lead)->postJson("/api/lead/todo-programs/{$pid}/close")->assertOk();
            $closedAt = DB::table('todo_programs')->where('id', $pid)->value('closed_at');
            $this->assertNotNull($closedAt);

            // CS buka queue riwayat
            $this->flushSession();
            $this->actingAs($cs1);

            // Tab aktif ditolak 422 pada program selesai
            $this->getJson("/api/todo-programs/{$pid}/queue?tab=hari")->assertUnprocessable();
            $this->getJson("/api/todo-programs/{$pid}/queue?tab=due")->assertUnprocessable();
            $this->getJson("/api/todo-programs/{$pid}/queue?tab=waiting")->assertUnprocessable();

            // Tab riwayat bekerja
            $all = $this->getJson("/api/todo-programs/{$pid}/queue?tab=semua")->assertOk();
            $all->assertJsonPath('program_status', 'selesai');
            $all->assertJsonPath('total', 3);
            $all->assertJsonPath('counts.semua', 3);
            $all->assertJsonPath('counts.replied', 1);
            $all->assertJsonPath('counts.belum', 1);
            $all->assertJsonPath('counts.final:reordered', 1);
            $this->assertSame('Pesan 1', $all->json('rows.0.last_step_label'));
            $this->assertNotNull($all->json('rows.0.last_sent_at'));

            $reordered = $this->getJson("/api/todo-programs/{$pid}/queue?tab=final:reordered")->assertOk();
            $reordered->assertJsonPath('total', 1);
            $this->assertSame('Wiwik', $reordered->json('rows.0.customer_name'));

            $replied = $this->getJson("/api/todo-programs/{$pid}/queue?tab=replied")->assertOk();
            $replied->assertJsonPath('total', 1);
            $this->assertSame('Aimas', $replied->json('rows.0.customer_name'));

            $belum = $this->getJson("/api/todo-programs/{$pid}/queue?tab=belum")->assertOk();
            $belum->assertJsonPath('total', 1);
            $this->assertSame('Tri', $belum->json('rows.0.customer_name'));

            // Aksi tulis tetap ditolak 422
            $this->postJson("/api/todo-programs/{$pid}/customers/{$tc2}/sent", ['step_no' => 2])->assertUnprocessable();
            $this->postJson("/api/todo-programs/{$pid}/customers/{$tc2}/outcome", ['flow_status' => 'dead'])->assertUnprocessable();
            $this->postJson("/api/todo-programs/{$pid}/customers/{$tc2}/escalate", ['note' => 'tes'])->assertUnprocessable();
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_lead_todo_programs_filter_counts_paging_eskalasi_dan_scope(): void
    {
        Carbon::setTestNow(Carbon::parse('2026-12-09 10:00:00', 'Asia/Jakarta'));
        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead');
            $csAmura = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
            $csReglow = $this->makeUser('cs', 'agita', 'Agita', 'reglow');

            $cAmura = $this->makeCustomer('Wiwik', '6281400001', 'amura');
            $cReglow = $this->makeCustomer('Rina', '6281400002', 'reglow');

            // 1 aktif Amura dengan eskalasi terbuka
            $pAmuraAktif = $this->createProgram($lead, $csAmura, 'First Customer Amura', 'amura', [
                ['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '6281400001', 'kode_naskah' => 'AM-N1'],
            ], ['starts_on' => '2026-12-09']);
            $tcId = DB::table('todo_customers')
                ->join('todos', 'todos.id', '=', 'todo_customers.todo_id')
                ->where('todos.program_id', $pAmuraAktif)
                ->value('todo_customers.id');
            $this->flushSession();
            $this->actingAs($csAmura)->postJson("/api/todo-programs/{$pAmuraAktif}/customers/{$tcId}/escalate", [
                'note' => 'Minta harga grosir',
            ])->assertCreated();

            // 1 selesai Amura
            $this->flushSession();
            $pAmuraSelesai = $this->createProgram($lead, $csAmura, 'Winback Amura', 'amura', [
                ['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '6281400001', 'kode_naskah' => 'AM-N1'],
            ], ['include_duplicates' => true]);
            $this->actingAs($lead)->postJson("/api/lead/todo-programs/{$pAmuraSelesai}/close")->assertOk();

            // 1 aktif Reglow belum mulai
            $pReglowFuture = $this->createProgram($lead, $csReglow, 'First Customer Reglow', 'reglow', [
                ['no' => 1, 'nama' => 'Rina', 'no_wa' => '6281400002', 'kode_naskah' => 'AM-N1'],
            ], ['starts_on' => '2026-12-12']);

            // Cek filter status=aktif (tanpa filter brand)
            $aktif = $this->actingAs($lead)->getJson('/api/lead/todo-programs?status=aktif&per_page=100')->assertOk();
            $aktif->assertJsonPath('per_page', 20);
            $aktif->assertJsonPath('counts.aktif', 2);
            $aktif->assertJsonPath('counts.selesai', 1);
            $aktif->assertJsonPath('counts.semua', 3);
            $this->assertCount(2, $aktif->json('programs'));

            $amuraRow = collect($aktif->json('programs'))->firstWhere('id', $pAmuraAktif);
            $this->assertSame(1, $amuraRow['open_escalations']);
            $this->assertFalse($amuraRow['not_started']);

            $reglowRow = collect($aktif->json('programs'))->firstWhere('id', $pReglowFuture);
            $this->assertTrue($reglowRow['not_started']);

            // Filter brand=amura -> counts ikut tersaring ke amura saja
            $byBrand = $this->getJson('/api/lead/todo-programs?status=semua&brand=amura')->assertOk();
            $byBrand->assertJsonPath('counts.aktif', 1);
            $byBrand->assertJsonPath('counts.selesai', 1);
            $byBrand->assertJsonPath('counts.semua', 2);

            // Filter q=Winback
            $bySearch = $this->getJson('/api/lead/todo-programs?status=semua&q=Winback')->assertOk();
            $bySearch->assertJsonPath('counts.selesai', 1);
            $bySearch->assertJsonPath('total', 1);

            // CS ditolak 403
            $this->flushSession();
            $this->actingAs($csAmura)->getJson('/api/lead/todo-programs')->assertForbidden();
        } finally {
            Carbon::setTestNow();
        }
    }
}
