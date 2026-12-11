<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class TodoProgramApiTest extends TestCase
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

    public function test_import_preview_tidak_menulis_dan_klasifikasi_tepat(): void
    {
        $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
        $csAsiah = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');

        $cReady = $this->makeCustomer('Wiwik', '6287881572686', 'amura');
        $cDead = $this->makeCustomer('Aimas', '6282398618881', 'amura');
        $cWrongBrand = $this->makeCustomer('Tri', '6285392254848', 'reglow');
        $cDup = $this->makeCustomer('Lusiana', '6289650838699', 'amura');

        DB::table('dead_customers')->insert([
            'customer_id' => $cDead,
            'category' => 'pindah_brand',
            'status' => 'belum_ditindak',
            'flagged_at' => now(),
            'updated_at' => now(),
        ]);

        // Program aktif lain berisi cDup
        $otherProgId = DB::table('todo_programs')->insertGetId([
            'brand' => 'amura',
            'name' => 'Program Lama',
            'starts_on' => '2026-12-01',
            'status' => 'aktif',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $otherTodoId = DB::table('todos')->insertGetId([
            'program_id' => $otherProgId,
            'user_id' => $csAsiah->id,
            'title' => 'Program Lama',
            'brand' => 'amura',
            'created_at' => now(),
        ]);
        DB::table('todo_customers')->insert([
            'todo_id' => $otherTodoId,
            'customer_id' => $cDup,
            'flow_status' => 'belum',
        ]);

        $beforeCustomers = DB::table('customers')->count();
        $beforePrograms = DB::table('todo_programs')->count();

        $res = $this->actingAs($lead)->postJson('/api/lead/todo-programs/import/preview', [
            'brand' => 'amura',
            'source' => 'test.xlsx',
            'sheets' => [[
                'tab_name' => 'CS Asiah',
                'rows' => [
                    ['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '6287881572686', 'kode_naskah' => 'AM-N1'],
                    ['no' => 2, 'nama' => 'Aimas', 'no_wa' => '6282398618881', 'kode_naskah' => 'AM-N1'],
                    ['no' => 3, 'nama' => 'Tri', 'no_wa' => '6285392254848', 'kode_naskah' => 'AM-N1'],
                    ['no' => 4, 'nama' => 'Lusiana', 'no_wa' => '6289650838699', 'kode_naskah' => 'AM-N1'],
                    ['no' => 5, 'nama' => 'Tidak Ada', 'no_wa' => '6281111111111', 'kode_naskah' => 'AM-N1'],
                ],
            ]],
        ])->assertOk();

        $res->assertJsonPath('summary.ready', 1);
        $res->assertJsonPath('summary.dead', 1);
        $res->assertJsonPath('summary.wrong_brand', 1);
        $res->assertJsonPath('summary.duplicate_active', 1);
        $res->assertJsonPath('summary.not_found', 1);
        $res->assertJsonPath('sheets.0.matched_user.id', $csAsiah->id);

        // Tidak ada penulisan apa pun saat preview
        $this->assertSame($beforeCustomers, DB::table('customers')->count());
        $this->assertSame($beforePrograms, DB::table('todo_programs')->count());
    }

    public function test_paging_maks_50_dan_scope_cs_lain_ditolak(): void
    {
        $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
        $cs1 = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
        $cs2 = $this->makeUser('cs', 'dwi', 'Dwi Lestari', 'amura');

        $rows = [];
        for ($i = 1; $i <= 65; $i++) {
            $phone = '628120000'.str_pad((string) $i, 4, '0', STR_PAD_LEFT);
            $this->makeCustomer("Cust {$i}", $phone, 'amura');
            $rows[] = ['no' => $i, 'nama' => "Cust {$i}", 'no_wa' => $phone, 'kode_naskah' => 'AM-N1', 'nilai_order' => 100000];
        }

        $created = $this->actingAs($lead)->postJson('/api/lead/todo-programs', [
            'brand' => 'amura',
            'name' => 'First Customer Batch 1',
            'scripts' => [
                ['code' => 'AM-N1', 'angle' => 'Umum', 'step_no' => 1, 'body' => 'Halo Bunda [nama], aku [nama CS].'],
                ['code' => 'AM-N1', 'angle' => 'Umum', 'step_no' => 2, 'body' => 'Halo lagi Bunda [nama].'],
            ],
            'sheets' => [['tab_name' => 'CS Asiah', 'cs_user_id' => $cs1->id, 'rows' => $rows]],
        ])->assertCreated();

        $programId = $created->json('id');
        $this->assertSame(65, $created->json('summary.created_customers'));

        // CS1 meminta per_page=500 -> dipotong server jadi 50 baris
        $this->flushSession();
        $q1 = $this->actingAs($cs1)
            ->getJson("/api/todo-programs/{$programId}/queue?tab=belum&page=1&per_page=500")
            ->assertOk();

        $this->assertSame(50, $q1->json('per_page'));
        $this->assertCount(50, $q1->json('rows'));
        $this->assertSame(65, $q1->json('total'));
        $this->assertSame(2, $q1->json('last_page'));
        $this->assertSame(1, $q1->json('rows.0.sort_order'));
        $this->assertSame(50, $q1->json('rows.49.sort_order'));

        $q2 = $this->getJson("/api/todo-programs/{$programId}/queue?tab=belum&page=2&per_page=50")->assertOk();
        $this->assertCount(15, $q2->json('rows'));
        $this->assertSame(51, $q2->json('rows.0.sort_order'));

        // CS2 (bukan pemilik) mendapat 404
        $firstTcId = $q1->json('rows.0.id');
        $this->flushSession();
        $this->actingAs($cs2);
        $this->getJson('/api/todo-programs')->assertOk()->assertJsonCount(0, 'programs');
        $this->getJson("/api/todo-programs/{$programId}/queue")->assertNotFound();
        $this->getJson("/api/todo-programs/{$programId}/customers/{$firstTcId}")->assertNotFound();
        $this->postJson("/api/todo-programs/{$programId}/customers/{$firstTcId}/sent", ['step_no' => 1])->assertNotFound();
        $this->postJson("/api/todo-programs/{$programId}/customers/{$firstTcId}/outcome", ['flow_status' => 'replied'])->assertNotFound();
    }

    public function test_definisi_tab_h_plus_3_terminal_dead_dan_eskalasi(): void
    {
        Carbon::setTestNow(Carbon::create(2026, 12, 12, 10, 0, 0, 'Asia/Jakarta'));

        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
            $cs = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');

            $phones = ['62811100001', '62811100002', '62811100003', '62811100004', '62811100005'];
            $names = ['Wiwik', 'Aimas', 'Tri', 'Lusiana', 'Erni'];
            $custIds = [];
            foreach ($phones as $i => $ph) {
                $custIds[] = $this->makeCustomer($names[$i], $ph, 'amura');
            }

            $programId = $this->actingAs($lead)->postJson('/api/lead/todo-programs', [
                'brand' => 'amura',
                'name' => 'Batch 1',
                'scripts' => [
                    ['code' => 'AM-N1', 'angle' => 'Umum', 'step_no' => 1, 'body' => 'Halo Bunda [nama], aku [nama CS]'],
                    ['code' => 'AM-N1', 'angle' => 'Umum', 'step_no' => 2, 'body' => 'Tips H+3 untuk [nama]'],
                ],
                'sheets' => [[
                    'tab_name' => 'CS Asiah',
                    'cs_user_id' => $cs->id,
                    'rows' => array_map(fn ($i, $ph) => [
                        'no' => $i + 1, 'nama' => $names[$i], 'no_wa' => $ph, 'kode_naskah' => 'AM-N1',
                    ], array_keys($phones), $phones),
                ]],
            ])->assertCreated()->json('id');

            $this->flushSession();
            $this->actingAs($cs);

            $rows = $this->getJson("/api/todo-programs/{$programId}/queue?tab=belum")->assertOk()->json('rows');
            [$tc1, $tc2, $tc3, $tc4, $tc5] = array_column($rows, 'id');

            // Detail merender placeholder [nama] dan [nama CS]
            $detail = $this->getJson("/api/todo-programs/{$programId}/customers/{$tc1}")->assertOk();
            $this->assertSame('Halo Bunda Wiwik, aku Asiah', $detail->json('steps.0.body'));

            // #1: kirim Pesan 1 hari ini -> masuk waiting, next_due_on = 2026-12-15 (H+3 WIB)
            $sent1 = $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/sent", ['step_no' => 1])->assertOk();
            $this->assertSame('p1_sent', $sent1->json('flow_status'));
            $this->assertSame(2, $sent1->json('next_step_no'));
            $this->assertSame('2026-12-15', $sent1->json('next_due_on'));

            // #2: kirim Pesan 1 lalu mundurkan next_due_on ke hari ini -> masuk due (dan paling atas di tab hari)
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc2}/sent", ['step_no' => 1])->assertOk();
            DB::table('todo_customers')->where('id', $tc2)->update(['next_due_on' => '2026-12-12']);

            // #3: kirim Pesan 1 lalu dibalas -> masuk replied (urutan ke-2 di tab hari setelah due)
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc3}/sent", ['step_no' => 1])->assertOk();
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc3}/outcome", [
                'flow_status' => 'replied',
                'customer_reply' => 'Nyaman dipakai bun',
                'cs_note' => 'Lanjut edukasi sunscreen',
            ])->assertOk();

            // #4: kirim Pesan 1 lalu tandai dead -> terminal menutup sequence + masuk dead_customers
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc4}/sent", ['step_no' => 1])->assertOk();
            $deadRes = $this->postJson("/api/todo-programs/{$programId}/customers/{$tc4}/outcome", [
                'flow_status' => 'dead',
                'cs_note' => 'Pindah ke merek lain',
            ])->assertOk();
            $this->assertNull($deadRes->json('next_due_on'));
            $this->assertNull($deadRes->json('next_step_no'));
            $this->assertTrue($deadRes->json('is_terminal'));

            $deadRow = DB::table('dead_customers')->where('customer_id', $custIds[3])->first();
            $this->assertNotNull($deadRow);
            $this->assertSame('Pindah ke merek lain', $deadRow->custom_reason);
            $this->assertSame('belum_ditindak', $deadRow->status);

            // Eskalasi #3 ke Lead
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc3}/escalate", [
                'note' => 'Customer tanya soal flek membandel',
            ])->assertCreated();
            $this->assertSame(1, DB::table('todo_customer_events')->where('todo_customer_id', $tc3)->where('kind', 'escalate')->count());

            // Cek hitungan dan urutan tab hari: due (#2), lalu replied (#3), lalu belum (#5)
            $hari = $this->getJson("/api/todo-programs/{$programId}/queue?tab=hari")->assertOk();
            $this->assertSame([
                'hari' => 3,
                'belum' => 1,
                'due' => 1,
                'replied' => 1,
                'waiting' => 1,
                'done' => 1,
                'total' => 5,
                'contacted' => 4,
                'reordered' => 0,
            ], $hari->json('counts'));
            $this->assertSame([$tc2, $tc3, $tc5], array_column($hari->json('rows'), 'id'));
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_import_guardrail_order_bermasalah_shipping_repeat_overlap_cp_dan_duplikat_file(): void
    {
        Carbon::setTestNow(Carbon::create(2026, 12, 12, 10, 0, 0, 'Asia/Jakarta'));

        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
            $cs = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');

            $cReady = $this->makeCustomer('Wiwik', '628120000101', 'amura');
            $cProblem = $this->makeCustomer('Aimas', '628120000102', 'amura');
            $cCancel = $this->makeCustomer('Tri', '628120000103', 'amura');
            $cReturn = $this->makeCustomer('Lusi', '628120000104', 'amura');
            $cShipping = $this->makeCustomer('Erni', '628120000105', 'amura');
            $cRepeated = $this->makeCustomer('Euis', '628120000106', 'amura');
            $cCpPending = $this->makeCustomer('Nita', '628120000107', 'amura');
            $cCpRecent = $this->makeCustomer('Rina', '628120000108', 'amura');

            DB::table('orders')->insert([
                ['order_id' => 'O1', 'customer_id' => $cReady, 'brand' => 'amura', 'order_at' => '2026-11-20 10:00:00+07', 'status_order' => 'completed', 'status_fulfillment' => 'complete'],
                ['order_id' => 'O2', 'customer_id' => $cProblem, 'brand' => 'amura', 'order_at' => '2026-11-20 10:00:00+07', 'status_order' => 'completed', 'status_fulfillment' => 'problem'],
                ['order_id' => 'O3', 'customer_id' => $cCancel, 'brand' => 'amura', 'order_at' => '2026-11-20 10:00:00+07', 'status_order' => 'cancelled', 'status_fulfillment' => 'cancelled'],
                ['order_id' => 'O4', 'customer_id' => $cReturn, 'brand' => 'amura', 'order_at' => '2026-11-20 10:00:00+07', 'status_order' => 'request_return', 'status_fulfillment' => 'request_return'],
                ['order_id' => 'O5', 'customer_id' => $cShipping, 'brand' => 'amura', 'order_at' => '2026-11-25 10:00:00+07', 'status_order' => 'processing', 'status_fulfillment' => 'shipping'],
                ['order_id' => 'O6', 'customer_id' => $cRepeated, 'brand' => 'amura', 'order_at' => '2026-12-05 10:00:00+07', 'status_order' => 'completed', 'status_fulfillment' => 'complete'],
            ]);

            // Overlap CP: pending <= today+3 (2026-12-14) dan completed <= 14 hari lalu (2026-12-05)
            DB::table('follow_ups')->insert([
                ['customer_id' => $cCpPending, 'stage' => 2, 'status' => 'belum', 'scheduled_date' => '2026-12-14', 'completed_at' => null],
                ['customer_id' => $cCpRecent, 'stage' => 2, 'status' => 'selesai', 'scheduled_date' => '2026-12-01', 'completed_at' => '2026-12-05 10:00:00+07'],
            ]);

            $sheets = [[
                'tab_name' => 'CS Asiah',
                'cs_user_id' => $cs->id,
                'rows' => [
                    ['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '628120000101', 'tgl_order' => '2026-11-20'],
                    ['no' => 2, 'nama' => 'Wiwik Dobel', 'no_wa' => '08120000101', 'tgl_order' => '2026-11-20'],
                    ['no' => 3, 'nama' => 'Aimas', 'no_wa' => '628120000102', 'tgl_order' => '2026-11-20'],
                    ['no' => 4, 'nama' => 'Tri', 'no_wa' => '628120000103', 'tgl_order' => '2026-11-20'],
                    ['no' => 5, 'nama' => 'Lusi', 'no_wa' => '628120000104', 'tgl_order' => '2026-11-20'],
                    ['no' => 6, 'nama' => 'Erni', 'no_wa' => '628120000105', 'tgl_order' => '2026-11-25'],
                    ['no' => 7, 'nama' => 'Euis', 'no_wa' => '628120000106', 'tgl_order' => '2026-11-20'],
                    ['no' => 8, 'nama' => 'Nita', 'no_wa' => '628120000107', 'tgl_order' => '2026-11-20'],
                    ['no' => 9, 'nama' => 'Rina', 'no_wa' => '628120000108', 'tgl_order' => '2026-11-20'],
                ],
            ]];

            $preview = $this->actingAs($lead)->postJson('/api/lead/todo-programs/import/preview', [
                'brand' => 'amura',
                'source' => 'guardrail.xlsx',
                'sheets' => $sheets,
            ])->assertOk();

            $preview->assertJsonPath('summary.ready', 1);
            $preview->assertJsonPath('summary.duplicate_in_file', 1);
            $preview->assertJsonPath('summary.order_problem', 3);
            $preview->assertJsonPath('summary.order_shipping', 1);
            $preview->assertJsonPath('summary.already_repeated', 1);
            $preview->assertJsonPath('summary.overlap_cp', 2);

            // Default store: hanya ready (1) + shipping (1) = 2 customer masuk; problem, overlap_cp, repeated, duplikat dilewati
            $created = $this->postJson('/api/lead/todo-programs', [
                'brand' => 'amura',
                'name' => 'Guardrail Test',
                'sheets' => $sheets,
            ])->assertCreated();

            $this->assertSame(2, $created->json('summary.created_customers'));
            $this->assertSame(3, $created->json('summary.skipped_order_problem'));
            $this->assertSame(2, $created->json('summary.skipped_overlap_cp'));
            $this->assertSame(1, $created->json('summary.skipped_repeated'));
            $this->assertSame(0, $created->json('summary.skipped_shipping'));
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_notifikasi_todo_program_baru_muncul_di_lead_dan_cs(): void
    {
        $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
        $cs = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
        $this->makeCustomer('Wiwik', '628120000901', 'amura');

        $this->actingAs($lead)->postJson('/api/lead/todo-programs', [
            'brand' => 'amura',
            'name' => 'Program Notif Uji',
            'sheets' => [[
                'tab_name' => 'CS Asiah',
                'cs_user_id' => $cs->id,
                'rows' => [['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '628120000901']],
            ]],
        ])->assertCreated();

        $leadNotifs = $this->getJson('/api/notifications?scope=lead&brand=amura')->assertOk()->json('items');
        $this->assertTrue(collect($leadNotifs)->contains(fn ($n) => ($n['kind'] ?? null) === 'todo_program_new' && str_contains($n['title'] ?? '', 'Program Notif Uji')));

        $this->flushSession();
        $csNotifs = $this->actingAs($cs)->getJson('/api/notifications?scope=cs')->assertOk()->json('items');
        $this->assertTrue(collect($csNotifs)->contains(fn ($n) => ($n['kind'] ?? null) === 'todo_new' && str_contains($n['title'] ?? '', 'Program Notif Uji')));
    }

    public function test_control_room_agregat_per_cs_perhatian_naskah_dan_paging_50(): void
    {
        Carbon::setTestNow(Carbon::create(2026, 12, 12, 10, 0, 0, 'Asia/Jakarta'));

        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
            $cs1 = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
            $cs2 = $this->makeUser('cs', 'dwi', 'Dwi Lestari', 'amura');

            $rowsCs1 = [];
            for ($i = 1; $i <= 55; $i++) {
                $ph = '628150000'.str_pad((string) $i, 4, '0', STR_PAD_LEFT);
                $this->makeCustomer("Asiah Cust {$i}", $ph, 'amura');
                $rowsCs1[] = [
                    'no' => $i, 'nama' => "Asiah Cust {$i}", 'no_wa' => $ph,
                    'kode_naskah' => $i <= 30 ? 'AM-N1' : 'AM-N2', 'nilai_order' => 100000,
                ];
            }
            $rowsCs2 = [];
            for ($i = 1; $i <= 10; $i++) {
                $ph = '628160000'.str_pad((string) $i, 4, '0', STR_PAD_LEFT);
                $this->makeCustomer("Dwi Cust {$i}", $ph, 'amura');
                $rowsCs2[] = [
                    'no' => $i, 'nama' => "Dwi Cust {$i}", 'no_wa' => $ph,
                    'kode_naskah' => 'AM-N1', 'nilai_order' => 200000,
                ];
            }

            $programId = $this->actingAs($lead)->postJson('/api/lead/todo-programs', [
                'brand' => 'amura',
                'name' => 'Control Room Uji',
                'scripts' => [
                    ['code' => 'AM-N1', 'angle' => 'Umum', 'step_no' => 1, 'body' => 'Halo [nama]'],
                    ['code' => 'AM-N2', 'angle' => 'Cara pakai', 'step_no' => 1, 'body' => 'Cara pakai [nama]'],
                ],
                'sheets' => [
                    ['tab_name' => 'CS Asiah', 'cs_user_id' => $cs1->id, 'rows' => $rowsCs1],
                    ['tab_name' => 'CS Dwi', 'cs_user_id' => $cs2->id, 'rows' => $rowsCs2],
                ],
            ])->assertCreated()->json('id');

            // Simulasi aktivitas CS1: 1 replied + eskalasi, 1 overdue (next_due_on = 2026-12-10), 1 reordered
            $cs1TodoId = DB::table('todos')->where('program_id', $programId)->where('user_id', $cs1->id)->value('id');
            $tcIds = DB::table('todo_customers')->where('todo_id', $cs1TodoId)->orderBy('sort_order')->limit(3)->pluck('id')->all();

            $this->flushSession();
            $this->actingAs($cs1);
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tcIds[0]}/sent", ['step_no' => 1])->assertOk();
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tcIds[0]}/outcome", ['flow_status' => 'replied', 'customer_reply' => 'Halo bun'])->assertOk();
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tcIds[0]}/escalate", ['note' => 'Keluhan kulit merah'])->assertCreated();

            $this->postJson("/api/todo-programs/{$programId}/customers/{$tcIds[1]}/sent", ['step_no' => 1])->assertOk();
            DB::table('todo_customers')->where('id', $tcIds[1])->update(['next_due_on' => '2026-12-10']); // terlambat 2 hari

            $this->postJson("/api/todo-programs/{$programId}/customers/{$tcIds[2]}/sent", ['step_no' => 1])->assertOk();
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tcIds[2]}/outcome", ['flow_status' => 'reordered'])->assertOk();

            // CS tidak boleh akses endpoint Lead Control Room (403)
            $this->getJson("/api/lead/todo-programs/{$programId}/control-room")->assertForbidden();
            $this->getJson("/api/lead/todo-programs/{$programId}/customers")->assertForbidden();

            // Lead membaca Control Room
            $this->flushSession();
            $this->actingAs($lead);
            $room = $this->getJson("/api/lead/todo-programs/{$programId}/control-room")->assertOk();

            $room->assertJsonPath('summary.total', 65);
            $room->assertJsonPath('summary.contacted', 3);
            $room->assertJsonPath('summary.replied', 2); // replied + reordered
            $room->assertJsonPath('summary.reordered', 1);
            $room->assertJsonPath('summary.overdue_count', 1);
            $this->assertSame(0, (int) $room->json('summary.reorder_revenue'));
            $this->assertSame(7500000, (int) $room->json('summary.initial_order_value'));

            // Perhatian hari ini: 1 eskalasi, 1 overdue CS (Siti Asiah), 1 belum aktif hari ini (Dwi Lestari)
            $this->assertCount(1, $room->json('attention.escalations'));
            $this->assertSame('Keluhan kulit merah', $room->json('attention.escalations.0.body'));
            $this->assertCount(1, $room->json('attention.overdue_cs'));
            $this->assertSame(2, $room->json('attention.overdue_cs.0.max_overdue_days'));
            $this->assertCount(1, $room->json('attention.inactive_today_cs'));

            // Paging daftar customer Lead: per_page=500 dipotong jadi 50
            $list = $this->getJson("/api/lead/todo-programs/{$programId}/customers?todo_id={$cs1TodoId}&per_page=500")->assertOk();
            $this->assertSame(50, $list->json('per_page'));
            $this->assertCount(50, $list->json('rows'));
            $this->assertSame(55, $list->json('total'));
            $this->assertSame(2, $list->json('last_page'));

            // Filter overdue & escalated
            $this->assertSame(1, $this->getJson("/api/lead/todo-programs/{$programId}/customers?filter=overdue")->assertOk()->json('total'));
            $this->assertSame(1, $this->getJson("/api/lead/todo-programs/{$programId}/customers?filter=escalated")->assertOk()->json('total'));
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_fase3_pindah_customer_batch_ubah_naskah_atribusi_export_dan_tutup_program(): void
    {
        Carbon::setTestNow(Carbon::create(2026, 12, 12, 10, 0, 0, 'Asia/Jakarta'));

        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
            $cs1 = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
            $cs2 = $this->makeUser('cs', 'dwi', 'Dwi Lestari', 'amura');

            $c1 = $this->makeCustomer('Wiwik', '6281700001', 'amura');
            $c2 = $this->makeCustomer('Aimas', '6281700002', 'amura');
            $c3 = $this->makeCustomer('Tri', '6281700003', 'amura');
            $c4 = $this->makeCustomer('Lusiana', '6281700004', 'amura');

            $programId = $this->actingAs($lead)->postJson('/api/lead/todo-programs', [
                'brand' => 'amura',
                'name' => 'Program Fase 3',
                'scripts' => [
                    ['code' => 'AM-N1', 'angle' => 'Umum', 'step_no' => 1, 'body' => 'Halo Bunda [nama] versi lama'],
                ],
                'sheets' => [[
                    'tab_name' => 'CS Asiah',
                    'cs_user_id' => $cs1->id,
                    'rows' => [
                        ['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '6281700001', 'kode_naskah' => 'AM-N1', 'nilai_order' => 150000],
                        ['no' => 2, 'nama' => 'Aimas', 'no_wa' => '6281700002', 'kode_naskah' => 'AM-N1', 'nilai_order' => 120000],
                        ['no' => 3, 'nama' => 'Tri', 'no_wa' => '6281700003', 'kode_naskah' => 'AM-N1', 'nilai_order' => 110000],
                    ],
                ]],
            ])->assertCreated()->json('id');

            $cs1TodoId = DB::table('todos')->where('program_id', $programId)->where('user_id', $cs1->id)->value('id');
            $tc1 = DB::table('todo_customers')->where('todo_id', $cs1TodoId)->where('customer_id', $c1)->value('id');

            // 1. CS1 kirim Pesan 1 ke c1 pada 12 Des 10:00 WIB
            $this->flushSession();
            $this->actingAs($cs1)->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/sent", ['step_no' => 1])->assertOk();

            // 2. Customer c1 melakukan order sah baru 2 hari kemudian (Rp250.000) + 1 order batal (tidak dihitung)
            DB::table('orders')->insert([
                [
                    'order_id' => 'ORD-REP-1', 'customer_id' => $c1, 'brand' => 'amura',
                    'order_at' => '2026-12-14 09:00:00+07', 'status_order' => 'completed',
                    'status_fulfillment' => 'complete', 'finance_value' => 250000,
                ],
                [
                    'order_id' => 'ORD-REP-CANCEL', 'customer_id' => $c1, 'brand' => 'amura',
                    'order_at' => '2026-12-14 11:00:00+07', 'status_order' => 'cancelled',
                    'status_fulfillment' => 'cancelled', 'finance_value' => 999000,
                ],
            ]);

            // 3. Lead buka Control Room -> atribusi mendeteksi order sah & otomatis ubah flow_status -> reordered
            $this->flushSession();
            $this->actingAs($lead);
            $room = $this->getJson("/api/lead/todo-programs/{$programId}/control-room")->assertOk();
            $room->assertJsonPath('summary.reordered', 1);
            $this->assertSame(250000, (int) $room->json('summary.reorder_revenue'));
            $this->assertSame('reordered', DB::table('todo_customers')->find($tc1)->flow_status);

            // Atur jendela atribusi ke 7 hari
            $this->putJson("/api/lead/todo-programs/{$programId}/attribution", ['attribution_days' => 7])
                ->assertOk()->assertJsonPath('attribution_days', 7);

            // 4. Pindahkan 1 terbawah yang belum dichat (c3 / #3) dari CS1 ke CS2
            $reassign = $this->postJson("/api/lead/todo-programs/{$programId}/reassign", [
                'mode' => 'bottom_uncontacted',
                'source_todo_id' => $cs1TodoId,
                'target_user_id' => $cs2->id,
                'count' => 1,
            ])->assertOk();
            $reassign->assertJsonPath('moved_count', 1);
            $tc3 = DB::table('todo_customers')->where('customer_id', $c3)->first();
            $this->assertSame('Dwi Lestari', $tc3->cs_name);
            $this->assertSame(1, DB::table('todo_customer_events')->where('todo_customer_id', $tc3->id)->where('kind', 'reassign')->count());

            // 5. Tambah batch (c4 baru + c1 sudah ada -> hanya c4 yang masuk)
            $batch = $this->postJson("/api/lead/todo-programs/{$programId}/batch", [
                'include_duplicates' => true,
                'sheets' => [[
                    'tab_name' => 'CS Dwi',
                    'cs_user_id' => $cs2->id,
                    'rows' => [
                        ['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '6281700001'],
                        ['no' => 2, 'nama' => 'Lusiana', 'no_wa' => '6281700004', 'kode_naskah' => 'AM-N1'],
                    ],
                ]],
            ])->assertCreated();
            $batch->assertJsonPath('added_customers', 1);

            // 6. Ubah naskah AM-N1 -> CS melihat naskah baru untuk langkah yang belum terkirim
            $this->putJson("/api/lead/todo-programs/{$programId}/scripts", [
                'scripts' => [[
                    'code' => 'AM-N1', 'angle' => 'Umum Baru', 'step_no' => 1, 'body' => 'Halo Bunda [nama] versi baru!',
                ]],
            ])->assertOk();

            $this->flushSession();
            $detailCs2 = $this->actingAs($cs2)->getJson("/api/todo-programs/{$programId}/customers/{$tc3->id}")->assertOk();
            $this->assertSame('Halo Bunda Tri versi baru!', $detailCs2->json('steps.0.body'));

            // 7. Export data memuat 4 baris dengan status terbaru
            $this->flushSession();
            $exp = $this->actingAs($lead)->getJson("/api/lead/todo-programs/{$programId}/export")->assertOk();
            $this->assertCount(4, $exp->json('rows'));

            // 8. Tutup program -> hilang dari antrian CS, CS ditolak ubah data (422), tetap ada di Control Room Lead
            $this->postJson("/api/lead/todo-programs/{$programId}/close")->assertOk()->assertJsonPath('status', 'selesai');
            $this->getJson("/api/lead/todo-programs/{$programId}/control-room")->assertOk()->assertJsonPath('program.status', 'selesai');

            $this->flushSession();
            $this->actingAs($cs1);
            $this->getJson('/api/todo-programs')->assertOk()->assertJsonCount(0, 'programs');
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/sent", ['step_no' => 1])->assertUnprocessable();
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/outcome", ['flow_status' => 'dead'])->assertUnprocessable();
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/escalate", ['note' => 'coba'])->assertUnprocessable();

            // CS ditolak 403 di seluruh endpoint aksi Lead Fase 3
            $this->postJson("/api/lead/todo-programs/{$programId}/reassign", [])->assertForbidden();
            $this->postJson("/api/lead/todo-programs/{$programId}/close")->assertForbidden();
            $this->getJson("/api/lead/todo-programs/{$programId}/export")->assertForbidden();
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_security_audit_brand_scope_notifikasi_dan_validasi_cs_user_id(): void
    {
        $lead = $this->makeUser('admin', 'lead1', 'Lead');
        $csAmura = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
        $csReglow = $this->makeUser('cs', 'agita', 'Agita', 'reglow');
        $cAmura = $this->makeCustomer('Wiwik', '6281800001', 'amura');
        $cReglow = $this->makeCustomer('Susi', '6281800002', 'reglow');

        // 1. cs_user_id beda brand ditolak 422 (tidak diam-diam fallback ke tab_name)
        $this->actingAs($lead)->postJson('/api/lead/todo-programs', [
            'brand' => 'amura',
            'name' => 'Test Brand Mismatch',
            'sheets' => [[
                'tab_name' => 'CS Asiah',
                'cs_user_id' => $csReglow->id,
                'rows' => [['no' => 1, 'nama' => 'Wiwik', 'no_wa' => '6281800001']],
            ]],
        ])->assertUnprocessable();

        // 2. Notifikasi CS terkunci ke brand_scope (todos brand lain tidak bocor)
        $wrongTodo = DB::table('todos')->insertGetId([
            'user_id' => $csAmura->id, 'title' => 'Bocoran Reglow', 'brand' => 'reglow',
            'status' => 'belum', 'created_at' => now(),
        ]);
        DB::table('todo_customers')->insert(['todo_id' => $wrongTodo, 'customer_id' => $cReglow]);

        $this->flushSession();
        $notifs = $this->actingAs($csAmura)->getJson('/api/notifications?scope=cs')->assertOk()->json('items');
        $this->assertFalse(collect($notifs)->contains(fn ($n) => str_contains($n['title'] ?? '', 'Bocoran Reglow')));
    }

    public function test_undo_terkirim_dan_pencarian_antrean_cs(): void
    {
        Carbon::setTestNow(Carbon::create(2026, 12, 11, 13, 0, 0, 'Asia/Jakarta'));

        try {
            $lead = $this->makeUser('admin', 'lead1', 'Lead Amura');
            $cs = $this->makeUser('cs', 'asiah', 'Siti Asiah', 'amura');
            $this->makeCustomer('Dewi Sartika', '628199001122', 'amura');
            $this->makeCustomer('Ratna Sari', '628199003344', 'amura');

            $programId = $this->actingAs($lead)->postJson('/api/lead/todo-programs', [
                'brand' => 'amura',
                'name' => 'Program Undo & Search',
                'steps' => [
                    ['step_no' => 1, 'label' => 'Pesan 1', 'offset_days' => 0],
                    ['step_no' => 2, 'label' => 'Pesan 2', 'offset_days' => 3],
                ],
                'sheets' => [[
                    'tab_name' => 'CS Asiah',
                    'cs_user_id' => $cs->id,
                    'rows' => [
                        ['no' => 1, 'nama' => 'Dewi Sartika', 'no_wa' => '628199001122'],
                        ['no' => 2, 'nama' => 'Ratna Sari', 'no_wa' => '628199003344'],
                    ],
                ]],
            ])->assertCreated()->json('id');

            $todoId = DB::table('todos')->where('program_id', $programId)->where('user_id', $cs->id)->value('id');
            $tc1 = DB::table('todo_customers')->where('todo_id', $todoId)->where('sort_order', 1)->value('id');

            $this->flushSession();
            $this->actingAs($cs);

            // 1. Pencarian cepat berdasarkan nama, 4 digit akhir HP, dan nomor urut
            $byName = $this->getJson("/api/todo-programs/{$programId}/queue?tab=belum&q=Ratna")->assertOk();
            $this->assertSame(1, $byName->json('total'));
            $this->assertSame('Ratna Sari', $byName->json('rows.0.customer_name'));

            $byPhone = $this->getJson("/api/todo-programs/{$programId}/queue?tab=belum&q=1122")->assertOk();
            $this->assertSame(1, $byPhone->json('total'));
            $this->assertSame('Dewi Sartika', $byPhone->json('rows.0.customer_name'));

            // 2. Tandai Pesan 1 terkirim -> Undo Pesan 1 kembali ke 'belum'
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/sent", ['step_no' => 1])
                ->assertOk()
                ->assertJsonPath('flow_status', 'p1_sent')
                ->assertJsonPath('next_due_on', '2026-12-14');

            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/undo-sent", ['step_no' => 1])
                ->assertOk()
                ->assertJsonPath('flow_status', 'belum')
                ->assertJsonPath('next_due_on', null)
                ->assertJsonPath('contacted_at', null);

            // 3. Tandai Pesan 1 lalu Pesan 2 -> tidak boleh undo Pesan 1 sebelum Pesan 2 dibatalkan
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/sent", ['step_no' => 1])->assertOk();
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/sent", ['step_no' => 2])
                ->assertOk()
                ->assertJsonPath('flow_status', 'p2_sent');

            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/undo-sent", ['step_no' => 1])
                ->assertUnprocessable();

            // Undo Pesan 2 -> kembali ke p1_sent dan next_due_on terhitung ulang (H+3)
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/undo-sent", ['step_no' => 2])
                ->assertOk()
                ->assertJsonPath('flow_status', 'p1_sent')
                ->assertJsonPath('next_due_on', '2026-12-14');

            // 4. Setelah outcome terminal dicatat, tidak bisa undo
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/outcome", ['flow_status' => 'reordered'])->assertOk();
            $this->postJson("/api/todo-programs/{$programId}/customers/{$tc1}/undo-sent", ['step_no' => 1])
                ->assertUnprocessable();
        } finally {
            Carbon::setTestNow();
        }
    }
}
