<?php

namespace Tests\Feature;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\LinkManualTrackerEntriesTool;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * Entri manual Daily Report untuk customer dengan CP jatuh tempo menjadi tanda CP itu: otomatis saat
 * disimpan, dan untuk entri lama lewat MCP link_manual_tracker_entries.
 */
class ManualEntryLinkTest extends TestCase
{
    use RefreshDatabase;

    private User $cs;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-12-11 03:00:00 UTC'); // 10:00 WIB
        $this->cs = User::create([
            'username' => 'indah', 'display_name' => 'Indah', 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true, 'must_change_password' => false,
        ]);
    }

    /** Customer + order milik Indah, dengan jadwal per tahap: [stage => [scheduled_date, status]]. */
    private function seedSchedule(string $table, array $stages, string $owner = 'Indah'): array
    {
        $cust = DB::table('customers')->insertGetId(['customer_name' => 'Ani', 'customer_phone' => '6281200000001', 'brand' => 'reglow', 'created_by' => $this->cs->id]);
        $order = DB::table('orders')->insertGetId(['customer_id' => $cust, 'brand' => 'reglow', 'order_at' => '2026-11-01 10:00:00+07', 'cs_retention_name' => $owner]);
        foreach ($stages as $stage => [$date, $status]) {
            DB::table($table)->insert(['order_id' => $order, 'customer_id' => $cust, 'stage' => $stage, 'scheduled_date' => $date, 'status' => $status]);
        }

        return [$cust, $order];
    }

    private function saveEntry(int $cust, string $status = 'follow_up_promo')
    {
        return $this->actingAs($this->cs)->postJson('/api/tracker/entries', [
            'customer_id' => $cust, 'customer_name' => 'Ani', 'customer_phone' => '6281200000001',
            'channel' => 'organic_wa', 'status' => $status, 'note' => 'manual',
        ])->assertCreated();
    }

    public function test_simpan_entri_menandai_cp_jatuh_tempo_paling_awal(): void
    {
        [$cust, $order] = $this->seedSchedule('onboarding', [0 => ['2026-11-02', 'sudah'], 35 => ['2026-12-08', 'belum'], 39 => ['2026-12-11', 'belum']]);

        $res = $this->saveEntry($cust)->json();
        $this->assertSame('Onboarding CP4', $res['linked']);
        $this->assertSame(0, DB::table('daily_tracker')->count());
        $cp4 = DB::table('onboarding')->where('order_id', $order)->where('stage', 35)->first();
        $this->assertSame(['sudah', 'follow_up_promo', 'manual', $this->cs->id], [$cp4->status, $cp4->contact_status, $cp4->note, (int) $cp4->completed_by]);
        $this->assertSame('belum', DB::table('onboarding')->where('order_id', $order)->where('stage', 39)->value('status'));

        // Daily Report tetap menampilkan satu baris, sumbernya Onboarding.
        $entries = $this->actingAs($this->cs)->getJson('/api/tracker/entries?date=2026-12-11')->json('entries');
        $this->assertSame(['onboarding'], array_column($entries, 'source'));

        // Entri kedua hari itu masuk CP5.
        $this->assertSame('Onboarding CP5', $this->saveEntry($cust, 'closing')->json('linked'));
        $this->assertNotNull(DB::table('customers')->where('id', $cust)->value('last_closing_at'));
    }

    public function test_tanpa_cp_jatuh_tempo_tetap_entri_manual(): void
    {
        // CP4 belum jatuh tempo, CP1 lewat batas 5 hari, order milik CS lain.
        [$cust] = $this->seedSchedule('follow_ups', [35 => ['2026-12-12', 'belum'], 0 => ['2026-12-01', 'belum']]);
        [$other] = $this->seedSchedule('follow_ups', [0 => ['2026-12-11', 'belum']], 'Maudy');

        $this->assertNull($this->saveEntry($cust)->json('linked'));
        $this->assertNull($this->saveEntry($other)->json('linked'));
        $this->assertSame(2, DB::table('daily_tracker')->count());
        $this->assertSame(0, DB::table('follow_ups')->where('status', 'sudah')->count());
    }

    public function test_mcp_rapikan_entri_lama(): void
    {
        [$cust, $order] = $this->seedSchedule('follow_ups', [15 => ['2026-12-05', 'belum'], 35 => ['2026-12-20', 'belum']]);
        $old = fn (string $day, string $at) => DB::table('daily_tracker')->insertGetId([
            'customer_id' => $cust, 'customer_name' => 'Ani', 'customer_phone' => '6281200000001', 'channel' => 'everpro',
            'status' => 'konsultasi', 'note' => "lama {$day}", 'track_date' => $day, 'user_id' => $this->cs->id, 'cs_name' => 'Indah', 'created_at' => $at,
        ]);
        $a = $old('2026-12-06', '2026-12-06 02:00:00+00');
        $b = $old('2026-12-07', '2026-12-07 02:00:00+00'); // CP2 sudah dipakai entri a: tetap manual
        $old('2026-12-01', '2026-12-01 02:00:00+00');      // sebelum jatuh tempo

        $owner = User::create(['username' => 'fai', 'display_name' => 'Fai', 'role' => 'owner',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true, 'must_change_password' => false]);
        $call = function (array $args) use ($owner) {
            $response = FairTrackServer::actingAs($owner)->tool(LinkManualTrackerEntriesTool::class, $args);
            $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();

            return json_decode($raw['result']['content'][0]['text'], true);
        };

        $preview = $call(['brand' => 'reglow', 'date_from' => '2026-12-01', 'cs' => 'Indah']);
        $this->assertSame([3, 1], [$preview['entri_manual_dicek'], $preview['terhubung']]);
        $this->assertSame([$a, 'Follow Up CP2'], [$preview['changes'][0]['entry_id'], $preview['changes'][0]['ke']]);
        $this->assertSame(3, DB::table('daily_tracker')->count());

        $call(['brand' => 'reglow', 'date_from' => '2026-12-01', 'apply' => true]);
        $cp2 = DB::table('follow_ups')->where('order_id', $order)->where('stage', 15)->first();
        $this->assertSame(['sudah', 'everpro', 'lama 2026-12-06', $this->cs->id], [$cp2->status, $cp2->channel, $cp2->note, (int) $cp2->completed_by]);
        $this->assertSame('2026-12-06 09:00', Carbon::parse($cp2->completed_at)->setTimezone('Asia/Jakarta')->format('Y-m-d H:i'));
        $this->assertNull(DB::table('daily_tracker')->find($a));
        $this->assertNotNull(DB::table('daily_tracker')->find($b));
        $this->assertSame(2, DB::table('daily_tracker')->count());
    }
}
