<?php

namespace Tests\Feature;

use App\Cs\ScheduleGenerator;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ScheduleApiTest extends TestCase
{
    use RefreshDatabase;

    private function cs(string $name = 'Nurul Khadijah'): User
    {
        return User::create([
            'username' => strtolower(strtok($name, ' ')), 'display_name' => $name, 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function order(array $o = []): int
    {
        static $n = 0;
        $n++;
        $customer = $o['customer_id'] ?? DB::table('customers')->insertGetId(['customer_name' => "C{$n}", 'customer_phone' => "08{$n}", 'brand' => 'amura']);

        return DB::table('orders')->insertGetId([
            'order_id' => "O{$n}", 'reference_no' => "R{$n}", 'customer_id' => $customer, 'brand' => 'amura',
            'order_at' => '2026-11-02 10:00:00+07', 'total' => 100000, 'cs_retention_name' => 'Nurul Khadijah', ...$o,
        ]);
    }

    private function row(string $table, int $orderId, array $r = []): int
    {
        $customer = DB::table('orders')->where('id', $orderId)->value('customer_id');

        return DB::table($table)->insertGetId([
            'order_id' => $orderId, 'customer_id' => $customer, 'stage' => 15,
            'scheduled_date' => now('Asia/Jakarta')->toDateString(), ...$r,
        ]);
    }

    private function list(string $table = 'follow_ups', string $extra = '')
    {
        return $this->getJson("/api/schedules/{$table}?brand=amura&statuses[]=belum{$extra}");
    }

    public function test_hanya_order_milik_cs_dan_brand_aktif(): void
    {
        $this->row('follow_ups', $mine = $this->order());
        $this->row('follow_ups', $this->order(['cs_retention_name' => 'Agita']));
        $this->row('follow_ups', $this->order(['brand' => 'reglow']));

        $rows = $this->actingAs($this->cs())->list()->assertOk()->json('rows');

        $this->assertSame([$mine], array_column($rows, 'order_id'));
    }

    public function test_cs_new_mengikuti_rentang_hari_bisnis(): void
    {
        DB::table('cs_new_list')->insert([
            'cs_new_name' => 'Agnes', 'cs_retention_name' => 'Maudy Fitri Fazriani', 'brand' => 'amura', 'valid_from' => '2026-10-04',
        ]);
        $base = ['cs_retention_name' => null, 'cs_new_name' => ' agnes '];
        // Sabtu 3 Okt 15.00 WIB: lewat 14.00 jadi Minggu, lalu pindah ke Senin 5 Okt. Masuk rentang.
        $this->row('onboarding', $after = $this->order([...$base, 'order_at' => '2026-10-03 15:00:00+07']));
        // Sabtu 3 Okt 13.00 WIB masih hari bisnis 3 Okt. Di luar rentang.
        $this->row('onboarding', $this->order([...$base, 'order_at' => '2026-10-03 13:00:00+07']));

        $rows = $this->actingAs($this->cs('Maudy Fitri Fazriani'))->list('onboarding')->assertOk()->json('rows');

        $this->assertSame([$after], array_column($rows, 'order_id'));
    }

    public function test_baris_kembar_dibaca_satu_dan_status_terjauh_menang(): void
    {
        $order = $this->order();
        $this->row('follow_ups', $order);
        $this->row('follow_ups', $order);
        $this->row('follow_ups', $done = $this->order());
        $this->row('follow_ups', $done, ['status' => 'sudah']);

        $this->actingAs($this->cs());

        $this->assertSame([$order], array_column($this->list()->json('rows'), 'order_id'));
        $this->assertSame(1, $this->getJson('/api/schedules/follow_ups/counts?brand=amura&statuses[]=belum')->assertOk()->json('day15'));
    }

    public function test_selesai_mencatat_penulis_di_semua_kembaran_dan_customer(): void
    {
        $order = $this->order();
        $id = $this->row('follow_ups', $order);
        $this->row('follow_ups', $order);
        $cs = $this->cs();

        $this->actingAs($cs)->postJson('/api/schedules/follow_ups/done', [
            'ids' => [$id], 'channel' => 'organic_wa', 'status' => 'closing', 'note' => null,
        ])->assertOk();

        $rows = DB::table('follow_ups')->where('order_id', $order)->get();
        $this->assertCount(2, $rows);
        foreach ($rows as $r) {
            $this->assertSame('sudah', $r->status);
            $this->assertSame($cs->id, $r->completed_by);
            $this->assertNotNull($r->last_organic_contact);
        }
        $customer = DB::table('customers')->find($rows[0]->customer_id);
        $this->assertSame('organic_wa', $customer->last_followup_channel);
        $this->assertNotNull($customer->last_closing_at);

        $source = $this->getJson('/api/tracker/entries?date='.now('Asia/Jakarta')->toDateString())->assertOk()->json('entries');
        $this->assertSame(['follow_up'], array_column($source, 'source'));
    }

    public function test_jadwal_cs_lain_dan_cp3_tidak_bisa_diubah(): void
    {
        $other = $this->row('follow_ups', $this->order(['cs_retention_name' => 'Agita']));
        $cp3 = $this->row('follow_ups', $this->order(), ['stage' => 30]);
        $mine = $this->row('follow_ups', $this->order());
        $this->actingAs($this->cs());

        $this->postJson('/api/schedules/follow_ups/skip', ['ids' => [$mine, $other], 'reason' => 'x'])->assertNotFound();
        $this->postJson('/api/schedules/follow_ups/skip', ['ids' => [$cp3], 'reason' => 'x'])->assertUnprocessable();
        $this->assertSame('belum', DB::table('follow_ups')->where('id', $mine)->value('status'));
    }

    public function test_batas_lewat_jatuh_tempo_hanya_untuk_belum(): void
    {
        $old = now('Asia/Jakarta')->subDays(11)->toDateString();
        $this->row('follow_ups', $this->order(), ['scheduled_date' => $old]);
        $this->row('follow_ups', $done = $this->order(), ['scheduled_date' => $old, 'status' => 'sudah']);
        $this->actingAs($this->cs());

        $this->assertSame([], $this->list()->json('rows'));
        $this->assertSame([$done], array_column($this->getJson('/api/schedules/follow_ups?brand=amura&statuses[]=sudah')->json('rows'), 'order_id'));
    }

    public function test_cp4_menunggu_ditutup_tanpa_kontak_kalau_cp5_sudah_ditandai(): void
    {
        [$early, $both, $waiting] = [$this->order(), $this->order(), $this->order()];
        $cp4Early = $this->row('follow_ups', $early, ['stage' => 35]);
        $this->row('follow_ups', $early, ['stage' => 39, 'status' => 'sudah', 'contact_status' => 'follow_up_promo', 'completed_at' => '2026-11-03 10:00:00+07']);
        $cp4Done = $this->row('follow_ups', $both, ['stage' => 35, 'status' => 'sudah', 'contact_status' => 'closing', 'completed_at' => '2026-11-03 09:00:00+07']);
        $this->row('follow_ups', $both, ['stage' => 39, 'status' => 'sudah', 'contact_status' => 'closing', 'completed_at' => '2026-11-04 09:00:00+07']);
        $cp4Waiting = $this->row('follow_ups', $waiting, ['stage' => 35]);
        $this->row('follow_ups', $waiting, ['stage' => 39]);
        $generator = app(ScheduleGenerator::class);

        $this->assertSame(1, $generator->closeCp4WhenCp5Done('follow_ups'));
        $this->assertSame(0, $generator->closeCp4WhenCp5Done('follow_ups'));

        $closed = DB::table('follow_ups')->find($cp4Early);
        $this->assertSame(['sudah', null, null, null, 'Sudah dihubungi saat CP5'], [$closed->status, $closed->contact_status, $closed->channel, $closed->completed_at, $closed->skip_reason]);
        $this->assertSame('closing', DB::table('follow_ups')->find($cp4Done)->contact_status);
        $this->assertSame('belum', DB::table('follow_ups')->find($cp4Waiting)->status);
    }

    public function test_generator_memilih_tabel_dan_tanggal_wib(): void
    {
        $order = $this->order(['leads' => 'REPEAT', 'awb_date' => '2026-10-01 08:00:00+07', 'complete_date' => '2026-10-02 23:30:00+07']);
        $new = $this->order(['leads' => 'Meta KCT', 'awb_date' => '2026-10-01 08:00:00+07']);
        $generator = app(ScheduleGenerator::class);

        $generator->forOrder($order);
        $generator->forOrder($order);
        $generator->forOrder($new);

        $this->assertSame(
            ['2026-10-01 08:00:00', '2026-10-17', '2026-11-01'],
            DB::table('follow_ups')->where('order_id', $order)->orderBy('stage')->pluck('scheduled_date')->all()
        );
        $this->assertSame(1, DB::table('onboarding')->where('order_id', $new)->count());
    }

    public function test_order_lama_yang_baru_masuk_tidak_melewati_pengingat_order_lebih_baru(): void
    {
        $generator = app(ScheduleGenerator::class);
        $newer = $this->order(['order_at' => '2026-10-10 10:00:00+07']);
        $customer = DB::table('orders')->where('id', $newer)->value('customer_id');
        $reminder = $this->row('follow_ups', $newer);

        $generator->forOrder($this->order(['customer_id' => $customer, 'leads' => 'REPEAT', 'order_at' => '2026-08-01 10:00:00+07', 'awb_date' => '2026-08-02 08:00:00+07']));

        $this->assertSame('belum', DB::table('follow_ups')->where('id', $reminder)->value('status'));
    }

    public function test_order_baru_customer_melewati_pengingat_lama_dan_batal_melewati_jadwalnya(): void
    {
        $generator = app(ScheduleGenerator::class);
        $first = $this->order();
        $customer = DB::table('orders')->where('id', $first)->value('customer_id');
        $reminder = $this->row('follow_ups', $first);

        $generator->forOrder($this->order(['customer_id' => $customer, 'leads' => 'REPEAT', 'awb_date' => '2026-11-03 08:00:00+07']));
        $this->assertSame('Customer sudah repeat order', DB::table('follow_ups')->where('id', $reminder)->value('skip_reason'));

        $cancelled = $this->order(['status_fulfillment' => 'cancelled']);
        $row = $this->row('onboarding', $cancelled);
        $generator->forOrder($cancelled);
        $this->assertSame('Order dibatalkan/retur', DB::table('onboarding')->where('id', $row)->value('skip_reason'));
    }

    public function test_cp4_cp5_dibuat_dari_broadcast_dan_hilang_kalau_order_lagi(): void
    {
        $today = now('Asia/Jakarta');
        $order = $this->order(['order_at' => $today->copy()->subDays(40)->toDateTimeString().'+07']);
        $customer = DB::table('orders')->where('id', $order)->value('customer_id');
        $this->row('follow_ups', $order, ['stage' => 30, 'scheduled_date' => $today->copy()->subDays(8)->toDateString()]);
        $sent = $today->copy()->subDays(7);
        DB::table('everpro_blasts')->insert([
            'customer_id' => $customer, 'to_number' => '0812', 'broadcast_name' => 'B', 'blast_status' => 'read',
            'created_at_wib' => $sent->format('d-m-Y H:i:s'),
        ]);
        $generator = app(ScheduleGenerator::class);

        $this->assertSame(2, $generator->syncBroadcastCheckpoints()['created']);
        $this->assertSame(0, $generator->syncBroadcastCheckpoints()['created']);
        $this->assertSame($sent->copy()->addDays(5)->toDateString(), DB::table('follow_ups')->where('stage', 35)->value('scheduled_date'));
        $this->assertSame($sent->copy()->addDays(9)->toDateString(), DB::table('follow_ups')->where('stage', 39)->value('scheduled_date'));

        $this->order(['customer_id' => $customer, 'order_at' => $today->copy()->subDay()->toDateTimeString().'+07']);
        $this->assertSame(2, $generator->syncBroadcastCheckpoints()['skipped']);
        $this->assertSame(0, DB::table('follow_ups')->whereIn('stage', [35, 39])->where('status', 'belum')->count());
    }

    public function test_cp4_cp5_bertahap_dan_closing_cp4_melewati_cp5(): void
    {
        $today = now('Asia/Jakarta');
        $order = $this->order();
        $cp4 = $this->row('follow_ups', $order, ['stage' => 35, 'scheduled_date' => $today->copy()->subDays(2)->toDateString()]);
        $cp5 = $this->row('follow_ups', $order, ['stage' => 39, 'scheduled_date' => $today->copy()->subDay()->toDateString()]);
        $this->row('follow_ups', $this->order(), ['stage' => 35, 'scheduled_date' => $today->copy()->addDay()->toDateString()]);
        $this->actingAs($this->cs());

        $this->assertSame([$cp4], array_column($this->list()->json('rows'), 'id'));

        $this->postJson('/api/schedules/follow_ups/done', ['ids' => [$cp4], 'channel' => 'organic_wa', 'status' => 'closing', 'note' => null])->assertOk();

        $this->assertSame('Closing di CP4', DB::table('follow_ups')->find($cp5)->skip_reason);
        $this->assertSame([], $this->list()->json('rows'));
    }

    public function test_cp5_tampil_setelah_cp4_selesai_tanpa_closing(): void
    {
        $today = now('Asia/Jakarta');
        $order = $this->order();
        $cp4 = $this->row('follow_ups', $order, ['stage' => 35, 'scheduled_date' => $today->copy()->subDays(2)->toDateString()]);
        $cp5 = $this->row('follow_ups', $order, ['stage' => 39, 'scheduled_date' => $today->copy()->subDay()->toDateString()]);
        $this->actingAs($this->cs());

        $this->postJson('/api/schedules/follow_ups/done', ['ids' => [$cp4], 'channel' => 'organic_wa', 'status' => 'tidak_respon', 'note' => null])->assertOk();

        $this->assertSame([$cp5], array_column($this->list()->json('rows'), 'id'));
    }

    public function test_nama_alias_retensi_ikut_milik_cs(): void
    {
        DB::table('cs_alias')->insertOrIgnore(['cs_name' => 'Putri Fauziah', 'alias' => 'Mia']);
        $this->row('follow_ups', $mia = $this->order(['cs_retention_name' => 'Mia']));

        $rows = $this->actingAs($this->cs('Putri Fauziah'))->list()->assertOk()->json('rows');

        $this->assertSame([$mia], array_column($rows, 'order_id'));
    }
}
